## 已跑通功能
- 本地完成 **`v1.16.0`（`versionCode: 17`）**（未推送、未发版）：长按选字全面修复（用户真机反馈：长按树节点选字并弹系统复制/分享/全选菜单）。
- 全局 CSS：`html,body,*` 禁用 `user-select` 与 `-webkit-touch-callout`，SVG 文字、图片/链接拖拽一并禁用；仅文本类 input/textarea/contenteditable 恢复 `user-select:text`。
- JS 守卫：捕获阶段拦截输入框外的 `selectstart`/`contextmenu`（只 preventDefault 不 stopPropagation，长按拖动排序/卡片长按菜单/图上点选不受影响）。
- 移除文字块长按复制纯文本（预览区与所见即所得区处理函数、复制弹窗函数、pressing 高亮样式全删）；渲染内容长按无动作，只有正在打字的输入框可长按复制。
- 校验：`node --check`、`git diff --check`、CSS/守卫断言与 isEditableTarget 抽取测试（见本次报告）；仓库无单测/无头浏览器，未做 E2E。
## 刚改文件路径
- `www/css/style.css`（全局禁选+输入框例外）、`www/js/app.js`（守卫、删长按复制）
- `package.json`、`package-lock.json`、`android/app/build.gradle`、`version.json`、`www/index.html`、`README.md`、`SPEC.md`、`AGENTS.md`、`STATE.md`（6 处版本号同步 v1.16.0 / 17）
## 遗留问题
- 待真机确认：各处长按不再弹系统菜单、输入框内长按选字/粘贴/输入法正常、长按拖动排序与卡片长按菜单不受影响；此前待确认项继续保留。
- 云盘档案回写（APP速查卡 + 变更记录）尚未做，待推送发版时一并同步（只写其他AI专用，不碰 Gemini 专用）。
## 下一步建议
- 审查本地改动后推送 main 触发 GitHub Actions 打包，手机「设置 → 检查版本更新」覆盖升级 v1.16.0，真机验收长按行为。
