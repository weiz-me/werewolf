// 狼人杀 局域网服务器 — 零依赖，Node 18+
// 用法: node server.js   然后电脑打开 http://localhost:3000/host ，手机打开屏幕上显示的地址
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const PUB = path.join(__dirname, 'public');
const MIN_PLAYERS = 4;
const MAX_PLAYERS = 16;
const ROLE_NAMES = { wolf: '狼人', seer: '预言家', witch: '女巫', hunter: '猎人', villager: '村民' };
const ROLE_ORDER = ['wolf', 'seer', 'witch', 'hunter', 'villager'];
const GODS = ['seer', 'witch', 'hunter'];
const RULES = { side: '屠边（神职全灭或村民全灭，狼人胜）', count: '人数（狼人数 ≥ 好人数，狼人胜）' };

// 房间设置（换局保留）
const settings = {
  config: { wolf: 2, seer: 1, witch: 1, hunter: 0, villager: 2 },
  rule: 'side',
};

// 按人数推荐的配置
function suggested(n) {
  const c = { wolf: n >= 9 ? 3 : n >= 6 ? 2 : 1, seer: 1, witch: n >= 5 ? 1 : 0, hunter: n >= 7 ? 1 : 0, villager: 0 };
  c.villager = Math.max(0, n - c.wolf - c.seer - c.witch - c.hunter);
  return c;
}
const configTotal = () => Object.values(settings.config).reduce((a, b) => a + b, 0);

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------- 游戏状态 ----------------
function fresh(players) {
  return {
    phase: 'lobby', // lobby | night_wolf | night_seer | night_witch | day | vote | day_result | over
    day: 0,
    players, // {id, name, seat, role, alive, cause}
    rule: settings.rule,
    wolfVotes: {},
    wolfAgreed: false,
    nightKill: null,
    poison: null,
    seerDone: false,
    seerLog: [],
    potions: { save: true, poison: true },
    witchDone: false,
    lastDeaths: null,
    votes: {},
    voteResult: null,
    hunter: null, // 待开枪的猎人 id
    shot: null, // {hunter, target}
    winner: null,
    log: [],
  };
}
let G = fresh([]);

let timer = null;
function later(ms, fn) {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; fn(); broadcast(); }, ms);
}
function cancelTimer() { clearTimeout(timer); timer = null; }

const byId = (id) => G.players.find((p) => p.id === id);
const alive = () => G.players.filter((p) => p.alive);
const ofRole = (r) => G.players.filter((p) => p.role === r);
const aliveRole = (r) => alive().filter((p) => p.role === r);
const seats = (list) => list.map((s) => s + '号').join('、');
// 角色已死时也等一段随机时间，避免暴露身份信息
const fakeDelay = () => 5000 + Math.random() * 4000;

function reseat() { G.players.forEach((p, i) => (p.seat = i + 1)); }

function kill(p, cause) {
  if (!p || !p.alive) return null;
  p.alive = false;
  p.cause = cause;
  return p;
}

function startGame() {
  const roles = shuffle(ROLE_ORDER.flatMap((r) => Array(settings.config[r]).fill(r)));
  G = fresh(G.players.map((p, i) => ({ id: p.id, name: p.name, seat: p.seat, role: roles[i], alive: true, cause: null })));
  startNight();
}

function startNight() {
  Object.assign(G, {
    day: G.day + 1, phase: 'night_wolf', wolfVotes: {}, wolfAgreed: false, nightKill: null, poison: null,
    seerDone: false, seerOk: false, witchDone: false, lastDeaths: null, voteResult: null, votes: {}, shot: null, hunter: null,
  });
}

// 夜晚依次：狼人 → 预言家 → 女巫；本局没有的角色直接跳过，已死的角色假装等一会
function toSeer() {
  if (!ofRole('seer').length) return toWitch();
  G.phase = 'night_seer';
  if (!aliveRole('seer').length) later(fakeDelay(), toWitch);
}

function toWitch() {
  if (!ofRole('witch').length) return resolveNight();
  G.phase = 'night_witch';
  if (!aliveRole('witch').length) later(fakeDelay(), resolveNight);
}

