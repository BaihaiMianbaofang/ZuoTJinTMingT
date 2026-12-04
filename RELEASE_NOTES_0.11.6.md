# Release notes · 0.11.6

## 修正

- 留言本计数按当前会话的工作区根，而不是插件侧默认根：
  - 0~1 个伙伴：默认关，可手动开；
  - 2+：默认开，可手动关；
  - 数不到：按 0，不报错；
  - 开启不自动建 README。
- tool 重复建模板：EEXIST 转中文“模板已存在，不覆盖、不改名”。
- 源 `tools/` 与交付 `交付/` 的 README、package、release notes 同步。
