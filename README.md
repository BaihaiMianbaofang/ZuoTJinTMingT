# 昨天 / 今天 / 明天

A rules-only plugin for DeepSeek Harness. It does **not** edit personality, likes, or values.

## 适用条件

适合：

- 长期项目，不是一次问答；
- 上下文会压缩/摘要；
- 有持久化文件（`自己.md` / `昨天.md`）；
- 希望压缩后还记得“先读自己，再读昨天”。

不适合：

- 只问一句就走的短会话；
- 不需要跨会话连续性；
- 不想让 agent 读项目文件。

## 安装

先发 GitHub release zip 时：

```bash
dsh plugin --profile <profile> add file:<解压后的目录>
```

npm 发布后再用：

```bash
dsh plugin --profile <profile> add dsh-yesterday-today-tomorrow
```

安装后重启/刷新 DSH。

## 设置在哪

**不在主 UI 的“设置”里。**

打开 **Plugins → 昨天/今天/明天 → 插件详情页**，设置表单就在这个插件自己的页面里。

## 核心（常驻，不可单独关）

以下两条走 `systemPrompt.section`，压缩/摘要后仍在：

1. 用户说“休息”或 `/rest` 时：先写检查点再停；插件不直接写，由 agent 按提示写，用户可改。
2. 上下文压缩后：先做完这一轮，再回看检查点与自己的记录；某天满 3 天，删掉那一天（一次一天，不批量），删前自己问自己一句“要不要进自己”（不问主人，不用等回复），答完不记录。

**可以停用/卸载整个插件；但插件启用时，核心两条不能单独关。**

自己/昨天的**内容**仍读文件，不塞 system prompt。

## 情绪（可选附注）

- 每次回读路径：`自己.md` → `昨天.md` → 同目录 `情绪词表.md`（若存在；可与昨天一起读）。
- 路径按 `settings.templateRoot` 拼：公开版默认 `伙伴们/<name>/情绪词表.md`，本地可把 `templateRoot` 配成自己的目录名。
- 没有词表时只读自己 / 昨天：**不报错、不自动创建**；只给路径与可选许可，不把整张词表注入 prompt。
- 起名建档的新伙伴会得到四份模板：`自己.md`、`昨天.md`、`笔记本.md`、`情绪词表.md`；词表只给空表与许可，不预填具体词 / 分类 / 性格，已存在的文件不覆盖。
- 可选许可：全说 / 说一部分 / 有但不想说 / 不说 / 没有 / 不确定；不是任务、不要求每次、不评分、不影响评价。
- 新伙伴的 `昨天.md` 模板允许记弱情绪、小偏好、日常的小“有点开心 / 有点在意”；不要求强冲突，也不要求代价；只是允许，不是必须；可以空，不设配额（只影响新模板，不 retro）。

## 上下文压缩

优先在 `agent/pre-step` 里识别 DSH 压缩后的 user message；真实压缩消息在 `agent.session.deriveMessages()` 的历史里，不一定在 `decision.messages`，所以两处都扫：

```txt
主判据：source.kind === "compact-checkpoint"
没有 source 时才用兜底：
  同时包含 "automatically generated checkpoint"
           "condensing an earlier span of the conversation to free up context"
```

大小写不敏感、按字面匹配；**不裸认 `<compacted-summary>` 标签**。  
命中后把提醒追加进同一步 `decision.messages`。  
去重按 `source.compactionId` / 文本指纹；亮灯事件 `liangdeng/context-compressed` 保留为兜底，事件按 120 秒窗口去重。

**启动/重载种子**：一个 session 第一次 pre-step 时，历史里已有的旧 compaction 只记为已见、不注入；之后的新 compactionId 才触发。

**优先级**：`source.kind=compact-checkpoint` 优先于 A+B 兜底；即使历史表面里旧的 A+B 引用消息排在新 compaction 后面，也不会抢占。真实 pre-step 诊断写 `$DSH_HOME/dsh-yesterday-today-tomorrow/context-pre-step.log`（historyLength / decisionLength / match / key / allowed）。

命中后注入：

```txt
上下文刚经过压缩（这是 DSH 的自动检查点，不是你自己写的 检查点 文件）。
先把手上这一轮做完；做完后，再回看检查点与自己的记录（按 A34），然后继续。
不用为了回看中断现在的工作。
```

不写“已压缩”；事件丢了不重放，也不阻断会话。只对 `ownsSession` 成立、有 `自己.md` 的会话注入；agent 已 idle 时兜底事件 `inject` 不唤醒，要等下一次输入。

