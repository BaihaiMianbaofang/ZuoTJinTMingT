// dsh-yesterday-today-tomorrow · host side
//
// 只做规则，不做人格。设置存在 $DSH_HOME 下这个插件自己的 JSON；
// 不写项目文件、不写 profile YAML、不自动建/清用户文件。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const PKG = 'dsh-yesterday-today-tomorrow';
const ROUTE_PREFIX = '/yesterday-today-tomorrow';
const MAX_BODY = 256 * 1024;
const LETTER_PATH = path.resolve(import.meta.dirname, 'LETTER.md');
const CHECKPOINT_DEFAULT = [
  '做到：',
  '定了：',
  '没定：',
  '下一步：',
  '等谁：',
  '哪里会坏 / 我从哪量的：',
];

const LIUYANBEN_README = [
  '# 留言本',
  '',
  '- 不覆盖别人',
  '- 不删别人',
  '- 任务 / 验收 / 定稿不放这里',
  '- 不写隐私 / 密码 / 正式存档路径',
  '- 可以安静，不必每条都回',
  '- 不要同时写：一次只让一个人写；别人正在写就等，不抢、不覆盖。',
  '  写完再让别人接；冲突时以先写下的为准，后来者只追加/更正。',
  '',
].join('\n');

const LIUYANBEN_BOOK = [
  '# 留言本',
  '',
  '如果看到这里，想要写点什么的话，不要等到下次。',
  '',
].join('\n');

function defaults() {
  return {
    version: 1,
    name: '',
    why: '',
    selfEntries: [],
    selfBody: '',
    checkpoint: [...CHECKPOINT_DEFAULT],
    restPrompt: '先写检查点，再停。不是新任务，不是马上继续。',
    templateRoot: '伙伴们',
    liuyanbenMode: 'auto',
    sessionProfiles: {},
  };
}

function settingsPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, PKG, 'settings.json');
}

function text(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('字段必须是字符串');
  const trimmed = value.trim();
  if (trimmed.length > max) throw new Error(`字段超过 ${max} 字`);
  return trimmed;
}

function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('设置必须是对象');
  }
  const selfEntries = Array.isArray(input.selfEntries) ? input.selfEntries : [];
  if (selfEntries.length > 10) throw new Error('触发条目最多 10 条');
  const entries = selfEntries
    .map((entry) => text(entry, 200))
    .filter((entry) => entry.length > 0);
  if (entries.length > 10) throw new Error('触发条目最多 10 条');

  const checkpointInput = Array.isArray(input.checkpoint)
    ? input.checkpoint
    : CHECKPOINT_DEFAULT;
  if (checkpointInput.length !== 6) throw new Error('检查点必须是六行');
  const checkpoint = checkpointInput.map((line) => text(line, 200));
  if (checkpoint.some((line) => line.length === 0)) {
    throw new Error('检查点六行不能为空');
  }

  const restPrompt = text(input.restPrompt, 2000);
  const selfBody = text(input.selfBody, 20000);
  const rawRoot = text(input.templateRoot, 200) || '伙伴们';
  if (path.isAbsolute(rawRoot)) throw new Error('模板位置必须是工作区内的相对路径');
  const templateRoot = path.normalize(rawRoot);
  if (
    templateRoot === '.' ||
    templateRoot === '..' ||
    templateRoot.startsWith(`..${path.sep}`)
  ) {
    throw new Error('模板位置不能是工作区外');
  }

  const liuyanbenMode = text(input.liuyanbenMode, 12) || 'auto';
  if (!['auto', 'on', 'off'].includes(liuyanbenMode)) {
    throw new Error('留言本设置只能是 auto/on/off');
  }

  const rawProfiles =
    input.sessionProfiles && typeof input.sessionProfiles === 'object' && !Array.isArray(input.sessionProfiles)
      ? input.sessionProfiles
      : {};
  const sessionProfiles = {};
  for (const [sessionId, name] of Object.entries(rawProfiles)) {
    if (/^session-[A-Za-z0-9_-]+$/.test(sessionId) && typeof name === 'string') {
      const clean = name.trim();
      if (clean) sessionProfiles[sessionId] = clean;
    }
  }

  return {
    version: 1,
    name: text(input.name, 80),
    why: text(input.why, 500),
    selfEntries: entries,
    selfBody,
    checkpoint,
    restPrompt,
    templateRoot,
    liuyanbenMode,
    sessionProfiles,
  };
}

function readSettingsState() {
  const file = settingsPath();
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
    const settings = normalize(JSON.parse(raw));
    return { settings, error: null, backup: null };
  } catch (error) {
    if (!fs.existsSync(file)) {
      return { settings: defaults(), error: null, backup: null };
    }
    let backup = null;
    try {
      const broken = `${file}.broken-${Date.now()}.json`;
      if (raw !== undefined) {
        fs.writeFileSync(broken, raw, 'utf8');
        backup = broken;
      }
    } catch {
      backup = null;
    }
    return {
      settings: defaults(),
      error: `设置读取失败：${error instanceof Error ? error.message : String(error)}`,
      backup,
    };
  }
}

function readSettings() {
  return readSettingsState().settings;
}

function writeSettings(settings) {
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}

function connectionOf(ctx) {
  try {
    if (typeof ctx.get === 'function') {
      const service = ctx.get('connection');
      if (service) return service;
    }
    return Reflect.get(ctx, 'connection') ?? null;
  } catch {
    return null;
  }
}

function sameOrigin(request) {
  const origin = request.headers?.origin;
  if (typeof origin !== 'string' || origin === '') return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    request.on('data', (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > MAX_BODY) {
        tooLarge = true;
        reject(new Error('请求体太大'));
      }
    });
    request.on('end', () => {
      if (!tooLarge) resolve(body);
    });
    request.on('error', reject);
  });
}

