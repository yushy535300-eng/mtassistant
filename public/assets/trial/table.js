'use strict';

const ranks = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'];
const suits = ['♠','♥','♣','♦'];
const targets = ['player', 'tie', 'banker', 'playerPair', 'bankerPair', 'playerDragon', 'bankerDragon', 'luckySix'];
const payoutNumerators = { player: 40, banker: 39, tie: 180, playerPair: 240, bankerPair: 240 };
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
  return describeRound(hands.player, hands.banker, sequence);
}

function describeRound(player, banker, sequence) {
  const playerPoint = total(player);
  const bankerPoint = total(banker);
  const difference = playerPoint - bankerPoint;
  return {
    sequence,
    winner: difference === 0 ? 'tie' : difference > 0 ? 'player' : 'banker',
    playerPair: rank(player[0]) === rank(player[1]),
    bankerPair: rank(banker[0]) === rank(banker[1]),
    difference,
    winningPoint: difference > 0 ? playerPoint : bankerPoint,
    natural: player.length === 2 && banker.length === 2 && Math.max(playerPoint, bankerPoint) >= 8,
    luckySix: bankerPoint === 6 && difference < 0 ? (banker.length === 2 ? 13 : 21) : 0,
  };
}

const dragonPayout = { 4: 1, 5: 2, 6: 4, 7: 6, 8: 10, 9: 30 };

function dragonReturn(result, side) {
  if (result.natural && result.winner === 'tie') return 1;
  if (result.winner !== side) return 0;
  const profit = result.natural ? 1 : dragonPayout[Math.abs(result.difference)];
  return profit ? profit + 1 : 0;
}

