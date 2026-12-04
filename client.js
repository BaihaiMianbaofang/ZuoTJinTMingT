window.__ModuleLoader__.load({
  id: 'dsh-yesterday-today-tomorrow',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const PKG = 'dsh-yesterday-today-tomorrow';
    const SETTINGS_URL = '/yesterday-today-tomorrow/settings';
    const WORKSPACE_KEY = 'dsh.ytt.workspace.v1';
    const SESSION_KEY = 'dsh.ytt.session.v1';

    function readStored(key) {
      try {
        return window.localStorage.getItem(key) || '';
      } catch {
        return '';
      }
    }

    function store(key, value) {
      try {
        if (value) window.localStorage.setItem(key, value);
        else window.localStorage.removeItem(key);
      } catch {
        // storage blocked; selection still works for this page
      }
    }

    function normalizePath(value) {
      return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    }

    function inWorkspace(workspacePath, sessionPath) {
      const root = normalizePath(workspacePath);
      const cwd = normalizePath(sessionPath);
      return Boolean(root) && Boolean(cwd) && (cwd === root || cwd.startsWith(`${root}/`));
    }

    const label = { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b6b6b)', marginBottom: 4 };
    const input = {
      width: '100%',
      boxSizing: 'border-box',
      font: 'inherit',
      fontSize: 12.5,
      padding: '6px 8px',
      borderRadius: 7,
      border: '1px solid var(--dsw-alias-separator, rgba(0,0,0,0.18))',
      background: 'transparent',
      color: 'inherit',
    };
    const card = {
      marginTop: 16,
      padding: '14px 16px',
      borderRadius: 12,
      border: '1px solid var(--dsw-alias-separator, rgba(0,0,0,0.12))',
      background: 'var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-base, #fff))',
      color: 'var(--dsw-alias-label-primary, #1a1a1a)',
      fontSize: 13,
    };
    const button = {
      font: 'inherit',
      fontSize: 12,
      padding: '6px 12px',
      borderRadius: 7,
      cursor: 'pointer',
      border: '1px solid var(--dsw-alias-separator, rgba(0,0,0,0.18))',
      background: 'transparent',
      color: 'inherit',
    };

    function subjectMatches(subject) {
      if (!subject || typeof subject !== 'object') return false;
      const values = [];
      if (subject.kind === 'bundle') {
        values.push(subject.pkg?.name, subject.pkg?.packageName);
      } else if (subject.kind === 'row') {
        values.push(
          subject.pkg?.name,
          subject.pkg?.packageName,
          subject.row?.name,
          subject.row?.moduleName,
          subject.row?.id,
        );
      } else if (subject.kind === 'item') {
        values.push(subject.id, subject.item?.id, subject.name);
      }
      return values.some(
        (value) => typeof value === 'string' && value.includes(PKG),
      );
    }

    function Section(props) {
      try {
        return SectionInner(props);
      } catch (error) {
        return h('section', { style: card }, `昨天 / 今天 / 明天 · 渲染失败：${error?.message || error}`);
      }
    }

    function SectionInner({ subject, hostCtx }) {
      const match = subjectMatches(subject);
      const [allSessions, setAllSessions] = React.useState([]);
      const [workspaces, setWorkspaces] = React.useState([]);
      const [workspaceId, setWorkspaceId] = React.useState(() => readStored(WORKSPACE_KEY));
      const [sessionId, setSessionId] = React.useState(() => readStored(SESSION_KEY));

      React.useEffect(() => {
        if (!match) return undefined;
        const read = () => {
          try {
            const workspaceSnapshot = hostCtx?.get?.('workspaces')?.list?.getSnapshot?.();
            if (workspaceSnapshot && Array.isArray(workspaceSnapshot.items)) {
              setWorkspaces(workspaceSnapshot.items);
            }
            const snapshot = hostCtx?.get?.('sessions')?.list?.getSnapshot?.();
            if (!snapshot || !Array.isArray(snapshot.ids)) {
              setAllSessions([]);
              return;
            }
            setAllSessions(
              snapshot.ids
                .map((id) => snapshot.byId?.[id])
                .filter((row) => row && row.blank !== true),
            );
          } catch {
            setAllSessions([]);
          }
        };
        read();
        const timer = window.setInterval(read, 2000);
        return () => window.clearInterval(timer);
      }, [match, hostCtx]);

      const selectedWorkspace = workspaces.find((row) => row.workspaceId === workspaceId);
      const sessionRows = selectedWorkspace
        ? allSessions.filter((row) => inWorkspace(selectedWorkspace.path, row.cwd))
        : [];

      React.useEffect(() => {
        if (workspaces.length === 0) return;
        if (workspaces.some((row) => row.workspaceId === workspaceId)) return;
        const saved = readStored(WORKSPACE_KEY);
        const preferred = workspaces.find((row) => row.workspaceId === saved) || workspaces[0];
        setWorkspaceId(preferred.workspaceId);
        store(WORKSPACE_KEY, preferred.workspaceId);
      }, [workspaces, workspaceId]);

      React.useEffect(() => {
        if (sessionRows.length === 0) {
          if (sessionId) {
            setSessionId('');
            store(SESSION_KEY, '');
          }
          return;
        }
        if (sessionRows.some((row) => row.id === sessionId)) return;
        const saved = readStored(SESSION_KEY);
        const preferred = sessionRows.find((row) => row.id === saved) || sessionRows[0];
        setSessionId(preferred.id);
        store(SESSION_KEY, preferred.id);
      }, [sessionRows, sessionId]);

      const [settings, setSettings] = React.useState(null);
      const [entriesText, setEntriesText] = React.useState('');
      const [error, setError] = React.useState('');
      const [status, setStatus] = React.useState('');
      const [saving, setSaving] = React.useState(false);
      const [creating, setCreating] = React.useState(false);
      const [created, setCreated] = React.useState([]);

      React.useEffect(() => {
        if (!match) return undefined;
        let alive = true;
        fetch(SETTINGS_URL, { cache: 'no-store' })
          .then(async (response) => {
            if (!response.ok) throw new Error(`读取失败 (${response.status})`);
            return response.json();
          })
          .then((value) => {
            if (!alive) return;
            setSettings(value);
            setEntriesText((value.selfEntries || []).join('\n'));
          })
          .catch((failure) => {
            if (alive) setError(failure?.message || String(failure));
          });
        return () => {
          alive = false;
        };
      }, [match]);

      if (!match) return null;

      if (!settings) {
        return h('section', { style: card }, '昨天 / 今天 / 明天 · 正在读取设置…', error ? `（${error}）` : '');
      }
      const update = (patch) => setSettings((current) => ({ ...current, ...patch }));
      const updateCheckpoint = (index, value) => {
        const checkpoint = [...(settings.checkpoint || [])];
        checkpoint[index] = value;
        update({ checkpoint });
      };
      const payload = () => {
        const entries = entriesText
          .split(/\r?\n/)
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0);
        if (entries.length > 10) throw new Error('触发条目最多 10 条');
        return {
          version: 1,
          name: settings.name,
          why: settings.why,
          selfEntries: entries,
          selfBody: settings.selfBody || '',
          checkpoint: settings.checkpoint,
          restPrompt: settings.restPrompt,
          templateRoot: settings.templateRoot || '伙伴档案',
          liuyanbenMode: settings.liuyanbenMode || 'auto',
          projectRulesEnabled: settings.projectRulesEnabled === true,
          projectRules: settings.projectRules || {},
        };
      };

      const save = async () => {
        setSaving(true);
        setStatus('');
        setError('');
        try {
          const response = await fetch(SETTINGS_URL, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload()),
          });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(body.error || `保存失败 (${response.status})`);
          setSettings(body);
          setEntriesText((body.selfEntries || []).join('\n'));
          setStatus('已保存');
          return true;
        } catch (failure) {
          setError(failure?.message || String(failure));
          return false;
        } finally {
          setSaving(false);
        }
      };

      const createTemplates = async () => {
        setCreating(true);
        setCreated([]);
        setStatus('');
        setError('');
        try {
          if (!sessionId) throw new Error('先选一个运行中的会话，建模板要用它的工作区根');
          const saved = await save();
          if (!saved) return;
          const response = await fetch(SETTINGS_URL.replace(/\/settings$/, '/templates'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) {
            const existing = Array.isArray(body.existing) && body.existing.length
              ? `\n${body.existing.join('\n')}`
              : '';
            throw new Error((body.error || `建模板失败 (${response.status})`) + existing);
          }
          setCreated(Array.isArray(body.files) ? body.files : []);
          setStatus('模板已创建');
        } catch (failure) {
          setError(failure?.message || String(failure));
        } finally {
          setCreating(false);
        }
      };

      const checkpoint = Array.isArray(settings.checkpoint) && settings.checkpoint.length === 6
        ? settings.checkpoint
        : ['做到：', '定了：', '没定：', '下一步：', '等谁：', '哪里会坏 / 我从哪量的：'];
      const entryCount = entriesText.split(/\r?\n/).filter((entry) => entry.trim()).length;
      const projectCatalog = Array.isArray(settings.projectRulesCatalog) ? settings.projectRulesCatalog : [];
      const projectOn = settings.projectRulesEnabled === true;
      const setProjectMaster = (checked) => update({ projectRulesEnabled: checked });
      const restoreProjectDefaults = () => {
        const projectRules = {};
        for (const rule of projectCatalog) projectRules[rule.id] = true;
        update({ projectRules });
      };
      const setProjectItem = (id, checked) => {
        update({
          projectRules: {
            ...(settings.projectRules || {}),
            [id]: checked,
          },
        });
      };

      return h(
        'section',
        { style: card },
        h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 4 } }, '昨天 / 今天 / 明天'),
        h('div', { style: { ...label, marginBottom: 12, lineHeight: 1.6 } },
          '只做规则，不做人格。设置存在这台电脑上，不写项目文件。',
        ),
        h('label', { style: label }, '名字'),
        h('input', {
          style: input,
          value: settings.name || '',
          maxLength: 80,
          placeholder: '你自己的名字；插件不替你起',
          onChange: (event) => update({ name: event.target.value }),
        }),
        h('label', { style: { ...label, marginTop: 10 } }, '为什么叫这个'),
        h('textarea', {
          style: { ...input, minHeight: 48, resize: 'vertical' },
          value: settings.why || '',
          maxLength: 500,
          placeholder: '一句话就够；可以以后补',
          onChange: (event) => update({ why: event.target.value }),
        }),
        h('div', { style: { ...label, marginTop: 10, lineHeight: 1.6 } },
          '核心（常驻，不可关）：上下文压缩后，先读 自己.md，再读 昨天.md，再继续。',
        ),
        h('label', { style: { ...label, marginTop: 10 } }, '我什么时候会想记一下（每行一条）'),
        h('textarea', {
          style: { ...input, minHeight: 88, resize: 'vertical' },
          value: entriesText,
          placeholder: '建议 1~5 条，最多 10 条',
          onChange: (event) => setEntriesText(event.target.value),
        }),
        h('div', { style: { ...label, marginTop: 2 } },
          `${entryCount} 条${entryCount > 5 ? '；建议精简到 5 条以内' : ''}；最多 10 条`,
        ),
        h('label', { style: { ...label, marginTop: 10 } }, '自己正文'),
        h('textarea', {
          style: { ...input, minHeight: 90, resize: 'vertical' },
          value: settings.selfBody || '',
          placeholder: '想写什么写什么；这是你写给自己看的，不是填表',
          onChange: (event) => update({ selfBody: event.target.value }),
        }),
        h('div', { style: { ...label, marginTop: 2, lineHeight: 1.6 } },
          '正文只在你点「建模板」时写进新的 自己.md；不会自动改已有文件。',
        ),
        h('label', { style: { ...label, marginTop: 10 } }, '检查点六行'),
        ...checkpoint.map((line, index) =>
          h('input', {
            key: `checkpoint-${index}`,
            style: { ...input, marginBottom: 4 },
            value: line,
            maxLength: 200,
            onChange: (event) => updateCheckpoint(index, event.target.value),
          }),
        ),
        h('label', { style: { ...label, marginTop: 10 } }, '休息提示词（/rest 或说“休息一下”时给 agent）'),
        h('textarea', {
          style: { ...input, minHeight: 64, resize: 'vertical' },
          value: settings.restPrompt || '',
          maxLength: 2000,
          placeholder: '先写检查点，再停。',
          onChange: (event) => update({ restPrompt: event.target.value }),
        }),
        h('label', { style: { ...label, marginTop: 10 } }, '留言本'),
        h('select', {
          style: input,
          value: settings.liuyanbenMode || 'auto',
          onChange: (event) => update({ liuyanbenMode: event.target.value }),
        },
          h('option', { value: 'auto' }, '自动（0~1 个伙伴关，2+ 个开）'),
          h('option', { value: 'on' }, '手动开'),
          h('option', { value: 'off' }, '手动关'),
        ),
        h('div', { style: { ...label, marginTop: 2, lineHeight: 1.6 } },
          `已建档伙伴：${Number(settings.partnerCount) || 0}；自动默认：${settings.liuyanbenAuto ? '开' : '关'}；当前：${settings.liuyanbenEnabled ? '开' : '关'}。`,
        ),
        h('div', { style: { ...label, marginTop: 2, lineHeight: 1.6 } },
          '开启只改规则默认，不等于自动建 README；不建任何文件。',
        ),
        h('label', { style: { ...label, marginTop: 12, display: 'flex', alignItems: 'center', gap: 6 } },
          h('input', {
            type: 'checkbox',
            checked: projectOn,
            onChange: (event) => setProjectMaster(event.target.checked),
          }),
          '项目规则（总开关）',
        ),
        h('div', { style: { ...label, marginTop: 2, lineHeight: 1.6 } },
          projectOn
            ? '开：只控制注不注入；逐项选择保留。'
            : '关：不注入任何项目规则；逐项选择保留。',
        ),
        ...(projectOn
          ? [h('button', {
              key: 'project-restore',
              type: 'button',
              style: { ...button, marginTop: 6 },
              onClick: restoreProjectDefaults,
            }, '恢复默认（10 项全开）')]
          : []),
        ...(projectOn
          ? projectCatalog.map((rule) =>
              h('div', { key: `project-${rule.id}`, style: { marginTop: 8 } },
                h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12.5 } },
                  h('input', {
                    type: 'checkbox',
                    checked: settings.projectRules?.[rule.id] !== false,
                    onChange: (event) => setProjectItem(rule.id, event.target.checked),
                  }),
                  rule.name,
                ),
                h('div', { style: { ...label, margin: '2px 0 0 22px', lineHeight: 1.6 } },
                  rule.effect,
                ),
                h('div', { style: { ...label, margin: '0 0 0 22px', lineHeight: 1.6, opacity: 0.8 } },
                  rule.why,
                ),
              ),
            )
          : []),
        h('label', { style: { ...label, marginTop: 12 } }, '工作区'),
        h('select', {
          style: input,
          value: workspaceId,
          onChange: (event) => {
            const next = event.target.value;
            setWorkspaceId(next);
            setSessionId('');
            store(WORKSPACE_KEY, next);
            store(SESSION_KEY, '');
          },
        },
          workspaces.length === 0
            ? h('option', { value: '' }, '没有工作区')
            : workspaces.map((row) =>
                h('option', { key: row.workspaceId, value: row.workspaceId },
                  `${String(row.displayTitle || row.title || row.workspaceId).trim()} · ${row.path || ''}`,
                ),
              ),
        ),
        h('label', { style: { ...label, marginTop: 10 } }, '目标会话（当前工作区里的会话）'),
        h('select', {
          style: input,
          value: sessionId,
          onChange: (event) => {
            setSessionId(event.target.value);
            store(SESSION_KEY, event.target.value);
          },
        },
          sessionRows.length === 0
            ? h('option', { value: '' }, '先在这个工作区开一个会话')
            : sessionRows.map((row) =>
                h('option', { key: row.id, value: row.id },
                  `${String(row.displayTitle || row.title || row.id).trim()} · ${row.cwd || row.id}`,
                ),
              ),
        ),
        h('div', { style: { ...label, marginTop: 2, lineHeight: 1.6 } },
          '建模板会用所选会话的 sandboxPolicy 根；会话不在运行、拿不到根就拒绝，不猜 cwd。',
        ),
        h('label', { style: { ...label, marginTop: 10 } }, '模板位置（相对工作区）'),
        h('input', {
          style: input,
          value: settings.templateRoot || '伙伴档案',
          maxLength: 200,
          placeholder: '伙伴档案',
          onChange: (event) => update({ templateRoot: event.target.value }),
        }),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 } },
          h('button', { type: 'button', style: button, disabled: saving || creating, onClick: save }, saving ? '保存中…' : '保存'),
          h('button', { type: 'button', style: button, disabled: saving || creating || !sessionId, onClick: createTemplates }, creating ? '创建中…' : '建模板'),
          status ? h('span', { style: { ...label, margin: 0 } }, status) : null,
          error ? h('span', { style: { ...label, margin: 0, color: '#cf2f2f' } }, error) : null,
        ),
        h('div', { style: { ...label, marginTop: 8, lineHeight: 1.6 } },
          '「建模板」只建 自己.md 和 昨天.md；已存在会拒绝，不覆盖、不改名。检查点只作为提示，不建文件。',
        ),
        created.length
          ? h('div', { style: { ...label, marginTop: 8, lineHeight: 1.6 } },
              '已建：',
              ...created.map((file, index) => h('div', { key: `created-${index}` }, file)),
            )
          : null,
        h('div', { style: { ...label, marginTop: 10, lineHeight: 1.6 } },
          '留言本和项目规则还在后面几步；这一步不碰其他文件。',
        ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.detail.section', () =>
          ctx.slots.register(
            {
              name: 'plugins.detail.section',
              id: 'yesterday-today-tomorrow',
              order: 50,
              label: () => '昨天 / 今天 / 明天',
            },
            (props) => h(Section, { ...props, hostCtx: ctx }),
          ),
        );
      },
    };
  },
});
