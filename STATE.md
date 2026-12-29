## 已跑通功能
- 本地完成 **`v2.0.5`（`versionCode: 25`）**：笔记合体成功后龙珠融合动画，背景不变。
- 悟天左、特兰克斯右跑入做融合舞步，闪光后悟天克斯登场停留约1秒消失，自动打开合体笔记；总约2.5秒，点屏幕跳过并立即停声，减弱动态效果不播。全程WebAudio合成音效（跑入/舞步/叮/爆发/气浪/消失）+中文TTS喊「融——合！」，TTS不可用降级音效+大字。
- 人物为原作风格比例手绘SVG（悟天黑发道服/特兰克斯紫发/悟天克斯普通形态黑紫发美达摩马甲白裤，非超赛），仅transform/opacity；动画层结束后移除，不重复打开。
- v2.0.2长按多选+底部功能排、主页小文件夹改版、OPPO式分割线保留未动。
- 校验：node --check、断言、cap sync（见报告）；无真机E2E。
## 刚改文件路径
- `www/js/app.js`、`www/css/style.css`
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`www/index.html`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`（6处版本 v2.0.5/23）
## 遗留问题
- 待真机确认：融合动画人物神韵/舞步/停留时长、跳过与自动打开、合体失败不播。
## 下一步建议
- 推送 main 触发 Actions，手机覆盖升级 v2.0.5 真机验收；发版后同步云盘速查卡。
