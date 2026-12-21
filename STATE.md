## 已跑通功能
- v1.3.0 准备发版：新增离线 Word/文档转 `.md`（`.docx` 标题/粗斜体/列表/表格 + `.html`/`.rtf`/`.txt` + `.doc` 尽力提取纯文本，文件名可改）。
- 新增笔记「合体」功能：长按单篇新增「分享/合体」，右上角 `⋮` 新增「合体」，支持顺序标号 `1/2/3`、`↑↓` 调序、默认填第 1 篇标题可改、`## 标题` 分隔与可选「合体后移入回收站」（默认关）。
## 刚改文件路径
- `android/app/src/main/{AndroidManifest.xml,java/com/youhu/mdnotes/{DocToMarkdownConverter,MainActivity}.java}`
- `www/{index.html,css/style.css,js/{data,fs-bridge,app}.js}`、`package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`STATE.md`
## 遗留问题
- 暂无阻断问题；待 360×780 复测与 GitHub Actions #4 编译出包。
## 下一步建议
- 绿勾后通知用户在 APP 内「设置 → 检查版本更新」或通过 4 条免翻墙通道升级 `v1.3.0`。
