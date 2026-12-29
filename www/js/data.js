/* MD便签 — 预设 12 色、21 枚笔记本图标、UI 图标与浏览器预览初始数据（零外部依赖） */
(function (global) {
  'use strict';

  const FOLDER_COLORS = [
    { id: 'amber', name: '暖黄', hex: '#F5A623' },
    { id: 'orange', name: '活力橙', hex: '#FF7A2F' },
    { id: 'coral', name: '珊瑚红', hex: '#FF4D5E' },
    { id: 'pink', name: '樱花粉', hex: '#F06292' },
    { id: 'violet', name: '紫罗兰', hex: '#9C59F5' },
    { id: 'lavender', name: '薰衣草紫', hex: '#7C7CF8' },
    { id: 'blue', name: '科技蓝', hex: '#3B82F6' },
    { id: 'teal', name: '青绿', hex: '#14B8A6' },
    { id: 'emerald', name: '翡翠绿', hex: '#22C55E' },
    { id: 'lime', name: '草木绿', hex: '#84CC16' },
    { id: 'brown', name: '大地棕', hex: '#A17452' },
    { id: 'gray', name: '中性灰', hex: '#8E8E93' }
  ];

  // 21 枚常用笔记本简约线性/面性图标（3行×7列）
  const FOLDER_ICONS = [
    { id: 'notebook', name: '笔记本', svg: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18M12 8h4M12 12h4"/>' },
    { id: 'home', name: '主页', svg: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 001 1h12a1 1 0 001-1V9.5"/><path d="M10 21v-6h4v6"/>' },
    { id: 'briefcase', name: '公文包', svg: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2M3 12h18"/>' },
    { id: 'gradcap', name: '学士帽', svg: '<path d="M2 9l10-5 10 5-10 5-10-5z"/><path d="M6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5M22 9v6"/>' },
    { id: 'alert', name: '感叹号', svg: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>' },
    { id: 'bell', name: '铃铛', svg: '<path d="M6 16v-5a6 6 0 1112 0v5l2 2H4l2-2z"/><path d="M10 20a2 2 0 004 0"/>' },
    { id: 'star', name: '星标', svg: '<path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6-5.4-2.8L6.6 19.7l1-6-4.4-4.3 6.1-.9L12 3z"/>' },
    { id: 'users', name: '人群', svg: '<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0112 0"/><circle cx="17" cy="9" r="2.3"/><path d="M16 14.2a4.5 4.5 0 015 4.8"/>' },
    { id: 'chat', name: '气泡', svg: '<path d="M4 5h16a1 1 0 011 1v10a1 1 0 01-1 1H9l-5 4V6a1 1 0 011-1z"/><path d="M8 10h8M8 13.5h5"/>' },
    { id: 'plane', name: '飞机', svg: '<path d="M21 3L3 11l7 3 3 7 8-18z"/><path d="M10 14l11-11"/>' },
    { id: 'palm', name: '椰树', svg: '<path d="M12 21v-9"/><path d="M12 12c-2-3.5-5.5-4.5-8.5-3"/><path d="M12 12c2-3.5 5.5-4.5 8.5-3"/><path d="M12 12c-1-4-4-6.5-7-6.5"/><path d="M12 12c1-4 4-6.5 7-6.5"/><path d="M8 21h8"/>' },
    { id: 'bag', name: '购物袋', svg: '<path d="M6 8h12l1 12a1 1 0 01-1 1H6a1 1 0 01-1-1L6 8z"/><path d="M9 8V6a3 3 0 016 0v2"/>' },
    { id: 'money', name: '钱袋', svg: '<path d="M9 3h6l-1.5 4h-3L9 3z"/><path d="M10.5 7C6.8 8.3 5 11.4 5 15c0 3.3 2.5 6 7 6s7-2.7 7-6c0-3.6-1.8-6.7-5.5-8"/><path d="M12 11v6M10 13h4"/>' },
    { id: 'gift', name: '礼物', svg: '<rect x="4" y="8" width="16" height="4" rx="1"/><path d="M5 12h14v8a1 1 0 01-1 1H6a1 1 0 01-1-1v-8zM12 8v13"/><path d="M12 8c-2 0-4-1.2-4-2.8S9.4 3 10.7 4L12 8zm0 0c2 0 4-1.2 4-2.8S14.6 3 13.3 4L12 8z"/>' },
    { id: 'coffee', name: '咖啡', svg: '<path d="M4 9h12v6a5 5 0 01-5 5H9a5 5 0 01-5-5V9z"/><path d="M16 10h2a2.5 2.5 0 010 5h-2M8 5.5v1.5M12 4.5v2.5"/>' },
    { id: 'book', name: '书本', svg: '<path d="M4 5.5A2.5 2.5 0 016.5 3H12v17H6.5A2.5 2.5 0 004 22V5.5z"/><path d="M20 5.5A2.5 2.5 0 0017.5 3H12v17h5.5a2.5 2.5 0 012.5 2V5.5z"/>' },
    { id: 'utensils', name: '餐具', svg: '<path d="M6 3v7a3 3 0 006 0V3M9 3v18M17 3c1.7 0 3 2.2 3 5v4h-3v9"/>' },
    { id: 'sport', name: '运动', svg: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>' },
    { id: 'mic', name: '麦克风', svg: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3M8.5 21h7"/>' },
    { id: 'paw', name: '猫爪', svg: '<circle cx="7" cy="9" r="1.8"/><circle cx="12" cy="6.8" r="1.8"/><circle cx="17" cy="9" r="1.8"/><path d="M12 11.5c-3 0-5.5 2.7-5.5 5 0 1.8 1.5 3 3.2 2.6.8-.2 1.5-.6 2.3-.6s1.5.4 2.3.6c1.7.4 3.2-.8 3.2-2.6 0-2.3-2.5-5-5.5-5z"/>' },
    { id: 'smile', name: '笑脸', svg: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.6 2.2 2.3 3.5 2.3s2.5-.7 3.5-2.3"/><circle cx="9" cy="10" r=".8" fill="currentColor"/><circle cx="15" cy="10" r=".8" fill="currentColor"/>' }
  ];

  // UI 基础线性图标
  const UI_ICONS = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.2 4.2"/>',
    more: '<circle cx="12" cy="5.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.4" fill="currentColor" stroke="none"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
    redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
    share: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 13v6a1 1 0 001 1h12a1 1 0 001-1v-6"/>',
    drawer: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M12.5 9h5M12.5 13h4"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 018 0v3"/>',
    unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 017.5-1.9"/>',
    trash: '<path d="M4 7h16M9 7V4.5a1 1 0 011-1h4a1 1 0 011 1V7M6.5 7l1 12.5a1.5 1.5 0 001.5 1.5h6a1.5 1.5 0 001.5-1.5L17.5 7"/>',
    pin: '<path d="M14.5 3.5l6 6-2 2-2.5-.5L12 15l1 2-1.5 1.5L8 15l-4.5 5.5L9 16 5.5 12.5 7 11l2 1 4-4-.5-2.5 2-2z"/>',
    pinFill: '<path d="M14.5 3.5l6 6-2 2-2.5-.5L12 15l1 2-1.5 1.5L8 15l-4.5 5.5L9 16 5.5 12.5 7 11l2 1 4-4-.5-2.5 2-2z" fill="currentColor" stroke="currentColor" stroke-width="1"/>',
    chevronRight: '<path d="M9 6l6 6-6 6"/>',
    chevronDown: '<path d="M6 9l6 6 6-6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    fingerprint: '<path d="M12 10.5a2.5 2.5 0 00-2.5 2.5c0 2.5.4 5 1.2 7"/><path d="M12 10.5a2.5 2.5 0 012.5 2.5c0 1.4-.2 3-.6 4.5"/><path d="M6.5 13a5.5 5.5 0 0111 0c0 1.8-.3 3.7-1 5.5"/><path d="M4.5 11.2A7.8 7.8 0 0112 5.2a7.8 7.8 0 017.5 6"/><path d="M8.5 20.5a11 11 0 01-1.3-5.2"/>',
    scan: '<path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M4 16v2.5A1.5 1.5 0 005.5 20H8M16 20h2.5a1.5 1.5 0 001.5-1.5V16M6 12h12"/>',
    folder: '<path d="M3 6.5A1.5 1.5 0 014.5 5h4.3l2 2h8.7A1.5 1.5 0 0121 8.5v9a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 17.5v-11z"/>',
    folderPlus: '<path d="M3 6.5A1.5 1.5 0 014.5 5h4.3l2 2h8.7A1.5 1.5 0 0121 8.5v9a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 17.5v-11z"/><path d="M12 10.5v5M9.5 13h5"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
    list: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
    edit: '<path d="M4 20h4l10.5-10.5a2 2 0 00-2.8-2.8L5.2 17.2 4 20z"/><path d="M13.5 6.5l4 4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-1.8-.3 1.6 1.6 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.6 1.6 0 00-1-1.5 1.6 1.6 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00.3-1.8 1.6 1.6 0 00-1.5-1H3a2 2 0 110-4h.1a1.6 1.6 0 001.5-1 1.6 1.6 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 001.8.3h.1a1.6 1.6 0 001-1.5V3a2 2 0 114 0v.1a1.6 1.6 0 001 1.5 1.6 1.6 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 00-.3 1.8v.1a1.6 1.6 0 001.5 1H21a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z"/>',
    restore: '<path d="M3 12a9 9 0 103-6.7L3 8"/><path d="M3 3v5h5"/>',
    move: '<path d="M12 4v10M8 10l4 4 4-4"/><path d="M5 17v2a1 1 0 001 1h12a1 1 0 001-1v-2"/>',
    pack: '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    sort: '<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>',
    allNotes: '<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8 8.5h8M8 12.5h8M8 16.5h5"/>',
    manage: '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
    download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 19h15"/>',
    upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4.5 19h15"/>',
    refresh: '<path d="M20 12a8 8 0 11-2.3-5.7L20 8.5"/><path d="M20 4v4.5h-4.5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4.5A1.5 1.5 0 013 13.5v-9A1.5 1.5 0 014.5 3h9A1.5 1.5 0 0115 4.5V5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5.5-5.5L6 20"/>',
    fileText: '<path d="M6 3h8l5 5v12a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>',
    folderOpen: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v1"/><path d="M3 18.5L5.2 11a1.5 1.5 0 011.4-1H21l-2.2 8.2a1.5 1.5 0 01-1.5 1.1H4.5A1.5 1.5 0 013 18.5z"/>',
    drag: '<circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none"/>',
    merge: '<rect x="3" y="4" width="7.5" height="10" rx="1.5"/><rect x="13.5" y="4" width="7.5" height="10" rx="1.5"/><path d="M6.8 14v2.5a2 2 0 002 2h6.4a2 2 0 002-2V14M12 18.5V21"/>',
    split: '<rect x="3" y="10" width="7.5" height="10" rx="1.5"/><rect x="13.5" y="10" width="7.5" height="10" rx="1.5"/><path d="M12 3v3M6.8 10V7.5a2 2 0 012-2h6.4a2 2 0 012 2V10"/>',
    eye: '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    history: '<path d="M3 12a9 9 0 109-9 9.7 9.7 0 00-6.7 2.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3.5 2"/>',
    outline: '<path d="M4 6h16M8 12h12M12 18h8"/><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="18" r="1" fill="currentColor" stroke="none"/>',
    arrowUp: '<path d="M18 15l-6-6-6 6"/>',
    arrowDown: '<path d="M6 9l6 6 6-6"/>',
    replace: '<path d="M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3"/>',
    layers: '<path d="M12 3.5L3 8l9 4.5L21 8l-9-4.5z" fill="currentColor" stroke="none"/><path d="M3 12.2l9 4.5 9-4.5" stroke-width="2"/><path d="M3 16.4l9 4.5 9-4.5" stroke-width="2"/>',
    notebookPlus: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M12 9v6M9 12h6"/>',
    listCheck: '<path d="M4 6.5l1.6 1.6 2.8-2.8M11 7h9M4 12l1.6 1.6 2.8-2.8M11 12h9M4 17.5l1.6 1.6 2.8-2.8M11 17.5h9"/>',
    gripLines: '<path d="M4 7h16M4 12h16M4 17h16" stroke-width="1.8"/>',
    graph: '<circle cx="6" cy="6" r="2.6"/><circle cx="18" cy="8" r="2.6"/><circle cx="10" cy="18" r="2.6"/><path d="M8.3 7.2l7.2.5M7.2 8.4l1.7 7M16.4 10.2l-4.4 5.4"/>'
  };

  function getColorHex(colorIdOrHex) {
    if (!colorIdOrHex) return '#F5A623';
    if (colorIdOrHex.startsWith('#')) return colorIdOrHex;
    const hit = FOLDER_COLORS.find(c => c.id === colorIdOrHex);
    return hit ? hit.hex : '#F5A623';
  }

  function renderFolderIcon(iconId, size = 18) {
    const found = FOLDER_ICONS.find(i => i.id === iconId) || FOLDER_ICONS[0];
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${found.svg}</svg>`;
  }

  function renderUiIcon(name, size = 20) {
    const body = UI_ICONS[name] || UI_ICONS.allNotes;
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  function renderGroupBookIcon(iconId, colorHex, size = 22) {
    const bg = colorHex || '#F5A623';
    if (!iconId || iconId === 'notebook') {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" style="display:block;flex-shrink:0">
        <rect x="3.5" y="2.5" width="17" height="19" rx="3.2" fill="${bg}"/>
        <path d="M3.5 17.8h17v1.1a2.6 2.6 0 0 1-2.6 2.6H6.1a2.6 2.6 0 0 1-2.6-2.6v-1.1z" fill="rgba(0,0,0,0.22)"/>
        <rect x="5.6" y="18.2" width="12.8" height="2" rx="1" fill="#F2F2F7" opacity="0.92"/>
      </svg>`;
    }
    return `<span class="group-custom-icon-box" style="width:${size}px;height:${size}px;background:${bg};color:#FFFFFF">${renderFolderIcon(iconId, Math.round(size * 0.64))}</span>`;
  }

  // 生成初始演示数据（仅浏览器预览且 localStorage 为空时注入）
  function createSeedState() {
    const now = Date.now();
    const min = 60 * 1000;
    const hour = 60 * min;
    const day = 24 * hour;

    return {
      folders: [
        { path: '工作', createdAt: now - 12 * day },
        { path: '工作/项目A', createdAt: now - 9 * day },
        { path: '灵感', createdAt: now - 7 * day },
        { path: 'AI档案', createdAt: now - 5 * day }
      ],
      notes: [
        {
          id: 'n_welcome',
          folderPath: '',
          title: '欢迎使用 md笔记',
          filename: '欢迎使用 md笔记.md',
          content: '# 纯文本 Markdown 便签\n\n- 所见即原貌：`#`、`**`、`>`、`-` **全部原样保留**\n- 每写一字自动防抖落盘，无繁琐「保存」按钮\n- 点击顶栏信息中的「默认」即可一键移夹\n\n> 提示：左上角图标打开树形分组，右下方暖黄 `+` 秒建新便签。',
          createdAt: now - 3 * hour,
          updatedAt: now - 12 * min,
          zone: 'normal'
        },
        {
          id: 'n_todo',
          folderPath: '',
          title: '本周购物与杂项',
          filename: '本周购物与杂项.md',
          content: '- [x] 补充咖啡豆（浅烘耶加雪菲）\n- [ ] 买一根 1.5m C-to-C 快充线\n- [ ] 整理手机 `Download/` 里的 `.md` 草稿\n\n顺便测试 **双列卡片** 在 360px 窄屏下的截断预览效果。',
          createdAt: now - 2 * day,
          updatedAt: now - 4 * hour,
          zone: 'normal'
        },
        {
          id: 'n_work_weekly',
          folderPath: '工作',
          title: '周报提纲 12-21',
          filename: '周报提纲 12-21.md',
          content: '## 本周重点\n1. 完成 `MD便签` V1.0 规格评审与交互对齐\n2. 跑通 360px 窄屏纯文本预览\n\n## 下周计划\n- 对接 `LocalMdFilePlugin` 真实读写\n- 补齐 `.mdpack` 微信换机迁移包',
          createdAt: now - 5 * day,
          updatedAt: now - 1 * hour,
          zone: 'normal'
        },
        {
          id: 'n_project_a',
          folderPath: '工作/项目A',
          title: '项目A 需求检查单',
          filename: '项目A 需求检查单.md',
          content: '# 接口防坑清单\n\n1. 文件名非法字符 `/ \\ : * ? " < > |` 静默替换\n2. 同名冲突自动追加 `(1)`，严禁覆盖\n3. 切后台超过 30 秒自动锁定私密区\n\n```json\n{ "root": "Documents/MarkdownNotes/" }\n```',
          createdAt: now - 6 * day,
          updatedAt: now - 26 * hour,
          zone: 'normal'
        },
        {
          id: 'n_idea_1',
          folderPath: '灵感',
          title: '极简写作的三个原则',
          filename: '极简写作的三个原则.md',
          content: '> 工具越安静，想法越清晰。\n\n1. 打开就能写，不被复杂工具栏打断\n2. 文件永远属于自己（明文 `.md`）\n3. 文件夹足够轻，颜色和图标帮大脑秒定位',
          createdAt: now - 4 * day,
          updatedAt: now - 8 * hour,
          zone: 'normal'
        },
        {
          id: 'n_ai_index',
          folderPath: 'AI档案',
          title: '本地知识库目录规范',
          filename: '本地知识库目录规范.md',
          content: '# 目录映射规则\n\n- `00_使用说明与总索引/`：总索引与规则\n- `09_视觉与制作/`：制作APPskill 与规格书\n- `.mdnotes_meta.json`：独立存储置顶/颜色/字号\n\n不污染任何一篇 `.md` 正文。',
          createdAt: now - 5 * day,
          updatedAt: now - 2 * hour,
          zone: 'normal'
        },
        {
          id: 'n_trash_demo',
          folderPath: '',
          title: '旧版会议草稿（可还原）',
          filename: '旧版会议草稿（可还原）.md',
          content: '这是一条示例回收站笔记，保留 **30 天** 后自动清理。\n\n支持一键还原回原文件夹，或彻底删除。',
          createdAt: now - 10 * day,
          updatedAt: now - 2 * day,
          zone: 'trash'
        }
      ],
      meta: {
        pinnedNotes: ['工作/周报提纲 12-21.md', '欢迎使用 md笔记.md'],
        pinnedFolders: ['工作'],
        folderOrder: ['工作', '工作/项目A', '灵感', 'AI档案'],
        folderMeta: {
          '工作': { color: '#3B82F6', icon: 'briefcase' },
          '工作/项目A': { color: '#14B8A6', icon: 'star' },
          '灵感': { color: '#F5A623', icon: 'coffee' },
          'AI档案': { color: '#9C59F5', icon: 'book' }
        },
        trashMeta: {
          'n_trash_demo': { origFolderPath: '工作', deletedAt: now - 2 * day }
        },
        settings: {
          theme: 'dark',
          viewMode: 'grid',
          sortBy: 'updatedAt',
          titleFontSize: 24,
          bodyFontSize: 16,
          capsuleScale: 100,
          folderScale: 100,
          noteScale: 100,
          biometricEnabled: true,
          patternHash: null,
          rootPath: 'Documents/MarkdownNotes/',
          watchFolder: {
            path: '',
            targetFolder: '',
            autoOnLaunch: true,
            lastSyncAt: 0,
            lastImported: 0
          }
        }
      },
      // 模拟外部扫描候选文件（Step 2 会切到 Android 真实目录扫描）
      mockExternalFiles: [
        {
          id: 'ext_1',
          filename: '读书摘录-思考快与慢.md',
          sourceDir: 'Download/',
          sizeBytes: 2480,
          updatedAt: now - 18 * hour,
          content: '# 思考快与慢\n\n> 系统 1 负责直觉，系统 2 负责慢思考与校验。\n\n- 记录灵感时先交给直觉速记\n- 复盘归档时再做结构化整理'
        },
        {
          id: 'ext_2',
          filename: '旅行行李清单.md',
          sourceDir: 'Documents/',
          sizeBytes: 1120,
          updatedAt: now - 3 * day,
          content: '- [ ] 身份证 & 充电器\n- [ ] 降噪耳机\n- [ ] 便携洗漱包\n- [ ] 备用眼镜'
        },
        {
          id: 'ext_3',
          filename: '微信接收_产品复盘.md',
          sourceDir: 'Download/WeiXin/',
          sizeBytes: 3820,
          updatedAt: now - 6 * hour,
          content: '## 关键结论\n\n1. 纯文本编辑零延迟是最强留存点\n2. 换机单文件 `.mdpack` 绕开微信 `.apk` 限制非常稳'
        }
      ],
      // 模拟手机目录树（Step 1 预览版自由点选目录导入；Step 2 切换至 Android SAF / 真实公共存储目录）
      mockPhoneTree: {
        '': {
          folders: ['Download', 'Documents', 'ObsidianVault'],
          files: []
        },
        'Download': {
          folders: ['WeiXin'],
          files: [
            {
              id: 'pt_dl_1',
              filename: '读书摘录-思考快与慢.md',
              sourceDir: 'Download/',
              sizeBytes: 2480,
              updatedAt: now - 18 * hour,
              content: '# 思考快与慢\n\n> 系统 1 负责直觉，系统 2 负责慢思考与校验。\n\n- 记录灵感时先交给直觉速记\n- 复盘归档时再做结构化整理'
            }
          ]
        },
        'Download/WeiXin': {
          folders: [],
          files: [
            {
              id: 'pt_wx_1',
              filename: '微信接收_产品复盘.md',
              sourceDir: 'Download/WeiXin/',
              sizeBytes: 3820,
              updatedAt: now - 6 * hour,
              content: '## 关键结论\n\n1. 纯文本编辑零延迟是最强留存点\n2. 批量转为图片或 `.md` 文件分享给微信更高效'
            },
            {
              id: 'pt_wx_2',
              filename: '会议纪要_20261220.md',
              sourceDir: 'Download/WeiXin/',
              sizeBytes: 1960,
              updatedAt: now - 22 * hour,
              content: '# 会议纪要\n\n- [x] 敲定首页放大胶囊左右滑动\n- [x] 分组管理长按自由拖拽排序与嵌套'
            }
          ]
        },
        'Documents': {
          folders: ['读书笔记'],
          files: [
            {
              id: 'pt_doc_1',
              filename: '旅行行李清单.md',
              sourceDir: 'Documents/',
              sizeBytes: 1120,
              updatedAt: now - 3 * day,
              content: '- [ ] 身份证 & 充电器\n- [ ] 降噪耳机\n- [ ] 便携洗漱包\n- [ ] 备用眼镜'
            }
          ]
        },
        'Documents/读书笔记': {
          folders: [],
          files: [
            {
              id: 'pt_book_1',
              filename: '纳瓦尔宝典摘抄.md',
              sourceDir: 'Documents/读书笔记/',
              sizeBytes: 2140,
              updatedAt: now - 4 * day,
              content: '> 追求财富，而不是金钱或地位。\n\n- 杠杆：劳动力、资本、代码与媒体\n- 保持头脑安静与阅读习惯'
            }
          ]
        },
        'ObsidianVault': {
          folders: ['英语'],
          files: [
            {
              id: 'pt_ob_1',
              filename: '季度复盘模板.md',
              sourceDir: 'ObsidianVault/',
              sizeBytes: 1650,
              updatedAt: now - 5 * day,
              content: '## 1. 做得好的三件事\n- \n\n## 2. 需要调整的习惯\n- \n\n## 3. 下季度聚焦\n- '
            }
          ]
        },
        'ObsidianVault/英语': {
          folders: [],
          files: [
            {
              id: 'pt_ob_en_1',
              filename: '核心词汇.md',
              sourceDir: 'ObsidianVault/英语/',
              sizeBytes: 980,
              updatedAt: now - 2 * day,
              content: '# 英语核心词汇\n\n- **leverage**：杠杆、撬动\n- **iterate**：迭代优化\n- **clarity**：清晰度'
            }
          ]
        }
      }
    };
  }

  global.MdData = {
    FOLDER_COLORS,
    FOLDER_ICONS,
    getColorHex,
    renderFolderIcon,
    renderUiIcon,
    renderGroupBookIcon,
    createSeedState
  };
})(window);