function resolveNight() {
  const dead = [kill(byId(G.nightKill), 'wolf'), kill(byId(G.poison), 'poison')].filter(Boolean);
  G.lastDeaths = dead.map((p) => p.seat).sort((a, b) => a - b);
  G.log.push(`第${G.day}夜：${dead.length ? seats(G.lastDeaths) + ' 死亡' : '平安夜'}`);
  G.phase = 'day';
  if (checkWin()) return;
  const h = dead.find((p) => p.role === 'hunter' && p.cause === 'wolf');
  if (h) G.hunter = h.id;
}

function tally() {
  const counts = {};
  for (const t of Object.values(G.votes)) if (t !== 'skip') counts[t] = (counts[t] || 0) + 1;
  let max = 0, top = [];
  for (const [id, c] of Object.entries(counts)) {
    if (c > max) { max = c; top = [id]; } else if (c === max) top.push(id);
  }
  const out = top.length === 1 ? byId(top[0]) : null;
  G.voteResult = {
    out: out ? out.seat : null,
    tie: top.length > 1,
    detail: Object.entries(G.votes)
      .map(([f, t]) => ({ from: byId(f).seat, to: t === 'skip' ? null : byId(t).seat }))
      .sort((a, b) => a.from - b.from),
  };
  G.phase = 'day_result';
  if (out) {
    kill(out, 'vote');
    G.log.push(`第${G.day}天：${out.seat}号 被放逐`);
    if (checkWin()) return;
    if (out.role === 'hunter') G.hunter = out.id;
  } else {
    G.log.push(`第${G.day}天：${top.length > 1 ? '平票' : '全部弃票'}，无人出局`);
  }
}

function checkWin() {
  const w = aliveRole('wolf').length;
  const good = alive().filter((p) => p.role !== 'wolf');
  if (w === 0) G.winner = 'good';
  else if (G.rule === 'count') { if (w >= good.length) G.winner = 'wolf'; }
  else {
    const godsGone = G.players.some((p) => GODS.includes(p.role)) && !good.some((p) => GODS.includes(p.role));
    const villagersGone = ofRole('villager').length && !good.some((p) => p.role === 'villager');
    if (godsGone || villagersGone || good.length === 0) G.winner = 'wolf';
  }
  if (G.winner) {
    G.phase = 'over';
    G.hunter = null;
    cancelTimer();
    return true;
  }
  return false;
}

function hunterShoot(p, targetId) {
  let t = null;
  if (targetId !== 'none') {
    t = byId(targetId);
    if (!t || !t.alive || t.id === p.id) throw new Error('目标无效');
    kill(t, 'hunter');
  }
  G.shot = { hunter: p.seat, target: t ? t.seat : null };
  G.log.push(t ? `猎人 ${p.seat}号 开枪带走了 ${t.seat}号` : `猎人 ${p.seat}号 选择不开枪`);
  G.hunter = null;
  if (t && G.phase === 'day') G.lastDeaths = [...G.lastDeaths, t.seat];
  checkWin();
}

