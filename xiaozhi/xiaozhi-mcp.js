// 狼人杀 × 小智：让小智 AI 通过 MCP 当主持人
//
// 用法（任选一种）：
//   1. 本机运行：在 xiaozhi/.env 里填 XIAOZHI_MCP_ENDPOINT，然后  node xiaozhi/xiaozhi-mcp.js
//   2. 跟游戏服务器一起跑：给 server.js 设置环境变量 XIAOZHI_MCP_ENDPOINT（比如在 Render 后台）
//   3. 标准 stdio MCP 服务器（给 mcp_pipe.py / 其他 MCP 客户端用）：node xiaozhi/xiaozhi-mcp.js --stdio
//   查看当前播报文字：node xiaozhi/xiaozhi-mcp.js --status
//
// 零依赖，需要 Node 22+（自带 WebSocket 和 fetch）。
'use strict';
const fs = require('fs');
const path = require('path');

const ROLE = { wolf: '狼人', seer: '预言家', witch: '女巫', hunter: '猎人', villager: '村民' };
const ROLE_RULE = {
  wolf: '狼人每晚一起杀一个人，所有狼人要选同一个人才生效，也可以空刀',
  seer: '预言家每晚查验一个人是好人还是狼人',
  witch: '女巫有一瓶解药和一瓶毒药，各用一次，同一晚只能用一瓶，不能自救',
  hunter: '猎人被狼人杀死或被投票出局时可以开枪带走一个人，被毒死不能开枪',
  villager: '村民没有技能，靠发言和投票找狼人',
};
const TIMEOUT = 60000; // Render 免费版休眠后第一次唤醒要 30–50 秒

// ---------------- 访问游戏服务器 ----------------
function makeGame(baseUrl) {
  const base = String(baseUrl).replace(/\/+$/, '');

  // 读取主屏幕看到的公开状态（游戏进行中不含任何人的身份）
  async function state() {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), TIMEOUT);
    try {
      const r = await fetch(base + '/events?host=1', { signal: c.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rd = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await rd.read();
        if (done) throw new Error('连接中断');
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const line = block.split('\n').find((l) => l.startsWith('data: '));
          if (line) return JSON.parse(line.slice(6));
        }
      }
    } finally {
      clearTimeout(timer);
      c.abort();
    }
  }

  async function host(type) {
    const r = await fetch(base + '/api/host', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.error || 'HTTP ' + r.status);
      e.game = true;
      throw e;
    }
  }

  return { base, state, host };
}

// ---------------- 把状态变成适合朗读的中文 ----------------
const speakable = (s) => String(s || '').replace(/×(\d+)/g, '$1个').replace(/\s+/g, '，');

