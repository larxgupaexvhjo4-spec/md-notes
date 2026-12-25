# 项目规格书（SPEC.md）— md笔记

- **项目名称**：md笔记 / MD便签（`md-notes`） `v1.7.0`（`versionCode: 8`）
- **技术栈**：原生 HTML/CSS/JS 单页离线应用（零外部 CDN）+ Capacitor 6 Android（包名 `com.youhu.mdnotes`）
- **GitHub 仓库**：`larxgupaexvhjo4-spec/md-notes`（APK 前缀 `MdNotes`）
- **核心结构**：`www/{index.html,css/style.css,js/{data,fs-bridge,app}.js}`、`android/app/src/main/java/com/youhu/mdnotes/`、`android/build.gradle`、`version.json`、`.github/workflows/android-apk.yml`（文件坐标详见 `AGENTS.md`）
- **已落地核心功能（截至 v1.7.0）**：
  1. 仿 OPPO 便签极简交互：纯黑深色（默认）/ 浅色 / 跟随系统 + 暖黄 `#F5A623`；纯文本编辑无底部工具栏、撤销/重做与防抖强存。
  2. 真实 `Documents/MarkdownNotes/` 目录映射、12 色 × 21 图标多层树形分组、拖拽排序/嵌套、30 天回收站与扫描外部 `.md` 导入。
  3. 3×3 九宫格手势密码 + 系统指纹/面容私密锁（切后台 30 秒自动锁定）。
  4. 批量独立图/合并长图/`.md`/纯文本直连分享；`.mdpack` 全量打包微信换机迁移（支持微信「用其他应用打开」直接导入）。
  5. 离线 Word/文档一键转 `.md`（`.docx/.doc/.rtf/.html/.txt`，自动区分 `.docx` 与 `.mdpack`）、多篇顺序「合体」与单篇「拆分」工作台。
  6. v1.5.0 新增：顶栏单键「纯净阅读视图」（含表格与待办直接勾选回写 + 长按段落复制无符号纯文本）、`.mdnotes_history/` 隐藏历史快照（单篇滚动 5 份可预览恢复）、系统 `ACTION_SEND` 分享文本二选一（新建 / 追加带时间戳「灵感箱」）、搜索命中行暖黄高亮 + 「全部 / 当前文件夹」胶囊、以及 `⋮` 内置「页内查找与替换」与「文档大纲」。
  7. 全面屏左右边缘侧滑返回上一步、固定签名免翻墙多镜像自动检测更新，CI 已固化 Maven Central GCS 镜像与 Gradle 缓存。
  8. v1.6.0 新增：去掉正文焦点黄框、冷启动进入「全部」、卡片时间改为最近一次真正修改时间、编辑页分割线/圆点/数字工具、合体自动插入分割线、拆分去掉切点分割线、分享菜单「以 .docx 文件分享」。
  9. v1.7.0 新增：图片分享按阅读视图排版，超长笔记分页；分享时尽量把微信放在最前，微信已安装时补上微信，企业微信保留在微信后面。
