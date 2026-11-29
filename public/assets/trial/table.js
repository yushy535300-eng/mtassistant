'use strict';

const ranks = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'];
const suits = ['♠','♥','♣','♦'];
const targets = ['player', 'tie', 'banker', 'playerPair', 'bankerPair'];
const payouts = { player: 2, banker: 1.95, tie: 9, playerPair: 12, bankerPair: 12 };
const names = { player: '閒', banker: '莊', tie: '和' };
const denominations = [100, 500, 1000, 5000, 10000, 50000];
const reserve = 14;

function randomBelow(limit) {
  const sample = new Uint32Array(1);
  const ceiling = 0x100000000 - (0x100000000 % limit);
  do {
    globalThis.crypto.getRandomValues(sample);
  } while (sample[0] >= ceiling);
  return sample[0] % limit;
}

function shuffleShoe() {
  const deck = Array.from({ length: 416 }, (_, index) => index % 52 + 1);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const first = deck.shift();
  deck.splice(0, Math.min(rank(first), 10));
  return deck;
}

function rank(card) {
  return (card - 1) % 13 + 1;
}

function point(card) {
  const value = rank(card);
  return value < 10 ? value : 0;
}

function total(cards) {
  return cards.reduce((sum, card) => sum + point(card), 0) % 10;
}

function shouldBankerDraw(score, thirdCard) {
  if (thirdCard === undefined) return score <= 5;
  const third = point(thirdCard);
  if (score <= 2) return true;
  if (score === 3) return third !== 8;
  if (score === 4) return third >= 2 && third <= 7;
  if (score === 5) return third >= 4 && third <= 7;
  return score === 6 && (third === 6 || third === 7);
}

function deal(deck) {
  const hands = { player: [], banker: [] };
  const sequence = [];
  const draw = side => {
    const card = deck.shift();
    hands[side].push(card);
    sequence.push([side, card]);
    return card;
  };
  draw('player');
  draw('banker');
  draw('player');
  draw('banker');
  const player = total(hands.player);
  const banker = total(hands.banker);
  if (player < 8 && banker < 8) {
    const third = player <= 5 ? draw('player') : undefined;
    if (shouldBankerDraw(banker, third)) draw('banker');
  }
  const difference = total(hands.player) - total(hands.banker);
  return {
    sequence, winner: difference === 0 ? 'tie' : difference > 0 ? 'player' : 'banker',
    playerPair: rank(hands.player[0]) === rank(hands.player[1]),
    bankerPair: rank(hands.banker[0]) === rank(hands.banker[1]),
  };
}

function settlement(wagers, result) {
  return Object.entries(wagers).reduce((sum, [side, stake]) => {
    if (side === result.winner || result[side] === true) return sum + Math.round(stake * payouts[side]);
    if (result.winner === 'tie' && (side === 'player' || side === 'banker')) return sum + stake;
    return sum;
  }, 0);
}

function buildBigRoad(history) {
  const placements = [];
  const occupied = new Set();
  const key = (col, row) => col + ':' + row;
  let startColumn = -1;
  let last = null;
  let openingTies = 0;
  for (const { winner } of history) {
    if (winner === 'tie') {
      if (last) last.ties++;
      else openingTies++;
      continue;
    }
    let col, row, bent;
    if (!last || last.winner !== winner) {
      do { startColumn++; } while (occupied.has(key(startColumn, 0)));
      col = startColumn;
      row = 0;
      bent = false;
    } else if (!last.bent && last.row < 5 && !occupied.has(key(last.col, last.row + 1))) {
      col = last.col;
      row = last.row + 1;
      bent = false;
    } else {
      col = last.col + 1;
      row = last.row;
      while (occupied.has(key(col, row))) col++;
      bent = true;
    }
    last = { col, row, winner, ties: openingTies, bent };
    openingTies = 0;
    placements.push(last);
    occupied.add(key(col, row));
  }
  if (openingTies) placements.push({ col: 0, row: 0, winner: 'tie', ties: openingTies });
  return placements;
}

function derivedRoad(history, offset) {
  const streaks = [];
  const markers = [];
  let previous;
  for (const { winner } of history) {
    if (winner === 'tie') continue;
    if (winner !== previous) streaks.push(0);
    const col = streaks.length - 1;
    const row = streaks[col]++;
    if (row === 0 && col > offset) {
      markers.push({ winner: streaks[col - 1] === streaks[col - offset - 1] ? 'banker' : 'player' });
    } else if (row > 0 && col >= offset) {
      markers.push({ winner: streaks[col - offset] === row ? 'player' : 'banker' });
    }
    previous = winner;
  }
  return buildBigRoad(markers);
}

if (typeof module !== 'undefined') module.exports = { shuffleShoe, deal, settlement, shouldBankerDraw, buildBigRoad, derivedRoad };
if (typeof document !== 'undefined') boot();

