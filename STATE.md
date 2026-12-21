## 已跑通功能
- v1.0.0 全栈就绪：仿 OPPO 便签 UI + 360×780 全功能验收通过 + 固定签名 `release-signing.p12`。
- 4 个原生 Java 插件已写入并注册：`LocalMdFilePlugin`（真实目录/扫描/多图多文件分享）、`AppLockPlugin`（指纹/面容）、`MigrationPackPlugin`（`.mdpack` 打包恢复）、`ApkUpdaterPlugin`（免翻墙自动更新）。
## 刚改文件路径
- `android/app/build.gradle`、`android/app/release-signing.p12`、`android/app/src/main/AndroidManifest.xml`、`android/app/src/main/res/xml/file_paths.xml`
- `android/app/src/main/java/com/youhu/mdnotes/{MainActivity,LocalMdFilePlugin,AppLockPlugin,MigrationPackPlugin,ApkUpdaterPlugin}.java`
- `www/index.html`、`www/js/fs-bridge.js`、`www/js/app.js`、`README.md`、`STATE.md`
## 遗留问题
- 推送 GitHub 后等待 Actions 首次云端 Gradle 编译产出 APK。
## 下一步建议
- 输出 Actions 链接与 4 条国内免翻墙直连下载链接供手机安装验证。