// ---------------- 玩家操作 ----------------
function playerAction(p, a) {
  if (a.type === 'shoot') {
    if (G.hunter !== p.id) throw new Error('现在不能开枪');
    return hunterShoot(p, a.target);
  }
  if (!p.alive) throw new Error('你已出局');
  const target = (id) => {
    const t = byId(id);
    if (!t || !t.alive) throw new Error('目标无效');
    return t;
  };
  switch (a.type) {
    case 'wolf': {
      if (G.phase !== 'night_wolf' || p.role !== 'wolf') throw new Error('现在不能行动');
      const choice = a.target === 'none' ? 'none' : target(a.target).id;
      if (G.wolfAgreed && G.wolfVotes[p.id] === choice) break; // 重复点同一个人不重新计时
      G.wolfVotes[p.id] = choice;
      const vs = aliveRole('wolf').map((w) => G.wolfVotes[w.id]);
      if (vs.every((v) => v && v === vs[0])) {
        G.wolfAgreed = true;
        G.nightKill = vs[0] === 'none' ? null : vs[0];
        later(2500, toSeer);
      } else {
        G.wolfAgreed = false;
        G.nightKill = null;
        cancelTimer();
      }
      break;
    }
    case 'seer': {
      if (G.phase !== 'night_seer' || p.role !== 'seer' || G.seerDone) throw new Error('现在不能行动');
      const t = target(a.target);
      if (t.id === p.id) throw new Error('不能查验自己');
      G.seerDone = true;
      G.seerLog.push({ day: G.day, seat: t.seat, name: t.name, wolf: t.role === 'wolf' });
      later(30000, toWitch); // 30 秒没点「看完了」也会自动继续
      break;
    }
    case 'seerok': {
      if (G.phase !== 'night_seer' || p.role !== 'seer' || !G.seerDone) throw new Error('现在不能行动');
      if (G.seerOk) break; // 重复点击不重新计时
      G.seerOk = true;
      later(1000, toWitch);
      break;
    }
    case 'witch': {
      if (G.phase !== 'night_witch' || p.role !== 'witch' || G.witchDone) throw new Error('现在不能行动');
      if (a.save) {
        if (!G.potions.save || !G.nightKill) throw new Error('无法使用解药');
        if (G.nightKill === p.id) throw new Error('女巫不能自救');
        G.potions.save = false;
        G.nightKill = null;
      } else if (a.poison) {
        if (!G.potions.poison) throw new Error('毒药已用完');
        const t = target(a.poison);
        if (t.id === p.id) throw new Error('不能毒自己');
        G.poison = t.id;
        G.potions.poison = false;
      }
      G.witchDone = true;
      later(2000, resolveNight);
      break;
    }
    case 'vote': {
      if (G.phase !== 'vote') throw new Error('现在不是投票时间');
      G.votes[p.id] = a.target === 'skip' ? 'skip' : target(a.target).id;
      if (alive().every((x) => G.votes[x.id])) later(1500, tally);
      break;
    }
    default:
      throw new Error('未知操作');
  }
}

// ---------------- 主持(大屏)操作 ----------------
function hostAction(a) {
  const lobby = G.phase === 'lobby';
  switch (a.type) {
    case 'config': {
      if (!lobby) throw new Error('游戏中不能修改');
      if (!(a.role in settings.config)) throw new Error('未知身份');
      settings.config[a.role] = Math.max(0, Math.min(8, settings.config[a.role] + (a.delta > 0 ? 1 : -1)));
      break;
    }
    case 'auto':
      if (!lobby) throw new Error('游戏中不能修改');
      settings.config = suggested(Math.max(G.players.length, MIN_PLAYERS));
      break;
    case 'rule':
      if (!lobby) throw new Error('游戏中不能修改');
      settings.rule = settings.rule === 'side' ? 'count' : 'side';
      G.rule = settings.rule;
      break;
    case 'start':
      if (!lobby) throw new Error('游戏已开始');
      if (G.players.length < MIN_PLAYERS) throw new Error(`至少需要 ${MIN_PLAYERS} 人`);
      if (configTotal() !== G.players.length) throw new Error(`身份数 ${configTotal()} 和人数 ${G.players.length} 不一致`);
      if (settings.config.wolf < 1) throw new Error('至少要 1 个狼人');
      startGame();
      break;
    case 'vote':
      if (G.phase !== 'day') throw new Error('现在不能投票');
      if (G.hunter) throw new Error('等猎人开枪');
      G.phase = 'vote';
      G.votes = {};
      break;
    case 'tally':
      if (G.phase !== 'vote') throw new Error('现在不在投票');
      cancelTimer();
      tally();
      break;
    case 'night':
      if (G.phase !== 'day_result') throw new Error('现在不能进入黑夜');
      if (G.hunter) throw new Error('等猎人开枪');
      startNight();
      break;
    case 'force': // 有人掉线卡住时使用
      cancelTimer();
      if (G.hunter) hunterShoot(byId(G.hunter), 'none');
      else if (G.phase === 'night_wolf') toSeer();
      else if (G.phase === 'night_seer') toWitch();
      else if (G.phase === 'night_witch') resolveNight();
      else throw new Error('现在没有卡住的步骤');
      break;
    case 'reset':
      cancelTimer();
      G = fresh(G.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, role: null, alive: true, cause: null })));
      break;
    case 'kick':
      if (!lobby) throw new Error('游戏中不能移除玩家');
      G.players = G.players.filter((p) => p.id !== a.id);
      reseat();
      break;
    default:
      throw new Error('未知操作');
  }
}