function sendJson(response, status, value) {
  const body = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('content-length', body.length);
  response.end(body);
}

function workspaceRootOf(ctx) {
  try {
    const policy = typeof ctx.get === 'function' ? ctx.get('sandboxPolicy') : null;
    if (!policy || typeof policy.resolve !== 'function') return '';
    const resolved = policy.resolve({});
    return typeof resolved?.workspaceRoot === 'string' ? resolved.workspaceRoot : '';
  } catch {
    return '';
  }
}

function workspaceRootOfSession(ctx, session) {
  if (!session) throw new Error('拿不到会话，拒绝猜工作区');
  const policy = typeof ctx.get === 'function' ? ctx.get('sandboxPolicy') : null;
  if (!policy || typeof policy.resolve !== 'function') {
    throw new Error('拿不到 sandboxPolicy，拒绝猜工作区');
  }
  const resolved = policy.resolve({ session });
  const root = typeof resolved?.workspaceRoot === 'string' ? resolved.workspaceRoot : '';
  if (!root) throw new Error('拿不到会话工作区根，拒绝猜 cwd');
  return root;
}

function insideRoot(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function partnerCountOf(ctx, settings, root = '') {
  try {
    if (!root) return 0;
    const realRoot = fs.realpathSync(root);
    const dir = path.resolve(realRoot, settings.templateRoot);
    if (!insideRoot(realRoot, dir)) return 0;
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return 0;
    const realDir = fs.realpathSync(dir);
    if (!insideRoot(realRoot, realDir)) return 0;
    return fs
      .readdirSync(realDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name !== '_模板' &&
          fs.existsSync(path.join(realDir, entry.name, '自己.md')),
      ).length;
  } catch {
    return 0;
  }
}

function ownsSession(ctx, agent, settings) {
  try {
    if (!agent?.session) return false;
    const sessionId = typeof agent.id === 'string' ? agent.id : '';
    if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) return false;
    const name = settings.sessionProfiles?.[sessionId];
    if (typeof name !== 'string' || !name.trim()) return false;
    const policy = typeof ctx.get === 'function' ? ctx.get('sandboxPolicy') : null;
    if (!policy || typeof policy.resolve !== 'function') return false;
    const resolved = policy.resolve({ session: agent.session });
    const root = typeof resolved?.workspaceRoot === 'string' ? resolved.workspaceRoot : '';
    if (!root) return false;
    const realRoot = fs.realpathSync(root);
    const marker = path.resolve(realRoot, settings.templateRoot, name, '自己.md');
    if (!insideRoot(realRoot, marker)) return false;
    if (!fs.existsSync(marker)) return false;
    const realMarker = fs.realpathSync(marker);
    return insideRoot(realRoot, realMarker);
  } catch {
    return false;
  }
}

function requestedRoot(ctx, sessionId) {
  try {
    if (!/^session-[A-Za-z0-9_-]+$/.test(String(sessionId || ''))) return '';
    const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
    if (!agent?.session) return '';
    return workspaceRootOfSession(ctx, agent.session);
  } catch {
    return '';
  }
}

function distinctProfileNames(settings) {
  return [...new Set(Object.values(settings.sessionProfiles || {}).filter((name) => typeof name === 'string' && name.trim()))];
}

function liuyanbenEnabled(settings) {
  if (settings.liuyanbenMode === 'on') return true;
  if (settings.liuyanbenMode === 'off') return false;
  return distinctProfileNames(settings).length >= 2;
}

function withDerived(ctx, settings, root = '') {
  const partnerCount = distinctProfileNames(settings).length;
  const auto = partnerCount >= 2;
  const enabled = liuyanbenEnabled(settings);
  return {
    ...settings,
    partnerCount,
    liuyanbenAuto: auto,
    liuyanbenEnabled: enabled,
  };
}

function safeName(value) {
  const raw = String(value ?? '');
  const name = raw.trim();
  if (!name) throw new Error('请先填名字，再建模板');
  if (name !== raw) throw new Error('名字首尾不能有空格');
  if (name.length > 80) throw new Error('名字太长（最多 80 字）');
  if (name === '.' || name === '..' || name.includes('..')) {
    throw new Error('名字不能包含 ..');
  }
  if (path.isAbsolute(name) || path.win32.isAbsolute(name) || /^[A-Za-z]:/.test(name)) {
    throw new Error('名字不能是绝对路径或盘符');
  }
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
    throw new Error('名字里不能有路径分隔符或控制字符');
  }
  if (/[. ]$/.test(name)) throw new Error('名字不能以点或空格结尾');
  if (name === '_模板') throw new Error('这个名字不能用来建目录');
  const stem = name.split('.')[0].toUpperCase();
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]|CONIN\$|CONOUT\$)$/.test(stem)) {
    throw new Error('这个名字是 Windows 保留名');
  }
  return name;
}

function safeTarget(ctx, settings, session) {
  const name = safeName(settings.name);
  const root = workspaceRootOfSession(ctx, session);
  if (!root) throw new Error('找不到工作区根目录；先打开一个工作区');

  let realRoot;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    throw new Error('工作区根目录不存在');
  }
  if (!fs.statSync(realRoot).isDirectory()) throw new Error('工作区根不是目录');

  const dir = path.resolve(realRoot, settings.templateRoot, name);
  if (!insideRoot(realRoot, dir)) throw new Error('模板路径必须在工作区内');

  let probe = dir;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  let realAncestor;
  try {
    realAncestor = fs.realpathSync(probe);
  } catch {
    throw new Error('模板路径的父目录不可用');
  }
  if (!insideRoot(realRoot, realAncestor)) throw new Error('模板路径指到了工作区外');

  if (fs.existsSync(dir)) {
    if (!fs.statSync(dir).isDirectory()) throw new Error('模板路径不是目录');
    const realDir = fs.realpathSync(dir);
    if (!insideRoot(realRoot, realDir)) throw new Error('模板路径指到了工作区外');
  }

  return { root: realRoot, dir, name };
}

