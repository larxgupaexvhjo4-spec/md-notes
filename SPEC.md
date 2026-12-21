# 项目规格书（SPEC.md）— MD便签
- **项目名称**：MD便签（`md-notes`） v1.0.0（`versionCode: 1`）
- **技术栈**：原生 HTML/CSS/JS 单页离线应用（零外部 CDN）+ Capacitor 6 Android（包名 `com.youhu.mdnotes`）
- **GitHub 仓库**：`larxgupaexvhjo4-spec/md-notes`（APK 前缀 `MdNotes`）
- **核心结构**：`www/index.html`、`www/css/style.css`、`www/js/data.js`、`www/js/fs-bridge.js`、`www/js/app.js`、`capacitor.config.json`、`version.json`、`.github/workflows/android-apk.yml`
- **已确认设计决策**：
  1. 首页默认展示**根目录层级视图**（「便签」：顶部子文件夹置顶卡片，下方根目录「默认」笔记）；「全部便签」扁平汇总全部非私密/非回收站笔记。
  2. 私密便签采用 **3×3 九宫格手势密码（≥4 点、自动连中点）+ 系统指纹/面容解锁**，切后台 30 秒自动上锁。
  3. 仿 OPPO 便签视觉：深色默认（`#000000` / `#1C1C1E`）+ 浅色 + 跟随系统，强调色暖黄 `#F5A623`；纯文本编辑页无底部工具栏。
- **分步路线**：
  - Step 1：完整 UI + 模拟文件系统 `localStorage` + `preview_server.js` 360×780 预览验收。
  - Step 2：原生插件 `LocalMdFilePlugin`（真实读写 `Documents/MarkdownNotes/`、强退落盘、扫描外部 `.md` 移动导入）。
  - Step 3：原生插件 `AppLockPlugin`（`BiometricPrompt` + 9 点手势）与 `MigrationPackPlugin`（`.mdpack` 微信分享与还原）。
  - Step 4：标配 `ApkUpdaterPlugin` 免翻墙自动更新 + 6 处版本号核对 + GitHub Actions 首版 v1.0.0 APK 发版。
