## 已跑通功能
- 版本已升至 v1.6.0（`versionCode: 7`），正在合并 main 并由 GitHub Actions 发布 `MdNotes-v1.6.0.apk`。
- 去掉正文焦点黄框；冷启动进入「全部」；卡片时间改为最近一次改标题/正文的 `年/月/日 时:分`。
- 编辑页底部新增分割线（实线/虚线/波浪线/双线）、圆点符号、数字符号；阅读视图可区分样式，长按分割线可删。
- 合体在相邻篇之间插入 `---` 并保留 `## 标题`；拆分时切点上的四种分割线会去掉，篇内分割线保留。
- 分享菜单新增「以 .docx 文件分享」，原图片 / `.md` / 纯文本分享保留。
## 刚改文件路径
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`www/index.html`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`
## 遗留问题
- 真机键盘、系统分享面板、Documents 落盘时间、长按删除分割线手感仍需装包后确认。
## 下一步建议
- 等 GitHub Actions 构建成功并确认 Release 附件后，手机覆盖升级 `v1.6.0`。