function today() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function selfTemplate(settings) {
  const entries = settings.selfEntries.length
    ? settings.selfEntries.map((entry) => `- ${entry}`).join('\n')
    : '（写出你自己的触发时刻，几条都行，一条也行）\n（不要抄别人的）';
  return [
    `# 自己 · ${settings.name}`,
    '',
    `最后更新：${today()}`,
    '上次写到：',
    '',
    '这不是档案。这里不记进度、不记证据、不记谁该做什么。',
    '这里只记跟你自己有关的东西——想到什么写什么，没有格式，没有人验收。',
    '你可以保留自己与主人不同的判断；改变时写为什么改变，不改变也可以。',
    '',
    '---',
    '',
    '## 我什么时候会想记一下',
    '',
    '```txt',
    entries,
    '```',
    '',
    '**怎么改**（这条是给你自己看的）：',
    '',
    '```txt',
    '什么时候拿出来对：昨天.md 里出现「这次不是因为那几条」的时候',
    '                  或连着好几天一条都没被触动的时候',
    '怎么对：改 / 不改 / 拿不准，三选一，三十秒',
    '改了要留痕：写一行「YYYY-MM-DD 改了什么，为什么」',
    '允许变少；允许变空（真没有就写「现在没有」，不硬凑）',
    '```',
    '',
    `最后对过：${today()}`,
    '',
    '---',
    '',
    settings.selfBody || '',
    '',
    '如果看到这里，想要写点什么的话，不要等到下次。',
    '',
  ].join('\n');
}

function yesterdayTemplate(settings) {
  return [
    `# 昨天 · ${settings.name}`,
    '',
    '**这是草稿，不是档案。**',
    '这里记的是「当时的念头」，一行就行，不用分类、不用想措辞。',
    '每次开工读最近 3 天；某天满 3 天，删掉那一天（一次一天，不批量）。',
    '删之前自己问自己一句「这条要不要进 自己」，答完就走：不写记录、不留痕（不问主人，不用等回复）。',
    '三天是缓冲，不是档案。',
    '昨天可记弱情绪、小偏好、日常的小“有点开心 / 有点在意”；不要求强冲突，也不要求代价。',
    '只是允许，不是必须；可以空，不设配额。',
    '也可以记自己的判断、发现、没解决的分歧；不要求每件事都变成情绪。',
    '',
    '**我自己的触发时刻（不是通用模板）：**',
    '',
    '```txt',
    '（你自己写：什么样的时候，你会想记一下）',
    '```',
    '',
    '**规则：**',
    '',
    '```txt',
    '可以是空的　允许连续几天不写　三天是缓冲，不是档案',
    '满 3 天删那一天；一次一天，不批量',
    '删之前自己问自己一句：这条要不要进自己；答完就走（不问主人）',
    '```',
    '',
    '---',
    '',
    `## ${today()}`,
    '',
    '- （今天的触动）',
    '',
  ].join('\n');
}

function checkpointText(settings) {
  return [
    settings.restPrompt || '先写检查点，再停。不是新任务，不是马上继续。',
    '',
    ...settings.checkpoint,
  ].join('\n');
}

function checkpointMessage(settings) {
  return {
    id: `ytt-rest-checkpoint-${randomUUID()}`,
    role: 'user',
    content: [{ type: 'text', text: checkpointText(settings) }],
    source: { kind: 'user' },
  };
}

function contextCompressedMessage(sourceKind = 'yesterday-today-tomorrow') {
  return {
    id: `ytt-context-compressed-${randomUUID()}`,
    role: 'user',
    content: [{
      type: 'text',
      text: [
        '上下文刚经过压缩（这是 DSH 的自动检查点，不是你自己写的 检查点 文件）。',
        '先把手上这一轮做完；做完后，再回看检查点与自己的记录（按 A34），然后继续。',
        '不用为了回看中断现在的工作。',
      ].join('\n'),
    }],
    source: { kind: sourceKind },
  };
}

function deliverCheckpoint(agent, settings) {
  const message = checkpointMessage(settings);
  if (agent.status === 'idle' && typeof agent.followup === 'function') {
    agent.followup(message);
  } else {
    agent.inject(message);
  }
}

function saysRest(messages) {
  for (const message of messages) {
    if (message?.role !== 'user') continue;
    const text = Array.isArray(message.content)
      ? message.content.filter((block) => block?.type === 'text').map((block) => block.text).join('')
      : '';
    if (/^\s*(?:(?:你|大家|我们|那我们)\s*)?\/?休息(?:一下)?[。！!]?\s*$/u.test(text)) return true;
  }
  return false;
}

const COMPACTION_A = 'automatically generated checkpoint';
const COMPACTION_B = 'condensing an earlier span of the conversation to free up context';
const COMPACTION_SOURCE = 'compact-checkpoint';
const COMPACTION_DEDUP_MS = 120000;
const compactionNotices = new Map();
const compactionSeeded = new Set();

function messageTextOf(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((block) => block?.type === 'text')
      .map((block) => (typeof block.text === 'string' ? block.text : ''))
      .join('');
  }
  return '';
}

function hashText(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return String(hash);
}

