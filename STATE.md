## 已跑通功能
- v1.4.0 已准备推送发版：固定签名 Release APK（`MdNotes-v1.4.0.apk`，`versionCode: 5`），`npx cap sync android` 与 `check_release.js --release` 全绿（8 pass, 0 warn），360×780 浏览器 11 步端到端实测通过。
- 新增单篇笔记「拆分」功能：长按卡片菜单与编辑页右上角 `⋮` 双入口进入拆分工作台，支持任意两行间点按插刀切分成任意篇，并提供按 `## 标题` / `# 标题` / `---` 线 / 空行一键预切与清空切点。
- 拆分确认弹窗自动提取 `#`/`##` 标题可逐篇改名，提供默认开「正文移除用作标题的首行」（与「合体」互逆）及默认关「拆分后将原笔记移入最近删除」开关，拆出笔记落在原文件夹（含私密区）并按阅读顺序排在前面。
## 刚改文件路径
- `www/js/data.js`、`www/js/fs-bridge.js`、`www/index.html`、`www/css/style.css`、`www/js/app.js`、`android/app/src/main/assets/public/`
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`
## 遗留问题
- 暂无阻断问题。
## 下一步建议
- 等待 GitHub Actions 约 2–3 分钟构建绿勾后，手机旧版 APP 内点「设置 → 检查版本更新」或通过 4 条国内免翻墙通道覆盖升级 `v1.4.0`。