function describe(S) {
  const who = (seat) => {
    const p = S.players.find((x) => x.seat === seat);
    return p ? `${seat}号${p.name}` : `${seat}号`;
  };
  const alive = S.players.filter((p) => p.alive);
  const shot = S.shot ? (S.shot.target ? `猎人${S.shot.hunter}号开枪带走了${who(S.shot.target)}。` : `猎人${S.shot.hunter}号选择不开枪。`) : '';
  const hunter = S.hunterPending ? '现在等猎人决定是否开枪，开枪之前不能继续。' : '';
  const out = [];
  switch (S.phase) {
    case 'lobby': {
      const n = S.players.length;
      out.push(`现在在大厅，已加入${n}人${n ? '：' + S.players.map((p) => who(p.seat)).join('、') : ''}。`);
      out.push(`身份配置：${speakable(S.roleSummary) || '还没设置'}，共${S.configTotal}个身份。胜负规则是${S.ruleName}。`);
      if (n < S.min) out.push(`至少要${S.min}人才能开始。`);
      else if (S.configTotal !== n) out.push('身份数和人数不一致，可以按人数自动配置。');
      else out.push('人数和身份一致，可以开始游戏。');
      break;
    }
    case 'night_wolf':
    case 'night_seer':
    case 'night_witch': {
      const role = { night_wolf: '狼人', night_seer: '预言家', night_witch: '女巫' }[S.phase];
      out.push(`第${S.day}夜，${role}正在行动。请大家闭眼等待，夜晚会自动结束。`);
      break;
    }
    case 'day':
      out.push(`第${S.day}天，天亮了。${S.lastDeaths.length ? `昨晚${S.lastDeaths.map(who).join('、')}死亡。` : '昨晚是平安夜。'}${shot}${hunter}`);
      out.push(`现在还活着的有：${alive.map((p) => who(p.seat)).join('、')}。`);
      if (!S.hunterPending) out.push('请大家依次发言，发言结束后可以开始投票。');
      break;
    case 'vote': {
      const waiting = alive.filter((p) => !S.votedSeats.includes(p.seat));
      out.push(`第${S.day}天投票中，已经投了${S.votedCount}票，一共${S.aliveCount}人。`);
      out.push(waiting.length ? `还没投的有：${waiting.map((p) => who(p.seat)).join('、')}。全部投完会自动计票，也可以提前计票。` : '所有人都投完了，马上计票。');
      break;
    }
    case 'day_result': {
      const v = S.voteResult;
      out.push(v.out ? `投票结果：${who(v.out)}被放逐出局，请留遗言。` : v.tie ? '投票结果：平票，本轮没有人出局。' : '投票结果：没有人出局。');
      const counts = {};
      v.detail.forEach((d) => { const k = d.to == null ? 'skip' : d.to; counts[k] = (counts[k] || 0) + 1; });
      const parts = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k === 'skip' ? '弃票' : k + '号'}${c}票`);
      if (parts.length) out.push(`票数：${parts.join('，')}。`);
      out.push(shot + hunter);
      if (!S.hunterPending) out.push('接下来可以进入黑夜。');
      break;
    }
    case 'over':
      out.push(`游戏结束，${S.winner === 'wolf' ? '狼人' : '好人'}获胜！`);
      out.push(`身份揭晓：${S.reveal.map((r) => `${who(r.seat)}是${ROLE[r.role]}`).join('，')}。`);
      out.push('可以再来一局。');
      break;
  }
  return out.filter(Boolean).join('');
}

function rulesText(S) {
  const roles = Object.keys(ROLE).filter((r) => S.config[r] > 0);
  return `本局配置：${speakable(S.roleSummary)}。` +
    roles.map((r) => ROLE_RULE[r]).join('；') + '。' +
    '白天先公布昨晚谁死了，大家依次发言，然后投票，得票最多的人被放逐，平票没有人出局。' +
    `胜负规则：狼人全部出局好人获胜；${S.ruleName}。`;
}

// ---------------- MCP 工具 ----------------
const NO_ARGS = { type: 'object', properties: {} };
const TOOLS = [
  { name: 'werewolf_status', description: '查看狼人杀游戏当前进度：现在是什么阶段、第几天、昨晚谁死了、投票情况、谁赢了。有人问"现在什么情况""轮到谁了""谁死了""投票结果"时调用，然后把返回的文字原样播报出来。这个工具不会透露任何人的身份。' },
  { name: 'werewolf_start_game', description: '开始一局狼人杀（要在大厅，并且人数和身份数一致）。主持人说"开始游戏"时调用，然后播报返回的文字。', action: 'start', done: '游戏开始了，身份已经发到每个人的手机上。' },
  { name: 'werewolf_auto_config', description: '按当前人数自动配置身份数量（狼人、预言家、女巫、猎人、村民）。人数和身份数不一致、或者主持人说"自动配置"时调用。', action: 'auto', done: '已经按人数自动配置好身份。' },
  { name: 'werewolf_start_vote', description: '白天发言结束，开始投票。主持人说"开始投票""发言结束"时调用。', action: 'vote', done: '发言结束，请大家在手机上投票。' },
  { name: 'werewolf_tally_votes', description: '结束投票并马上计票，公布被放逐的人。主持人说"计票""投票结束""公布结果"时调用，然后播报结果。', action: 'tally', done: '' },
  { name: 'werewolf_next_night', description: '公布投票结果之后进入下一个黑夜。主持人说"进入黑夜""天黑了""下一晚"时调用。', action: 'night', done: '' },
  { name: 'werewolf_skip_step', description: '有人手机掉线导致夜晚或猎人开枪卡住时，跳过当前这一步。只有主持人明确说"跳过"时才调用。', action: 'force', done: '已经跳过当前步骤。' },
  { name: 'werewolf_new_game', description: '结束当前这局并回到大厅（玩家保留），用于"再来一局"。游戏还没结束时，只有主持人明确说"结束这局"才能调用。', action: 'reset', done: '已经回到大厅，可以开始新的一局。' },
  { name: 'werewolf_rules', description: '介绍本局狼人杀的规则：有哪些身份、每个身份的技能、怎么投票、怎么算赢。有人问规则或某个身份怎么玩时调用。' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], isError });

async function callTool(game, name) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return text('没有这个工具：' + name, true);
  try {
    if (name === 'werewolf_rules') return text(rulesText(await game.state()));
    if (tool.action) {
      try {
        await game.host(tool.action);
      } catch (e) {
        if (!e.game) throw e;
        const S = await game.state();
        return text(`没办法执行：${e.message}。${describe(S)}`, true);
      }
      await sleep(300); // 等服务器状态更新
    }
    return text((tool.done || '') + describe(await game.state()));
  } catch (e) {
    return text(`连不上狼人杀游戏服务器（${game.base}）：${e.message}。请确认游戏网页已经打开。`, true);
  }
}

async function handle(game, msg) {
  const { method, params } = msg;
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'werewolf', version: '1.0.0' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: NO_ARGS })) };
    case 'tools/call':
      return callTool(game, params && params.name);
    default: {
      const e = new Error('Method not found: ' + method);
      e.code = -32601;
      throw e;
    }
  }
}

// 处理一条 JSON-RPC 消息，返回要回的消息；通知（没有 id）和对方的回复返回 null
async function reply(game, msg) {
  if (!msg || typeof msg !== 'object' || msg.id == null || !msg.method) return null;
  try {
    return { jsonrpc: '2.0', id: msg.id, result: await handle(game, msg) };
  } catch (err) {
    return { jsonrpc: '2.0', id: msg.id, error: { code: err.code || -32603, message: err.message || String(err) } };
  }
}

function onMessage(game, raw, send) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  reply(game, msg).then((r) => r && send(r));
}

// MCP Streamable HTTP：POST 一条（或一批）JSON-RPC，直接回 JSON
async function httpMcp(game, body) {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => reply(game, m)))).filter(Boolean);
    return out.length ? out : null;
  }
  return reply(game, body);
}

// ---------------- 连接小智 MCP 接入点 ----------------
// 日志里只显示域名，不打印带 token 的完整地址
const safeUrl = (u) => { try { return new URL(u).host; } catch { return '(地址格式不对)'; } };

function connectXiaozhi({ endpoint, game, log = console.log }) {
  let delay = 2000, stopped = false, ws = null;
  function open() {
    ws = new WebSocket(endpoint);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { delay = 2000; log(`已连接小智 MCP 接入点（${safeUrl(endpoint)}），游戏地址 ${game.base}`); };
    ws.onmessage = (ev) => {
      const raw = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8');
      onMessage(game, raw, (obj) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj) + '\n'); });
    };
    ws.onerror = () => {}; // 之后一定会触发 onclose
    ws.onclose = (ev) => {
      if (stopped) return;
      log(`和小智的连接断开（${ev.code}），${Math.round(delay / 1000)} 秒后重连`);
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 600000);
    };
  }
  open();
  return { stop() { stopped = true; if (ws) ws.close(); } };
}

// ---------------- stdio 模式 ----------------
function startStdio(game) {
  const rl = require('readline').createInterface({ input: process.stdin });
  rl.on('line', (line) => onMessage(game, line, (obj) => process.stdout.write(JSON.stringify(obj) + '\n')));
  process.stderr.write(`狼人杀 MCP（stdio）已启动，游戏地址 ${game.base}\n`);
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

if (require.main === module) {
  loadEnv(path.join(__dirname, '.env'));
  const game = makeGame(process.env.WEREWOLF_URL || 'https://werewolf-65to.onrender.com');
  if (process.argv.includes('--stdio')) {
    startStdio(game);
  } else if (process.argv.includes('--status')) {
    game.state().then((S) => console.log(describe(S)), (e) => { console.error('连不上游戏：' + e.message); process.exit(1); });
  } else {
    const endpoint = process.env.XIAOZHI_MCP_ENDPOINT;
    if (!endpoint) {
      console.error('请先在 xiaozhi/.env 里填 XIAOZHI_MCP_ENDPOINT（小智控制台 → 智能体配置 → MCP 设置里复制的 wss:// 地址）');
      process.exit(1);
    }
    connectXiaozhi({ endpoint, game, log: (...a) => console.log(new Date().toLocaleTimeString(), ...a) });
  }
}

module.exports = { makeGame, describe, rulesText, handle, reply, onMessage, httpMcp, connectXiaozhi, TOOLS };
