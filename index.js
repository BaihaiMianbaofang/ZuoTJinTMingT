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
const CHECKPOINT_DEFAULT = [
  '做到：',
  '定了：',
  '没定：',
  '下一步：',
  '等谁：',
  '哪里会坏 / 我从哪量的：',
];

const PROJECT_RULES = [
  {
    id: 'incident3',
    name: '事故三行',
    effect: '每条规则带“发生了什么 / 改了哪条 / 哪里还会坏”',
    why: '不带事故，规则会被当格言照抄',
  },
  {
    id: 'look-first',
    name: '先看再问',
    effect: '报空白前先查已有',
    why: '“没找到”常被说成“没有”',
  },
  {
    id: 'snapshot',
    name: '没快照不覆盖',
    effect: '改共用文件前先留快照',
    why: '覆盖是默认动作，备份是额外动作',
  },
  {
    id: 'cheap-image',
    name: '图比真界面便宜',
    effect: '纯视觉先出 A/B/C 静态图',
    why: '改真界面五版，不如一张图',
  },
  {
    id: 'empty-dir',
    name: '空目录',
    effect: '不提前建空壳',
    why: '没有 = 还没做，空壳 = 看起来做了',
  },
  {
    id: 'read-numbers',
    name: '报数现读',
    effect: '数字现读文件',
    why: '凭记忆报数会错',
  },
  {
    id: 'no-swallow',
    name: '失败不吞',
    effect: '失败要给原因',
    why: '“点了没反应”比“为什么失败”更坏',
  },
  {
    id: 'acceptance',
    name: '验收≠定稿',
    effect: '通过 ≠ 生效',
    why: '签字才算',
  },
  {
    id: 'single-truth',
    name: '单一真相',
    effect: '别在两处改同一个东西',
    why: '两个副本会分叉',
  },
  {
    id: 'visible-rules',
    name: '规则可见性',
    effect: '告诉新人规则在哪',
    why: '新人会去翻文件，然后以为没有',
  },
];

function projectRulesDefault() {
  return Object.fromEntries(PROJECT_RULES.map((rule) => [rule.id, true]));
}

function defaults() {
  return {
    version: 1,
    name: '',
    why: '',
    selfEntries: [],
    selfBody: '',
    checkpoint: [...CHECKPOINT_DEFAULT],
    restPrompt: '先写检查点，再停。不是新任务，不是马上继续。',
    templateRoot: '伙伴档案',
    liuyanbenMode: 'auto',
    projectRulesEnabled: false,
    projectRules: projectRulesDefault(),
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
  const rawRoot = text(input.templateRoot, 200) || '伙伴档案';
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

  const rawRules =
    input.projectRules && typeof input.projectRules === 'object' && !Array.isArray(input.projectRules)
      ? input.projectRules
      : {};
  const projectRules = {};
  for (const rule of PROJECT_RULES) {
    projectRules[rule.id] = rawRules[rule.id] !== false;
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
    projectRulesEnabled: input.projectRulesEnabled === true,
    projectRules,
  };
}

function readSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    return normalize(JSON.parse(raw));
  } catch {
    return defaults();
  }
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

