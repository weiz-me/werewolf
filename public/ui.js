// 主屏幕和手机共用的界面小零件
const COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#84cc16', '#06b6d4', '#eab308', '#8b5cf6', '#64748b', '#f43f5e', '#10b981', '#0ea5e9'];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const colorOf = (seat) => COLORS[(seat - 1) % COLORS.length];
const av = (seat, cls = '') => `<span class="av ${cls}" style="--c:${colorOf(seat)}">${seat}</span>`;

// 背景场景：晚上星空 + 月亮 + 亮灯的村庄；body 加上 daytime 后月落日出
const SCENE = `<div class="sky night"></div><div class="sky day"></div>
<div class="stars"><i class="s1"></i><i class="s2"></i></div>
<div class="moon"></div><div class="sun"></div>
<div class="cloud c1"></div><div class="cloud c2"></div><div class="cloud c3"></div>
<svg class="land" viewBox="0 0 1440 360" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <defs><filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
  <path class="far" d="M0 205 C180 150 360 160 520 190 C700 228 860 150 1040 158 C1220 166 1330 205 1440 190 L1440 360 L0 360Z"/>
  <rect class="house" x="600" y="200" width="70" height="60"/><polygon class="roof" points="590,203 635,166 680,203"/>
  <rect class="house" x="690" y="188" width="92" height="72"/><polygon class="roof" points="680,191 736,148 792,191"/>
  <rect class="house" x="800" y="164" width="38" height="96"/><polygon class="roof" points="795,167 819,122 843,167"/>
  <rect class="house" x="852" y="206" width="66" height="54"/><polygon class="roof" points="845,209 885,178 925,209"/>
  <g filter="url(#glow)">
    <rect class="win" x="626" y="218" width="16" height="16" rx="2"/><rect class="win" x="705" y="206" width="16" height="16" rx="2"/>
    <rect class="win" x="750" y="206" width="16" height="16" rx="2"/><rect class="win" x="811" y="184" width="16" height="22" rx="8"/>
    <rect class="win" x="877" y="222" width="16" height="14" rx="2"/>
  </g>
  <path class="near" d="M0 272 C220 232 420 252 640 278 C860 304 1060 238 1260 248 C1350 252 1400 264 1440 260 L1440 360 L0 360Z"/>
  <polygon class="pine" points="120,268 140,206 160,268"/><polygon class="pine" points="160,264 176,218 192,264"/>
  <polygon class="pine" points="1180,252 1200,192 1220,252"/><polygon class="pine" points="1222,250 1240,202 1258,250"/>
  <polygon class="pine" points="1290,256 1304,216 1318,256"/>
</svg>`;
function mountScene() {
  if (document.getElementById('scene')) return;
  const s = document.createElement('div');
  s.id = 'scene';
  s.innerHTML = SCENE;
  document.body.prepend(s);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountScene);
else mountScene();

// 某个动画只播放一次（重新渲染时直接显示最终状态）
const _seen = new Set();
const once = (k) => (_seen.has(k) ? false : (_seen.add(k), true));

// 玩家卡片。o: {pick, sel, size, tag, stat, statOk, marks:[座位号], cls}
function pcard(p, o = {}) {
  const cls = ['pcard', o.cls || '', p.alive === false ? 'dead' : '', o.sel ? 'sel' : ''].join(' ');
  const inner = `${o.tag ? `<span class="tag">${o.tag}</span>` : ''}${av(p.seat, o.size || 'lg')}<div class="nm">${esc(p.name)}</div>` +
    (o.stat ? `<span class="stat ${o.statOk ? 'ok' : ''}">${o.stat}</span>` : '') +
    (o.marks && o.marks.length ? `<div class="badges">${o.marks.map((s) => `<span class="badge static">${av(s, 'sm')}</span>`).join('')}</div>` : '');
  return o.pick ? `<button class="${cls}" data-pick="${p.id}">${inner}</button>` : `<div class="${cls}">${inner}</div>`;
}

// 计票揭晓：每张票变成投票人的彩色小头像，依次出现在被投的人身上
function voteBoard(S, animate, size = 'lg') {
  const v = S.voteResult;
  const detail = v.detail;
  const T = detail.length * 0.45 + 0.9; // 所有票揭晓完之后再公布结果
  const nameOf = (seat) => esc(S.players.find((p) => p.seat === seat)?.name || '');
  const cardFor = (voters, inner) => voters.map((d) => `<span class="badge" style="--i:${detail.indexOf(d)}">${av(d.from, 'sm')}</span>`).join('');
  const cards = S.players.map((p) => {
    const voters = detail.filter((d) => d.to === p.seat);
    const isOut = v.out === p.seat;
    const last = voters.length ? Math.max(...voters.map((d) => detail.indexOf(d))) : 0;
    return `<div class="pcard ${isOut ? 'out' : p.alive ? '' : 'dead'}" style="--od:${T}s">
      ${voters.length ? `<span class="vcount" style="--cd:${last * 0.45 + 0.4}s">${voters.length}</span>` : ''}
      ${p.alive || isOut ? '' : '<span class="tag">💀</span>'}
      ${av(p.seat, size)}<div class="nm">${esc(p.name)}</div><div class="badges">${cardFor(voters)}</div></div>`;
  }).join('');
  const skippers = detail.filter((d) => d.to === null);
  const skipCard = `<div class="pcard skip">
    ${skippers.length ? `<span class="vcount" style="--cd:${Math.max(...skippers.map((d) => detail.indexOf(d))) * 0.45 + 0.4}s">${skippers.length}</span>` : ''}
    <div class="skipic">🚫</div><div class="nm">弃票</div><div class="badges">${cardFor(skippers)}</div></div>`;
  const res = v.out
    ? `<span class="wolf-c" style="display:inline-flex;align-items:center;gap:10px">${av(v.out, 'sm')} ${v.out}号 ${nameOf(v.out)} 被放逐</span>`
    : `<span>${v.tie ? '平票，' : ''}无人出局</span>`;
  return `<div class="vwrap ${animate ? '' : 'noanim'}"><div class="vb">${cards}${skipCard}</div><div class="res" style="--d:${T}s">${res}</div></div>`;
}
