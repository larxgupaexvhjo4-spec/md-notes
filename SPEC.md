# 项目规格书（SPEC.md）— md笔记

- **项目名称**：md笔记 / MD便签（`md-notes`） `v1.4.0`（`versionCode: 5`）
- **技术栈**：原生 HTML/CSS/JS 单页离线应用（零外部 CDN）+ Capacitor 6 Android（包名 `com.youhu.mdnotes`）
- **GitHub 仓库**：`larxgupaexvhjo4-spec/md-notes`（APK 前缀 `MdNotes`）
- **核心结构**：`www/{index.html,css/style.css,js/{data,fs-bridge,app}.js}`、`android/app/src/main/java/com/youhu/mdnotes/`、`android/build.gradle`、`version.json`、`.github/workflows/android-apk.yml`（文件坐标详见 `AGENTS.md`）
- **已落地核心功能（截至 v1.4.0）**：
  1. 仿 OPPO 便签极简交互：纯黑深色（默认）/ 浅色 / 跟随系统 + 暖黄 `#F5A623`；纯文本编辑无底部工具栏、撤销/重做与防抖强存。
  2. 真实 `Documents/MarkdownNotes/` 目录映射、12 色 × 21 图标多层树形分组、拖拽排序/嵌套、30 天回收站与扫描外部 `.md` 导入。
  3. 3×3 九宫格手势密码 + 系统指纹/面容私密锁（切后台 30 秒自动锁定）。
  4. 批量独立图/合并长图/`.md`/纯文本直连分享；`.mdpack` 全量打包微信换机迁移（支持微信「用其他应用打开」直接导入）。
  5. 离线 Word/文档一键转 `.md`（`.docx/.doc/.rtf/.html/.txt`，自动区分 `.docx` 与 `.mdpack`）与多篇笔记顺序「合体」（`1/2/3`、`↑↓` 调序、`## 标题` 分隔）；v1.4.0 新增单篇「拆分」成任意多篇（点行自由插刀 + `##`/`#`/`---`/空行一键预切、自动提取标题、可选原稿移入回收站）。
  6. 全面屏左右边缘侧滑返回上一步、固定签名免翻墙多镜像自动检测更新，CI 已固化 Maven Central GCS 镜像与 Gradle 缓存。
