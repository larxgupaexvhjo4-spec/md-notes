## 已跑通功能
- 已合并远端 `v1.7.0` 并升版至 **`v1.8.0`（`versionCode: 9`）**，保留全部 v1.6.0/v1.7.0 特性（编辑底栏、合体拆分分割线、真实修改时间、`.docx` 分享、按阅读视图排版与微信置前分享）。
- 新增「整夹移入自动建多层分组」：自由浏览目录可一键将文件夹（含多层子目录）移入笔记并自动创建/合并同名分组，仅移 `.md/.markdown`，空源目录后序清理（保护系统顶层目录与常驻根目录）。
- 新增「常驻自动导入文件夹」（`settings.watchFolder`，扫描弹窗与设置页双入口）：支持设为常驻、立即同步、暂停/开启自动同步、改目标分组、解绑；冷启动与切回前台静默同步。
- 修复扫描弹窗切换「导入至」目标时丢失当前浏览目录的问题；网页版「打开本机文件夹」同步支持按目录树建多层分组。
## 刚改文件路径
- `android/app/src/main/java/com/youhu/mdnotes/LocalMdFilePlugin.java`
- `www/{index.html,css/style.css,js/{data,fs-bridge,app}.js}`、`android/app/src/main/assets/public/`
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`
## 遗留问题
- 暂无阻断问题；真机分享面板顺序与常驻目录实机读写待老板升级后顺手确认。
## 下一步建议
- 等待 GitHub Actions 构建绿勾后，打开手机 APP「设置 → 检查版本更新」或通过 4 条国内免翻墙通道覆盖升级 `v1.8.0`。
