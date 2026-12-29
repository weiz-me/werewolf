// 主屏幕和手机共用的界面小零件
const COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#84cc16', '#06b6d4', '#eab308', '#8b5cf6', '#64748b', '#f43f5e', '#10b981', '#0ea5e9'];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const colorOf = (seat) => COLORS[(seat - 1) % COLORS.length];
const av = (seat, cls = '') => `<span class="av ${cls}" style="--c:${colorOf(seat)}">${seat}</span>`;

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