// ---------------- 视图(每个人看到的信息不同) ----------------
const started = () => G.phase !== 'lobby';

function summary(c) {
  return ROLE_ORDER.filter((r) => c[r]).map((r) => `${ROLE_NAMES[r]}×${c[r]}`).join('  ');
}

function publicView() {
  const cfg = started() ? ROLE_ORDER.reduce((o, r) => ((o[r] = ofRole(r).length), o), {}) : settings.config;
  return {
    phase: G.phase,
    day: G.day,
    lastDeaths: G.lastDeaths,
    voteResult: G.voteResult,
    votedCount: Object.keys(G.votes).length,
    votedSeats: G.phase === 'vote' ? Object.keys(G.votes).map((id) => byId(id).seat) : [], // 只公开谁投了，不公开投给谁
    aliveCount: alive().length,
    hunterPending: !!G.hunter,
    shot: G.shot,
    winner: G.winner,
    reveal: G.phase === 'over' ? G.players.map((p) => ({ seat: p.seat, role: p.role, alive: p.alive })) : null,
    log: G.log,
    roleNames: ROLE_NAMES,
    roleOrder: ROLE_ORDER,
    config: cfg,
    configTotal: started() ? G.players.length : configTotal(),
    roleSummary: summary(cfg),
    rule: G.rule,
    ruleName: RULES[G.rule],
    min: MIN_PLAYERS,
  };
}

function hostView() {
  return {
    ...publicView(),
    host: true,
    cloud: !!PUBLIC_URL,
    urls: lanUrls(),
    players: G.players.map((p) => ({ id: p.id, seat: p.seat, name: p.name, alive: p.alive, online: (online.get(p.id) || 0) > 0 })),
  };
}

function playerView(p) {
  const isWolf = p.role === 'wolf';
  const v = {
    ...publicView(),
    me: { id: p.id, seat: p.seat, name: p.name, alive: p.alive, role: p.role, cause: p.cause },
    players: G.players.map((x) => ({
      id: x.id, seat: x.seat, name: x.name, alive: x.alive,
      mate: started() && isWolf && x.role === 'wolf' && x.id !== p.id,
    })),
    myVote: G.votes[p.id] || null,
    canShoot: G.hunter === p.id,
  };
  if (isWolf && G.phase === 'night_wolf') {
    v.wolf = {
      votes: aliveRole('wolf').map((w) => {
        const t = G.wolfVotes[w.id];
        return { seat: w.seat, name: w.name, me: w.id === p.id, target: t === 'none' ? 'none' : byId(t)?.seat || null };
      }),
      myTarget: G.wolfVotes[p.id] || null,
      agreed: G.wolfAgreed,
    };
  }
  if (p.role === 'seer') v.seer = { log: G.seerLog, canCheck: G.phase === 'night_seer' && p.alive && !G.seerDone, done: G.seerDone, ok: G.seerOk };
  if (p.role === 'witch') {
    const acting = G.phase === 'night_witch' && p.alive && !G.witchDone;
    v.witch = {
      canAct: acting,
      save: G.potions.save,
      poison: G.potions.poison,
      // 解药用掉后就看不到谁被杀
      victim: acting && G.potions.save && G.nightKill ? byId(G.nightKill).seat : null,
      canSave: acting && G.potions.save && !!G.nightKill && G.nightKill !== p.id,
    };
  }
  return v;
}

// ---------------- 网络 ----------------
const clients = new Set(); // {res, id, host}
const online = new Map();

function send(c) {
  let data;
  if (c.host) data = hostView();
  else {
    const p = byId(c.id);
    data = p ? playerView(p) : { unknown: true, phase: G.phase };
  }
  c.res.write(`data: ${JSON.stringify(data)}\n\n`);
}
function broadcast() { for (const c of clients) send(c); }

