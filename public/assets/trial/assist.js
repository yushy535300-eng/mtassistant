'use strict';

const assist = document.getElementById('matrix-assist');
const toggle = document.getElementById('assist-toggle');
const handle = document.getElementById('assist-drag');
const outcomeLabels = { player: '閒', banker: '莊', tie: '和' };

function showAssist(visible) {
  assist.hidden = !visible;
  toggle.hidden = visible;
  toggle.setAttribute('aria-expanded', String(visible));
}

toggle.addEventListener('click', () => showAssist(true));
document.getElementById('assist-close').addEventListener('click', () => {
  showAssist(false);
  toggle.focus();
});

document.addEventListener('trial:state', ({ detail }) => {
  const latest = detail.winners.at(-1);
  const decisions = detail.winners.filter(winner => winner !== 'tie');
  const lastDecision = decisions.at(-1);
  let streak = 0;
  for (let i = decisions.length - 1; i >= 0 && decisions[i] === lastDecision; i--) streak++;
  document.getElementById('assist-result').textContent = detail.dealing ? '開牌中' : outcomeLabels[latest] || '待開牌';
  document.getElementById('assist-pattern').textContent = streak > 1 ? outcomeLabels[lastDecision] + '連 ' + streak : '–';
  const format = value => (value > 0 ? '+' : '') + (value / 100).toLocaleString('zh-TW');
  document.getElementById('assist-net').textContent = format(detail.net);
  document.getElementById('assist-pnl').textContent = format(detail.pnl);
  document.getElementById('assist-shoe').textContent = '第 ' + detail.shoe + ' 靴';
  document.getElementById('assist-road').replaceChildren(...detail.winners.map(winner => {
    const stone = document.createElement('span');
    stone.className = winner;
    stone.textContent = outcomeLabels[winner];
    return stone;
  }));
});

let drag;
function positionAssist(x, y) {
  assist.style.inset = Math.max(0, Math.min(y, innerHeight - assist.offsetHeight)) + 'px auto auto ' +
    Math.max(0, Math.min(x, innerWidth - assist.offsetWidth)) + 'px';
}
handle.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
  const bounds = assist.getBoundingClientRect();
  drag = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  handle.setPointerCapture(event.pointerId);
});
handle.addEventListener('pointermove', event => {
  if (drag && handle.hasPointerCapture(event.pointerId)) positionAssist(event.clientX - drag.x, event.clientY - drag.y);
});
handle.addEventListener('lostpointercapture', () => { drag = undefined; });
window.addEventListener('resize', () => {
  if (assist.hidden || !assist.style.inset) return;
  const bounds = assist.getBoundingClientRect();
  positionAssist(bounds.left, bounds.top);
});
