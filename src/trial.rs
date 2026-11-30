use std::fmt::Write;

const ROUND_MS: u64 = 28_000;
const BET_MS: u64 = 15_000;
const REVEAL_MS: [u64; 6] = [1_000, 2_000, 3_200, 4_400, 5_900, 7_400];
const RESULTS_MS: u64 = 8_000;
const COLLECT_MS: u64 = 11_000;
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
    let elapsed = now.saturating_sub(start + BET_MS);
    let completed = round - usize::from(elapsed < RESULTS_MS);
    let phase = if now < start + BET_MS {
        "betting"
    } else if elapsed < RESULTS_MS {
        "revealing"
    } else if elapsed < COLLECT_MS {
        "result"
    } else {
        "collecting"
    };
    let mut data = format!(
        "{{\"shoe\":{},\"round\":{},\"serverNow\":{},\"closesAt\":{},\"nextAt\":{},\"hands\":",
        i + 1, round, now, start + BET_MS, start + ROUND_MS
    );
    append_hands(&mut data, &hands[..completed]);
    data.push_str(",\"revealed\":");
    let (player, banker) = &hands[round - 1];
    let count = REVEAL_MS.iter().take_while(|&&time| elapsed >= time).count();
    let player_count = count.min(2) + usize::from(count >= 5 && player.len() == 3);
    let banker_third_at = 5 + usize::from(player.len() == 3);
    let banker_count = count.saturating_sub(2).min(2)
        + usize::from(count >= banker_third_at && banker.len() == 3);
    write!(data, "[{:?},{:?}]", &player[..player_count], &banker[..banker_count]).unwrap();
    data.push_str(",\"previousHands\":");
    append_hands(&mut data, if i > 0 { &shoes[i - 1].1 } else { &[] });
    write!(
        data,
        ",\"phase\":\"{}\",\"resultAt\":{},\"collectAt\":{}}}",
        phase, start + BET_MS + RESULTS_MS, start + BET_MS + COLLECT_MS
    ).unwrap();
    data
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_cards_advance_without_leaking_results() {
        let (player, banker) = &make_shoe(1)[0];
        let close = EPOCH_MS + BET_MS;
        let public_part = |now| {
            let json = snapshot(now);
            json.split_once("\"hands\":").unwrap().1
                .split_once(",\"previousHands\":").unwrap().0.to_string()
        };
        let mut public_player = Vec::new();
        let mut public_banker = Vec::new();
        let format_revealed = |p: &[u8], b: &[u8]| format!("[],\"revealed\":[{:?},{:?}]", p, b);
        assert_eq!(public_part(close - 1), format_revealed(&[], &[]));
        for (index, threshold) in REVEAL_MS.iter().enumerate() {
            assert_eq!(public_part(close + threshold - 1), format_revealed(&public_player, &public_banker));
            match index {
                0 | 1 => public_player.push(player[index]),
                2 | 3 => public_banker.push(banker[index - 2]),
                4 if player.len() == 3 => public_player.push(player[2]),
                4 if banker.len() == 3 => public_banker.push(banker[2]),
                5 if player.len() == 3 && banker.len() == 3 => public_banker.push(banker[2]),
                _ => {},
            }
            assert_eq!(public_part(close + threshold), format_revealed(&public_player, &public_banker));
        }
        assert_eq!(public_part(close + RESULTS_MS - 1), format_revealed(player, banker));
        assert_eq!(public_part(close + RESULTS_MS),
            format!("[[{:?},{:?}]],\"revealed\":[{:?},{:?}]", player, banker, player, banker));
    }

    #[test]
    fn continuous_snapshots_keep_completed_history_across_shoes() {
        let mut previous_shoe: Vec<Hand> = Vec::new();
        let mut completed: Vec<Hand> = Vec::new();
        let mut hand_index = 0;
        let mut shoe_number = 1;
        let mut hands = make_shoe(shoe_number);
        for slot in 0..150 {
            if hand_index == hands.len() {
                previous_shoe = std::mem::take(&mut completed);
                shoe_number += 1;
                hands = make_shoe(shoe_number);
                hand_index = 0;
            }
            let start = EPOCH_MS + slot * ROUND_MS;
            let open = snapshot(start + BET_MS - 1);
            let mut expected_history = String::new();
            append_hands(&mut expected_history, &completed);
            assert!(open.contains(&format!("\"hands\":{},\"revealed\":[[],[]]", expected_history)));
            let mut expected_previous = String::new();
            append_hands(&mut expected_previous, &previous_shoe);
            assert!(open.contains(&format!(",\"previousHands\":{},\"phase\":\"betting\"", expected_previous)));

            completed.push(hands[hand_index].clone());
            let mut expected_history = String::new();
            append_hands(&mut expected_history, &completed);
            let settled = snapshot(start + BET_MS + RESULTS_MS);
            assert!(settled.contains(&format!("\"hands\":{},\"revealed\":", expected_history)));
            hand_index += 1;
        }
    }

    #[test]
    fn round_phase_changes_at_server_boundaries() {
        let close = EPOCH_MS + BET_MS;
        for (time, phase) in [
            (close - 1, "betting"),
            (close, "revealing"),
            (close + RESULTS_MS - 1, "revealing"),
            (close + RESULTS_MS, "result"),
            (close + COLLECT_MS - 1, "result"),
            (close + COLLECT_MS, "collecting"),
            (EPOCH_MS + ROUND_MS, "betting"),
        ] {
            assert!(snapshot(time).contains(&format!("\"phase\":\"{}\"", phase)));
        }
    }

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
