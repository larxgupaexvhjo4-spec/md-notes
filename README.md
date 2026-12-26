# md笔记

极简离线本地 Markdown 便签安卓 APP（仿 OPPO 便签交互，零外部 CDN，断网秒开），支持真实 `.md` 目录映射、多层分组树、9 点手势 + 指纹私密锁、批量转图片/文件分享、`.mdpack` 微信换机迁移与免翻墙自动检测更新。

## 在哪儿看 / 直接下载

- **网页版在线体验（手机/电脑浏览器直接打开，无需安装）**：
  - https://larxgupaexvhjo4-spec.github.io/md-notes/www/
  - 备用（CDN 加速）：https://cdn.jsdelivr.net/gh/larxgupaexvhjo4-spec/md-notes@main/www/index.html
- **安卓 APK 下载页（GitHub Release）**：
  - https://github.com/larxgupaexvhjo4-spec/md-notes/releases/latest
- **国内免梯子直连下载 APK（v1.12.0）**：
  - https://hk.gh-proxy.org/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.12.0/MdNotes-v1.12.0.apk
  - https://gh-proxy.org/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.12.0/MdNotes-v1.12.0.apk
  - https://gh-proxy.com/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.12.0/MdNotes-v1.12.0.apk
  - https://ghproxy.net/https://github.com/larxgupaexvhjo4-spec/md-notes/releases/download/v1.12.0/MdNotes-v1.12.0.apk

## 核心特性

- **仿 OPPO 便签视觉**：纯黑深色（默认）/ 极浅灰白 / 跟随系统三主题 + 暖黄 `#F5A623`；首页锁定「全部」为唯一底板视图（左侧「全部」胶囊常驻）。
- **极简纯文本编辑 + 纯净阅读视图**：默认纯文本无底部工具栏、撤销/重做、信息栏点夹快移、每字防抖 + 生命周期强存；顶栏单键秒切 Markdown 阅读视图（待办清单直接勾选回写、长按段落复制剔除符号的纯文本直粘微信）；右上角 `⋮` 内置「页内查找与替换」「文档大纲」与「历史版本」（`.mdnotes_history/` 滚动保留 5 份）。
- **系统分享接收与搜索升级**：支持其他 App 分享文本/链接（二选一新建笔记或追加到带时间戳的「灵感箱」末尾）；搜索结果卡片截取并暖黄 `#F5A623` 高亮命中行，支持「全部 / 当前文件夹」切换胶囊。
- **「分组」页与多层树形目录**：仿 OPPO 三卡片布局（「全部便签」/「我的分组」首行内置「默认」+ 实心彩色笔记本 /「私密便签」+「最近删除」）；管理态支持左侧 `≡` 长按自由拖动排序/嵌套、多选暖黄勾选框、底部 4 键悬浮栏（编辑 / 置顶 / 设为私密 / 多选一键删除文件夹，内部笔记移入最近删除 30 天）。
- **批量分享（无下载）**：顶栏一键进入批量编辑或批量分享（右侧顺序：`全选 · 取消 · 完成`）；支持每篇独立图片 / 合并长图 / `.md` 原文件 / 纯文本直连分享至微信等其他 App。
- **笔记合体与拆分**：多篇按顺序「合体」（`## 标题` 分隔）；单篇可「拆分」成任意多篇（点行自由插刀 + 按 `##` / `#` / `---` / 空行一键预切，自动提取标题）。
- **隐私、防丢与换机**：3×3 九宫格手势密码 + 系统指纹/面容锁（切后台 30 秒自动锁定）；30 天回收站自动清理；启动/更新/切回前台自动重扫本地根目录并无损抢救旧私有目录遗留笔记（设置页支持手动「重扫」）；外部 `.md` 一键「整夹移入」自动建多层分组与「常驻自动导入文件夹」静默同步；`.mdpack` 单文件全量打包微信换机迁移。
- **图表与分割线（v1.10.0）**：编辑页工具栏「图表」填表创建柱状图、饼图与从上到下无限分叉的树状图（节点可折叠/展开），不用手打语法；阅读视图点按图表随时修改/删除，柱状图与饼图一键互换；图表按屏幕宽度自动缩放一屏完整显示、不用左右滑，分享为图片时同步绘制；分割线改为全宽渐隐线 + 中心暖黄菱形饰点。
- **图表第二批（v1.11.0）**：新增折线图（平滑曲线+面积填充）、打卡热力图（按月日历点按打卡、连续天数汇总，阅读视图点格子直接打卡）、时间轴（日期/标题/备注，可排序）、四象限图（重要/紧急 2×2 分区）；与第一批共用填表创建与点按修改，柱状/饼图/折线一键互换，全部一屏完整显示、分享图片同步绘制。
- **双链、知识图谱与闪卡（v1.12.0）**：正文 `[[笔记标题]]` / `[[标题|显示文字]]` 阅读视图点按跳转（同名选择、不存在一键新建、返回栈回退），编辑页工具栏「双链」搜索选笔记插入，阅读视图底部反向链接列表；分组页「知识图谱」整图一屏显示双链关系、点圆点打开笔记、可显示孤立笔记；工具栏「闪卡」填表创建卡组，阅读视图翻卡/随机/掌握标记（未掌握末尾重练）/完成统计，点按随时修改，分享图片绘制问答清单。
- **手势与更新**：屏幕左右边缘侧滑返回上一步（带暖黄指示条）；固定签名 Release APK，后续覆盖升级不丢本地数据，应用内多镜像免翻墙自动检测更新。

## 目录结构

- `www/`：纯原生 HTML/CSS/JS 单页离线应用（零外部 CDN）
- `android/app/src/main/java/com/youhu/mdnotes/`：4 个原生插件（`LocalMdFilePlugin`、`AppLockPlugin`、`MigrationPackPlugin`、`ApkUpdaterPlugin`）
- `version.json`：自动更新版本清单
- `.github/workflows/android-apk.yml`：GitHub Actions 自动打包并发布固定签名 Release APK
