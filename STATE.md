## 已跑通功能
- **`v2.0.6`（`versionCode: 26`）**：笔记合体动画换成用户提供的纯绿幕视频，透明叠加在真实笔记界面上播放。
- 素材：用户绿幕 mp4（1280x720、7.5秒、带原声音轨），FFmpeg 取样背景亮绿 #12D827，chromakey+despill 转 Alpha VP9 WebM `www/media/fusion.webm`（960x540、约1.1MB，alpha_mode=1）。抽走步/相碰/悟天克斯全身帧合成深浅背景自检：人物完整、特兰克斯深绿道服未抠穿、无明显绿边。
- 合并确认后全屏透明浮层淡入（居中偏下、360px适配不变形），原声播放，旧 WebAudio 合成音效与中文 TTS 已移除防双声；播完淡出自动打开合体笔记；点击/系统返回跳过；异常静默跳过；减弱动态效果不播；禁长按选字。
- v2.0.2长按多选+底部功能排、主页小文件夹、OPPO式分割线保留未动。
- 校验：node --check、断言、cap sync；无真机E2E。
## 刚改文件路径
- `www/js/app.js`、`www/css/style.css`、`www/media/fusion.webm`（新增）
- 版本6处 v2.0.6/26，`STATE.md`
## 遗留问题
- 待真机确认：透明叠加效果、原声音量、跳过/返回、自动打开、WebView VP9 Alpha 兼容。
## 下一步建议
- 推送 main 触发 Actions，覆盖升级 v2.0.6 真机验收；同步云盘速查卡。
