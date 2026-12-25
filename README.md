# md笔记

极简离线本地 Markdown 便签安卓 APP（仿 OPPO 便签交互，零外部 CDN，断网秒开），支持真实 `.md` 目录映射、多层分组树、9 点手势 + 指纹私密锁、批量转图片/文件分享、`.mdpack` 微信换机迁移与免翻墙自动检测更新。

## 在哪儿看 / 直接下载

- **网页版在线体验（手机/电脑浏览器直接打开，无需安装）**：
  - https://larxgupaexvhjo4-spec.github.io/md-notes/www/
  - 备用（CDN 加速）：https://cdn.jsdelivr.net/gh/larxgupaexvhjo4-spec/md-notes@main/www/index.html
- **安卓 APK 下载页（GitHub Release）**：
  - https://github.com/larxgupaexvhjo4-spec/md-notes/releases/latest
- **国内免梯子直连下载 APK（v1.8.0）**：
  - https://hk.gh-proxy.org/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.8.0/MdNotes-v1.8.0.apk
  - https://gh-proxy.org/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.8.0/MdNotes-v1.8.0.apk
  - https://gh-proxy.com/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.8.0/MdNotes-v1.8.0.apk
  - https://ghproxy.net/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.8.0/MdNotes-v1.8.0.apk

## 核心特性

- **仿 OPPO 便签视觉**：纯黑深色（默认）/ 极浅灰白 / 跟随系统三主题 + 暖黄 `#F5A623`；首页去掉多余「便签」大标题，放大可左右滑动的文件夹胶囊。
- **极简纯文本编辑 + 纯净阅读视图**：默认纯文本无底部工具栏、撤销/重做、信息栏点夹快移、每字防抖 + 生命周期强存；顶栏单键秒切 Markdown 阅读视图（待办清单直接勾选回写、长按段落复制剔除符号的纯文本直粘微信）；右上角 `⋮` 内置「页内查找与替换」「文档大纲」与「历史版本」（`.mdnotes_history/` 滚动保留 5 份）。
- **系统分享接收与搜索升级**：支持其他 App 分享文本/链接（二选一新建笔记或追加到带时间戳的「灵感箱」末尾）；搜索结果卡片截取并暖黄 `#F5A623` 高亮命中行，支持「全部 / 当前文件夹」切换胶囊。
- **多层树形分组**：12 色 × 21 图标自定义；「管理」模式支持置顶/编辑/移动及「取消」回滚；长按自由拖动排序/拖入嵌套/回根目录；向下展开显示子文件夹与便签标题。
- **批量分享（无下载）**：顶栏一键进入批量编辑或批量分享（右侧顺序：`全选 · 取消 · 完成`）；支持每篇独立图片 / 合并长图 / `.md` 原文件 / 纯文本直连分享至微信等其他 App。
- **笔记合体与拆分**：多篇按顺序「合体」（`## 标题` 分隔）；单篇可「拆分」成任意多篇（点行自由插刀 + 按 `##` / `#` / `---` / 空行一键预切，自动提取标题）。
- **隐私与换机**：3×3 九宫格手势密码 + 系统指纹/面容锁（切后台 30 秒自动锁定）；30 天回收站自动清理；外部 `.md` 一键「整夹移入」自动建多层分组与「常驻自动导入文件夹」静默同步；`.mdpack` 单文件全量打包微信换机迁移。
- **手势与更新**：屏幕左右边缘侧滑返回上一步（带暖黄指示条）；固定签名 Release APK，后续覆盖升级不丢本地数据，应用内多镜像免翻墙自动检测更新。

## 目录结构

- `www/`：纯原生 HTML/CSS/JS 单页离线应用（零外部 CDN）
- `android/app/src/main/java/com/youhu/mdnotes/`：4 个原生插件（`LocalMdFilePlugin`、`AppLockPlugin`、`MigrationPackPlugin`、`ApkUpdaterPlugin`）
- `version.json`：自动更新版本清单
- `.github/workflows/android-apk.yml`：GitHub Actions 自动打包并发布固定签名 Release APK
