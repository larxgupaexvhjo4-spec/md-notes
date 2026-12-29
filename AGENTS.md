# AGENTS.md — md笔记（`md-notes`）

> 本文件专为任意连上 GitHub 的 AI 工具编写，目标是**用最少 Token 精准定位并修改**。

## 1. 开工铁律
1. 开工只读 `STATE.md` + 本文件；按需再读 `SPEC.md`、`RULES.md`。
2. **严禁整文件通读 `www/js/app.js`（4,620 行）、`www/css/style.css`（2,686 行）或 `www/js/fs-bridge.js`（1,400 行）**，必须按下方锚点切片读取 150–300 行。
3. 本机无 JDK / Android SDK：不跑本地 Gradle 编译；改完运行 `npx cap sync android` + 静态校验，推送触发 GitHub Actions。
4. 只改点名模块；完工必更新 `STATE.md`（≤ 20 行）；严禁写入任何签名密码、Token 或私钥。
5. **无框输入铁律**：文字块编辑必须无框内联（点哪里原地打字，同渲染排版），严禁恢复卡片框/底色/删除此块·取消·完成按钮；失焦提交、删空自动移除。图表全屏查看器只看不改，编辑仍在笔记内图上进行。
6. **长按选字铁律**：全应用禁长按选字/弹系统复制菜单，仅正在打字的输入框（input/textarea/contenteditable）可长按选字复制；全局 CSS 禁选与 JS selectstart/contextmenu 守卫严禁删除或弱化；新增界面/功能必须遵守，验收时逐页长按检查。

## 2. 项目快照
- **应用名 / 版本**：`md笔记` · `v2.1.0`（`versionCode: 30`）｜**包名**：`com.youhu.mdnotes`
- **技术栈**：原生 HTML/CSS/JS 单页离线应用 + Capacitor 6 Android + 5 个原生插件
- **在线试玩**：`https://larxgupaexvhjo4-spec.github.io/md-notes/www/`
- **GitHub 仓**：`https://github.com/larxgupaexvhjo4-spec/md-notes`

## 3. 前端核心文件与模块坐标表（基准 v1.5.0）
- `www/index.html`（398 行，含 `#searchScopeBar`、`#editorFindBar`、`#editorPreview`、`#viewSplit`）；`www/js/data.js`（339 行）：静态配置、12 色 × 21 图标、UI 图标与示例数据；`www/css/style.css`（2,686 行）：按 CSS 选择器搜索定位（v1.5.0 样式在文件末尾 `/* ===== v1.5.0 ... ===== */`）。

### `www/js/app.js`（4,620 行）锚点速查
| 行号起点 | 模块 | 定位锚点（注释 / 函数） |
|---|---|---|
| `L121` | 主题与字号 | `// ===== 主题与字号 =====` |
| `L193` | 首页渲染与搜索摘要 | `renderCapsules` (`L193`)、`buildSearchSnippet` (`L293`)、`renderHome` (`L372`) |
| `L537` | 批量编辑 / 分享 / 合体 | `// ===== 批量编辑 / 批量分享 / 笔记合体模式 =====` |
| `L586` | 顶部 `⋮` 菜单 | `// ===== 顶部 ⋮ 弹出菜单 =====` |
| `L659–L910` | 通用 Modal 与快捷操作菜单（含长按「拆分」） | `// ===== 通用 Modal 控制 =====` / `快捷操作菜单` |
| `L911–L1073` | 文件夹树选择器 / 新建编辑笔记本 | `// ===== 文件夹树选择器` / `新建 / 编辑笔记本弹窗` |
| `L1074` | 分组管理页与长按进多选+底部功能排（v2.0.2，替代拖拽三区）
| `L1413` | 极简纯文本编辑页 | `openEditor` (`L1414`)；`openHistoryModal` (`L1555`) |
| `L1726` | 纯净阅读视图 + 段落纯文本复制 | `renderMarkdownPreview` (`L1726`)、`toggleEditorPreview` (`L1880`) |
| `L1963` | 页内查找替换 & 文档大纲 | `openEditorFindBar` (`L1963`)、`openOutlineModal` (`L2170`) |
| `L2212` | 离线 Canvas 转图片与分享 / 编辑页 `⋮` | `renderSingleNoteCanvas`、`openEditorMoreMenu` (`L2540`) |
| `L2683` | 搜索浮层（含范围胶囊切换） | `// ===== 搜索浮层 =====` |
| `L2758` | 3×3 九宫格手势 + 指纹锁 | `// ===== 3×3 九宫格手势锁` |
| `L2982` | 扫描外部 `.md` 导入弹窗 | `// ===== 扫描外部 .md 导入弹窗` |
| `L3222` / `L3273` | 设置页 / 免翻墙自动更新 | `// ===== 设置页 =====` / `免翻墙多镜像自动检测更新` |
| `L3360` | 事件绑定（含查找条、阅读视图待办/长按、拆分工作台） | `// ===== 事件绑定 =====` |
| `L3870` | 统一返回栈 + 左右边缘侧滑返回 | `// ===== 统一返回栈 + 屏幕左右边缘侧滑返回上一步 =====` |
| `L4022` | 笔记合体确认弹窗 | `// ===== 笔记合体确认弹窗` |
| `L4145` | 笔记拆分工作台（拆成任意篇） | `openSplitView` (`L4145`) |
| `L4376` | 微信/外部文档与分享文本接收分流 | `handleIncomingExternalFile` (`L4376`，含 `shared_text`) |

