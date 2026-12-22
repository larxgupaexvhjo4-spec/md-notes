# AGENTS.md — md笔记（`md-notes`）

> 本文件专为任意连上 GitHub 的 AI 工具编写，目标是**用最少 Token 精准定位并修改**。

## 1. 开工铁律
1. 开工只读 `STATE.md` + 本文件；按需再读 `SPEC.md`、`RULES.md`。
2. **严禁整文件通读 `www/js/app.js`（3,670 行）、`www/css/style.css`（2,160 行）或 `www/js/fs-bridge.js`（1,220 行）**，必须按下方锚点切片读取 150–300 行。
3. 本机无 JDK / Android SDK：不跑本地 Gradle 编译；改完运行 `npx cap sync android` + 静态校验，推送触发 GitHub Actions。
4. 只改点名模块；完工必更新 `STATE.md`（≤ 20 行）；严禁写入任何签名密码、Token 或私钥。

## 2. 项目快照
- **应用名 / 版本**：`md笔记` · `v1.4.0`（`versionCode: 5`）｜**包名**：`com.youhu.mdnotes`
- **技术栈**：原生 HTML/CSS/JS 单页离线应用 + Capacitor 6 Android + 5 个原生插件
- **在线试玩**：`https://larxgupaexvhjo4-spec.github.io/md-notes/www/`
- **GitHub 仓**：`https://github.com/larxgupaexvhjo4-spec/md-notes`

## 3. 前端核心文件与模块坐标表（基准 v1.4.0）
- `www/index.html`（370 行，含 `#viewSplit` 拆分工作台）；`www/js/data.js`（336 行）：静态配置、12 色 × 21 图标与示例数据；`www/css/style.css`（2,160 行）：按 CSS 选择器搜索定位（拆分样式在文件末尾 `/* ===== 笔记拆分工作台 ===== */`）。

### `www/js/app.js`（3,670 行）锚点速查
| 行号起点 | 模块 | 定位锚点（注释 / 函数） |
|---|---|---|
| `L113` | 主题与字号 | `// ===== 主题与字号 =====` |
| `L179` | 首页渲染 | `renderCapsules` (`L180`)、`renderHome` (`L322`) |
| `L487` | 批量编辑 / 分享 / 合体 | `// ===== 批量编辑 / 批量分享 / 笔记合体模式 =====` |
| `L536` | 顶部 `⋮` 菜单 | `// ===== 顶部 ⋮ 弹出菜单 =====` |
| `L609–L860` | 通用 Modal 与快捷操作菜单（含长按「拆分」入口 `actSplit`） | `// ===== 通用 Modal 控制 =====` / `快捷操作菜单` |
| `L861–L1023` | 文件夹树选择器 / 新建编辑笔记本 | `// ===== 文件夹树选择器` / `新建 / 编辑笔记本弹窗` |
| `L1024` | 分组管理页与长按拖拽嵌套 | `renderFolderTreeNodes` (`L1062`)、`renderManager` (`L1275`) |
| `L1363` | 极简纯文本编辑页 | `openEditor` (`L1364`)；编辑页 `⋮` 含 `edSplit` |
| `L1470–L1921` | 离线 Canvas 转图片与分享 | `renderSingleNoteCanvas`、`renderMergedNotesCanvas`、`shareFilesToOtherApps` |
| `L1922` | 搜索浮层 | `renderSearch` (`L1935`) |
| `L1964` | 3×3 九宫格手势 + 指纹锁 | `lockPrivateZone` (`L2179`) |
| `L2188` | 扫描外部 `.md` 导入弹窗 | `// ===== 扫描外部 .md 导入弹窗` |
| `L2428` / `L2479` | 设置页 / 免翻墙自动更新 | `// ===== 设置页 =====` / `免翻墙多镜像自动检测更新` |
| `L2566` | 事件绑定（含 `// 拆分工作台`） | `// ===== 事件绑定 =====` |
| `L2973` | 统一返回栈 + 左右边缘侧滑返回 | `// ===== 统一返回栈 + 屏幕左右边缘侧滑返回上一步 =====` |
| `L3121` | 笔记合体确认弹窗 | `// ===== 笔记合体确认弹窗` |
| `L3233` | 笔记拆分工作台（拆成任意篇） | `openSplitView` (`L3244`)、`computeSplitSegments`、`renderSplitLines`、`applySplitPreset`、`openSplitConfirmModal` (`L3375`) |
| `L3474` | 微信/外部文档打开接收分流 | `handleIncomingExternalFile` (`L3475`) |

### `www/js/fs-bridge.js`（1,220 行）锚点速查
- `L22–L169`：原生桥接与真实磁盘同步（`hydrateNative`、`checkStoragePermission`、`importMdPackFromCache`）
- `L170–L255`：外部 `.md` 导入、笔记合体与拆分（`importSingleExternalMd`、`mergeNotes`、`splitNote` `L223`）
- `L256–L500+`：初始化、回收站自动清理、置顶、文件名/目录去重工具

## 4. 原生 Java 插件地图（`android/app/src/main/java/com/youhu/mdnotes/`）
- `MainActivity.java`：返回键接管 + `onCreate`/`onNewIntent` 外部 Intent `content://` 秒拷与魔数分流。
- `LocalMdFilePlugin.java`：`Documents/MarkdownNotes/` 真实读写、强落盘、外部扫描与分享。
- `AppLockPlugin.java`：`BiometricPrompt` 系统指纹/面容验证。
- `MigrationPackPlugin.java`：`.mdpack` 全量 ZIP 导出分享与防重名导入。
- `DocToMarkdownConverter.java`：纯 Java 离线 `.docx/.doc/.rtf/.html` 转 `.md`（按 `word/document.xml` 区分 `.mdpack`）。
- `ApkUpdaterPlugin.java`：免翻墙多镜像校验与调起覆盖安装。

## 5. CI、验收与发版速查
- **防 429 CI 已固化**：`android/build.gradle` 置顶 Maven Central GCS 镜像；`.github/workflows/android-apk.yml` 已启用 `gradle/actions/setup-gradle@v4`（构建约 2m22s，纯改文档加 `[skip ci]`）。
- **发版 6 处版本号同步**：`package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、前端版本常量、`README.md` 4 条免翻墙链接。
- **云盘回写（每次更新必做铁律）**：每次功能更新或发版后，必须总结本次新增/改动功能，并同步回写 Google Drive `09_APP与制作/APP速查卡_md笔记`（Google Doc `1GZvwwkkOsDepPwN1b6afIkoeQhFr83BnSgwEhaK_T_I`、`.md` `1wWCzvFU2RKVhuqpOqyPFP1vEREOoK5Dh`、`BASE__*.txt` `1-8WyRfiFMowcTOKbFK8TdV9XzFrqvLQb`）及 `99_档案维护/变更记录`（`1hykjbDwLXWeZxO1w_futJwqkRgG7ZrcEoW5YqtcuFh0`），改完回读核验。