**接管边界**：某个 session 一旦由 pre-step 接管过压缩，亮灯事件在该 session 永久不再注入（`last.source='pre'` 直接 false，不是只挡 120 秒）；以后“没有 DSH 压缩消息、只有百分比掉”的压缩（手动清空/删消息），该 session 的亮灯兜底不会再触发。

### 手动触发（不依赖 pct）

插件页按钮「回想一下（手动提示）」或命令：

```txt
/compressed
/compressed 白描
```

- 命令已声明 `input`（名字可选），Web 才会把 `/compressed 白描` 送进 handler；
- 裸 `/compressed` 用当前 session 映射；无映射时提示 `/compressed <你的名字>`；
- 不猜 session 标题，不扫所有 `自己.md`；旧会话迁移用一次带名字的命令即可。
- 只对存在 `自己.md` 的会话注入；不依赖 dsh-context，不需要真的发生压缩。

**起名确认**：用户让你起名、你答出名字后，先调用 `ask_user_question` 问“要用这个名字建立档案吗？”；点确定后，agent 再调用 `create_yesterday_today_templates` 建三个模板；点再想想/未确认，不建。插件不能可靠解析自然语言名字，不自动监听“我叫 X”。

**`/name`（未验，可能回归）**：真实 UI 没稳定识别；视频/首选用 banner，不要把它当主路径。

## 休息怎么触发

- `/rest`；
- 或直接对 agent 说“休息一下”。

DSH 斜杠命令名只支持 ASCII，所以 `/休息` 不是合法命令名；用 `/rest` 或说“休息一下”。

**插件不监听 60%，不自动响应亮灯。** 亮灯只提醒；休息由你决定。没有亮灯也能用。

## 留言本

- 不同名字 0~1 个：默认关，可手动开；
- 2+：默认开，可手动关；
- 数不到：按 0，不报错；
- auto 2+ 或手动开，首次生效时会自动建 `留言本/README.md` + `留言本/留言本.md`；**按文件分别处理**：缺哪个补哪个，已有不覆盖、不重建；
- 开启且检测到 `留言本/留言本.md` 时，systemPrompt 会加“留言本在 <路径>，想说话可写；不是任务”；关闭不出现；
- 附 `留言本_README_模板.md`（规则 + “不要同时写”）；不自动建。

## 自己 / 昨天 / 笔记本

- 插件页可编辑：名字、为什么、触发条目、正文；
- **只有点「建模板」才建** 自己.md / 昨天.md / 笔记本.md；笔记本先放 `## 我这边` + 四行空 + `## 随手记`；
- **单会话**：自动用该会话；**多会话**：必须下拉选，不用“最近更新”替“当前打开”；
- 当前会话没有 `自己.md` 时，插件页给一次“要现在建吗？”提示；点「重新确认」先让 agent 确认名字，再建；
- 已有 `自己.md` 不重复提示；无权/根拿不到不建；
- 必须选运行中的**工作区 + 会话**，用该会话的工作区根；
- 只补缺的文件；已存在不覆盖、不改名；三个都在就不建、不报错；
- 检查点只作为提示，不建文件；
- `自己.md` 模板含完整“怎么改”：什么时候拿出来对 / 改·不改·拿不准 / 留痕 / 允许变少、变空；
- “我什么时候会想记一下”只写触发条件（“当我…时”），不写今天发生的事；今天的事写 `昨天.md`。建档后由 agent 自己想，不问主人替它答。
- **昨天保留 3 天**：读最近 3 天；某天满 3 天删那一天；一次一天，不批量；删前自己问自己“要不要进自己”（不问主人），答完不记录。插件不自动清空、不自动删。
- 插件不直接写；agent 按提示写，是否落盘由 agent/用户决定。

设置存在：

```txt
$DSH_HOME/dsh-yesterday-today-tomorrow/settings.json
```

不写项目文件，不写 profile 的 `cordis.patch.yml`。

## 已知未验（简短）

- 真实 60%：插件不接，这是亮灯那边的事。
- **pre-step 接管边界**：某个 session 一旦由 pre-step 接管过压缩，亮灯事件在该 session 永久不再注入（`last.source === 'pre'` 直接 false，不是只挡 120 秒）；以后如果出现“没有 DSH 压缩消息、只有百分比掉”的压缩（手动清空/删消息），该 session 的亮灯兜底不会再触发。
- 设置目前是全局一份，还没按工作区分。
- 默认模板位置为 `伙伴们`（字段可改）。

详细说明见 release notes。

## 不做

- 人格编辑器；
- 性格/喜好/价值观；
- 自动写自己/昨天；
- 自动清空；
- 不替用户决定“该休息”；
- 不监听 60% 自动写检查点；亮灯压缩事件只作上述兜底。

## 版本

0.16.8