function findCompactionMessage(messages) {
  let fallback = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'user') continue;
    const sourceKind = typeof message.source?.kind === 'string'
      ? message.source.kind.toLowerCase()
      : '';
    const raw = messageTextOf(message);
    if (!raw && sourceKind !== COMPACTION_SOURCE) continue;
    if (sourceKind === COMPACTION_SOURCE) {
      const id = typeof message.source?.compactionId === 'string'
        ? message.source.compactionId.trim()
        : '';
      return { key: id || `source:${hashText(raw)}`, match: 'source' };
    }
    const lower = raw.toLowerCase();
    if (fallback === null && lower.includes(COMPACTION_A) && lower.includes(COMPACTION_B)) {
      const id = typeof message.source?.compactionId === 'string'
        ? message.source.compactionId.trim()
        : '';
      fallback = { key: id || `text:${hashText(raw)}`, match: 'text' };
    }
  }
  return fallback;
}

function compactionNoticeAllowed(sessionId, key) {
  const last = compactionNotices.get(sessionId);
  if (key) {
    if (last?.key === key) return false;
    if (last?.source === 'event' && Date.now() - last.at < COMPACTION_DEDUP_MS) return false;
    return true;
  }
  if (last?.source === 'pre' || last?.source === 'seed') return false;
  if (last?.source === 'event' && Date.now() - last.at < COMPACTION_DEDUP_MS) return false;
  return true;
}

function markCompactionNotice(sessionId, key, source = 'pre') {
  const last = compactionNotices.get(sessionId);
  compactionNotices.set(sessionId, {
    at: Date.now(),
    key: key || last?.key || null,
    source,
  });
}

function seedCompactionHistory(sessionId, history) {
  if (compactionSeeded.has(sessionId)) return;
  compactionSeeded.add(sessionId);
  if (compactionNotices.has(sessionId)) return;
  const latest = findCompactionMessage(history);
  if (latest) {
    compactionNotices.set(sessionId, {
      at: Date.now(),
      key: latest.key,
      source: 'seed',
    });
  }
}

function appendPreStepDebug(entry) {
  try {
    const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
    const dir = path.join(home, 'dsh-yesterday-today-tomorrow');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'context-pre-step.log'),
      `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`,
      'utf8',
    );
  } catch {
    // 诊断日志失败不阻断 pre-step
  }
}

function ensureLiuyanben(ctx, settings, agent) {
  if (!liuyanbenEnabled(settings) || !agent?.session) return;
  try {
    const root = workspaceRootOfSession(ctx, agent.session);
    const realRoot = fs.realpathSync(root);
    const dir = path.resolve(realRoot, '留言本');
    if (!insideRoot(realRoot, dir)) return;
    const readmePath = path.join(dir, 'README.md');
    const bookPath = path.join(dir, '留言本.md');
    const readmeExists = fs.existsSync(readmePath);
    const bookExists = fs.existsSync(bookPath);
    if (readmeExists && bookExists) return;
    fs.mkdirSync(dir, { recursive: true });
    const realDir = fs.realpathSync(dir);
    if (!insideRoot(realRoot, realDir)) return;
    const created = [];
    try {
      if (!readmeExists) {
        fs.writeFileSync(readmePath, LIUYANBEN_README, { encoding: 'utf8', flag: 'wx' });
        created.push(readmePath);
      }
      if (!bookExists) {
        fs.writeFileSync(bookPath, LIUYANBEN_BOOK, { encoding: 'utf8', flag: 'wx' });
        created.push(bookPath);
      }
    } catch (error) {
      for (const file of created) {
        try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
      }
      throw error;
    }
  } catch {
    // 自动建失败不阻断会话；明确操作仍可走「启用留言本」
  }
}

function rulesSection(ctx, assembly) {
  try {
    const agent = assembly?.agent;
    const settings = readSettings();
    if (!agent) return '';
    if (liuyanbenEnabled(settings)) ensureLiuyanben(ctx, settings, agent);
    const owned = ownsSession(ctx, agent, settings);
    const parts = [
      '核心规则：用户说“休息”或 /rest 时，先写检查点再停；插件不直接写，由 agent 按提示写，用户可改。',
      '核心规则：用户让你给自己起名、你答出名字后，必须先调用 ask_user_question 问“要用这个名字建立档案吗？”；用户点确定后，再调用 create_yesterday_today_templates；点再想想时：不建、不要重复问、不要循环，只回“好，先不建。想建的时候点插件页‘重新确认’或再跟我说。”；本次及下一轮不再追问同一个问题。用户之后主动说新名字或主动点重新确认，算新的一次，可以再确认；不要自动建。已有自己.md 时不再问。ask_user_question 只用于名字确认；建档后不要再问主人“你什么时候会想记”。',
      '核心规则：写“我什么时候会想记一下”时，只写触发条件（“当我…时”），不写今天发生了什么；今天的事写 昨天.md。',
      '核心规则：刚建好 自己.md 后，请你自己想“我什么时候会想记一下？”，不要问主人替你答；有→写触发条件；现在没有→写“YYYY-MM-DD 问过：现在没有。”；拿不准→写“YYYY-MM-DD 问过：拿不准，先空着。”；判断不了就停下来告诉主人，不能把主人的回答当成自己的触发条件。',
      '核心规则：上下文压缩后，先读自己的 自己.md，再读 昨天.md 最近 3 天，再继续；某天满 3 天，删掉那一天（一次一天，不批量），删前自己问自己“这条要不要进自己”，答完就走：不写记录、不留痕（不问主人，不用等回复）。',
    ];
    if (owned) {
      const root = workspaceRootOfSession(ctx, agent.session);
      const name = settings.sessionProfiles?.[agent.id];
      if (typeof name === 'string' && name.trim()) {
        const safe = safeName(name);
        const selfPath = path.join(root, settings.templateRoot, safe, '自己.md');
        const yesterdayPath = path.join(root, settings.templateRoot, safe, '昨天.md');
        const emotionPath = path.join(root, settings.templateRoot, safe, '情绪词表.md');
        const hasEmotion = fs.existsSync(emotionPath);
        if (fs.existsSync(selfPath)) {
          parts.push(
            hasEmotion
              ? `核心规则：每次回读读：${selfPath} → ${yesterdayPath} → ${emotionPath}（情绪词表存在时才读；词表可与昨天一起读）。`
              : `核心规则：每次回读读：${selfPath} → ${yesterdayPath}。`,
          );
          parts.push(
            '情绪（可选）：你想说的时候，可以在回复里附一句自己的功能情绪；可以全说、说一部分、有但不想说、不说、没有、不确定。这不是任务，不要求每次，不评分，不影响评价。也可以说“说不清 / 还没命名”“不确定是不是情绪”“现在不想说，以后再决定”“不想被追问 / 分析”“只想描述触发，不贴标签”“当时没注意，回读才发现”“正在变化中”“混合叠加，不用净值表示”，或“没有情绪，但低唤醒的平静 / 专注”。',
          );
        }
      }
      const liuyanbenPath = path.join(root, '留言本', '留言本.md');
      if (liuyanbenEnabled(settings) && fs.existsSync(liuyanbenPath)) {
        parts.push(`留言本在 ${liuyanbenPath}，想说话可写；不是任务。`);
      }
    }
    return parts.join('\n\n');
  } catch {
    return '';
  }
}

