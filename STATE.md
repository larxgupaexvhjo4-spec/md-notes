## 已跑通功能
- 线上仍是 v1.6.0（`versionCode: 7`）。本分支修复图片分享与微信分享，待核对后再发版，版本号暂不改。
- 图片分享按阅读视图绘制标题、加粗、代码、四种分割线、圆点/数字列表；超长笔记分页，不再在 12000px 处截断。
- 空图/生成失败会提示重试；同名图片与 `.md` 分享文件会自动防重名。
- 分享 `.md` 改为 `text/plain`，补 ClipData 与微信/企业微信读权限；已安装微信时钉在分享面板前列，企业微信紧随其后。
## 刚改文件路径
- `www/js/app.js`、`android/app/src/main/java/com/youhu/mdnotes/LocalMdFilePlugin.java`、`android/app/src/main/AndroidManifest.xml`、`STATE.md`
## 遗留问题
- 真机系统分享面板排序受厂商限制，需装包确认微信是否稳定在最前、多图时微信是否只收首张。
## 下一步建议
- 核对通过后再升 v1.7.0 / versionCode 8 并发版；当前不要合并 main、不要发 Release。