function partnerCountOf(ctx, settings) {
  try {
    const root = workspaceRootOf(ctx);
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

function activeProjectRules(settings) {
  if (settings.projectRulesEnabled !== true) return [];
  return PROJECT_RULES.filter((rule) => settings.projectRules?.[rule.id] !== false);
}

function ownsSession(ctx, agent, settings) {
  try {
    if (!agent?.session) return false;
    const name = safeName(settings.name);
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

function withDerived(ctx, settings) {
  const partnerCount = partnerCountOf(ctx, settings);
  const auto = partnerCount >= 2;
  const enabled =
    settings.liuyanbenMode === 'on'
      ? true
      : settings.liuyanbenMode === 'off'
        ? false
        : auto;
  return {
    ...settings,
    partnerCount,
    liuyanbenAuto: auto,
    liuyanbenEnabled: enabled,
    projectRulesCatalog: PROJECT_RULES,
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
    : '';
  return [
    `# 自己 · ${settings.name}`,
    '',
    `最后更新：${today()}`,
    '上次写到：',
    '',
    '这不是档案，是给自己看的草稿；可以改，也可以不改。',
    '怎么改：改 / 不改 / 拿不准，留痕。',
    '',
    '## 我什么时候会想记一下',
    '',
    entries,
    '',
    settings.selfBody || '',
    '',
    '',
    '如果看到这里，想要写点什么的话，不要等到下次。',
    '',
  ].join('\n');
}

function yesterdayTemplate() {
  return [
    '# 昨天',
    '',
    '草稿，不是档案。',
    '允许空，允许连续不写。',
    '读完后由用户/AI 手动清空；插件不自动清。',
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
    if (/^\s*(休息|休息一下|\/休息)[。！!]?\s*$/u.test(text)) return true;
  }
  return false;
}

function rulesSection(ctx, assembly) {
  try {
    const agent = assembly?.agent;
    const settings = readSettings();
    if (!agent || !ownsSession(ctx, agent, settings)) return '';
    const parts = [
      '核心规则：用户说“休息”或 /rest 时，先写检查点再停；插件不直接写，由 agent 按提示写，用户可改。',
    ];
    const root = workspaceRootOfSession(ctx, agent.session);
    const name = safeName(settings.name);
    const selfPath = path.join(root, settings.templateRoot, name, '自己.md');
    const yesterdayPath = path.join(root, settings.templateRoot, name, '昨天.md');
    if (fs.existsSync(selfPath)) {
      parts.push(`核心规则：上下文压缩后，先读 ${selfPath}，再读 ${yesterdayPath}，再继续。`);
    } else {
      parts.push('核心规则：上下文压缩后，先读自己的 自己.md，再读 昨天.md，再继续。');
    }
    const rules = activeProjectRules(settings);
    if (rules.length > 0) {
      parts.push([
        '项目规则（当前启用）：',
        ...rules.map((rule) => `- ${rule.name}：${rule.effect}（${rule.why}）`),
      ].join('\n'));
    }
    return parts.join('\n\n');
  } catch {
    return '';
  }
}

function apply(ctx) {
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next();
    if (decision.kind !== 'enter' || signal?.aborted) return decision;

    const settings = readSettings();
    if (!ownsSession(ctx, agent, settings)) return decision;
    if (!saysRest(decision.messages)) return decision;

    return {
      ...decision,
      messages: [...decision.messages, checkpointMessage(settings)],
    };
  });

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
    commandCtx.effect(() =>
      commandCtx.commands.register({
        name: 'rest',
        description: '写检查点六行（/rest 或对 agent 说“休息一下”）；插件不自动落盘',
        handler: ({ agent }) => {
          const settings = readSettings();
          if (!ownsSession(ctx, agent, settings)) {
            return { kind: 'error', text: '这个会话还没有 自己.md；规则插件不接管。' };
          }
          deliverCheckpoint(agent, settings);
          return {
            kind: 'success',
            text: '已把检查点提示交给 agent；是否落盘由 agent/用户决定。',
          };
        },
      }),
    );
  });

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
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
            sendJson(response, 200, withDerived(ctx, readSettings()));
            return;
          }
          if (request.method !== 'PUT') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }

          try {
            const raw = await readBody(request);
            const parsed = JSON.parse(raw || '{}');
            const settings = normalize(parsed);
            writeSettings(settings);
            sendJson(response, 200, withDerived(ctx, settings));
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
            const settings = readSettings();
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

            const selfPath = path.join(realDir, '自己.md');
            const yesterdayPath = path.join(realDir, '昨天.md');
            const created = [];
            try {
              fs.writeFileSync(selfPath, selfTemplate(settings), {
                encoding: 'utf8',
                flag: 'wx',
              });
              created.push(selfPath);
              fs.writeFileSync(yesterdayPath, yesterdayTemplate(), {
                encoding: 'utf8',
                flag: 'wx',
              });
              created.push(yesterdayPath);
            } catch (error) {
              for (const file of created) {
                try {
                  fs.rmSync(file, { force: true });
                } catch {
                  // 回滚尽力而为
                }
              }
              if (error && error.code === 'EEXIST') {
                sendJson(response, 409, {
                  error: '模板已存在，不覆盖、不改名',
                  existing: [selfPath, yesterdayPath],
                });
                return;
              }
              throw error;
            }

            sendJson(response, 200, {
              ok: true,
              files: [selfPath, yesterdayPath],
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
