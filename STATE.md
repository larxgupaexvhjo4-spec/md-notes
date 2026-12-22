## 已跑通功能
- v1.5.0 已准备推送发版（`MdNotes-v1.5.0.apk`，`versionCode: 6`）：`npx cap sync android`、`check_release.js --release` 与 360×780 浏览器端到端实测/回归通过（含 Node 单元校验）。
- 新增单键「纯净阅读视图」（渲染标题/加粗/列表/引用/表格/待办直接勾选回写，长按段落复制剔除 Markdown 符号的纯文本）；编辑页 `⋮` 新增「历史版本」（`.mdnotes_history/` 滚动保留 5 份可预览恢复，排除于列表与 `.mdpack`）、「页内查找与替换」与「文档大纲」。
- 补齐系统 `ACTION_SEND` 分享文本/链接接收（弹窗二选一新建或追加到带时间戳「灵感箱」末尾）；搜索卡片截取并暖黄 `#F5A623` 高亮命中行，新增「全部 / 当前文件夹」切换胶囊。
## 刚改文件路径
- `android/app/src/main/java/com/youhu/mdnotes/{MainActivity,LocalMdFilePlugin,MigrationPackPlugin}.java`
- `www/{index.html,css/style.css,js/{data,fs-bridge,app}.js}`、`android/app/src/main/assets/public/`
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`
## 遗留问题
- 暂无阻断问题。
## 下一步建议
- 等待 GitHub Actions 构建绿勾后，手机旧版 APP 内点「设置 → 检查版本更新」或通过 4 条国内免翻墙通道覆盖升级 `v1.5.0`。
