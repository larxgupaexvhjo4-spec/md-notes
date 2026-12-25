## 已跑通功能
- 本分支已把版本准备成 v1.7.0（`versionCode: 8`），尚未发布；线上仍是 v1.6.0。
- 图片分享按阅读视图绘制标题、加粗、代码、四种分割线、圆点/数字列表；超长笔记分页。
- 分享时尽量把微信放在最前；微信已安装时补上微信，企业微信保留在微信后面。
- 多图分享不再只把第一张交给微信；微信对多图支持不稳定，预览里提示可改用合并长图。
## 刚改文件路径
- 版本：`package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`www/index.html`、`README.md`、`AGENTS.md`、`SPEC.md`
- 分享：`www/js/app.js`、`www/css/style.css`、`LocalMdFilePlugin.java`、`AndroidManifest.xml`、`STATE.md`
## 遗留问题
- 真机分享面板排序、微信能否一次收齐多张图，仍需装包确认。v1.7.0 下载链接要等 Release 后才有效。
## 下一步建议
- 核对通过后再合并 main 并发 Release；当前不要合并、不要发版。