// 部署在 Render 上时用公网地址
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '';
function lanUrls() {
  if (PUBLIC_URL) return [PUBLIC_URL];
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, url: `http://${a.address}:${PORT}` });
    }
  }
  out.sort((a, b) => (a.name === 'en0' ? -1 : b.name === 'en0' ? 1 : 0));
  return out.map((o) => o.url);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 1e4) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && !url.pathname.startsWith('/events')) {
    console.log(new Date().toLocaleTimeString(), req.socket.remoteAddress.replace('::ffff:', ''), req.url);
  }
  try {
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const c = { res, id: url.searchParams.get('id'), host: url.searchParams.has('host') };
      clients.add(c);
      if (c.id) online.set(c.id, (online.get(c.id) || 0) + 1);
      send(c);
      if (c.id) broadcast();
      req.on('close', () => {
        clients.delete(c);
        if (c.id) { online.set(c.id, (online.get(c.id) || 1) - 1); broadcast(); }
      });
      return;
    }

    if (url.pathname === '/healthz') return json(res, 200, { ok: true });

    // MCP 链接（Streamable HTTP），给小智或其他 MCP 客户端用：https://<域名>/mcp
    if (url.pathname === '/mcp') {
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type, mcp-session-id, mcp-protocol-version, authorization',
        'access-control-allow-methods': 'POST, OPTIONS',
      };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      if (req.method !== 'POST') { res.writeHead(405, { ...cors, allow: 'POST', 'content-type': 'text/plain; charset=utf-8' }); return res.end('MCP endpoint: POST JSON-RPC here'); }
      let body;
      try { body = await readBody(req); } catch {
        res.writeHead(400, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      }
      const { makeGame, httpMcp } = require('./xiaozhi/xiaozhi-mcp');
      const out = await httpMcp(makeGame(`http://127.0.0.1:${PORT}`), body);
      if (!out) { res.writeHead(202, cors); return res.end(); }
      res.writeHead(200, { ...cors, 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out));
    }

    if (req.method === 'POST' && url.pathname === '/api/join') {
      const b = await readBody(req);
      const existing = b.id && byId(b.id);
      if (existing) return json(res, 200, { id: existing.id });
      const name = String(b.name || '').trim().slice(0, 12);
      if (!name) return json(res, 400, { error: '请输入名字' });
      if (G.phase !== 'lobby') return json(res, 400, { error: '游戏已经开始了，请等下一局' });
      if (G.players.length >= MAX_PLAYERS) return json(res, 400, { error: '人数已满' });
      if (G.players.some((p) => p.name === name)) return json(res, 400, { error: '这个名字已被使用' });
      const p = { id: crypto.randomUUID(), name, seat: G.players.length + 1, role: null, alive: true, cause: null };
      G.players.push(p);
      broadcast();
      return json(res, 200, { id: p.id });
    }

    if (req.method === 'POST' && url.pathname === '/api/leave') {
      const b = await readBody(req);
      if (G.phase === 'lobby') { G.players = G.players.filter((p) => p.id !== b.id); reseat(); broadcast(); }
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/action') {
      const b = await readBody(req);
      const p = byId(b.id);
      if (!p) return json(res, 400, { error: '找不到玩家' });
      playerAction(p, b);
      broadcast();
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/host') {
      hostAction(await readBody(req));
      broadcast();
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET') {
      const file = url.pathname === '/' ? 'player.html' : url.pathname === '/host' ? 'host.html' : url.pathname.slice(1);
      const fp = path.join(PUB, path.normalize(file));
      if (!fp.startsWith(PUB) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream', 'cache-control': 'no-store' });
      return fs.createReadStream(fp).pipe(res);
    }

    res.writeHead(404);
    res.end();
  } catch (e) {
    json(res, 400, { error: e.message || String(e) });
  }
});

setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 20000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n🐺 狼人杀服务器已启动\n');
  console.log(`  主屏幕(电脑):  http://localhost:${PORT}/host`);
  for (const u of lanUrls()) console.log(`  手机加入:      ${u}`);
  console.log('\n  手机需要和电脑连同一个 WiFi，按 Ctrl+C 结束\n');
  // 设置了小智 MCP 接入点时，服务器自己连上小智，让小智当主持人
  if (process.env.XIAOZHI_MCP_ENDPOINT) {
    const { makeGame, connectXiaozhi } = require('./xiaozhi/xiaozhi-mcp');
    connectXiaozhi({
      endpoint: process.env.XIAOZHI_MCP_ENDPOINT,
      game: makeGame(`http://127.0.0.1:${PORT}`),
      log: (...a) => console.log('[小智]', ...a),
    });
  }
});