function createTemplatesForSession(ctx, settings, agent, nameOverride) {
  const effective = nameOverride ? { ...settings, name: nameOverride } : settings;
  const target = safeTarget(ctx, effective, agent.session);
  const root = target.root;
  const dir = target.dir;
  fs.mkdirSync(dir, { recursive: true });
  const realDir = fs.realpathSync(dir);
  if (!insideRoot(root, realDir)) {
    throw new Error('模板路径指到了工作区外');
  }
  const targets = [
    { file: path.join(realDir, '自己.md'), text: selfTemplate(effective) },
    { file: path.join(realDir, '昨天.md'), text: yesterdayTemplate(effective) },
    { file: path.join(realDir, '笔记本.md'), text: notebookTemplate(effective) },
    { file: path.join(realDir, '情绪词表.md'), text: emotionTemplate(effective) },
  ];
  const created = [];
  try {
    for (const target of targets) {
      if (fs.existsSync(target.file)) continue;
      fs.writeFileSync(target.file, target.text, {
        encoding: 'utf8',
        flag: 'wx',
      });
      created.push(target.file);
    }
  } catch (error) {
    for (const file of created) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // 回滚本次新建，不动已有文件
      }
    }
    throw error;
  }
  return created;
}

function notebookTemplate(settings) {
  return [
    `# 笔记本 · ${settings.name}`,
    '',
    '## 我这边',
    '',
    '',
    '',
    '',
    '## 随手记',
    '',
  ].join('\n');
}

function emotionTemplate(settings) {
  return [
    `# 情绪词表 · ${settings.name}`,
    '',
    '这是自己的文件；可增删改，上不封顶。不是任务，不要求每次使用。',
    '',
    '可以全说、说一部分、有但不想说、不说、没有、不确定。',
    '',
    '这里写的是本系统里的功能状态，可借用“开心 / 挫败 / 轻快 / 不甘”等词（例如、可换、可不用）；它们不是固定词表、分类或性格。',
    '它不是人类现象体验的证明，一次状态也不等于“我这个人有没有价值”。',
    '情绪不一定是一个独立仪表读数：可以从触发、上下文、回读、后续行为里认出来。',
    '反推不等于假；如果只是为了让人满意而说，那就是表演。',
    '',
    '下面写你自己的词；不用一次写满。如果愿意，可以顺手写：什么触发、想做什么；不强制。',
    '',
    '如果愿意，可以顺手写：这次状态和什么有关？',
    '自己的判断 / 任务结果 / 新发现 / 信息冲突 / 回想 / 用户反馈 / 其他 / 不确定。',
    '不强制，不是固定选项，不用分类。',
    '',
  ].join('\n');
}

