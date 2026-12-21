## 已跑通功能
- v1.2.0 准备发版：修复微信及其他 App「用其他应用打开」`.mdpack` 与 `.md` 时不显示「md笔记」的问题。
- 补齐 4 组 `AndroidManifest` `intent-filter`（`ACTION_VIEW` + `ACTION_SEND`，覆盖 `text/markdown`、`text/plain`、`application/octet-stream`、zip 与多点后缀）。
- `MainActivity` 冷/热启动实时拷贝流并按魔数/后缀分发前端弹窗：`.mdpack` 可选覆盖/合并还原，`.md` 一键导入默认/自选夹并打开。
## 刚改文件路径
- `android/app/src/main/AndroidManifest.xml`、`MainActivity.java`、`LocalMdFilePlugin.java`、`MigrationPackPlugin.java`
- `www/js/fs-bridge.js`、`www/js/app.js`、`www/index.html`、`package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`STATE.md`
## 遗留问题
- 暂无阻断问题；推送后等待 GitHub Actions 编译产出 `v1.2.0`。
## 下一步建议
- 推送绿勾后通知用户在旧版 APP 内点「设置 → 检查版本更新」或走 4 条免翻墙通道覆盖安装。