function boot() {
  const $ = id => document.getElementById(id);
  const betButtons = [...document.querySelectorAll('[data-bet]')];
  const actions = { repeat: $('repeat'), cancel: $('cancel'), confirm: $('confirm') };
  const format = points => (points / 100).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
  const sum = wagers => Object.values(wagers).reduce((a, b) => a + b, 0);
  const emptyWagers = () => Object.fromEntries(targets.map(side => [side, 0]));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let balance = 5000000;
  let chip = 100;
  let deck = shuffleShoe();
  let shoe = 1;
  let history = [];
  let wagers = emptyWagers();
  let previous = emptyWagers();
  let dealing = false;
  let deadline = 0;
  let countdownTimer;
  let lastSettlement = 0;
  const assistant = $('assist-frame');
  const hitArea = $('matrix-hit-area');
  let lastBounds = '';
  function updateAssistHitArea() {
    const child = assistant.contentDocument;
    const modal = child?.querySelector('[aria-modal="true"]');
    const targets = modal ? [modal] : [...(child?.querySelectorAll('#matrix-orb,#matrix-main,#matrix-v38,#matrix-parity') ?? [])];
    const bounds = targets.map(target => {
      const b = target.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height].map(Math.round);
    });
    const signature = JSON.stringify(bounds);
    if (lastBounds !== signature) {
      lastBounds = signature;
      hitArea.replaceChildren(...bounds.map(([x, y, width, height]) => {
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        for (const [name, value] of Object.entries({x, y, width, height})) rect.setAttribute(name, String(value));
        return rect;
      }));
    }
    requestAnimationFrame(updateAssistHitArea);
  }
  requestAnimationFrame(updateAssistHitArea);
  function syncOriginalAssistant() {
    const lastRound = history.at(-1);
    const labels = { banker: '莊', player: '閒', tie: '和' };
    assistant.contentWindow?.postMessage({ type: 'yuce:trial-state', state: {
      shoe, round: history.length, history: history.map(round => labels[round.winner]),
      player: lastRound?.sequence.filter(([side]) => side === 'player').map(([, card]) => card) ?? [],
      banker: lastRound?.sequence.filter(([side]) => side === 'banker').map(([, card]) => card) ?? [],
      balance: balance / 100, pnl: (balance - 5000000) / 100,
    } }, location.origin);
  }
  window.addEventListener('message', event => {
    if (event.origin === location.origin && event.source === assistant.contentWindow && event.data?.type === 'yuce:trial-ready') syncOriginalAssistant();
  });
  let lastStake = 0;

  for (const amount of denominations) {
    const button = document.createElement('button');
    const img = new Image();
    img.src = '/assets/trial/chip-' + amount + '.webp';
    img.alt = amount.toLocaleString('zh-TW') + ' 點籌碼';
    button.type = 'button';
    button.dataset.amount = amount;
    button.append(img);
    button.addEventListener('click', () => {
      chip = amount;
      refresh();
    });
    $('chips').append(button);
  }

  function refresh() {
    const pending = sum(wagers);
    $('balance').textContent = format(balance - pending);
    $('stake').textContent = format(pending);
    $('mobile-balance').textContent = format(balance - pending);
    $('mobile-stake').textContent = format(pending || lastStake);
    $('mobile-net').textContent = (lastSettlement > 0 ? '+' : '') + format(lastSettlement);
    $('mobile-net').dataset.sign = Math.sign(lastSettlement);
    document.dispatchEvent(new CustomEvent('trial:state', { detail: {
      winners: history.slice(-12).map(round => round.winner),
      shoe, net: lastSettlement, pnl: balance - 5000000, dealing,
    } }));
    $('shoe-info').textContent = '第 ' + shoe + ' 靴・第 ' + (history.length + 1) + ' 局';
    for (const button of betButtons) {
      const value = wagers[button.dataset.bet];
      button.querySelector('output').textContent = value ? format(value) : '';
      button.disabled = dealing || pending + chip * 100 > balance;
    }
    for (const button of $('chips').children) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.amount) === chip));
      button.disabled = dealing;
    }
    actions.confirm.disabled = dealing || !pending;
    actions.cancel.disabled = dealing || !pending;
    actions.repeat.disabled = dealing || !sum(previous) || sum(previous) > balance;

  }

  function roadCell({ winner, ties = 0, col, row }) {
    const cell = document.createElement('div');
    const symbol = document.createElement('span');
    cell.className = 'road-cell';
    if (col !== undefined) {
      cell.style.gridColumn = String(col + 1);
      cell.style.gridRow = String(row + 1);
    }
    symbol.className = winner;
    symbol.textContent = names[winner];
    if (ties) {
      const marker = document.createElement('small');
      marker.textContent = '和' + ties;
      marker.style.cssText = 'position:absolute;right:0;bottom:0;color:#286b08;font-size:8px;background:#fff';
      cell.append(marker);
    }
    cell.prepend(symbol);
    return cell;
  }

  function renderRoads() {
    $('beads').replaceChildren(...history.map(result => roadCell(result)));
    $('big-road').replaceChildren(...buildBigRoad(history).map(roadCell));
    for (const [index, id] of ['big-eye', 'small-road', 'cockroach'].entries()) {
      $(id).replaceChildren(...derivedRoad(history, index + 1).map(roadCell));
    }
    $('tally').replaceChildren(...['banker', 'player', 'tie'].map(side => {
      const line = document.createElement('div');
      line.textContent = names[side] + '　' + history.filter(result => result.winner === side).length;
      return line;
    }));
    for (const road of document.querySelectorAll('.road-grid')) road.scrollLeft = road.scrollWidth;
  }

  function clearHands() {
    for (const side of ['player','banker']) {
      $(side + '-cards').replaceChildren();
      $('felt-' + side).replaceChildren();
      $(side + '-score').textContent = '–';
    }
  }

  function tickCountdown() {
    const remaining = deadline - performance.now();
    $('round-countdown').textContent = remaining > 0 ? Math.ceil(remaining / 1000) + ' 秒' : '開牌中';
    if (remaining <= 0) {
      void play();
      return;
    }
    countdownTimer = setTimeout(tickCountdown, remaining % 1000 || 1000);
  }

  function startCountdown() {
    deadline = performance.now() + 15000;
    tickCountdown();
  }

  async function play() {
    if (dealing) return;
    clearTimeout(countdownTimer);
    if (deck.length < reserve + 6) {
      shoe++;
      deck = shuffleShoe();
      history = [];
      renderRoads();
    }
    dealing = true;
    const committed = { ...wagers };
    const stake = sum(committed);
    $('status').textContent = '停止下注・正在開牌';
    clearHands();
    refresh();
    const result = deal(deck);
    const initial = result.sequence.slice(0, 4);
    const reveals = [
      initial.filter(([side]) => side === 'player'),
      initial.filter(([side]) => side === 'banker'),
      ...result.sequence.slice(4).map(card => [card]),
    ];
    for (const [side] of initial) {
      const back = document.createElement('span');
      back.className = 'card-face card-back';
      $('felt-' + side).append(back);
    }
    const revealed = { player: [], banker: [] };
    for (const group of reveals) {
      await sleep(640);
      const side = group[0][0];
      for (const [, card] of group) {
        const image = document.createElement('span');
        const suit = Math.floor((card - 1) / 13);
        image.className = 'card-face';
        image.style.backgroundPosition = ((rank(card) - 1) / 12 * 100) + '% ' + (suit / 3 * 100) + '%';
        image.setAttribute('role', 'img');
        image.setAttribute('aria-label', ranks[rank(card) - 1] + suits[suit]);
        $(side + '-cards').append(image);
        const felt = $('felt-' + side);
        const back = felt.querySelector('.card-back');
        const copy = image.cloneNode(false);
        if (back) back.replaceWith(copy);
        else felt.append(copy);
        revealed[side].push(card);
      }
      $(side + '-score').textContent = total(revealed[side]);
    }
    const returned = settlement(committed, result);
    const net = returned - stake;
    balance += net;
    lastSettlement = net;
    lastStake = stake;
    if (stake) previous = committed;
    wagers = emptyWagers();
    dealing = false;
    history.push(result);
    syncOriginalAssistant();
    renderRoads();
    $('status').textContent = names[result.winner] + (result.winner === 'tie' ? '局' : '贏') +
      (stake ? '・本局 ' + (net > 0 ? '+' : '') + format(net) + ' 點' : '');
    refresh();
    startCountdown();
  }

  for (const button of betButtons) button.addEventListener('click', () => {
    const cost = chip * 100;
    if (dealing || performance.now() >= deadline || sum(wagers) + cost > balance) return;
    lastStake = 0;
    wagers[button.dataset.bet] += cost;
    refresh();
  });
  actions.cancel.addEventListener('click', () => {
    if (dealing || performance.now() >= deadline) return;
    lastStake = 0;
    wagers = emptyWagers();
    refresh();
  });
  actions.repeat.addEventListener('click', () => {
    if (!dealing && performance.now() < deadline && sum(previous) <= balance) wagers = { ...previous };
    refresh();
  });
  actions.confirm.addEventListener('click', () => {
    if (!dealing && performance.now() < deadline && sum(wagers)) $('status').textContent = '下注已登記・倒數結束自動開牌';
  });
  refresh();
  renderRoads();
  startCountdown();
}