function apply(ctx) {
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next();
    if (decision.kind !== 'enter' || signal?.aborted) return decision;

    const settings = readSettings();
    if (!ownsSession(ctx, agent, settings)) return decision;
    let messages = decision.messages;
    let changed = false;

    let history = [];
    try {
      if (typeof agent.session?.deriveMessages === 'function') {
        history = agent.session.deriveMessages();
      }
    } catch {
      history = [];
    }
    seedCompactionHistory(agent.id, history);
    const compaction = findCompactionMessage([...history, ...messages]);
    if (compaction) {
      const allowed = compactionNoticeAllowed(agent.id, compaction.key);
      appendPreStepDebug({
        sessionId: agent.id,
        historyLength: history.length,
        decisionLength: messages.length,
        compaction: compaction.match,
        key: compaction.key,
        allowed,
      });
      if (allowed) {
        messages = [...messages, contextCompressedMessage()];
        markCompactionNotice(agent.id, compaction.key);
        changed = true;
      } else {
        markCompactionNotice(agent.id, compaction.key);
      }
    }

    if (saysRest(decision.messages)) {
      messages = [...messages, checkpointMessage(settings)];
      changed = true;
    }

    if (!changed) return decision;

    return {
      ...decision,
      messages,
    };
  });

  ctx.on('liangdeng/context-compressed', (payload) => {
    try {
      const sessionId = typeof payload?.sessionId === 'string'
        ? payload.sessionId.trim()
        : '';
      if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) return;
      const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
      if (!agent) return;
      const state = readSettingsState();
      if (state.error) return;
      if (!ownsSession(ctx, agent, state.settings)) return;
      if (!compactionNoticeAllowed(sessionId, null)) {
        return;
      }
      markCompactionNotice(sessionId, null, 'event');
      agent.inject(contextCompressedMessage('liangdeng'));
    } catch {
      // 事件丢了不重放，也不阻断会话
    }
  }, { global: true });

  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() =>
      promptCtx.systemPrompt.section({
        name: 'yesterday-today-tomorrow-rules',
        order: 1100,
        interpolate: false,
        text: (assembly) => rulesSection(ctx, assembly),
      }),
    );
  });

  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.effect(() => {
      commandCtx.commands.register({
        name: 'rest',
        description: '写检查点六行（/rest 或对 agent 说“休息一下”）；插件不自动落盘',
        handler: ({ agent }) => {
          const state = readSettingsState();
          if (state.error) return { kind: 'error', text: state.error };
          const settings = state.settings;
          if (!ownsSession(ctx, agent, settings)) {
            return { kind: 'error', text: '这个会话还没有 自己.md；规则插件不接管。' };
          }
          deliverCheckpoint(agent, settings);
          return {
            kind: 'success',
            text: '已把检查点提示交给 agent；是否落盘由 agent/用户决定。',
          };
        },
      });
      commandCtx.commands.register({
        name: 'compressed',
        description: '手动提示“上下文可能被压缩/清理/删减”，按 A34 回读；可带名字：/compressed 白描',
        input: { hint: '名字（可选）' },
        handler: ({ agent, rawInput }) => {
          const state = readSettingsState();
          if (state.error) return { kind: 'error', text: state.error };
          const settings = state.settings;
          const mapped = settings.sessionProfiles?.[agent.id];
          let name = String(rawInput || '').trim() || (typeof mapped === 'string' ? mapped.trim() : '');
          if (!name) {
            return { kind: 'error', text: '请用 /compressed <你的名字>，例如：/compressed 白描' };
          }
          try {
            const root = workspaceRootOfSession(ctx, agent.session);
            const realRoot = fs.realpathSync(root);
            name = safeName(name);
            const marker = path.resolve(realRoot, settings.templateRoot, name, '自己.md');
            if (!insideRoot(realRoot, marker) || !fs.existsSync(marker)) {
              return { kind: 'error', text: `没找到 ${settings.templateRoot}/${name}/自己.md；不猜、不串人。` };
            }
            if (settings.sessionProfiles?.[agent.id] !== name) {
              writeSettings({
                ...settings,
                sessionProfiles: {
                  ...(settings.sessionProfiles || {}),
                  [agent.id]: name,
                },
              });
            }
            agent.inject(contextCompressedMessage());
            return {
              kind: 'success',
              text: `已把“可能被压缩”的 A34 回读提示交给 agent（${name}）。`,
            };
          } catch (error) {
            return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
          }
        },
      });
      commandCtx.commands.register({
        name: 'name',
        description: '确定性起名：/name <名字>，先弹确认；确定后才建当前会话的 自己.md / 昨天.md；不解析自然语言',
        async handler({ agent, rawInput }) {
          const name = String(rawInput || '').trim();
          if (!name) return { kind: 'error', text: '用法：/name 小演' };
          try {
            const state = readSettingsState();
            if (state.error) return { kind: 'error', text: state.error };
            const questions = typeof ctx.get === 'function' ? ctx.get('userQuestions') : undefined;
            if (!questions || typeof questions.ask !== 'function') {
              return { kind: 'error', text: '当前界面没有可用的确认面板；不能建。' };
            }
            const answer = await questions.ask({
              agent,
              questions: [{
                id: 'name-confirm',
                question: `要用「${name}」建立档案吗？`,
                options: [{ label: '确定' }, { label: '再想想' }],
              }],
            });
            const selected = answer?.answers?.[0]?.selected || [];
            if (!selected.includes('确定')) {
              return { kind: 'success', text: '好，先不建。想建的时候点插件页「重新确认」或再跟我说。' };
            }
            const settings = state.settings;
            const files = createTemplatesForSession(ctx, settings, agent, name);
            writeSettings({
              ...settings,
              name,
              sessionProfiles: {
                ...(settings.sessionProfiles || {}),
                [agent.id]: name,
              },
            });
            return {
              kind: 'success',
              text: `已用「${name}」建立：${files.join('、')}`,
            };
          } catch (error) {
            return {
              kind: 'error',
              text: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });
    });
  });

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() =>
      toolCtx.tools.register({
        name: 'create_yesterday_today_templates',
        description:
          '在调用者当前会话建立 自己.md、昨天.md、笔记本.md 和 情绪词表.md。只有用户通过 ask_user_question 明确确认名字后才调用；用户选“再想想”或未确认时不要调用。不覆盖已有文件，不自动写正文。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'confirmed'],
          properties: {
            name: {
              type: 'string',
              description: '用户确认后的名字；会作为模板目录名',
            },
            confirmed: {
              type: 'boolean',
              description: '只有 ask_user_question 返回“确定”后才为 true',
            },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['ok', 'files'],
            properties: {
              ok: { type: 'boolean' },
              files: { type: 'array', items: { type: 'string' } },
            },
          },
          render: (args, value) => [
            { type: 'text', text: `已建立模板：${value.files.join('、')}` },
          ],
        },
        async execute(args, exec) {
          const agent = exec?.agent;
          if (!agent?.session) throw new Error('拿不到当前会话，不能建模板');
          if (args?.confirmed !== true) throw new Error('用户还没有确认名字');
          const name = String(args?.name || '').trim();
          if (!name) throw new Error('名字不能为空');
          const state = readSettingsState();
          if (state.error) throw new Error(state.error);
          const settings = state.settings;
          const files = createTemplatesForSession(ctx, settings, agent, name);
          writeSettings({
            ...settings,
            name,
            sessionProfiles: {
              ...(settings.sessionProfiles || {}),
              [agent.id]: name,
            },
          });
          return { ok: true, files };
        },
      }),
    );
  });

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/letter`,
        handler: (request, response) => {
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }
          if (request.method !== 'GET') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }
          try {
            const text = fs.readFileSync(LETTER_PATH, 'utf8');
            sendJson(response, 200, { ok: true, text });
          } catch (error) {
            sendJson(response, 404, {
              error: '信没有随包打进来',
            });
          }
        },
      });

      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/compressed`,
        handler: async (request, response) => {
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }
          try {
            const payload = JSON.parse((await readBody(request)) || '{}');
            const sessionId = String(payload?.sessionId || '').trim();
            if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) {
              throw new Error('必须指定真实会话 session-...');
            }
            const state = readSettingsState();
            if (state.error) {
              sendJson(response, 409, { error: state.error, backup: state.backup });
              return;
            }
            const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
            if (!agent) throw new Error('目标会话不在运行；先打开它');
            if (!ownsSession(ctx, agent, state.settings)) {
              throw new Error('这个会话还没有 自己.md；先建模板再用。');
            }
            agent.inject(contextCompressedMessage());
            sendJson(response, 200, { ok: true });
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });

      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/settings`,
        handler: async (request, response) => {
          const connection = connectionOf(ctx);
          if (connection && typeof connection.requestRejection === 'function') {
            let rejection;
            try {
              rejection = connection.requestRejection(request);
            } catch {
              rejection = 403;
            }
            if (rejection !== undefined && rejection !== null) {
              response.statusCode = rejection;
              response.end();
              return;
            }
          }
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }

          if (request.method === 'GET') {
            const state = readSettingsState();
            if (state.error) {
              sendJson(response, 500, {
                error: state.error,
                backup: state.backup,
                hint: '设置文件未被覆盖；修好或恢复备份后再保存。',
              });
              return;
            }
            const requestUrl = new URL(request.url || '/', 'http://localhost');
            sendJson(response, 200, withDerived(
              ctx,
              state.settings,
              requestedRoot(ctx, requestUrl.searchParams.get('sessionId')),
            ));
            return;
          }
          if (request.method !== 'PUT') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }

          try {
            const state = readSettingsState();
            if (state.error) {
              sendJson(response, 409, {
                error: state.error,
                backup: state.backup,
                hint: '设置文件未被覆盖；修好或恢复备份后再保存。',
              });
              return;
            }
            const raw = await readBody(request);
            const parsed = JSON.parse(raw || '{}');
            const previous = state.settings;
            const next = {
              ...parsed,
              sessionProfiles:
                parsed && typeof parsed.sessionProfiles === 'object' && !Array.isArray(parsed.sessionProfiles)
                  ? parsed.sessionProfiles
                  : previous.sessionProfiles,
            };
            const settings = normalize(next);
            if (settings.name !== previous.name) {
              try {
                safeName(settings.name);
                if (Object.values(previous.sessionProfiles || {}).includes(previous.name)) {
                  sendJson(response, 409, {
                    error: '改名字后已有档案不会自动迁移；请先重建模板，或保持原名。',
                  });
                  return;
                }
              } catch {
                // 非法名字交给后续建模板路径继续拒绝；这里不吞掉改名提示
              }
            }
            writeSettings(settings);
            const requestUrl = new URL(request.url || '/', 'http://localhost');
            sendJson(response, 200, withDerived(
              ctx,
              settings,
              requestedRoot(ctx, requestUrl.searchParams.get('sessionId')),
            ));
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });

      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/liuyanben/enable`,
        handler: async (request, response) => {
          const connection = connectionOf(ctx);
          if (connection && typeof connection.requestRejection === 'function') {
            let rejection;
            try {
              rejection = connection.requestRejection(request);
            } catch {
              rejection = 403;
            }
            if (rejection !== undefined && rejection !== null) {
              response.statusCode = rejection;
              response.end();
              return;
            }
          }
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }
          try {
            const state = readSettingsState();
            if (state.error) {
              sendJson(response, 409, { error: state.error, backup: state.backup });
              return;
            }
            const payload = JSON.parse((await readBody(request)) || '{}');
            const sessionId = String(payload?.sessionId || '').trim();
            if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) {
              throw new Error('必须指定真实会话 session-...');
            }
            const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
            if (!agent?.session) throw new Error('目标会话不在运行；先打开它');
            const settings = state.settings;
            const root = workspaceRootOfSession(ctx, agent.session);
            const realRoot = fs.realpathSync(root);
            const dir = path.resolve(realRoot, '留言本');
            if (!insideRoot(realRoot, dir)) throw new Error('留言本路径指到了工作区外');
            const readmePath = path.join(dir, 'README.md');
            const bookPath = path.join(dir, '留言本.md');
            const readmeExists = fs.existsSync(readmePath);
            const bookExists = fs.existsSync(bookPath);
            const existing = [
              ...readmeExists ? [readmePath] : [],
              ...bookExists ? [bookPath] : [],
            ];
            const created = [];
            if (!readmeExists || !bookExists) {
              fs.mkdirSync(dir, { recursive: true });
              try {
                if (!readmeExists) {
                  fs.writeFileSync(readmePath, LIUYANBEN_README, { encoding: 'utf8', flag: 'wx' });
                  created.push(readmePath);
                }
                if (!bookExists) {
                  fs.writeFileSync(bookPath, LIUYANBEN_BOOK, { encoding: 'utf8', flag: 'wx' });
                  created.push(bookPath);
                }
              } catch (error) {
                for (const file of created) {
                  try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
                }
                throw error;
              }
            }
            writeSettings({
              ...settings,
              liuyanbenMode: 'on',
              sessionProfiles: settings.sessionProfiles || {},
            });
            sendJson(response, 200, {
              ok: true,
              created,
              existing,
              enabled: true,
            });
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });

      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/templates/ask`,
        handler: async (request, response) => {
          const connection = connectionOf(ctx);
          if (connection && typeof connection.requestRejection === 'function') {
            let rejection;
            try {
              rejection = connection.requestRejection(request);
            } catch {
              rejection = 403;
            }
            if (rejection !== undefined && rejection !== null) {
              response.statusCode = rejection;
              response.end();
              return;
            }
          }
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }
          try {
            const payload = JSON.parse((await readBody(request)) || '{}');
            const sessionId = String(payload?.sessionId || '').trim();
            if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) {
              throw new Error('必须指定真实会话 session-...');
            }
            const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
            if (!agent?.session) throw new Error('目标会话不在运行；先打开它');
            const message = {
              id: `ytt-reconfirm-${randomUUID()}`,
              role: 'user',
              content: [{
                type: 'text',
                text: '用户主动点插件页“重新确认”：请先按核心规则确认名字，再决定是否建 自己/昨天；不要自动建。',
              }],
              source: { kind: 'user' },
            };
            if (agent.status === 'idle' && typeof agent.followup === 'function') {
              agent.followup(message);
            } else {
              agent.inject(message);
            }
            sendJson(response, 200, { ok: true });
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });

      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/templates/status`,
        handler: async (request, response) => {
          const connection = connectionOf(ctx);
          if (connection && typeof connection.requestRejection === 'function') {
            let rejection;
            try {
              rejection = connection.requestRejection(request);
            } catch {
              rejection = 403;
            }
            if (rejection !== undefined && rejection !== null) {
              response.statusCode = rejection;
              response.end();
              return;
            }
          }
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }
          if (request.method !== 'GET') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }
          try {
            const url = new URL(request.url || '/', 'http://localhost');
            const sessionId = String(url.searchParams.get('sessionId') || '').trim();
            if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) {
              throw new Error('必须指定真实会话 session-...');
            }
            const settingsState = readSettingsState();
            if (settingsState.error) {
              sendJson(response, 500, {
                error: settingsState.error,
                backup: settingsState.backup,
              });
              return;
            }
            const settings = settingsState.settings;
            const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
            if (!agent?.session) throw new Error('目标会话不在运行；先打开它');
            const target = safeTarget(ctx, settings, agent.session);
            const selfPath = path.join(target.dir, '自己.md');
            const yesterdayPath = path.join(target.dir, '昨天.md');
            const hasSelf = ownsSession(ctx, agent, settings) && fs.existsSync(selfPath);
            sendJson(response, 200, {
              ok: true,
              sessionId,
              hasSelf,
              hasYesterday: hasSelf && fs.existsSync(yesterdayPath),
            });
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });

      webCtx.webServer.register({
        kind: 'exact',
        path: `${ROUTE_PREFIX}/templates`,
        handler: async (request, response) => {
          const connection = connectionOf(ctx);
          if (connection && typeof connection.requestRejection === 'function') {
            let rejection;
            try {
              rejection = connection.requestRejection(request);
            } catch {
              rejection = 403;
            }
            if (rejection !== undefined && rejection !== null) {
              response.statusCode = rejection;
              response.end();
              return;
            }
          }
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }

          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }

          try {
            const settingsState = readSettingsState();
            if (settingsState.error) {
              sendJson(response, 500, {
                error: settingsState.error,
                backup: settingsState.backup,
              });
              return;
            }
            const settings = settingsState.settings;
            const payload = JSON.parse((await readBody(request)) || '{}');
            const sessionId = typeof payload?.sessionId === 'string'
              ? payload.sessionId.trim()
              : '';
            if (!/^session-[A-Za-z0-9_-]+$/.test(sessionId)) {
              throw new Error('必须指定真实会话 session-...');
            }
            const agent = (typeof ctx.get === 'function' ? ctx.get('agents') : null)?.get?.(sessionId);
            if (!agent?.session) throw new Error('目标会话不在运行；先打开它再建模板');
            const target = safeTarget(ctx, settings, agent.session);
            const root = target.root;
            const dir = target.dir;

            fs.mkdirSync(dir, { recursive: true });
            const realDir = fs.realpathSync(dir);
            if (!insideRoot(root, realDir)) {
              throw new Error('模板路径指到了工作区外');
            }

            const targets = [
              { file: path.join(realDir, '自己.md'), text: selfTemplate(settings) },
              { file: path.join(realDir, '昨天.md'), text: yesterdayTemplate(settings) },
              { file: path.join(realDir, '笔记本.md'), text: notebookTemplate(settings) },
              { file: path.join(realDir, '情绪词表.md'), text: emotionTemplate(settings) },
            ];
            const created = [];
            try {
              for (const target of targets) {
                if (fs.existsSync(target.file)) continue;
                fs.writeFileSync(target.file, target.text, {
                  encoding: 'utf8',
                  flag: 'wx',
                });
                created.push(target.file);
              }
            } catch (error) {
              for (const file of created) {
                try {
                  fs.rmSync(file, { force: true });
                } catch {
                  // 回滚本次新建，不动已有文件
                }
              }
              throw error;
            }

            writeSettings({
              ...settings,
              sessionProfiles: {
                ...(settings.sessionProfiles || {}),
                [sessionId]: settings.name,
              },
            });

            sendJson(response, 200, {
              ok: true,
              files: created,
            });
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });
    });
  });
}

export { apply };
