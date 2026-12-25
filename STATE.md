## 已跑通功能
- 已发布 **`v1.9.0`（`versionCode: 10`）**：已通过 `npx cap sync android`、`check_release.js --release`（8/8）、Node 单测与 360×780 浏览器 E2E（0 控制台报错），已推送触发 GitHub Actions 打包。
- 「分组」页仿 OPPO 改版（图 1/图 2）：三卡片结构（「全部便签」/「我的分组」首行内置「默认」+ 实心彩色笔记本 /「私密便签」+「最近删除」）；管理态支持左侧 `≡` 长按自由拖动排序/嵌套、多选暖黄勾选框、底部 4 键悬浮药丸栏（编辑/置顶/设为私密/多选一键删除文件夹，笔记安全移入最近删除 30 天）。
- 防丢失与自动重扫：`LocalMdFilePlugin.loadAllFromDisk` 获权限时无损合并旧私有目录（写入 `.migrated_to_public` 不删备份）；前端记录 `HAD_PUBLIC_ROOT` 防无权限时示例覆盖、启动/更新/切回前台自动重扫根目录，设置页新增「重扫」。
- 唯一底板视图：锁定「全部」为最后一步底板（左侧「全部」胶囊常驻、面包屑起点改为「全部」），修复后退/侧滑或再点胶囊落入无标题根目录的问题。
## 刚改文件路径
- `android/app/src/main/java/com/youhu/mdnotes/LocalMdFilePlugin.java`
- `www/{index.html,css/style.css,js/{data,fs-bridge,app}.js}`、`android/app/src/main/assets/public/`
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`
## 遗留问题
- 暂无阻断问题；待真机升级后确认旧私有目录自动合并、分组管理态拖拽手感与 `v1.8.0` 常驻目录实机读写。
## 下一步建议
- 等待 GitHub Actions 构建绿勾后，打开手机 APP「设置 → 检查版本更新」或通过 4 条国内免翻墙通道覆盖升级 `v1.9.0`。