### `www/js/fs-bridge.js`（1,400 行）锚点速查
- `L22–L326`：原生桥接、历史快照（`getNoteHistoryKey` `L68`）、灵感箱追加（`appendToInbox` `L192`）与真实磁盘同步
- `L327–L450`：外部 `.md` 导入、笔记合体与拆分（`importSingleExternalMd` `L327`、`splitNote` `L380`）
- `L771` / `L1078`：`saveNote` / `searchNotes`（支持 `global` / `folder` / `private`）

## 4. 原生 Java 插件地图（`android/app/src/main/java/com/youhu/mdnotes/`）
- `MainActivity.java`：返回键接管 + `onCreate`/`onNewIntent` 外部 Intent 文件秒拷与 `ACTION_SEND` `shared_text` 文本分流。
- `LocalMdFilePlugin.java`：`Documents/MarkdownNotes/` 真实读写、强落盘、外部扫描与分享；隐藏目录 `.mdnotes_history/` 快照读写清理。
- `AppLockPlugin.java`：`BiometricPrompt` 系统指纹/面容验证。
- `MigrationPackPlugin.java`：`.mdpack` 全量 ZIP 导出分享与防重名导入（排除 `.mdnotes_history`）。
- `DocToMarkdownConverter.java`：纯 Java 离线 `.docx/.doc/.rtf/.html` 转 `.md`（按 `word/document.xml` 区分 `.mdpack`）。
- `ApkUpdaterPlugin.java`：免翻墙多镜像校验与调起覆盖安装。

## 5. CI、验收与发版速查
- **防 429 CI 已固化**：`android/build.gradle` 置顶 Maven Central GCS 镜像；`.github/workflows/android-apk.yml` 已启用 `gradle/actions/setup-gradle@v4`（构建约 2m22s，纯改文档加 `[skip ci]`）。
- **版本号逢十进位铁律**：补丁位每到 10 自动进 1 位，如 v2.0.9 后是 v2.1.0（不是 v2.0.10），v2.1.9 后是 v2.2.0；versionCode 照常 +1。
- **发版 6 处版本号同步**：`package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、前端版本常量、`README.md` 4 条免翻墙链接。
- **云盘回写（每次更新必做铁律）**：每次功能更新或发版后，必须总结本次新增/改动功能，并同步回写 Google Drive `09_APP与制作/APP速查卡_md笔记`（Google Doc `1GZvwwkkOsDepPwN1b6afIkoeQhFr83BnSgwEhaK_T_I`、`.md` `1wWCzvFU2RKVhuqpOqyPFP1vEREOoK5Dh`、`BASE__*.txt` `1-8WyRfiFMowcTOKbFK8TdV9XzFrqvLQb`）及 `99_档案维护/变更记录`（`1hykjbDwLXWeZxO1w_futJwqkRgG7ZrcEoW5YqtcuFh0`），改完回读核验。
