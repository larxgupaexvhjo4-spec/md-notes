## 已跑通功能
- 本地完成 **`v2.0.0`（`versionCode: 20`）**：用户真机反馈修复两项，版本号按用户要求改 2.0。
- 分割线贴紧：本体 14px/margin 0，相邻段落/列表边距收至 2px，wys 块间 gap（14→2px）与空行块（18→4px）在分割线相邻时收紧，分享图 Canvas 高 36→24；线紧挨上下文字只占一行，其他块间距不变。
- 长按拖拽宽容触发：380ms 到时震动+底部三区；计时内微动不取消（>28px 明显滚动才取消）；按住 ≥300ms 后移动直接进拖拽；move/up/cancel 挂 document 不依赖 setPointerCapture；pointercancel 不吞已触发长按（等 touchend，600ms 兜底）；长按不动出原菜单、回收站/批量不拖、边缘不拖、删除撤销均保留。
- 校验：node --check、断言、cap sync（见报告）；无真机 E2E。
## 刚改文件路径
- `www/js/app.js`、`www/css/style.css`、`www/index.html`（版本）
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`（6 处版本号同步 v2.0.0 / 20）
## 遗留问题
- 待真机确认：分割线是否贴紧如 OPPO；长按底部三区是否出现、拖拽执行、长按菜单、滚动/侧滑不冲突。
## 下一步建议
- 推送 main 触发 Actions，手机覆盖升级 v2.0.0 真机验收；发版后同步云盘速查卡。