function settlement(wagers, result, noCommission = false) {
  return Object.entries(wagers).reduce((sum, [side, stake]) => {
    if (side === 'luckySix') return sum + stake * (result.luckySix || 0);
    if (side === 'playerDragon') return sum + stake * dragonReturn(result, 'player');
    if (side === 'bankerDragon') return sum + stake * dragonReturn(result, 'banker');
    if (noCommission && side === 'banker' && result.winner === 'banker') return sum + Math.floor((stake * (result.winningPoint === 6 ? 30 : 40) + 10) / 20);
    if (side === result.winner || result[side] === true) return sum + Math.floor((stake * payoutNumerators[side] + 10) / 20);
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
  for (const { winner, winningPoint, playerPair, bankerPair } of history) {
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
    last = { col, row, winner, winningPoint, playerPair, bankerPair, ties: openingTies, bent };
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

// Optional footage is authored with one media-time marker per reveal slot.
function dealerReveal(video, onFrame) {
  const marks = video?.dataset.revealAt?.trim().split(/\s+/).map(Number);
  if (!video?.requestVideoFrameCallback || !marks || marks.length < 1 || marks.length > 6 ||
      marks.some((mark, index) => !Number.isFinite(mark) || mark <= (marks[index - 1] ?? 0))) return null;

  let request;
  let presented = 0;
  let active = false;
  let failed = false;
  return {
    start() {
      if (active) return;
      active = true;
      presented = 0;
      failed = false;
      const next = (_, { mediaTime }) => {
        if (!active) return;
        presented = Math.max(presented, mediaTime);
        request = video.requestVideoFrameCallback(next);
        onFrame();
      };
      video.currentTime = 0;
      request = video.requestVideoFrameCallback(next);
      video.play().catch(() => {
        if (!active || request !== firstRequest) return;
        failed = true;
        onFrame();
      });
      const firstRequest = request;
    },
    stop() {
      if (!active) return;
      active = false;
      video.cancelVideoFrameCallback(request);
      video.pause();
    },
    allows(index) {
      return failed || video.error || video.ended || index >= marks.length || presented >= marks[index];
    },
  };
}

if (typeof module !== 'undefined') module.exports = { dealerReveal, shuffleShoe, deal, settlement, shouldBankerDraw, buildBigRoad, derivedRoad };
if (typeof document !== 'undefined') boot();

function boot() {
  const $ = id => document.getElementById(id);
  let soundEnabled=false, audioContext;
  function cue(kind) {
    if (!soundEnabled || !audioContext) return;
    const start=audioContext.currentTime;
    const notes=kind==='open'?[440,660,880]:[660,440];
    notes.forEach((hz,i)=>{const o=audioContext.createOscillator(),g=audioContext.createGain();o.type='sine';o.frequency.value=hz;g.gain.setValueAtTime(0,start+i*.09);g.gain.linearRampToValueAtTime(.07,start+i*.09+.015);g.gain.exponentialRampToValueAtTime(.001,start+i*.09+.15);o.connect(g);g.connect(audioContext.destination);o.start(start+i*.09);o.stop(start+i*.09+.16);});
  }
  $('trial-sound').addEventListener('click',async()=>{soundEnabled=!soundEnabled;$('trial-sound').setAttribute('aria-pressed',String(soundEnabled));if(soundEnabled){try{audioContext ||= new (window.AudioContext||window.webkitAudioContext)();await audioContext.resume();cue('open');}catch{soundEnabled=false;$('trial-sound').setAttribute('aria-pressed','false');}}});
  $('trial-fullscreen').addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.querySelector('.table').requestFullscreen();}catch{}});
  $('trial-help').addEventListener('click',()=>$('side-bet-rules').showModal());
  $('trial-settings').addEventListener('click',()=>$('chip-settings-dialog').showModal());
  $('trial-table-view').addEventListener('click',()=>$('trial-info-dialog').showModal());
  $('trial-stats').addEventListener('click',()=>{$('tally').scrollIntoView({block:'nearest'});$('trial-road-view').click();});
  function askMarkers(side) {
    return ['大眼仔', '小路', '曱甴路'].map((name, index) => {
      const before = derivedRoad(history, index + 1);
      const after = derivedRoad([...history, { winner: side }], index + 1);
      const color = after.length > before.length ? after.at(-1).winner : '';
      const mark = document.createElement('span');
      mark.className = 'ask-mark ' + (color || 'neutral');
      mark.dataset.road = String(index + 1);
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', name + '・' + ({ banker: '紅', player: '藍' }[color] || '資料不足'));
      return mark;
    });
  }
  $('trial-road-view').addEventListener('click', () => {
    $('trial-road-preview').replaceChildren(...['banker', 'player'].map(side => {
      const row = document.createElement('p');
      row.append(names[side] + '問路', ...askMarkers(side));
      return row;
    }));
    $('trial-road-dialog').showModal();
  });

  $('mobile-exit').addEventListener('click',()=>location.assign('/'));
  $('mobile-menu').addEventListener('click',()=>{document.querySelector('.table').classList.toggle('mobile-menu-open');});
  $('mobile-chat').addEventListener('click',()=>document.querySelector('.table').classList.toggle('mobile-chat-open'));
  $('mobile-chat-close').addEventListener('click',()=>document.querySelector('.table').classList.remove('mobile-chat-open'));
  $('mobile-rules').addEventListener('click',()=>$('side-bet-rules').showModal());
  const betButtons = [...document.querySelectorAll('[data-bet]')];
  const actions = { repeat: $('repeat'), cancel: $('cancel'), confirm: $('confirm') };
  const format = points => (points / 100).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
  const sum = wagers => Object.values(wagers).reduce((a, b) => a + b, 0);
  const emptyWagers = () => Object.fromEntries(targets.map(side => [side, 0]));
  let balance = 5000000;
  let chip = 100;
  let noCommission = false;
  const hiddenChips = new Set();
  let shoe = 0;
  let round = 0;
  let wagerRound;
  let draftRound;
  let activeBet = null;
  let confirmedWagers = emptyWagers();
  function discardDraft() {
    if (!draftRound) return false;
    wagers = {...confirmedWagers}; draftRound = undefined; lastStake = 0;
    $('status').textContent = wagerRound ? '未確認追加籌碼已退回・已確認下注保留' : '未確認下注，籌碼已全數退回';
    return true;
  }
  let history = [];
  let wagers = emptyWagers();
  let previous = emptyWagers();
  let dealing = false;
  let deadline = 0;
  let countdownTimer;
  let synchronized = false;
  let lastSettlement = 0;
  let displayPhase = '';
  let displayKey = '';
  let visibleCards = 0;
  let phaseStart = 0;
  let collectAt = 0;
  let phaseRound = null;
  let publicCards = [];
  const footage = dealerReveal(document.querySelector('.table-view video[data-reveal-at]'), tickCountdown);
  let settledKey = '';
  let shownWagers = null;
  const assistant = $('assist-frame');
  const hitArea = $('matrix-hit-area');
  let lastBounds = '';
  let assistantOpen=false;
  $('mobile-assist').addEventListener('click',()=>{
    const child=assistant.contentDocument, orb=child?.getElementById('matrix-orb');
    if(orb && !assistantOpen){orb.click();}
    assistantOpen=!assistantOpen;document.querySelector('.table').classList.toggle('assist-fallback-open',assistantOpen);
    $('mobile-assist').setAttribute('aria-expanded',String(assistantOpen));
  });
  function updateAssistHitArea() {
    const child = assistant.contentDocument;
    if (child?.head && !child.getElementById('trial-transparent-fix')) {
      const style = child.createElement('style'); style.id = 'trial-transparent-fix'; style.textContent = 'html,body{background:transparent!important;color-scheme:normal!important} #matrix-orb{border-radius:50%!important} #matrix-main,#matrix-v38,#matrix-parity{border-radius:10px!important;overflow:hidden!important}'; child.head.append(style);
    }
    const modal = child?.querySelector('[aria-modal="true"]');
    const targets = modal ? [modal] : [...(child?.querySelectorAll('#matrix-orb,#matrix-main,#matrix-v38,#matrix-parity') ?? [])];
    const visibleTargets=targets.filter(target=>{const b=target.getBoundingClientRect(), style=child.defaultView.getComputedStyle(target);return b.width>0 && b.height>0 && style.display!=='none' && style.visibility!=='hidden';});
    const bounds = visibleTargets.map(target => {
      const b = target.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height, target.id === 'matrix-orb' ? Math.min(b.width,b.height)/2 : target === modal ? 0 : 10].map(Math.round);
    });
    const signature = JSON.stringify(bounds);
    if (lastBounds !== signature) {
      lastBounds = signature;
      hitArea.replaceChildren(...bounds.map(([x, y, width, height, rx]) => {
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        for (const [name, value] of Object.entries({x, y, width, height, rx})) rect.setAttribute(name, String(value));
        return rect;
      }));
    }
    const orb=child?.getElementById('matrix-orb');
    const ob=orb?.getBoundingClientRect();
    document.querySelector('.table').classList.toggle('native-orb-visible',!!ob && ob.width>0 && ob.height>0 && ob.right>0 && ob.bottom>0 && ob.left<assistant.clientWidth && ob.top<assistant.clientHeight && visibleTargets.includes(orb));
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
  const ledgerKey = 'yuce:trial-ledger:v1';
  try {
    const saved = JSON.parse(sessionStorage.getItem(ledgerKey));
    if (saved) {
      ({ balance, previous, confirmedWagers, wagerRound, settledKey, lastSettlement, lastStake } = saved);
      wagers = { ...confirmedWagers };
      noCommission = wagerRound?.noCommission ?? false;
    }
  } catch {
    // The trial remains usable when browser storage is unavailable.
  }

  function saveLedger() {
    try {
      sessionStorage.setItem(ledgerKey, JSON.stringify({
        balance, previous, confirmedWagers, wagerRound, settledKey, lastSettlement, lastStake,
      }));
    } catch {
      // Storage may be disabled on this browser.
    }
  }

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

  const toggle = $('commission-toggle');
  function showCommission() {
    toggle.setAttribute('aria-pressed', String(noCommission));
    toggle.querySelector('span').textContent = noCommission ? '● 開' : '● 關';
    document.querySelector('[data-bet="banker"] small').textContent = noCommission ? '1:1（6點半賠）' : '1:0.95';
  }
  showCommission();
  toggle.addEventListener('click', () => {
    if (dealing || sum(wagers)) return;
    noCommission = !noCommission;
    showCommission();
  });
  for (const amount of denominations) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox'; box.checked = true;
    label.append(box, ' ' + amount.toLocaleString('zh-TW'));
    $('chip-options').append(label);
    box.addEventListener('change', () => {
      if (!box.checked && hiddenChips.size === denominations.length - 1) { box.checked = true; return; }
      if (box.checked) hiddenChips.delete(amount); else hiddenChips.add(amount);
      for (const button of $('chips').children) button.hidden = hiddenChips.has(Number(button.dataset.amount));
      if (hiddenChips.has(chip)) chip = denominations.find(x => !hiddenChips.has(x));
      refresh();
    });
  }
  $('chip-settings').addEventListener('click', () => $('chip-settings-dialog').showModal());
  $('show-limits').addEventListener('click', () => $('table-limits').showModal());
  function positionMobileActions() {
    const table=document.querySelector('.table'), stage=document.querySelector('.stage'), popup=document.querySelector('.actions');
    const show=!!draftRound && !dealing && synchronized && !!activeBet;
    table.classList.toggle('mobile-draft-active',show);
    if(!show || !matchMedia('(max-width:760px)').matches) return;
    const a=activeBet.getBoundingClientRect(), s=stage.getBoundingClientRect(), w=popup.offsetWidth, height=popup.offsetHeight;
    const x=Math.max(4,Math.min(s.width-w-4,a.left-s.left+(a.width-w)/2));
    const y=Math.max(4,a.top-s.top-height-4);
    popup.style.setProperty('--action-x',x+'px');popup.style.setProperty('--action-y',y+'px');
  }
  window.addEventListener('resize',positionMobileActions);
  function refresh() {
    const pending = sum(wagers);
    const committed = confirmedWagers;
    document.querySelector('.table').dataset.wagerState = draftRound ? 'draft' : wagerRound ? 'confirmed' : 'empty';
    toggle.disabled = dealing || !!pending;
    $('chip-settings').disabled = dealing;
    $('balance').textContent = format(balance - pending);
    $('seat-balance').textContent = format(balance - pending);
    $('desktop-player-count').textContent = format(committed.player || 0) + '/' + Number(!!committed.player);
    $('desktop-banker-count').textContent = format(committed.banker || 0) + '/' + Number(!!committed.banker);
    $('table-round-id').textContent = 'R' + ((Math.imul(shoe, 2654435761) ^ Math.imul(round, 1597334677)) >>> 0).toString(16).toUpperCase();
    const details = [['和','tie'],['幸運6','luckySix'],['閒對','playerPair'],['莊對','bankerPair'],['閒龍寶','playerDragon'],['莊龍寶','bankerDragon']];
    $('table-bet-detail').replaceChildren(...details.map(([label,key])=>{const div=document.createElement('div'); const a=document.createElement('span');const b=document.createElement('b');a.textContent=label;b.textContent=format(committed[key]||0)+'/'+Number(!!committed[key]);div.append(a,b);return div;}));
    $('stake').textContent = format(pending);
    $('mobile-balance').textContent = format(balance - pending);
    $('mobile-stake').textContent = format(pending || lastStake);
    $('mobile-net').textContent = (lastSettlement > 0 ? '+' : '') + format(lastSettlement);
    $('mobile-net').dataset.sign = Math.sign(lastSettlement);
    document.dispatchEvent(new CustomEvent('trial:state', { detail: {
      winners: history.slice(-12).map(round => round.winner),
      shoe, net: lastSettlement, pnl: balance - 5000000, dealing,
    } }));
    $('shoe-info').textContent = '第 ' + shoe + ' 靴・第 ' + (round) + ' 局';
    for (const button of betButtons) {
      const value = (shownWagers || wagers)[button.dataset.bet];
      button.dataset.confirmed = String(confirmedWagers[button.dataset.bet] > 0 && confirmedWagers[button.dataset.bet] === value);
      const output = button.querySelector('output');
      const amount = value ? format(value) : '';
      if (output.dataset.amount !== amount) {
        output.dataset.amount = amount;
        output.replaceChildren();
        if (value) { const label = document.createElement('span'); label.textContent = amount; const img = document.createElement('img'); const denom = denominations.filter(x => x * 100 <= value).at(-1) || 100; img.src = '/assets/trial/chip-' + denom + '.webp'; img.alt = ''; output.append(label,img); }
      }
      button.disabled = !synchronized || dealing || pending + chip * 100 > balance;
    }
    for (const button of $('chips').children) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.amount) === chip));
      button.disabled = dealing;
    }
    actions.confirm.disabled = !synchronized || dealing || !draftRound || pending <= sum(confirmedWagers);
    actions.confirm.setAttribute('aria-pressed', String(!!wagerRound && !draftRound));
    actions.cancel.disabled = !synchronized || dealing || !pending;
    actions.repeat.disabled = !synchronized || dealing || !!wagerRound || !sum(previous) || sum(previous) > balance;
    $('mobile-repeat').disabled=actions.repeat.disabled;
    positionMobileActions();

  }

  function roadCell({ winner, winningPoint, playerPair, bankerPair, ties = 0, col, row }, showPoints = false) {
    const cell = document.createElement('div');
    const symbol = document.createElement('span');
    cell.className = 'road-cell';
    if (col !== undefined) {
      cell.style.gridColumn = String(col + 1);
      cell.style.gridRow = String(row + 1);
    }
    symbol.className = winner;
    symbol.textContent = showPoints && winningPoint !== undefined ? winningPoint : names[winner];
    if (playerPair) cell.dataset.playerPair = 'true';
    if (bankerPair) cell.dataset.bankerPair = 'true';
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
    $('big-road').replaceChildren(...buildBigRoad(history).map(result => roadCell(result, true)));
    for (const [index, id] of ['big-eye', 'small-road', 'cockroach'].entries()) {
      $(id).replaceChildren(...derivedRoad(history, index + 1).map(result => roadCell(result)));
    }
    const entries = [
      ['莊', 'banker', history.filter(round => round.winner === 'banker').length],
      ['閒', 'player', history.filter(round => round.winner === 'player').length],
      ['和', 'tie', history.filter(round => round.winner === 'tie').length],
      ['莊對', 'banker', history.filter(round => round.bankerPair).length],
      ['閒對', 'player', history.filter(round => round.playerPair).length],
      ['總數', '', history.length],
    ];
    $('tally').replaceChildren(...entries.map(([label, side, count]) => {
      const line = document.createElement('div');
      line.className = side;
      const title = document.createElement('span');
      title.textContent = label;
      const value = document.createElement('b');
      value.textContent = count;
      line.append(title, value);
      return line;
    }));
    for (const side of ['banker', 'player']) $('ask-' + side).replaceChildren(...askMarkers(side));
    for (const road of document.querySelectorAll('.road-grid')) road.scrollLeft = road.scrollWidth;
  }

  function clearHands() {
    for (const side of ['player','banker']) {
      $(side + '-cards').replaceChildren();
      $('felt-' + side).replaceChildren();
      $(side + '-score').textContent = '–';
    }
  }

  function toRound([player, banker]) {
    const sequence = [['player', player[0]], ['banker', banker[0]], ['player', player[1]], ['banker', banker[1]]];
    if (player.length === 3) sequence.push(['player', player[2]]);
    if (banker.length === 3) sequence.push(['banker', banker[2]]);
    return describeRound(player, banker, sequence);
  }

  function setGlow(result) {
    for (const button of betButtons) {
      const side = button.dataset.bet;
      const won = !!result && (side === result.winner || result[side] === true || (side === 'luckySix' && result.luckySix > 0) || (side === 'playerDragon' && dragonReturn(result,'player') > 1) || (side === 'bankerDragon' && dragonReturn(result,'banker') > 1));
      button.classList.toggle('result-highlight', won);
      document.querySelector('[data-zone="'+side+'"]')?.classList.toggle('winner',won);
      document.querySelector('[data-glow="'+side+'"]')?.classList.toggle('winner',won);
    }
  }
  function cardSlot(side, index) {
    return shoe + ':' + round + ':' + side + ':' + (index + 1);
  }

  function prepareCards() {
    clearHands();
    for (const side of ['player', 'banker']) {
      for (let index = 0; index < 2; index++) {
        const card = document.createElement('span');
        card.className = 'card-face card-back';
        card.dataset.cardSlot = cardSlot(side, index);
        card.dataset.cardState = 'on-table';
        $('felt-' + side).append(card);
      }
      $(side + '-score').textContent = '';
    }
    visibleCards = 0;
  }

  function revealCard(side, card) {
    const scoreboard = $(side + '-cards');
    const slot = cardSlot(side, scoreboard.children.length);
    const hand = $('felt-' + side);
    let physical = hand.querySelector('[data-card-slot="' + slot + '"]');
    if (!physical) {
      physical = document.createElement('span');
      physical.dataset.cardSlot = slot;
      hand.append(physical);
    }
    physical.className = 'card-face';
    physical.style.backgroundPosition = ((rank(card) - 1) / 12 * 100) + '% ' + (Math.floor((card - 1) / 13) / 3 * 100) + '%';
    physical.dataset.cardState = 'revealed';
    const image = document.createElement('span');
    image.className = 'card-face';
    image.style.backgroundPosition = physical.style.backgroundPosition;
    image.setAttribute('role', 'img');
    image.setAttribute('aria-label', ranks[rank(card) - 1] + suits[Math.floor((card - 1) / 13)]);
    scoreboard.append(image);
  }
  function tickCountdown() {
    const remaining = Math.max(0, deadline - performance.now());
    const elapsed = Math.max(0, performance.now() - phaseStart);
    const closed = !synchronized || remaining <= 0;
    if (closed && synchronized && discardDraft()) refresh();
    const phase = !synchronized ? 'sync' : !closed ? 'open' : performance.now() >= collectAt ? 'reset' : 'reveal';
    const table = document.querySelector('.table');
    table.dataset.phase = phase;
    $('round-countdown').style.setProperty('--count-progress', Math.min(100,remaining/150));
    $('round-countdown').dataset.phase = phase;
    $('round-countdown').textContent = !synchronized ? '同步中' : String(Math.ceil(remaining/1000));
    document.querySelector('.scoreboard').hidden = phase !== 'reveal';
    if (displayPhase !== phase || displayKey !== shoe+':'+round) {
      const changedRound = displayKey !== shoe + ':' + round;
      displayPhase = phase; displayKey = shoe+':'+round;
      footage?.stop();
      if (phase === 'reveal') footage?.start();
      const banner=$('phase-banner');
      $('round-result').hidden=true;
      banner.hidden=true;
      if ((phase==='open' && remaining>13500) || (phase==='reveal' && elapsed<1500)) {
        banner.textContent=phase==='open'?'開始下注':'停止下注';
        banner.dataset.kind=phase; cue(phase);
        banner.hidden=false;
        banner.getAnimations().forEach(a=>a.cancel());
        banner.animate([{opacity:0,transform:'translateY(5px) scale(.97)'},{opacity:1,transform:'translateY(0) scale(1)',offset:.18},{opacity:1,offset:.72},{opacity:0}],{duration:1350,fill:'both'}).onfinish=()=>{banner.hidden=true;};
      }
      if (phase === 'reset') { clearHands(); visibleCards=0; setGlow(null); shownWagers=null; }
      if (phase === 'open' || phase === 'sync') { if (changedRound || phase !== 'open' || visibleCards || !$('felt-player').children.length) prepareCards(); setGlow(null); shownWagers=null; }
      if (phase === 'reveal') { if (changedRound || visibleCards || !$('felt-player').children.length) prepareCards(); setGlow(null); shownWagers={...wagers}; }
    }
    if (phase === 'reveal') {
      while (visibleCards < publicCards.length && (!footage || footage.allows(visibleCards))) {
        const [side, card] = publicCards[visibleCards++];
        revealCard(side, card);
        $(side + '-score').textContent = total(publicCards.slice(0, visibleCards)
          .filter(([owner]) => owner === side).map(([, value]) => value));
      }
      if (phaseRound && visibleCards === publicCards.length) {
        setGlow(phaseRound);
        const result = $('round-result');
        result.textContent = phaseRound.winner === 'tie' ? '和局' : names[phaseRound.winner] + '贏';
        result.dataset.winner = phaseRound.winner;
        result.hidden = false;
      }
    }
    if (closed !== dealing) { dealing=closed; refresh(); }
    clearTimeout(countdownTimer);
    countdownTimer=setTimeout(tickCountdown,100);
  }

  function settleWager(snapshot) {
    if (!wagerRound) return;
    const key=wagerRound.shoe+':'+wagerRound.round;
    if(settledKey===key)return;
    const hands = wagerRound.shoe === snapshot.shoe ? snapshot.hands
      : wagerRound.shoe === snapshot.shoe - 1 ? snapshot.previousHands : null;
    const hand = hands?.[wagerRound.round - 1];
    if (!hand && wagerRound.shoe >= snapshot.shoe - 1) return;
    const stake = sum(confirmedWagers);
    // If the tab missed more than an entire shoe, release the uncollected stake.
    lastSettlement = hand ? settlement(confirmedWagers, toRound(hand), wagerRound.noCommission) - stake : 0;
    balance += lastSettlement;
    settledKey=key;
    lastStake = stake;
    previous = { ...confirmedWagers };
    wagers = emptyWagers();
    confirmedWagers = emptyWagers();
    wagerRound = undefined;
    draftRound = undefined;
    saveLedger();
  }

  let lastDisplayed = '';
  async function pollTable() {
    try {
      const response=await fetch('/api/trial/table',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(!response.ok) throw new Error('Table unavailable');
      const snapshot=await response.json();
      const elapsed=snapshot.serverNow-snapshot.closesAt;
      const current=snapshot.hands.length===snapshot.round ? toRound(snapshot.hands.at(-1)) : null;
      const newRound=shoe!==snapshot.shoe || round!==snapshot.round;
      if(newRound || elapsed>=0) discardDraft();
      settleWager(snapshot);
      if (newRound) {
        if (settledKey !== snapshot.shoe + ':' + snapshot.round) {
          lastStake = 0;
          lastSettlement = 0;
        }
        activeBet = null;
        shownWagers = null;
      }
      shoe=snapshot.shoe; round=snapshot.round;
      phaseRound=current;
      const [player, banker] = snapshot.revealed;
      publicCards = [
        ...player.slice(0, 2).map(card => ['player', card]),
        ...banker.slice(0, 2).map(card => ['banker', card]),
        ...player.slice(2).map(card => ['player', card]),
        ...banker.slice(2).map(card => ['banker', card]),
      ];
      phaseStart=performance.now()-elapsed;
      collectAt=phaseStart+((snapshot.collectAt ?? snapshot.closesAt + 11000)-snapshot.closesAt);
      deadline=phaseStart;
      synchronized=true;
      history=snapshot.hands.map(toRound);
      tickCountdown();
      const key=shoe+':'+history.length;
      if(lastDisplayed!==key){lastDisplayed=key; renderRoads(); syncOriginalAssistant();}
      refresh();
      if(newRound) syncOriginalAssistant();
    } catch {
      synchronized=false; deadline=0; phaseRound=null; publicCards=[]; tickCountdown();
      $('status').textContent='正在重新同步試玩桌';
    } finally {setTimeout(pollTable,400);}
  }

  for (const button of betButtons) button.addEventListener('click', () => {
    const cost = chip * 100;
    if (!synchronized || dealing || performance.now() >= deadline || sum(wagers) + cost > balance) return;
    lastStake = 0;
    activeBet=button;
    wagers[button.dataset.bet] += cost;
    draftRound = { shoe, round };
    $('status').textContent = '籌碼暫存・請按確認下注';
    refresh();
  });
  actions.cancel.addEventListener('click', () => {
    if (!synchronized || dealing || performance.now() >= deadline) return;
    lastStake = 0;
    if (draftRound) {
      discardDraft();
      $('status').textContent = '已取消待確認籌碼・原已確認下注保留';
    } else {
      wagers = emptyWagers(); confirmedWagers = emptyWagers(); wagerRound = undefined;
      saveLedger();
      $('status').textContent = '已取消下注・籌碼全數退回';
    }
    refresh();
  });
  actions.repeat.addEventListener('click', () => {
    if (synchronized && !dealing && !wagerRound && performance.now() < deadline && sum(previous) && sum(previous) <= balance) {
      wagers = { ...previous };
      activeBet=betButtons.find(button=>previous[button.dataset.bet]>0) || null;
      draftRound = { shoe, round };
      $('status').textContent = '已帶入上局籌碼・請按確認下注';
    }
    refresh();
  });
  $('mobile-repeat').addEventListener('click',()=>actions.repeat.click());
  const rules = $('side-bet-rules');
  $('show-side-bet-rules').addEventListener('click', () => rules.showModal());
  actions.confirm.addEventListener('click', () => {
    if (!synchronized || dealing || performance.now() >= deadline || sum(wagers) <= sum(confirmedWagers) || !draftRound || draftRound.shoe !== shoe || draftRound.round !== round) return;
    confirmedWagers = {...wagers};
    wagerRound = { shoe, round, noCommission };
    draftRound = undefined;
    saveLedger();
    $('status').textContent = '下注已確認・倒數結束自動開牌';
    refresh();
  });
  refresh();
  renderRoads();
  tickCountdown();
  void pollTable();
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#trial-chat-form');
  const input = document.querySelector('#trial-chat-input');
  const list = document.querySelector('#trial-chat-messages');
  const status = document.querySelector('#trial-chat-status');
  const log = list.parentElement;
  const sendButton = form.querySelector('button');
  const endpoint = '/api/trial/chat';
  let history;
  let requestVersion = 0;

  async function refreshChat() {
    const version = ++requestVersion;
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('聊天室暫時無法連線');
    const next = await response.text();
    if (version !== requestVersion || history === next) return;
    const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    const entries = next ? next.split('\n') : [];
    list.replaceChildren(...entries.map(message => {
      const item = document.createElement('li');
      item.textContent = message;
      return item;
    }));
    history = next;
    if (follow) log.scrollTop = log.scrollHeight;
  }

  function setChatStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  async function pollChat() {
    try {
      if (!document.hidden) await refreshChat();
    } catch {
      if (history === undefined && status.hidden) setChatStatus('聊天室連線中…');
    } finally {
      if (history !== undefined && status.textContent === '聊天室連線中…') setChatStatus('');
      setTimeout(pollChat, 1800);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || sendButton.disabled) return;
    sendButton.disabled = true;
    setChatStatus('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'X-Trial-Chat': '1', 'Content-Type': 'text/plain;charset=UTF-8' },
        body: message,
      });
      if (!response.ok) {
        setChatStatus(response.status === 400 ? await response.text() : '發送失敗，請再試一次');
        return;
      }
      if (input.value.trim() === message) input.value = '';
      await refreshChat().catch(() => setChatStatus('已送出，等待聊天室同步'));
      log.scrollTop = log.scrollHeight;
    } catch {
      setChatStatus('連線中斷，請確認訊息是否已送出');
    } finally {
      sendButton.disabled = false;
    }
  });

  pollChat();
}
