use std::fmt::Write;

const ROUND_MS: u64 = 28_000;
const BET_MS: u64 = 15_000;
const CUT_CARDS: usize = 14;
const EPOCH_MS: u64 = 1_795_948_800_000;
type Hand = (Vec<u8>, Vec<u8>);
type Shoe = (u64, Vec<Hand>);

fn point(card: u8) -> u8 {
    let rank = (card - 1) % 13 + 1;
    if rank < 10 { rank } else { 0 }
}

fn total(hand: &[u8]) -> u8 {
    hand.iter().map(|&card| point(card)).sum::<u8>() % 10
}

fn next_random(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9e3779b97f4a7c15);
    let mut x = *state;
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
    x ^ (x >> 31)
}

fn make_shoe(shoe: u64) -> Vec<Hand> {
    let mut seed = shoe;
    let mut cards: Vec<u8> = (0..416).map(|i| (i % 52 + 1) as u8).collect();
    for i in (1..cards.len()).rev() {
        let j = (next_random(&mut seed) % (i as u64 + 1)) as usize;
        cards.swap(i, j);
    }
    let burn = ((cards[0] - 1) % 13 + 1).min(10) as usize;
    let mut cards = cards.into_iter().skip(1 + burn);
    let mut hands = Vec::new();
    let round_limit = 62 + (next_random(&mut seed) % 6) as usize;
    while cards.len() > CUT_CARDS && hands.len() < round_limit {
        let mut draw = || cards.next().expect("cut position leaves enough cards to finish the round");
        let (p1, b1, p2, b2) = (draw(), draw(), draw(), draw());
        let mut player = vec![p1, p2];
        let mut banker = vec![b1, b2];
        let (p, b) = (total(&player), total(&banker));
        if p < 8 && b < 8 {
            let third = if p <= 5 {
                let card = draw();
                player.push(card);
                Some(point(card))
            } else { None };
            let banker_draws = match (b, third) {
                (0..=5, None) | (0..=2, Some(_)) => true,
                (3, Some(value)) => value != 8,
                (4, Some(2..=7)) | (5, Some(4..=7)) | (6, Some(6..=7)) => true,
                _ => false,
            };
            if banker_draws { banker.push(draw()); }
        }
        hands.push((player, banker));
    }
    hands
}

fn append_hands(output: &mut String, hands: &[Hand]) {
    output.push('[');
    for (i, (player, banker)) in hands.iter().enumerate() {
        if i > 0 { output.push(','); }
        write!(output, "[{:?},{:?}]", player, banker).unwrap();
    }
    output.push(']');
}

pub fn snapshot(now: u64) -> String {
    static SHOES: std::sync::OnceLock<std::sync::Mutex<Vec<Shoe>>> = std::sync::OnceLock::new();
    let now = now.max(EPOCH_MS);
    let slot = (now - EPOCH_MS) / ROUND_MS;
    let start = EPOCH_MS + slot * ROUND_MS;
    let mut shoes = SHOES.get_or_init(|| std::sync::Mutex::new(vec![(0, make_shoe(1))]))
        .lock().unwrap_or_else(|error| error.into_inner());
    while let Some((first, hands)) = shoes.last() {
        let next = *first + hands.len() as u64;
        if slot < next { break; }
        let number = shoes.len() as u64 + 1;
        shoes.push((next, make_shoe(number)));
    }
    let i = shoes.partition_point(|(first, _)| *first <= slot) - 1;
    let (first, hands) = &shoes[i];
    let round = (slot - first) as usize + 1;
    let exposed = round - usize::from(now < start + BET_MS);
    let mut data = format!(
        "{{\"shoe\":{},\"round\":{},\"serverNow\":{},\"closesAt\":{},\"nextAt\":{},\"hands\":",
        i + 1, round, now, start + BET_MS, start + ROUND_MS
    );
    append_hands(&mut data, &hands[..exposed]);
    data.push_str(",\"previousHands\":");
    append_hands(&mut data, if i > 0 { &shoes[i - 1].1 } else { &[] });
    data.push('}');
    data
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shoe_length_and_card_inventory() {
        for shoe in 1..=5000 {
            let hands = make_shoe(shoe);
            assert!((62..=67).contains(&hands.len()));
            let mut counts = [0u8; 52];
            for (p,b) in hands { for card in p.into_iter().chain(b) { counts[(card-1) as usize] += 1; } }
            assert!(counts.iter().all(|&count| count <= 8));
        }
    }
}
