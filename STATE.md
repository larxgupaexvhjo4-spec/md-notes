## 已跑通功能
- v1.1.0 准备发版：暖黄渐变折角便签图标（自适应矢量+全分辨率 PNG+favicon）、全面更名为「md笔记」。
- 修复全面屏左右边缘侧滑返回：`MainActivity` 原生 `OnBackPressedCallback` 接管系统侧滑与返回键，优先回退上一级/取消操作模式，根目录直接回桌面。
- 固定签名与包名不变（`com.youhu.mdnotes`），支持旧版直接覆盖/应用内自动更新不丢数据。
## 刚改文件路径
- `android/app/src/main/res/{drawable,drawable-v24,mipmap-*,values}/*`、`www/favicon.svg`
- `android/app/src/main/java/com/youhu/mdnotes/{MainActivity,MigrationPackPlugin}.java`
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`capacitor.config.json`、`www/{index.html,js/*}`、`README.md`、`.github/workflows/android-apk.yml`
## 遗留问题
- 暂无阻断问题；推送后等待 GitHub Actions 编译产出 `v1.1.0`。
## 下一步建议
- 推送后输出 `v1.1.0` 的 4 条免翻墙直连链接，也可在旧版 APP 内点「设置 → 检查版本更新」自动覆盖升级。
