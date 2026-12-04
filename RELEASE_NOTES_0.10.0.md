# Release notes · 0.10.0

## 这版是什么

Rules-only plugin for DeepSeek Harness：

- 核心两条常驻 `systemPrompt.section`；
- 项目规范 10 条可选；
- 自己/昨天只建模板，内容读文件；
- `/rest` 或“休息一下”才给检查点；
- 不监听 60/亮灯，不自动替用户休息。

## 已验证

- 两个工作区 + 该工作区会话的两级选择（真实 UI）；
- 真实 `/compact` 后，核心两条仍在（模型回答复述了这两条）；
- host 测试覆盖：section 只注册一次、核心常驻、项目规则开关、无关会话空、`/rest` 事件。

## 未验 / 限制

### 项目规则 + 真实压缩

```txt
开 → 真实压缩 → 10 条在
关 → 真实压缩 → 消失
```

目前只有 host 测试；真实压缩只验了“项目规则关”的核心两条。

### 真实 60%

插件本身不接 60；亮灯的 60 是亮灯那边的事。

### 设置

设置目前全局一份，还没按工作区分。

### 默认模板位置

默认仍硬编码 `伙伴档案`；字段可改。

## 安装

先发 zip：

```bash
dsh plugin --profile <profile> add file:<解压后的目录>
```

npm 发布后：

```bash
dsh plugin --profile <profile> add dsh-yesterday-today-tomorrow
```

## 核心能不能关

可以停用/卸载整个插件；插件启用时，核心两条不能单独关。
