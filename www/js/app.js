/* MD便签 — 主交互控制器（纯离线原生 JS，覆盖首页、分组树、色标弹窗、纯文本编辑、9点手势锁、扫描导入与设置） */
(function () {
  'use strict';

  const { FOLDER_COLORS, FOLDER_ICONS, getColorHex, renderFolderIcon, renderUiIcon, renderGroupBookIcon } = window.MdData;
  const B = window.MdBridge;

  // 当前界面状态
  const ui = {
    viewScope: { type: 'all' }, // 'folder' | 'all' | 'private' | 'trash'
    batchMode: false,
    batchPurpose: 'edit', // 'edit' | 'share' | 'merge'
    batchKind: 'note', // 'note' | 'folder' 长按进多选的对象类型
    selectedIds: new Set(),
    selectedFolders: new Set(),
    suppressTapUntil: 0,
    blockActionIdx: -1,
    selectedOrder: [],
    managerEditMode: false,
    managerSnapshot: null,
    managerSelectedFolders: new Set(),
    expandedFolders: new Set(),
    lastRootRescanAt: 0,
    privateUnlocked: false,
    privateBgAt: 0,
    activeNote: null, // 正在编辑的笔记对象（引用副本）
    editorDirty: false,
    saveTimer: null,
    undoStack: [],
    redoStack: [],
    undoTimer: null,
    pendingPackImportText: null,
    longPressTimer: null,
    longPressFired: false,
    toastTimer: null,
    handledIncomingIds: new Set(),
    splitNoteId: null,
    splitLines: [],
    splitCuts: new Set(),
    splitStripHr: false,
    editorPreviewMode: false,
    editorMode: (() => { try { return localStorage.getItem('mdnotes_editor_mode') === 'raw' ? 'raw' : 'wysiwyg'; } catch (_) { return 'wysiwyg'; } })(),
    wysEditIdx: -1, // 所见即所得：正在编辑的块序号（-2 = 虚拟新段落）
    wysInsertAfterIdx: -1,
    wysEditOriginal: '',
    wysSelectedIdx: -1,
    wysFocusPending: false,
    wysDraft: null,
    wysCommitting: false,
    editorSessionInitial: null,
    editorSnapshotTaken: false,
    searchMode: 'all',
    findOpen: false,
    findReplaceVisible: true,
    findMatches: [],
    findIndex: -1,
    listMode: null, // null | 'bullet' | 'number'
    chartCollapsed: {}, // 树状图折叠状态（按块起始行+节点路径）
    chartViewer: null, // 图表全屏查看器变换状态
    wysLastChartTap: null, // 图表双击进全屏的点按记录
    noteNavStack: [], // 双链跳转返回栈
    flashSessions: {}, // 闪卡练习会话（仅内存）
    inlineSel: null, // 图上直接编辑选中态 {start, kind, index, deleteArmed}
    inlineFocusField: null, // 重渲染后要聚焦的图内输入框 data-inline-field
    graphShowIsolated: false,
    lastOpenedNoteId: null,
    listEnterLock: false
  };

  const $ = id => document.getElementById(id);

  // 长按选字守卫：只有正在打字的输入框允许选字/系统复制菜单，渲染内容一律拦截。
  // 只 preventDefault 不 stopPropagation，长按拖动排序/卡片长按菜单等手势不受影响。
  function isEditableTarget(target) {
    if (!target || !target.closest) return false;
    if (target.closest('textarea, [contenteditable="true"], [contenteditable=""]')) return true;
    const inp = target.closest('input');
    if (!inp) return false;
    return !['checkbox', 'radio', 'range', 'file', 'button', 'submit', 'reset', 'color'].includes((inp.type || 'text').toLowerCase());
  }
  ['selectstart', 'contextmenu'].forEach(type => {
    document.addEventListener(type, e => {
      if (!isEditableTarget(e.target)) e.preventDefault();
    }, true);
  });

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, duration = 2000) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('has-action');
    el.classList.add('show');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  function showUndoToast(msg, onUndo, duration = 4000) {
    const el = $('toast');
    el.innerHTML = `<span>${escapeHtml(msg)}</span><button type="button" class="toast-undo-btn" id="toastUndoBtn">撤销</button>`;
    el.classList.add('show', 'has-action');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => el.classList.remove('show', 'has-action'), duration);
    const btn = $('toastUndoBtn');
    if (btn) btn.onclick = () => {
      clearTimeout(ui.toastTimer);
      el.classList.remove('show', 'has-action');
      onUndo();
    };
  }

  function formatShortDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const sameYear = d.getFullYear() === now.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    if (d.toDateString() === now.toDateString()) {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    return sameYear ? `${m}月${day}日` : `${d.getFullYear()}/${m}/${day}`;
  }

  function formatEditorTime(ts) {
    const d = new Date(ts || Date.now());
    const h = d.getHours();
    const period = h < 12 ? '上午' : '下午';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${period}${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function formatCardTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const HR_STYLE_MARKERS = {
    solid: '---',
    dashed: '- - -',
    wavy: '~ ~ ~',
    double: '==='
  };

  function detectHrStyle(line) {
    const t = String(line || '').trim();
    if (!t) return null;
    if (/^-{3,}$/.test(t) || /^\*{3,}$/.test(t) || /^_{3,}$/.test(t)) return 'solid';
    if (/^-(?:\s+-)+$/.test(t)) return 'dashed';
    if (/^~(?:\s*~){2,}$/.test(t) || /^~{3,}$/.test(t)) return 'wavy';
    if (/^={3,}$/.test(t)) return 'double';
    return null;
  }

  function isHrLine(line) {
    return !!detectHrStyle(line);
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function countWords(text) {
    return (text || '').replace(/\s+/g, '').length;
  }

  async function copyTextToClipboard(text, successMsg = '已复制') {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        showToast(successMsg);
        return true;
      }
    } catch (_) {}
    showToast('当前环境不支持自动复制');
    return false;
  }

  // ===== 主题与字号 =====
  const mediaDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function applyTheme() {
    const pref = B.getSettings().theme || 'dark';
    const resolved = pref === 'system' ? (mediaDark && !mediaDark.matches ? 'light' : 'dark') : pref;
    document.documentElement.setAttribute('data-theme', resolved);
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#F5F5F7' : '#000000');
  }

  function applyEditorFontSizes() {
    const s = B.getSettings();
    document.documentElement.style.setProperty('--editor-title-size', `${s.titleFontSize}px`);
    document.documentElement.style.setProperty('--editor-body-size', `${s.bodyFontSize}px`);
  }

  function applyHomeScales() {
    const s = B.getSettings();
    const rootEl = document.documentElement;
    rootEl.style.setProperty('--capsule-scale', String((s.capsuleScale || 100) / 100));
    rootEl.style.setProperty('--folder-scale', String((s.folderScale || 100) / 100));
    rootEl.style.setProperty('--note-scale', String((s.noteScale || 100) / 100));
    const pv = $('sizePreview');
    if (pv) {
      pv.style.setProperty('--capsule-scale', String((s.capsuleScale || 100) / 100));
      pv.style.setProperty('--folder-scale', String((s.folderScale || 100) / 100));
      pv.style.setProperty('--note-scale', String((s.noteScale || 100) / 100));
    }
  }

  function refreshViewModeBtn() {
    const btn = $('btnToggleViewMode');
    if (!btn) return;
    const list = B.getSettings().viewMode === 'list';
    btn.innerHTML = renderUiIcon(list ? 'grid' : 'list', 18);
    btn.setAttribute('aria-label', list ? '切换为网格模式' : '切换为列表模式');
  }

  // ===== 使用说明（图文） =====
  function openGuideModal() {
    const rows = [
      ['plus', '新建', '短按右下角大加号新建笔记；长按大加号新建笔记本（文件夹）。'],
      ['folder', '分组与主页', '上方标签切换分组；主页上方是文件夹小卡，下方是未归档笔记，按修改时间排序。搜索右边图标切换列表/网格。'],
      ['edit', '直接编辑', '打开笔记就是可编辑的阅读界面，点哪里就在哪里打字，点别处自动保存，没有单独阅读模式。'],
      ['listCheck', '长按多选', '长按笔记或文件夹进入多选，底部功能排随选中数量变化：分享、移动、置顶、私密、拆分、合并、删除。移动时可新建文件夹直接移入。'],
      ['merge', '合体与拆分', '多选两篇以上点「合并」，悟天与特兰克斯先在两侧待命，确认后融合，闪光后打开合体笔记，点屏幕动画消失。单选点「拆分」可把一篇拆成多篇。原稿默认移入最近删除。'],
      ['graph', '图表与闪卡', '底部工具栏插入柱状/饼/折线/树状等图表和闪卡，图上直接点选修改；双击或点放大图标全屏捏合缩放观看。'],
      ['layers', '双链与图谱', '正文写 [[标题]] 链接到其他笔记，文末显示反向链接；分组页可看知识图谱。'],
      ['lock', '私密与最近删除', '笔记/文件夹设为私密会真移入主页「私密」文件夹，放入和进入都要指纹/手势验证；取消私密移回原位置。删除先进最近删除，保留 30 天可还原。'],
      ['share', '分享', '可转图片、.md 原文件、.docx 或纯文本分享；长按图表/表格/闪卡可单独分享成图片。'],
      ['settings', '大小与更新', '设置里可调字号、分组标签、文件夹和笔记卡片大小（带预览）；检查版本更新可直接覆盖升级，笔记在 Documents/MarkdownNotes/ 真实目录。']
    ];
    showModal(
      `<div class="sheet guide-sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">使用说明</h3>
          <button class="pill-action-btn" id="guideClose">关闭</button>
        </div>
        <div class="guide-list">
          ${rows.map(r => `<div class="guide-row"><span class="guide-icon">${renderUiIcon(r[0], 20)}</span><div class="guide-text"><strong>${r[1]}</strong><span>${r[2]}</span></div></div>`).join('')}
        </div>
      </div>`
    );
    $('guideClose').onclick = closeModal;
  }

  // ===== 初始化静态图标 =====
  function mountStaticIcons() {
    $('btnOpenSearch').innerHTML = renderUiIcon('search', 18);
    $('btnHomeMore').innerHTML = renderUiIcon('more', 18);
    refreshViewModeBtn();
    $('btnOpenManager').innerHTML = renderUiIcon('drawer', 20);
    $('btnNewNote').innerHTML = renderUiIcon('plus', 28);
    $('homeEmptyIcon').innerHTML = renderUiIcon('allNotes', 26);

    $('btnBatchShare').innerHTML = `${renderUiIcon('share', 19)}<span>分享</span>`;
    $('btnBatchMove').innerHTML = `${renderUiIcon('folder', 19)}<span>移动</span>`;
    $('btnBatchPrivate').innerHTML = `${renderUiIcon('lock', 19)}<span>设为私密</span>`;
    $('btnBatchPin').innerHTML = `${renderUiIcon('pin', 19)}<span>置顶</span>`;
    $('btnBatchSplit').innerHTML = `${renderUiIcon('split', 19)}<span>拆分</span>`;
    $('btnBatchMerge').innerHTML = `${renderUiIcon('merge', 19)}<span>合并</span>`;
    $('btnBatchRename').innerHTML = `${renderUiIcon('edit', 19)}<span>重命名</span>`;
    $('btnBatchDelete').innerHTML = `${renderUiIcon('trash', 19)}<span>删除</span>`;
    $('btnBlockShare').innerHTML = `${renderUiIcon('share', 19)}<span>分享</span>`;
    $('btnBlockUp').innerHTML = `${renderUiIcon('arrowUp', 19)}<span>上移</span>`;
    $('btnBlockDown').innerHTML = `${renderUiIcon('arrowDown', 19)}<span>下移</span>`;
    $('btnBlockDelete').innerHTML = `${renderUiIcon('trash', 19)}<span>删除</span>`;
    $('btnBlockCancel').innerHTML = `${renderUiIcon('close', 19)}<span>取消</span>`;
    $('btnDoBatchShare').innerHTML = `${renderUiIcon('share', 18)}<span>分享已选 (0)</span>`;
    $('btnDoBatchMerge').innerHTML = `${renderUiIcon('merge', 18)}<span>合体已选 (0)</span>`;

    $('searchBarIcon').innerHTML = renderUiIcon('search', 18);

    $('btnCloseManager').innerHTML = renderUiIcon('close', 20);
    $('btnManagerAddFolder').innerHTML = renderUiIcon('notebookPlus', 20);
    if ($('btnManagerManage')) $('btnManagerManage').innerHTML = renderUiIcon('listCheck', 20);
    $('iconAllNotes').innerHTML = renderUiIcon('layers', 20);
    $('iconPrivate').innerHTML = renderUiIcon('lock', 19);
    if ($('privLockMini')) $('privLockMini').innerHTML = renderUiIcon('lock', 14);
    $('iconTrash').innerHTML = renderUiIcon('trash', 19);
    $('chevAllNotes').innerHTML = renderUiIcon('chevronRight', 16);
    $('chevPrivate').innerHTML = renderUiIcon('chevronRight', 16);
    $('chevTrash').innerHTML = renderUiIcon('chevronRight', 16);
    if ($('iconGraph')) $('iconGraph').innerHTML = renderUiIcon('graph', 20);
    if ($('chevGraph')) $('chevGraph').innerHTML = renderUiIcon('chevronRight', 16);
    if ($('btnCloseGraph')) $('btnCloseGraph').innerHTML = renderUiIcon('close', 20);
    $('btnManagerScan').innerHTML = `${renderUiIcon('scan', 18)}<span>扫描手机内的 .md</span>`;
    if ($('btnMgrEdit')) $('btnMgrEdit').innerHTML = `${renderUiIcon('edit', 19)}<span>编辑</span>`;
    if ($('btnMgrPin')) $('btnMgrPin').innerHTML = `${renderUiIcon('pin', 19)}<span>置顶</span>`;
    if ($('btnMgrPrivate')) $('btnMgrPrivate').innerHTML = `${renderUiIcon('lock', 19)}<span>设为私密</span>`;
    if ($('btnMgrDelete')) $('btnMgrDelete').innerHTML = `${renderUiIcon('trash', 19)}<span>删除</span>`;

    $('btnEditorBack').innerHTML = renderUiIcon('back', 20);
    $('btnEditorUndo').innerHTML = renderUiIcon('undo', 18);
    $('btnEditorRedo').innerHTML = renderUiIcon('redo', 18);
    $('btnEditorShare').innerHTML = renderUiIcon('share', 18);
    $('btnEditorMore').innerHTML = renderUiIcon('more', 20);
    $('btnFindPrev').innerHTML = renderUiIcon('arrowUp', 16);
    $('btnFindNext').innerHTML = renderUiIcon('arrowDown', 16);
    $('btnFindToggleReplace').innerHTML = renderUiIcon('replace', 15);
    $('btnFindClose').innerHTML = renderUiIcon('close', 16);
    $('btnSplitBack').innerHTML = renderUiIcon('back', 20);

    $('btnCloseSettings').innerHTML = renderUiIcon('back', 20);
    $('chevPattern').innerHTML = renderUiIcon('chevronRight', 16);
    $('chevScan').innerHTML = renderUiIcon('chevronRight', 16);
    if ($('chevWatchFolder')) $('chevWatchFolder').innerHTML = renderUiIcon('chevronRight', 16);
    if ($('chevGuide')) $('chevGuide').innerHTML = renderUiIcon('chevronRight', 16);
    $('chevExport').innerHTML = renderUiIcon('chevronRight', 16);
    $('chevImport').innerHTML = renderUiIcon('chevronRight', 16);
    $('chevUpdate').innerHTML = renderUiIcon('chevronRight', 16);
    $('edgeBackLeft').innerHTML = renderUiIcon('back', 18);
    $('edgeBackRight').innerHTML = renderUiIcon('back', 18);
  }

  // ===== 首页渲染 =====
  function renderCapsules() {
    const scroll = $('capsuleScroll');
    const topFolders = B.getDirectSubfolders('');
    const chips = [];

    chips.push(
      `<button class="capsule ${ui.viewScope.type === 'all' ? 'active' : ''}" data-cap-type="all">
        <span class="capsule-dot" style="background:#F5A623;color:#1A1200">${renderUiIcon('allNotes', 14)}</span>
        <span>全部</span>
        <span class="capsule-count">${B.countAllNormalNotes()}</span>
      </button>`
    );

    topFolders.forEach(f => {
      const meta = B.getFolderMeta(f.path);
      const count = B.countNotesInFolder(f.path, true);
      const active =
        ui.viewScope.type === 'folder' &&
        (ui.viewScope.path === f.path || ui.viewScope.path.startsWith(f.path + '/'));
      chips.push(
        `<button class="capsule ${active ? 'active' : ''}" data-cap-type="folder" data-cap-path="${escapeHtml(f.path)}">
          <span class="capsule-dot" style="background:${escapeHtml(meta.color)}">${renderFolderIcon(meta.icon, 14)}</span>
          <span>${escapeHtml(B.getBaseName(f.path))}</span>
          <span class="capsule-count">${count}</span>
        </button>`
      );
    });

    chips.push(
      `<button class="capsule ${ui.viewScope.type === 'private' ? 'active' : ''}" data-cap-type="private">
        <span class="capsule-dot" style="background:#7C5CFC;color:#fff">${renderUiIcon('lock', 13)}</span>
        <span>私密</span>
        <span class="capsule-count">${B.countPrivateNotes()}</span>
      </button>`
    );
    const trashCount = B.countTrashNotes();
    chips.push(
      `<button class="capsule ${ui.viewScope.type === 'trash' ? 'active' : ''}" data-cap-type="trash">
        <span class="capsule-dot" style="background:#FF4D5E">${renderUiIcon('trash', 13)}</span>
        <span>最近删除</span>
        ${trashCount ? `<span class="capsule-count">${trashCount}</span>` : ''}
      </button>`
    );

    scroll.innerHTML = chips.join('');
    scroll.querySelectorAll('.capsule').forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-cap-type');
        const path = btn.getAttribute('data-cap-path') || '';
        exitBatchMode();
        if (type === 'private') { enterPrivateZone(); return; }
        if ((type === 'folder' && ui.viewScope.type === 'folder' && ui.viewScope.path === path) || (type === 'trash' && ui.viewScope.type === 'trash')) {
          // 再次点击当前高亮文件夹/回收站胶囊回到「全部」底板视图
          ui.viewScope = { type: 'all' };
        } else {
          ui.viewScope = type === 'folder' ? { type: 'folder', path } : { type };
        }
        renderHome();
      });
    });
  }

  function bindLongPress(el, onShortClick, onLongPress) {
    let startX = 0;
    let startY = 0;
    let fired = false;
    let timer = null;

    const clear = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    el.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      fired = false;
      startX = e.clientX;
      startY = e.clientY;
      timer = setTimeout(() => {
        fired = true;
        if (navigator.vibrate) try { navigator.vibrate(18); } catch (_) {}
        onLongPress();
      }, 480);
    });
    el.addEventListener('pointermove', e => {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) clear();
    });
    el.addEventListener('pointerup', () => clear());
    el.addEventListener('pointercancel', () => clear());
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      clear();
      if (fired) return;
      fired = true;
      onLongPress();
    });
    el.addEventListener('click', e => {
      if (fired) {
        e.preventDefault();
        fired = false;
        return;
      }
      onShortClick(e);
    });
  }


  // v2.0.2 长按进多选（仿 OPPO）：长按到时立即进入多选/选中，底部功能排随数量变化。
  // 宽容触发：380ms、计时内微动不取消（>28px 明显滚动才取消）、pointer+touch 双通道、
  // contextmenu 直接触发、触发后锁滚动并抑制随后的 click，避免误开笔记/文件夹。
  function bindLongPressSelect(el, opts) {
    let press = null;
    const cleanup = () => {
      if (!press) return;
      clearTimeout(press.timer);
      document.removeEventListener('pointermove', onMove, { passive: false });
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('touchmove', onTouchMove, { passive: false });
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
      press = null;
    };
    const fire = () => {
      if (!press || press.fired) return;
      press.fired = true;
      ui.suppressTapUntil = Date.now() + 700;
      if (navigator.vibrate) try { navigator.vibrate(18); } catch (_) {}
      opts.onLong();
    };
    const move = (x, y) => {
      if (!press) return;
      if (press.fired) return; // 已进多选，手指后续移动不做事（锁滚动在事件层）
      if (Math.hypot(x - press.startX, y - press.startY) > 28) cleanup();
    };
    const onMove = e => {
      if (!press || (press.pointerId != null && e.pointerId !== press.pointerId)) return;
      if (press.fired) e.preventDefault();
      move(e.clientX, e.clientY);
    };
    const onUp = e => {
      if (!press || (press.pointerId != null && e.pointerId !== press.pointerId)) return;
      cleanup();
    };
    const onCancel = e => {
      if (!press || (press.pointerId != null && e.pointerId !== press.pointerId)) return;
      if (!press.fired) cleanup();
    };
    const onTouchMove = e => {
      if (!press) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      if (press.fired) e.preventDefault(); // 锁滚动
      move(t.clientX, t.clientY);
    };
    const onTouchEnd = e => {
      if (!press) return;
      if (press.fired) e.preventDefault();
      cleanup();
    };
    const start = (x, y, pointerId) => {
      if (press) return;
      if (x < 20 || x > window.innerWidth - 20) return; // 边缘侧滑不冲突
      press = { startX: x, startY: y, pointerId, fired: false, timer: setTimeout(fire, 380) };
      document.addEventListener('pointermove', onMove, { passive: false });
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onCancel);
      document.addEventListener('touchmove', onTouchMove, { passive: false });
      document.addEventListener('touchend', onTouchEnd, { passive: false });
      document.addEventListener('touchcancel', onTouchEnd, { passive: false });
    };
    el.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      start(e.clientX, e.clientY, e.pointerId);
    });
    el.addEventListener('touchstart', e => {
      const t = e.touches && e.touches[0];
      if (t) start(t.clientX, t.clientY, null);
    }, { passive: true });
    el.addEventListener('contextmenu', e => { e.preventDefault(); fire(); });
    el.addEventListener('click', e => {
      if (Date.now() < ui.suppressTapUntil) { e.preventDefault(); return; }
      opts.onTap(e);
    });
  }

  function bindNoteCardPress(card, noteId, scope) {
    bindLongPressSelect(card, {
      onTap: () => {
        if (ui.batchMode && ui.batchKind === 'note') {
          if (ui.selectedIds.has(noteId)) {
            ui.selectedIds.delete(noteId);
            ui.selectedOrder = ui.selectedOrder.filter(id => id !== noteId);
          } else {
            ui.selectedIds.add(noteId);
            ui.selectedOrder.push(noteId);
          }
          updateBatchUi();
          renderHome();
          return;
        }
        if (ui.batchMode) return;
        if (scope.type === 'trash') openTrashNoteSheet(noteId);
        else openEditor(noteId);
      },
      onLong: () => {
        if (ui.batchMode) return;
        if (scope.type === 'trash') { openTrashNoteSheet(noteId); return; }
        enterBatchMode('edit', [noteId], 'note');
      }
    });
  }

  function bindFolderCardPress(el, path) {
    bindLongPressSelect(el, {
      onTap: () => {
        if (ui.batchMode && ui.batchKind === 'folder') {
          if (ui.selectedFolders.has(path)) ui.selectedFolders.delete(path);
          else ui.selectedFolders.add(path);
          updateBatchUi();
          renderHome();
          return;
        }
        if (ui.batchMode) return;
        ui.viewScope = { type: 'folder', path };
        renderHome();
      },
      onLong: () => {
        if (ui.batchMode) return;
        enterBatchMode('edit', [path], 'folder');
      }
    });
  }

  // 笔记内块分享/移动/删除（长按选中该块，底部功能排）
  const BLOCK_LABELS = { chart: '图表', table: '表格', flashcard: '闪卡', divider: '分割线', code: '代码块' };
  function shareBlockBySegIdx(segIdx) {
    const segs = segmentNoteBlocks($('editorBody').value);
    const seg = segs[segIdx];
    if (!seg) return;
    const label = BLOCK_LABELS[seg.type] || '内容';
    const noteTitle = ($('editorTitle').value || '').trim();
    openImageSharePreview([{
      title: noteTitle ? `${noteTitle} · ${label}` : label,
      filename: `${label}.md`,
      content: seg.raw
    }]);
  }
  function deleteBlockBySegIdx(segIdx) {
    const before = $('editorBody').value;
    const segs = segmentNoteBlocks(before);
    const seg = segs[segIdx];
    if (!seg) return;
    const label = BLOCK_LABELS[seg.type] || '内容';
    const units = noteBlockUnits(segs);
    const unit = units.find(u => u.segIdx === segIdx);
    const removeSet = new Set(unit ? unit.segs : [seg]);
    let nextSegs = segs.filter(sg => !removeSet.has(sg));
    // 删掉后清理首尾多余空行块，避免顶部/底部留大空白
    while (nextSegs.length && nextSegs[0].type === 'blank') nextSegs.shift();
    while (nextSegs.length && nextSegs[nextSegs.length - 1].type === 'blank') nextSegs.pop();
    clearInlineSel();
    ui.wysSelectedIdx = -1;
    hideBlockActionBar();
    applyEditorBodyEdit(joinNoteBlocks(nextSegs), 0);
    renderWysiwygEditor(true);
    showUndoToast(`已删除${label}`, () => {
      applyEditorBodyEdit(before, 0);
      renderWysiwygEditor(true);
      showToast('已恢复');
    });
  }


  function moveBlockBySegIdx(segIdx, dir) {
    const segs = segmentNoteBlocks($('editorBody').value);
    const units = noteBlockUnits(segs);
    const uiIdx = units.findIndex(u => u.segIdx === segIdx);
    if (uiIdx < 0) return;
    const target = uiIdx + dir;
    if (target < 0 || target >= units.length) { showToast(dir < 0 ? '已经在最上面了' : '已经在最下面了'); return; }
    const insertBefore = dir < 0 ? units[target].segIdx : (units[target + 1] ? units[target + 1].segIdx : segs.length);
    const nextSegs = moveNoteBlock(segs, segIdx, insertBefore);
    if (joinNoteBlocks(nextSegs) === joinNoteBlocks(segs)) return;
    const raw = segs[segIdx] && segs[segIdx].raw;
    clearInlineSel();
    applyEditorBodyEdit(joinNoteBlocks(nextSegs), 0);
    const found = noteBlockUnits(nextSegs).find(u => u.segs.some(sg => sg.raw === raw && sg.type !== 'blank'));
    if (found) { ui.wysSelectedIdx = found.segIdx; ui.blockActionIdx = found.segIdx; }
    renderWysiwygEditor(true);
    updateBlockActionBar();
    if (navigator.vibrate) try { navigator.vibrate(12); } catch (_) {}
  }
  function showBlockActionBar(segIdx) {
    ui.blockActionIdx = segIdx;
    ui.wysSelectedIdx = segIdx;
    clearInlineSel();
    renderWysiwygEditor(true);
    updateBlockActionBar();
  }
  function hideBlockActionBar() {
    ui.blockActionIdx = -1;
    const bar = $('blockActionBar');
    if (bar) bar.classList.add('hidden');
    const tb = $('editorToolBar');
    if (tb) tb.classList.remove('hidden');
  }
  function updateBlockActionBar() {
    const bar = $('blockActionBar');
    if (!bar) return;
    const active = ui.blockActionIdx >= 0;
    bar.classList.toggle('hidden', !active);
    const tb = $('editorToolBar');
    if (tb) tb.classList.toggle('hidden', active);
    if (!active) return;
    const segs = segmentNoteBlocks($('editorBody').value);
    const units = noteBlockUnits(segs);
    const i = units.findIndex(u => u.segIdx === ui.blockActionIdx);
    $('btnBlockUp').disabled = i <= 0;
    $('btnBlockDown').disabled = i < 0 || i >= units.length - 1;
    layoutActionBar(bar);
  }

  function buildSearchSnippet(content, query) {
    const raw = String(content || '');
    const q = String(query || '').trim();
    if (!q || !raw.trim()) return raw.trim() || '（空正文）';
    const qLower = q.toLowerCase();
    const lines = raw.split(/\r?\n/);
    let hitIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(qLower)) {
        hitIdx = i;
        break;
      }
    }
    if (hitIdx === -1) {
      return raw.trim() || '（空正文）';
    }
    const formatLine = line => {
      const idx = line.toLowerCase().indexOf(qLower);
      if (idx === -1 || idx <= 18) return line;
      const start = Math.max(0, idx - 14);
      return '…' + line.slice(start);
    };
    const hitLine = formatLine(lines[hitIdx].trim());
    let nextLine = '';
    for (let j = hitIdx + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t) {
        nextLine = formatLine(t);
        break;
      }
    }
    if (nextLine) return `${hitLine}\n${nextLine}`;
    return hitLine;
  }

  function renderNoteCardHtml(note, opts = {}) {
    const isPinned = B.isNotePinned(note);
    const selected = ui.selectedIds.has(note.id);
    const orderIdx = ui.batchMode && ui.batchPurpose === 'merge' ? ui.selectedOrder.indexOf(note.id) : -1;
    const titleRaw = note.title || (note.filename || '').replace(/\.md$/i, '') || '无标题';
    const previewRaw = opts.highlightQuery
      ? buildSearchSnippet(note.content, opts.highlightQuery)
      : ((note.content || '').trim() || '（空正文）');

    let titleHtml = escapeHtml(titleRaw);
    let previewHtml = escapeHtml(previewRaw);

    if (opts.highlightQuery) {
      const q = opts.highlightQuery.trim();
      if (q) {
        const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        titleHtml = titleHtml.replace(re, '<mark class="hl">$1</mark>');
        previewHtml = previewHtml.replace(re, '<mark class="hl">$1</mark>');
      }
    }

    const timeVal = B.getSettings().sortBy === 'createdAt' ? note.createdAt : note.updatedAt;
    const showFolder = opts.showFolder && note.zone === 'normal';
    const folderLabel = note.folderPath ? B.getBaseName(note.folderPath) : '默认';

    return `
      <article class="note-card ${selected ? 'selected' : ''}" data-note-id="${escapeHtml(note.id)}" role="button" tabindex="0">
        ${isPinned && !ui.batchMode ? `<span class="pin-badge" title="已置顶">${renderUiIcon('pinFill', 12)}</span>` : ''}
        <div class="note-card-head">
          <h3 class="note-card-title">${titleHtml}</h3>
          ${ui.batchMode ? `<span class="note-select-circle ${orderIdx !== -1 ? 'order-badge' : ''}">${orderIdx !== -1 ? (orderIdx + 1) : (selected ? renderUiIcon('check', 13) : '')}</span>` : ''}
        </div>
        <p class="note-card-preview">${previewHtml}</p>
        <div class="note-card-meta">
          <span class="note-meta-left">
            <span>${formatCardTime(timeVal)}</span>
            ${showFolder ? `<span class="folder-chip">${escapeHtml(folderLabel)}</span>` : ''}
          </span>
          ${note.zone === 'private' ? `<span style="color:var(--accent)">${renderUiIcon('lock', 12)}</span>` : ''}
        </div>
      </article>
    `;
  }

  // v2.0.1 主页口径：「全部」只显示未归档（根目录）笔记，文件夹内笔记只在文件夹内看；
  // 文件夹内与主页均按最后修改时间新→旧（置顶优先保留）。
  function sortByModified(list) {
    return [...list].sort((a, b) => {
      const pa = B.isNotePinned(a) ? 1 : 0;
      const pb = B.isNotePinned(b) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }
  function visibleNotesForScope(scope) {
    if (scope.type === 'all') {
      return sortByModified(B.getNotesForView(scope).filter(n => !n.folderPath));
    }
    if (scope.type === 'folder') return sortByModified(B.getNotesForView(scope));
    return B.getNotesForView(scope);
  }

  function renderHome() {
    const scope = ui.viewScope;
    const settings = B.getSettings();

    // 标题与面包屑（「全部」为唯一底板视图，始终保留大标题）
    const header = $('homeHeader');
    const breadcrumb = $('homeBreadcrumb');
    header.classList.remove('hidden');
    if (scope.type === 'folder' && scope.path) {
      const parts = scope.path.split('/');
      let acc = '';
      const items = [`<button class="breadcrumb-item" data-bc="__all__">全部</button>`];
      parts.forEach((p, i) => {
        acc = acc ? `${acc}/${p}` : p;
        const isLast = i === parts.length - 1;
        items.push('<span>›</span>');
        items.push(`<button class="breadcrumb-item ${isLast ? 'current' : ''}" data-bc="${escapeHtml(acc)}">${escapeHtml(p)}</button>`);
      });
      breadcrumb.innerHTML = items.join('');
      breadcrumb.classList.remove('hidden');
      breadcrumb.querySelectorAll('[data-bc]').forEach(btn => {
        btn.addEventListener('click', () => {
          const dest = btn.getAttribute('data-bc') || '';
          ui.viewScope = dest === '__all__' ? { type: 'all' } : { type: 'folder', path: dest };
          renderHome();
        });
      });
      $('homeTitle').textContent = parts[parts.length - 1];
    } else {
      breadcrumb.classList.add('hidden');
      if (scope.type === 'all') $('homeTitle').textContent = '全部';
      else if (scope.type === 'folder') $('homeTitle').textContent = '默认';
      else if (scope.type === 'private') $('homeTitle').textContent = '私密便签';
      else if (scope.type === 'trash') $('homeTitle').textContent = '最近删除';
    }

    // 区域提示条（回收站 / 私密区）
    const banner = $('zoneBanner');
    if (scope.type === 'trash') {
      banner.classList.remove('hidden');
      $('zoneBannerText').textContent = '删除内容保留 30 天，点击卡片可还原';
      $('btnEmptyTrash').classList.remove('hidden');
      $('btnLockPrivateNow').classList.add('hidden');
    } else if (scope.type === 'private') {
      banner.classList.remove('hidden');
      $('zoneBannerText').textContent = '已解锁 · 切后台超过 30 秒自动锁定';
      $('btnEmptyTrash').classList.add('hidden');
      $('btnLockPrivateNow').classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    renderCapsules();

    // 文件夹小卡区：主页「全部」显示一级文件夹，进入文件夹后显示下一级；
    // 两个文件夹并排宽度合起来等于一张笔记卡（一排 4 个小卡）。
    const subfolders = scope.type === 'all'
      ? B.getDirectSubfolders('')
      : scope.type === 'private'
        ? B.getPrivateFolders()
        : (scope.type === 'folder' && scope.path ? B.getDirectSubfolders(scope.path) : []);
    const showPrivateEntry = scope.type === 'all' && !ui.batchMode;
    const subLabel = $('subfoldersLabel');
    const subGrid = $('subfoldersGrid');
    if ((subfolders.length || showPrivateEntry) && (!ui.batchMode || ui.batchKind === 'folder')) {
      subLabel.querySelector('span').textContent = scope.type === 'private' ? '私密文件夹' : scope.type === 'all' ? '文件夹' : '子文件夹';
      subLabel.classList.remove('hidden');
      subGrid.classList.remove('hidden');
      subGrid.classList.toggle('list-mode', settings.viewMode === 'list');
      subGrid.innerHTML = (showPrivateEntry ? `
            <button class="folder-card private-entry-card" data-private-entry="1">
              <span class="folder-icon-badge" style="background:#7C5CFC">${renderUiIcon('lock', 16)}</span>
              <span class="folder-card-name"><span>私密</span></span>
              <span class="folder-card-count">${B.countPrivateNotes()}篇</span>
            </button>` : '') + subfolders
        .map(f => {
          const meta = B.getFolderMeta(f.path);
          const count = B.countNotesInFolder(f.path, true);
          const pinned = B.isFolderPinned(f.path);
          const fsel = ui.batchMode && ui.batchKind === 'folder' && ui.selectedFolders.has(f.path);
          return `
            <button class="folder-card ${fsel ? 'selected' : ''}" data-folder-path="${escapeHtml(f.path)}">
              ${ui.batchMode && ui.batchKind === 'folder' ? `<span class="folder-select-circle">${fsel ? renderUiIcon('check', 11) : ''}</span>` : ''}
              <span class="folder-icon-badge" style="background:${escapeHtml(meta.color)}">${renderFolderIcon(meta.icon, 16)}</span>
              ${pinned && !ui.batchMode ? `<span class="pin-badge" title="已置顶">${renderUiIcon('pinFill', 11)}</span>` : ''}
              <span class="folder-card-name"><span>${escapeHtml(B.getBaseName(f.path))}</span></span>
              <span class="folder-card-count">${count}篇</span>
            </button>
          `;
        })
        .join('');
      subGrid.querySelectorAll('.folder-card[data-folder-path]').forEach(el => {
        bindFolderCardPress(el, el.getAttribute('data-folder-path'));
      });
      const privEntry = subGrid.querySelector('[data-private-entry]');
      if (privEntry) privEntry.addEventListener('click', enterPrivateZone);
    } else {
      subLabel.classList.add('hidden');
      subGrid.classList.add('hidden');
    }

    // 笔记列表（主页只列未归档笔记；文件夹内列该夹直属笔记，均按修改时间新→旧）
    const notes = visibleNotesForScope(scope);
    let subText;
    if (scope.type === 'all') {
      subText = `${subfolders.length}个文件夹 · ${notes.length}篇未归档 · 共${B.countAllNormalNotes()}篇`;
    } else if (scope.type === 'folder' && subfolders.length) {
      subText = `${subfolders.length}个子文件夹 · ${notes.length}篇便签`;
    } else {
      subText = `${notes.length}篇便签`;
    }
    $('homeSubtitle').textContent = subText;

    const container = $('notesContainer');
    container.classList.toggle('list-mode', settings.viewMode === 'list');
    container.classList.toggle('hidden', ui.batchMode && ui.batchKind === 'folder');

    if (notes.length) {
      $('homeEmpty').classList.add('hidden');
      container.innerHTML = notes
        .map(n => renderNoteCardHtml(n, { showFolder: false }))
        .join('');
      container.querySelectorAll('.note-card').forEach(card => {
        bindNoteCardPress(card, card.getAttribute('data-note-id'), scope);
      });
    } else {
      container.innerHTML = '';
      if ((!subfolders.length || ui.batchMode) && !(ui.batchMode && ui.batchKind === 'folder')) {
        $('homeEmpty').classList.remove('hidden');
        $('homeEmptyText').textContent =
          scope.type === 'trash'
            ? '回收站是空的'
            : scope.type === 'private'
              ? '暂无私密便签，点右下角 + 新建私密笔记'
              : scope.type === 'all'
                ? '暂无未归档便签，点击右下角 + 开始记录'
                : '暂无便签，点击右下角 + 开始记录';
      } else {
        $('homeEmpty').classList.add('hidden');
      }
    }

    // 回收站或批量模式下隐藏新建 FAB
    $('btnNewNote').classList.toggle('hidden', scope.type === 'trash' || ui.batchMode);
    refreshViewModeBtn();
    applyHomeScales();
    decorateDragonBalls();
  }

  // 卡片间隙随机龙珠装饰（1~7星，纯装饰不挡操作；设置可关）
  function dragonBallSvg(stars) {
    // 立体半透明橙球：红星骰子式排布（六星两列各三），玻璃高光+球面光影+底部反光
    const pos = {1:[[50,54]],2:[[36,38],[64,66]],3:[[34,36],[52,52],[68,68]],4:[[36,38],[64,38],[36,66],[64,66]],5:[[36,36],[64,36],[50,52],[36,68],[64,68]],6:[[37,32],[63,32],[37,52],[63,52],[37,72],[63,72]],7:[[32,36],[50,34],[68,36],[50,54],[32,70],[50,72],[68,70]]}[stars] || [[50,54]];
    const star = (x,y) => `<path transform="translate(${x} ${y})" d="M0,-8 L2.3,-2.6 L8,-2.5 L3.4,1.2 L5,7 L0,3.6 L-5,7 L-3.4,1.2 L-8,-2.5 L-2.3,-2.6 Z" fill="#C8102E" opacity="0.92"/>`;
    const uid = 'db' + stars + Math.floor(Math.random()*1e6);
    return `<svg viewBox="0 0 100 100" aria-hidden="true"><defs>
      <radialGradient id="${uid}g" cx="34%" cy="28%" r="85%">
        <stop offset="0%" stop-color="#FFE9B8" stop-opacity="0.95"/>
        <stop offset="28%" stop-color="#FFB84D" stop-opacity="0.92"/>
        <stop offset="62%" stop-color="#F68B1F" stop-opacity="0.94"/>
        <stop offset="88%" stop-color="#D96A06" stop-opacity="0.97"/>
        <stop offset="100%" stop-color="#B84E00"/>
      </radialGradient>
      <radialGradient id="${uid}s" cx="50%" cy="50%" r="50%">
        <stop offset="78%" stop-color="rgba(120,45,0,0)"/>
        <stop offset="94%" stop-color="rgba(120,45,0,0.28)"/>
        <stop offset="100%" stop-color="rgba(90,30,0,0.45)"/>
      </radialGradient>
      <clipPath id="${uid}c"><circle cx="50" cy="50" r="47"/></clipPath>
    </defs>
    <ellipse cx="50" cy="94" rx="34" ry="5" fill="rgba(0,0,0,0.35)"/>
    <circle cx="50" cy="50" r="47" fill="url(#${uid}g)"/>
    <g clip-path="url(#${uid}c)">${pos.map(p=>star(p[0],p[1])).join('')}
      <circle cx="50" cy="50" r="47" fill="url(#${uid}s)"/>
      <ellipse cx="50" cy="96" rx="38" ry="14" fill="rgba(255,190,90,0.35)"/>
    </g>
    <circle cx="33" cy="27" r="13" fill="rgba(255,244,214,0.55)"/>
    <circle cx="31" cy="25" r="6.5" fill="rgba(255,255,255,0.95)"/>
    <path d="M14 74 A44 44 0 0 0 86 74" fill="none" stroke="rgba(255,205,120,0.75)" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="50" cy="50" r="47" fill="none" stroke="rgba(146,64,0,0.35)" stroke-width="1"/>
    </svg>`;
  }
  function decorateDragonBalls() {
    document.querySelectorAll('.dragon-ball').forEach(el => el.remove());
    if (B.getSettings().dragonBalls === false) return;
    if (ui.batchMode) return;
    [$('subfoldersGrid'), $('notesContainer')].forEach(grid => {
      if (!grid || grid.classList.contains('hidden')) return;
      const cards = [...grid.children].filter(el => el.classList && (el.classList.contains('folder-card') || el.classList.contains('note-card')));
      if (cards.length < 2) return;
      const max = Math.min(7, Math.ceil(cards.length / 3));
      const used = new Set();
      for (let i = 0; i < max; i++) {
        if (Math.random() < 0.35) continue;
        const idx = Math.floor(Math.random() * (cards.length - 1));
        if (used.has(idx)) continue;
        used.add(idx);
        const c = cards[idx];
        const ball = document.createElement('span');
        ball.className = 'dragon-ball';
        const size = 16 + Math.floor(Math.random() * 10);
        ball.style.width = ball.style.height = size + 'px';
        ball.style.left = (c.offsetLeft + c.offsetWidth - size / 2 + (Math.random() * 6 - 3)) + 'px';
        ball.style.top = (c.offsetTop + c.offsetHeight - size / 2 + (Math.random() * 6 - 3)) + 'px';
        ball.innerHTML = dragonBallSvg(1 + Math.floor(Math.random() * 7));
        grid.appendChild(ball);
      }
    });
  }

  // ===== 批量编辑 / 批量分享 / 笔记合体模式 =====
  function enterBatchMode(purpose = 'edit', preselect = [], kind = 'note') {
    if (ui.viewScope.type === 'trash') {
      showToast('回收站内请直接点击单条还原或清空');
      return;
    }
    ui.batchMode = true;
    ui.batchPurpose = purpose;
    ui.batchKind = kind;
    if (kind === 'folder') {
      ui.selectedFolders = new Set(preselect);
      ui.selectedIds.clear(); ui.selectedOrder = [];
    } else {
      ui.selectedIds = new Set(preselect);
      ui.selectedOrder = [...preselect];
      ui.selectedFolders.clear();
    }
    $('homeTopbarNormal').classList.add('hidden');
    $('homeTopbarBatch').classList.remove('hidden');
    $('batchBar').classList.toggle('hidden', purpose !== 'edit');
    $('batchShareBar').classList.toggle('hidden', purpose !== 'share');
    $('batchMergeBar').classList.toggle('hidden', purpose !== 'merge');
    updateBatchUi();
    renderHome();
  }

  function exitBatchMode() {
    ui.batchMode = false;
    ui.batchPurpose = 'edit';
    ui.batchKind = 'note';
    ui.selectedIds.clear();
    ui.selectedFolders.clear();
    ui.selectedOrder = [];
    $('homeTopbarNormal').classList.remove('hidden');
    $('homeTopbarBatch').classList.add('hidden');
    $('batchBar').classList.add('hidden');
    $('batchShareBar').classList.add('hidden');
    $('batchMergeBar').classList.add('hidden');
  }

  function currentSubfolders() {
    const scope = ui.viewScope;
    return scope.type === 'all' ? B.getDirectSubfolders('')
      : scope.type === 'private' ? B.getPrivateFolders()
      : (scope.type === 'folder' && scope.path ? B.getDirectSubfolders(scope.path) : []);
  }


  // 底部功能排自适应分行：单行最多4个；5个2+3、6个3+3、7个3+4、8个4+4，不横滑
  function layoutActionBar(bar) {
    if (!bar) return;
    const btns = [...bar.querySelectorAll('.batch-btn')].filter(b => !b.classList.contains('hidden'));
    const n = btns.length;
    const rows = n <= 4 ? [n] : n === 5 ? [2, 3] : n === 6 ? [3, 3] : n === 7 ? [3, 4] : [4, n - 4];
    let i = 0;
    rows.forEach(count => {
      for (let k = 0; k < count && i < n; k++, i++) {
        btns[i].style.flex = `0 0 calc(${100 / count}% - 6px)`;
      }
    });
  }

  function updateBatchUi() {
    const isFolder = ui.batchKind === 'folder';
    const n = isFolder ? ui.selectedFolders.size : ui.selectedIds.size;
    $('batchCountText').textContent = `已选择 ${n} 项`;
    const shareBtn = $('btnDoBatchShare');
    if (shareBtn) {
      shareBtn.disabled = n === 0;
      shareBtn.innerHTML = `${renderUiIcon('share', 18)}<span>分享已选 (${n})</span>`;
    }
    const mergeBtn = $('btnDoBatchMerge');
    if (mergeBtn) {
      mergeBtn.disabled = n < 2;
      mergeBtn.innerHTML = `${renderUiIcon('merge', 18)}<span>${n < 2 ? `合体（至少选 2 篇，已选 ${n}）` : `合体已选 (${n})`}</span>`;
    }
    // 底部功能排随数量变化：笔记 1 篇=分享/移动/设为私密/置顶/删除，多篇=分享/移动/合并/删除；
    // 文件夹 1 个=分享/移动/重命名/删除，多个=分享/移动/删除。选 0 项时只留分享/移动/删除且禁用。
    const show = (id, on) => { const el = $(id); if (el) { el.classList.toggle('hidden', !on); el.disabled = n === 0; } };
    show('btnBatchShare', true);
    show('btnBatchMove', true);
    show('btnBatchPrivate', n >= 1);
    show('btnBatchPin', n >= 1);
    show('btnBatchSplit', !isFolder && n === 1);
    show('btnBatchMerge', n >= 2);
    show('btnBatchRename', isFolder && n === 1);
    show('btnBatchDelete', true);
    if (!isFolder && n === 1) {
      const note = B.getNoteById([...ui.selectedIds][0]);
      if (note) {
        $('btnBatchPrivate').innerHTML = `${renderUiIcon(B.isNotePrivate(note) ? 'unlock' : 'lock', 19)}<span>${B.isNotePrivate(note) ? '移出私密' : '设为私密'}</span>`;
        $('btnBatchPin').innerHTML = `${renderUiIcon('pin', 19)}<span>${B.isNotePinned(note) ? '取消置顶' : '置顶'}</span>`;
      }
    }
    if (isFolder && n >= 1) {
      const allPinned = [...ui.selectedFolders].every(fp => B.isFolderPinned(fp));
      $('btnBatchPin').innerHTML = `${renderUiIcon('pin', 19)}<span>${allPinned ? '取消置顶' : '置顶'}</span>`;
      const allPriv = [...ui.selectedFolders].every(fp => B.isFolderPrivate(fp));
      $('btnBatchPrivate').innerHTML = `${renderUiIcon(allPriv ? 'unlock' : 'lock', 19)}<span>${allPriv ? '取消私密' : '设为私密'}</span>`;
    } else if (!isFolder && n > 1) {
      $('btnBatchPin').innerHTML = `${renderUiIcon('pin', 19)}<span>置顶</span>`;
      $('btnBatchPrivate').innerHTML = `${renderUiIcon('lock', 19)}<span>设为私密</span>`;
    }
    $('btnBatchDone').classList.toggle('hidden', ui.batchPurpose === 'edit');
    const total = isFolder ? currentSubfolders().length : visibleNotesForScope(ui.viewScope).length;
    $('btnBatchSelectAll').textContent = total && n === total ? '全不选' : '全选';
    layoutActionBar($('batchBar'));
  }

  // ===== 顶部 ⋮ 弹出菜单 =====
  function openPopover(items, anchorRight = 16) {
    const backdrop = $('popoverBackdrop');
    const menu = $('popoverMenu');
    menu.style.right = `${anchorRight}px`;
    menu.innerHTML = items
      .map(item => {
        if (item.sep) return '<div class="popover-sep"></div>';
        return `<button class="popover-item ${item.active ? 'active' : ''} ${item.danger ? 'danger' : ''}" data-pop-id="${item.id}">
          ${item.icon ? renderUiIcon(item.icon, 17) : ''}
          <span>${escapeHtml(item.label)}</span>
        </button>`;
      })
      .join('');
    backdrop.classList.remove('hidden');
    menu.querySelectorAll('[data-pop-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-pop-id');
        closePopover();
        const found = items.find(i => i.id === id);
        if (found && found.onClick) found.onClick();
      });
    });
  }

  function closePopover() {
    $('popoverBackdrop').classList.add('hidden');
  }

  function openHomeMoreMenu() {
    const s = B.getSettings();
    openPopover([
      { id: 'scan', icon: 'scan', label: '扫描外部 .md 导入', onClick: openScannerModal },
      { sep: true },
      {
        id: 'sortCreated',
        icon: 'sort',
        label: '按创建时间排序',
        active: s.sortBy === 'createdAt',
        onClick: () => {
          B.updateSettings({ sortBy: 'createdAt' });
          renderHome();
          showToast('已按创建时间排序');
        }
      },
      {
        id: 'sortUpdated',
        icon: 'sort',
        label: '按修改时间排序',
        active: s.sortBy !== 'createdAt',
        onClick: () => {
          B.updateSettings({ sortBy: 'updatedAt' });
          renderHome();
          showToast('已按修改时间排序');
        }
      },
      { sep: true },
      { id: 'settings', icon: 'settings', label: '设置', onClick: openSettings },
      { id: 'guide', icon: 'info', label: '使用说明', onClick: openGuideModal }
    ]);
  }

  // ===== 通用 Modal 控制 =====
  function showModal(html, { center = false, onClose } = {}) {
    const backdrop = $('modalBackdrop');
    backdrop.classList.toggle('center', !!center);
    backdrop.innerHTML = html;
    backdrop.classList.remove('hidden');
    backdrop.onclick = e => {
      if (e.target === backdrop) {
        closeModal();
        if (onClose) onClose();
      }
    };
  }

  function closeModal() {
    hideFusionStandby();
    const backdrop = $('modalBackdrop');
    backdrop.classList.add('hidden');
    backdrop.innerHTML = '';
    backdrop.onclick = null;
  }

  function openConfirmDialog({ title, message, confirmText = '确认', danger = false, onConfirm }) {
    showModal(
      `<div class="dialog-card">
        <h3 class="sheet-title">${escapeHtml(title)}</h3>
        <p class="dialog-msg">${escapeHtml(message)}</p>
        <div class="dialog-actions">
          <button class="pill-action-btn" id="dlgCancel">取消</button>
          <button class="pill-action-btn ${danger ? 'danger' : 'primary'}" id="dlgOk">${escapeHtml(confirmText)}</button>
        </div>
      </div>`,
      { center: true }
    );
    $('dlgCancel').onclick = closeModal;
    $('dlgOk').onclick = () => {
      closeModal();
      if (onConfirm) onConfirm();
    };
  }

  // ===== 快捷操作菜单（笔记 / 回收站 / 文件夹） =====
  // 笔记单篇操作（长按菜单与长按拖到底部共用同一套逻辑）
  function shareNoteById(noteId) {
    const note = B.getNoteById(noteId);
    if (note) openShareModal([note]);
  }
  function moveNoteById(noteId) {
    const note = B.getNoteById(noteId);
    if (!note) return;
    openFolderPicker({
      title: '移动便签到…',
      selectedPath: note.zone === 'normal' ? note.folderPath : '',
      onPick: targetPath => {
        B.moveNoteToFolder(noteId, targetPath);
        renderHome();
        showToast(`已移动到「${B.getBaseName(targetPath)}」`);
      }
    });
  }
  function deleteNoteById(noteId) {
    B.moveNoteToTrash(noteId);
    renderHome();
    showUndoToast('已移入最近删除', () => {
      B.restoreNoteFromTrash(noteId);
      renderHome();
      showToast('已恢复');
    });
  }

  function openNoteActionSheet(noteId) {
    const note = B.getNoteById(noteId);
    if (!note) return;
    const pinned = B.isNotePinned(note);
    const title = note.title || note.filename;

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(title)}</h3>
          <button class="pill-action-btn" id="actClose">取消</button>
        </div>
        <div class="action-list">
          ${note.zone === 'normal' ? `
            <button class="action-item" id="actPin">
              <span class="action-item-left">${renderUiIcon('pin', 18)}<span>${pinned ? '取消置顶' : '置顶便签'}</span></span>
            </button>
          ` : ''}
          <button class="action-item" id="actShare">
            <span class="action-item-left">${renderUiIcon('share', 18)}<span>分享便签</span></span>
          </button>
          <button class="action-item" id="actMerge">
            <span class="action-item-left">${renderUiIcon('merge', 18)}<span>合体（合并多篇笔记）</span></span>
          </button>
          <button class="action-item" id="actSplit">
            <span class="action-item-left">${renderUiIcon('split', 18)}<span>拆分（分成多篇笔记）</span></span>
          </button>
          <button class="action-item" id="actMove">
            <span class="action-item-left">${renderUiIcon('folder', 18)}<span>移动到文件夹</span></span>
          </button>
          <button class="action-item" id="actPrivate">
            <span class="action-item-left">${renderUiIcon(B.isNotePrivate(note) ? 'unlock' : 'lock', 18)}<span>${B.isNotePrivate(note) ? '移出私密（回原位置）' : '设为私密（移入私密文件夹）'}</span></span>
          </button>
          <button class="action-item danger" id="actDelete">
            <span class="action-item-left">${renderUiIcon('trash', 18)}<span>删除（移入最近删除）</span></span>
          </button>
        </div>
      </div>`
    );

    $('actClose').onclick = closeModal;
    if ($('actPin')) {
      $('actPin').onclick = () => {
        B.setNotePinned(noteId, !pinned);
        closeModal();
        renderHome();
        showToast(pinned ? '已取消置顶' : '已置顶');
      };
    }
    $('actShare').onclick = () => {
      closeModal();
      shareNoteById(noteId);
    };
    $('actMerge').onclick = () => {
      closeModal();
      enterBatchMode('merge', [noteId]);
      showToast('已预选第 1 篇，请继续选择要合体的笔记');
    };
    $('actSplit').onclick = () => {
      closeModal();
      openSplitView(noteId);
    };
    $('actMove').onclick = () => {
      closeModal();
      moveNoteById(noteId);
    };
    $('actPrivate').onclick = () => {
      closeModal();
      if (B.isNotePrivate(note)) {
        B.moveNoteOutOfPrivate(noteId);
        renderHome();
        showToast('已移出私密，回原位置');
      } else {
        verifyPrivateThen(() => {
          B.moveNoteToPrivate(noteId);
          renderHome();
          showToast('已移入私密文件夹');
        });
      }
    };
    $('actDelete').onclick = () => {
      closeModal();
      deleteNoteById(noteId);
    };
  }

  function openTrashNoteSheet(noteId) {
    const note = B.getNoteById(noteId);
    if (!note) return;
    const tm = B.getState().meta.trashMeta[noteId];
    const origLabel = tm && tm.origFolderPath ? tm.origFolderPath : '默认';
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">${escapeHtml(note.title || note.filename)}</h3>
          <button class="pill-action-btn" id="trClose">取消</button>
        </div>
        <p class="dialog-msg" style="margin:0">原位置：${escapeHtml(origLabel)}</p>
        <div class="action-list">
          <button class="action-item" id="trRestore">
            <span class="action-item-left">${renderUiIcon('restore', 18)}<span>一键还原到原文件夹</span></span>
          </button>
          <button class="action-item danger" id="trDelete">
            <span class="action-item-left">${renderUiIcon('trash', 18)}<span>彻底删除（不可恢复）</span></span>
          </button>
        </div>
      </div>`
    );
    $('trClose').onclick = closeModal;
    $('trRestore').onclick = () => {
      B.restoreNoteFromTrash(noteId);
      closeModal();
      renderHome();
      showToast(`已还原至「${origLabel}」`);
    };
    $('trDelete').onclick = () => {
      B.deleteNotePermanently(noteId);
      closeModal();
      renderHome();
      showToast('已彻底删除');
    };
  }

  // 文件夹单项操作（长按菜单与长按拖到底部共用同一套逻辑）
  function shareFolderByPath(folderPath) {
    const notes = B.getNotesForView({ type: 'all' })
      .filter(n => n.folderPath === folderPath || n.folderPath.startsWith(folderPath + '/'));
    if (!notes.length) { showToast('这个文件夹里还没有便签'); return; }
    openShareModal(notes);
  }
  function moveFolderByPath(folderPath) {
    openFolderPicker({
      title: `移动「${B.getBaseName(folderPath)}」到…`,
      selectedPath: B.getParentPath(folderPath),
      excludeSubtree: folderPath,
      onPick: destParent => {
        const res = B.moveFolder(folderPath, destParent);
        if (!res.ok) { showToast(res.reason); return; }
        if (ui.viewScope.type === 'folder' && (ui.viewScope.path === folderPath || ui.viewScope.path.startsWith(folderPath + '/'))) {
          ui.viewScope = { type: 'folder', path: res.path };
        }
        renderHome();
        renderManager();
        showToast('文件夹已移动');
      }
    });
  }
  function deleteFolderByPath(folderPath) {
    openConfirmDialog({
      title: '删除文件夹',
      message: `确认删除「${folderPath}」？内部笔记会安全移入最近删除，不会丢失。`,
      confirmText: '删除',
      danger: true,
      onConfirm: () => {
        B.deleteFolder(folderPath);
        if (ui.viewScope.type === 'folder' && (ui.viewScope.path === folderPath || ui.viewScope.path.startsWith(folderPath + '/'))) {
          ui.viewScope = { type: 'all' };
        }
        renderHome();
        renderManager();
        showToast('已删除文件夹，笔记已移入回收站');
      }
    });
  }

  function openFolderActionSheet(folderPath) {
    const pinned = B.isFolderPinned(folderPath);
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">${escapeHtml(B.getBaseName(folderPath))}</h3>
          <button class="pill-action-btn" id="faClose">取消</button>
        </div>
        <div class="action-list">
          <button class="action-item" id="faPin">
            <span class="action-item-left">${renderUiIcon('pin', 18)}<span>${pinned ? '取消置顶文件夹' : '置顶文件夹'}</span></span>
          </button>
          <button class="action-item" id="faPrivate">
            <span class="action-item-left">${renderUiIcon(B.isFolderPrivate(folderPath) ? 'unlock' : 'lock', 18)}<span>${B.isFolderPrivate(folderPath) ? '取消私密（移回原位置）' : '设为私密（移入私密文件夹）'}</span></span>
          </button>
          <button class="action-item" id="faShare">
            <span class="action-item-left">${renderUiIcon('share', 18)}<span>分享文件夹内便签</span></span>
          </button>
          <button class="action-item" id="faEdit">
            <span class="action-item-left">${renderUiIcon('edit', 18)}<span>编辑名称 / 颜色 / 图标</span></span>
          </button>
          <button class="action-item" id="faMove">
            <span class="action-item-left">${renderUiIcon('folder', 18)}<span>移动到其他文件夹</span></span>
          </button>
          <button class="action-item danger" id="faDelete">
            <span class="action-item-left">${renderUiIcon('trash', 18)}<span>删除文件夹（笔记移入回收站）</span></span>
          </button>
        </div>
      </div>`
    );
    $('faClose').onclick = closeModal;
    $('faPin').onclick = () => {
      B.setFolderPinned(folderPath, !pinned);
      closeModal();
      renderHome();
      renderManager();
      showToast(pinned ? '已取消置顶' : '已置顶文件夹');
    };
    $('faPrivate').onclick = () => {
      const on = !B.isFolderPrivate(folderPath);
      closeModal();
      const doIt = () => {
        B.setFolderPrivate(folderPath, on);
        if (on && ui.viewScope.type === 'folder' && (ui.viewScope.path === folderPath || ui.viewScope.path.startsWith(folderPath + '/'))) ui.viewScope = { type: 'all' };
        renderHome(); renderManager();
        showToast(on ? '已移入私密文件夹' : '已取消私密，移回原位置');
      };
      if (on) verifyPrivateThen(doIt); else doIt();
    };
    $('faEdit').onclick = () => {
      closeModal();
      openNotebookModal({ editPath: folderPath });
    };
    $('faShare').onclick = () => {
      closeModal();
      shareFolderByPath(folderPath);
    };
    $('faMove').onclick = () => {
      closeModal();
      moveFolderByPath(folderPath);
    };
    $('faDelete').onclick = () => {
      closeModal();
      deleteFolderByPath(folderPath);
    };
  }

  // ===== 文件夹树选择器（用于移夹、批量移夹、扫描目标夹） =====
  function flattenFoldersTree(parentPath = '', depth = 0, excludeSubtree = null, out = []) {
    const excludes = Array.isArray(excludeSubtree) ? excludeSubtree : (excludeSubtree ? [excludeSubtree] : []);
    const subs = B.getDirectSubfolders(parentPath);
    subs.forEach(f => {
      if (excludes.some(ex => f.path === ex || f.path.startsWith(ex + '/'))) return;
      out.push({ path: f.path, depth, name: B.getBaseName(f.path) });
      flattenFoldersTree(f.path, depth + 1, excludeSubtree, out);
    });
    return out;
  }

  function openFolderPicker({ title = '选择文件夹', selectedPath = '', excludeSubtree = null, excludeSubtrees = null, allowCreate = true, onPick }) {
    const tree = flattenFoldersTree('', 0, excludeSubtrees || excludeSubtree);
    const rows = [
      `<button class="action-item picker-row" data-pick-path="">
        <span class="action-item-left">
          <span class="folder-icon-badge" style="width:28px;height:28px;border-radius:9px;background:#8E8E93">${renderFolderIcon('notebook', 15)}</span>
          <span>默认（根目录）</span>
        </span>
        ${selectedPath === '' ? `<span style="color:var(--accent)">${renderUiIcon('check', 16)}</span>` : ''}
      </button>`
    ];

    tree.forEach(node => {
      const meta = B.getFolderMeta(node.path);
      const isSel = selectedPath === node.path;
      rows.push(
        `<button class="action-item picker-row" data-pick-path="${escapeHtml(node.path)}" style="padding-left:${15 + Math.min(node.depth,4) * 18}px">
          <span class="action-item-left">
            <span class="folder-icon-badge" style="width:28px;height:28px;border-radius:9px;background:${escapeHtml(meta.color)}">${renderFolderIcon(meta.icon, 15)}</span>
            <span>${escapeHtml(node.name)}</span>
          </span>
          ${isSel ? `<span style="color:var(--accent)">${renderUiIcon('check', 16)}</span>` : ''}
        </button>`
      );
    });

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">${escapeHtml(title)}</h3>
          <button class="pill-action-btn" id="fpClose">取消</button>
        </div>
        ${allowCreate ? `<button class="picker-new-folder" id="fpNewFolder"><span class="folder-icon-badge" style="width:28px;height:28px;border-radius:9px;background:var(--accent);color:#1A1200">${renderUiIcon('plus', 15)}</span><span>新建文件夹</span></button>` : ''}
        <div class="action-list picker-list">${rows.join('')}</div>
      </div>`
    );

    $('fpClose').onclick = closeModal;
    if ($('fpNewFolder')) $('fpNewFolder').onclick = () => {
      openNotebookModal({ defaultParent: selectedPath || '', excludeSubtrees: excludeSubtrees || excludeSubtree, onCreated: newPath => { if (onPick) onPick(newPath); } });
    };
    $('modalBackdrop').querySelectorAll('[data-pick-path]').forEach(btn => {
      btn.onclick = () => {
        const path = btn.getAttribute('data-pick-path') || '';
        closeModal();
        if (onPick) onPick(path);
      };
    });
  }

  // ===== 新建 / 编辑笔记本弹窗（12色 2×6 + 21图标 3×7） =====
  function openNotebookModal({ editPath = null, defaultParent = '', excludeSubtrees = null, onCreated = null } = {}) {
    const isEdit = !!editPath;
    const oldMeta = isEdit ? B.getFolderMeta(editPath) : { color: FOLDER_COLORS[0].hex, icon: FOLDER_ICONS[0].id };
    let pickedColor = oldMeta.color || '#F5A623';
    let pickedIcon = oldMeta.icon || 'notebook';
    const initialName = isEdit ? B.getBaseName(editPath) : '';

    const parentOptions = !isEdit
      ? ['<option value="">根目录（一级文件夹）</option>']
          .concat(
            flattenFoldersTree('', 0, excludeSubtrees).map(n =>
              `<option value="${escapeHtml(n.path)}" ${n.path === defaultParent ? 'selected' : ''}>${'　'.repeat(n.depth)}${escapeHtml(n.name)}</option>`
            )
          )
          .join('')
      : '';

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <button class="pill-action-btn" id="nbCancel">取消</button>
          <h3 class="sheet-title">${isEdit ? '编辑笔记本' : '新建笔记本'}</h3>
          <button class="pill-action-btn primary" id="nbSave">保存</button>
        </div>
        <div class="nb-name-box">
          <span class="folder-icon-badge" id="nbPreviewBadge" style="background:${escapeHtml(pickedColor)}">${renderFolderIcon(pickedIcon, 18)}</span>
          <input type="text" class="nb-name-input" id="nbNameInput" placeholder="输入笔记本名称" value="${escapeHtml(initialName)}" maxlength="30" autocomplete="off">
        </div>
        ${!isEdit ? `<div>
          <div class="picker-section-title">所属位置</div>
          <select class="nb-parent-select" id="nbParentSelect">${parentOptions}</select>
        </div>` : ''}
        <div>
          <div class="picker-section-title">选择颜色（12色）</div>
          <div class="color-grid" id="nbColorGrid">
            ${FOLDER_COLORS.map(c =>
              `<button type="button" class="color-dot ${c.hex.toLowerCase() === pickedColor.toLowerCase() ? 'active' : ''}" data-color="${c.hex}" style="background:${c.hex}" aria-label="${c.name}"></button>`
            ).join('')}
          </div>
        </div>
        <div>
          <div class="picker-section-title">选择图标（21枚）</div>
          <div class="icon-grid" id="nbIconGrid">
            ${FOLDER_ICONS.map(ic =>
              `<button type="button" class="icon-cell ${ic.id === pickedIcon ? 'active' : ''}" data-icon="${ic.id}" style="${ic.id === pickedIcon ? `background:${escapeHtml(pickedColor)}` : ''}" aria-label="${ic.name}">${renderFolderIcon(ic.id, 18)}</button>`
            ).join('')}
          </div>
        </div>
      </div>`
    );

    const refreshPreview = () => {
      const badge = $('nbPreviewBadge');
      badge.style.background = pickedColor;
      badge.innerHTML = renderFolderIcon(pickedIcon, 18);
      $('nbColorGrid').querySelectorAll('.color-dot').forEach(d => {
        d.classList.toggle('active', d.getAttribute('data-color').toLowerCase() === pickedColor.toLowerCase());
      });
      $('nbIconGrid').querySelectorAll('.icon-cell').forEach(ic => {
        const active = ic.getAttribute('data-icon') === pickedIcon;
        ic.classList.toggle('active', active);
        ic.style.background = active ? pickedColor : '';
      });
    };

    $('nbColorGrid').querySelectorAll('.color-dot').forEach(dot => {
      dot.onclick = () => {
        pickedColor = dot.getAttribute('data-color');
        refreshPreview();
      };
    });
    $('nbIconGrid').querySelectorAll('.icon-cell').forEach(cell => {
      cell.onclick = () => {
        pickedIcon = cell.getAttribute('data-icon');
        refreshPreview();
      };
    });
    $('nbCancel').onclick = closeModal;
    $('nbSave').onclick = () => {
      const name = $('nbNameInput').value.trim();
      if (!name) {
        showToast('请输入笔记本名称');
        $('nbNameInput').focus();
        return;
      }
      if (isEdit) {
        const nextPath = B.updateFolder(editPath, name, pickedColor, pickedIcon);
        if (ui.viewScope.type === 'folder' && (ui.viewScope.path === editPath || ui.viewScope.path.startsWith(editPath + '/'))) {
          ui.viewScope = { type: 'folder', path: nextPath + ui.viewScope.path.slice(editPath.length) };
        }
        showToast('笔记本已更新');
      } else {
        const parent = $('nbParentSelect') ? $('nbParentSelect').value : '';
        const newPath = B.createFolder(parent, name, pickedColor, pickedIcon);
        if (parent) ui.expandedFolders.add(parent);
        showToast(`已创建「${B.getBaseName(newPath)}」`);
        closeModal(); renderHome(); renderManager();
        if (onCreated) onCreated(newPath);
        return;
      }
      closeModal();
      renderHome();
      renderManager();
    };
  }

  // ===== 分组页（仿 OPPO 图1/图2：三卡片布局 + 多选一键删夹/置顶/编辑/私密 + 长按 ≡ 拖拽调序嵌套） =====
  function openManager() {
    ui.managerEditMode = false;
    ui.managerSnapshot = null;
    ui.managerSelectedFolders.clear();
    $('viewManager').classList.remove('hidden');
    renderManager();
  }

  function closeManager() {
    ui.managerEditMode = false;
    ui.managerSnapshot = null;
    ui.managerSelectedFolders.clear();
    $('viewManager').classList.add('hidden');
  }

  function enterManagerEditMode() {
    ui.managerSnapshot = B.getSnapshot();
    ui.managerEditMode = true;
    ui.managerSelectedFolders.clear();
    renderManager();
  }

  function finishManagerEditMode() {
    ui.managerSnapshot = null;
    ui.managerEditMode = false;
    ui.managerSelectedFolders.clear();
    renderManager();
    renderHome();
  }

  function getValidSelectedFolders() {
    const existing = new Set(B.getState().folders.map(f => f.path));
    for (const p of [...ui.managerSelectedFolders]) {
      if (!existing.has(p)) ui.managerSelectedFolders.delete(p);
    }
    return [...ui.managerSelectedFolders];
  }

  function updateManagerBottomBar() {
    const selected = getValidSelectedFolders();
    const count = selected.length;
    const titleEl = $('managerSelectTitle');
    if (titleEl) {
      titleEl.textContent = count > 0 ? `已选择${count}项` : '选择分组';
    }
    const editBtn = $('btnMgrEdit');
    const pinBtn = $('btnMgrPin');
    const privBtn = $('btnMgrPrivate');
    const delBtn = $('btnMgrDelete');
    if (!editBtn || !pinBtn || !privBtn || !delBtn) return;

    editBtn.disabled = count !== 1;
    pinBtn.disabled = count === 0;
    privBtn.disabled = count === 0;
    delBtn.disabled = count === 0;

    const allPinned = count > 0 && selected.every(p => B.isFolderPinned(p));
    pinBtn.classList.toggle('active-pin', allPinned);
    pinBtn.innerHTML = `${renderUiIcon(allPinned ? 'pinFill' : 'pin', 19)}<span>${allPinned ? '取消置顶' : '置顶'}</span>`;
  }

  function renderFolderTreeNodes(parentPath = '', depth = 0) {
    const subs = B.getDirectSubfolders(parentPath);
    let html = '';
    subs.forEach(f => {
      const meta = B.getFolderMeta(f.path);
      const children = B.getDirectSubfolders(f.path);
      const directNotes = B.getNotesForView({ type: 'folder', path: f.path });
      const canExpand = !ui.managerEditMode && (children.length > 0 || directNotes.length > 0);
      const expanded = !ui.managerEditMode && ui.expandedFolders.has(f.path);
      const count = B.countNotesInFolder(f.path, true);
      const pinned = B.isFolderPinned(f.path);
      const checked = ui.managerSelectedFolders.has(f.path);
      const padLeft = 14 + depth * 18;

      html += `
        <div class="group-row folder-tree-row" data-drag-path="${escapeHtml(f.path)}" style="padding-left:${padLeft}px">
          ${ui.managerEditMode ? `
            <span class="drag-handle" data-drag-handle="${escapeHtml(f.path)}" aria-label="长按拖动排序">${renderUiIcon('gripLines', 18)}</span>
          ` : ''}
          <button class="group-row-main" data-row-action="${escapeHtml(f.path)}">
            ${renderGroupBookIcon(meta.icon, meta.color, 22)}
            <span class="group-row-title">
              ${pinned ? `<span class="pin-mark">${renderUiIcon('pinFill', 12)}</span>` : ''}
              <span>${escapeHtml(B.getBaseName(f.path))}</span>
            </span>
          </button>
          <span class="group-row-count">${count}</span>
          ${ui.managerEditMode ? `
            <span class="folder-check-box ${checked ? 'checked' : ''}" data-check-box="${escapeHtml(f.path)}" aria-hidden="true">${checked ? renderUiIcon('check', 13) : ''}</span>
          ` : `
            ${children.length > 0 ? `
              <button class="folder-row-expand-btn" data-toggle-expand="${escapeHtml(f.path)}" aria-label="展开或折叠子分组">
                ${renderUiIcon(expanded ? 'chevronDown' : 'chevronRight', 15)}
              </button>
            ` : `
              <span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>
            `}
          `}
        </div>
      `;

      if (ui.managerEditMode && children.length > 0) {
        html += renderFolderTreeNodes(f.path, depth + 1);
      } else if (canExpand && expanded) {
        if (children.length > 0) {
          html += renderFolderTreeNodes(f.path, depth + 1);
        }
        directNotes.forEach(note => {
          const isNP = B.isNotePinned(note);
          const noteTitle = note.title || (note.filename || '').replace(/\.md$/i, '') || '无标题';
          html += `
            <button class="tree-note-row" data-tree-note-id="${escapeHtml(note.id)}" style="padding-left:${46 + depth * 18}px">
              <span style="color:var(--text-muted);display:inline-flex;flex-shrink:0">${renderUiIcon('fileText', 14)}</span>
              ${isNP ? `<span class="pin-mark">${renderUiIcon('pinFill', 11)}</span>` : ''}
              <span class="tree-note-title">${escapeHtml(noteTitle)}</span>
            </button>
          `;
        });
      }
    });
    return html;
  }

  function bindFolderDragAndDrop(container) {
    let dragState = null;

    const clearVisuals = () => {
      container.querySelectorAll('.folder-tree-row').forEach(el => {
        el.classList.remove('drag-source', 'drop-before', 'drop-after', 'drop-into', 'drop-invalid');
      });
      const rootZone = $('dragRootDropZone');
      rootZone.classList.add('hidden');
      rootZone.classList.remove('hover');
      if (dragState && dragState.ghost) {
        dragState.ghost.remove();
      }
    };

    const handles = container.querySelectorAll('[data-drag-handle]');
    handles.forEach(handle => {
      const row = handle.closest('.folder-tree-row');
      if (!row) return;
      const srcPath = handle.getAttribute('data-drag-handle');
      let timer = null;
      let startX = 0;
      let startY = 0;

      const cancelTimer = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      };

      const startDrag = (clientX, clientY, pointerId) => {
        const meta = B.getFolderMeta(srcPath);
        const ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.style.top = `${clientY - 24}px`;
        ghost.innerHTML = `
          ${renderGroupBookIcon(meta.icon, meta.color, 22)}
          <strong style="font-size:14.5px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(B.getBaseName(srcPath))}</strong>
          <span style="font-size:11.5px;color:var(--accent)">拖动排序 / 嵌套</span>
        `;
        document.body.appendChild(ghost);

        row.classList.add('drag-source');
        if (B.getParentPath(srcPath) !== '') {
          $('dragRootDropZone').classList.remove('hidden');
        }
        if (navigator.vibrate) try { navigator.vibrate(20); } catch (_) {}

        dragState = { srcPath, ghost, dropTarget: null, pointerId };
        try { handle.setPointerCapture(pointerId); } catch (_) {}
      };

      const onMove = e => {
        if (!dragState) {
          if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
            cancelTimer();
          }
          return;
        }
        if (e.cancelable) e.preventDefault();
        dragState.ghost.style.top = `${Math.max(12, Math.min(window.innerHeight - 60, e.clientY - 24))}px`;

        container.querySelectorAll('.folder-tree-row').forEach(el => {
          el.classList.remove('drop-before', 'drop-after', 'drop-into', 'drop-invalid');
        });
        const rootZone = $('dragRootDropZone');
        rootZone.classList.remove('hover');
        dragState.dropTarget = null;

        if (!rootZone.classList.contains('hidden')) {
          const rRect = rootZone.getBoundingClientRect();
          if (e.clientY >= rRect.top - 4 && e.clientY <= rRect.bottom + 4) {
            rootZone.classList.add('hover');
            dragState.dropTarget = { type: 'root' };
            return;
          }
        }

        for (const el of container.querySelectorAll('.folder-tree-row[data-drag-path]')) {
          const tPath = el.getAttribute('data-drag-path');
          if (!tPath || tPath === dragState.srcPath) continue;
          const rect = el.getBoundingClientRect();
          if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
            const invalid = tPath.startsWith(dragState.srcPath + '/');
            if (invalid) {
              el.classList.add('drop-invalid');
              dragState.dropTarget = null;
              return;
            }
            const ratio = (e.clientY - rect.top) / rect.height;
            if (ratio < 0.26) {
              el.classList.add('drop-before');
              dragState.dropTarget = { type: 'before', targetPath: tPath };
            } else if (ratio > 0.74) {
              el.classList.add('drop-after');
              dragState.dropTarget = { type: 'after', targetPath: tPath };
            } else {
              el.classList.add('drop-into');
              dragState.dropTarget = { type: 'into', targetPath: tPath };
            }
            return;
          }
        }
      };

      const onEnd = () => {
        cancelTimer();
        if (!dragState) return;
        const { srcPath: src, dropTarget } = dragState;
        clearVisuals();
        dragState = null;

        if (!dropTarget) return;
        if (dropTarget.type === 'root') {
          const res = B.moveFolder(src, '');
          if (res.ok) showToast('已移回顶层根目录');
          else showToast(res.reason);
        } else if (dropTarget.type === 'into') {
          const res = B.moveFolder(src, dropTarget.targetPath);
          if (res.ok) {
            ui.expandedFolders.add(dropTarget.targetPath);
            showToast(`已移入「${B.getBaseName(dropTarget.targetPath)}」`);
          } else {
            showToast(res.reason);
          }
        } else if (dropTarget.type === 'before' || dropTarget.type === 'after') {
          const res = B.reorderFolder(src, dropTarget.targetPath, dropTarget.type);
          if (res.ok) showToast('分组顺序已更新');
          else showToast(res.reason);
        }
        renderManager();
        renderHome();
      };

      handle.addEventListener('pointerdown', e => {
        if (e.button !== undefined && e.button !== 0) return;
        e.stopPropagation();
        startX = e.clientX;
        startY = e.clientY;
        const pid = e.pointerId;
        timer = setTimeout(() => {
          row.dataset.dragged = '1';
          startDrag(startX, startY, pid);
        }, 200);
      });
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onEnd);
      handle.addEventListener('pointercancel', onEnd);
      handle.addEventListener('contextmenu', e => e.preventDefault());
    });
  }

  function renderManager() {
    const editing = ui.managerEditMode;
    $('countAllNotes').textContent = B.countAllNormalNotes();
    $('countTrash').textContent = B.countTrashNotes();
    if ($('countGraph')) $('countGraph').textContent = buildWikiGraph(null, false).nodes.length;
    if ($('privLockMini')) {
      $('privLockMini').innerHTML = renderUiIcon(ui.privateUnlocked ? 'unlock' : 'lock', 14);
    }

    // 顶栏与底部悬浮栏切换
    $('managerTopNormal').classList.toggle('hidden', editing);
    $('managerTopEdit').classList.toggle('hidden', !editing);
    $('managerBottomBar').classList.toggle('hidden', !editing);
    $('btnManagerScan').classList.toggle('hidden', editing);
    $('managerScroll').classList.toggle('editing', editing);

    // 系统项在管理态灰显不可选
    $('btnGoAllNotes').classList.toggle('sys-disabled', editing);
    $('btnGoPrivate').classList.toggle('sys-disabled', editing);
    $('btnGoTrash').classList.toggle('sys-disabled', editing);
    if ($('btnOpenGraph')) $('btnOpenGraph').classList.toggle('sys-disabled', editing);
    $('chevAllNotes').classList.toggle('hidden', editing);
    $('chevPrivate').classList.toggle('hidden', editing);
    $('chevTrash').classList.toggle('hidden', editing);
    if ($('chevGraph')) $('chevGraph').classList.toggle('hidden', editing);
    document.querySelectorAll('#viewManager [data-sys-check]').forEach(el => {
      el.classList.toggle('hidden', !editing);
    });

    const defaultRowHtml = `
      <div class="group-row ${editing ? 'sys-disabled' : ''}" id="btnGoRootNotes" role="button" tabindex="0">
        ${editing ? `<span class="drag-handle-spacer" aria-hidden="true"></span>` : ''}
        <span class="group-row-main">
          ${renderGroupBookIcon('notebook', '#F5A623', 22)}
          <span class="group-row-title">默认</span>
        </span>
        <span class="group-row-count">${B.countNotesInFolder('', false)}</span>
        ${editing ? `<span class="folder-check-box disabled" aria-hidden="true"></span>` : `<span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>`}
      </div>
    `;

    const treeContainer = $('managerFolderTree');
    treeContainer.innerHTML = defaultRowHtml + renderFolderTreeNodes('', 0);

    const rootBtn = $('btnGoRootNotes');
    if (rootBtn && !editing) {
      rootBtn.onclick = () => {
        ui.viewScope = { type: 'folder', path: '' };
        closeManager();
        renderHome();
      };
    }

    treeContainer.querySelectorAll('[data-toggle-expand]').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        const p = btn.getAttribute('data-toggle-expand');
        if (ui.expandedFolders.has(p)) ui.expandedFolders.delete(p);
        else ui.expandedFolders.add(p);
        renderManager();
      };
    });

    treeContainer.querySelectorAll('.folder-tree-row').forEach(row => {
      const p = row.getAttribute('data-drag-path');
      if (!p) return;
      row.onclick = e => {
        if (e.target.closest('[data-toggle-expand], [data-drag-handle]')) return;
        if (row.dataset.dragged === '1') {
          row.dataset.dragged = '0';
          return;
        }
        if (ui.managerEditMode) {
          if (ui.managerSelectedFolders.has(p)) ui.managerSelectedFolders.delete(p);
          else ui.managerSelectedFolders.add(p);
          renderManager();
        } else {
          ui.viewScope = { type: 'folder', path: p };
          closeManager();
          renderHome();
        }
      };
    });

    treeContainer.querySelectorAll('[data-tree-note-id]').forEach(btn => {
      const noteId = btn.getAttribute('data-tree-note-id');
      bindLongPress(
        btn,
        () => {
          closeManager();
          openEditor(noteId);
        },
        () => openNoteActionSheet(noteId)
      );
    });

    if (editing) {
      bindFolderDragAndDrop(treeContainer);
      updateManagerBottomBar();
    }
  }

  // ===== 极简纯文本编辑页 =====
  function openEditor(noteId = null, opts = {}) {
    if (!opts.keepNavStack) ui.noteNavStack = [];
    if (noteId) ui.lastOpenedNoteId = noteId;
    applyEditorFontSizes();
    if (noteId) {
      const existing = B.getNoteById(noteId);
      if (!existing) return;
      ui.activeNote = Object.assign({}, existing);
    } else {
      const targetZone = ui.viewScope.type === 'private' ? 'private' : 'normal';
      const targetFolder = ui.viewScope.type === 'folder' ? ui.viewScope.path : '';
      ui.activeNote = B.createDraftNote(targetFolder, targetZone);
    }

    ui.editorDirty = false;
    setEditorListMode(null);
    if (ui.activeNote && !ui.activeNote.isDraft) {
      ui.editorSessionInitial = { title: ui.activeNote.title || '', content: ui.activeNote.content || '' };
      ui.editorSnapshotTaken = false;
    } else {
      ui.editorSessionInitial = null;
      ui.editorSnapshotTaken = true;
    }
    $('editorTitle').value = ui.activeNote.title || '';
    $('editorBody').value = ui.activeNote.content || '';
    updateEditorInfoBar();

    // 初始化撤销/重做栈
    ui.undoStack = [{ title: ui.activeNote.title || '', content: ui.activeNote.content || '' }];
    ui.redoStack = [];
    closeEditorFindBar();
    ui.wysEditIdx = -1;
    ui.wysDraft = null;
    ui.wysSelectedIdx = -1;
    clearInlineSel();
    toggleEditorPreview(false);
    updateUndoRedoButtons();

    $('viewEditor').classList.remove('hidden');
  }

  function updateEditorInfoBar() {
    if (!ui.activeNote) return;
    $('editorTime').textContent = formatEditorTime(ui.activeNote.updatedAt);
    $('editorWordCount').textContent = `${countWords($('editorTitle').value) + countWords($('editorBody').value)}字`;
    const folderLabel = ui.activeNote.zone === 'private'
      ? '私密便签'
      : B.getBaseName(ui.activeNote.folderPath || '');
    $('editorFolderName').textContent = folderLabel;
  }

  function updateUndoRedoButtons() {
    $('btnEditorUndo').disabled = ui.undoStack.length <= 1;
    $('btnEditorRedo').disabled = ui.redoStack.length === 0;
  }

  function pushUndoSnapshot() {
    const snap = { title: $('editorTitle').value, content: $('editorBody').value };
    const top = ui.undoStack[ui.undoStack.length - 1];
    if (top && top.title === snap.title && top.content === snap.content) return;
    ui.undoStack.push(snap);
    if (ui.undoStack.length > 60) ui.undoStack.shift();
    ui.redoStack = [];
    updateUndoRedoButtons();
  }

  function applySnapshot(snap) {
    $('editorTitle').value = snap.title;
    $('editorBody').value = snap.content;
    ui.activeNote.title = snap.title;
    ui.activeNote.content = snap.content;
    ui.editorDirty = true;
    ui.wysEditIdx = -1;
    ui.wysDraft = null;
    clearInlineSel();
    updateEditorInfoBar();
    scheduleAutoSave();
    updateUndoRedoButtons();
    if (isWysiwygMode()) renderWysiwygEditor(true);
  }

  function performUndo() {
    if (ui.wysEditIdx !== -1 && (ui.wysDraft || '') !== (ui.wysEditOriginal || '')) {
      cancelWysEdit();
      return;
    }
    if (ui.undoStack.length <= 1) return;
    const cur = ui.undoStack.pop();
    ui.redoStack.push(cur);
    applySnapshot(ui.undoStack[ui.undoStack.length - 1]);
  }

  function performRedo() {
    if (ui.wysEditIdx !== -1) commitWysEdit();
    if (!ui.redoStack.length) return;
    const next = ui.redoStack.pop();
    ui.undoStack.push(next);
    applySnapshot(next);
  }

  function flushEditorSave(showEmptyDiscardToast = false) {
    if (ui.wysEditIdx === -2) commitWysEdit();
    clearTimeout(ui.saveTimer);
    if (!ui.activeNote) return;
    ui.activeNote.title = $('editorTitle').value;
    ui.activeNote.content = $('editorBody').value;
    const wasEmpty = !ui.activeNote.title.trim() && !ui.activeNote.content.trim();
    const res = B.saveNote(ui.activeNote);
    ui.editorDirty = false;
    if (res && res.saved) {
      ui.activeNote.filename = res.saved.filename;
      ui.activeNote.updatedAt = res.saved.updatedAt;
      ui.activeNote.isDraft = false;
    } else if (res && res.discarded && showEmptyDiscardToast && wasEmpty) {
      showToast('空白便签已自动丢弃');
    }
  }

  function scheduleAutoSave() {
    clearTimeout(ui.saveTimer);
    ui.editorDirty = true;
    ui.saveTimer = setTimeout(() => flushEditorSave(false), 360);
  }

  function closeEditor() {
    hideBlockActionBar();
    commitWysEdit();
    clearTimeout(ui.undoTimer);
    closeEditorFindBar();
    toggleEditorPreview(false);
    flushEditorSave(true);
    if (ui.noteNavStack.length) {
      const prev = ui.noteNavStack.pop();
      if (prev && B.getNoteById(prev.id)) {
        openEditor(prev.id, { keepNavStack: true, preview: prev.preview });
        return;
      }
    }
    ui.activeNote = null;
    ui.editorSessionInitial = null;
    ui.editorSnapshotTaken = false;
    setEditorListMode(null);
    $('viewEditor').classList.add('hidden');
    renderHome();
  }

  function setEditorListMode(mode) {
    ui.listMode = mode || null;
    const bulletBtn = $('btnEditorBullet');
    const numberBtn = $('btnEditorNumber');
    if (bulletBtn) bulletBtn.classList.toggle('active', ui.listMode === 'bullet');
    if (numberBtn) numberBtn.classList.toggle('active', ui.listMode === 'number');
  }

  function applyEditorBodyEdit(nextValue, cursor) {
    const ta = $('editorBody');
    maybeTakeInitialHistorySnapshot();
    ta.value = nextValue;
    const pos = Math.max(0, Math.min(cursor, nextValue.length));
    ta.selectionStart = ta.selectionEnd = pos;
    if (ui.activeNote) ui.activeNote.content = nextValue;
    updateEditorInfoBar();
    scheduleAutoSave();
    pushUndoSnapshot();
    if (ui.findOpen) updateEditorFindMatches(true);
  }

  function currentEditorLineRange(text, pos) {
    const start = text.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
    let end = text.indexOf('\n', pos);
    if (end === -1) end = text.length;
    return { start, end, line: text.slice(start, end) };
  }

  function bulletPrefixOf(line) {
    const s = String(line || '');
    if (isHrLine(s)) return '';
    const m = s.match(/^\s*[-•](?:\s+|$)/);
    return m ? m[0] : '';
  }

  function numberPrefixOf(line) {
    const m = String(line || '').match(/^(\s*)(\d+)\.\s?/);
    return m ? { raw: m[0], num: Number(m[2]) } : null;
  }


  // 列表模式：存储为标准 Markdown「- 事项」/「1. 事项」，编号自动重排
  function stripListMarker(line) {
    const s = String(line || '');
    const task = s.match(/^(\s*)[-*+]\s+\[[ xX]\]\s+/);
    if (task) return { indent: task[1], rest: s.slice(task[0].length) };
    const b = bulletPrefixOf(s);
    if (b) return { indent: (s.match(/^\s*/) || [''])[0], rest: s.slice(b.length) };
    const n = numberPrefixOf(s);
    if (n) return { indent: (s.match(/^\s*/) || [''])[0], rest: s.slice(n.raw.length) };
    return null;
  }

  function convertListMarkers(text, mode) {
    let n = 0;
    return String(text || '').split('\n').map(line => {
      if (!line.trim()) return line;
      const stripped = stripListMarker(line);
      const indent = stripped ? stripped.indent : (line.match(/^\s*/) || [''])[0];
      const rest = stripped ? stripped.rest : line.trimStart();
      n++;
      return indent + (mode === 'bullet' ? '- ' : `${n}. `) + rest;
    }).join('\n');
  }

  function renumberNumberedText(text) {
    const lines = String(text || '').split('\n');
    let expected = null;
    return lines.map(line => {
      const m = numberPrefixOf(line);
      if (!m) {
        if (line.trim()) expected = null;
        return line;
      }
      if (expected === null) expected = m.num;
      const indent = (line.match(/^\s*/) || [''])[0];
      const rest = line.slice(m.raw.length);
      const out = `${indent}${expected}. ${rest}`;
      expected++;
      return out;
    }).join('\n');
  }

  function renumberWithCursor(text, pos) {
    const next = renumberNumberedText(text);
    if (next === text) return { text, pos };
    const beforeLines = String(text).slice(0, pos).split('\n');
    const lineIdx = beforeLines.length - 1;
    const oldLines = String(text).split('\n');
    const newLines = next.split('\n');
    let delta = 0;
    for (let i = 0; i < lineIdx && i < oldLines.length; i++) {
      delta += (newLines[i] || '').length - oldLines[i].length;
    }
    const oldPrefix = numberPrefixOf(oldLines[lineIdx] || '');
    const newPrefix = numberPrefixOf(newLines[lineIdx] || '');
    if (oldPrefix && newPrefix) {
      const col = beforeLines[lineIdx].length;
      if (col >= oldPrefix.raw.length) delta += newPrefix.raw.length - oldPrefix.raw.length;
    }
    return { text: next, pos: Math.max(0, pos + delta) };
  }

  // 退格删标记：光标在事项内容开头时去掉标记变普通段落；光标在标记前时与上一行合并
  function removeListMarkerAt(text, pos) {
    const range = currentEditorLineRange(text, pos);
    const stripped = stripListMarker(range.line);
    if (!stripped) return null;
    const markerLen = range.line.length - stripped.rest.length;
    const removedNum = numberPrefixOf(range.line);
    // 删除编号项后，后续连续编号从被删序号起重排
    const renumberFollowing = (nextText, fromLineIdx) => {
      if (!removedNum) return renumberNumberedText(nextText);
      const lines = nextText.split('\n');
      let expected = removedNum.num;
      for (let i = fromLineIdx + 1; i < lines.length; i++) {
        const m = numberPrefixOf(lines[i]);
        if (!m) break;
        const indent = (lines[i].match(/^\s*/) || [''])[0];
        lines[i] = `${indent}${expected}. ${lines[i].slice(m.raw.length)}`;
        expected++;
      }
      return renumberNumberedText(lines.join('\n'));
    };
    const lineIdx = text.slice(0, range.start).split('\n').length - 1;
    if (pos === range.start + markerLen) {
      const next = text.slice(0, range.start) + stripped.indent + stripped.rest + text.slice(range.end);
      return { text: renumberFollowing(next, lineIdx), pos: range.start + stripped.indent.length };
    }
    if (pos === range.start && range.start > 0) {
      const next = text.slice(0, range.start - 1) + stripped.rest + text.slice(range.end);
      return { text: renumberFollowing(next, lineIdx - 1), pos: range.start - 1 };
    }
    return null;
  }

  function handleWysListNewline(ta) {
    const text = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const range = currentEditorLineRange(text, start);
    const stripped = stripListMarker(range.line);
    if (stripped && !stripped.rest.trim()) {
      // 空事项回车：去掉标记并退出列表模式
      const next = text.slice(0, range.start) + text.slice(range.end);
      ta.value = renumberNumberedText(next);
      ta.setSelectionRange(range.start, range.start);
      setEditorListMode(null);
      onWysTextareaInput(ta);
      return true;
    }
    let insert;
    if (ui.listMode === 'bullet') {
      insert = '\n- ';
    } else {
      const cur = numberPrefixOf(range.line);
      insert = `\n${cur ? cur.num + 1 : 1}. `;
    }
    let next = text.slice(0, start) + insert + text.slice(end);
    let pos = start + insert.length;
    if (ui.listMode === 'number') {
      const r = renumberWithCursor(next, pos);
      next = r.text;
      pos = r.pos;
    }
    ta.value = next;
    ta.setSelectionRange(pos, pos);
    onWysTextareaInput(ta);
    return true;
  }

  function handleWysListBackspace(ta) {
    if (ta.selectionStart !== ta.selectionEnd) return false;
    const res = removeListMarkerAt(ta.value, ta.selectionStart);
    if (!res) return false;
    ta.value = res.text;
    ta.setSelectionRange(res.pos, res.pos);
    onWysTextareaInput(ta);
    return true;
  }

  function ensureListMarkerOnCurrentLine() {
    const ta = $('editorBody');
    const text = ta.value;
    const pos = ta.selectionStart;
    const range = currentEditorLineRange(text, pos);
    if (ui.listMode === 'bullet') {
      if (bulletPrefixOf(range.line)) return;
      const next = text.slice(0, range.start) + '- ' + range.line + text.slice(range.end);
      applyEditorBodyEdit(next, pos + 2);
    } else if (ui.listMode === 'number') {
      if (numberPrefixOf(range.line)) return;
      const prev = text.slice(0, range.start).split('\n');
      let n = 1;
      for (let i = prev.length - 2; i >= 0; i--) {
        const hit = numberPrefixOf(prev[i]);
        if (hit) {
          n = hit.num + 1;
          break;
        }
        if (prev[i].trim()) break;
      }
      const marker = `${n}. `;
      const next = text.slice(0, range.start) + marker + range.line + text.slice(range.end);
      applyEditorBodyEdit(next, pos + marker.length);
    }
  }

  function toggleEditorListMode(mode) {
    if (ui.editorPreviewMode) return;
    if (ui.listMode === mode) {
      setEditorListMode(null);
      const ta = isWysiwygMode() ? $('wysEditTextarea') : $('editorBody');
      if (ta) ta.focus();
      showToast('已退出列表模式');
      return;
    }
    setEditorListMode(mode);
    if (isWysiwygMode()) {
      const marker = mode === 'bullet' ? '- ' : '1. ';
      const ta = $('wysEditTextarea');
      const segs = segmentNoteBlocks($('editorBody').value);
      const editSeg = ui.wysEditIdx >= 0 ? segs[ui.wysEditIdx] : null;
      if (ta && ui.wysEditIdx !== -1 && (ui.wysEditIdx === -2 || (editSeg && ['paragraph', 'list', 'task'].includes(editSeg.type)))) {
        ta.value = convertListMarkers(ta.value.trim() ? ta.value : marker.trimEnd() === '-' ? '- ' : '1. ', mode);
        if (!ta.value.trim() || ta.value.trim() === '-' || ta.value.trim() === '1.') ta.value = marker;
        onWysTextareaInput(ta);
        ta.focus();
        const pos = ta.value.length;
        try { ta.setSelectionRange(pos, pos); } catch (_) {}
      } else if (ui.wysSelectedIdx >= 0 && segs[ui.wysSelectedIdx]
        && ['paragraph', 'list', 'task'].includes(segs[ui.wysSelectedIdx].type)) {
        startWysEdit(ui.wysSelectedIdx);
        const wta = $('wysEditTextarea');
        if (wta) {
          wta.value = convertListMarkers(wta.value, mode);
          onWysTextareaInput(wta);
          wta.focus();
        }
      } else {
        let after = ui.wysSelectedIdx;
        if (after < 0 || after >= segs.length) after = segs.length - 1;
        startWysNewParagraph(segs.some(sg => sg.type !== 'blank') ? after : -1, marker);
      }
      showToast(mode === 'bullet' ? '圆点列表模式：回车自动续项，再点圆点退出' : '数字列表模式：回车自动编号，再点数字退出');
      return;
    }
    ensureListMarkerOnCurrentLine();
    $('editorBody').focus();
  }

  function handleEditorListNewline(e) {
    if (!ui.listMode || ui.editorPreviewMode) return false;
    if (ui.listEnterLock) {
      if (e && e.preventDefault) e.preventDefault();
      return true;
    }
    const ta = $('editorBody');
    if (document.activeElement !== ta) return false;
    const text = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const range = currentEditorLineRange(text, start);
    const line = range.line;

    if (ui.listMode === 'bullet') {
      const prefix = bulletPrefixOf(line);
      if (prefix && !line.slice(prefix.length).trim()) {
        e.preventDefault();
        ui.listEnterLock = true;
        const next = text.slice(0, range.start) + line.slice(prefix.length) + text.slice(range.end);
        applyEditorBodyEdit(next, range.start);
        setEditorListMode(null);
        setTimeout(() => { ui.listEnterLock = false; }, 0);
        return true;
      }
      e.preventDefault();
      ui.listEnterLock = true;
      const insert = '\n- ';
      const next = text.slice(0, start) + insert + text.slice(end);
      applyEditorBodyEdit(next, start + insert.length);
      setTimeout(() => { ui.listEnterLock = false; }, 0);
      return true;
    }

    if (ui.listMode === 'number') {
      const numbered = numberPrefixOf(line);
      if (numbered && !line.slice(numbered.raw.length).trim()) {
        e.preventDefault();
        ui.listEnterLock = true;
        const next = text.slice(0, range.start) + line.slice(numbered.raw.length) + text.slice(range.end);
        applyEditorBodyEdit(next, range.start);
        setEditorListMode(null);
        setTimeout(() => { ui.listEnterLock = false; }, 0);
        return true;
      }
      e.preventDefault();
      ui.listEnterLock = true;
      const nextNum = numbered ? numbered.num + 1 : 1;
      const insert = `\n${nextNum}. `;
      const r = renumberWithCursor(text.slice(0, start) + insert + text.slice(end), start + insert.length);
      applyEditorBodyEdit(r.text, r.pos);
      setTimeout(() => { ui.listEnterLock = false; }, 0);
      return true;
    }
    return false;
  }

  function insertEditorDivider(style) {
    const marker = HR_STYLE_MARKERS[style] || HR_STYLE_MARKERS.solid;
    const ta = $('editorBody');
    const text = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const lead = before && !before.endsWith('\n') ? '\n' : '';
    const tail = after && !after.startsWith('\n') ? '\n' : '';
    const block = `${lead}${marker}${tail || '\n'}`;
    applyEditorBodyEdit(before + block + after, before.length + block.length);
    ta.focus();
  }

  function openDividerStyleSheet(editLineIdx) {
    if (ui.editorPreviewMode) return;
    const editingLine = typeof editLineIdx === 'number' && editLineIdx >= 0 ? editLineIdx : -1;
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">${editingLine >= 0 ? '分割线样式' : '插入分割线'}</h3>
          <button class="pill-action-btn" id="hrClose">取消</button>
        </div>
        <div class="hr-style-grid">
          <button type="button" class="hr-style-card" data-hr-style="solid">
            <div class="hr-style-preview solid"><i></i></div>
            <span>实线</span>
          </button>
          <button type="button" class="hr-style-card" data-hr-style="dashed">
            <div class="hr-style-preview dashed"><i></i></div>
            <span>虚线</span>
          </button>
          <button type="button" class="hr-style-card" data-hr-style="wavy">
            <div class="hr-style-preview wavy"><i></i></div>
            <span>波浪线</span>
          </button>
          <button type="button" class="hr-style-card" data-hr-style="double">
            <div class="hr-style-preview double"><i></i></div>
            <span>双线</span>
          </button>
        </div>
        ${editingLine >= 0 ? '<div class="sheet-btn-row"><button class="pill-action-btn danger" id="hrDelete">删除分割线</button></div>' : ''}
      </div>`
    );
    $('hrClose').onclick = closeModal;
    if (editingLine >= 0 && $('hrDelete')) {
      $('hrDelete').onclick = () => {
        closeModal();
        deleteDividerAtLine(editingLine);
      };
    }
    document.querySelectorAll('[data-hr-style]').forEach(btn => {
      btn.onclick = () => {
        const style = btn.getAttribute('data-hr-style');
        closeModal();
        if (editingLine >= 0) {
          const lines = $('editorBody').value.split(/\r?\n/);
          if (editingLine < lines.length && isHrLine(lines[editingLine])) {
            lines[editingLine] = HR_STYLE_MARKERS[style] || HR_STYLE_MARKERS.solid;
            applyEditorBodyEdit(lines.join('\n'), 0);
            if (isWysiwygMode()) renderWysiwygEditor(true);
            showToast('分割线样式已更新');
          }
        } else if (isWysiwygMode()) {
          insertWysBlock(HR_STYLE_MARKERS[style] || HR_STYLE_MARKERS.solid);
        } else {
          insertEditorDivider(style);
        }
      };
    });
  }

  function deleteDividerAtLine(lineIdx) {
    const ta = $('editorBody');
    const lines = ta.value.split(/\r?\n/);
    if (Number.isNaN(lineIdx) || lineIdx < 0 || lineIdx >= lines.length) return;
    if (!isHrLine(lines[lineIdx])) return;
    maybeTakeInitialHistorySnapshot();
    lines.splice(lineIdx, 1);
    ta.value = lines.join('\n');
    if (ui.activeNote) ui.activeNote.content = ta.value;
    updateEditorInfoBar();
    scheduleAutoSave();
    pushUndoSnapshot();
    if (isWysiwygMode()) renderWysiwygEditor(true);
    showToast('已删除分割线');
  }

  // ===== v1.5.0 历史快照防误删 =====
  function maybeTakeInitialHistorySnapshot() {
    if (ui.editorSnapshotTaken || !ui.activeNote || ui.activeNote.isDraft || !ui.editorSessionInitial) return;
    const initTitle = ui.editorSessionInitial.title || '';
    const initContent = ui.editorSessionInitial.content || '';
    if (!initTitle.trim() && !initContent.trim()) {
      ui.editorSnapshotTaken = true;
      return;
    }
    const curTitle = $('editorTitle').value;
    const curContent = $('editorBody').value;
    if (curTitle === initTitle && curContent === initContent) return;
    ui.editorSnapshotTaken = true;
    B.saveHistorySnapshot(ui.activeNote, initTitle, initContent).catch(() => {});
  }

  function formatHistoryTime(ts) {
    const d = new Date(ts || Date.now());
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  async function openHistoryModal() {
    if (!ui.activeNote || ui.activeNote.isDraft) {
      showToast('新笔记尚无历史版本，编辑保存后再试');
      return;
    }
    flushEditorSave(false);
    const liveNote = B.getNoteById(ui.activeNote.id) || ui.activeNote;
    const list = await B.listHistorySnapshots(liveNote);
    if (!list.length) {
      showModal(
        `<div class="dialog-card">
          <h3 class="sheet-title">历史版本</h3>
          <p class="dialog-msg">暂无历史快照。<br>每次打开已有笔记首次修改前，系统都会自动留存一份快照（单篇最多保留最近 5 份）。</p>
          <div class="dialog-actions">
            <button class="pill-action-btn primary" id="histEmptyOk">知道了</button>
          </div>
        </div>`,
        { center: true }
      );
      $('histEmptyOk').onclick = closeModal;
      return;
    }

    const renderList = () => {
      showModal(
        `<div class="sheet">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <h3 class="sheet-title">历史版本（最近 ${list.length} 份）</h3>
            <button class="pill-action-btn" id="histClose">关闭</button>
          </div>
          <p class="dialog-msg" style="margin:0">快照独立存于隐藏目录，不污染原 .md 文件；点击可预览并一键恢复。</p>
          <div class="history-list">
            ${list.map((s, idx) => {
              const snippet = String(s.content || '').trim().replace(/\s+/g, ' ').slice(0, 80) || '（空正文）';
              const words = countWords(s.title || '') + countWords(s.content || '');
              return `<button class="history-item" data-hist-idx="${idx}" type="button">
                <div class="history-item-head">
                  <span>${formatHistoryTime(s.savedAt)}</span>
                  <span>${words}字</span>
                </div>
                <div class="history-item-title">${escapeHtml(s.title || '无标题')}</div>
                <div class="history-item-snippet">${escapeHtml(snippet)}</div>
              </button>`;
            }).join('')}
          </div>
        </div>`
      );
      $('histClose').onclick = closeModal;
      $('modalBackdrop').querySelectorAll('[data-hist-idx]').forEach(btn => {
        btn.onclick = () => showSnapshotPreview(Number(btn.getAttribute('data-hist-idx')));
      });
    };

    const showSnapshotPreview = idx => {
      const snap = list[idx];
      if (!snap) return;
      showModal(
        `<div class="sheet">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <h3 class="sheet-title">预览历史快照</h3>
            <button class="pill-action-btn" id="histBack">返回</button>
          </div>
          <div class="history-item-head" style="padding:0 2px">
            <span>${formatHistoryTime(snap.savedAt)}</span>
            <span>${countWords(snap.title || '') + countWords(snap.content || '')}字</span>
          </div>
          <div class="history-preview-box"><strong>${escapeHtml(snap.title || '无标题')}</strong>\n\n${escapeHtml(snap.content || '（空正文）')}</div>
          <div class="sheet-btn-row">
            <button class="pill-action-btn" id="histCancel">取消</button>
            <button class="pill-action-btn primary" id="histRestore">恢复此版本覆盖当前</button>
          </div>
        </div>`
      );
      $('histBack').onclick = renderList;
      $('histCancel').onclick = closeModal;
      $('histRestore').onclick = async () => {
        const curTitle = $('editorTitle').value;
        const curContent = $('editorBody').value;
        if (curTitle !== (snap.title || '') || curContent !== (snap.content || '')) {
          await B.saveHistorySnapshot(liveNote, curTitle, curContent);
        }
        pushUndoSnapshot();
        $('editorTitle').value = snap.title || '';
        $('editorBody').value = snap.content || '';
        ui.activeNote.title = snap.title || '';
        ui.activeNote.content = snap.content || '';
        ui.editorSessionInitial = { title: snap.title || '', content: snap.content || '' };
        ui.editorSnapshotTaken = false;
        pushUndoSnapshot();
        updateEditorInfoBar();
        flushEditorSave(false);
        if (isWysiwygMode()) renderWysiwygEditor(true);
        if (ui.findOpen) updateEditorFindMatches(false);
        closeModal();
        showToast('已恢复历史版本（当前版本已备份）');
      };
    };

    renderList();
  }

  // ===== v1.5.0 纯净阅读视图 + 段落纯文本复制 =====
  function renderInlineMarkdown(rawText) {
    const codeTokens = [];
    let s = escapeHtml(rawText || '');
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const token = `\u0000CODE${codeTokens.length}\u0000`;
      codeTokens.push(`<code>${code}</code>`);
      return token;
    });
    s = s.replace(/\[\[([^\]\[\n]+)\]\]/g, (_, inner) => {
      const pipe = inner.indexOf('|');
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const display = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
      if (!target) return inner;
      return `<button type="button" class="md-wiki-link" data-wiki-target="${target.replace(/"/g, '&quot;')}">${display}</button>`;
    });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt) => `[图片: ${alt || '未命名'}]`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, text, url) => {
      const safeUrl = url.replace(/&amp;/g, '&').trim();
      if (/^(https?:\/\/|mailto:)/i.test(safeUrl)) {
        return `<a class="md-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
      }
      return text;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
    return s;
  }

  function splitTableRow(line) {
    let t = String(line || '').trim();
    if (t.startsWith('|')) t = t.slice(1);
    if (t.endsWith('|')) t = t.slice(0, -1);
    return t.split('|').map(c => c.trim());
  }

  function isTableSeparatorLine(line) {
    const t = String(line || '').trim();
    if (!t.includes('|') && !t.includes('-')) return false;
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(t) || /^\|?\s*:?-{2,}:?\s*\|$/.test(t);
  }

  function stripMarkdownSymbols(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^```/.test(trimmed)) continue;
      if (isHrLine(trimmed)) continue;
      if (isTableSeparatorLine(trimmed)) continue;
      let s = line;
      if (/^\s*\|.+\|\s*$/.test(s)) {
        s = splitTableRow(s).join('  ');
      }
      s = s.replace(/^\s{0,3}#{1,6}\s+/, '');
      s = s.replace(/^\s*>\s?/, '');
      s = s.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '');
      s = s.replace(/^\s*[-*+•]\s+/, '');
      s = s.replace(/^\s*\d+[.)]\s+/, '');
      s = s.replace(/\[\[([^\]\[\n]+)\]\]/g, (_, inner) => {
        const pipe = inner.indexOf('|');
        return (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
      });
      s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
      s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => (label.trim() === url.trim() ? url.trim() : `${label.trim()} ${url.trim()}`));
      s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
      s = s.replace(/__([^_]+)__/g, '$1');
      s = s.replace(/~~([^~]+)~~/g, '$1');
      s = s.replace(/\*([^*\n]+)\*/g, '$1');
      s = s.replace(/`([^`]+)`/g, '$1');
      s = s.replace(/\s+#+\s*$/, '');
      out.push(s.trimEnd());
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // ===== v1.10.0/v1.11.0 图表（柱状 / 饼图 / 折线 / 树状 / 热力 / 时间轴 / 四象限）：图上直接编辑、一屏完整显示 =====
  // 存储格式（由图上编辑自动生成，用户无需手打）：
  //   ```chart          ```tree
  //   类型: 柱状图       A
  //   标题: 12月支出       B
  //   居住: 1500           E
  //   餐饮: 1200         C
  //   ```                 F
  //                     ```
  // 热力图：类型: 热力图 / 年月: 2026-12 / 数据: 1:2,3:1,5:3（仅非零日，强度 1-3）
  // 时间轴：类型: 时间轴 / 2026-12-26 | 标题 | 备注
  // 四象限：类型: 四象限图 / 重要且紧急: 事项名
  const CHART_COLORS = ['#F5A623', '#2EC4B6', '#9B7EDE', '#4EA8DE', '#EF6F6C', '#7BC950', '#F284C5', '#5AD2F4'];
  const CHART_VIEW_W = 340; // SVG 逻辑宽度，实际按容器宽度等比缩放，永不横向滚动
  const QUADRANT_LABELS = ['重要且紧急', '重要不紧急', '紧急不重要', '不重要不紧急'];
  // 四象限显示位置（标准艾森豪威尔矩阵）：左上重要不紧急、右上重要且紧急、左下不重要不紧急、右下紧急不重要
  const QUADRANT_DISPLAY_ORDER = [1, 0, 3, 2];
  const QUADRANT_COLORS = ['#EF6F6C', '#F5A623', '#4EA8DE', '#7BC950'];

  function chartColor(i) {
    const n = CHART_COLORS.length;
    return CHART_COLORS[((i % n) + n) % n];
  }

  function formatChartValue(v) {
    const n = Number(v) || 0;
    return String(Math.round(n * 100) / 100);
  }

  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  function heatmapStats(parsed) {
    const dim = daysInMonth(parsed.year, parsed.month);
    let count = 0;
    let longest = 0;
    let run = 0;
    for (let d = 1; d <= dim; d++) {
      if (parsed.days[d] > 0) {
        count++;
        run++;
        longest = Math.max(longest, run);
      } else {
        run = 0;
      }
    }
    const now = new Date();
    let current = 0;
    if (now.getFullYear() === parsed.year && now.getMonth() + 1 === parsed.month) {
      let d = now.getDate();
      if (!(parsed.days[d] > 0)) d--; // 今天还没打卡时，从昨天起算不断签
      while (d >= 1 && parsed.days[d] > 0) {
        current++;
        d--;
      }
    }
    return { count, longest, current };
  }

  function quadrantIndexOf(label) {
    const t = String(label || '').replace(/\s+/g, '');
    if (/重要.*紧急/.test(t) && !/不/.test(t)) return 0;
    if (t === '重要不紧急') return 1;
    if (t === '紧急不重要') return 2;
    if (t === '不重要不紧急') return 3;
    return -1;
  }

  // 解析 chart / tree 代码块；数据无效返回 null，调用方降级为普通代码块
  function parseChartBlock(lang, codeLines) {
    const kind = String(lang || '').trim().toLowerCase();
    const lines = (codeLines || []).map(l => String(l == null ? '' : l));
    if (kind === 'chart') {
      let type = 'bar';
      let title = '';
      let yearMonth = '';
      let heatData = '';
      const rows = [];
      const events = [];
      const items = [];
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        const typeMatch = line.match(/^(?:类型|type)[:：=]\s*(.+)$/i);
        if (typeMatch) {
          const val = typeMatch[1];
          if (/热力|打卡|heatmap/i.test(val)) type = 'heatmap';
          else if (/时间轴|timeline/i.test(val)) type = 'timeline';
          else if (/四象限|quadrant/i.test(val)) type = 'quadrant';
          else if (/折线|line/i.test(val)) type = 'line';
          else if (/饼|pie/i.test(val)) type = 'pie';
          else if (/柱|bar/i.test(val)) type = 'bar';
          continue;
        }
        const titleMatch = line.match(/^(?:标题|title)[:：=]\s*(.*)$/i);
        if (titleMatch) {
          title = titleMatch[1].trim();
          continue;
        }
        const ymMatch = line.match(/^(?:年月|月份|month)[:：=]\s*(\d{4})\s*[-/年]\s*(\d{1,2})\s*月?$/i);
        if (ymMatch) {
          yearMonth = `${ymMatch[1]}-${String(Number(ymMatch[2])).padStart(2, '0')}`;
          continue;
        }
        const dataMatch = line.match(/^(?:数据|data)[:：=]\s*(.*)$/i);
        if (dataMatch) {
          heatData = dataMatch[1].trim();
          continue;
        }
        // 时间轴行：日期 | 标题 | 备注
        if (line.includes('|') || line.includes('｜')) {
          const parts = line.split(/[|｜]/).map(x => x.trim());
          if (parts.length >= 2 && parts[1]) {
            events.push([parts[0], parts[1], parts.slice(2).join(' | ')]);
            continue;
          }
        }
        const m = line.match(/^([^:：=]+)[:：=]\s*(.*)$/);
        if (!m) continue;
        const key = m[1].trim();
        const val = m[2].trim();
        const qi = quadrantIndexOf(key);
        if (qi >= 0 && val) {
          items.push([val, qi]);
          continue;
        }
        const num = parseFloat(val.replace(/,/g, '').replace(/%$/, ''));
        if (key && Number.isFinite(num)) rows.push([key, num]);
      }
      if (type === 'heatmap') {
        const ym = yearMonth.match(/^(\d{4})-(\d{2})$/);
        if (!ym) return null;
        const year = Number(ym[1]);
        const month = Number(ym[2]);
        if (year < 1970 || year > 2100 || month < 1 || month > 12) return null;
        const dim = daysInMonth(year, month);
        const days = {};
        heatData.split(/[,，;；\s]+/).forEach(part => {
          const dm = part.match(/^(\d{1,2})\s*[:：=]\s*(\d)$/);
          if (!dm) return;
          const day = Number(dm[1]);
          const level = Math.min(3, Number(dm[2]));
          if (day >= 1 && day <= dim && level > 0) days[day] = level;
        });
        return { kind: 'chart', type, title, year, month, days };
      }
      if (type === 'timeline') {
        if (!events.length) return null;
        return { kind: 'chart', type, title, events };
      }
      if (type === 'quadrant') {
        return { kind: 'chart', type, title, items };
      }
      if (!rows.length) return null;
      if (type === 'pie' && !rows.some(r => r[1] > 0)) return null;
      return { kind: 'chart', type, title, rows };
    }
    if (kind === 'tree') {
      let title = '';
      const nodes = [];
      for (const raw of lines) {
        if (!raw.trim()) continue;
        const titleMatch = raw.trim().match(/^(?:标题|title)[:：]\s*(.+)$/i);
        if (titleMatch && !nodes.length) {
          title = titleMatch[1].trim();
          continue;
        }
        const indentMatch = raw.match(/^[\t ]*/)[0];
        const indentWidth = indentMatch.replace(/\t/g, '  ').length;
        let level = Math.floor(indentWidth / 2);
        const text = raw.trim().replace(/^[-*+•]\s+/, '').trim();
        if (!text) continue;
        if (!nodes.length) level = 0;
        else level = Math.max(0, Math.min(level, nodes[nodes.length - 1][1] + 1));
        nodes.push([text, level]);
      }
      if (!nodes.length) return null;
      return { kind: 'tree', type: 'tree', title, nodes };
    }
    return null;
  }

  function serializeChartBlock(draft) {
    if (draft.type === 'tree') {
      const body = [];
      if (draft.title && draft.title.trim()) body.push(`标题: ${draft.title.trim()}`);
      draft.treeRows.forEach(n => {
        body.push(`${'  '.repeat(Math.max(0, n[1]))}${String(n[0]).trim()}`);
      });
      return ['```tree', ...body, '```'].join('\n');
    }
    const typeLabel = {
      bar: '柱状图', pie: '饼图', line: '折线图',
      heatmap: '热力图', timeline: '时间轴', quadrant: '四象限图'
    }[draft.type] || '柱状图';
    const body = [`类型: ${typeLabel}`];
    if (draft.title && draft.title.trim()) body.push(`标题: ${draft.title.trim()}`);
    if (draft.type === 'heatmap') {
      body.push(`年月: ${draft.heatYearMonth}`);
      const parts = Object.keys(draft.heatDays || {})
        .map(Number)
        .filter(d => draft.heatDays[d] > 0)
        .sort((a, b) => a - b)
        .map(d => `${d}:${Math.min(3, draft.heatDays[d])}`);
      body.push(`数据: ${parts.join(',')}`);
    } else if (draft.type === 'timeline') {
      draft.timelineRows.forEach(ev => {
        const note = String(ev[2] || '').trim();
        body.push(`${String(ev[0]).trim()} | ${String(ev[1]).trim()}${note ? ` | ${note}` : ''}`);
      });
    } else if (draft.type === 'quadrant') {
      draft.quadrantRows.forEach(it => {
        body.push(`${QUADRANT_LABELS[it[1]] || QUADRANT_LABELS[0]}: ${String(it[0]).trim()}`);
      });
    } else {
      draft.rows.forEach(r => {
        body.push(`${String(r[0]).trim()}: ${formatChartValue(r[1])}`);
      });
    }
    return ['```chart', ...body, '```'].join('\n');
  }

  function chartPlainText(parsed) {
    if (!parsed) return '';
    const head = parsed.title ? `${parsed.title}\n` : '';
    if (parsed.kind === 'tree') {
      return head + parsed.nodes.map(n => `${'  '.repeat(n[1])}${n[0]}`).join('\n');
    }
    if (parsed.type === 'heatmap') {
      const st = heatmapStats(parsed);
      const dayList = Object.keys(parsed.days).map(Number).sort((a, b) => a - b)
        .map(d => `${d}日(${parsed.days[d]})`).join('、');
      return head + `${parsed.year}年${parsed.month}月打卡 ${st.count} 天，最长连续 ${st.longest} 天`
        + (dayList ? `\n${dayList}` : '');
    }
    if (parsed.type === 'timeline') {
      return head + parsed.events
        .map(ev => `${ev[0]} ${ev[1]}${ev[2] ? `：${ev[2]}` : ''}`).join('\n');
    }
    if (parsed.type === 'quadrant') {
      const lines = QUADRANT_LABELS.map((label, qi) => {
        const names = parsed.items.filter(it => it[1] === qi).map(it => it[0]);
        return `${label}：${names.length ? names.join('、') : '（无）'}`;
      });
      return head + lines.join('\n');
    }
    const total = parsed.rows.reduce((s, r) => s + (Number(r[1]) || 0), 0);
    const lines = parsed.rows.map(r => {
      const pct = total > 0 ? `（${Math.round((r[1] / total) * 1000) / 10}%）` : '';
      return `${r[0]}: ${formatChartValue(r[1])}${parsed.type === 'pie' ? pct : ''}`;
    });
    return head + lines.join('\n');
  }

  // 按显示宽度估算换行（汉字≈1 单位，ASCII≈0.55 单位），最多 maxLines 行，超出省略号
  function wrapSvgLabel(text, maxUnits, maxLines) {
    const s = String(text == null ? '' : text);
    const unitOf = ch => (/[\u1100-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.55);
    const lines = [];
    let cur = '';
    let curW = 0;
    for (const ch of s) {
      const w = unitOf(ch);
      if (cur && curW + w > maxUnits) {
        lines.push(cur);
        cur = ch;
        curW = w;
        if (lines.length >= maxLines) break;
      } else {
        cur += ch;
        curW += w;
      }
    }
    if (lines.length < maxLines && cur) lines.push(cur);
    if (!lines.length) lines.push('');
    const joined = lines.join('');
    if (joined.length < s.length) {
      lines[lines.length - 1] = lines[lines.length - 1].replace(/.$/, '…');
    }
    return lines;
  }

  function svgTextLines(x, yCenter, lines, fontSize, fill, weight, extraAttrs) {
    const lineH = fontSize + 3;
    const startY = yCenter - ((lines.length - 1) * lineH) / 2 + fontSize * 0.36;
    const tspans = lines
      .map((ln, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : lineH}">${escapeHtml(ln)}</tspan>`)
      .join('');
    return `<text x="${x}" y="${startY.toFixed(1)}" text-anchor="middle" font-size="${fontSize}" font-weight="${weight || 600}" fill="${fill}" ${extraAttrs || ''}>${tspans}</text>`;
  }

  function renderBarChartSvg(rows, opts) {
    const selIdx = opts && opts.selKind === 'item' ? opts.selIndex : -1;
    const W = CHART_VIEW_W;
    if (rows.length > 7) {
      // 数据多时改横向条形，名称在左、数值在右，宽度永远适配屏幕
      const rowH = 30;
      const H = rows.length * rowH + 12;
      const labelW = 78;
      const valueW = 52;
      const barMaxW = W - labelW - valueW - 16;
      const max = Math.max(...rows.map(r => Math.abs(Number(r[1]) || 0)), 1);
      const parts = rows.map((r, i) => {
        const y = 6 + i * rowH;
        const w = Math.max(3, (Math.abs(Number(r[1]) || 0) / max) * barMaxW);
        const label = wrapSvgLabel(r[0], 5.5, 1)[0];
        const sel = i === selIdx;
        return `<g class="md-inline-hit" data-inline-item="${i}">`
          + `<rect x="2" y="${y}" width="${W - 4}" height="${rowH - 2}" rx="9" fill="transparent" ${sel ? 'stroke="#F5A623" stroke-width="2"' : ''}/>`
          + `<text x="${labelW - 6}" y="${y + 16}" text-anchor="end" font-size="12" class="md-chart-label">${escapeHtml(label)}</text>`
          + `<rect x="${labelW}" y="${y + 3}" width="${w.toFixed(1)}" height="17" rx="8.5" fill="${chartColor(i)}"/>`
          + `<text x="${labelW + w + 6}" y="${y + 16}" font-size="12" font-weight="700" class="md-chart-value">${escapeHtml(formatChartValue(r[1]))}</text></g>`;
      });
      return `<svg class="md-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="柱状图">${parts.join('')}</svg>`;
    }
    const H = 212;
    const plotTop = 30;
    const plotBottom = 166;
    const values = rows.map(r => Number(r[1]) || 0);
    const maxV = Math.max(...values, 0);
    const minV = Math.min(...values, 0);
    const range = (maxV - minV) || 1;
    const yOf = v => plotBottom - ((v - minV) / range) * (plotBottom - plotTop);
    const baseY = yOf(0);
    const slot = (W - 16) / rows.length;
    const barW = Math.min(46, slot - 12);
    const parts = [`<line x1="6" y1="${baseY.toFixed(1)}" x2="${W - 6}" y2="${baseY.toFixed(1)}" class="md-chart-axis"/>`];
    rows.forEach((r, i) => {
      const v = Number(r[1]) || 0;
      const cx = 8 + slot * i + slot / 2;
      const x = cx - barW / 2;
      const y = Math.min(yOf(v), baseY);
      const h = Math.max(3, Math.abs(yOf(v) - baseY));
      const valueY = v >= 0 ? y - 6 : y + h + 15;
      const labelLines = wrapSvgLabel(r[0], Math.max(2.2, slot / 12.5), 2);
      const sel = i === selIdx;
      parts.push(`<g class="md-inline-hit" data-inline-item="${i}"><rect x="${(8 + slot * i).toFixed(1)}" y="8" width="${slot.toFixed(1)}" height="${H - 14}" rx="10" fill="transparent" ${sel ? 'stroke="#F5A623" stroke-width="2"' : ''}/>`
        + `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(8, barW / 2)}" fill="${chartColor(i)}"/>`
        + `<text x="${cx.toFixed(1)}" y="${valueY.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" class="md-chart-value">${escapeHtml(formatChartValue(v))}</text>`
        + svgTextLines(cx, plotBottom + 22, labelLines, 12, 'currentColor', 500, 'class="md-chart-label"') + '</g>');
    });
    return `<svg class="md-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="柱状图">${parts.join('')}</svg>`;
  }

  function donutSlicePath(cx, cy, rOut, rIn, a0, a1) {
    const p = (r, a) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M${p(rOut, a0)} A${rOut} ${rOut} 0 ${large} 1 ${p(rOut, a1)} L${p(rIn, a1)} A${rIn} ${rIn} 0 ${large} 0 ${p(rIn, a0)} Z`;
  }

  function renderPieChartHtml(rows, opts) {
    const selIdx = opts && opts.selKind === 'item' ? opts.selIndex : -1;
    const positive = rows.map((r, i) => ({ name: r[0], value: Number(r[1]) || 0, color: chartColor(i), idx: i })).filter(r => r.value > 0);
    const total = positive.reduce((s, r) => s + r.value, 0) || 1;
    const cx = 80;
    const cy = 80;
    const rOut = 72;
    const rIn = 42;
    let slices = '';
    if (positive.length === 1) {
      slices = `<circle class="md-inline-hit" data-inline-item="${positive[0].idx}" cx="${cx}" cy="${cy}" r="${(rOut + rIn) / 2}" fill="none" stroke="${positive[0].color}" stroke-width="${rOut - rIn}"/>` + (positive[0].idx === selIdx ? `<circle cx="${cx}" cy="${cy}" r="${rOut + 3}" fill="none" stroke="#F5A623" stroke-width="2.5" pointer-events="none"/>` : '');
    } else {
      let angle = -Math.PI / 2;
      slices = positive.map(r => {
        const sweep = (r.value / total) * Math.PI * 2;
        const gap = Math.min(0.02, sweep / 4);
        const d = donutSlicePath(cx, cy, rOut, rIn, angle + gap / 2, angle + sweep - gap / 2);
        angle += sweep;
        return `<path class="md-inline-hit" data-inline-item="${r.idx}" d="${d}" fill="${r.color}" ${r.idx === selIdx ? 'stroke="#F5A623" stroke-width="3"' : ''}/>`;
      }).join('');
    }
    const legend = rows.map((row, idx) => ({ name: row[0], value: Number(row[1]) || 0, color: chartColor(idx), idx })).map(r => {
      const pct = r.value > 0 ? Math.round((r.value / total) * 1000) / 10 : 0;
      return `<div class="md-pie-legend-row md-inline-hit${r.idx === selIdx ? ' md-inline-selected-row' : ''}" data-inline-item="${r.idx}"><span class="md-pie-dot" style="background:${r.color}"></span>`
        + `<span class="md-pie-name">${escapeHtml(r.name)}</span>`
        + `<span class="md-pie-val">${escapeHtml(formatChartValue(r.value))}</span>`
        + `<span class="md-pie-pct">${pct}%</span></div>`;
    }).join('');
    return `<div class="md-pie-wrap"><svg class="md-pie-svg" viewBox="0 0 160 160" role="img" aria-label="饼图">${slices}</svg>`
      + `<div class="md-pie-legend">${legend}</div></div>`;
  }

  function buildTreeNodes(nodeRows) {
    const roots = [];
    const stack = [];
    (nodeRows || []).forEach(([text, level], rowIdx) => {
      const node = { text: String(text == null ? '' : text), level, idx: rowIdx, children: [], color: '#F5A623', path: '', descCount: 0 };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);
      stack.push(node);
    });
    // 分支上色：根节点暖黄，其每个子分支一种颜色，后代继承
    const paint = (node, color, path) => {
      node.color = color;
      node.path = path;
      node.children.forEach((child, i) => {
        const childColor = node.level === 0 && roots.length === 1 ? chartColor(i + 1) : color;
        paint(child, childColor, path ? `${path}.${i}` : String(i));
      });
      node.descCount = node.children.reduce((s, c) => s + 1 + c.descCount, 0);
    };
    roots.forEach((root, i) => paint(root, roots.length === 1 ? '#F5A623' : chartColor(i), roots.length === 1 ? '' : String(i)));
    return roots;
  }

  // v1.17.0 树布局：节点宽度按文字实测、子树宽度取「节点宽 vs 子树总宽」较大者，
  // 兄弟间距按实际宽度排，任何情况下不重叠、不溢出；长文字胶囊内最多 2 行+省略号。
  function layoutTreeNodes(nodeRows, opts) {
    const options = opts || {};
    const collapsed = options.collapsed || {};
    const blockKey = options.blockKey || 'form';
    const roots = buildTreeNodes(nodeRows);
    const fontSize = 13;
    const isCollapsed = node => !!collapsed[`${blockKey}:${node.path}`];
    const visibleChildren = node => (isCollapsed(node) ? [] : node.children);
    let visibleCount = 0;
    const measure = node => {
      visibleCount++;
      const units = [...node.text].reduce((s, ch) => s + (/[\u1100-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
      node.w = Math.max(44, Math.min(156, units * fontSize + 26));
      node.lines = wrapSvgLabel(node.text, Math.max(2, (node.w - 16) / fontSize), 2);
      node.h = Math.max(36, node.lines.length * (fontSize + 3) + 16);
      const kids = visibleChildren(node);
      kids.forEach(measure);
      const kidsW = kids.length
        ? kids.reduce((s, c) => s + c.subtreeW, 0) + (kids.length - 1) * 14
        : 0;
      node.subtreeW = Math.max(node.w, kidsW);
      node.collapsed = isCollapsed(node);
    };
    roots.forEach(measure);
    const levelH = {};
    const collectLevel = node => {
      levelH[node.level] = Math.max(levelH[node.level] || 0, node.h);
      visibleChildren(node).forEach(collectLevel);
    };
    roots.forEach(collectLevel);
    const levelTop = {};
    let cursorY = 10;
    Object.keys(levelH).map(Number).sort((a, b) => a - b).forEach(lv => {
      levelTop[lv] = cursorY;
      cursorY += levelH[lv] + 40;
    });
    const height = roots.length ? cursorY - 40 + 12 : 0;
    const rects = [];
    const assign = (node, left) => {
      const kids = visibleChildren(node);
      if (kids.length) {
        const kidsW = kids.reduce((s, c) => s + c.subtreeW, 0) + (kids.length - 1) * 14;
        let childLeft = left + (node.subtreeW - kidsW) / 2;
        kids.forEach(child => {
          assign(child, childLeft);
          childLeft += child.subtreeW + 14;
        });
        node.cx = (kids[0].cx + kids[kids.length - 1].cx) / 2;
        // 父节点不能越出自己的子树范围（与兄弟子树不重叠的保证）
        node.cx = Math.max(left + node.w / 2, Math.min(left + node.subtreeW - node.w / 2, node.cx));
      } else {
        node.cx = left + node.subtreeW / 2;
      }
      node.x = node.cx - node.w / 2;
      node.y = levelTop[node.level] + (levelH[node.level] - node.h) / 2;
      node.cy = node.y + node.h / 2;
      rects.push({ idx: node.idx, x: node.x, y: node.y, w: node.w, h: node.h, level: node.level });
    };
    let rootLeft = 0;
    roots.forEach(root => {
      assign(root, rootLeft);
      rootLeft += root.subtreeW + 18;
    });
    const width = roots.length ? rootLeft - 18 : 0;
    return { roots, width, height, fontSize, visibleCount, rects, isCollapsed, visibleChildren };
  }

  // 节点多/自然宽度过大时的大纲式树：一行一节点、缩进分层、分支色胶囊，
  // 完整文字换行显示，几十个节点也不重叠、不用左右滑；点节点编辑、点圆钮折叠。
  function renderTreeOutlineHtml(layout, opts) {
    const options = opts || {};
    const rows = [];
    const walk = node => {
      const indent = Math.min(node.level, 8) * 18;
      const isRoot = node.level === 0 && layout.roots.length === 1;
      const sel = options.selKind === 'node' && options.selIndex === node.idx;
      const toggle = node.children.length && options.interactive
        ? `<button type="button" class="md-tree-outline-toggle" data-tree-toggle="${escapeHtml(node.path)}" style="background:${node.color}" aria-label="${node.collapsed ? '展开' : '折叠'}">${node.collapsed ? `+${node.descCount}` : '−'}</button>`
        : '';
      rows.push(`<div class="md-tree-outline-row" style="padding-left:${indent}px">`
        + `<span class="md-tree-outline-node md-inline-hit${isRoot ? ' is-root' : ''}${sel ? ' is-selected' : ''}" data-inline-node="${node.idx}" style="--node-color:${node.color}">${escapeHtml(node.text)}</span>`
        + toggle + '</div>');
      layout.visibleChildren(node).forEach(walk);
    };
    layout.roots.forEach(walk);
    return `<div class="md-tree-outline">${rows.join('')}</div>`;
  }

  function renderTreeSvg(nodeRows, opts) {
    const options = opts || {};
    const blockKey = options.blockKey || 'form';
    const layout = layoutTreeNodes(nodeRows, options);
    if (!layout.roots.length) return '';
    // 笔记内：自然宽度超过可读阈值（缩放后字号 < 约 10px）或节点过多 → 大纲式；
    // 全屏查看器传 natural:true，始终按自然大小画放射树，靠捏合缩放观看。
    if (!options.natural && (layout.width > 440 || layout.visibleCount > 26)) {
      return renderTreeOutlineHtml(layout, options);
    }
    const W = Math.max(CHART_VIEW_W, Math.ceil(layout.width) + 8);
    const H = layout.height;
    const offsetX = (W - layout.width) / 2;
    const gradId = `mdTreeRoot-${String(blockKey).replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const paths = [];
    const shapes = [];
    const draw = node => {
      const cx = node.cx + offsetX;
      layout.visibleChildren(node).forEach(child => {
        const childCx = child.cx + offsetX;
        const y0 = node.cy + node.h / 2;
        const y1 = child.cy - child.h / 2;
        paths.push(`<path d="M${cx.toFixed(1)} ${y0.toFixed(1)} C${cx.toFixed(1)} ${(y0 + 22).toFixed(1)}, ${childCx.toFixed(1)} ${(y1 - 22).toFixed(1)}, ${childCx.toFixed(1)} ${y1.toFixed(1)}" fill="none" stroke="${child.color}" stroke-width="2.2" stroke-linecap="round" opacity="0.8"/>`);
        draw(child);
      });
      const x = node.x + offsetX;
      const y = node.y;
      const isRoot = node.level === 0 && layout.roots.length === 1;
      const fill = isRoot ? `url(#${gradId})` : node.color;
      const fillOpacity = isRoot ? 1 : 0.16;
      const nodeSel = options.selKind === 'node' && options.selIndex === node.idx;
      shapes.push(`<g class="md-inline-hit" data-inline-node="${node.idx}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${node.w.toFixed(1)}" height="${node.h}" rx="${Math.min(19, node.h / 2)}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${nodeSel ? '#F5A623' : node.color}" stroke-width="${nodeSel ? 3 : 1.6}"/>`
        + svgTextLines(x + node.w / 2, node.cy, node.lines, layout.fontSize, isRoot ? '#241600' : 'currentColor', isRoot ? 800 : 650, isRoot ? '' : 'class="md-chart-label"') + '</g>');
      if (node.children.length && options.interactive) {
        const bx = Math.min(W - 10, x + node.w - 1);
        const by = y + 1;
        const label = node.collapsed ? `+${node.descCount}` : '−';
        shapes.push(`<g class="md-tree-toggle" data-tree-toggle="${escapeHtml(node.path)}"><circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="10" fill="${node.color}"/><text x="${bx.toFixed(1)}" y="${(by + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#1A1200">${label}</text></g>`);
      }
    };
    layout.roots.forEach(draw);
    return `<svg class="md-chart-svg md-tree-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="树状图">`
      + `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFC65C"/><stop offset="1" stop-color="#F08A00"/></linearGradient></defs>`
      + paths.join('') + shapes.join('') + '</svg>';
  }

  function smoothLinePath(pts) {
    if (pts.length === 1) return `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  }

  function renderLineChartSvg(rows, opts) {
    const options = opts || {};
    const W = CHART_VIEW_W;
    const H = 212;
    const plotLeft = 26;
    const plotRight = W - 26;
    const plotTop = 34;
    const plotBottom = 166;
    const values = rows.map(r => Number(r[1]) || 0);
    let maxV = Math.max(...values);
    let minV = Math.min(...values);
    if (maxV === minV) { maxV += 1; minV -= 1; }
    const pad = (maxV - minV) * 0.12;
    maxV += pad;
    minV -= pad;
    const xOf = i => (rows.length === 1
      ? W / 2
      : plotLeft + (i / (rows.length - 1)) * (plotRight - plotLeft));
    const yOf = v => plotBottom - ((v - minV) / (maxV - minV)) * (plotBottom - plotTop);
    const pts = rows.map((r, i) => [xOf(i), yOf(Number(r[1]) || 0)]);
    const gradId = `mdLineFill-${String(options.blockKey || 'form').replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const parts = [];
    // 横向参考线
    [0.25, 0.55, 0.85].forEach(f => {
      const gy = plotTop + (plotBottom - plotTop) * f;
      parts.push(`<line x1="10" y1="${gy.toFixed(1)}" x2="${W - 10}" y2="${gy.toFixed(1)}" class="md-chart-grid"/>`);
    });
    parts.push(`<line x1="10" y1="${plotBottom}" x2="${W - 10}" y2="${plotBottom}" class="md-chart-axis"/>`);
    if (pts.length > 1) {
      const lineD = smoothLinePath(pts);
      parts.push(`<path d="${lineD} L${pts[pts.length - 1][0].toFixed(1)} ${plotBottom} L${pts[0][0].toFixed(1)} ${plotBottom} Z" fill="url(#${gradId})"/>`);
      parts.push(`<path d="${lineD}" fill="none" stroke="#F5A623" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    const showValue = i => {
      if (rows.length <= 10) return true;
      const v = values[i];
      return i === 0 || i === rows.length - 1 || v === Math.max(...values) || v === Math.min(...values);
    };
    const labelStep = Math.max(1, Math.ceil(rows.length / 7));
    rows.forEach((r, i) => {
      const [cx, cy] = pts[i];
      const selPt = options.selKind === 'item' && options.selIndex === i;
      parts.push(`<g class="md-inline-hit" data-inline-item="${i}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="17" fill="transparent"/>`
        + (selPt ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10" fill="none" stroke="#F5A623" stroke-width="2.5"/>` : '')
        + `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rows.length > 24 ? 3 : 4.5}" class="md-line-dot"/></g>`);
      if (showValue(i)) {
        const vy = cy - 11 < 12 ? cy + 20 : cy - 11;
        parts.push(`<text x="${cx.toFixed(1)}" y="${vy.toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" class="md-chart-value">${escapeHtml(formatChartValue(r[1]))}</text>`);
      }
      if (i % labelStep === 0 || i === rows.length - 1) {
        const slot = rows.length > 1 ? (plotRight - plotLeft) / Math.max(1, Math.ceil(rows.length / labelStep)) : W;
        const label = wrapSvgLabel(r[0], Math.max(2.2, slot / 12), 1)[0];
        const anchor = i === 0 && rows.length > 1 ? 'start' : i === rows.length - 1 && rows.length > 1 ? 'end' : 'middle';
        const lx = anchor === 'start' ? Math.max(2, cx - 4) : anchor === 'end' ? Math.min(W - 2, cx + 4) : cx;
        parts.push(`<text x="${lx.toFixed(1)}" y="${plotBottom + 22}" text-anchor="${anchor}" font-size="11.5" class="md-chart-label">${escapeHtml(label)}</text>`);
      }
    });
    return `<svg class="md-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="折线图">`
      + `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5A623" stop-opacity="0.32"/><stop offset="1" stop-color="#F5A623" stop-opacity="0.02"/></linearGradient></defs>`
      + parts.join('') + '</svg>';
  }

  function renderHeatmapHtml(parsed, opts) {
    const options = opts || {};
    const dim = daysInMonth(parsed.year, parsed.month);
    const firstOffset = (new Date(parsed.year, parsed.month - 1, 1).getDay() + 6) % 7; // 周一为首列
    const now = new Date();
    const isCurrentMonth = now.getFullYear() === parsed.year && now.getMonth() + 1 === parsed.month;
    const today = isCurrentMonth ? now.getDate() : -1;
    const st = heatmapStats(parsed);
    const cells = [];
    ['一', '二', '三', '四', '五', '六', '日'].forEach(w => {
      cells.push(`<div class="md-heat-weekday">${w}</div>`);
    });
    for (let i = 0; i < firstOffset; i++) cells.push('<div class="md-heat-cell md-heat-blank"></div>');
    for (let d = 1; d <= dim; d++) {
      const level = parsed.days[d] || 0;
      const cls = `md-heat-cell md-heat-l${level}${d === today ? ' md-heat-today' : ''}`;
      if (options.dayAttr) {
        cells.push(`<button type="button" class="${cls}" ${options.dayAttr}="${d}" aria-label="${d}日 强度${level}">${d}</button>`);
      } else {
        cells.push(`<div class="${cls}">${d}</div>`);
      }
    }
    const summary = `${parsed.year}年${parsed.month}月 · 打卡 ${st.count} 天 · 最长连续 ${st.longest} 天`
      + (isCurrentMonth && st.current > 0 ? ` · 当前连续 ${st.current} 天` : '');
    const monthNav = options.inlineSelected
      ? `<div class="md-heat-monthnav"><button type="button" class="md-inline-mini" data-inline-act="heat-prev" aria-label="上个月">‹</button><span>${parsed.year}年${parsed.month}月</span><button type="button" class="md-inline-mini" data-inline-act="heat-next" aria-label="下个月">›</button></div>`
      : '';
    return monthNav + `<div class="md-heat-summary">${escapeHtml(summary)}</div>`
      + `<div class="md-heat-grid">${cells.join('')}</div>`
      + '<div class="md-heat-legend"><span>少</span>'
      + '<span class="md-heat-swatch md-heat-l0"></span><span class="md-heat-swatch md-heat-l1"></span>'
      + '<span class="md-heat-swatch md-heat-l2"></span><span class="md-heat-swatch md-heat-l3"></span>'
      + '<span>多</span></div>';
  }

  function renderTimelineHtml(parsed, opts) {
    const selIdx = opts && opts.selKind === 'event' ? opts.selIndex : -1;
    const items = parsed.events.map((ev, i) => {
      if (i === selIdx) {
        return `<div class="md-timeline-item md-inline-selected-item" data-inline-event="${i}">
        <div class="md-timeline-date"><input class="md-inline-input md-inline-date" data-inline-field="tl-date" type="date" value="${escapeHtml(/^\d{4}-\d{2}-\d{2}$/.test(ev[0]) ? ev[0] : '')}"></div>
        <div class="md-timeline-dot"></div>
        <div class="md-timeline-body">
          <input class="md-inline-input" data-inline-field="tl-title" value="${escapeHtml(ev[1])}" placeholder="事件标题" autocomplete="off">
          <input class="md-inline-input" data-inline-field="tl-note" value="${escapeHtml(ev[2] || '')}" placeholder="备注（可不填）" autocomplete="off">
          <div class="md-inline-btnrow">
            <button type="button" class="md-inline-btn" data-inline-act="tl-up">↑ 上移</button>
            <button type="button" class="md-inline-btn" data-inline-act="tl-down">↓ 下移</button>
            <button type="button" class="md-inline-btn danger" data-inline-act="tl-del">删除</button>
          </div>
        </div>
      </div>`;
      }
      return `<div class="md-timeline-item md-inline-hit" data-inline-event="${i}">
        <div class="md-timeline-date">${escapeHtml(ev[0])}</div>
        <div class="md-timeline-dot"></div>
        <div class="md-timeline-body">
          <div class="md-timeline-title">${escapeHtml(ev[1])}</div>
          ${ev[2] ? `<div class="md-timeline-note">${escapeHtml(ev[2])}</div>` : ''}
        </div>
      </div>`;
    }).join('');
    return `<div class="md-timeline">${items}</div>`
      + '<button type="button" class="md-inline-add-end" data-inline-act="tl-add">＋ 添加事件</button>';
  }

  function renderQuadrantHtml(parsed, opts) {
    const selIdx = opts && opts.selKind === 'quad' ? opts.selIndex : -1;
    const cells = QUADRANT_DISPLAY_ORDER.map(qi => {
      const entries = parsed.items.map((it, idx) => ({ it, idx })).filter(e => e.it[1] === qi);
      const pills = entries.length
        ? entries.map(e => `<button type="button" class="md-quad-pill md-inline-hit${e.idx === selIdx ? ' md-inline-selected-pill' : ''}" data-inline-quad-item="${e.idx}">${escapeHtml(e.it[0])}</button>`).join('')
        : '<span class="md-quad-empty">暂无事项</span>';
      return `<div class="md-quad-cell md-quad-q${qi}">
        <div class="md-quad-label" style="color:${QUADRANT_COLORS[qi]}">${QUADRANT_LABELS[qi]}<button type="button" class="md-quad-add" data-inline-act="quad-add" data-quad="${qi}" aria-label="在此象限添加事项">＋</button></div>
        <div class="md-quad-pills">${pills}</div>
      </div>`;
    }).join('');
    return `<div class="md-quad-grid">${cells}</div>`;
  }

  function renderChartInnerHtml(parsed, opts) {
    const options = opts || {};
    const titleHtml = parsed.title
      ? `<div class="md-chart-title md-inline-hit" data-inline-title="1">${escapeHtml(parsed.title)}</div>`
      : '';
    let body = '';
    if (parsed.kind === 'tree') body = renderTreeSvg(parsed.nodes, options);
    else if (parsed.type === 'pie') body = renderPieChartHtml(parsed.rows, options);
    else if (parsed.type === 'line') body = renderLineChartSvg(parsed.rows, options);
    else if (parsed.type === 'heatmap') body = renderHeatmapHtml(parsed, options.interactive ? { dayAttr: 'data-heat-day', inlineSelected: !!options.inlineSelected } : {});
    else if (parsed.type === 'timeline') body = renderTimelineHtml(parsed, options);
    else if (parsed.type === 'quadrant') body = renderQuadrantHtml(parsed, options);
    else body = renderBarChartSvg(parsed.rows, options);
    return titleHtml + body;
  }

  // v1.17.0 图表全屏查看入口（右上角放大图标）
  function chartExpandBtnHtml(extraClass) {
    return `<button type="button" class="md-chart-expand-btn${extraClass ? ` ${extraClass}` : ''}" data-chart-expand="1" aria-label="全屏查看图表">⛶</button>`;
  }

  function renderChartBlockHtml(parsed, start, end) {
    const collapsed = ui.chartCollapsed || {};
    const sel = inlineSelFor(start);
    const addBtn = ['bar', 'pie', 'line'].includes(parsed.type)
      ? '<button type="button" class="md-inline-add-corner" data-inline-act="rows-add" aria-label="添加一项">＋</button>'
      : '';
    return `<div class="md-chart-block md-copy-block${sel ? ' md-inline-active' : ''}" data-chart-block="1" data-raw-start="${start}" data-raw-end="${end}" aria-label="图表，点元素直接修改">`
      + chartExpandBtnHtml(addBtn ? 'with-corner' : '')
      + addBtn
      + renderChartInnerHtml(parsed, {
        interactive: true, collapsed, blockKey: `L${start}`,
        selKind: sel ? sel.kind : null, selIndex: sel ? sel.index : -1,
        inlineSelected: !!sel
      })
      + inlineStripHtml(parsed, start)
      + '</div>';
  }

  function insertChartAtCursor(blockText) {
    const ta = $('editorBody');
    const text = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const tail = !after || after.startsWith('\n\n') ? (after ? '' : '\n') : after.startsWith('\n') ? '\n' : '\n\n';
    const inserted = `${lead}${blockText}${tail}`;
    applyEditorBodyEdit(before + inserted + after, before.length + lead.length + blockText.length);
  }

  function replaceChartBlockLines(start, end, blockText) {
    const ta = $('editorBody');
    const lines = ta.value.split(/\r?\n/);
    if (start < 0 || end < start || start >= lines.length) return false;
    const replacement = blockText == null ? [] : blockText.split('\n');
    lines.splice(start, end - start + 1, ...replacement);
    if (blockText == null) {
      // 删除后避免留下连续空行
      if (start > 0 && start < lines.length && !lines[start - 1].trim() && !lines[start].trim()) {
        lines.splice(start, 1);
      }
    }
    const next = lines.join('\n');
    const cursorLine = Math.min(start + replacement.length, lines.length - 1);
    let cursor = 0;
    for (let i = 0; i < cursorLine; i++) cursor += lines[i].length + 1;
    applyEditorBodyEdit(next, cursor);
    if (isWysiwygMode()) renderWysiwygEditor(true);
    return true;
  }

  // ===== v1.14.0 图上直接编辑：点选图上元素，就地修改，不进表单界面 =====
  function inlineSelFor(start) {
    return ui.inlineSel && ui.inlineSel.start === start ? ui.inlineSel : null;
  }

  function clearInlineSel() {
    ui.inlineSel = null;
    ui.inlineFocusField = null;
    ui.inlineFlashEditing = false;
  }

  function selectInline(start, kind, index, focusField) {
    ui.inlineSel = { start, kind: kind || 'chart', index: index == null ? -1 : index, deleteArmed: null };
    ui.inlineFocusField = focusField || null;
  }

  // ---- 纯操作函数（可单测）：输入不被修改，返回新数据与新选中下标 ----
  function treeSubtreeEnd(nodes, idx) {
    let end = idx + 1;
    while (end < nodes.length && nodes[end][1] > nodes[idx][1]) end++;
    return end;
  }

  function inlineTreeAddChild(nodes, idx) {
    const next = nodes.map(n => [n[0], n[1]]);
    const at = treeSubtreeEnd(next, idx);
    next.splice(at, 0, ['新节点', next[idx][1] + 1]);
    return { nodes: next, selIndex: at };
  }

  function inlineTreeAddSibling(nodes, idx) {
    const next = nodes.map(n => [n[0], n[1]]);
    const at = treeSubtreeEnd(next, idx);
    next.splice(at, 0, ['新节点', next[idx][1]]);
    return { nodes: next, selIndex: at };
  }

  function inlineTreeDelete(nodes, idx) {
    const next = nodes.map(n => [n[0], n[1]]);
    const end = treeSubtreeEnd(next, idx);
    next.splice(idx, end - idx);
    return { nodes: next, selIndex: Math.max(0, Math.min(idx, next.length - 1)) };
  }

  function inlineTreeRename(nodes, idx, name) {
    const next = nodes.map(n => [n[0], n[1]]);
    if (next[idx]) next[idx][0] = String(name || '').trim() || '新节点';
    return { nodes: next, selIndex: idx };
  }

  function inlineRowsAdd(rows) {
    const next = rows.map(r => [r[0], r[1]]);
    next.push([`分类${next.length + 1}`, 20]);
    return { rows: next, selIndex: next.length - 1 };
  }

  function inlineRowsDelete(rows, idx) {
    const next = rows.map(r => [r[0], r[1]]);
    next.splice(idx, 1);
    return { rows: next, selIndex: Math.max(0, Math.min(idx, next.length - 1)) };
  }

  function inlineRowsUpdate(rows, idx, name, value, type) {
    const next = rows.map(r => [r[0], r[1]]);
    if (!next[idx]) return { rows: next, selIndex: idx, ok: false };
    const num = Number(value);
    if (!Number.isFinite(num)) return { rows: next, selIndex: idx, ok: false };
    next[idx][0] = String(name || '').trim() || `分类${idx + 1}`;
    next[idx][1] = type === 'pie' ? Math.max(0, num) : num;
    return { rows: next, selIndex: idx, ok: true };
  }

  function inlineSwitchRowsType(rows, nextType) {
    let next = rows.map(r => [r[0], Number(r[1]) || 0]);
    if (nextType === 'pie') {
      next = next.map(r => [r[0], Math.max(0, r[1])]);
      if (!next.some(r => r[1] > 0)) next = next.map((r, i) => [r[0], [100, 60, 30][i] || 20]);
    }
    return next;
  }

  function inlineTimelineAdd(events, todayStr) {
    const next = events.map(ev => [ev[0], ev[1], ev[2] || '']);
    next.push([todayStr, '新事件', '']);
    return { events: next, selIndex: next.length - 1 };
  }

  function inlineTimelineUpdate(events, idx, date, title, note, todayStr) {
    const next = events.map(ev => [ev[0], ev[1], ev[2] || '']);
    if (next[idx]) {
      next[idx] = [String(date || '').trim() || todayStr, String(title || '').trim() || '新事件', String(note || '').trim()];
    }
    return { events: next, selIndex: idx };
  }

  function inlineTimelineDelete(events, idx) {
    const next = events.map(ev => [ev[0], ev[1], ev[2] || '']);
    next.splice(idx, 1);
    return { events: next, selIndex: Math.max(0, Math.min(idx, next.length - 1)) };
  }

  function inlineTimelineMove(events, idx, delta) {
    const next = events.map(ev => [ev[0], ev[1], ev[2] || '']);
    const to = idx + delta;
    if (to < 0 || to >= next.length) return { events: next, selIndex: idx };
    [next[idx], next[to]] = [next[to], next[idx]];
    return { events: next, selIndex: to };
  }

  function inlineQuadrantAdd(items, qi) {
    const next = items.map(it => [it[0], it[1]]);
    next.push(['新事项', Math.max(0, Math.min(3, qi || 0))]);
    return { items: next, selIndex: next.length - 1 };
  }

  function inlineQuadrantMove(items, idx, qi) {
    const next = items.map(it => [it[0], it[1]]);
    if (next[idx]) next[idx][1] = Math.max(0, Math.min(3, qi));
    return { items: next, selIndex: idx };
  }

  function inlineQuadrantDelete(items, idx) {
    const next = items.map(it => [it[0], it[1]]);
    next.splice(idx, 1);
    return { items: next, selIndex: Math.max(0, Math.min(idx, next.length - 1)) };
  }

  function inlineQuadrantRename(items, idx, name) {
    const next = items.map(it => [it[0], it[1]]);
    if (next[idx]) next[idx][0] = String(name || '').trim() || '新事项';
    return { items: next, selIndex: idx };
  }

  function inlineFlashAdd(cards) {
    const next = cards.map(c => [c[0], c[1]]);
    next.push(['新问题', '新答案']);
    return { cards: next, selIndex: next.length - 1 };
  }

  function inlineFlashEdit(cards, idx, front, back) {
    const next = cards.map(c => [c[0], c[1]]);
    if (next[idx]) {
      next[idx] = [String(front == null ? next[idx][0] : front).trim() || '新问题',
        String(back == null ? next[idx][1] : back).trim()];
    }
    return { cards: next, selIndex: idx };
  }

  function inlineFlashDelete(cards, idx) {
    const next = cards.map(c => [c[0], c[1]]);
    next.splice(idx, 1);
    return { cards: next, selIndex: Math.max(0, Math.min(idx, next.length - 1)) };
  }

  function inlineHeatShiftMonth(year, month, delta, days) {
    let y = year;
    let m = month + delta;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    const dim = daysInMonth(y, m);
    const nextDays = {};
    Object.keys(days || {}).forEach(k => {
      const d = Number(k);
      if (d >= 1 && d <= dim && days[k] > 0) nextDays[d] = Math.min(3, days[k]);
    });
    return { year: y, month: m, days: nextDays };
  }

  function draftFromParsed(parsed) {
    if (parsed.kind === 'tree') return { type: 'tree', title: parsed.title || '', treeRows: parsed.nodes.map(n => [n[0], n[1]]) };
    if (parsed.kind === 'flashcard') return { type: 'flashcard', title: parsed.title || '', cards: parsed.cards.map(c => [c[0], c[1]]) };
    if (parsed.type === 'heatmap') {
      return { type: 'heatmap', title: parsed.title || '', heatYearMonth: `${parsed.year}-${String(parsed.month).padStart(2, '0')}`, heatDays: { ...parsed.days } };
    }
    if (parsed.type === 'timeline') return { type: 'timeline', title: parsed.title || '', timelineRows: parsed.events.map(ev => [ev[0], ev[1], ev[2] || '']) };
    if (parsed.type === 'quadrant') return { type: 'quadrant', title: parsed.title || '', quadrantRows: parsed.items.map(it => [it[0], it[1]]) };
    return { type: parsed.type, title: parsed.title || '', rows: parsed.rows.map(r => [r[0], r[1]]) };
  }

  function serializeInlineDraft(draft) {
    return draft.type === 'flashcard' ? serializeFlashcardBlock(draft) : serializeChartBlock(draft);
  }

  function parsedFromBlockEl(blockEl) {
    const start = Number(blockEl.getAttribute('data-raw-start'));
    const end = Number(blockEl.getAttribute('data-raw-end'));
    const lines = $('editorBody').value.split(/\r?\n/);
    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end >= lines.length) return null;
    const fence = (lines[start] || '').trim().match(/^```\s*([A-Za-z]+)?/);
    const lang = fence ? fence[1] : '';
    const parsed = parseChartBlock(lang, lines.slice(start + 1, end))
      || parseFlashcardBlock(lang, lines.slice(start + 1, end));
    return parsed ? { parsed, start, end } : null;
  }

  function commitInlineDraft(start, end, draft, nextSel, focusField) {
    if (nextSel) ui.inlineSel = { deleteArmed: null, ...nextSel, start };
    ui.inlineFocusField = focusField || null;
    replaceChartBlockLines(start, end, serializeInlineDraft(draft));
  }

  function deleteInlineBlock(start, end, label) {
    clearInlineSel();
    if (replaceChartBlockLines(start, end, null)) showToast(`已删除${label || '图表'}（可撤销）`);
  }

  // 把图内输入框当前值读回 draft（点按钮前先合并，避免丢字）
  function applyInlineInputs(blockEl, draft, sel) {
    if (!blockEl) return draft;
    const q = f => blockEl.querySelector(`[data-inline-field="${f}"]`);
    const titleInp = q('title');
    if (titleInp) draft.title = titleInp.value.trim();
    if (draft.rows && sel && sel.kind === 'item' && draft.rows[sel.index]) {
      const nameInp = q('name');
      const valInp = q('value');
      const r = inlineRowsUpdate(draft.rows, sel.index,
        nameInp ? nameInp.value : draft.rows[sel.index][0],
        valInp ? valInp.value : draft.rows[sel.index][1], draft.type);
      if (r.ok) draft.rows = r.rows;
    }
    if (draft.treeRows && sel && sel.kind === 'node') {
      const inp = q('tree-name');
      if (inp) draft.treeRows = inlineTreeRename(draft.treeRows, sel.index, inp.value).nodes;
    }
    if (draft.timelineRows && sel && sel.kind === 'event') {
      const d = q('tl-date');
      const t = q('tl-title');
      const n = q('tl-note');
      if (d || t || n) {
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        draft.timelineRows = inlineTimelineUpdate(draft.timelineRows, sel.index,
          d ? d.value : draft.timelineRows[sel.index][0],
          t ? t.value : draft.timelineRows[sel.index][1],
          n ? n.value : draft.timelineRows[sel.index][2], todayStr).events;
      }
    }
    if (draft.quadrantRows && sel && sel.kind === 'quad') {
      const inp = q('quad-name');
      if (inp) draft.quadrantRows = inlineQuadrantRename(draft.quadrantRows, sel.index, inp.value).items;
    }
    if (draft.cards && sel && sel.kind === 'card') {
      const front = q('flash-front');
      const back = q('flash-back');
      if (front || back) {
        draft.cards = inlineFlashEdit(draft.cards, sel.index,
          front ? front.value : null, back ? back.value : null).cards;
      }
    }
    return draft;
  }

  function inlineStripHtml(parsed, start) {
    const sel = inlineSelFor(start);
    if (!sel) return '';
    const armed = sel.deleteArmed === 'chart';
    const delChartBtn = `<button type="button" class="md-inline-btn danger" data-inline-act="delete-chart">${armed ? '确认删除整图？' : '删除整图'}</button>`;
    const doneBtn = '<button type="button" class="md-inline-btn md-inline-done" data-inline-act="done" aria-label="完成编辑">✓</button>';
    const titleRow = `<div class="md-inline-row"><input class="md-inline-input" data-inline-field="title" value="${escapeHtml(parsed.title || '')}" placeholder="图表标题（可不填）" autocomplete="off">${doneBtn}</div>`;
    let body = '';
    if (parsed.kind === 'tree') {
      if (sel.kind === 'node' && parsed.nodes[sel.index]) {
        const roots = buildTreeNodes(parsed.nodes);
        let nodePath = '';
        const findPath = node => {
          if (node.idx === sel.index) nodePath = node.path;
          node.children.forEach(findPath);
        };
        roots.forEach(findPath);
        const collapsed = !!(ui.chartCollapsed || {})[`L${start}:${nodePath}`];
        const hasKids = sel.index + 1 < parsed.nodes.length && parsed.nodes[sel.index + 1][1] > parsed.nodes[sel.index][1];
        body = `<div class="md-inline-row"><input class="md-inline-input" data-inline-field="tree-name" value="${escapeHtml(parsed.nodes[sel.index][0])}" placeholder="节点名称" autocomplete="off">${doneBtn}</div>`
          + '<div class="md-inline-btnrow">'
          + '<button type="button" class="md-inline-btn" data-inline-act="tree-child">＋子节点</button>'
          + '<button type="button" class="md-inline-btn" data-inline-act="tree-sibling">＋同级</button>'
          + (hasKids ? `<button type="button" class="md-inline-btn" data-inline-act="tree-toggle">${collapsed ? '展开' : '折叠'}</button>` : '')
          + `<button type="button" class="md-inline-btn danger" data-inline-act="tree-del">${sel.deleteArmed === 'node' ? '确认删除？' : '删除节点'}</button>`
          + '</div>';
      } else {
        body = titleRow + '<div class="md-inline-btnrow"><span class="md-inline-hint">点节点直接改名、加子节点</span>' + delChartBtn + '</div>';
      }
    } else if (parsed.type === 'heatmap') {
      body = titleRow + '<div class="md-inline-btnrow"><span class="md-inline-hint">点日期格子打卡，‹ › 换月份</span>' + delChartBtn + '</div>';
    } else if (parsed.type === 'timeline') {
      body = titleRow + '<div class="md-inline-btnrow"><button type="button" class="md-inline-btn" data-inline-act="tl-add">＋添加事件</button>' + delChartBtn + '</div>';
    } else if (parsed.type === 'quadrant') {
      if (sel.kind === 'quad' && parsed.items[sel.index]) {
        const moveBtns = QUADRANT_LABELS.map((label, qi) =>
          `<button type="button" class="md-inline-btn md-inline-quad-move${qi === parsed.items[sel.index][1] ? ' active' : ''}" data-inline-act="quad-move" data-quad="${qi}" style="--quad-color:${QUADRANT_COLORS[qi]}">${label}</button>`).join('');
        body = `<div class="md-inline-row"><input class="md-inline-input" data-inline-field="quad-name" value="${escapeHtml(parsed.items[sel.index][0])}" placeholder="事项名称" autocomplete="off">${doneBtn}</div>`
          + `<div class="md-inline-btnrow md-inline-quad-moves">${moveBtns}</div>`
          + '<div class="md-inline-btnrow"><button type="button" class="md-inline-btn danger" data-inline-act="quad-del">删除事项</button>' + delChartBtn + '</div>';
      } else {
        body = titleRow + '<div class="md-inline-btnrow"><span class="md-inline-hint">点事项改名或移动象限，＋ 添加</span>' + delChartBtn + '</div>';
      }
    } else {
      // 柱状 / 饼图 / 折线
      const typeSeg = ['bar', 'pie', 'line'].map(t =>
        `<button type="button" class="md-inline-type-btn${parsed.type === t ? ' active' : ''}" data-inline-act="switch-type" data-type="${t}">${{ bar: '柱状', pie: '饼图', line: '折线' }[t]}</button>`).join('');
      if (sel.kind === 'item' && parsed.rows[sel.index]) {
        body = `<div class="md-inline-row">
            <input class="md-inline-input" data-inline-field="name" value="${escapeHtml(parsed.rows[sel.index][0])}" placeholder="名称" autocomplete="off">
            <button type="button" class="md-inline-step" data-inline-act="value-dec" aria-label="减小数值">−</button>
            <input class="md-inline-input md-inline-value" data-inline-field="value" type="number" inputmode="decimal" value="${escapeHtml(formatChartValue(parsed.rows[sel.index][1]))}" placeholder="数值">
            <button type="button" class="md-inline-step" data-inline-act="value-inc" aria-label="增大数值">＋</button>
            ${doneBtn}
          </div>`
          + `<div class="md-inline-btnrow"><span class="md-inline-typeseg">${typeSeg}</span>`
          + '<button type="button" class="md-inline-btn" data-inline-act="rows-add">＋添加一项</button>'
          + `<button type="button" class="md-inline-btn danger" data-inline-act="rows-del">${sel.deleteArmed === 'item' ? '确认删除整图？' : '删除此项'}</button>`
          + '</div>';
      } else {
        body = titleRow
          + `<div class="md-inline-btnrow"><span class="md-inline-typeseg">${typeSeg}</span>`
          + '<button type="button" class="md-inline-btn" data-inline-act="rows-add">＋添加一项</button>' + delChartBtn + '</div>';
      }
    }
    return `<div class="md-inline-strip">${body}</div>`;
  }

  function handleInlineAct(blockEl, act, target) {
    const ctx = parsedFromBlockEl(blockEl);
    if (!ctx) return;
    const { parsed, start, end } = ctx;
    const sel = inlineSelFor(start) || { start, kind: 'chart', index: -1 };
    const draft = applyInlineInputs(blockEl, draftFromParsed(parsed), sel);
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const commit = (nextSel, focusField) => commitInlineDraft(start, end, draft, nextSel, focusField);

    if (act === 'done') {
      // 先把输入框的值落盘，再收起编辑条
      const before = serializeInlineDraft(draftFromParsed(parsed));
      if (serializeInlineDraft(draft) !== before) commit(null);
      clearInlineSel();
      if (isWysiwygMode()) renderWysiwygEditor(true);
      return;
    }
    if (act === 'delete-chart') {
      if (sel.deleteArmed !== 'chart') {
        ui.inlineSel = { ...sel, deleteArmed: 'chart' };
        if (isWysiwygMode()) renderWysiwygEditor(true);
        return;
      }
      deleteInlineBlock(start, end, parsed.kind === 'flashcard' ? '闪卡' : '图表');
      return;
    }
    if (act === 'rows-add') {
      const r = inlineRowsAdd(draft.rows);
      draft.rows = r.rows;
      commit({ kind: 'item', index: r.selIndex }, 'name');
    } else if (act === 'rows-del') {
      if (draft.rows.length <= 1) {
        if (sel.deleteArmed !== 'item') {
          ui.inlineSel = { ...sel, deleteArmed: 'item' };
          if (isWysiwygMode()) renderWysiwygEditor(true);
          return;
        }
        deleteInlineBlock(start, end, '图表');
        return;
      }
      const r = inlineRowsDelete(draft.rows, sel.index);
      draft.rows = r.rows;
      if (draft.type === 'pie' && !draft.rows.some(x => x[1] > 0)) draft.rows[0][1] = 10;
      commit({ kind: 'item', index: r.selIndex });
    } else if (act === 'value-inc' || act === 'value-dec') {
      const cur = Number(draft.rows[sel.index][1]) || 0;
      const step = Math.abs(cur) >= 100 ? 10 : 1;
      const r = inlineRowsUpdate(draft.rows, sel.index, draft.rows[sel.index][0],
        cur + (act === 'value-inc' ? step : -step), draft.type);
      if (r.ok) {
        draft.rows = r.rows;
        commit({ kind: 'item', index: sel.index });
      }
    } else if (act === 'switch-type') {
      const nextType = target.getAttribute('data-type');
      if (nextType && nextType !== draft.type) {
        draft.type = nextType;
        draft.rows = inlineSwitchRowsType(draft.rows, nextType);
        commit({ kind: sel.kind === 'item' ? 'item' : 'chart', index: sel.index });
      }
    } else if (act === 'tree-child' || act === 'tree-sibling') {
      const r = act === 'tree-child'
        ? inlineTreeAddChild(draft.treeRows, sel.index)
        : inlineTreeAddSibling(draft.treeRows, sel.index);
      draft.treeRows = r.nodes;
      commit({ kind: 'node', index: r.selIndex }, 'tree-name');
    } else if (act === 'tree-del') {
      const r = inlineTreeDelete(draft.treeRows, sel.index);
      if (!r.nodes.length) {
        if (sel.deleteArmed !== 'node') {
          ui.inlineSel = { ...sel, deleteArmed: 'node' };
          if (isWysiwygMode()) renderWysiwygEditor(true);
          return;
        }
        deleteInlineBlock(start, end, '树状图');
        return;
      }
      draft.treeRows = r.nodes;
      commit({ kind: 'node', index: r.selIndex });
    } else if (act === 'tree-toggle') {
      const roots = buildTreeNodes(parsed.nodes);
      let nodePath = '';
      const findPath = node => {
        if (node.idx === sel.index) nodePath = node.path;
        node.children.forEach(findPath);
      };
      roots.forEach(findPath);
      const key = `L${start}:${nodePath}`;
      ui.chartCollapsed[key] = !ui.chartCollapsed[key];
      if (isWysiwygMode()) renderWysiwygEditor(true);
    } else if (act === 'heat-prev' || act === 'heat-next') {
      const shifted = inlineHeatShiftMonth(parsed.year, parsed.month, act === 'heat-prev' ? -1 : 1, parsed.days);
      draft.heatYearMonth = `${shifted.year}-${String(shifted.month).padStart(2, '0')}`;
      draft.heatDays = shifted.days;
      commit({ kind: 'chart', index: -1 });
    } else if (act === 'tl-add') {
      const r = inlineTimelineAdd(draft.timelineRows, todayStr);
      draft.timelineRows = r.events;
      commit({ kind: 'event', index: r.selIndex }, 'tl-title');
    } else if (act === 'tl-del') {
      if (draft.timelineRows.length <= 1) {
        deleteInlineBlock(start, end, '时间轴');
        return;
      }
      const r = inlineTimelineDelete(draft.timelineRows, sel.index);
      draft.timelineRows = r.events;
      commit({ kind: 'event', index: r.selIndex });
    } else if (act === 'tl-up' || act === 'tl-down') {
      const r = inlineTimelineMove(draft.timelineRows, sel.index, act === 'tl-up' ? -1 : 1);
      draft.timelineRows = r.events;
      commit({ kind: 'event', index: r.selIndex });
    } else if (act === 'quad-add') {
      const r = inlineQuadrantAdd(draft.quadrantRows, Number(target.getAttribute('data-quad')) || 0);
      draft.quadrantRows = r.items;
      commit({ kind: 'quad', index: r.selIndex }, 'quad-name');
    } else if (act === 'quad-move') {
      const r = inlineQuadrantMove(draft.quadrantRows, sel.index, Number(target.getAttribute('data-quad')) || 0);
      draft.quadrantRows = r.items;
      commit({ kind: 'quad', index: r.selIndex });
    } else if (act === 'quad-del') {
      const r = inlineQuadrantDelete(draft.quadrantRows, sel.index);
      draft.quadrantRows = r.items;
      commit(r.items.length ? { kind: 'quad', index: r.selIndex } : { kind: 'chart', index: -1 });
    }
  }

  function commitInlineInput(blockEl) {
    const ctx = parsedFromBlockEl(blockEl);
    if (!ctx) return;
    const sel = inlineSelFor(ctx.start);
    if (!sel) return;
    const draft = applyInlineInputs(blockEl, draftFromParsed(ctx.parsed), sel);
    if (serializeInlineDraft(draft) === serializeInlineDraft(draftFromParsed(ctx.parsed))) return;
    commitInlineDraft(ctx.start, ctx.end, draft, { kind: sel.kind, index: sel.index });
  }

  function defaultChartDraft(type) {
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (type === 'tree') return { type, title: '', treeRows: [['主题', 0], ['分支一', 1], ['分支二', 1]] };
    if (type === 'heatmap') return { type, title: '每日打卡', heatYearMonth: todayStr.slice(0, 7), heatDays: { [now.getDate()]: 2 } };
    if (type === 'timeline') return { type, title: '', timelineRows: [[todayStr, '新事件', '']] };
    if (type === 'quadrant') return { type, title: '', quadrantRows: [['待办事项', 0], ['长期目标', 1], ['临时事务', 2], ['可有可无', 3]] };
    return { type, title: '', rows: [['分类一', 100], ['分类二', 60], ['分类三', 30]] };
  }

  function insertDefaultChart(type) {
    const draft = defaultChartDraft(type);
    const blockText = serializeChartBlock(draft);
    if (!isWysiwygMode()) {
      insertChartAtCursor(blockText);
      $('editorBody').focus();
      showToast('已插入图表，切回所见即所得可直接在图上修改');
      return;
    }
    insertWysBlock(blockText);
    const segs = segmentNoteBlocks($('editorBody').value);
    const seg = segs[ui.wysSelectedIdx];
    if (seg) {
      const selKind = type === 'tree' ? 'node' : type === 'timeline' ? 'event' : type === 'quadrant' ? 'quad'
        : type === 'heatmap' ? 'chart' : 'item';
      const focusField = type === 'tree' ? 'tree-name' : type === 'timeline' ? 'tl-title'
        : type === 'quadrant' ? 'quad-name' : type === 'heatmap' ? null : 'name';
      selectInline(seg.startLine, selKind, selKind === 'chart' ? -1 : 0, focusField);
      renderWysiwygEditor(true);
    }
  }

  // 插入新图表：只选类型，默认图直接落进笔记并在图上编辑（不再填表）
  function openInsertChartEditor() {
    if (ui.editorPreviewMode) return;
    commitWysEdit();
    const types = [['bar', '柱状图'], ['pie', '饼图'], ['line', '折线图'], ['tree', '树状图'],
      ['heatmap', '热力图'], ['timeline', '时间轴'], ['quadrant', '四象限']];
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">插入图表</h3>
          <button class="pill-action-btn" id="chartPickCancel">取消</button>
        </div>
        <p class="dialog-msg" style="margin:0">选一种，图会直接出现在笔记里，点图上的元素就能改。</p>
        <div class="md-inline-pick-grid">
          ${types.map(([t, label]) => `<button type="button" class="md-inline-pick-btn" data-insert-chart-type="${t}">${label}</button>`).join('')}
        </div>
      </div>`
    );
    $('chartPickCancel').onclick = closeModal;
    document.querySelectorAll('[data-insert-chart-type]').forEach(btn => {
      btn.onclick = () => {
        closeModal();
        insertDefaultChart(btn.getAttribute('data-insert-chart-type'));
      };
    });
  }

  // ===== v1.12.0 双链 + 知识图谱 + 闪卡 =====
  // 双链语法：[[笔记标题]] / [[笔记标题|显示文字]]（代码块与行内代码内不解析）
  // 闪卡存储（卡面编辑自动生成）：```flashcard / 标题: xxx / 正面: ... / 背面: ...（逐对）
  function noteDisplayTitle(note) {
    if (!note) return '无标题';
    const t = String(note.title || '').trim();
    if (t) return t;
    const f = String(note.filename || '').replace(/\.(md|markdown)$/i, '').trim();
    return f || '无标题';
  }

  function getAllLinkableNotes() {
    let notes = B.getNotesForView({ type: 'all' }).slice();
    if (ui.privateUnlocked) notes = notes.concat(B.getNotesForView({ type: 'private' }));
    return notes;
  }

  function extractWikiLinks(content) {
    const lines = String(content || '').split(/\r?\n/);
    const kept = [];
    let inFence = false;
    for (const line of lines) {
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
        continue;
      }
      if (!inFence) kept.push(line);
    }
    const text = kept.join('\n').replace(/`[^`\n]*`/g, '');
    const links = [];
    const re = /\[\[([^\]\[\n]+)\]\]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const inner = m[1];
      const pipe = inner.indexOf('|');
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const display = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
      if (target) links.push({ target, display });
    }
    return links;
  }

  function wikiTitleKeys(note) {
    const keys = [];
    const title = String(note.title || '').trim();
    const fileBase = String(note.filename || '').replace(/\.(md|markdown)$/i, '').trim();
    if (title) keys.push(title);
    if (fileBase && fileBase !== title) keys.push(fileBase);
    return keys;
  }

  // 匹配规则：标题/文件名精确匹配优先，其次忽略大小写精确匹配，再其次非法字符映射后的文件名匹配
  function findWikiMatches(target, notes) {
    const t = String(target || '').trim();
    if (!t) return [];
    const pool = notes || getAllLinkableNotes();
    const byRecent = list => list.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    let hits = pool.filter(n => wikiTitleKeys(n).some(k => k === t));
    if (hits.length) return byRecent(hits);
    const lower = t.toLowerCase();
    hits = pool.filter(n => wikiTitleKeys(n).some(k => k.toLowerCase() === lower));
    if (hits.length) return byRecent(hits);
    const sanitized = B.sanitizeFileName ? B.sanitizeFileName(t) : t;
    if (sanitized && sanitized !== t) {
      hits = pool.filter(n => wikiTitleKeys(n).some(k => k === sanitized || k.toLowerCase() === sanitized.toLowerCase()));
      if (hits.length) return byRecent(hits);
    }
    return [];
  }

  function resolveWikiTarget(target, notes) {
    const hits = findWikiMatches(target, notes);
    return hits.length ? hits[0] : null;
  }

  function computeBacklinks(currentNote, notes) {
    if (!currentNote) return [];
    const pool = notes || getAllLinkableNotes();
    const result = [];
    for (const note of pool) {
      if (note.id === currentNote.id) continue;
      const links = extractWikiLinks(note.content || '');
      const hit = links.some(link => {
        const resolved = resolveWikiTarget(link.target, pool);
        if (resolved) return resolved.id === currentNote.id;
        // 当前笔记尚未落盘（草稿）时，按标题直接比对
        return wikiTitleKeys(currentNote).some(k => k === link.target || k.toLowerCase() === link.target.toLowerCase());
      });
      if (hit) result.push(note);
    }
    return result.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function renderBacklinksHtml() {
    if (!ui.activeNote) return '';
    const current = Object.assign({}, ui.activeNote, {
      title: $('editorTitle') ? $('editorTitle').value : ui.activeNote.title
    });
    if (!String(current.title || '').trim() && !current.filename) return '';
    const backlinks = computeBacklinks(current);
    const head = `<div class="md-backlinks-head">反向链接<span class="md-backlinks-count">${backlinks.length}</span></div>`;
    if (!backlinks.length) {
      return ''; // 无反向链接时不占版面，保持界面简洁
    }
    const items = backlinks.map(note => {
      const folder = note.zone === 'private' ? '私密便签' : (B.getBaseName(note.folderPath || '') || '默认');
      return `<button type="button" class="md-backlink-item" data-backlink-id="${escapeHtml(note.id)}">
        <span class="md-backlink-title">${escapeHtml(noteDisplayTitle(note))}</span>
        <span class="md-backlink-folder">${escapeHtml(folder)}</span>
      </button>`;
    }).join('');
    return `<section class="md-backlinks">${head}<div class="md-backlinks-list">${items}</div></section>`;
  }

  function jumpToNote(noteId, preview = true) {
    if (!noteId) return;
    if (ui.activeNote && ui.activeNote.id !== noteId) {
      flushEditorSave(false);
      const saved = B.getNoteById(ui.activeNote.id);
      if (saved) ui.noteNavStack.push({ id: saved.id, preview: ui.editorPreviewMode });
    }
    openEditor(noteId, { keepNavStack: true, preview });
  }

  function openWikiTarget(target) {
    const t = String(target || '').trim();
    if (!t) return;
    flushEditorSave(false);
    const matches = findWikiMatches(t);
    if (matches.length === 1) {
      jumpToNote(matches[0].id, true);
      return;
    }
    if (matches.length > 1) {
      showModal(
        `<div class="sheet">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <h3 class="sheet-title">有 ${matches.length} 篇同名笔记</h3>
            <button class="pill-action-btn" id="wikiPickClose">取消</button>
          </div>
          <p class="dialog-msg" style="margin:0">请选择要打开的「${escapeHtml(t)}」：</p>
          <div class="action-list">
            ${matches.map(note => `<button class="action-item" data-wiki-choice="${escapeHtml(note.id)}">
              <span class="action-item-left"><span>${escapeHtml(noteDisplayTitle(note))}</span></span>
              <span class="md-backlink-folder">${escapeHtml(note.zone === 'private' ? '私密便签' : (B.getBaseName(note.folderPath || '') || '默认'))} · ${escapeHtml(formatShortDate(note.updatedAt))}</span>
            </button>`).join('')}
          </div>
        </div>`
      );
      $('wikiPickClose').onclick = closeModal;
      $('modalBackdrop').querySelectorAll('[data-wiki-choice]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-wiki-choice');
          closeModal();
          jumpToNote(id, true);
        };
      });
      return;
    }
    openConfirmDialog({
      title: '新建笔记？',
      message: `没有找到标题为「${t}」的笔记。要新建一篇并打开吗？`,
      confirmText: '新建并打开',
      onConfirm: () => {
        const zone = ui.activeNote && ui.activeNote.zone === 'private' ? 'private' : 'normal';
        const folderPath = zone === 'normal' && ui.activeNote ? (ui.activeNote.folderPath || '') : '';
        const draft = B.createDraftNote(folderPath, zone);
        draft.title = t;
        draft.content = '';
        const res = B.saveNote(draft);
        if (res && res.saved) {
          jumpToNote(res.saved.id, false);
          showToast(`已新建「${t}」`);
        } else {
          showToast('新建失败，请重试');
        }
      }
    });
  }

  function insertTextAtCursor(text) {
    if (isWysiwygMode()) {
      const wta = $('wysEditTextarea');
      if (wta && ui.wysEditIdx !== -1) {
        wta.setRangeText(text, wta.selectionStart, wta.selectionEnd, 'end');
        onWysTextareaInput(wta);
        wta.focus();
      } else {
        insertWysBlock(text);
      }
      return;
    }
    const ta = $('editorBody');
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const next = ta.value.slice(0, start) + text + ta.value.slice(end);
    applyEditorBodyEdit(next, start + text.length);
  }

  function openWikiLinkPicker() {
    if (ui.editorPreviewMode || !ui.activeNote) return;
    const currentId = ui.activeNote.id;
    showModal(
      `<div class="sheet chart-editor-sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">插入双链</h3>
          <button class="pill-action-btn" id="wikiPickerClose">取消</button>
        </div>
        <input class="chart-form-input chart-form-title" id="wikiPickerSearch" placeholder="搜索笔记标题，或输入新标题…" autocomplete="off">
        <div class="wiki-picker-list" id="wikiPickerList"></div>
        <p class="chart-form-tip">点选已有笔记插入 [[标题]]；输入不存在的标题可新建链接，之后点它即可建笔记。</p>
      </div>`
    );
    const renderList = () => {
      const q = ($('wikiPickerSearch').value || '').trim();
      const qLower = q.toLowerCase();
      let notes = getAllLinkableNotes().filter(n => n.id !== currentId);
      if (q) {
        notes = notes.filter(n => noteDisplayTitle(n).toLowerCase().includes(qLower)
          || String(n.content || '').toLowerCase().includes(qLower));
      }
      notes = notes.slice(0, 60);
      const exact = q && findWikiMatches(q).length > 0;
      let html = '';
      if (q && !exact) {
        html += `<button type="button" class="wiki-picker-item wiki-picker-new" data-wiki-new="1">
          <span class="wiki-picker-title">＋ 新建链接 [[${escapeHtml(q)}]]</span>
          <span class="md-backlink-folder">点开时建笔记</span>
        </button>`;
      }
      html += notes.map(note => `<button type="button" class="wiki-picker-item" data-wiki-pick="${escapeHtml(noteDisplayTitle(note))}">
        <span class="wiki-picker-title">${escapeHtml(noteDisplayTitle(note))}</span>
        <span class="md-backlink-folder">${escapeHtml(note.zone === 'private' ? '私密便签' : (B.getBaseName(note.folderPath || '') || '默认'))}</span>
      </button>`).join('');
      if (!html) html = '<p class="chart-form-empty">没有匹配的笔记，输入标题即可新建链接。</p>';
      $('wikiPickerList').innerHTML = html;
      $('wikiPickerList').querySelectorAll('[data-wiki-pick]').forEach(btn => {
        btn.onclick = () => {
          const title = btn.getAttribute('data-wiki-pick');
          closeModal();
          insertTextAtCursor(`[[${title}]]`);
          if (!isWysiwygMode()) $('editorBody').focus();
        };
      });
      const newBtn = $('wikiPickerList').querySelector('[data-wiki-new]');
      if (newBtn) {
        newBtn.onclick = () => {
          const title = ($('wikiPickerSearch').value || '').trim();
          if (!title) return;
          closeModal();
          insertTextAtCursor(`[[${title}]]`);
          if (!isWysiwygMode()) $('editorBody').focus();
        };
      }
    };
    $('wikiPickerClose').onclick = closeModal;
    $('wikiPickerSearch').addEventListener('input', renderList);
    renderList();
    setTimeout(() => $('wikiPickerSearch').focus(), 60);
  }

  // 知识图谱：节点=有出/入链的笔记，边=[[双链]]，确定性力导向布局，整图适配屏幕
  const GRAPH_MAX_NODES = 80;
  function buildWikiGraph(notes, showIsolated) {
    const pool = (notes || getAllLinkableNotes()).slice();
    const byId = new Map(pool.map(n => [n.id, n]));
    const degree = new Map(pool.map(n => [n.id, 0]));
    const edgeKeys = new Set();
    const edges = [];
    for (const note of pool) {
      const targets = new Set();
      for (const link of extractWikiLinks(note.content || '')) {
        const resolved = resolveWikiTarget(link.target, pool);
        if (resolved && resolved.id !== note.id) targets.add(resolved.id);
      }
      for (const targetId of targets) {
        const key = `${note.id}->${targetId}`;
        if (edgeKeys.has(key)) continue;
        edgeKeys.add(key);
        edges.push({ source: note.id, target: targetId });
        degree.set(note.id, (degree.get(note.id) || 0) + 1);
        degree.set(targetId, (degree.get(targetId) || 0) + 1);
      }
    }
    let nodes = pool.filter(n => showIsolated || (degree.get(n.id) || 0) > 0);
    let truncated = 0;
    if (nodes.length > GRAPH_MAX_NODES) {
      truncated = nodes.length - GRAPH_MAX_NODES;
      nodes = nodes.slice()
        .sort((a, b) => ((degree.get(b.id) || 0) - (degree.get(a.id) || 0)) || ((b.updatedAt || 0) - (a.updatedAt || 0)))
        .slice(0, GRAPH_MAX_NODES);
    }
    const keep = new Set(nodes.map(n => n.id));
    const keptEdges = edges.filter(e => keep.has(e.source) && keep.has(e.target));
    const finalDegree = new Map(nodes.map(n => [n.id, 0]));
    keptEdges.forEach(e => {
      finalDegree.set(e.source, finalDegree.get(e.source) + 1);
      finalDegree.set(e.target, finalDegree.get(e.target) + 1);
    });
    return {
      nodes: nodes.map(n => ({
        id: n.id,
        title: noteDisplayTitle(n),
        folderPath: n.folderPath || '',
        zone: n.zone,
        degree: finalDegree.get(n.id) || 0,
        updatedAt: n.updatedAt || 0
      })),
      edges: keptEdges,
      truncated,
      totalNotes: pool.length
    };
  }

  function layoutWikiGraph(nodes, edges, width, height) {
    const W = width || 340;
    const H = height || 520;
    const pad = 38;
    const pos = new Map();
    const n = nodes.length;
    if (!n) return pos;
    if (n === 1) {
      pos.set(nodes[0].id, { x: W / 2, y: H / 2 });
      return pos;
    }
    // 确定性种子：按下标哈希生成初始角度抖动，保证每次打开布局一致
    const seedRand = i => {
      let h = (i + 1) * 2654435761 % 4294967296;
      h = (h ^ (h >> 13)) * 1274126177 % 4294967296;
      return ((h ^ (h >> 16)) % 10000) / 10000;
    };
    const pts = nodes.map((node, i) => {
      const angle = (i / n) * Math.PI * 2 + seedRand(i) * 0.6;
      const radius = Math.min(W, H) * (0.22 + seedRand(i + 97) * 0.2);
      return { id: node.id, x: W / 2 + Math.cos(angle) * radius, y: H / 2 + Math.sin(angle) * radius * (H / Math.max(W, 1)) * 0.72 };
    });
    const indexOf = new Map(pts.map((p, i) => [p.id, i]));
    const links = edges
      .map(e => [indexOf.get(e.source), indexOf.get(e.target)])
      .filter(pair => pair[0] !== undefined && pair[1] !== undefined);
    const iterations = n > 50 ? 140 : 240;
    for (let iter = 0; iter < iterations; iter++) {
      const cooling = 1 - iter / iterations;
      const fx = new Array(n).fill(0);
      const fy = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let dx = pts[i].x - pts[j].x;
          let dy = pts[i].y - pts[j].y;
          let dist2 = dx * dx + dy * dy;
          if (dist2 < 1) { dx = seedRand(i * 31 + j) - 0.5; dy = seedRand(j * 31 + i) - 0.5; dist2 = 1; }
          const force = Math.min(2600 / dist2, 2.4) * cooling;
          const dist = Math.sqrt(dist2);
          fx[i] += (dx / dist) * force;
          fy[i] += (dy / dist) * force;
          fx[j] -= (dx / dist) * force;
          fy[j] -= (dy / dist) * force;
        }
      }
      for (const [a, b] of links) {
        const dx = pts[b].x - pts[a].x;
        const dy = pts[b].y - pts[a].y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const force = (dist - 92) * 0.012 * cooling;
        fx[a] += (dx / dist) * force * dist * 0.06;
        fy[a] += (dy / dist) * force * dist * 0.06;
        fx[b] -= (dx / dist) * force * dist * 0.06;
        fy[b] -= (dy / dist) * force * dist * 0.06;
      }
      for (let i = 0; i < n; i++) {
        fx[i] += (W / 2 - pts[i].x) * 0.008 * cooling;
        fy[i] += (H / 2 - pts[i].y) * 0.008 * cooling;
        pts[i].x += Math.max(-14, Math.min(14, fx[i]));
        pts[i].y += Math.max(-14, Math.min(14, fy[i]));
        pts[i].x = Math.max(pad, Math.min(W - pad, pts[i].x));
        pts[i].y = Math.max(pad, Math.min(H - pad, pts[i].y));
      }
    }
    pts.forEach(p => pos.set(p.id, { x: p.x, y: p.y }));
    return pos;
  }

  function renderWikiGraph() {
    const body = $('graphBody');
    if (!body) return;
    const graph = buildWikiGraph(null, ui.graphShowIsolated);
    const highlightId = (ui.activeNote && ui.activeNote.id) || ui.lastOpenedNoteId;
    $('graphSubtitle').textContent = graph.nodes.length
      ? `${graph.nodes.length} 篇笔记 · ${graph.edges.length} 条双链${graph.truncated ? `（另有 ${graph.truncated} 篇未显示）` : ''}`
      : '暂无双链';
    $('btnGraphIsolated').classList.toggle('active', !!ui.graphShowIsolated);
    $('btnGraphIsolated').textContent = ui.graphShowIsolated ? '隐藏孤立笔记' : '显示孤立笔记';
    if (!graph.nodes.length) {
      body.innerHTML = `<div class="graph-empty">
        <p>还没有知识图谱。</p>
        <p>在任意笔记里写 [[另一篇笔记的标题]]，或点编辑页工具栏的「双链」插入，两篇笔记就会在这里连起来。</p>
      </div>`;
      return;
    }
    const W = 340;
    const H = 520;
    const pos = layoutWikiGraph(graph.nodes, graph.edges, W, H);
    const showLabels = graph.nodes.length <= 42;
    const edgeSvg = graph.edges.map(e => {
      const a = pos.get(e.source);
      const b = pos.get(e.target);
      if (!a || !b) return '';
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" class="graph-edge"/>`;
    }).join('');
    const nodeSvg = graph.nodes.map((node, i) => {
      const p = pos.get(node.id);
      const r = 7 + Math.min(10, node.degree * 1.7);
      const isHi = node.id === highlightId;
      const fill = isHi ? '#F5A623' : chartColor(i);
      const label = showLabels || isHi || node.degree >= 3
        ? `<text x="${p.x.toFixed(1)}" y="${(p.y + r + 13).toFixed(1)}" text-anchor="middle" class="graph-label${isHi ? ' graph-label-hi' : ''}">${escapeHtml(wrapSvgLabel(node.title, 7, 1)[0])}</text>`
        : '';
      return `<g class="graph-node" data-graph-note="${escapeHtml(node.id)}" role="button" aria-label="打开${escapeHtml(node.title)}">
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(r + 9).toFixed(1)}" fill="transparent"/>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${fill}" fill-opacity="${isHi ? 1 : 0.82}" stroke="${isHi ? '#FFC65C' : fill}" stroke-width="${isHi ? 2.5 : 1.4}"/>
        ${label}
      </g>`;
    }).join('');
    body.innerHTML = `<svg class="graph-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="知识图谱">${edgeSvg}${nodeSvg}</svg>
      <p class="graph-hint">点任意圆点打开对应笔记 · 圆越大链接越多${graph.nodes.length > 42 ? ' · 笔记较多时只显示重要标签' : ''}</p>`;
    body.querySelectorAll('[data-graph-note]').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-graph-note');
        if (B.getNoteById(id)) openEditor(id, { preview: true });
      });
    });
  }

  function openGraphView() {
    $('viewGraph').classList.remove('hidden');
    renderWikiGraph();
  }

  function closeGraphView() {
    $('viewGraph').classList.add('hidden');
  }

  // ===== 闪卡 =====
  function parseFlashcardBlock(lang, codeLines) {
    if (String(lang || '').trim().toLowerCase() !== 'flashcard') return null;
    let title = '';
    const cards = [];
    let pendingFront = null;
    for (const raw of codeLines || []) {
      const line = String(raw == null ? '' : raw).trim();
      if (!line) continue;
      const titleMatch = line.match(/^(?:标题|title)[:：=]\s*(.*)$/i);
      if (titleMatch && !cards.length && pendingFront === null) {
        title = titleMatch[1].trim();
        continue;
      }
      const frontMatch = line.match(/^(?:正面|问题|Q)[:：]\s?(.*)$/i);
      if (frontMatch) {
        if (pendingFront !== null) cards.push([pendingFront, '']);
        pendingFront = frontMatch[1].trim();
        continue;
      }
      const backMatch = line.match(/^(?:背面|答案|A)[:：]\s?(.*)$/i);
      if (backMatch) {
        if (pendingFront !== null) {
          cards.push([pendingFront, backMatch[1].trim()]);
          pendingFront = null;
        }
        continue;
      }
      if (pendingFront === null && (line.includes('|') || line.includes('｜'))) {
        const idx = Math.max(line.indexOf('|'), line.indexOf('｜'));
        const sep = line[idx];
        const at = line.indexOf(sep);
        const front = line.slice(0, at).trim();
        const back = line.slice(at + 1).trim();
        if (front) cards.push([front, back]);
      }
    }
    if (pendingFront !== null) cards.push([pendingFront, '']);
    const clean = cards.filter(c => String(c[0]).trim());
    if (!clean.length) return null;
    return { kind: 'flashcard', title, cards: clean };
  }

  function serializeFlashcardBlock(draft) {
    const body = [];
    if (draft.title && draft.title.trim()) body.push(`标题: ${draft.title.trim().replace(/\s*\n\s*/g, ' ')}`);
    draft.cards.forEach(card => {
      body.push(`正面: ${String(card[0]).trim().replace(/\s*\n\s*/g, ' ')}`);
      body.push(`背面: ${String(card[1]).trim().replace(/\s*\n\s*/g, ' ')}`);
    });
    return ['```flashcard', ...body, '```'].join('\n');
  }

  function flashcardPlainText(parsed) {
    if (!parsed) return '';
    const head = parsed.title ? `${parsed.title}（闪卡 ${parsed.cards.length} 张）\n` : `闪卡 ${parsed.cards.length} 张\n`;
    return head + parsed.cards.map((c, i) => `${i + 1}. Q: ${c[0]}\n   A: ${c[1]}`).join('\n');
  }

  function createFlashSession(cards, order) {
    const total = cards.length;
    return {
      total,
      queue: order ? order.slice() : cards.map((_, i) => i),
      pos: 0,
      flipped: false,
      mastered: [],
      finished: total === 0,
      signature: JSON.stringify(cards)
    };
  }

  function flashMark(session, mastered) {
    if (!session || session.finished || session.pos >= session.queue.length) return session;
    const cardIdx = session.queue[session.pos];
    if (mastered) {
      if (!session.mastered.includes(cardIdx)) session.mastered.push(cardIdx);
    } else {
      session.queue.push(cardIdx); // 还没掌握：排到本轮末尾再练
    }
    session.pos++;
    session.flipped = false;
    if (session.pos >= session.queue.length) session.finished = true;
    return session;
  }

  function flashShuffleRemaining(session, rng) {
    if (!session || session.finished) return session;
    const rand = rng || Math.random;
    const rest = session.queue.slice(session.pos);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = rest[i];
      rest[i] = rest[j];
      rest[j] = tmp;
    }
    session.queue = session.queue.slice(0, session.pos).concat(rest);
    session.flipped = false;
    return session;
  }

  function getFlashSession(blockKey, parsed) {
    const signature = JSON.stringify(parsed.cards);
    let session = ui.flashSessions[blockKey];
    if (!session || session.signature !== signature || session.total !== parsed.cards.length) {
      session = createFlashSession(parsed.cards);
      ui.flashSessions[blockKey] = session;
    }
    return session;
  }

  function renderFlashcardInnerHtml(parsed, opts) {
    const options = opts || {};
    const titleHtml = `<div class="md-chart-title md-inline-hit" data-inline-title="1">${escapeHtml(parsed.title || '闪卡')}</div>`;
    if (options.preview) {
      const first = parsed.cards[0] || ['', ''];
      return titleHtml
        + `<div class="md-flash-progress">共 ${parsed.cards.length} 张 · 预览第 1 张正面</div>`
        + `<div class="md-flash-card"><span class="md-flash-side">正面</span><div class="md-flash-text">${escapeHtml(first[0])}</div><span class="md-flash-hint">点卡片翻面</span></div>`;
    }
    const session = getFlashSession(options.blockKey || 'flash', parsed);
    if (session.finished) {
      const unmastered = parsed.cards.map((_, i) => i).filter(i => !session.mastered.includes(i));
      return titleHtml
        + `<div class="md-flash-finish">
            <div class="md-flash-finish-score">掌握 ${session.mastered.length} / ${session.total}</div>
            <p class="md-flash-finish-note">${unmastered.length ? `还有 ${unmastered.length} 张没掌握` : '全部掌握，太棒了！'}</p>
            <div class="md-flash-controls">
              ${unmastered.length ? '<button type="button" class="md-flash-btn primary" data-flash-action="retry-unmastered">再练未掌握</button>' : ''}
              <button type="button" class="md-flash-btn" data-flash-action="restart">重新开始</button>
            </div>
          </div>`;
    }
    const cardIdx = session.queue[session.pos];
    const card = parsed.cards[cardIdx] || ['', ''];
    const sideText = session.flipped ? card[1] : card[0];
    if (options.editing) {
      const sel = options.sel || {};
      return titleHtml
        + `<div class="md-flash-progress">正在编辑第 ${cardIdx + 1} / 共 ${parsed.cards.length} 张 · ${session.flipped ? '背面' : '正面'}</div>`
        + `<div class="md-flash-card md-flash-editing${session.flipped ? ' flipped' : ''}">
            <span class="md-flash-side">${session.flipped ? '背面' : '正面'}</span>
            <textarea class="md-flash-edit-textarea" data-inline-field="${session.flipped ? 'flash-back' : 'flash-front'}" placeholder="${session.flipped ? '背面（答案）' : '正面（问题）'}" autocomplete="off">${escapeHtml(sideText)}</textarea>
            <span class="md-flash-hint">改完点完成，或翻面编辑另一面</span>
          </div>`
        + `<div class="md-flash-controls">
            <button type="button" class="md-flash-btn" data-flash-action="inline-flip-edit">翻面编辑</button>
            <button type="button" class="md-flash-btn" data-flash-action="inline-add">＋添加卡片</button>
            <button type="button" class="md-flash-btn danger-soft" data-flash-action="inline-del">${sel.deleteArmed === 'card' ? '确认删除整组？' : '删除此卡'}</button>
            <button type="button" class="md-flash-btn primary" data-flash-action="inline-done">完成</button>
          </div>`;
    }
    return titleHtml
      + `<div class="md-flash-progress">第 ${Math.min(session.pos + 1, session.queue.length)} / 共 ${session.queue.length} 次 · 已掌握 ${session.mastered.length}/${session.total}</div>`
      + `<button type="button" class="md-flash-card${session.flipped ? ' flipped' : ''}" data-flash-action="flip" aria-label="翻转闪卡">
          <span class="md-flash-side">${session.flipped ? '背面' : '正面'}</span>
          <span class="md-flash-text">${escapeHtml(sideText || '（空）')}</span>
          <span class="md-flash-hint">${session.flipped ? '点卡片翻回正面' : '点卡片看答案'}</span>
        </button>`
      + `<div class="md-flash-controls">
          <button type="button" class="md-flash-btn" data-flash-action="prev" ${session.pos === 0 ? 'disabled' : ''}>上一张</button>
          <button type="button" class="md-flash-btn" data-flash-action="shuffle">随机</button>
          <button type="button" class="md-flash-btn" data-flash-action="next">下一张</button>
          <button type="button" class="md-flash-btn" data-flash-action="finish">结束</button>
        </div>`
      + `<div class="md-flash-controls md-flash-mark">
          <button type="button" class="md-flash-btn danger-soft" data-flash-action="unmastered">还没掌握</button>
          <button type="button" class="md-flash-btn primary" data-flash-action="mastered">已掌握</button>
        </div>`;
  }

  function renderFlashcardBlockHtml(parsed, start, end) {
    const noteKey = ui.activeNote ? ui.activeNote.id : 'draft';
    const sel = inlineSelFor(start);
    const editing = !!(sel && ui.inlineFlashEditing);
    const titleStrip = sel && sel.kind === 'title'
      ? `<div class="md-inline-strip"><div class="md-inline-row"><input class="md-inline-input" data-inline-field="title" value="${escapeHtml(parsed.title || '')}" placeholder="卡组标题（可不填）" autocomplete="off"><button type="button" class="md-inline-btn md-inline-done" data-inline-act="done" aria-label="完成编辑">✓</button></div></div>`
      : '';
    return `<div class="md-chart-block md-flash-block md-copy-block${sel ? ' md-inline-active' : ''}" data-flash-block="1" data-raw-start="${start}" data-raw-end="${end}">`
      + chartExpandBtnHtml(editing ? '' : 'with-corner')
      + (editing ? '' : '<button type="button" class="md-inline-add-corner md-flash-inline-edit" data-flash-action="inline-edit" aria-label="在卡面上编辑">✎</button>')
      + renderFlashcardInnerHtml(parsed, { blockKey: `${noteKey}:L${start}`, editing, sel })
      + titleStrip
      + '</div>';
  }

  function handleFlashAction(blockEl, action) {
    const start = Number(blockEl.getAttribute('data-raw-start'));
    const end = Number(blockEl.getAttribute('data-raw-end'));
    const lines = $('editorBody').value.split(/\r?\n/);
    const fence = (lines[start] || '').trim().match(/^```\s*([A-Za-z]+)?/);
    const parsed = parseFlashcardBlock(fence ? fence[1] : '', lines.slice(start + 1, end));
    if (!parsed) return;
    const noteKey0 = ui.activeNote ? ui.activeNote.id : 'draft';
    const blockKey0 = `${noteKey0}:L${start}`;
    if (action === 'inline-edit' || action === 'edit') {
      let session0 = getFlashSession(blockKey0, parsed);
      if (session0.finished) {
        session0 = createFlashSession(parsed.cards);
        ui.flashSessions[blockKey0] = session0;
      }
      selectInline(start, 'card', session0.queue[session0.pos],
        session0.flipped ? 'flash-back' : 'flash-front');
      ui.inlineFlashEditing = true;
      if (isWysiwygMode()) renderWysiwygEditor(true);
      return;
    }
    if (action.startsWith('inline-')) {
      const sel = inlineSelFor(start) || { start, kind: 'card', index: 0 };
      const draft = applyInlineInputs(blockEl, draftFromParsed(parsed), sel);
      const session0 = getFlashSession(blockKey0, parsed);
      const curIdx = sel.kind === 'card' ? sel.index : session0.queue[session0.pos];
      if (action === 'inline-done') {
        if (serializeInlineDraft(draft) !== serializeInlineDraft(draftFromParsed(parsed))) {
          commitInlineDraft(start, end, draft, null);
        }
        clearInlineSel();
        if (isWysiwygMode()) renderWysiwygEditor(true);
      } else if (action === 'inline-flip-edit') {
        // 先落盘当前面，再翻面编辑另一面
        const wasFlipped = session0.flipped;
        if (serializeInlineDraft(draft) !== serializeInlineDraft(draftFromParsed(parsed))) {
          commitInlineDraft(start, end, draft, { kind: 'card', index: curIdx },
            wasFlipped ? 'flash-front' : 'flash-back');
          const fresh = parsedFromBlockEl(blockEl) || { parsed: { cards: draft.cards } };
          const s2 = getFlashSession(blockKey0, fresh.parsed.cards ? fresh.parsed : parsed);
          s2.flipped = !wasFlipped;
          ui.inlineFlashEditing = true;
          if (isWysiwygMode()) renderWysiwygEditor(true);
        } else {
          session0.flipped = !wasFlipped;
          ui.inlineFocusField = session0.flipped ? 'flash-back' : 'flash-front';
          if (isWysiwygMode()) renderWysiwygEditor(true);
        }
      } else if (action === 'inline-add') {
        const r = inlineFlashAdd(draft.cards);
        draft.cards = r.cards;
        commitInlineDraft(start, end, draft, { kind: 'card', index: r.selIndex }, 'flash-front');
        const s2 = createFlashSession(draft.cards, [r.selIndex]);
        ui.flashSessions[blockKey0] = s2;
        ui.inlineFlashEditing = true;
        if (isWysiwygMode()) renderWysiwygEditor(true);
      } else if (action === 'inline-del') {
        if (draft.cards.length <= 1) {
          if (sel.deleteArmed !== 'card') {
            ui.inlineSel = { ...sel, deleteArmed: 'card' };
            if (isWysiwygMode()) renderWysiwygEditor(true);
            return;
          }
          deleteInlineBlock(start, end, '闪卡');
          return;
        }
        const r = inlineFlashDelete(draft.cards, curIdx);
        draft.cards = r.cards;
        commitInlineDraft(start, end, draft, { kind: 'card', index: r.selIndex }, 'flash-front');
        ui.flashSessions[blockKey0] = createFlashSession(draft.cards, [r.selIndex]);
        ui.inlineFlashEditing = true;
        if (isWysiwygMode()) renderWysiwygEditor(true);
      }
      return;
    }
    const noteKey = ui.activeNote ? ui.activeNote.id : 'draft';
    const blockKey = `${noteKey}:L${start}`;
    const session = getFlashSession(blockKey, parsed);
    if (action === 'flip') session.flipped = !session.flipped;
    else if (action === 'prev') {
      if (session.pos > 0) session.pos--;
      session.finished = false;
      session.flipped = false;
    } else if (action === 'next') {
      if (session.pos < session.queue.length - 1) session.pos++;
      else session.finished = true;
      session.flipped = false;
    } else if (action === 'shuffle') flashShuffleRemaining(session);
    else if (action === 'mastered') flashMark(session, true);
    else if (action === 'unmastered') flashMark(session, false);
    else if (action === 'finish') session.finished = true;
    else if (action === 'restart') ui.flashSessions[blockKey] = createFlashSession(parsed.cards);
    else if (action === 'retry-unmastered') {
      const unmastered = parsed.cards.map((_, i) => i).filter(i => !session.mastered.includes(i));
      const next = createFlashSession(parsed.cards, unmastered.length ? unmastered : undefined);
      next.mastered = session.mastered.slice();
      ui.flashSessions[blockKey] = next;
    }
    if (isWysiwygMode()) renderWysiwygEditor(true);
  }

  function openInsertFlashcardEditor() {
    if (ui.editorPreviewMode) return;
    commitWysEdit();
    const blockText = serializeFlashcardBlock({ title: '', cards: [['新问题', '新答案']] });
    if (!isWysiwygMode()) {
      insertChartAtCursor(blockText);
      $('editorBody').focus();
      showToast('已插入闪卡，切回所见即所得可在卡面上直接编辑');
      return;
    }
    insertWysBlock(blockText);
    const segs = segmentNoteBlocks($('editorBody').value);
    const seg = segs[ui.wysSelectedIdx];
    if (seg) {
      selectInline(seg.startLine, 'card', 0, 'flash-front');
      ui.inlineFlashEditing = true;
      renderWysiwygEditor(true);
    }
  }

  function renderMarkdownPreview(title, content, opts) {
    const bare = !!(opts && opts.bare);
    const lineOff = (opts && opts.lineOffset) || 0;
    const lines = String(content || '').split(/\r?\n/);
    const html = [];
    if (!bare && String(title || '').trim()) {
      html.push(`<h1 class="md-preview-title md-copy-block" data-raw-title="1">${escapeHtml(title.trim())}</h1>`);
    }
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        i++;
        continue;
      }

      // 围栏代码块（chart / tree 渲染为图表，数据无效时降级为代码块）
      if (/^```/.test(trimmed)) {
        const start = i;
        const fenceLang = (trimmed.match(/^```\s*([A-Za-z]+)?/) || [])[1] || '';
        i++;
        const codeLines = [];
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        const end = i < lines.length ? i : i - 1;
        if (i < lines.length) i++;
        const parsedChart = parseChartBlock(fenceLang, codeLines);
        const parsedFlash = parsedChart ? null : parseFlashcardBlock(fenceLang, codeLines);
        if (parsedChart) {
          html.push(renderChartBlockHtml(parsedChart, start + lineOff, end + lineOff));
        } else if (parsedFlash) {
          html.push(renderFlashcardBlockHtml(parsedFlash, start + lineOff, end + lineOff));
        } else {
          html.push(`<pre class="md-code-block md-copy-block" data-raw-start="${start + lineOff}" data-raw-end="${end + lineOff}"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        }
        continue;
      }

      // 标题
      const hm = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (hm) {
        const lvl = hm[1].length;
        html.push(`<h${lvl} class="md-copy-block" data-line-idx="${i + lineOff}" data-raw-start="${i + lineOff}" data-raw-end="${i + lineOff}">${renderInlineMarkdown(hm[2])}</h${lvl}>`);
        i++;
        continue;
      }

      // 水平分隔线（实线 / 虚线 / 波浪线 / 双线）
      const hrStyle = detectHrStyle(trimmed);
      if (hrStyle) {
        html.push(`<div class="md-hr md-hr-${hrStyle} md-copy-block" data-raw-start="${i + lineOff}" data-raw-end="${i + lineOff}" data-hr-line="1" role="separator"></div>`);
        i++;
        continue;
      }

      // 表格
      if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        const start = i;
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const end = i - 1;
        const thead = `<thead><tr>${headers.map(h => `<th>${renderInlineMarkdown(h)}</th>`).join('')}</tr></thead>`;
        const tbody = rows.length
          ? `<tbody>${rows.map(r => `<tr>${headers.map((_, ci) => `<td>${renderInlineMarkdown(r[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`
          : '';
        html.push(`<div class="md-table-wrap md-copy-block" data-table-block="1" data-raw-start="${start + lineOff}" data-raw-end="${end + lineOff}">${chartExpandBtnHtml('in-table')}<table class="md-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // 引用块
      if (/^\s*>\s?/.test(line)) {
        const start = i;
        const qLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        const end = i - 1;
        html.push(`<blockquote class="md-quote md-copy-block" data-raw-start="${start + lineOff}" data-raw-end="${end + lineOff}">${qLines.map(renderInlineMarkdown).join('<br>')}</blockquote>`);
        continue;
      }

      // 待办清单
      if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
          const tm = lines[i].match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
          const checked = tm[1].toLowerCase() === 'x';
          items.push(`<li class="md-task-item md-copy-block ${checked ? 'checked' : ''}" data-raw-start="${i + lineOff}" data-raw-end="${i + lineOff}">
            <input type="checkbox" class="md-task-cb" data-line-idx="${i + lineOff}" ${checked ? 'checked' : ''} aria-label="切换待办状态">
            <span class="md-task-text">${renderInlineMarkdown(tm[2])}</span>
          </li>`);
          i++;
        }
        html.push(`<ul class="md-task-list">${items.join('')}</ul>`);
        continue;
      }

      // 无序列表（含圆点符号「• 」）
      if (/^\s*[-*+•]\s+/.test(line)) {
        const start = i;
        const items = [];
        while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i]) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
          items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*[-*+•]\s+/, ''))}</li>`);
          i++;
        }
        html.push(`<ul class="md-list md-copy-block" data-raw-start="${start + lineOff}" data-raw-end="${i - 1 + lineOff}">${items.join('')}</ul>`);
        continue;
      }

      // 有序列表
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const start = i;
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
          i++;
        }
        html.push(`<ol class="md-list md-copy-block" data-raw-start="${start + lineOff}" data-raw-end="${i - 1 + lineOff}">${items.join('')}</ol>`);
        continue;
      }

      // 普通段落
      const start = i;
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^```/.test(lines[i].trim()) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !isHrLine(lines[i]) &&
        !/^\s*[-*+•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        pLines.push(lines[i]);
        i++;
      }
      if (!pLines.length) {
        pLines.push(lines[i]);
        i++;
      }
      html.push(`<p class="md-copy-block" data-raw-start="${start + lineOff}" data-raw-end="${i - 1 + lineOff}">${pLines.map(renderInlineMarkdown).join('<br>')}</p>`);
    }

    if (!html.length) {
      if (!bare) html.push('<p style="color:var(--text-muted)">（空内容）</p>');
    } else if (!bare) {
      html.push(renderBacklinksHtml());
    }
    return html.join('');
  }

  function renderEditorPreviewContent() {
    // 统一界面：不再有独立阅读模式，渲染即所见即所得编辑区
    if (isWysiwygMode()) renderWysiwygEditor(true);
  }

  function toggleEditorPreview() {
    // 兼容旧调用：阅读/编辑已统一，始终显示当前编辑模式（所见即所得或纯文本）
    applyEditorModeUi();
  }


  // ===== v1.17.0 图表全屏查看器：双手捏合缩放、单手平移、双击 1x/2.5x，只看不改 =====
  // 变换钳制（纯函数，可抽取测试）：scale 限 [fit*0.6, 5]，平移保证内容至少一部分留在屏内。
  function clampViewerTransform(t, stageW, stageH, contentW, contentH) {
    const fit = t.fitScale > 0 ? t.fitScale : 1;
    const scale = Math.max(fit * 0.6, Math.min(5, t.scale));
    const w = contentW * scale;
    const h = contentH * scale;
    const margin = 72;
    const clampAxis = (v, stage, size) => {
      if (size <= stage) {
        const center = (stage - size) / 2;
        return Math.max(center - margin, Math.min(center + margin, v));
      }
      return Math.max(stage - size - margin, Math.min(margin, v));
    };
    return {
      scale,
      fitScale: fit,
      tx: clampAxis(t.tx, stageW, w),
      ty: clampAxis(t.ty, stageH, h)
    };
  }

  function viewerFitTransform(stageW, stageH, contentW, contentH) {
    const fitScale = Math.min(stageW / Math.max(1, contentW), stageH / Math.max(1, contentH), 1.6);
    return clampViewerTransform({
      scale: fitScale,
      fitScale,
      tx: (stageW - contentW * fitScale) / 2,
      ty: (stageH - contentH * fitScale) / 2
    }, stageW, stageH, contentW, contentH);
  }

  function isChartViewerOpen() {
    const el = $('chartViewer');
    return !!el && !el.classList.contains('hidden');
  }

  function applyViewerTransform() {
    const v = ui.chartViewer;
    if (!v) return;
    const stage = $('chartViewerStage');
    const content = $('chartViewerContent');
    if (!stage || !content) return;
    const clamped = clampViewerTransform(v, stage.clientWidth, stage.clientHeight, v.contentW, v.contentH);
    v.scale = clamped.scale;
    v.tx = clamped.tx;
    v.ty = clamped.ty;
    content.style.transform = `translate(${v.tx.toFixed(1)}px, ${v.ty.toFixed(1)}px) scale(${v.scale.toFixed(4)})`;
  }

  // start/end 为正文行号；按块类型渲染只读内容（树按自然大小全展开）
  function openChartViewer(start, end) {
    commitWysEdit();
    const lines = $('editorBody').value.split(/\r?\n/);
    if (start < 0 || start >= lines.length) return;
    const fence = (lines[start] || '').trim().match(/^```\s*([A-Za-z]+)?/);
    const inner = lines.slice(start + 1, end);
    const parsedChart = fence ? parseChartBlock(fence[1], inner) : null;
    const parsedFlash = !parsedChart && fence ? parseFlashcardBlock(fence[1], inner) : null;
    let html = '';
    let title = '图表';
    let contentW = 640;
    if (parsedChart) {
      title = parsedChart.title || ({ tree: '树状图', bar: '柱状图', pie: '饼图', line: '折线图', heatmap: '打卡热力图', timeline: '时间轴', quadrant: '四象限图' }[parsedChart.type] || '图表');
      if (parsedChart.kind === 'tree') {
        const layout = layoutTreeNodes(parsedChart.nodes, {});
        contentW = Math.max(360, Math.ceil(layout.width) + 36);
      }
      html = `<div class="md-chart-block chart-viewer-block">${renderChartInnerHtml(parsedChart, { interactive: false, collapsed: {}, blockKey: `viewer${start}`, natural: true })}</div>`;
    } else if (parsedFlash) {
      title = parsedFlash.title || '闪卡';
      contentW = 520;
      const list = parsedFlash.cards.map((c, i) => `<div class="chart-viewer-flash-row"><span class="chart-viewer-flash-idx">${i + 1}</span><div><div class="chart-viewer-flash-q">${escapeHtml(c[0])}</div><div class="chart-viewer-flash-a">${escapeHtml(c[1])}</div></div></div>`).join('');
      html = `<div class="md-chart-block chart-viewer-block">${renderFlashcardInnerHtml(parsedFlash, { preview: true, blockKey: `viewer${start}` })}<div class="chart-viewer-flash-list">${list}</div></div>`;
    } else {
      // 表格：用渲染管线生成只读表格
      title = '表格';
      contentW = 640;
      html = `<div class="chart-viewer-table">${renderMarkdownPreview('', lines.slice(start, end + 1).join('\n'), { bare: true })}</div>`;
    }
    const wrap = document.querySelector('.editor-body-wrap');
    ui.chartViewer = {
      scale: 1, tx: 0, ty: 0, fitScale: 1,
      contentW, contentH: 100,
      savedScroll: wrap ? wrap.scrollTop : 0
    };
    $('chartViewerTitle').textContent = title;
    const content = $('chartViewerContent');
    content.style.width = `${contentW}px`;
    content.innerHTML = html;
    $('chartViewer').classList.remove('hidden');
    requestAnimationFrame(() => {
      const stage = $('chartViewerStage');
      ui.chartViewer.contentH = Math.max(60, content.scrollHeight);
      const fit = viewerFitTransform(stage.clientWidth, stage.clientHeight, contentW, ui.chartViewer.contentH);
      Object.assign(ui.chartViewer, fit);
      applyViewerTransform();
    });
  }

  function closeChartViewer() {
    if (!isChartViewerOpen()) return false;
    $('chartViewer').classList.add('hidden');
    $('chartViewerContent').innerHTML = '';
    const saved = ui.chartViewer ? ui.chartViewer.savedScroll : null;
    ui.chartViewer = null;
    if (saved != null) {
      const wrap = document.querySelector('.editor-body-wrap');
      if (wrap) wrap.scrollTop = saved;
    }
    return true;
  }

  function bindChartViewer() {
    const stage = $('chartViewerStage');
    if (!stage) return;
    $('btnCloseChartViewer').addEventListener('click', closeChartViewer);
    const pointers = new Map();
    let pinch = null;
    let pan = null;
    let lastTapAt = 0;
    let lastTapPos = null;
    stage.addEventListener('pointerdown', e => {
      if (!ui.chartViewer) return;
      // 左右边缘留给侧滑返回，不抢手势
      const rect = stage.getBoundingClientRect();
      if (e.clientX - rect.left < 36 || e.clientX - rect.left > rect.width - 36) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { stage.setPointerCapture(e.pointerId); } catch (_) {}
      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        pinch = {
          dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          scale: ui.chartViewer.scale,
          tx: ui.chartViewer.tx,
          ty: ui.chartViewer.ty
        };
        pan = null;
      } else if (pointers.size === 1) {
        pan = { x: e.clientX, y: e.clientY, tx: ui.chartViewer.tx, ty: ui.chartViewer.ty, moved: false };
      }
    });
    stage.addEventListener('pointermove', e => {
      if (!ui.chartViewer || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const rect = stage.getBoundingClientRect();
      if (pinch && pointers.size === 2) {
        e.preventDefault();
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const nextScale = pinch.scale * (dist / pinch.dist);
        const ratio = nextScale / pinch.scale;
        // 以捏合中心为锚点缩放，并跟随中心移动平移
        ui.chartViewer.scale = nextScale;
        ui.chartViewer.tx = (midX - rect.left) - ((pinch.midX - rect.left) - pinch.tx) * ratio;
        ui.chartViewer.ty = (midY - rect.top) - ((pinch.midY - rect.top) - pinch.ty) * ratio;
        applyViewerTransform();
      } else if (pan && pointers.size === 1) {
        const dx = e.clientX - pan.x;
        const dy = e.clientY - pan.y;
        if (Math.hypot(dx, dy) > 6) pan.moved = true;
        if (pan.moved) {
          e.preventDefault();
          ui.chartViewer.tx = pan.tx + dx;
          ui.chartViewer.ty = pan.ty + dy;
          applyViewerTransform();
        }
      }
    }, { passive: false });
    const endPointer = e => {
      const wasPan = pan;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) {
        pan = null;
        // 双击切换 1x（适配）/ 2.5x
        if (ui.chartViewer && wasPan && !wasPan.moved) {
          const now = Date.now();
          const rect = stage.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          if (now - lastTapAt < 340 && lastTapPos && Math.hypot(x - lastTapPos.x, y - lastTapPos.y) < 44) {
            lastTapAt = 0;
            lastTapPos = null;
            const v = ui.chartViewer;
            const zoomed = v.scale > v.fitScale * 1.25;
            if (zoomed) {
              const fit = viewerFitTransform(stage.clientWidth, stage.clientHeight, v.contentW, v.contentH);
              Object.assign(v, fit);
            } else {
              const target = v.fitScale * 2.5;
              const ratio = target / v.scale;
              v.tx = x - (x - v.tx) * ratio;
              v.ty = y - (y - v.ty) * ratio;
              v.scale = target;
            }
            applyViewerTransform();
          } else {
            lastTapAt = now;
            lastTapPos = { x, y };
          }
        }
      } else if (pointers.size === 1) {
        const only = [...pointers.values()][0];
        pan = { x: only.x, y: only.y, tx: ui.chartViewer ? ui.chartViewer.tx : 0, ty: ui.chartViewer ? ui.chartViewer.ty : 0, moved: true };
      }
    };
    stage.addEventListener('pointerup', endPointer);
    stage.addEventListener('pointercancel', endPointer);
    stage.addEventListener('wheel', e => {
      if (!ui.chartViewer) return;
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const v = ui.chartViewer;
      const target = v.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12);
      const ratio = target / v.scale;
      v.tx = x - (x - v.tx) * ratio;
      v.ty = y - (y - v.ty) * ratio;
      v.scale = target;
      applyViewerTransform();
    }, { passive: false });
  }

  // ===== v1.13.0 所见即所得编辑：统一阅读/编辑界面，点按文字块编辑，图表在渲染状态直接修改 =====
  // 分块模型：正文按块切分（围栏块/分割线/标题/表格/引用/列表/段落/空行），每块保留原文，
  // 未编辑时 joinNoteBlocks(segmentNoteBlocks(x)) 与 x 逐字一致；编辑一块不影响其他块原文。
  function segmentNoteBlocks(content) {
    const lines = String(content == null ? '' : content).split('\n');
    const segs = [];
    const push = (type, start, end) => {
      segs.push({ type, startLine: start, endLine: end, raw: lines.slice(start, end + 1).join('\n') });
    };
    const isSpecialStart = (idx) => {
      const l = lines[idx];
      const t = l.trim();
      return /^```/.test(t) || /^(#{1,6})\s+/.test(l) || isHrLine(l)
        || /^\s*>/.test(l) || /^\s*[-*+•]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)
        || (l.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1]));
    };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        let j = i;
        while (j < lines.length && !lines[j].trim()) j++;
        push('blank', i, j - 1);
        i = j;
        continue;
      }
      if (/^```/.test(trimmed)) {
        const lang = (trimmed.match(/^```\s*([A-Za-z]+)?/) || [])[1] || '';
        let j = i + 1;
        while (j < lines.length && !/^```/.test(lines[j].trim())) j++;
        const closed = j < lines.length;
        const inner = lines.slice(i + 1, closed ? j : lines.length);
        const end = closed ? j : lines.length - 1;
        let type = 'code';
        if (parseChartBlock(lang, inner)) type = 'chart';
        else if (parseFlashcardBlock(lang, inner)) type = 'flashcard';
        push(type, i, end);
        i = closed ? j + 1 : lines.length;
        continue;
      }
      if (/^(#{1,6})\s+/.test(line)) { push('heading', i, i); i++; continue; }
      if (isHrLine(line)) { push('divider', i, i); i++; continue; }
      if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        let j = i + 2;
        while (j < lines.length && lines[j].trim() && lines[j].includes('|')) j++;
        push('table', i, j - 1);
        i = j;
        continue;
      }
      if (/^\s*>/.test(line)) {
        let j = i;
        while (j < lines.length && /^\s*>/.test(lines[j])) j++;
        push('quote', i, j - 1);
        i = j;
        continue;
      }
      if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) {
        let j = i;
        while (j < lines.length && /^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[j])) j++;
        push('task', i, j - 1);
        i = j;
        continue;
      }
      if (/^\s*[-*+•]\s+/.test(line)) {
        let j = i;
        while (j < lines.length && /^\s*[-*+•]\s+/.test(lines[j]) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[j])) j++;
        push('list', i, j - 1);
        i = j;
        continue;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        let j = i;
        while (j < lines.length && /^\s*\d+[.)]\s+/.test(lines[j])) j++;
        push('list', i, j - 1);
        i = j;
        continue;
      }
      let j = i;
      while (j < lines.length && lines[j].trim() && !isSpecialStart(j)) j++;
      if (j === i) j++;
      push('paragraph', i, j - 1);
      i = j;
    }
    return segs;
  }

  function joinNoteBlocks(segs) {
    return segs.map(s => s.raw).join('\n');
  }

  // 在指定块之后插入新段落（尾部自动输入/块间空隙输入共用）；空草稿不写入，返回 null。
  function insertParagraphAfterBlock(segs, afterIdx, draft) {
    if (!draft || !draft.trim()) return null;
    const text = draft.replace(/\n+$/, '');
    const hasContent = segs.some(s => s.type !== 'blank');
    if (!hasContent) {
      return { segs: [{ type: 'paragraph', raw: text }], newIdx: 0 };
    }
    if (afterIdx < 0) {
      return { segs: [{ type: 'paragraph', raw: text }, { type: 'blank', raw: '' }, ...segs], newIdx: 0 };
    }
    const at = Math.min(afterIdx, segs.length - 1);
    const nextSegs = segs.slice();
    nextSegs.splice(at + 1, 0, { type: 'blank', raw: '' }, { type: 'paragraph', raw: text });
    return { segs: nextSegs, newIdx: at + 2 };
  }

  // 长按拖动排序：以「非空块 + 其后空行分隔」为单位移动，块原文与分隔空行原样保留。
  function noteBlockUnits(segs) {
    const units = [];
    let pending = [];
    segs.forEach((seg, idx) => {
      if (seg.type === 'blank') {
        if (units.length) units[units.length - 1].segs.push(seg);
        else pending.push(seg);
        return;
      }
      units.push({ segs: [...pending, seg], segIdx: idx });
      pending = [];
    });
    if (!units.length && pending.length) units.push({ segs: pending, segIdx: -1 });
    return units;
  }

  function moveNoteBlock(segs, fromIdx, insertBeforeIdx) {
    const units = noteBlockUnits(segs);
    const fromUnit = units.findIndex(u => u.segIdx === fromIdx);
    if (fromUnit < 0) return segs.slice();
    let targetUnit = units.length;
    if (insertBeforeIdx < segs.length) {
      const found = units.findIndex(u => u.segIdx >= insertBeforeIdx);
      if (found >= 0) targetUnit = found;
    }
    if (targetUnit === fromUnit || targetUnit === fromUnit + 1) return segs.slice();
    const [moved] = units.splice(fromUnit, 1);
    if (targetUnit > fromUnit) targetUnit--;
    units.splice(targetUnit, 0, moved);
    return units.flatMap(u => u.segs);
  }

  function isWysiwygMode() {
    return ui.editorMode !== 'raw';
  }

  // v1.17.0 无框内联编辑：点哪里就在哪里打字，与渲染文字同位置同字号，
  // 没有卡片框/底色/按钮；失焦自动提交，删空自动移除（撤销兜底）。
  function wysEditingHtml(segIdx, draft, segType) {
    return `<div class="wys-block wys-editing wys-edit-${segType || 'paragraph'}" data-seg-idx="${segIdx}">
      <textarea class="wys-edit-textarea" id="wysEditTextarea" placeholder="输入内容…" autocomplete="off">${escapeHtml(draft)}</textarea>
    </div>`;
  }

  function renderWysiwygEditor(preserveScroll) {
    const el = $('editorWysiwyg');
    if (!el) return;
    const wrap = document.querySelector('.editor-body-wrap');
    const prevScroll = preserveScroll && wrap ? wrap.scrollTop : 0;
    const segs = segmentNoteBlocks($('editorBody').value);
    const hasContent = segs.some(s => s.type !== 'blank');
    const html = [];
    const virtualHtml = () => wysEditingHtml(-2, ui.wysDraft || '', 'paragraph');
    if (ui.wysEditIdx === -2 && ui.wysInsertAfterIdx < 0) html.push(virtualHtml());
    if (!hasContent && ui.wysEditIdx !== -2) {
      html.push('<div class="wys-placeholder" data-wys-placeholder="1">点按开始记录…</div>');
    } else {
      segs.forEach((seg, idx) => {
        if (ui.wysEditIdx === idx) {
          html.push(wysEditingHtml(idx, ui.wysDraft != null ? ui.wysDraft : seg.raw, seg.type));
        } else if (seg.type === 'blank') {
          const nearDivider = (segs[idx - 1] && segs[idx - 1].type === 'divider') || (segs[idx + 1] && segs[idx + 1].type === 'divider');
          if (hasContent) html.push(`<div class="wys-blank${nearDivider ? ' wys-blank-tight' : ''}" data-seg-idx="${idx}" data-seg-type="blank" title="点按在此输入"></div>`);
        } else {
          const inner = renderMarkdownPreview('', seg.raw, { bare: true, lineOffset: seg.startLine });
          html.push(`<div class="wys-block wys-type-${seg.type}${idx === ui.wysSelectedIdx ? ' wys-selected' : ''}" data-seg-idx="${idx}" data-seg-type="${seg.type}">${inner || `<pre class="md-code-block"><code>${escapeHtml(seg.raw)}</code></pre>`}</div>`);
        }
        if (ui.wysEditIdx === -2 && ui.wysInsertAfterIdx === idx) html.push(virtualHtml());
        else if (seg.type !== 'blank' && idx + 1 < segs.length && segs[idx + 1].type !== 'blank' && ui.wysEditIdx !== idx) {
          const tightGap = seg.type === 'divider' || segs[idx + 1].type === 'divider';
          html.push(`<div class="wys-gap${tightGap ? ' wys-gap-tight' : ''}" data-wys-gap-after="${idx}" title="点按在此输入"></div>`);
        }
      });
    }
    // 尾部自动输入区：点按图表/最后一块下方的空白直接开始输入，不需要添加按钮
    const lastNonBlank = segs.reduce((acc, seg, idx) => (seg.type !== 'blank' ? idx : acc), -1);
    const virtualAtEnd = ui.wysEditIdx === -2 && ui.wysInsertAfterIdx >= lastNonBlank;
    if (hasContent && !virtualAtEnd) {
      html.push('<div class="wys-trailing" data-wys-trailing="1"><span class="wys-trailing-hint">点按继续记录…</span></div>');
    }
    if (ui.activeNote && !ui.activeNote.isDraft) {
      html.push(renderBacklinksHtml());
    }
    el.innerHTML = html.join('');
    if (preserveScroll && wrap) wrap.scrollTop = prevScroll;
    if (ui.inlineFocusField) {
      const field = ui.inlineFocusField;
      ui.inlineFocusField = null;
      setTimeout(() => {
        const inp = el.querySelector(`[data-inline-field="${field}"]`);
        if (inp) {
          inp.focus();
          try { inp.select(); } catch (_) {}
          inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 60);
    }
    const ta = $('wysEditTextarea');
    if (ta) {
      autoGrowWysTextarea(ta);
      if (ui.wysFocusPending) {
        ui.wysFocusPending = false;
        setTimeout(() => {
          ta.focus();
          const pos = ta.value.length;
          try { ta.setSelectionRange(pos, pos); } catch (_) {}
          ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 60);
      }
    }
  }

  function autoGrowWysTextarea(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(30, ta.scrollHeight + 2)}px`;
  }

  function applyEditorModeUi() {
    ui.editorPreviewMode = false;
    const wys = isWysiwygMode();
    $('editorTitle').classList.remove('hidden');
    $('editorPreview').classList.add('hidden');
    $('editorTextareaBox').classList.toggle('hidden', wys);
    $('editorWysiwyg').classList.toggle('hidden', !wys);
    const toolBar = $('editorToolBar');
    if (toolBar) toolBar.classList.remove('hidden');
    if (wys) renderWysiwygEditor(true);
    updateUndoRedoButtons();
  }

  function setEditorMode(mode) {
    commitWysEdit();
    ui.editorMode = mode === 'raw' ? 'raw' : 'wysiwyg';
    try { localStorage.setItem('mdnotes_editor_mode', ui.editorMode); } catch (_) {}
    applyEditorModeUi();
    showToast(ui.editorMode === 'raw' ? '已切换到纯文本编辑（Markdown 源码）' : '已切换到所见即所得编辑');
    if (ui.editorMode === 'raw') setTimeout(() => $('editorBody').focus(), 60);
  }

  function startWysEdit(idx) {
    if (ui.wysEditIdx === idx) return;
    commitWysEdit();
    const segs = segmentNoteBlocks($('editorBody').value);
    const seg = segs[idx];
    if (!seg) return;
    ui.wysEditIdx = idx;
    ui.wysSelectedIdx = idx;
    ui.wysEditOriginal = seg.raw;
    ui.wysDraft = seg.type === 'blank' ? '' : seg.raw;
    ui.wysFocusPending = true;
    renderWysiwygEditor(true);
  }

  function startWysNewParagraph(afterIdx, initialDraft) {
    commitWysEdit();
    ui.wysEditIdx = -2;
    ui.wysInsertAfterIdx = afterIdx;
    ui.wysEditOriginal = '';
    ui.wysDraft = initialDraft || '';
    ui.wysFocusPending = true;
    renderWysiwygEditor(true);
  }

  function wysRemoveSegment(segs, idx) {
    const next = segs.slice();
    next.splice(idx, 1);
    if (idx < next.length && next[idx].type === 'blank') next.splice(idx, 1);
    else if (idx > 0 && next[idx - 1] && next[idx - 1].type === 'blank') next.splice(idx - 1, 1);
    return next;
  }

  function commitWysEdit() {
    if (ui.wysEditIdx === -1 || ui.wysCommitting) return;
    const ta = $('wysEditTextarea');
    const draft = ta ? ta.value : (ui.wysDraft || '');
    ui.wysCommitting = true;
    try {
      if (ui.wysEditIdx === -2) {
        const afterIdx = ui.wysInsertAfterIdx;
        ui.wysEditIdx = -1;
        ui.wysDraft = null;
        const inserted = insertParagraphAfterBlock(segmentNoteBlocks($('editorBody').value), afterIdx, draft);
        if (inserted) {
          ui.wysSelectedIdx = inserted.newIdx;
          applyEditorBodyEdit(joinNoteBlocks(inserted.segs), 0);
        }
        renderWysiwygEditor(true);
        return;
      }
      const idx = ui.wysEditIdx;
      const original = ui.wysEditOriginal;
      ui.wysEditIdx = -1;
      ui.wysDraft = null;
      if (draft === original) {
        renderWysiwygEditor(true);
        return;
      }
      const segs = segmentNoteBlocks($('editorBody').value);
      if (!segs[idx]) { renderWysiwygEditor(true); return; }
      let nextSegs;
      if (!draft.trim()) {
        nextSegs = wysRemoveSegment(segs, idx);
        ui.wysSelectedIdx = Math.max(0, idx - 1);
      } else if (segs[idx].type === 'blank') {
        const text = draft.replace(/\n+$/, '');
        const parts = [];
        if (idx > 0) parts.push({ type: 'blank', raw: '' });
        parts.push({ type: 'paragraph', raw: text });
        if (idx < segs.length - 1) parts.push({ type: 'blank', raw: '' });
        nextSegs = segs.slice();
        nextSegs.splice(idx, 1, ...parts);
        ui.wysSelectedIdx = idx + (idx > 0 ? 1 : 0);
      } else {
        nextSegs = segs.slice();
        nextSegs[idx] = { ...segs[idx], raw: draft.replace(/\n+$/, '') };
        ui.wysSelectedIdx = idx;
      }
      applyEditorBodyEdit(joinNoteBlocks(nextSegs), 0);
      renderWysiwygEditor(true);
    } finally {
      ui.wysCommitting = false;
    }
  }

  function cancelWysEdit() {
    if (ui.wysEditIdx === -1) return;
    if (ui.wysEditIdx >= 0) {
      const segs = segmentNoteBlocks($('editorBody').value);
      if (segs[ui.wysEditIdx]) {
        segs[ui.wysEditIdx] = { ...segs[ui.wysEditIdx], raw: ui.wysEditOriginal };
        $('editorBody').value = joinNoteBlocks(segs);
        if (ui.activeNote) ui.activeNote.content = $('editorBody').value;
        updateEditorInfoBar();
        scheduleAutoSave();
      }
    }
    ui.wysEditIdx = -1;
    ui.wysDraft = null;
    renderWysiwygEditor(true);
  }


  function insertWysBlock(blockText) {
    commitWysEdit();
    const segs = segmentNoteBlocks($('editorBody').value);
    const hasContent = segs.some(s => s.type !== 'blank');
    let nextSegs;
    let newIdx;
    if (!hasContent) {
      nextSegs = [{ type: 'chart', raw: blockText }, { type: 'blank', raw: '' }];
      newIdx = 0;
    } else {
      let idx = ui.wysSelectedIdx;
      if (idx < 0 || idx >= segs.length) idx = segs.length - 1;
      while (idx > 0 && segs[idx].type === 'blank') idx--;
      nextSegs = segs.slice();
      nextSegs.splice(idx + 1, 0, { type: 'blank', raw: '' }, { type: 'chart', raw: blockText });
      newIdx = idx + 2;
    }
    ui.wysSelectedIdx = newIdx;
    applyEditorBodyEdit(joinNoteBlocks(nextSegs), 0);
    renderWysiwygEditor(true);
    setTimeout(() => {
      const el = $('editorWysiwyg').querySelector(`[data-seg-idx="${newIdx}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  }

  function onWysTextareaInput(ta) {
    if (ui.listMode === 'number') {
      const r = renumberWithCursor(ta.value, ta.selectionStart);
      if (r.text !== ta.value) {
        ta.value = r.text;
        try { ta.setSelectionRange(r.pos, r.pos); } catch (_) {}
      }
    }
    autoGrowWysTextarea(ta);
    ui.wysDraft = ta.value;
    if (ui.wysEditIdx < 0) return; // 虚拟新段落提交时才写入正文
    const segs = segmentNoteBlocks($('editorBody').value);
    if (!segs[ui.wysEditIdx]) return;
    segs[ui.wysEditIdx] = { ...segs[ui.wysEditIdx], raw: ta.value };
    $('editorBody').value = joinNoteBlocks(segs);
    if (ui.activeNote) ui.activeNote.content = $('editorBody').value;
    maybeTakeInitialHistorySnapshot();
    updateEditorInfoBar();
    scheduleAutoSave();
  }

  // ===== v1.5.0 页内查找替换 & 文档大纲 =====
  function syncFindHighlightsScroll() {
    if (!ui.findOpen) return;
    $('editorFindHighlights').scrollTop = $('editorBody').scrollTop;
  }

  function openEditorFindBar(showReplace = true) {
    if (!ui.activeNote) return;
    if (isWysiwygMode()) setEditorMode('raw');
    ui.findOpen = true;
    ui.findReplaceVisible = !!showReplace;
    $('editorFindBar').classList.remove('hidden');
    $('editorReplaceRow').classList.toggle('hidden', !ui.findReplaceVisible);
    $('btnFindToggleReplace').classList.toggle('active', ui.findReplaceVisible);
    $('editorFindHighlights').classList.remove('hidden');
    updateEditorFindMatches(false);
    setTimeout(() => $('editorFindInput').focus(), 40);
  }

  function closeEditorFindBar() {
    ui.findOpen = false;
    ui.findMatches = [];
    ui.findIndex = -1;
    $('editorFindBar').classList.add('hidden');
    $('editorFindHighlights').classList.add('hidden');
    $('editorFindHighlights').innerHTML = '';
    $('editorFindCount').textContent = '0/0';
  }

  function scrollFindMatchIntoView(match) {
    if (!match) return;
    const hl = $('editorFindHighlights');
    const curMark = hl.querySelector('mark.current');
    if (curMark) {
      const ta = $('editorBody');
      const target = Math.max(0, curMark.offsetTop - Math.floor(ta.clientHeight * 0.35));
      ta.scrollTop = target;
      hl.scrollTop = target;
      const wrap = document.querySelector('.editor-body-wrap');
      if (wrap && ta.scrollHeight <= ta.clientHeight + 2) {
        wrap.scrollTop = Math.max(0, curMark.offsetTop + $('editorTitle').offsetHeight - 60);
      }
    }
  }

  function updateEditorFindMatches(keepIndex = false) {
    if (!ui.findOpen) return;
    const text = $('editorBody').value || '';
    const query = $('editorFindInput').value || '';
    const hl = $('editorFindHighlights');
    if (!query) {
      ui.findMatches = [];
      ui.findIndex = -1;
      $('editorFindCount').textContent = '0/0';
      hl.textContent = text + '\n';
      syncFindHighlightsScroll();
      return;
    }

    const qLower = query.toLowerCase();
    const tLower = text.toLowerCase();
    const matches = [];
    let pos = 0;
    while (pos <= tLower.length - qLower.length) {
      const found = tLower.indexOf(qLower, pos);
      if (found === -1) break;
      matches.push({ start: found, end: found + query.length });
      pos = found + query.length;
    }
    ui.findMatches = matches;
    if (!matches.length) {
      ui.findIndex = -1;
      $('editorFindCount').textContent = '0/0';
      hl.textContent = text + '\n';
      syncFindHighlightsScroll();
      return;
    }

    if (keepIndex && ui.findIndex >= 0 && ui.findIndex < matches.length) {
      // 保留当前索引
    } else if (ui.findIndex >= matches.length) {
      ui.findIndex = matches.length - 1;
    } else {
      ui.findIndex = 0;
    }
    $('editorFindCount').textContent = `${ui.findIndex + 1}/${matches.length}`;

    let html = '';
    let cursor = 0;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      html += escapeHtml(text.slice(cursor, m.start));
      html += `<mark class="find-hl ${i === ui.findIndex ? 'current' : ''}">${escapeHtml(text.slice(m.start, m.end))}</mark>`;
      cursor = m.end;
    }
    html += escapeHtml(text.slice(cursor)) + '\n';
    hl.innerHTML = html;
    syncFindHighlightsScroll();
    scrollFindMatchIntoView(matches[ui.findIndex]);
  }

  function stepEditorFind(delta) {
    if (!ui.findMatches.length) return;
    const len = ui.findMatches.length;
    ui.findIndex = (ui.findIndex + delta + len) % len;
    updateEditorFindMatches(true);
  }

  function replaceCurrentMatch() {
    if (!ui.findMatches.length || ui.findIndex < 0) {
      showToast('没有可替换的匹配项');
      return;
    }
    const ta = $('editorBody');
    const replacement = $('editorReplaceInput').value;
    const m = ui.findMatches[ui.findIndex];
    maybeTakeInitialHistorySnapshot();
    pushUndoSnapshot();
    const val = ta.value;
    ta.value = val.slice(0, m.start) + replacement + val.slice(m.end);
    ui.activeNote.content = ta.value;
    pushUndoSnapshot();
    updateEditorInfoBar();
    scheduleAutoSave();
    updateEditorFindMatches(true);
    showToast('已替换 1 处');
  }

  function replaceAllMatches() {
    const query = $('editorFindInput').value || '';
    if (!query || !ui.findMatches.length) {
      showToast('没有可替换的匹配项');
      return;
    }
    const ta = $('editorBody');
    const replacement = $('editorReplaceInput').value;
    const count = ui.findMatches.length;
    maybeTakeInitialHistorySnapshot();
    pushUndoSnapshot();
    const val = ta.value;
    let out = '';
    let cursor = 0;
    for (const m of ui.findMatches) {
      out += val.slice(cursor, m.start) + replacement;
      cursor = m.end;
    }
    out += val.slice(cursor);
    ta.value = out;
    ui.activeNote.content = out;
    pushUndoSnapshot();
    updateEditorInfoBar();
    scheduleAutoSave();
    updateEditorFindMatches(false);
    showToast(`已全部替换 ${count} 处`);
  }

  function extractMarkdownOutline(content) {
    const lines = String(content || '').split(/\r?\n/);
    const outline = [];
    let inFence = false;
    let offset = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
      } else if (!inFence) {
        const hm = line.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
        if (hm) {
          outline.push({
            level: hm[1].length,
            text: hm[2].trim(),
            lineIdx: i,
            charOffset: offset,
            rawLength: line.length
          });
        }
      }
      offset += line.length + 1;
    }
    return outline;
  }

  function jumpToOutlineItem(item) {
    if (!item) return;
    if (isWysiwygMode()) {
      const el = $('editorWysiwyg').querySelector(`[data-line-idx="${item.lineIdx}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.remove('md-jump-flash');
        void el.offsetWidth;
        el.classList.add('md-jump-flash');
      }
      return;
    }
    const ta = $('editorBody');
    ta.focus();
    ta.setSelectionRange(item.charOffset, item.charOffset + item.rawLength);
    // 测量字符行高偏移以滚到可见区
    const mirror = document.createElement('div');
    const cs = window.getComputedStyle(ta);
    mirror.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;top:-9999px;left:0;width:${ta.clientWidth}px;font:${cs.font};line-height:${cs.lineHeight};white-space:pre-wrap;word-break:break-word;`;
    mirror.textContent = ta.value.slice(0, item.charOffset);
    document.body.appendChild(mirror);
    const y = mirror.scrollHeight;
    mirror.remove();
    ta.scrollTop = Math.max(0, y - 40);
    const wrap = document.querySelector('.editor-body-wrap');
    if (wrap && ta.scrollHeight <= ta.clientHeight + 2) {
      wrap.scrollTop = Math.max(0, y + $('editorTitle').offsetHeight - 40);
    }
    showToast(`已跳至：${item.text}`);
  }

  function openOutlineModal() {
    if (!ui.activeNote) return;
    const outline = extractMarkdownOutline($('editorBody').value);
    if (!outline.length) {
      showModal(
        `<div class="dialog-card">
          <h3 class="sheet-title">文档大纲</h3>
          <p class="dialog-msg">当前笔记暂无 Markdown 标题。<br>在正文中使用 # / ## / ### 即可自动生成目录大纲。</p>
          <div class="dialog-actions">
            <button class="pill-action-btn primary" id="outEmptyOk">知道了</button>
          </div>
        </div>`,
        { center: true }
      );
      $('outEmptyOk').onclick = closeModal;
      return;
    }
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">文档大纲（${outline.length} 节）</h3>
          <button class="pill-action-btn" id="outClose">关闭</button>
        </div>
        <div class="outline-list">
          ${outline.map((item, idx) => `<button class="outline-item" data-level="${item.level}" data-out-idx="${idx}" type="button">
            <span class="outline-badge">H${item.level}</span>
            <span class="outline-text">${escapeHtml(item.text)}</span>
          </button>`).join('')}
        </div>
      </div>`
    );
    $('outClose').onclick = closeModal;
    $('modalBackdrop').querySelectorAll('[data-out-idx]').forEach(btn => {
      btn.onclick = () => {
        const item = outline[Number(btn.getAttribute('data-out-idx'))];
        closeModal();
        setTimeout(() => jumpToOutlineItem(item), 50);
      };
    });
  }

  // ===== 离线 Canvas 渲染便签图片（支持每篇独立图 / 合并长图，零外部依赖） =====
  const SHARE_CANVAS_MAX_H = 16000;
  const SHARE_FONT = '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  const SHARE_MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  function canvasRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  function shareSpanFont(span, size, weight) {
    const bold = span.bold || weight === 'bold';
    const italic = span.italic ? 'italic ' : '';
    const family = span.code ? SHARE_MONO : SHARE_FONT;
    const px = span.code ? Math.max(16, Math.round(size * 0.88)) : size;
    return `${italic}${bold ? 'bold ' : ''}${px}px ${family}`;
  }

  function parseInlineCanvasSpans(rawText) {
    let s = String(rawText || '');
    s = s.replace(/\[\[([^\]\[\n]+)\]\]/g, (_, inner) => {
      const pipe = inner.indexOf('|');
      return (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
    });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt) => `[图片: ${alt || '未命名'}]`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text) => text);
    const spans = [];
    const pushText = (text, style) => {
      if (!text) return;
      spans.push({
        text,
        bold: !!style.bold,
        italic: !!style.italic,
        code: !!style.code,
        strike: !!style.strike
      });
    };
    let i = 0;
    while (i < s.length) {
      if (s[i] === '`') {
        const end = s.indexOf('`', i + 1);
        if (end > i + 1) {
          pushText(s.slice(i + 1, end), { code: true });
          i = end + 1;
          continue;
        }
      }
      if (s.startsWith('**', i) || s.startsWith('__', i)) {
        const mark = s.slice(i, i + 2);
        const end = s.indexOf(mark, i + 2);
        if (end > i + 2) {
          pushText(s.slice(i + 2, end), { bold: true });
          i = end + 2;
          continue;
        }
      }
      if (s.startsWith('~~', i)) {
        const end = s.indexOf('~~', i + 2);
        if (end > i + 2) {
          pushText(s.slice(i + 2, end), { strike: true });
          i = end + 2;
          continue;
        }
      }
      if (s[i] === '*' && s[i + 1] !== '*') {
        const end = s.indexOf('*', i + 1);
        if (end > i + 1 && s[end + 1] !== '*') {
          pushText(s.slice(i + 1, end), { italic: true });
          i = end + 1;
          continue;
        }
      }
      let j = i + 1;
      while (j < s.length && s[j] !== '`' && s[j] !== '*' && s[j] !== '_' && s[j] !== '~') j++;
      pushText(s.slice(i, j), {});
      i = j;
    }
    return spans.length ? spans : [{ text: '', bold: false, italic: false, code: false, strike: false }];
  }

  function wrapCanvasSpans(ctx, spans, maxWidth, size, weight) {
    const lines = [[]];
    let lineW = 0;
    const appendChar = (ch, span) => {
      ctx.font = shareSpanFont(span, size, weight);
      const w = ctx.measureText(ch).width || size * 0.6;
      if (lineW > 0 && lineW + w > maxWidth) {
        lines.push([]);
        lineW = 0;
      }
      const row = lines[lines.length - 1];
      const prev = row[row.length - 1];
      if (prev && prev.bold === span.bold && prev.italic === span.italic && prev.code === span.code && prev.strike === span.strike) {
        prev.text += ch;
      } else {
        row.push({ text: ch, bold: span.bold, italic: span.italic, code: span.code, strike: span.strike });
      }
      lineW += w;
    };
    spans.forEach(span => {
      for (const ch of String(span.text || '')) appendChar(ch, span);
    });
    return lines.filter(row => row.length).length ? lines.filter(row => row.length) : [[{ text: '', bold: false, italic: false, code: false, strike: false }]];
  }

  function parseNoteCanvasBlocks(content) {
    const lines = String(content || '').split(/\r?\n/);
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        i++;
        continue;
      }
      if (/^```/.test(trimmed)) {
        const fenceLang = (trimmed.match(/^```\s*([A-Za-z]+)?/) || [])[1] || '';
        i++;
        const codeLines = [];
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const parsedChart = parseChartBlock(fenceLang, codeLines);
        const parsedFlash = parsedChart ? null : parseFlashcardBlock(fenceLang, codeLines);
        if (parsedChart) blocks.push({ type: 'chart', parsed: parsedChart });
        else if (parsedFlash) blocks.push({ type: 'flashcard', parsed: parsedFlash });
        else blocks.push({ type: 'code', text: codeLines.join('\n') || ' ' });
        continue;
      }
      const hm = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (hm) {
        blocks.push({ type: 'heading', level: hm[1].length, text: hm[2] });
        i++;
        continue;
      }
      const hrStyle = detectHrStyle(trimmed);
      if (hrStyle) {
        blocks.push({ type: 'hr', style: hrStyle });
        i++;
        continue;
      }
      if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({ type: 'table', headers, rows });
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const qLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        blocks.push({ type: 'quote', text: qLines.join('\n') });
        continue;
      }
      if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
          const tm = lines[i].match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
          items.push({ checked: tm[1].toLowerCase() === 'x', text: tm[2] });
          i++;
        }
        blocks.push({ type: 'task', items });
        continue;
      }
      if (/^\s*[-*+•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i]) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+•]\s+/, ''));
          i++;
        }
        blocks.push({ type: 'ul', items });
        continue;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          const nm = lines[i].match(/^\s*(\d+)[.)]\s+(.*)$/);
          items.push({ n: nm[1], text: nm[2] });
          i++;
        }
        blocks.push({ type: 'ol', items });
        continue;
      }
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^```/.test(lines[i].trim()) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !isHrLine(lines[i]) &&
        !/^\s*[-*+•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        pLines.push(lines[i]);
        i++;
      }
      if (!pLines.length) {
        pLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: 'p', text: pLines.join('\n') });
    }
    if (!blocks.length) blocks.push({ type: 'p', text: '（空正文）' });
    return blocks;
  }

  function headingCanvasSize(level) {
    if (level <= 1) return 32;
    if (level === 2) return 28;
    if (level === 3) return 26;
    return 24;
  }

  function layoutStyledBlock(ctx, text, maxWidth, size, weight) {
    const paragraphs = String(text || '').split(/\n/);
    const lines = [];
    paragraphs.forEach(p => {
      wrapCanvasSpans(ctx, parseInlineCanvasSpans(p), maxWidth, size, weight).forEach(row => lines.push(row));
    });
    return lines;
  }

  function buildNoteCanvasLayout(note, palette, width) {
    const padX = 52;
    const padTop = 58;
    const padBottom = 50;
    const maxW = width - padX * 2;
    const title = note.title || (note.filename || '').replace(/\.md$/i, '') || '无标题';
    const measure = document.createElement('canvas').getContext('2d');
    const titleLines = wrapCanvasSpans(measure, [{ text: title, bold: true, italic: false, code: false, strike: false }], maxW, 34, 'bold');
    const blocks = parseNoteCanvasBlocks(note.content);
    const laid = [];
    let y = padTop + 26 + titleLines.length * 46 + 18;

    blocks.forEach(block => {
      if (block.type === 'heading') {
        const size = headingCanvasSize(block.level);
        const lines = layoutStyledBlock(measure, block.text, maxW, size, 'bold');
        const lineH = Math.round(size * 1.42);
        laid.push({ kind: 'text', x: padX, y, lines, size, weight: 'bold', color: palette.title, lineH });
        y += lines.length * lineH + 10;
        return;
      }
      if (block.type === 'hr') {
        laid.push({ kind: 'hr', x: padX, y: y + 9, w: maxW, style: block.style });
        y += 24;
        return;
      }
      if (block.type === 'chart') {
        const chartH = canvasChartHeight(block.parsed, maxW);
        laid.push({ kind: 'chart', x: padX, y, w: maxW, h: chartH, parsed: block.parsed });
        y += chartH + 16;
        return;
      }
      if (block.type === 'flashcard') {
        const size = 23;
        const lineH = 34;
        const lines = layoutStyledBlock(measure, flashcardPlainText(block.parsed), maxW - 36, size, 'normal');
        const boxH = 20 + lines.length * lineH;
        laid.push({ kind: 'quote', x: padX, y, w: maxW, h: boxH, lines, size, lineH });
        y += boxH + 12;
        return;
      }
      if (block.type === 'code') {
        const size = 20;
        const innerW = maxW - 24;
        const rawLines = String(block.text || '').split('\n');
        const lines = [];
        rawLines.forEach(l => {
          wrapCanvasSpans(measure, [{ text: l || ' ', bold: false, italic: false, code: true, strike: false }], innerW, size, 'normal')
            .forEach(row => lines.push(row));
        });
        const lineH = 30;
        const boxH = 16 + lines.length * lineH;
        laid.push({ kind: 'code', x: padX, y, w: maxW, h: boxH, lines, size, lineH });
        y += boxH + 12;
        return;
      }
      if (block.type === 'quote') {
        const size = 23;
        const lines = layoutStyledBlock(measure, block.text, maxW - 28, size, 'normal');
        const lineH = 34;
        const boxH = 12 + lines.length * lineH;
        laid.push({ kind: 'quote', x: padX, y, w: maxW, h: boxH, lines, size, lineH });
        y += boxH + 12;
        return;
      }
      if (block.type === 'ul' || block.type === 'ol' || block.type === 'task') {
        const size = 24;
        const lineH = 36;
        const items = block.type === 'ol'
          ? block.items.map(it => ({ mark: `${it.n}.`, text: it.text }))
          : block.type === 'task'
            ? block.items.map(it => ({ mark: it.checked ? '☑' : '☐', text: it.text }))
            : block.items.map(it => ({ mark: '•', text: it }));
        items.forEach(item => {
          const lines = layoutStyledBlock(measure, item.text, maxW - 36, size, 'normal');
          laid.push({ kind: 'li', x: padX, y, mark: item.mark, lines, size, lineH });
          y += Math.max(1, lines.length) * lineH + 4;
        });
        y += 8;
        return;
      }
      if (block.type === 'table') {
        const cols = Math.max(1, block.headers.length);
        const colW = maxW / cols;
        const size = 20;
        const lineH = 30;
        const rows = [block.headers, ...block.rows];
        const laidRows = rows.map(row => {
          const cells = [];
          let rowH = lineH + 10;
          for (let c = 0; c < cols; c++) {
            const lines = layoutStyledBlock(measure, row[c] || '', colW - 12, size, c === 0 && row === block.headers ? 'bold' : 'normal');
            cells.push(lines);
            rowH = Math.max(rowH, lines.length * lineH + 10);
          }
          return { cells, rowH, header: row === block.headers };
        });
        const tableH = laidRows.reduce((s, r) => s + r.rowH, 0);
        laid.push({ kind: 'table', x: padX, y, w: maxW, colW, rows: laidRows, size, lineH, h: tableH });
        y += tableH + 12;
        return;
      }
      const size = 24;
      const lineH = 38;
      const lines = layoutStyledBlock(measure, block.text, maxW, size, 'normal');
      laid.push({ kind: 'text', x: padX, y, lines, size, weight: 'normal', color: palette.body, lineH });
      y += lines.length * lineH + 10;
    });

    const footerY = y + 28;
    const height = Math.max(360, footerY + padBottom);
    return { padX, padTop, padBottom, maxW, title, titleLines, laid, footerY, height, note };
  }

  // ===== v1.10.0/v1.11.0 分享图片中的图表绘制（与阅读视图同一套数据） =====
  function canvasTimelineHeights(parsed, innerW) {
    const textW = Math.max(160, innerW - 216);
    return parsed.events.map(ev => {
      const titleLines = wrapSvgLabel(ev[1], textW / 24, 6).length;
      const noteLines = ev[2] ? wrapSvgLabel(ev[2], textW / 22, 12).length : 0;
      return Math.max(66, titleLines * 34 + noteLines * 31 + 22);
    });
  }

  function canvasQuadrantCellHeight(parsed, cellW) {
    let maxH = 158;
    QUADRANT_LABELS.forEach((label, qi) => {
      const names = parsed.items.filter(it => it[1] === qi).map(it => it[0]);
      let rowW = 0;
      let rows = names.length ? 1 : 1;
      names.forEach(name => {
        const units = [...String(name)].reduce((s, ch) => s + (/[\u1100-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
        const pillW = Math.min(cellW - 36, units * 22 + 34);
        if (rowW > 0 && rowW + pillW + 10 > cellW - 36) {
          rows++;
          rowW = pillW;
        } else {
          rowW += (rowW ? 10 : 0) + pillW;
        }
      });
      maxH = Math.max(maxH, 64 + rows * 44 + 18);
    });
    return maxH;
  }

  function canvasChartHeight(parsed, maxW) {
    const titleH = parsed.title ? 44 : 8;
    const innerW = maxW - 52;
    if (parsed.kind === 'tree') {
      const layout = layoutTreeNodes(parsed.nodes, {});
      const scale = Math.min(1.7, innerW / Math.max(1, layout.width));
      if (scale < 0.85) return titleH + layout.visibleCount * 52 + 20; // 大纲式逐行
      return titleH + layout.height * scale + 20;
    }
    if (parsed.type === 'heatmap') {
      const dim = daysInMonth(parsed.year, parsed.month);
      const firstOffset = (new Date(parsed.year, parsed.month - 1, 1).getDay() + 6) % 7;
      const weeks = Math.ceil((firstOffset + dim) / 7);
      const cell = (innerW - 6 * 9) / 7;
      return titleH + 42 + 36 + weeks * (cell + 9) + 48;
    }
    if (parsed.type === 'timeline') {
      return titleH + canvasTimelineHeights(parsed, innerW).reduce((a, b) => a + b, 0) + 26;
    }
    if (parsed.type === 'quadrant') {
      const cellW = (innerW - 14) / 2;
      return titleH + canvasQuadrantCellHeight(parsed, cellW) * 2 + 14 + 26;
    }
    if (parsed.type === 'pie') {
      return titleH + Math.max(270, parsed.rows.length * 46 + 30);
    }
    if (parsed.type === 'line') return titleH + 330;
    if (parsed.rows.length > 7) return titleH + parsed.rows.length * 52 + 20;
    return titleH + 330;
  }

  function drawCanvasChart(ctx, item, palette) {
    const { x, y, w, parsed } = item;
    ctx.save();
    ctx.fillStyle = palette.codeBg;
    canvasRoundRect(ctx, x, y, w, item.h, 18);
    ctx.fill();
    let top = y + 14;
    if (parsed.title) {
      ctx.fillStyle = palette.title;
      ctx.font = `bold 27px ${SHARE_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(parsed.title, x + w / 2, top + 24, w - 40);
      ctx.textAlign = 'left';
      top += 44;
    }
    const innerX = x + 26;
    const innerW = w - 52;
    const innerH = item.h - (top - y) - 18;

    if (parsed.kind === 'tree') {
      const layout = layoutTreeNodes(parsed.nodes, {});
      const scale = Math.min(1.7, innerW / Math.max(1, layout.width));
      if (scale < 0.85) {
        // 节点多：大纲式逐行绘制，与笔记内一致，不重叠
        let rowY = top + 6;
        const walkOutline = node => {
          const indent = Math.min(node.level, 8) * 34;
          const isRoot = node.level === 0 && layout.roots.length === 1;
          ctx.font = `${isRoot ? 'bold ' : '600 '}24px ${SHARE_FONT}`;
          const textW = Math.min(innerW - indent - 44, ctx.measureText(node.text).width + 40);
          const nx = innerX + indent;
          if (isRoot) {
            const grad = ctx.createLinearGradient(nx, rowY, nx + textW, rowY + 42);
            grad.addColorStop(0, '#FFC65C');
            grad.addColorStop(1, '#F08A00');
            ctx.fillStyle = grad;
          } else {
            ctx.fillStyle = node.color;
            ctx.globalAlpha = 0.18;
          }
          canvasRoundRect(ctx, nx, rowY, Math.max(70, textW), 42, 21);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = node.color;
          ctx.lineWidth = 2.2;
          canvasRoundRect(ctx, nx, rowY, Math.max(70, textW), 42, 21);
          ctx.stroke();
          ctx.fillStyle = isRoot ? '#241600' : palette.title;
          ctx.textAlign = 'left';
          ctx.fillText(node.text, nx + 20, rowY + 30, Math.max(40, textW - 36));
          rowY += 52;
          node.children.forEach(walkOutline);
        };
        layout.roots.forEach(walkOutline);
      } else {
        const offsetX = innerX + (innerW - layout.width * scale) / 2;
        const fontSize = layout.fontSize * scale;
        const drawNode = node => {
          const cx = offsetX + node.cx * scale;
          const cy = top + 8 + node.cy * scale;
          node.children.forEach(child => {
            const childCx = offsetX + child.cx * scale;
            const childCy = top + 8 + child.cy * scale;
            ctx.strokeStyle = child.color;
            ctx.globalAlpha = 0.8;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(cx, cy + node.h * scale / 2);
            ctx.bezierCurveTo(cx, cy + node.h * scale / 2 + 30, childCx, childCy - child.h * scale / 2 - 30, childCx, childCy - child.h * scale / 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
            drawNode(child);
          });
          const nx = offsetX + node.x * scale;
          const ny = top + 8 + node.y * scale;
          const nw = node.w * scale;
          const nh = node.h * scale;
          const isRoot = node.level === 0 && layout.roots.length === 1;
          if (isRoot) {
            const grad = ctx.createLinearGradient(nx, ny, nx + nw, ny + nh);
            grad.addColorStop(0, '#FFC65C');
            grad.addColorStop(1, '#F08A00');
            ctx.fillStyle = grad;
          } else {
            ctx.fillStyle = node.color;
            ctx.globalAlpha = 0.18;
          }
          canvasRoundRect(ctx, nx, ny, nw, nh, Math.min(26, nh / 2));
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = node.color;
          ctx.lineWidth = 2.4;
          canvasRoundRect(ctx, nx, ny, nw, nh, Math.min(26, nh / 2));
          ctx.stroke();
          ctx.fillStyle = isRoot ? '#241600' : palette.title;
          ctx.font = `${isRoot ? 'bold ' : '600 '}${fontSize}px ${SHARE_FONT}`;
          ctx.textAlign = 'center';
          node.lines.forEach((ln, li) => {
            ctx.fillText(ln, nx + nw / 2, cy + (li - (node.lines.length - 1) / 2) * (fontSize + 5) + fontSize * 0.36);
          });
          ctx.textAlign = 'left';
        };
        layout.roots.forEach(drawNode);
      }
    } else if (parsed.type === 'line') {
      const rows = parsed.rows;
      const values = rows.map(r => Number(r[1]) || 0);
      let maxV = Math.max(...values);
      let minV = Math.min(...values);
      if (maxV === minV) { maxV += 1; minV -= 1; }
      const rangePad = (maxV - minV) * 0.12;
      maxV += rangePad;
      minV -= rangePad;
      const plotLeft = innerX + 34;
      const plotRight = innerX + innerW - 34;
      const plotTop = top + 48;
      const plotBottom = top + innerH - 58;
      const xOf = i => (rows.length === 1 ? innerX + innerW / 2 : plotLeft + (i / (rows.length - 1)) * (plotRight - plotLeft));
      const yOf = v => plotBottom - ((v - minV) / (maxV - minV)) * (plotBottom - plotTop);
      const pts = rows.map((r, i) => [xOf(i), yOf(Number(r[1]) || 0)]);
      ctx.strokeStyle = palette.muted;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 7]);
      [0.25, 0.55, 0.85].forEach(f => {
        const gy = plotTop + (plotBottom - plotTop) * f;
        ctx.beginPath();
        ctx.moveTo(innerX, gy);
        ctx.lineTo(innerX + innerW, gy);
        ctx.stroke();
      });
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = palette.muted;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(innerX, plotBottom);
      ctx.lineTo(innerX + innerW, plotBottom);
      ctx.stroke();
      const traceSmooth = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[Math.max(0, i - 1)];
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const p3 = pts[Math.min(pts.length - 1, i + 2)];
          ctx.bezierCurveTo(
            p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
            p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6,
            p2[0], p2[1]
          );
        }
      };
      if (pts.length > 1) {
        const grad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
        grad.addColorStop(0, 'rgba(245, 166, 35, 0.32)');
        grad.addColorStop(1, 'rgba(245, 166, 35, 0.02)');
        traceSmooth();
        ctx.lineTo(pts[pts.length - 1][0], plotBottom);
        ctx.lineTo(pts[0][0], plotBottom);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        traceSmooth();
        ctx.strokeStyle = '#F5A623';
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      const labelStep = Math.max(1, Math.ceil(rows.length / 7));
      rows.forEach((r, i) => {
        const [cx, cy] = pts[i];
        ctx.beginPath();
        ctx.arc(cx, cy, rows.length > 24 ? 5 : 7.5, 0, Math.PI * 2);
        ctx.fillStyle = palette.card;
        ctx.fill();
        ctx.strokeStyle = '#F5A623';
        ctx.lineWidth = 3.6;
        ctx.stroke();
        const v = Number(r[1]) || 0;
        if (rows.length <= 10 || i === 0 || i === rows.length - 1 || v === Math.max(...values) || v === Math.min(...values)) {
          ctx.fillStyle = palette.title;
          ctx.font = `bold 22px ${SHARE_FONT}`;
          ctx.textAlign = 'center';
          ctx.fillText(formatChartValue(v), cx, cy - 18 < plotTop - 14 ? cy + 34 : cy - 18);
        }
        if (i % labelStep === 0 || i === rows.length - 1) {
          ctx.fillStyle = palette.body;
          ctx.font = `21px ${SHARE_FONT}`;
          ctx.textAlign = i === 0 && rows.length > 1 ? 'left' : i === rows.length - 1 && rows.length > 1 ? 'right' : 'center';
          const lx = ctx.textAlign === 'left' ? Math.max(innerX, cx - 6) : ctx.textAlign === 'right' ? Math.min(innerX + innerW, cx + 6) : cx;
          ctx.fillText(wrapSvgLabel(r[0], 5, 1)[0], lx, plotBottom + 36);
        }
        ctx.textAlign = 'left';
      });
    } else if (parsed.type === 'heatmap') {
      const st = heatmapStats(parsed);
      const now = new Date();
      const isCurrentMonth = now.getFullYear() === parsed.year && now.getMonth() + 1 === parsed.month;
      const today = isCurrentMonth ? now.getDate() : -1;
      ctx.fillStyle = palette.body;
      ctx.font = `600 23px ${SHARE_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(
        `${parsed.year}年${parsed.month}月 · 打卡 ${st.count} 天 · 最长连续 ${st.longest} 天`
          + (isCurrentMonth && st.current > 0 ? ` · 当前连续 ${st.current} 天` : ''),
        innerX + innerW / 2, top + 30, innerW
      );
      const gap = 9;
      const cell = (innerW - gap * 6) / 7;
      const gridTop = top + 42 + 36;
      ctx.font = `20px ${SHARE_FONT}`;
      ctx.fillStyle = palette.muted;
      ['一', '二', '三', '四', '五', '六', '日'].forEach((w, i) => {
        ctx.fillText(w, innerX + i * (cell + gap) + cell / 2, top + 42 + 22);
      });
      const dim = daysInMonth(parsed.year, parsed.month);
      const firstOffset = (new Date(parsed.year, parsed.month - 1, 1).getDay() + 6) % 7;
      const levelFill = [palette.card, 'rgba(245, 166, 35, 0.28)', 'rgba(245, 166, 35, 0.58)', '#F5A623'];
      for (let d = 1; d <= dim; d++) {
        const idx = firstOffset + d - 1;
        const col = idx % 7;
        const row = Math.floor(idx / 7);
        const cx = innerX + col * (cell + gap);
        const cy = gridTop + row * (cell + gap);
        const level = parsed.days[d] || 0;
        ctx.fillStyle = levelFill[level];
        canvasRoundRect(ctx, cx, cy, cell, cell, 13);
        ctx.fill();
        ctx.strokeStyle = d === today ? '#F5A623' : palette.muted;
        ctx.globalAlpha = d === today ? 1 : 0.35;
        ctx.lineWidth = d === today ? 3.4 : 1.4;
        canvasRoundRect(ctx, cx, cy, cell, cell, 13);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = level >= 2 ? '#241600' : palette.body;
        ctx.font = `${level === 3 ? 'bold ' : '600 '}21px ${SHARE_FONT}`;
        ctx.fillText(String(d), cx + cell / 2, cy + cell / 2 + 7);
      }
      const weeks = Math.ceil((firstOffset + dim) / 7);
      const legendY = gridTop + weeks * (cell + gap) + 26;
      ctx.font = `20px ${SHARE_FONT}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'right';
      let lx = innerX + innerW;
      ctx.fillText('多', lx, legendY + 6);
      lx -= 34;
      for (let level = 3; level >= 0; level--) {
        ctx.fillStyle = levelFill[level];
        canvasRoundRect(ctx, lx - 22, legendY - 11, 22, 22, 6);
        ctx.fill();
        ctx.strokeStyle = palette.muted;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 1.4;
        canvasRoundRect(ctx, lx - 22, legendY - 11, 22, 22, 6);
        ctx.stroke();
        ctx.globalAlpha = 1;
        lx -= 30;
      }
      ctx.fillStyle = palette.muted;
      ctx.fillText('少', lx, legendY + 6);
      ctx.textAlign = 'left';
    } else if (parsed.type === 'timeline') {
      const heights = canvasTimelineHeights(parsed, innerW);
      const railX = innerX + 176;
      const textX = railX + 40;
      const textW = Math.max(160, innerW - 216);
      let cy = top + 10;
      const grad = ctx.createLinearGradient(0, cy, 0, cy + heights.reduce((a, b) => a + b, 0));
      grad.addColorStop(0, 'rgba(245, 166, 35, 0.15)');
      grad.addColorStop(0.5, 'rgba(245, 166, 35, 0.75)');
      grad.addColorStop(1, 'rgba(245, 166, 35, 0.15)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(railX, cy + 14);
      ctx.lineTo(railX, cy + heights.reduce((a, b) => a + b, 0) - 24);
      ctx.stroke();
      parsed.events.forEach((ev, i) => {
        ctx.fillStyle = palette.muted;
        ctx.font = `600 21px ${SHARE_FONT}`;
        ctx.textAlign = 'right';
        wrapSvgLabel(ev[0], 7, 2).forEach((ln, li) => {
          ctx.fillText(ln, railX - 26, cy + 28 + li * 27);
        });
        ctx.beginPath();
        ctx.arc(railX, cy + 20, 10, 0, Math.PI * 2);
        ctx.fillStyle = '#F5A623';
        ctx.fill();
        ctx.strokeStyle = palette.card;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.textAlign = 'left';
        let ty = cy + 28;
        ctx.fillStyle = palette.title;
        ctx.font = `bold 25px ${SHARE_FONT}`;
        wrapSvgLabel(ev[1], textW / 24, 6).forEach(ln => {
          ctx.fillText(ln, textX, ty, textW);
          ty += 34;
        });
        if (ev[2]) {
          ctx.fillStyle = palette.muted;
          ctx.font = `22px ${SHARE_FONT}`;
          wrapSvgLabel(ev[2], textW / 22, 12).forEach(ln => {
            ctx.fillText(ln, textX, ty, textW);
            ty += 31;
          });
        }
        cy += heights[i];
      });
    } else if (parsed.type === 'quadrant') {
      const gap = 14;
      const cellW = (innerW - gap) / 2;
      const cellH = canvasQuadrantCellHeight(parsed, cellW);
      const fills = ['rgba(239, 111, 108, 0.13)', 'rgba(245, 166, 35, 0.14)', 'rgba(78, 168, 222, 0.13)', 'rgba(123, 201, 80, 0.11)'];
      QUADRANT_DISPLAY_ORDER.forEach((qi, pos) => {
        const cx = innerX + (pos % 2) * (cellW + gap);
        const cy = top + 8 + Math.floor(pos / 2) * (cellH + gap);
        ctx.fillStyle = fills[qi];
        canvasRoundRect(ctx, cx, cy, cellW, cellH, 22);
        ctx.fill();
        ctx.strokeStyle = QUADRANT_COLORS[qi];
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 2;
        canvasRoundRect(ctx, cx, cy, cellW, cellH, 22);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = QUADRANT_COLORS[qi];
        ctx.font = `bold 23px ${SHARE_FONT}`;
        ctx.fillText(QUADRANT_LABELS[qi], cx + 20, cy + 38);
        const names = parsed.items.filter(it => it[1] === qi).map(it => it[0]);
        if (!names.length) {
          ctx.fillStyle = palette.muted;
          ctx.font = `22px ${SHARE_FONT}`;
          ctx.fillText('暂无事项', cx + 20, cy + 84);
          return;
        }
        let px = cx + 18;
        let py = cy + 58;
        names.forEach(name => {
          const units = [...String(name)].reduce((sum, ch) => sum + (/[\u1100-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
          const pillW = Math.min(cellW - 36, units * 22 + 34);
          if (px > cx + 18 && px + pillW > cx + cellW - 18) {
            px = cx + 18;
            py += 44;
          }
          ctx.fillStyle = palette.card;
          canvasRoundRect(ctx, px, py, pillW, 36, 18);
          ctx.fill();
          ctx.strokeStyle = palette.muted;
          ctx.globalAlpha = 0.4;
          ctx.lineWidth = 1.4;
          canvasRoundRect(ctx, px, py, pillW, 36, 18);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = palette.title;
          ctx.font = `600 21px ${SHARE_FONT}`;
          ctx.textAlign = 'center';
          ctx.fillText(wrapSvgLabel(name, Math.max(2, (pillW - 24) / 22), 1)[0], px + pillW / 2, py + 25);
          ctx.textAlign = 'left';
          px += pillW + 10;
        });
      });
    } else if (parsed.type === 'pie') {
      const positive = parsed.rows
        .map((r, i) => ({ name: r[0], value: Number(r[1]) || 0, color: chartColor(i) }))
        .filter(r => r.value > 0);
      const total = positive.reduce((s, r) => s + r.value, 0) || 1;
      const cx = innerX + 132;
      const cy = top + innerH / 2;
      const rOut = Math.min(122, innerH / 2 - 8);
      const rIn = rOut * 0.58;
      let angle = -Math.PI / 2;
      positive.forEach(r => {
        const sweep = (r.value / total) * Math.PI * 2;
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(cx, cy, rOut, angle, angle + sweep);
        ctx.arc(cx, cy, rIn, angle + sweep, angle, true);
        ctx.closePath();
        ctx.fill();
        angle += sweep;
      });
      const legendX = innerX + 292;
      const rowH = 46;
      let ly = cy - ((positive.length - 1) * rowH) / 2;
      positive.forEach(r => {
        ctx.fillStyle = r.color;
        canvasRoundRect(ctx, legendX, ly - 14, 20, 20, 6);
        ctx.fill();
        ctx.fillStyle = palette.body;
        ctx.font = `23px ${SHARE_FONT}`;
        const pct = Math.round((r.value / total) * 1000) / 10;
        ctx.fillText(`${r.name}  ${formatChartValue(r.value)}  ${pct}%`, legendX + 34, ly + 4, innerX + innerW - legendX - 34);
        ly += rowH;
      });
    } else if (parsed.rows.length > 7) {
      const rows = parsed.rows;
      const rowH = Math.min(52, innerH / rows.length);
      const labelW = 130;
      const barMaxW = innerW - labelW - 96;
      const max = Math.max(...rows.map(r => Math.abs(Number(r[1]) || 0)), 1);
      rows.forEach((r, i) => {
        const ry = top + 8 + i * rowH;
        ctx.fillStyle = palette.body;
        ctx.font = `22px ${SHARE_FONT}`;
        ctx.textAlign = 'right';
        ctx.fillText(wrapSvgLabel(r[0], 5.5, 1)[0], innerX + labelW - 12, ry + 24);
        ctx.textAlign = 'left';
        const bw = Math.max(6, (Math.abs(Number(r[1]) || 0) / max) * barMaxW);
        ctx.fillStyle = chartColor(i);
        canvasRoundRect(ctx, innerX + labelW, ry + 2, bw, 28, 14);
        ctx.fill();
        ctx.fillStyle = palette.title;
        ctx.font = `bold 22px ${SHARE_FONT}`;
        ctx.fillText(formatChartValue(r[1]), innerX + labelW + bw + 12, ry + 24);
      });
    } else {
      const rows = parsed.rows;
      const values = rows.map(r => Number(r[1]) || 0);
      const maxV = Math.max(...values, 0);
      const minV = Math.min(...values, 0);
      const range = (maxV - minV) || 1;
      const plotTop = top + 42;
      const plotBottom = top + innerH - 58;
      const yOf = v => plotBottom - ((v - minV) / range) * (plotBottom - plotTop);
      const baseY = yOf(0);
      ctx.strokeStyle = palette.muted;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(innerX - 8, baseY);
      ctx.lineTo(innerX + innerW + 8, baseY);
      ctx.stroke();
      const slot = innerW / rows.length;
      const barW = Math.min(78, slot - 22);
      rows.forEach((r, i) => {
        const v = Number(r[1]) || 0;
        const cx = innerX + slot * i + slot / 2;
        const by = Math.min(yOf(v), baseY);
        const bh = Math.max(6, Math.abs(yOf(v) - baseY));
        ctx.fillStyle = chartColor(i);
        canvasRoundRect(ctx, cx - barW / 2, by, barW, bh, Math.min(13, barW / 2));
        ctx.fill();
        ctx.fillStyle = palette.title;
        ctx.font = `bold 23px ${SHARE_FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(formatChartValue(v), cx, v >= 0 ? by - 12 : by + bh + 30);
        ctx.fillStyle = palette.body;
        ctx.font = `22px ${SHARE_FONT}`;
        wrapSvgLabel(r[0], Math.max(2.4, slot / 24), 2).forEach((ln, li) => {
          ctx.fillText(ln, cx, plotBottom + 34 + li * 27);
        });
        ctx.textAlign = 'left';
      });
    }
    ctx.restore();
  }

  function drawCanvasHr(ctx, x, y, w, style, palette) {
    // v1.18.0 OPPO式：通栏细线、无渐隐无饰点，与阅读视图一致
    const muted = (palette && palette.muted) || '#8E8E93';
    ctx.save();
    ctx.strokeStyle = muted;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'butt';
    if (style === 'dashed') {
      ctx.setLineDash([9, 7]);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.stroke();
      ctx.setLineDash([]);
    } else if (style === 'double') {
      [-3.5, 3.5].forEach(dy => {
        ctx.beginPath(); ctx.moveTo(x, y + dy); ctx.lineTo(x + w, y + dy); ctx.stroke();
      });
    } else if (style === 'wavy') {
      // 手绘感：大段平直，约三成处一个小波折
      const k = x + w * 0.27;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(k, y);
      ctx.quadraticCurveTo(k + w * 0.035, y, k + w * 0.05, y - 5);
      ctx.quadraticCurveTo(k + w * 0.065, y - 8, k + w * 0.09, y - 2);
      ctx.quadraticCurveTo(k + w * 0.11, y + 3, k + w * 0.145, y);
      ctx.lineTo(x + w, y);
      ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.stroke();
    }
    ctx.restore();
  }

  function drawStyledCanvasLine(ctx, spans, x, y, palette, size, weight) {
    let cx = x;
    spans.forEach(span => {
      ctx.font = shareSpanFont(span, size, weight);
      const w = ctx.measureText(span.text).width;
      if (span.code && span.text) {
        ctx.fillStyle = palette.codeBg;
        canvasRoundRect(ctx, cx - 3, y - size + 4, w + 8, size + 8, 5);
        ctx.fill();
      }
      ctx.fillStyle = span.strike ? palette.muted : (span.bold || weight === 'bold' ? palette.title : palette.body);
      ctx.fillText(span.text, cx, y);
      if (span.strike && span.text) {
        ctx.strokeStyle = palette.muted;
        ctx.beginPath();
        ctx.moveTo(cx, y - size * 0.35);
        ctx.lineTo(cx + w, y - size * 0.35);
        ctx.stroke();
      }
      cx += w + (span.code ? 6 : 0);
    });
  }

  function paintNoteCanvasSlice(layout, palette, width, offsetY, sliceH, pageNo, pageCount) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = sliceH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, width, sliceH);
    ctx.save();
    ctx.translate(0, -offsetY);

    ctx.fillStyle = palette.card;
    canvasRoundRect(ctx, 22, 22, width - 44, layout.height - 44, 24);
    ctx.fill();

    ctx.fillStyle = '#F5A623';
    ctx.fillRect(layout.padX, layout.padTop - 16, 48, 5);

    let y = layout.padTop + 26;
    layout.titleLines.forEach(row => {
      drawStyledCanvasLine(ctx, row, layout.padX, y, palette, 34, 'bold');
      y += 46;
    });

    layout.laid.forEach(item => {
      if (item.kind === 'text') {
        item.lines.forEach((row, idx) => {
          drawStyledCanvasLine(ctx, row, item.x, item.y + idx * item.lineH, palette, item.size, item.weight);
        });
      } else if (item.kind === 'hr') {
        drawCanvasHr(ctx, item.x, item.y, item.w, item.style, palette);
      } else if (item.kind === 'chart') {
        drawCanvasChart(ctx, item, palette);
      } else if (item.kind === 'code') {
        ctx.fillStyle = palette.codeBg;
        canvasRoundRect(ctx, item.x, item.y, item.w, item.h, 10);
        ctx.fill();
        item.lines.forEach((row, idx) => {
          drawStyledCanvasLine(ctx, row, item.x + 12, item.y + 24 + idx * item.lineH, palette, item.size, 'normal');
        });
      } else if (item.kind === 'quote') {
        ctx.fillStyle = palette.quoteBg;
        canvasRoundRect(ctx, item.x, item.y, item.w, item.h, 8);
        ctx.fill();
        ctx.fillStyle = '#F5A623';
        ctx.fillRect(item.x, item.y, 4, item.h);
        item.lines.forEach((row, idx) => {
          drawStyledCanvasLine(ctx, row, item.x + 16, item.y + 26 + idx * item.lineH, palette, item.size, 'normal');
        });
      } else if (item.kind === 'li') {
        ctx.fillStyle = palette.body;
        ctx.font = `24px ${SHARE_FONT}`;
        ctx.fillText(item.mark, item.x, item.y);
        item.lines.forEach((row, idx) => {
          drawStyledCanvasLine(ctx, row, item.x + 36, item.y + idx * item.lineH, palette, item.size, 'normal');
        });
      } else if (item.kind === 'table') {
        let ty = item.y;
        item.rows.forEach(row => {
          ctx.strokeStyle = palette.muted;
          ctx.strokeRect(item.x, ty, item.w, row.rowH);
          row.cells.forEach((lines, ci) => {
            if (ci > 0) {
              ctx.beginPath();
              ctx.moveTo(item.x + ci * item.colW, ty);
              ctx.lineTo(item.x + ci * item.colW, ty + row.rowH);
              ctx.stroke();
            }
            lines.forEach((ln, li) => {
              drawStyledCanvasLine(ctx, ln, item.x + ci * item.colW + 6, ty + 22 + li * item.lineH, palette, item.size, row.header ? 'bold' : 'normal');
            });
          });
          ty += row.rowH;
        });
      }
    });

    ctx.fillStyle = palette.muted;
    ctx.font = `19px ${SHARE_FONT}`;
    const pageLabel = pageCount > 1 ? `  ·  ${pageNo}/${pageCount}` : '';
    const footer = `${B.getBaseName(layout.note.folderPath || '')}  ·  ${formatEditorTime(layout.note.updatedAt)}  ·  md笔记${pageLabel}`;
    ctx.fillText(footer, layout.padX, layout.footerY);
    ctx.restore();
    return canvas;
  }

  function renderSingleNoteCanvases(note, palette, width = 720) {
    const layout = buildNoteCanvasLayout(note, palette, width);
    if (layout.height <= SHARE_CANVAS_MAX_H) {
      return [paintNoteCanvasSlice(layout, palette, width, 0, layout.height, 1, 1)];
    }
    const pages = [];
    const pageCount = Math.ceil(layout.height / SHARE_CANVAS_MAX_H);
    for (let i = 0; i < pageCount; i++) {
      const offset = i * SHARE_CANVAS_MAX_H;
      const sliceH = Math.min(SHARE_CANVAS_MAX_H, layout.height - offset);
      pages.push(paintNoteCanvasSlice(layout, palette, width, offset, sliceH, i + 1, pageCount));
    }
    return pages;
  }

  function renderSingleNoteCanvas(note, palette, width = 720) {
    return renderSingleNoteCanvases(note, palette, width)[0];
  }

  function stackCanvases(partials, palette, width) {
    const gap = 16;
    const totalH = partials.reduce((s, c) => s + c.height, 0) + gap * Math.max(0, partials.length - 1);
    if (totalH <= SHARE_CANVAS_MAX_H) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.max(360, totalH);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, width, canvas.height);
      let y = 0;
      partials.forEach(c => {
        ctx.drawImage(c, 0, y);
        y += c.height + gap;
      });
      return [canvas];
    }
    const pages = [];
    let current = [];
    let used = 0;
    partials.forEach(c => {
      const need = c.height + (current.length ? gap : 0);
      if (current.length && used + need > SHARE_CANVAS_MAX_H) {
        pages.push(...stackCanvases(current, palette, width));
        current = [c];
        used = c.height;
      } else {
        current.push(c);
        used += need;
      }
    });
    if (current.length) pages.push(...stackCanvases(current, palette, width));
    return pages;
  }

  function renderMergedNotesCanvases(notes, palette, width = 720) {
    const partials = [];
    notes.forEach(n => {
      renderSingleNoteCanvases(n, palette, width).forEach(c => partials.push(c));
    });
    return stackCanvases(partials, palette, width);
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      if (!canvas || !canvas.width || !canvas.height) {
        reject(new Error('图片画布为空'));
        return;
      }
      canvas.toBlob(blob => {
        if (!blob || !blob.size) reject(new Error('图片生成失败'));
        else resolve(blob);
      }, 'image/png');
    });
  }

  function uniqueShareFileName(base, ext, used) {
    const safe = B.sanitizeFileName(base) || '便签';
    let name = `${safe}${ext}`;
    let i = 1;
    while (used.has(name.toLowerCase())) {
      name = `${safe}(${i})${ext}`;
      i++;
    }
    used.add(name.toLowerCase());
    return name;
  }

  async function renderNotesToImageFiles(notes, mergeLong) {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const palette = isLight
      ? { bg: '#F5F5F7', card: '#FFFFFF', title: '#1A1A1A', body: '#3A3A40', muted: '#8E8E93', codeBg: '#F0F0F3', quoteBg: 'rgba(245,166,35,0.12)' }
      : { bg: '#000000', card: '#1C1C1E', title: '#FFFFFF', body: '#D0D0D5', muted: '#7A7A80', codeBg: '#2A2A2E', quoteBg: 'rgba(245,166,35,0.14)' };

    const items = [];
    const used = new Set();
    const pushCanvas = async (canvas, baseName) => {
      const blob = await canvasToBlob(canvas);
      items.push({
        name: uniqueShareFileName(baseName, '.png', used),
        dataUrl: canvas.toDataURL('image/png'),
        blob
      });
    };

    if (mergeLong && notes.length > 1) {
      const canvases = renderMergedNotesCanvases(notes, palette);
      for (let i = 0; i < canvases.length; i++) {
        const base = canvases.length > 1 ? `md笔记合并_${notes.length}篇_${i + 1}` : `md笔记合并_${notes.length}篇`;
        await pushCanvas(canvases[i], base);
      }
    } else {
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const canvases = renderSingleNoteCanvases(n, palette);
        const base = n.title || `便签${i + 1}`;
        for (let p = 0; p < canvases.length; p++) {
          await pushCanvas(canvases[p], canvases.length > 1 ? `${base}_${p + 1}` : base);
        }
      }
    }
    return items;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx !== -1 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function normalizeShareMime(file) {
    const name = String((file && file.name) || '');
    const raw = String((file && file.type) || '').split(';')[0].trim().toLowerCase();
    if (/\.md$/i.test(name) || raw === 'text/markdown' || raw === 'text/x-markdown') return 'text/plain';
    if (/\.png$/i.test(name)) return 'image/png';
    if (/\.docx$/i.test(name)) {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
    return raw || 'application/octet-stream';
  }

  async function shareFilesToOtherApps(fileObjects, shareTitle = 'md笔记分享') {
    // Android 真机优先走 LocalMdFile.shareFiles（FileProvider + ACTION_SEND / ACTION_SEND_MULTIPLE）
    const nativeLocal = B.nativePlugin('LocalMdFile');
    if (nativeLocal) {
      try {
        const payload = [];
        for (const f of fileObjects) {
          payload.push({
            name: f.name,
            mimeType: normalizeShareMime(f),
            base64: await blobToBase64(f)
          });
        }
        await nativeLocal.shareFiles({ files: payload, title: shareTitle });
        return { shared: true };
      } catch (err) {
        console.warn('[MD便签] native share failed:', err);
      }
    }
    try {
      if (navigator.canShare && navigator.canShare({ files: fileObjects })) {
        await navigator.share({ title: shareTitle, files: fileObjects });
        return { shared: true };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return { cancelled: true };
    }
    return { shared: false };
  }

  function xmlEscape(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function crc32Bytes(bytes) {
    let crc = 0 ^ -1;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ -1) >>> 0;
  }

  function concatBytes(chunks) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    chunks.forEach(c => {
      out.set(c, off);
      off += c.length;
    });
    return out;
  }

  function u16(n) {
    return new Uint8Array([n & 255, (n >>> 8) & 255]);
  }

  function u32(n) {
    return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
  }

  function buildStoreZip(files) {
    const encoder = new TextEncoder();
    const locals = [];
    const centrals = [];
    let offset = 0;
    files.forEach(file => {
      const nameBytes = encoder.encode(file.name);
      const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
      const crc = crc32Bytes(data);
      const local = concatBytes([
        u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0),
        nameBytes, data
      ]);
      const central = concatBytes([
        u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0),
        u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes
      ]);
      locals.push(local);
      centrals.push(central);
      offset += local.length;
    });
    const centralDir = concatBytes(centrals);
    const end = concatBytes([
      u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(centralDir.length), u32(offset), u16(0)
    ]);
    return concatBytes([...locals, centralDir, end]);
  }

  function docxParagraph(text, style) {
    const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
    return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
  }

  function docxListParagraph(text, numbered) {
    const numId = numbered ? '2' : '1';
    return `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
  }

  function docxDividerParagraph(style) {
    const val = style === 'dashed' ? 'dashed' : style === 'double' ? 'double' : style === 'wavy' ? 'wave' : 'single';
    return `<w:p><w:pPr><w:pBdr><w:bottom w:val="${val}" w:sz="12" w:space="1" w:color="666666"/></w:pBdr></w:pPr></w:p>`;
  }

  function markdownToDocxBody(title, content) {
    const parts = [];
    const heading = String(title || '').trim() || '无标题';
    parts.push(docxParagraph(heading, 'Title'));
    const lines = String(content || '').split(/\r?\n/);
    lines.forEach(line => {
      const trimmed = line.trim();
      if (!trimmed) {
        parts.push('<w:p/>');
        return;
      }
      const hrStyle = detectHrStyle(trimmed);
      if (hrStyle) {
        parts.push(docxDividerParagraph(hrStyle));
        return;
      }
      const hm = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (hm) {
        parts.push(docxParagraph(hm[2], `Heading${Math.min(hm[1].length, 6)}`));
        return;
      }
      if (/^\s*[-*+•]\s+\[[ xX]\]\s+/.test(line)) {
        const tm = line.match(/^\s*[-*+•]\s+\[([ xX])\]\s+(.*)$/);
        parts.push(docxListParagraph(`${tm[1].toLowerCase() === 'x' ? '☑' : '☐'} ${tm[2]}`, false));
        return;
      }
      if (/^\s*[-*+•]\s+/.test(line)) {
        parts.push(docxListParagraph(line.replace(/^\s*[-*+•]\s+/, ''), false));
        return;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        parts.push(docxListParagraph(line.replace(/^\s*\d+[.)]\s+/, ''), true));
        return;
      }
      parts.push(docxParagraph(line));
    });
    return parts.join('');
  }

  function buildNoteDocxBytes(note) {
    const title = (note.title || (note.filename || '').replace(/\.md$/i, '') || '无标题').trim() || '无标题';
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${markdownToDocxBody(title, note.content || '')}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`;
    const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;
    return buildStoreZip([
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>` },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>` },
      { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>` },
      { name: 'word/document.xml', data: documentXml },
      { name: 'word/styles.xml', data: stylesXml },
      { name: 'word/numbering.xml', data: numberingXml }
    ]);
  }

  function uniqueDocxFileName(note, used) {
    const base = B.sanitizeFileName((note.title || (note.filename || '').replace(/\.md$/i, '') || '便签').trim()) || '便签';
    let name = `${base}.docx`;
    let i = 1;
    while (used.has(name.toLowerCase())) {
      name = `${base}(${i}).docx`;
      i++;
    }
    used.add(name.toLowerCase());
    return name;
  }

  // 统一分享弹窗（单篇 & 批量共用，已彻底取消下载功能）
  function openShareModal(notesArray) {
    const notes = (notesArray || []).filter(Boolean);
    if (!notes.length) return showToast('请先选择要分享的便签');
    const isMulti = notes.length > 1;
    const titleText = isMulti ? `批量分享（${notes.length} 篇）` : '分享便签';

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">${escapeHtml(titleText)}</h3>
          <button class="pill-action-btn" id="shClose">取消</button>
        </div>
        <div class="action-list">
          <button class="action-item" id="shAsImages">
            <span class="action-item-left">${renderUiIcon('image', 18)}<span>${isMulti ? '转为图片分享到其他 App' : '转为图片分享'}</span></span>
            <span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>
          </button>
          <button class="action-item" id="shAsMd">
            <span class="action-item-left">${renderUiIcon('fileText', 18)}<span class="action-item-text"><span>${isMulti ? `作为 ${notes.length} 个 .md 文件分享` : '分享 .md 原文件'}</span>${isMulti ? '' : `<span class="action-item-sub">${escapeHtml(notes[0].filename || '便签.md')}</span>`}</span></span>
            <span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>
          </button>
          <button class="action-item" id="shAsDocx">
            <span class="action-item-left">${renderUiIcon('fileText', 18)}<span>${isMulti ? `以 ${notes.length} 个 .docx 文件分享` : '以 .docx 文件分享'}</span></span>
            <span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>
          </button>
          <button class="action-item" id="shAsText">
            <span class="action-item-left">${renderUiIcon('copy', 18)}<span>复制 / 分享纯文本内容</span></span>
            <span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>
          </button>
        </div>
      </div>`
    );

    $('shClose').onclick = closeModal;

    $('shAsImages').onclick = () => {
      openImageSharePreview(notes);
    };

    $('shAsMd').onclick = async () => {
      const used = new Set();
      const files = notes.map((n, idx) => {
        const raw = n.filename || `${B.sanitizeFileName(n.title || '便签')}.md`;
        const base = String(raw).replace(/\.md$/i, '') || `便签${idx + 1}`;
        const fname = uniqueShareFileName(base, '.md', used);
        return new File([n.content || ''], fname, { type: 'text/plain' });
      });
      const res = await shareFilesToOtherApps(files, titleText);
      closeModal();
      if (ui.batchMode && ui.batchPurpose === 'share') {
        exitBatchMode();
        renderHome();
      }
      if (res.shared) {
        showToast('已拉起系统分享');
      } else if (!res.cancelled) {
        showToast(`已生成 ${files.length} 个 .md 分享对象（真机 APK 直接唤起微信等其他 App）`, 2800);
      }
    };

    $('shAsDocx').onclick = async () => {
      const used = new Set();
      const files = notes.map(n => {
        const fname = uniqueDocxFileName(n, used);
        const bytes = buildNoteDocxBytes(n);
        return new File([bytes], fname, {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        });
      });
      const res = await shareFilesToOtherApps(files, titleText);
      closeModal();
      if (ui.batchMode && ui.batchPurpose === 'share') {
        exitBatchMode();
        renderHome();
      }
      if (res.shared) {
        showToast('已拉起系统分享');
      } else if (!res.cancelled) {
        showToast(`已生成 ${files.length} 个 .docx 分享对象（真机 APK 直接唤起微信等其他 App）`, 2800);
      }
    };

    $('shAsText').onclick = async () => {
      const text = notes
        .map(n => {
          const t = (n.title || '').trim();
          const b = n.content || '';
          return t ? `${t}\n\n${b}` : b;
        })
        .join('\n\n———\n\n');
      const nativeLocal = B.nativePlugin('LocalMdFile');
      if (nativeLocal && nativeLocal.shareText) {
        try {
          await nativeLocal.shareText({ text, title: titleText });
          closeModal();
          if (ui.batchMode && ui.batchPurpose === 'share') {
            exitBatchMode();
            renderHome();
          }
          showToast('已拉起系统分享');
          return;
        } catch (err) {
          console.warn('[MD便签] native text share failed:', err);
        }
      }
      try {
        if (navigator.share) {
          await navigator.share({ title: titleText, text });
          closeModal();
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
      await copyTextToClipboard(text, '纯文本已复制，可粘贴分享');
      closeModal();
      if (ui.batchMode && ui.batchPurpose === 'share') {
        exitBatchMode();
        renderHome();
      }
    };
  }

  async function openImageSharePreview(notes) {
    let mergeLong = false;
    let rendered = [];

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">图片分享预览</h3>
          <button class="pill-action-btn" id="imgShClose">取消</button>
        </div>
        ${notes.length > 1 ? `
          <div class="share-merge-row">
            <span>合并拼成一张长图</span>
            <button class="toggle" id="toggleMergeLong" role="switch" aria-checked="false" aria-label="合并为一张长图"></button>
          </div>
          <p class="share-wechat-hint" id="shareWechatHint">微信一次接收多张图片并不稳定。若要保证微信收到全部内容，请打开上方合并长图。</p>
        ` : ''}
        <div class="share-preview-strip" id="imgPreviewStrip">
          <p style="font-size:13px;color:var(--text-muted);margin:12px auto">正在生成图片…</p>
        </div>
        <button class="batch-share-primary" id="btnSendImagesShare">${renderUiIcon('share', 18)}<span>分享图片到其他 App</span></button>
      </div>`
    );

    const paint = async () => {
      const strip = $('imgPreviewStrip');
      try {
        rendered = await renderNotesToImageFiles(notes, mergeLong);
        if (!strip) return;
        if (!rendered.length) {
          strip.innerHTML = '<p style="font-size:13px;color:var(--text-muted);margin:12px auto">图片生成失败，请重试</p>';
          return;
        }
        strip.innerHTML = rendered
          .map(item => `<img class="share-preview-thumb ${rendered.length === 1 ? 'single' : ''}" src="${item.dataUrl}" alt="${escapeHtml(item.name)}">`)
          .join('');
      } catch (err) {
        rendered = [];
        if (strip) strip.innerHTML = '<p style="font-size:13px;color:var(--text-muted);margin:12px auto">图片生成失败，请重试</p>';
        showToast('图片生成失败，请重试');
      }
    };

    $('imgShClose').onclick = closeModal;
    if ($('toggleMergeLong')) {
      $('toggleMergeLong').onclick = async () => {
        mergeLong = !mergeLong;
        $('toggleMergeLong').classList.toggle('on', mergeLong);
        $('toggleMergeLong').setAttribute('aria-checked', String(mergeLong));
        if ($('shareWechatHint')) {
          $('shareWechatHint').textContent = mergeLong
            ? '已合并为一张长图，微信可以一次收到全部内容。'
            : '微信一次接收多张图片并不稳定。若要保证微信收到全部内容，请打开上方合并长图。';
        }
        await paint();
      };
    }

    $('btnSendImagesShare').onclick = async () => {
      if (!rendered.length || rendered.some(r => !r.blob || !r.blob.size)) {
        showToast('图片尚未生成成功，请重试');
        return;
      }
      const files = rendered.map(r => new File([r.blob], r.name, { type: 'image/png' }));
      const res = await shareFilesToOtherApps(files, `md笔记图片（${files.length}张）`);
      closeModal();
      if (ui.batchMode && ui.batchPurpose === 'share') {
        exitBatchMode();
        renderHome();
      }
      if (res.shared) {
        showToast(files.length > 1
          ? '已拉起系统分享。微信若未收到全部图片，请改用合并长图'
          : '已拉起系统图片分享', files.length > 1 ? 3200 : 2000);
      } else if (!res.cancelled) {
        showToast(`已生成 ${files.length} 张图片（真机 APK 直接唤起系统分享至其他 App）`, 2800);
      }
    };

    await paint();
  }

  function openEditorShareSheet() {
    if (!ui.activeNote) return;
    flushEditorSave(false);
    const live = B.getNoteById(ui.activeNote.id) || Object.assign({}, ui.activeNote, {
      title: $('editorTitle').value.trim(),
      content: $('editorBody').value
    });
    openShareModal([live]);
  }

  function openEditorMoreMenu() {
    if (!ui.activeNote) return;
    flushEditorSave(false);
    const note = B.getNoteById(ui.activeNote.id);
    const pinned = note ? B.isNotePinned(note) : false;
    const isPrivate = B.isNotePrivate(ui.activeNote);

    openPopover([
      {
        id: 'edFindReplace',
        icon: 'search',
        label: '页内查找与替换',
        onClick: () => openEditorFindBar(true)
      },
      {
        id: 'edOutline',
        icon: 'outline',
        label: '文档大纲',
        onClick: () => openOutlineModal()
      },
      {
        id: 'edModeToggle',
        icon: 'edit',
        label: isWysiwygMode() ? '纯文本编辑（Markdown 源码）' : '所见即所得编辑',
        onClick: () => setEditorMode(isWysiwygMode() ? 'raw' : 'wysiwyg')
      },
      {
        id: 'edHistory',
        icon: 'history',
        label: '历史版本',
        onClick: () => openHistoryModal()
      },
      { sep: true },
      {
        id: 'edPin',
        icon: 'pin',
        label: pinned ? '取消置顶' : '置顶便签',
        onClick: () => {
          if (!note || isPrivate) {
            showToast(isPrivate ? '私密便签不支持首页置顶' : '请先输入内容再置顶');
            return;
          }
          B.setNotePinned(note.id, !pinned);
          showToast(pinned ? '已取消置顶' : '已置顶');
        }
      },
      {
        id: 'edMove',
        icon: 'folder',
        label: '移动到文件夹',
        onClick: () => pickFolderForActiveEditor()
      },
      {
        id: 'edSplit',
        icon: 'split',
        label: '拆分此笔记（分成多篇）',
        onClick: () => {
          if (!note) {
            showToast('请先输入内容再拆分');
            return;
          }
          openSplitView(note.id);
        }
      },
      {
        id: 'edPrivate',
        icon: isPrivate ? 'unlock' : 'lock',
        label: isPrivate ? '移出私密便签' : '移入私密便签',
        onClick: () => {
          if (!note) {
            showToast('请先输入内容');
            return;
          }
          if (isPrivate) {
            const moved = B.moveNoteOutOfPrivate(note.id);
            ui.activeNote = Object.assign({}, moved);
            showToast('已移出私密，回原位置');
            updateEditorInfoBar();
          } else {
            verifyPrivateThen(() => {
              const moved = B.moveNoteToPrivate(note.id);
              ui.activeNote = Object.assign({}, moved);
              showToast('已移入私密文件夹');
              updateEditorInfoBar();
            });
          }
        }
      },
      {
        id: 'edPath',
        icon: 'info',
        label: '查看文件存储路径',
        onClick: () => {
          const path = note ? B.getDisplayPath(note) : `${B.getSettings().rootPath}（尚未落盘）`;
          showModal(
            `<div class="dialog-card">
              <h3 class="sheet-title">文件存储路径</h3>
              <div class="path-code-box">${escapeHtml(path)}</div>
              <div class="dialog-actions">
                <button class="pill-action-btn" id="pathClose">取消</button>
                <button class="pill-action-btn primary" id="pathCopy">${renderUiIcon('copy', 14)}&nbsp;一键复制路径</button>
              </div>
            </div>`,
            { center: true }
          );
          $('pathClose').onclick = closeModal;
          $('pathCopy').onclick = async () => {
            await copyTextToClipboard(path, '文件路径已复制');
            closeModal();
          };
        }
      },
      { sep: true },
      {
        id: 'edDel',
        icon: 'trash',
        label: '删除（移入最近删除）',
        danger: true,
        onClick: () => {
          if (note) B.moveNoteToTrash(note.id);
          ui.noteNavStack = [];
          ui.activeNote = null;
          $('viewEditor').classList.add('hidden');
          renderHome();
          showToast('已移入最近删除');
        }
      }
    ]);
  }

  function pickFolderForActiveEditor() {
    if (!ui.activeNote) return;
    if (ui.activeNote.zone === 'private') {
      showToast('当前为私密便签，请在右上角 ⋮ 选择「移出私密」');
      return;
    }
    openFolderPicker({
      title: '切换所属文件夹',
      selectedPath: ui.activeNote.folderPath || '',
      onPick: targetPath => {
        ui.activeNote.folderPath = targetPath;
        const existing = B.getNoteById(ui.activeNote.id);
        if (existing) {
          const moved = B.moveNoteToFolder(existing.id, targetPath);
          if (moved) ui.activeNote.filename = moved.filename;
        }
        updateEditorInfoBar();
        renderHome();
        showToast(`已切换至「${B.getBaseName(targetPath)}」`);
      }
    });
  }

  // ===== 搜索浮层 =====
  function updateSearchScopeUi() {
    const scopeType = ui.viewScope.type;
    const bar = $('searchScopeBar');
    if (scopeType === 'folder') {
      bar.classList.remove('hidden');
      const folderLabel = ui.viewScope.path ? B.getBaseName(ui.viewScope.path) : '默认';
      $('btnSearchScopeFolder').textContent = `当前文件夹（${folderLabel}）`;
      $('btnSearchScopeAll').classList.toggle('active', ui.searchMode !== 'folder');
      $('btnSearchScopeFolder').classList.toggle('active', ui.searchMode === 'folder');
      $('searchScopeLabel').textContent =
        ui.searchMode === 'folder'
          ? `仅在「${folderLabel}」内搜索`
          : '全局搜索（不含私密与回收站）';
    } else if (scopeType === 'private') {
      bar.classList.add('hidden');
      $('searchScopeLabel').textContent = '私密区搜索（已解锁）';
    } else {
      bar.classList.add('hidden');
      $('searchScopeLabel').textContent = '全局搜索（不含私密与回收站）';
    }
  }

  function openSearch() {
    ui.searchMode = 'all';
    updateSearchScopeUi();
    $('searchInput').value = '';
    $('searchResults').innerHTML = '';
    $('searchEmpty').classList.remove('hidden');
    $('searchEmptyText').textContent = '输入关键词实时查找标题与正文';
    $('viewSearch').classList.remove('hidden');
    setTimeout(() => $('searchInput').focus(), 60);
  }

  function renderSearch() {
    const q = $('searchInput').value;
    const scopeType = ui.viewScope.type;
    updateSearchScopeUi();
    const resEl = $('searchResults');
    const emptyEl = $('searchEmpty');
    if (!q.trim()) {
      resEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      $('searchEmptyText').textContent = '输入关键词实时查找标题与正文';
      return;
    }
    let list;
    if (scopeType === 'private') {
      list = B.searchNotes(q, 'private');
    } else if (scopeType === 'folder' && ui.searchMode === 'folder') {
      list = B.searchNotes(q, 'folder', ui.viewScope.path || '');
    } else {
      list = B.searchNotes(q, 'global');
    }
    if (!list.length) {
      resEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      $('searchEmptyText').textContent =
        scopeType === 'folder' && ui.searchMode === 'folder'
          ? `当前文件夹未找到包含「${q.trim()}」的便签`
          : `未找到包含「${q.trim()}」的便签`;
      return;
    }
    emptyEl.classList.add('hidden');
    const showFolder = scopeType !== 'private' && !(scopeType === 'folder' && ui.searchMode === 'folder');
    resEl.innerHTML = list.map(n => renderNoteCardHtml(n, { highlightQuery: q, showFolder })).join('');
    resEl.querySelectorAll('.note-card').forEach(card => {
      card.onclick = () => {
        const id = card.getAttribute('data-note-id');
        $('viewSearch').classList.add('hidden');
        openEditor(id);
      };
    });
  }

  // ===== 3×3 九宫格手势锁 + 指纹解锁 =====
  const DOT_COORDS = [
    [40, 40], [120, 40], [200, 40],
    [40, 120], [120, 120], [200, 120],
    [40, 200], [120, 200], [200, 200]
  ];

  // 同行/同列/对角线跳点自动补全中点
  function getMidpoint(a, b) {
    const r1 = Math.floor(a / 3), c1 = a % 3;
    const r2 = Math.floor(b / 3), c2 = b % 3;
    if ((r1 + r2) % 2 === 0 && (c1 + c2) % 2 === 0) {
      const mid = ((r1 + r2) / 2) * 3 + ((c1 + c2) / 2);
      if (mid !== a && mid !== b) return mid;
    }
    return -1;
  }

  function openPatternModal({ mode = 'unlock', onSuccess } = {}) {
    // mode: 'unlock' | 'setup' | 'change'
    let step = mode === 'change' ? 'verify_old' : mode === 'setup' ? 'draw_new' : 'unlock';
    let firstDraft = null;
    let current = [];
    let drawing = false;
    let pointerPos = null;

    const getTitle = () => {
      if (step === 'verify_old') return '验证旧手势密码';
      if (step === 'draw_new') return '设置 9 点手势密码';
      if (step === 'confirm_new') return '再次绘制确认';
      return '解锁私密便签';
    };

    const getHint = () => {
      if (step === 'verify_old') return '请绘制当前手势密码';
      if (step === 'draw_new') return '请连接至少 4 个圆点';
      if (step === 'confirm_new') return '请再次绘制刚才的手势';
      return '绘制手势密码或使用指纹解锁';
    };

    const showBio = step === 'unlock' && B.getSettings().biometricEnabled;

    showModal(
      `<div class="pattern-card">
        <h3 class="pattern-title" id="patTitle">${getTitle()}</h3>
        <p class="pattern-hint" id="patHint">${getHint()}</p>
        <div class="pattern-pad" id="patPad">
          <svg viewBox="0 0 240 240" id="patSvg">
            <polyline id="patLine" fill="none" stroke="#F5A623" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" points=""></polyline>
          </svg>
          ${DOT_COORDS.map(([x, y], idx) => `<div class="pattern-dot" data-dot="${idx}" style="left:${x}px;top:${y}px"></div>`).join('')}
        </div>
        <div class="pattern-actions">
          ${showBio ? `<button class="bio-btn" id="patBioBtn">${renderUiIcon('fingerprint', 17)}<span>指纹 / 面容解锁</span></button>` : ''}
          <button class="pill-action-btn" id="patCancel">取消</button>
        </div>
      </div>`,
      { center: true }
    );

    const pad = $('patPad');
    const line = $('patLine');
    const hint = $('patHint');
    const titleEl = $('patTitle');

    const updateGraphics = () => {
      const pts = current.map(i => DOT_COORDS[i].join(','));
      if (drawing && pointerPos && current.length) {
        pts.push(`${pointerPos[0]},${pointerPos[1]}`);
      }
      line.setAttribute('points', pts.join(' '));
      pad.querySelectorAll('.pattern-dot').forEach(el => {
        const idx = Number(el.getAttribute('data-dot'));
        el.classList.toggle('active', current.includes(idx));
      });
    };

    const flashError = msg => {
      hint.textContent = msg;
      hint.classList.add('error');
      pad.classList.add('error', 'shake');
      line.setAttribute('stroke', '#FF4D5E');
      setTimeout(() => {
        pad.classList.remove('error', 'shake');
        line.setAttribute('stroke', '#F5A623');
        current = [];
        pointerPos = null;
        updateGraphics();
        hint.classList.remove('error');
        hint.textContent = getHint();
      }, 650);
    };

    const hitTestDot = (clientX, clientY) => {
      const rect = pad.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      pointerPos = [x, y];
      for (let i = 0; i < DOT_COORDS.length; i++) {
        const [dx, dy] = DOT_COORDS[i];
        if (Math.hypot(x - dx, y - dy) <= 28) {
          if (!current.includes(i)) {
            if (current.length) {
              const mid = getMidpoint(current[current.length - 1], i);
              if (mid !== -1 && !current.includes(mid)) current.push(mid);
            }
            current.push(i);
          }
          break;
        }
      }
    };

    const finishDraw = () => {
      if (!drawing) return;
      drawing = false;
      pointerPos = null;
      if (!current.length) {
        updateGraphics();
        return;
      }
      if (current.length < 4) {
        flashError('至少需要连接 4 个圆点');
        return;
      }

      if (step === 'unlock') {
        if (B.verifyPattern(current)) {
          closeModal();
          if (onSuccess) onSuccess();
        } else {
          flashError('手势密码错误，请重试');
        }
      } else if (step === 'verify_old') {
        if (B.verifyPattern(current)) {
          step = 'draw_new';
          current = [];
          updateGraphics();
          titleEl.textContent = getTitle();
          hint.textContent = getHint();
        } else {
          flashError('原手势密码错误');
        }
      } else if (step === 'draw_new') {
        firstDraft = [...current];
        step = 'confirm_new';
        current = [];
        updateGraphics();
        titleEl.textContent = getTitle();
        hint.textContent = getHint();
      } else if (step === 'confirm_new') {
        if (firstDraft && firstDraft.join('-') === current.join('-')) {
          B.setPattern(current);
          closeModal();
          showToast('9 点手势密码已保存');
          updateSettingsUi();
          if (onSuccess) onSuccess();
        } else {
          step = 'draw_new';
          firstDraft = null;
          titleEl.textContent = getTitle();
          flashError('两次绘制不一致，请重新设置');
        }
      }
    };

    pad.addEventListener('pointerdown', e => {
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      drawing = true;
      current = [];
      hitTestDot(e.clientX, e.clientY);
      updateGraphics();
    });
    pad.addEventListener('pointermove', e => {
      if (!drawing) return;
      hitTestDot(e.clientX, e.clientY);
      updateGraphics();
    });
    pad.addEventListener('pointerup', finishDraw);
    pad.addEventListener('pointercancel', finishDraw);

    $('patCancel').onclick = closeModal;
    if ($('patBioBtn')) {
      $('patBioBtn').onclick = async () => {
        const res = await B.verifyBiometric();
        if (res && res.ok) {
          closeModal();
          showToast(res.simulated ? '指纹验证通过（预览模拟）' : '指纹验证通过');
          if (onSuccess) onSuccess();
        } else {
          showToast('指纹验证未通过');
        }
      };
    }
  }

  // 放入私密文件夹前验证（指纹/手势）；已解锁则直接执行
  function verifyPrivateThen(fn) {
    if (ui.privateUnlocked) { fn(); return; }
    const ok = () => { ui.privateUnlocked = true; fn(); };
    if (!B.hasPattern()) openPatternModal({ mode: 'setup', onSuccess: ok });
    else openPatternModal({ mode: 'unlock', onSuccess: ok });
  }

  function enterPrivateZone() {
    const enter = () => {
      ui.privateUnlocked = true;
      ui.viewScope = { type: 'private' };
      closeManager();
      renderHome();
    };
    if (ui.privateUnlocked) {
      enter();
      return;
    }
    if (!B.hasPattern()) {
      openPatternModal({ mode: 'setup', onSuccess: enter });
    } else {
      openPatternModal({ mode: 'unlock', onSuccess: enter });
    }
  }

  function lockPrivateZone(silent = false) {
    ui.privateUnlocked = false;
    if (ui.viewScope.type === 'private' || (ui.viewScope.type === 'folder' && B.isFolderPrivate(ui.viewScope.path))) {
      ui.viewScope = { type: 'all' };
      renderHome();
    }
    if (!silent) showToast('私密便签已锁定');
  }

  // ===== 扫描外部 .md 导入弹窗（整夹移入自动建多层分组 + 常驻自动导入文件夹 + 自由浏览） =====
  function formatFolderMoveToast(res, fallbackName) {
    const label = res.rootGroupPath ? B.getBaseName(res.rootGroupPath) : (fallbackName || '目标文件夹');
    if (res.newFolderCount > 0) {
      return `已移入「${label}」共 ${res.movedCount} 篇 .md，自动创建 ${res.newFolderCount} 个分组`;
    }
    return `已移入 ${res.movedCount} 篇 .md，同步至分组「${label}」`;
  }

  async function runWatchFolderSync({ silent = false } = {}) {
    const wf = B.getWatchFolder();
    if (!wf.path) {
      if (!silent) showToast('请先设定常驻导入文件夹');
      return null;
    }
    try {
      const res = await B.syncWatchFolderAsync();
      if (!res || res.skipped || res.busy) return res;
      if (res.missing) {
        if (!silent) showToast('常驻目录不存在，请重新选择');
        updateSettingsUi();
        return res;
      }
      if (res.movedCount > 0) {
        renderHome();
        renderManager();
        updateSettingsUi();
        showToast(`常驻目录已移入 ${res.movedCount} 篇 .md（同步 ${res.folderCount} 个分组）`);
      } else if (!silent) {
        updateSettingsUi();
        showToast('常驻目录暂无新的 .md 文件');
      }
      return res;
    } catch (err) {
      if (!silent) showToast('同步失败：' + (err && err.message ? err.message : '权限不足'));
      return null;
    }
  }

  function openWatchFolderManagerModal() {
    const wf = B.getWatchFolder();
    if (!wf.path) {
      openScannerModal();
      setTimeout(() => showToast('进入目标文件夹后点「设为常驻」', 2400), 120);
      return;
    }
    const lastSyncText = wf.lastSyncAt ? formatShortDate(wf.lastSyncAt) : '尚未同步';
    const targetName = wf.targetFolder ? B.getBaseName(wf.targetFolder) : '默认（根目录）';
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">常驻自动导入文件夹</h3>
          <button class="pill-action-btn" id="wfmClose">关闭</button>
        </div>
        <div class="watch-folder-card">
          <div class="watch-folder-head">
            <span class="watch-folder-title">${escapeHtml(wf.path)}</span>
            <span class="watch-status-badge ${wf.autoOnLaunch ? '' : 'paused'}">${wf.autoOnLaunch ? '自动同步中' : '已暂停'}</span>
          </div>
          <div class="watch-folder-meta">目标分组：${escapeHtml(targetName)} · 上次同步：${escapeHtml(lastSyncText)}</div>
          <div class="watch-card-actions">
            <button class="mini-pill-btn active" id="wfmSyncNow">立即同步</button>
            <button class="mini-pill-btn" id="wfmToggleAuto">${wf.autoOnLaunch ? '暂停自动' : '开启自动'}</button>
            <button class="mini-pill-btn" id="wfmTarget">改目标</button>
          </div>
        </div>
        <div class="action-list">
          <button class="action-item" id="wfmChangeDir">
            <span>更换常驻文件夹</span>
            <span class="tree-chevron">${renderUiIcon('chevronRight', 15)}</span>
          </button>
          <button class="action-item danger" id="wfmUnbind">
            <span>取消绑定（保留已导入笔记）</span>
          </button>
        </div>
      </div>`
    );

    $('wfmClose').onclick = closeModal;
    $('wfmSyncNow').onclick = async () => {
      await runWatchFolderSync({ silent: false });
      openWatchFolderManagerModal();
    };
    $('wfmToggleAuto').onclick = () => {
      const next = !B.getWatchFolder().autoOnLaunch;
      B.setWatchFolder({ autoOnLaunch: next });
      updateSettingsUi();
      showToast(next ? '已开启打开应用自动同步' : '已暂停自动同步（仍可手动同步）');
      openWatchFolderManagerModal();
    };
    $('wfmTarget').onclick = () => {
      openFolderPicker({
        title: '选择常驻导入目标分组',
        selectedPath: B.getWatchFolder().targetFolder || '',
        onPick: path => {
          B.setWatchFolder({ targetFolder: path });
          updateSettingsUi();
          showToast(`目标分组已设为「${B.getBaseName(path)}」`);
          openWatchFolderManagerModal();
        }
      });
    };
    $('wfmChangeDir').onclick = () => {
      openScannerModal({
        initialDir: wf.path,
        initialTargetFolder: wf.targetFolder || ''
      });
    };
    $('wfmUnbind').onclick = () => {
      B.clearWatchFolder();
      updateSettingsUi();
      closeModal();
      showToast('已取消绑定常驻导入文件夹');
    };
  }

  function openScannerModal(opts = {}) {
    let tab = 'browse'; // 'browse' | 'quick'
    let currentDir = typeof opts.initialDir === 'string' ? opts.initialDir : '';
    let dirData = { path: '', folders: [], files: [] };
    let selectedScopes = new Set(['Download/', 'Documents/']);
    let results = [];
    let checkedIds = new Set();
    let targetFolder = typeof opts.initialTargetFolder === 'string'
      ? opts.initialTargetFolder
      : (ui.viewScope.type === 'folder' ? ui.viewScope.path : '');

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">扫描外部 .md 导入</h3>
          <button class="pill-action-btn" id="scClose">取消</button>
        </div>
        <div class="segmented">
          <button class="seg-btn active" id="scTabBrowse">自由浏览目录</button>
          <button class="seg-btn" id="scTabQuick">快捷范围扫描</button>
        </div>

        <div id="scBrowsePane" style="display:flex;flex-direction:column;gap:8px">
          <div id="scWatchCard"></div>
          <div class="dir-breadcrumb" id="scDirCrumb"></div>
          <div id="scCurrentDirBar" class="hidden"></div>
          <div class="scan-list" id="scDirList"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="pill-action-btn" id="scOpenLocalDir">${renderUiIcon('folderOpen', 15)}&nbsp;打开本机文件夹</button>
            <button class="pill-action-btn" id="scPickFile">选取单个 .md</button>
          </div>
        </div>

        <div id="scQuickPane" class="hidden" style="display:flex;flex-direction:column;gap:8px">
          <div class="picker-section-title">勾选扫描范围（已排除本 App 根目录）</div>
          <div class="scope-chips" id="scScopes">
            <button class="scope-chip active" data-scope="Download/">Download</button>
            <button class="scope-chip active" data-scope="Documents/">Documents</button>
            <button class="scope-chip" data-scope="Download/WeiXin/">微信/QQ 公共目录</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="pill-action-btn primary" id="scRun">开始扫描</button>
          </div>
          <div class="section-label hidden" id="scResHead">
            <span id="scResCount">找到 0 个文件</span>
            <button class="mini-pill-btn" id="scSelectAll">全选</button>
          </div>
          <div class="scan-list" id="scList"></div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;border-top:1px solid var(--border)">
          <button class="pill-action-btn" id="scTargetBtn">导入至：${escapeHtml(B.getBaseName(targetFolder))}</button>
          <button class="pill-action-btn primary" id="scImportBtn" disabled>移动导入 (0)</button>
        </div>
      </div>`
    );

    const refreshFooter = () => {
      $('scImportBtn').disabled = checkedIds.size === 0;
      $('scImportBtn').textContent = `移动导入 (${checkedIds.size})`;
      $('scTargetBtn').textContent = `导入至：${B.getBaseName(targetFolder)}`;
    };

    const renderWatchCard = () => {
      const box = $('scWatchCard');
      if (!box) return;
      const wf = B.getWatchFolder();
      if (!wf.path) {
        box.innerHTML = `<div class="watch-hint-line">提示：点文件夹右侧「整夹移入」自动建分组；进入文件夹可「设为常驻」自动同步</div>`;
        return;
      }
      box.innerHTML = `
        <div class="watch-folder-card">
          <div class="watch-folder-head">
            <span class="watch-folder-title">常驻：${escapeHtml(wf.path)}</span>
            <span class="watch-status-badge ${wf.autoOnLaunch ? '' : 'paused'}">${wf.autoOnLaunch ? '自动同步中' : '已暂停'}</span>
          </div>
          <div class="watch-folder-meta">目标分组：${escapeHtml(B.getBaseName(wf.targetFolder || ''))}${wf.lastSyncAt ? ` · 上次 ${formatShortDate(wf.lastSyncAt)}` : ''}</div>
          <div class="watch-card-actions">
            <button class="mini-pill-btn active" id="scWatchSync">立即同步</button>
            <button class="mini-pill-btn" id="scWatchToggle">${wf.autoOnLaunch ? '暂停自动' : '开启自动'}</button>
            <button class="mini-pill-btn" id="scWatchUnbind">解绑</button>
          </div>
        </div>`;
      $('scWatchSync').onclick = async () => {
        await runWatchFolderSync({ silent: false });
        renderWatchCard();
        loadDir(currentDir);
      };
      $('scWatchToggle').onclick = () => {
        const next = !B.getWatchFolder().autoOnLaunch;
        B.setWatchFolder({ autoOnLaunch: next });
        updateSettingsUi();
        renderWatchCard();
        showToast(next ? '已开启打开应用自动同步' : '已暂停自动同步');
      };
      $('scWatchUnbind').onclick = () => {
        B.clearWatchFolder();
        updateSettingsUi();
        renderWatchCard();
        showToast('已取消绑定常驻文件夹');
      };
    };

    const renderCurrentDirBar = () => {
      const bar = $('scCurrentDirBar');
      if (!bar) return;
      if (!currentDir) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
      }
      const curMdCount = (dirData.files || []).length + (dirData.folders || []).reduce((s, f) => s + (f.fileCount || 0), 0);
      const isWatched = B.getWatchFolder().path === currentDir;
      bar.className = 'dir-current-bar';
      bar.innerHTML = `
        <div class="dir-current-info">
          <div class="dir-current-name">${escapeHtml(B.getBaseName(currentDir))}</div>
          <div class="dir-current-sub">含 ${curMdCount} 个 .md（保留多层结构）</div>
        </div>
        <div class="dir-current-actions">
          <button class="dir-compact-btn primary" id="scMoveCurrentDir" ${curMdCount === 0 ? 'disabled' : ''}>整夹移入</button>
          <button class="dir-compact-btn" id="scBindCurrentDir">${isWatched ? '已设常驻' : '设为常驻'}</button>
        </div>`;
      $('scMoveCurrentDir').onclick = async () => {
        try {
          const res = await B.importExternalFolderAsync(currentDir, targetFolder, { keepRootDir: false });
          if (res.missing || !res.movedCount) {
            showToast('该文件夹内暂无可导入的 .md 文件');
            return;
          }
          closeModal();
          renderHome();
          renderManager();
          updateSettingsUi();
          showToast(formatFolderMoveToast(res, B.getBaseName(currentDir)), 2800);
        } catch (err) {
          showToast('整夹移入失败：' + (err && err.message ? err.message : '权限不足'));
        }
      };
      $('scBindCurrentDir').onclick = async () => {
        B.setWatchFolder({ path: currentDir, targetFolder, autoOnLaunch: true });
        const res = await B.syncWatchFolderAsync();
        renderWatchCard();
        renderHome();
        renderManager();
        updateSettingsUi();
        await loadDir(currentDir);
        if (res && res.movedCount > 0) {
          showToast(`已设为常驻并移入 ${res.movedCount} 篇 .md（自动同步 ${res.folderCount} 个分组）`, 2800);
        } else {
          showToast(`已将「${B.getBaseName(currentDir)}」设为常驻自动导入目录`, 2400);
        }
      };
    };

    const loadDir = async path => {
      currentDir = path;
      checkedIds.clear();
      dirData = await B.listPhoneDirectory(path);
      // 渲染面包屑
      const crumb = $('scDirCrumb');
      const parts = path ? path.split('/').filter(Boolean) : [];
      let acc = '';
      const btns = [`<button class="dir-crumb-btn ${!path ? 'current' : ''}" data-go-dir="">内部存储</button>`];
      parts.forEach((p, idx) => {
        acc = acc ? `${acc}/${p}` : p;
        btns.push('<span>›</span>');
        btns.push(`<button class="dir-crumb-btn ${idx === parts.length - 1 ? 'current' : ''}" data-go-dir="${escapeHtml(acc)}">${escapeHtml(p)}</button>`);
      });
      crumb.innerHTML = btns.join('');
      crumb.querySelectorAll('[data-go-dir]').forEach(b => {
        b.onclick = () => loadDir(b.getAttribute('data-go-dir') || '');
      });
      renderCurrentDirBar();
      renderDirList();
    };

    const renderDirList = () => {
      const listEl = $('scDirList');
      const rows = [];
      (dirData.folders || []).forEach(f => {
        const cnt = Number(f.fileCount || 0);
        rows.push(
          `<div class="dir-folder-row">
            <button class="dir-folder-main" data-enter-dir="${escapeHtml(f.path)}">
              <span style="color:var(--accent);display:inline-flex;flex-shrink:0">${renderUiIcon('folderOpen', 18)}</span>
              <div class="scan-item-info">
                <div class="scan-item-name">${escapeHtml(f.name)}</div>
                <div class="scan-item-path">文件夹 · 内含 ${cnt} 个 .md</div>
              </div>
              <span class="tree-chevron">${renderUiIcon('chevronRight', 14)}</span>
            </button>
            <button class="dir-folder-import-btn" data-import-dir="${escapeHtml(f.path)}" ${cnt === 0 ? 'disabled' : ''}>整夹移入</button>
          </div>`
        );
      });
      (dirData.files || []).forEach(f => {
        const active = checkedIds.has(f.id);
        rows.push(
          `<button class="scan-item ${active ? 'active' : ''}" data-dir-fid="${escapeHtml(f.id)}">
            <span class="note-select-circle" style="${active ? 'background:var(--accent);border-color:var(--accent)' : ''}">${active ? renderUiIcon('check', 13) : ''}</span>
            <div class="scan-item-info">
              <div class="scan-item-name">${escapeHtml(f.filename)}</div>
              <div class="scan-item-path">${formatBytes(f.sizeBytes)} · ${formatShortDate(f.updatedAt)}</div>
            </div>
          </button>`
        );
      });
      listEl.innerHTML = rows.join('') || `<p style="font-size:13px;color:var(--text-muted);text-align:center;margin:16px 0">此文件夹暂无可导入的 .md 文件</p>`;
      listEl.querySelectorAll('[data-enter-dir]').forEach(btn => {
        btn.onclick = () => loadDir(btn.getAttribute('data-enter-dir'));
      });
      listEl.querySelectorAll('[data-import-dir]').forEach(btn => {
        btn.onclick = async e => {
          e.stopPropagation();
          const srcPath = btn.getAttribute('data-import-dir');
          try {
            const res = await B.importExternalFolderAsync(srcPath, targetFolder, { keepRootDir: false });
            if (res.missing || !res.movedCount) {
              showToast('该文件夹内暂无可导入的 .md 文件');
              return;
            }
            closeModal();
            renderHome();
            renderManager();
            updateSettingsUi();
            showToast(formatFolderMoveToast(res, B.getBaseName(srcPath)), 2800);
          } catch (err) {
            showToast('整夹移入失败：' + (err && err.message ? err.message : '权限不足'));
          }
        };
      });
      listEl.querySelectorAll('[data-dir-fid]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-dir-fid');
          if (checkedIds.has(id)) checkedIds.delete(id);
          else checkedIds.add(id);
          renderDirList();
        };
      });
      refreshFooter();
    };

    const refreshQuickList = () => {
      const listEl = $('scList');
      const headEl = $('scResHead');
      headEl.classList.toggle('hidden', results.length === 0);
      $('scResCount').textContent = `找到 ${results.length} 个 .md 文件`;
      $('scSelectAll').textContent = results.length && checkedIds.size === results.length ? '取消全选' : '全选';
      refreshFooter();

      listEl.innerHTML = results
        .map(f => {
          const active = checkedIds.has(f.id);
          return `<button class="scan-item ${active ? 'active' : ''}" data-sc-id="${escapeHtml(f.id)}">
            <span class="note-select-circle" style="${active ? 'background:var(--accent);border-color:var(--accent)' : ''}">${active ? renderUiIcon('check', 13) : ''}</span>
            <div class="scan-item-info">
              <div class="scan-item-name">${escapeHtml(f.filename)}</div>
              <div class="scan-item-path">${escapeHtml(f.sourceDir)} · ${formatBytes(f.sizeBytes)} · ${formatShortDate(f.updatedAt)}</div>
            </div>
          </button>`;
        })
        .join('');

      listEl.querySelectorAll('[data-sc-id]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-sc-id');
          if (checkedIds.has(id)) checkedIds.delete(id);
          else checkedIds.add(id);
          refreshQuickList();
        };
      });
    };

    $('scTabBrowse').onclick = () => {
      tab = 'browse';
      checkedIds.clear();
      $('scTabBrowse').classList.add('active');
      $('scTabQuick').classList.remove('active');
      $('scBrowsePane').classList.remove('hidden');
      $('scQuickPane').classList.add('hidden');
      refreshFooter();
    };
    $('scTabQuick').onclick = () => {
      tab = 'quick';
      checkedIds.clear();
      $('scTabQuick').classList.add('active');
      $('scTabBrowse').classList.remove('active');
      $('scQuickPane').classList.remove('hidden');
      $('scBrowsePane').classList.add('hidden');
      refreshQuickList();
    };

    $('scScopes').querySelectorAll('[data-scope]').forEach(chip => {
      chip.onclick = () => {
        const sc = chip.getAttribute('data-scope');
        if (selectedScopes.has(sc)) selectedScopes.delete(sc);
        else selectedScopes.add(sc);
        chip.classList.toggle('active', selectedScopes.has(sc));
      };
    });

    $('scRun').onclick = async () => {
      if (!selectedScopes.size) {
        showToast('请至少勾选一个扫描目录');
        return;
      }
      results = await B.scanExternalMd([...selectedScopes]);
      checkedIds = new Set(results.map(r => r.id));
      refreshQuickList();
      if (!results.length) showToast('所选目录暂无未导入的 .md 文件');
    };

    $('scSelectAll').onclick = () => {
      if (checkedIds.size === results.length) checkedIds.clear();
      else checkedIds = new Set(results.map(r => r.id));
      refreshQuickList();
    };

    $('scTargetBtn').onclick = () => {
      const savedDir = currentDir;
      openFolderPicker({
        title: '选择导入目标文件夹',
        selectedPath: targetFolder,
        onPick: path => {
          openScannerModal({ initialDir: savedDir, initialTargetFolder: path });
          setTimeout(() => showToast(`目标文件夹已设为「${B.getBaseName(path)}」`), 80);
        }
      });
    };

    $('scImportBtn').onclick = async () => {
      const pool = tab === 'browse' ? (dirData.files || []) : results;
      const selectedItems = pool.filter(f => checkedIds.has(f.id));
      try {
        const count = await B.importExternalFilesAsync(selectedItems, targetFolder, tab === 'browse' ? currentDir : null);
        closeModal();
        renderHome();
        renderManager();
        showToast(`已移动导入 ${count} 篇 .md 至「${B.getBaseName(targetFolder)}」`);
      } catch (err) {
        showToast('导入失败：' + (err && err.message ? err.message : '权限不足'));
      }
    };

    $('scOpenLocalDir').onclick = () => {
      $('hiddenDirInput').dataset.targetFolder = targetFolder;
      $('hiddenDirInput').click();
    };

    $('scPickFile').onclick = () => {
      $('hiddenMdFileInput').dataset.targetFolder = targetFolder;
      $('hiddenMdFileInput').click();
    };

    $('scClose').onclick = closeModal;
    renderWatchCard();
    loadDir(currentDir);
  }

  // ===== 设置页 =====
  function openSettings() {
    updateSettingsUi();
    $('viewSettings').classList.remove('hidden');
  }

  function closeSettings() {
    $('viewSettings').classList.add('hidden');
    applyEditorFontSizes();
    renderHome();
  }

  function updateSettingsUi() {
    const s = B.getSettings();
    $('themeSegmented').querySelectorAll('[data-theme-opt]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-theme-opt') === s.theme);
    });

    $('rangeTitleSize').value = s.titleFontSize;
    $('rangeBodySize').value = s.bodyFontSize;
    $('titleSizeVal').textContent = `${s.titleFontSize}px`;
    $('bodySizeVal').textContent = `${s.bodyFontSize}px`;
    $('fontPreviewTitle').style.fontSize = `${s.titleFontSize}px`;
    $('fontPreviewBody').style.fontSize = `${s.bodyFontSize}px`;
    $('rangeCapsuleSize').value = s.capsuleScale || 100;
    $('rangeFolderSize').value = s.folderScale || 100;
    $('rangeNoteSize').value = s.noteScale || 100;
    $('capsuleSizeVal').textContent = `${s.capsuleScale || 100}%`;
    $('folderSizeVal').textContent = `${s.folderScale || 100}%`;
    $('noteSizeVal').textContent = `${s.noteScale || 100}%`;
    applyHomeScales();

    const dbBtn = $('toggleDragonBalls');
    if (dbBtn) { dbBtn.classList.toggle('on', s.dragonBalls !== false); dbBtn.setAttribute('aria-checked', String(s.dragonBalls !== false)); }
    const bioBtn = $('toggleBiometric');
    bioBtn.classList.toggle('on', !!s.biometricEnabled);
    bioBtn.setAttribute('aria-checked', String(!!s.biometricEnabled));

    const hasPat = B.hasPattern();
    $('patternRowTitle').textContent = hasPat ? '修改 9 点手势密码' : '设置 9 点手势密码';
    $('patternRowDesc').textContent = hasPat ? '已启用 · 点击先验证旧密码再修改' : '未设置，首次进入私密区时引导创建';

    $('rootPathText').textContent = s.rootPath;
    const wfDesc = $('watchFolderDesc');
    if (wfDesc) {
      const wf = B.getWatchFolder();
      if (wf.path) {
        wfDesc.textContent = `${wf.path} → ${B.getBaseName(wf.targetFolder || '')}（${wf.autoOnLaunch ? '自动同步中' : '已暂停'}）`;
      } else {
        wfDesc.textContent = '未设定 · 绑定后打开应用自动将 .md 移入对应分组';
      }
    }
    const isNative = B.hasNative('LocalMdFile');
    $('versionLabel').textContent = `当前版本 v${APP_VERSION}${isNative ? '' : '（预览版模拟环境）'}`;

    const permRow = $('storagePermRow');
    if (isNative) {
      B.checkStoragePermission().then(res => {
        if (!res || res.granted) {
          permRow.classList.add('hidden');
        } else {
          permRow.classList.remove('hidden');
        }
      }).catch(() => {});
    } else {
      permRow.classList.add('hidden');
    }
  }

  // ===== 免翻墙多镜像自动检测更新（Android 真机走 ApkUpdater） =====
  const UPDATE_META_URLS = [
    'https://hk.gh-proxy.org/https://raw.githubusercontent.com/larxgupaexvhjo4-spec/md-notes/main/version.json',
    'https://gh-proxy.org/https://raw.githubusercontent.com/larxgupaexvhjo4-spec/md-notes/main/version.json',
    'https://gh-proxy.com/https://raw.githubusercontent.com/larxgupaexvhjo4-spec/md-notes/main/version.json',
    'https://ghproxy.net/https://raw.githubusercontent.com/larxgupaexvhjo4-spec/md-notes/main/version.json',
    'https://cdn.jsdelivr.net/gh/larxgupaexvhjo4-spec/md-notes@main/version.json',
    'https://raw.githubusercontent.com/larxgupaexvhjo4-spec/md-notes/main/version.json'
  ];

  async function checkForAppUpdate(silent = false) {
    const updater = B.nativePlugin('ApkUpdater');
    if (!updater) {
      if (!silent) showToast(`当前已是最新预览版 v${APP_VERSION}（真机 APK 自动走国内多镜像检查更新）`, 2600);
      return;
    }
    try {
      if (!silent) showToast('正在检查更新…', 1500);
      const localInfo = await updater.getAppVersion();
      const localCode = Number((localInfo && localInfo.versionCode) || APP_VERSION_CODE);
      const fetchRes = await updater.fetchRemoteJson({ urls: UPDATE_META_URLS });
      if (!fetchRes || !fetchRes.ok || !fetchRes.rawJson) {
        if (!silent) showToast('暂未连接到更新通道，请稍后再试');
        return;
      }
      const remote = JSON.parse(fetchRes.rawJson);
      const remoteCode = Number(remote.versionCode || 0);
      if (remoteCode <= localCode) {
        if (!silent) showToast(`已是最新版本 v${localInfo.versionName || APP_VERSION}`);
        return;
      }
      openUpdateModal(remote, updater);
    } catch (err) {
      if (!silent) showToast('检查更新失败：' + (err && err.message ? err.message : '网络异常'));
    }
  }

  function openUpdateModal(remote, updater) {
    const notes = Array.isArray(remote.notes) ? remote.notes : ['修复已知问题并优化体验'];
    const urls = Array.isArray(remote.apkUrls) && remote.apkUrls.length ? remote.apkUrls : [remote.apkUrl].filter(Boolean);

    showModal(
      `<div class="dialog-card">
        <h3 class="sheet-title">发现新版本 v${escapeHtml(remote.version || '')}</h3>
        <div class="dialog-msg" style="max-height:180px;overflow-y:auto">
          ${notes.map(n => `• ${escapeHtml(n)}`).join('<br>')}
        </div>
        <div class="hidden" id="updProgressWrap" style="display:flex;flex-direction:column;gap:6px">
          <div style="height:8px;border-radius:99px;background:var(--bg);overflow:hidden;border:1px solid var(--border)">
            <div id="updProgressBar" style="height:100%;width:0%;background:var(--accent);transition:width 0.15s"></div>
          </div>
          <span id="updProgressText" style="font-size:12px;color:var(--text-muted)">准备下载…</span>
        </div>
        <div class="dialog-actions">
          <button class="pill-action-btn" id="updLater">取消</button>
          <button class="pill-action-btn primary" id="updStart">立即更新</button>
        </div>
      </div>`,
      { center: true }
    );

    $('updLater').onclick = closeModal;
    $('updStart').onclick = async () => {
      $('updStart').disabled = true;
      $('updProgressWrap').classList.remove('hidden');
      let listener = null;
      try {
        listener = await updater.addListener('downloadProgress', ev => {
          const pct = Math.max(0, Math.min(100, Number(ev.percent || 0)));
          if ($('updProgressBar')) $('updProgressBar').style.width = `${pct}%`;
          if ($('updProgressText')) $('updProgressText').textContent = `正在下载安装包… ${pct}%`;
        });
        const res = await updater.downloadAndInstall({ urls, version: remote.version || 'latest' });
        if (res && res.status === 'need_permission') {
          showToast('请允许「安装未知应用」后自动继续安装', 3200);
        } else if (res && res.status === 'installing') {
          closeModal();
        }
      } catch (err) {
        if ($('updStart')) $('updStart').disabled = false;
        showToast('下载更新失败：' + (err && err.message ? err.message : '通道繁忙'));
      } finally {
        if (listener && listener.remove) try { listener.remove(); } catch (_) {}
      }
    };
  }

  // ===== 事件绑定 =====
  function bindEvents() {
    $('btnOpenSearch').onclick = openSearch;
    $('btnCloseSearch').onclick = () => $('viewSearch').classList.add('hidden');
    $('searchInput').addEventListener('input', renderSearch);
    $('btnSearchScopeAll').onclick = () => {
      ui.searchMode = 'all';
      renderSearch();
    };
    $('btnSearchScopeFolder').onclick = () => {
      ui.searchMode = 'folder';
      renderSearch();
    };

    $('btnHomeMore').onclick = openHomeMoreMenu;
    $('btnToggleViewMode').onclick = () => {
      const s = B.getSettings();
      B.updateSettings({ viewMode: s.viewMode === 'grid' ? 'list' : 'grid' });
      refreshViewModeBtn();
      renderHome();
    };
    $('popoverBackdrop').onclick = e => {
      if (e.target === $('popoverBackdrop')) closePopover();
    };

    $('btnOpenManager').onclick = openManager;
    $('btnCloseManager').onclick = closeManager;
    $('btnManagerAddFolder').onclick = () => openNotebookModal({ defaultParent: '' });
    $('btnManagerManage').onclick = enterManagerEditMode;
    $('btnManagerDone').onclick = finishManagerEditMode;
    $('btnMgrEdit').onclick = () => {
      const sel = getValidSelectedFolders();
      if (sel.length !== 1) return;
      openNotebookModal({ editPath: sel[0] });
    };
    $('btnMgrPin').onclick = () => {
      const sel = getValidSelectedFolders();
      if (!sel.length) return;
      const allPinned = sel.every(p => B.isFolderPinned(p));
      sel.forEach(p => B.setFolderPinned(p, !allPinned));
      renderManager();
      renderHome();
      showToast(allPinned ? `已取消置顶 ${sel.length} 个分组` : `已置顶 ${sel.length} 个分组`);
    };
    $('btnMgrPrivate').onclick = () => {
      const sel = getValidSelectedFolders();
      if (!sel.length) return;
      const allPriv = sel.every(fp => B.isFolderPrivate(fp));
      const doIt = () => {
        sel.forEach(fp => B.setFolderPrivate(fp, !allPriv));
        ui.managerSelectedFolders.clear();
        renderManager(); renderHome();
        showToast(allPriv ? '已取消私密，移回原位置' : '已移入私密文件夹');
      };
      if (!allPriv) verifyPrivateThen(doIt); else doIt();
    };
    $('btnMgrDelete').onclick = () => {
      const sel = getValidSelectedFolders();
      if (!sel.length) return;
      const total = sel.reduce((sum, p) => sum + B.countNotesInFolder(p, true), 0);
      openConfirmDialog({
        title: `删除已选 ${sel.length} 个分组`,
        message: total > 0
          ? `删除后这 ${sel.length} 个分组及其子分组将被移除，内部 ${total} 篇便签将安全移入「最近删除」（保留 30 天可恢复）。`
          : `确定删除这 ${sel.length} 个空分组吗？`,
        confirmText: '删除',
        danger: true,
        onConfirm: () => {
          const res = B.deleteFolders(sel);
          if (ui.viewScope.type === 'folder' && sel.some(p => ui.viewScope.path === p || ui.viewScope.path.startsWith(p + '/'))) {
            ui.viewScope = { type: 'all' };
          }
          ui.managerSelectedFolders.clear();
          renderManager();
          renderHome();
          showToast(res.trashedNotes > 0
            ? `已删除 ${res.deletedFolders} 个分组，${res.trashedNotes} 篇便签已移入最近删除`
            : `已删除 ${res.deletedFolders} 个分组`);
        }
      });
    };
    $('btnGoAllNotes').onclick = () => {
      ui.viewScope = { type: 'all' };
      closeManager();
      renderHome();
    };
    $('btnGoPrivate').onclick = enterPrivateZone;
    $('btnGoTrash').onclick = () => {
      ui.viewScope = { type: 'trash' };
      closeManager();
      renderHome();
    };
    $('btnManagerScan').onclick = openScannerModal;

    $('btnEmptyTrash').onclick = () => {
      openConfirmDialog({
        title: '清空回收站',
        message: '清空后将彻底删除全部回收站笔记，无法恢复，是否继续？',
        confirmText: '彻底清空',
        danger: true,
        onConfirm: () => {
          B.emptyTrash();
          renderHome();
          showToast('回收站已清空');
        }
      });
    };
    $('btnLockPrivateNow').onclick = () => lockPrivateZone(false);

    bindLongPress($('btnNewNote'), () => openEditor(null), () => {
      if (navigator.vibrate) navigator.vibrate(15);
      const parent = ui.viewScope.type === 'folder' ? ui.viewScope.path : '';
      openNotebookModal({ defaultParent: parent });
    });

    // 批量编辑 / 批量分享顶栏（全选 · 取消 · 完成）
    $('btnBatchCancel').onclick = () => {
      exitBatchMode();
      renderHome();
    };
    $('btnBatchDone').onclick = () => {
      if (ui.batchPurpose === 'share' && ui.selectedIds.size > 0) {
        const notes = [...ui.selectedIds].map(id => B.getNoteById(id)).filter(Boolean);
        openShareModal(notes);
        return;
      }
      if (ui.batchPurpose === 'merge') {
        if (ui.selectedOrder.length < 2) {
          showToast('请至少选择 2 篇笔记进行合体');
          return;
        }
        openMergeConfirmModal();
        return;
      }
      exitBatchMode();
      renderHome();
    };
    $('btnBatchSelectAll').onclick = () => {
      if (ui.batchKind === 'folder') {
        const list = currentSubfolders();
        if (ui.selectedFolders.size === list.length) ui.selectedFolders.clear();
        else ui.selectedFolders = new Set(list.map(f => f.path));
      } else {
        const list = visibleNotesForScope(ui.viewScope);
        if (ui.selectedIds.size === list.length) {
          ui.selectedIds.clear(); ui.selectedOrder = [];
        } else {
          ui.selectedIds = new Set(list.map(n => n.id));
          ui.selectedOrder = list.map(n => n.id);
        }
      }
      updateBatchUi(); renderHome();
    };
    $('btnDoBatchMerge').onclick = () => {
      if (ui.selectedOrder.length < 2) { showToast('请至少选择 2 篇笔记进行合体'); return; }
      openMergeConfirmModal();
    };
    const selectedNotes = () => [...ui.selectedIds].map(id => B.getNoteById(id)).filter(Boolean);
    const selectedFolderNotes = () => {
      const seen = new Set(); const out = [];
      B.getNotesForView({ type: 'all' }).forEach(n => {
        for (const fp of ui.selectedFolders) {
          if ((n.folderPath === fp || n.folderPath.startsWith(fp + '/')) && !seen.has(n.id)) { seen.add(n.id); out.push(n); }
        }
      });
      return out;
    };
    // 选中文件夹中去掉已被祖先文件夹包含的子夹，避免重复移动/删除
    const topSelectedFolders = () => [...ui.selectedFolders]
      .filter(fp => ![...ui.selectedFolders].some(o => o !== fp && fp.startsWith(o + '/')));
    $('btnBatchPin').onclick = () => {
      if (ui.batchKind === 'folder') {
        const paths = [...ui.selectedFolders]; if (!paths.length) return;
        const allPinned = paths.every(fp => B.isFolderPinned(fp));
        paths.forEach(fp => B.setFolderPinned(fp, !allPinned));
        exitBatchMode(); renderHome(); renderManager();
        showToast(allPinned ? '已取消置顶' : '已置顶文件夹'); return;
      }
      const notes = selectedNotes(); if (!notes.length) return;
      const allPinned = notes.every(n => B.isNotePinned(n));
      notes.forEach(n => B.setNotePinned(n.id, !allPinned));
      exitBatchMode(); renderHome();
      showToast(allPinned ? '已取消置顶' : '已置顶');
    };
    $('btnBatchSplit').onclick = () => {
      const notes = selectedNotes(); if (notes.length !== 1) return;
      exitBatchMode(); openSplitView(notes[0].id);
    };
    $('btnBatchMove').onclick = () => {
      if (ui.batchKind === 'folder') {
        const paths = topSelectedFolders();
        if (!paths.length) return showToast('请先选择文件夹');
        if (paths.length === 1) { exitBatchMode(); moveFolderByPath(paths[0]); return; }
        openFolderPicker({
          title: `移动 ${paths.length} 个文件夹到…`,
          excludeSubtrees: paths,
          onPick: dest => {
            let ok = 0;
            paths.forEach(fp => { if (B.moveFolder(fp, dest).ok) ok++; });
            exitBatchMode(); renderHome(); renderManager();
            showToast(`已移动 ${ok} 个文件夹`);
          }
        });
        return;
      }
      const ids = [...ui.selectedIds];
      if (!ids.length) return showToast('请先选择便签');
      openFolderPicker({
        title: `移动 ${ids.length} 篇便签到…`,
        onPick: target => {
          ids.forEach(id => B.moveNoteToFolder(id, target));
          exitBatchMode(); renderHome();
          showToast(`已移动 ${ids.length} 篇便签`);
        }
      });
    };
    const doBatchShare = () => {
      const notes = ui.batchKind === 'folder' ? selectedFolderNotes() : selectedNotes();
      if (!notes.length) return showToast(ui.batchKind === 'folder' ? '所选文件夹里还没有便签' : '请先选择便签');
      openShareModal(notes);
    };
    $('btnBatchShare').onclick = doBatchShare;
    $('btnDoBatchShare').onclick = doBatchShare;
    $('btnBatchMerge').onclick = () => {
      if (ui.batchKind === 'folder') {
        if (ui.selectedFolders.size < 2) return showToast('请至少选择 2 个文件夹进行合并');
        openFolderMergeModal();
        return;
      }
      if (ui.selectedOrder.length === 1) { const id = ui.selectedOrder[0]; enterBatchMode('merge', [id]); showToast('已预选第 1 篇，请继续选择要合体的笔记'); return; }
      if (ui.selectedOrder.length < 2) return showToast('请至少选择 2 篇笔记进行合并');
      openMergeConfirmModal();
    };
    $('btnBatchRename').onclick = () => {
      const paths = [...ui.selectedFolders];
      if (paths.length !== 1) return;
      exitBatchMode();
      openNotebookModal({ editPath: paths[0] });
    };
    $('btnBatchPrivate').onclick = () => {
      if (ui.batchKind === 'folder') {
        const paths = topSelectedFolders(); if (!paths.length) return;
        const allPriv = paths.every(fp => B.isFolderPrivate(fp));
        const doIt = () => {
          paths.forEach(fp => B.setFolderPrivate(fp, !allPriv));
          exitBatchMode(); renderHome(); renderManager();
          showToast(allPriv ? '已取消私密，移回原位置' : '已移入私密文件夹');
        };
        if (!allPriv) verifyPrivateThen(doIt); else doIt();
        return;
      }
      const notes = selectedNotes();
      if (!notes.length) return;
      if (notes.length > 1) {
        verifyPrivateThen(() => { notes.forEach(n => B.moveNoteToPrivate(n.id)); exitBatchMode(); renderHome(); showToast(`已将 ${notes.length} 篇移入私密文件夹`); });
        return;
      }
      if (B.isNotePrivate(notes[0])) {
        B.moveNoteOutOfPrivate(notes[0].id);
        exitBatchMode(); renderHome(); showToast('已移出私密，回原位置');
      } else {
        verifyPrivateThen(() => { B.moveNoteToPrivate(notes[0].id); exitBatchMode(); renderHome(); showToast('已移入私密文件夹'); });
      }
    };
    $('btnBatchDelete').onclick = () => {
      if (ui.batchKind === 'folder') {
        const paths = topSelectedFolders();
        if (!paths.length) return showToast('请先选择文件夹');
        openConfirmDialog({
          title: '删除文件夹',
          message: `确认删除所选 ${paths.length} 个文件夹？内部笔记会安全移入最近删除，不会丢失。`,
          confirmText: '删除', danger: true,
          onConfirm: () => {
            paths.forEach(fp => B.deleteFolder(fp));
            if (ui.viewScope.type === 'folder' && paths.some(fp => ui.viewScope.path === fp || ui.viewScope.path.startsWith(fp + '/'))) {
              ui.viewScope = { type: 'all' };
            }
            exitBatchMode(); renderHome(); renderManager();
            showToast('已删除文件夹，笔记已移入回收站');
          }
        });
        return;
      }
      const ids = [...ui.selectedIds];
      if (!ids.length) return showToast('请先选择便签');
      ids.forEach(id => B.moveNoteToTrash(id));
      exitBatchMode(); renderHome();
      showUndoToast(`已将 ${ids.length} 篇移入最近删除`, () => {
        ids.forEach(id => B.restoreNoteFromTrash(id));
        renderHome(); showToast('已恢复');
      });
    };

    // 笔记内块底部功能排（长按选中块后出现）
    $('btnBlockShare').onclick = () => { if (ui.blockActionIdx >= 0) shareBlockBySegIdx(ui.blockActionIdx); };
    $('btnBlockUp').onclick = () => { if (ui.blockActionIdx >= 0) moveBlockBySegIdx(ui.blockActionIdx, -1); };
    $('btnBlockDown').onclick = () => { if (ui.blockActionIdx >= 0) moveBlockBySegIdx(ui.blockActionIdx, 1); };
    $('btnBlockDelete').onclick = () => { if (ui.blockActionIdx >= 0) deleteBlockBySegIdx(ui.blockActionIdx); };
    $('btnBlockCancel').onclick = () => { hideBlockActionBar(); renderWysiwygEditor(true); };

    // 编辑页
    $('btnEditorBack').onclick = closeEditor;
    $('btnEditorUndo').onclick = performUndo;
    $('btnEditorRedo').onclick = performRedo;
    $('btnEditorShare').onclick = openEditorShareSheet;
    $('btnEditorMore').onclick = openEditorMoreMenu;
    $('btnEditorFolderPick').onclick = pickFolderForActiveEditor;
    $('btnEditorHr').onclick = () => openDividerStyleSheet();
    if ($('btnEditorChart')) $('btnEditorChart').onclick = openInsertChartEditor;
    if ($('btnEditorWiki')) $('btnEditorWiki').onclick = openWikiLinkPicker;
    if ($('btnEditorFlash')) $('btnEditorFlash').onclick = openInsertFlashcardEditor;
    if ($('btnOpenGraph')) $('btnOpenGraph').onclick = () => { if (!ui.managerEditMode) openGraphView(); };
    if ($('btnCloseGraph')) $('btnCloseGraph').onclick = closeGraphView;
    if ($('btnGraphIsolated')) $('btnGraphIsolated').onclick = () => { ui.graphShowIsolated = !ui.graphShowIsolated; renderWikiGraph(); };
    $('btnEditorBullet').onclick = () => toggleEditorListMode('bullet');
    $('btnEditorNumber').onclick = () => toggleEditorListMode('number');
    $('editorBody').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) handleEditorListNewline(e);
      if (e.key === 'Backspace' && !e.isComposing && !isWysiwygMode()) {
        const ta = $('editorBody');
        if (ta.selectionStart === ta.selectionEnd) {
          const res = removeListMarkerAt(ta.value, ta.selectionStart);
          if (res) {
            e.preventDefault();
            applyEditorBodyEdit(res.text, res.pos);
          }
        }
      }
    });
    $('editorBody').addEventListener('beforeinput', e => {
      if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
        handleEditorListNewline(e);
      }
    });

    // 页内查找替换条
    $('editorFindInput').addEventListener('input', () => updateEditorFindMatches(false));
    $('editorFindInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        stepEditorFind(e.shiftKey ? -1 : 1);
      }
    });
    $('btnFindPrev').onclick = () => stepEditorFind(-1);
    $('btnFindNext').onclick = () => stepEditorFind(1);
    $('btnFindToggleReplace').onclick = () => {
      ui.findReplaceVisible = !ui.findReplaceVisible;
      $('editorReplaceRow').classList.toggle('hidden', !ui.findReplaceVisible);
      $('btnFindToggleReplace').classList.toggle('active', ui.findReplaceVisible);
    };
    $('btnFindClose').onclick = closeEditorFindBar;
    $('btnReplaceOne').onclick = replaceCurrentMatch;
    $('btnReplaceAll').onclick = replaceAllMatches;
    $('editorBody').addEventListener('scroll', syncFindHighlightsScroll);

    // 阅读视图：待办勾选直接回写原文本（长按不选字不复制，只有输入框可复制）
    const previewEl = $('editorPreview');
    previewEl.addEventListener('change', e => {
      const cb = e.target.closest('.md-task-cb');
      if (!cb || !ui.activeNote) return;
      const idx = Number(cb.getAttribute('data-line-idx'));
      const lines = $('editorBody').value.split(/\r?\n/);
      if (Number.isNaN(idx) || idx < 0 || idx >= lines.length) return;
      const updated = lines[idx].replace(/^(\s*[-*+]\s+\[)[ xX](\])/, `$1${cb.checked ? 'x' : ' '}$2`);
      if (updated === lines[idx]) return;
      maybeTakeInitialHistorySnapshot();
      pushUndoSnapshot();
      lines[idx] = updated;
      $('editorBody').value = lines.join('\n');
      ui.activeNote.content = $('editorBody').value;
      pushUndoSnapshot();
      updateEditorInfoBar();
      scheduleAutoSave();
      const wrap = document.querySelector('.editor-body-wrap');
      const prevScroll = wrap ? wrap.scrollTop : 0;
      renderEditorPreviewContent();
      if (wrap) wrap.scrollTop = prevScroll;
    });

    // 点图上元素直接编辑；点树节点角标折叠/展开
    previewEl.addEventListener('click', e => {
      const wikiLink = e.target.closest('[data-wiki-target]');
      if (wikiLink) {
        openWikiTarget(wikiLink.getAttribute('data-wiki-target'));
        return;
      }
      const backlink = e.target.closest('[data-backlink-id]');
      if (backlink) {
        jumpToNote(backlink.getAttribute('data-backlink-id'), true);
        return;
      }
      const flashBtn = e.target.closest('[data-flash-action]');
      if (flashBtn) {
        const flashBlock = e.target.closest('[data-flash-block="1"]');
        if (flashBlock) handleFlashAction(flashBlock, flashBtn.getAttribute('data-flash-action'));
        return;
      }
      const inlineAct = e.target.closest('[data-inline-act]');
      const chartBlock0 = e.target.closest('[data-chart-block="1"], [data-flash-block="1"]');
      if (inlineAct && chartBlock0) {
        handleInlineAct(chartBlock0, inlineAct.getAttribute('data-inline-act'), inlineAct);
        return;
      }
      if (e.target.closest('[data-inline-field]')) return;
      const toggle = e.target.closest('[data-tree-toggle]');
      const chartBlock = e.target.closest('[data-chart-block="1"]');
      const heatCell = e.target.closest('[data-heat-day]');
      if (heatCell && chartBlock) {
        // 点热力图日期格子：循环切换强度并原地保存
        const start = Number(chartBlock.getAttribute('data-raw-start'));
        const end = Number(chartBlock.getAttribute('data-raw-end'));
        const lines = $('editorBody').value.split(/\r?\n/);
        const fence = (lines[start] || '').trim().match(/^```\s*([A-Za-z]+)?/);
        const parsed = parseChartBlock(fence ? fence[1] : '', lines.slice(start + 1, end));
        if (parsed && parsed.type === 'heatmap') {
          const day = Number(heatCell.getAttribute('data-heat-day'));
          const nextLevel = ((parsed.days[day] || 0) + 1) % 4;
          if (nextLevel === 0) delete parsed.days[day];
          else parsed.days[day] = nextLevel;
          const blockText = serializeChartBlock({
            type: 'heatmap', title: parsed.title,
            heatYearMonth: `${parsed.year}-${String(parsed.month).padStart(2, '0')}`,
            heatDays: parsed.days
          });
          replaceChartBlockLines(start, end, blockText);
        }
        return;
      }
      if (toggle && chartBlock) {
        const key = `L${chartBlock.getAttribute('data-raw-start')}:${toggle.getAttribute('data-tree-toggle')}`;
        ui.chartCollapsed[key] = !ui.chartCollapsed[key];
        const wrap = document.querySelector('.editor-body-wrap');
        const prevScroll = wrap ? wrap.scrollTop : 0;
        renderEditorPreviewContent();
        if (wrap) wrap.scrollTop = prevScroll;
        return;
      }
      if (chartBlock) {
        const start = Number(chartBlock.getAttribute('data-raw-start'));
        const itemEl = e.target.closest('[data-inline-item]');
        const nodeEl = e.target.closest('[data-inline-node]');
        const eventEl = e.target.closest('[data-inline-event]');
        const quadEl = e.target.closest('[data-inline-quad-item]');
        if (itemEl) selectInline(start, 'item', Number(itemEl.getAttribute('data-inline-item')));
        else if (nodeEl) selectInline(start, 'node', Number(nodeEl.getAttribute('data-inline-node')));
        else if (eventEl) selectInline(start, 'event', Number(eventEl.getAttribute('data-inline-event')));
        else if (quadEl) selectInline(start, 'quad', Number(quadEl.getAttribute('data-inline-quad-item')));
        else if (e.target.closest('[data-inline-title]')) selectInline(start, 'title', -1, 'title');
        else selectInline(start, 'chart', -1);
        renderEditorPreviewContent();
      }
    });

    // 所见即所得编辑区：点文字块编辑、点图表修改、点双链跳转、分割线点按换样式
    const wysEl = $('editorWysiwyg');
    if (wysEl) {
      wysEl.addEventListener('click', e => {
        if (Date.now() < ui.suppressTapUntil) return;
        if (ui.blockActionIdx >= 0) hideBlockActionBar();
        if (e.target.closest('.md-task-cb')) return;
        const expandBtn = e.target.closest('[data-chart-expand]');
        if (expandBtn) {
          const holder = expandBtn.closest('[data-chart-block="1"], [data-flash-block="1"], [data-table-block="1"]');
          if (holder) {
            openChartViewer(Number(holder.getAttribute('data-raw-start')), Number(holder.getAttribute('data-raw-end')));
          }
          return;
        }
        // 双击图表/表格/闪卡空白处进全屏（图上编辑元素不触发）
        const chartHolder = e.target.closest('[data-chart-block="1"], [data-flash-block="1"], [data-table-block="1"]');
        if (chartHolder && !e.target.closest('[data-inline-act], [data-inline-field], [data-inline-item], [data-inline-node], [data-inline-event], [data-inline-quad-item], [data-inline-title], [data-flash-action], [data-tree-toggle], [data-heat-day], button, input, textarea, select, a')) {
          const key = `${chartHolder.getAttribute('data-raw-start')}:${chartHolder.getAttribute('data-raw-end')}`;
          const now = Date.now();
          if (ui.wysLastChartTap && ui.wysLastChartTap.key === key && now - ui.wysLastChartTap.at < 380) {
            ui.wysLastChartTap = null;
            openChartViewer(Number(chartHolder.getAttribute('data-raw-start')), Number(chartHolder.getAttribute('data-raw-end')));
            return;
          }
          ui.wysLastChartTap = { key, at: now };
        }
        if (e.target.closest('#wysEditTextarea')) return;
        const blockEl = e.target.closest('[data-seg-idx]');
        const segIdx = blockEl ? Number(blockEl.getAttribute('data-seg-idx')) : -1;
        const wikiLink = e.target.closest('[data-wiki-target]');
        const backlink = e.target.closest('[data-backlink-id]');
        const flashBtn = e.target.closest('[data-flash-action]');
        const treeToggle = e.target.closest('[data-tree-toggle]');
        const heatCell = e.target.closest('[data-heat-day]');
        const inlineAct = e.target.closest('[data-inline-act]');
        const inlineField = e.target.closest('[data-inline-field]');
        const itemEl = e.target.closest('[data-inline-item]');
        const nodeEl = e.target.closest('[data-inline-node]');
        const eventEl = e.target.closest('[data-inline-event]');
        const quadEl = e.target.closest('[data-inline-quad-item]');
        const titleEl = e.target.closest('[data-inline-title]');
        if (inlineField) return; // 图内输入框：不打断输入，失焦/回车落盘
        const isTrailing = !!e.target.closest('[data-wys-trailing]');
        const gapEl = e.target.closest('[data-wys-gap-after]');
        const isPlaceholder = !!e.target.closest('[data-wys-placeholder]');
        // 先提交正在编辑的块，再按块序号在新渲染中定位目标（行号可能已变化）
        if (ui.wysEditIdx !== -1) commitWysEdit();
        if (isTrailing || gapEl) {
          clearInlineSel();
          const segs = segmentNoteBlocks($('editorBody').value);
          let after;
          if (gapEl) after = Number(gapEl.getAttribute('data-wys-gap-after'));
          else {
            after = segs.length - 1;
            while (after > 0 && segs[after].type === 'blank') after--;
          }
          startWysNewParagraph(segs.some(sg => sg.type !== 'blank') ? after : -1);
          return;
        }
        if (isPlaceholder) { clearInlineSel(); startWysNewParagraph(-1); return; }
        if (wikiLink) { openWikiTarget(wikiLink.getAttribute('data-wiki-target')); return; }
        if (backlink) { jumpToNote(backlink.getAttribute('data-backlink-id'), true); return; }
        if (segIdx < 0) { if (ui.inlineSel) { clearInlineSel(); renderWysiwygEditor(true); } return; }
        ui.wysSelectedIdx = segIdx;
        const segs = segmentNoteBlocks($('editorBody').value);
        const seg = segs[segIdx];
        if (!seg) return;
        const freshBlock = wysEl.querySelector(`[data-seg-idx="${segIdx}"]`);
        if (seg.type === 'chart' || seg.type === 'flashcard') {
          const cb = freshBlock
            ? freshBlock.querySelector('[data-chart-block="1"], [data-flash-block="1"]')
            : null;
          if (!cb) return;
          if (inlineAct) {
            handleInlineAct(cb, inlineAct.getAttribute('data-inline-act'), inlineAct);
            return;
          }
          if (flashBtn && seg.type === 'flashcard') {
            handleFlashAction(cb, flashBtn.getAttribute('data-flash-action'));
            return;
          }
          if (seg.type === 'chart' && heatCell) {
            const lines = $('editorBody').value.split(/\r?\n/);
            const fence = (lines[seg.startLine] || '').trim().match(/^```\s*([A-Za-z]+)?/);
            const parsed = parseChartBlock(fence ? fence[1] : '', lines.slice(seg.startLine + 1, seg.endLine));
            if (parsed && parsed.type === 'heatmap') {
              const day = Number(heatCell.getAttribute('data-heat-day'));
              const nextLevel = ((parsed.days[day] || 0) + 1) % 4;
              if (nextLevel === 0) delete parsed.days[day];
              else parsed.days[day] = nextLevel;
              const selBefore = inlineSelFor(seg.startLine);
              if (selBefore) ui.inlineSel = { ...selBefore };
              replaceChartBlockLines(seg.startLine, seg.endLine, serializeChartBlock({
                type: 'heatmap', title: parsed.title,
                heatYearMonth: `${parsed.year}-${String(parsed.month).padStart(2, '0')}`,
                heatDays: parsed.days
              }));
            }
            return;
          }
          if (seg.type === 'chart' && treeToggle) {
            const key = `L${seg.startLine}:${treeToggle.getAttribute('data-tree-toggle')}`;
            ui.chartCollapsed[key] = !ui.chartCollapsed[key];
            renderWysiwygEditor(true);
            return;
          }
          // 点图上元素直接选中编辑；点图空白处选中整图（标题/添加/删除）
          if (itemEl) selectInline(seg.startLine, 'item', Number(itemEl.getAttribute('data-inline-item')));
          else if (nodeEl) selectInline(seg.startLine, 'node', Number(nodeEl.getAttribute('data-inline-node')));
          else if (eventEl) selectInline(seg.startLine, 'event', Number(eventEl.getAttribute('data-inline-event')), 'tl-title');
          else if (quadEl) selectInline(seg.startLine, 'quad', Number(quadEl.getAttribute('data-inline-quad-item')));
          else if (titleEl) selectInline(seg.startLine, 'title', -1, 'title');
          else if (seg.type === 'flashcard') {
            // 点闪卡空白处不打断练习；标题已在上面处理
            return;
          } else selectInline(seg.startLine, 'chart', -1);
          renderWysiwygEditor(true);
          return;
        }
        if (ui.inlineSel) clearInlineSel();
        if (seg.type === 'divider') { openDividerStyleSheet(seg.startLine); return; }
        if (seg.type === 'blank') {
          let after = segIdx - 1;
          while (after > 0 && segs[after].type === 'blank') after--;
          startWysNewParagraph(after >= 0 && segs[after].type !== 'blank' ? after : -1);
          return;
        }
        startWysEdit(segIdx);
      });
      // 长按：图表/表格/闪卡/分割线/代码块长按选中该块，底部功能排分享/上移/下移/删除。
      // 短按保持原有图上编辑/翻面/双击全屏。宽容触发：380ms、微动不取消、锁滚动、抑制 click。
      const WYS_SELECTABLE = new Set(['chart', 'flashcard', 'table', 'divider', 'code']);
      let wysPress = null;
      const cleanupWysPress = () => {
        if (!wysPress) return;
        clearTimeout(wysPress.timer);
        document.removeEventListener('pointermove', onWysMove, { passive: false });
        document.removeEventListener('pointerup', onWysUp);
        document.removeEventListener('pointercancel', onWysUp);
        document.removeEventListener('touchmove', onWysTouchMove, { passive: false });
        document.removeEventListener('touchend', onWysTouchEnd);
        document.removeEventListener('touchcancel', onWysTouchEnd);
        wysPress = null;
      };
      const fireWysLong = () => {
        if (!wysPress || wysPress.fired) return;
        wysPress.fired = true;
        ui.suppressTapUntil = Date.now() + 700;
        if (navigator.vibrate) try { navigator.vibrate(18); } catch (_) {}
        showBlockActionBar(wysPress.segIdx);
      };
      const moveWys = (x, y) => {
        if (!wysPress || wysPress.fired) return;
        if (Math.hypot(x - wysPress.startX, y - wysPress.startY) > 28) cleanupWysPress();
      };
      const onWysMove = e => {
        if (!wysPress || (wysPress.pointerId != null && e.pointerId !== wysPress.pointerId)) return;
        if (wysPress.fired) e.preventDefault();
        moveWys(e.clientX, e.clientY);
      };
      const onWysUp = e => {
        if (!wysPress || (wysPress.pointerId != null && e.pointerId !== wysPress.pointerId)) return;
        cleanupWysPress();
      };
      const onWysTouchMove = e => {
        if (!wysPress) return;
        const t = e.touches && e.touches[0];
        if (!t) return;
        if (wysPress.fired) e.preventDefault();
        moveWys(t.clientX, t.clientY);
      };
      const onWysTouchEnd = e => {
        if (!wysPress) return;
        if (wysPress.fired) e.preventDefault();
        cleanupWysPress();
      };
      const wysSelectTarget = (target) => {
        if (ui.wysEditIdx !== -1) return null;
        if (target.closest('#wysEditTextarea, [data-wys-trailing], [data-wys-gap-after], .md-task-cb, a, .md-wiki-link, [data-flash-action], [data-inline-act], [data-inline-field], [data-heat-day], [data-tree-toggle], [data-backlink-id], [data-chart-expand], input, select, textarea, button')) return null;
        const blockEl = target.closest('[data-seg-idx]');
        if (!blockEl) return null;
        const segType = blockEl.getAttribute('data-seg-type');
        if (!WYS_SELECTABLE.has(segType)) return null;
        return { segIdx: Number(blockEl.getAttribute('data-seg-idx')), segType };
      };
      const startWysPress = (t, x, y, pointerId) => {
        if (wysPress) return;
        wysPress = { segIdx: t.segIdx, startX: x, startY: y, pointerId, fired: false, timer: setTimeout(fireWysLong, 380) };
        document.addEventListener('pointermove', onWysMove, { passive: false });
        document.addEventListener('pointerup', onWysUp);
        document.addEventListener('pointercancel', onWysUp);
        document.addEventListener('touchmove', onWysTouchMove, { passive: false });
        document.addEventListener('touchend', onWysTouchEnd, { passive: false });
        document.addEventListener('touchcancel', onWysTouchEnd, { passive: false });
      };
      wysEl.addEventListener('pointerdown', e => {
        if (e.target.closest('[data-inline-act], [data-flash-action], [data-chart-expand]')) e.preventDefault();
        if (e.button !== undefined && e.button !== 0) return;
        if (e.clientX < 20 || e.clientX > window.innerWidth - 20) return;
        const t = wysSelectTarget(e.target);
        if (t) startWysPress(t, e.clientX, e.clientY, e.pointerId);
      });
      wysEl.addEventListener('touchstart', e => {
        const touch = e.touches && e.touches[0];
        if (!touch || touch.clientX < 20 || touch.clientX > window.innerWidth - 20) return;
        const t = wysSelectTarget(e.target);
        if (t) startWysPress(t, touch.clientX, touch.clientY, null);
      }, { passive: true });
      wysEl.addEventListener('contextmenu', e => {
        if (wysPress) { e.preventDefault(); fireWysLong(); }
      });
      wysEl.addEventListener('change', e => {
        const inlineInp = e.target.closest('[data-inline-field]');
        if (inlineInp) {
          const blk = e.target.closest('[data-chart-block="1"], [data-flash-block="1"]');
          if (blk) commitInlineInput(blk);
          return;
        }
        const cb = e.target.closest('.md-task-cb');
        if (!cb || !ui.activeNote) return;
        const idx = Number(cb.getAttribute('data-line-idx'));
        const lines = $('editorBody').value.split(/\r?\n/);
        if (Number.isNaN(idx) || idx < 0 || idx >= lines.length) return;
        const updated = lines[idx].replace(/^(\s*[-*+]\s+\[)[ xX](\])/, `$1${cb.checked ? 'x' : ' '}$2`);
        if (updated === lines[idx]) return;
        maybeTakeInitialHistorySnapshot();
        lines[idx] = updated;
        applyEditorBodyEdit(lines.join('\n'), 0);
        renderWysiwygEditor(true);
      });
      wysEl.addEventListener('input', e => {
        if (e.target.id === 'wysEditTextarea') onWysTextareaInput(e.target);
      });
      wysEl.addEventListener('focusout', e => {
        const inlineInp = e.target.closest && e.target.closest('[data-inline-field]');
        if (inlineInp) {
          const blk = e.target.closest('[data-chart-block="1"], [data-flash-block="1"]');
          const rt = e.relatedTarget;
          if (blk && !(rt && blk.contains(rt))) {
            setTimeout(() => commitInlineInput(blk), 0);
          }
          return;
        }
        if (e.target.id !== 'wysEditTextarea') return;
        const rt = e.relatedTarget;
        if (rt && (wysEl.contains(rt) || rt.closest('#editorToolBar'))) return;
        setTimeout(() => { if (ui.wysEditIdx !== -1 && document.activeElement !== $('wysEditTextarea')) commitWysEdit(); }, 0);
      });
      wysEl.addEventListener('keydown', e => {
        const inlineInp = e.target.closest && e.target.closest('[data-inline-field]');
        if (inlineInp) {
          if (e.key === 'Enter' && inlineInp.tagName !== 'TEXTAREA') {
            e.preventDefault();
            inlineInp.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            clearInlineSel();
            renderWysiwygEditor(true);
          }
          return;
        }
        const ta = e.target;
        if (!ta || ta.id !== 'wysEditTextarea') return;
        if (e.key === 'Escape') { e.preventDefault(); cancelWysEdit(); return; }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitWysEdit(); return; }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && ui.listMode) {
          if (handleWysListNewline(ta)) e.preventDefault();
          return;
        }
        if (e.key === 'Backspace' && !e.isComposing) {
          if (handleWysListBackspace(ta)) e.preventDefault();
        }
      });
    }

    // 拆分工作台
    $('btnSplitBack').onclick = closeSplitView;
    $('btnSplitNext').onclick = openSplitConfirmModal;
    $('btnSplitAutoH2').onclick = () => applySplitPreset('h2');
    $('btnSplitAutoH1').onclick = () => applySplitPreset('h1');
    $('btnSplitAutoHr').onclick = () => applySplitPreset('hr');
    $('btnSplitAutoBlank').onclick = () => applySplitPreset('blank');
    $('btnSplitClear').onclick = () => applySplitPreset('clear');
    $('splitLinesList').addEventListener('click', e => {
      const btn = e.target.closest('[data-cut-idx]');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-cut-idx'));
      if (!idx) return;
      if (ui.splitCuts.has(idx)) ui.splitCuts.delete(idx);
      else ui.splitCuts.add(idx);
      renderSplitLines();
    });

    const continueListAfterNativeNewline = () => {
      if (!ui.listMode || ui.listEnterLock || ui.editorPreviewMode) return;
      const ta = $('editorBody');
      const pos = ta.selectionStart;
      if (pos < 1 || ta.value[pos - 1] !== '\n') return;
      const text = ta.value;
      const prevRange = currentEditorLineRange(text, pos - 1);
      if (ui.listMode === 'bullet') {
        const prefix = bulletPrefixOf(prevRange.line);
        if (prefix && !prevRange.line.slice(prefix.length).trim()) {
          const next = text.slice(0, prevRange.start) + prevRange.line.slice(prefix.length) + text.slice(prevRange.end) + text.slice(pos);
          applyEditorBodyEdit(next, prevRange.start);
          setEditorListMode(null);
          return;
        }
        if (!bulletPrefixOf(currentEditorLineRange(text, pos).line)) {
          const next = text.slice(0, pos) + '- ' + text.slice(pos);
          applyEditorBodyEdit(next, pos + 2);
        }
      } else if (ui.listMode === 'number') {
        const numbered = numberPrefixOf(prevRange.line);
        if (numbered && !prevRange.line.slice(numbered.raw.length).trim()) {
          const next = text.slice(0, prevRange.start) + prevRange.line.slice(numbered.raw.length) + text.slice(prevRange.end) + text.slice(pos);
          applyEditorBodyEdit(next, prevRange.start);
          setEditorListMode(null);
          return;
        }
        if (!numberPrefixOf(currentEditorLineRange(text, pos).line)) {
          const nextNum = numbered ? numbered.num + 1 : 1;
          const marker = `${nextNum}. `;
          const next = text.slice(0, pos) + marker + text.slice(pos);
          applyEditorBodyEdit(next, pos + marker.length);
        }
      }
    };

    const onEditorInput = () => {
      if (!ui.activeNote) return;
      continueListAfterNativeNewline();
      if (ui.listMode === 'number' && !isWysiwygMode()) {
        const ta = $('editorBody');
        const r = renumberWithCursor(ta.value, ta.selectionStart);
        if (r.text !== ta.value) {
          ta.value = r.text;
          try { ta.setSelectionRange(r.pos, r.pos); } catch (_) {}
          if (ui.activeNote) ui.activeNote.content = ta.value;
        }
      }
      maybeTakeInitialHistorySnapshot();
      updateEditorInfoBar();
      scheduleAutoSave();
      if (ui.findOpen) updateEditorFindMatches(true);
      clearTimeout(ui.undoTimer);
      ui.undoTimer = setTimeout(pushUndoSnapshot, 420);
    };
    $('editorTitle').addEventListener('input', onEditorInput);
    $('editorBody').addEventListener('input', onEditorInput);

    // 快捷键 Ctrl+Z / Ctrl+Y / Ctrl+F
    document.addEventListener('keydown', e => {
      if ($('viewEditor').classList.contains('hidden')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openEditorFindBar(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        performUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        performRedo();
      }
    });

    // 设置页
    $('btnCloseSettings').onclick = closeSettings;
    $('themeSegmented').querySelectorAll('[data-theme-opt]').forEach(btn => {
      btn.onclick = () => {
        B.updateSettings({ theme: btn.getAttribute('data-theme-opt') });
        applyTheme();
        updateSettingsUi();
      };
    });
    $('rangeTitleSize').addEventListener('input', e => {
      const val = Number(e.target.value);
      B.updateSettings({ titleFontSize: val });
      $('titleSizeVal').textContent = `${val}px`;
      $('fontPreviewTitle').style.fontSize = `${val}px`;
      applyEditorFontSizes();
    });
    $('rangeBodySize').addEventListener('input', e => {
      const val = Number(e.target.value);
      B.updateSettings({ bodyFontSize: val });
      $('bodySizeVal').textContent = `${val}px`;
      $('fontPreviewBody').style.fontSize = `${val}px`;
      applyEditorFontSizes();
    });
    [['rangeCapsuleSize', 'capsuleScale', 'capsuleSizeVal'], ['rangeFolderSize', 'folderScale', 'folderSizeVal'], ['rangeNoteSize', 'noteScale', 'noteSizeVal']].forEach(([id, key, valId]) => {
      $(id).addEventListener('input', e => {
        const val = Number(e.target.value);
        B.updateSettings({ [key]: val });
        $(valId).textContent = `${val}%`;
        applyHomeScales();
      });
    });
    if ($('btnOpenGuide')) $('btnOpenGuide').onclick = openGuideModal;
    if ($('toggleDragonBalls')) $('toggleDragonBalls').onclick = () => {
      B.updateSettings({ dragonBalls: B.getSettings().dragonBalls === false });
      updateSettingsUi(); renderHome();
    };
    $('toggleBiometric').onclick = () => {
      const next = !B.getSettings().biometricEnabled;
      B.updateSettings({ biometricEnabled: next });
      updateSettingsUi();
    };
    $('btnSetupOrChangePattern').onclick = () => {
      openPatternModal({ mode: B.hasPattern() ? 'change' : 'setup' });
    };
    $('btnSettingsScan').onclick = () => openScannerModal();
    if ($('btnSettingsWatchFolder')) {
      $('btnSettingsWatchFolder').onclick = openWatchFolderManagerModal;
    }
    if ($('btnRescanRoot')) {
      $('btnRescanRoot').onclick = async () => {
        try {
          const hyd = await B.rescanRootDirectoryAsync({ appVersionCode: APP_VERSION_CODE });
          handleRootScanResult(hyd, { showCleanToast: true });
          applyTheme();
          applyEditorFontSizes();
          renderHome();
          renderManager();
          updateSettingsUi();
        } catch (err) {
          showToast('扫描失败：' + (err && err.message ? err.message : '请重试'));
        }
      };
    }
    $('btnCopyRootPath').onclick = () => copyTextToClipboard(B.getSettings().rootPath, '根目录路径已复制');
    $('btnRequestStoragePerm').onclick = async () => {
      try {
        await B.requestStoragePermission();
        showToast('请在系统设置中开启「所有文件访问权限」后返回');
      } catch (err) {
        showToast('打开权限设置失败');
      }
    };
    $('btnExportMdPack').onclick = async () => {
      try {
        const info = await B.exportMdPackNative();
        showToast(`已打包 ${info.filename || '.mdpack'}（${info.fileCount || info.noteCount || 0} 项）`, 2600);
      } catch (err) {
        showToast('打包导出失败：' + (err && err.message ? err.message : '请重试'));
      }
    };
    $('btnImportMdPack').onclick = () => {
      if (B.hasNative('MigrationPack')) {
        showModal(
          `<div class="dialog-card">
            <h3 class="sheet-title">导入 .mdpack 恢复模式</h3>
            <p class="dialog-msg">请选择恢复方式，然后选取微信或本地保存的 .mdpack 文件：</p>
            <div class="action-list">
              <button class="action-item" id="npOverwrite"><span><strong>完全覆盖恢复</strong>（换机推荐）</span></button>
              <button class="action-item" id="npMerge"><span><strong>合并导入防覆盖</strong>（同名自动加序号）</span></button>
            </div>
            <div class="dialog-actions">
              <button class="pill-action-btn" id="npCancel">取消</button>
            </div>
          </div>`,
          { center: true }
        );
        $('npCancel').onclick = closeModal;
        const runNativeImport = async mode => {
          closeModal();
          try {
            const res = await B.importMdPackNative(mode);
            if (res && res.ok) {
              applyTheme();
              applyEditorFontSizes();
              updateSettingsUi();
              renderHome();
              showToast(`${mode === 'overwrite' ? '完全恢复' : '合并导入'}完成（${res.fileCount || 0} 个文件）`);
            }
          } catch (err) {
            showToast('导入失败：' + (err && err.message ? err.message : '文件格式错误'));
          }
        };
        $('npOverwrite').onclick = () => runNativeImport('overwrite');
        $('npMerge').onclick = () => runNativeImport('merge');
        return;
      }
      $('hiddenPackFileInput').click();
    };
    $('btnCheckUpdate').onclick = () => checkForAppUpdate(false);
    $('btnResetDemo').onclick = () => {
      openConfirmDialog({
        title: '重置示例数据',
        message: '将清空当前浏览器预览缓存并恢复默认演示笔记与文件夹，确认？',
        confirmText: '重置',
        danger: true,
        onConfirm: () => {
          B.resetDemo();
          ui.viewScope = { type: 'all' };
          ui.privateUnlocked = false;
          applyTheme();
          applyEditorFontSizes();
          updateSettingsUi();
          renderHome();
          showToast('已恢复默认示例数据');
        }
      });
    };

    // 真实选择本地 .md 导入
    $('hiddenMdFileInput').addEventListener('change', async e => {
      const files = [...(e.target.files || [])];
      if (!files.length) return;
      const target = e.target.dataset.targetFolder || '';
      const entries = [];
      for (const file of files) {
        entries.push({ name: file.name, content: await file.text() });
      }
      const count = B.importRawMdFileObjects(entries, target);
      e.target.value = '';
      closeModal();
      renderHome();
      renderManager();
      showToast(`已导入 ${count} 个本地 .md 文件`);
    });

    // 真实选择本地文件夹导入其中的 .md/.markdown 文件（自动按目录树建多层分组）
    $('hiddenDirInput').addEventListener('change', async e => {
      const files = [...(e.target.files || [])].filter(f => /\.(md|markdown)$/i.test(f.name));
      e.target.value = '';
      if (!files.length) {
        showToast('所选文件夹内没有 .md 文件');
        return;
      }
      const target = e.target.dataset.targetFolder || '';
      const entries = [];
      for (const file of files) {
        entries.push({
          name: file.name,
          relativePath: file.webkitRelativePath || file.name,
          content: await file.text()
        });
      }
      const res = B.importRawMdTreeEntries(entries, target);
      closeModal();
      renderHome();
      renderManager();
      updateSettingsUi();
      if (!res.movedCount) {
        showToast('所选文件夹内没有可导入的 .md 文件');
        return;
      }
      showToast(formatFolderMoveToast(res, B.getBaseName(target)), 2800);
    });

    // 真实选择 .mdpack 导入（完全覆盖 / 合并防覆盖）
    $('hiddenPackFileInput').addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        ui.pendingPackImportText = await file.text();
        e.target.value = '';
        showModal(
          `<div class="dialog-card">
            <h3 class="sheet-title">导入 .mdpack 恢复模式</h3>
            <p class="dialog-msg">已读取「${escapeHtml(file.name)}」，请选择恢复方式：</p>
            <div class="action-list">
              <button class="action-item" id="pkOverwrite">
                <span><strong>完全覆盖恢复</strong>（换机推荐）</span>
              </button>
              <button class="action-item" id="pkMerge">
                <span><strong>合并导入防覆盖</strong>（同名自动加序号）</span>
              </button>
            </div>
            <div class="dialog-actions">
              <button class="pill-action-btn" id="pkCancel">取消</button>
            </div>
          </div>`,
          { center: true }
        );
        $('pkCancel').onclick = closeModal;
        const runImport = mode => {
          try {
            const res = B.importMdPack(ui.pendingPackImportText, mode);
            closeModal();
            applyTheme();
            applyEditorFontSizes();
            updateSettingsUi();
            renderHome();
            showToast(`${mode === 'overwrite' ? '完全恢复' : '合并导入'}完成（${res.noteCount} 篇）`);
          } catch (err) {
            closeModal();
            showToast('导入失败：' + (err.message || '文件格式错误'));
          }
        };
        $('pkOverwrite').onclick = () => runImport('overwrite');
        $('pkMerge').onclick = () => runImport('merge');
      } catch (err) {
        showToast('读取文件失败');
      }
    });

    // 生命周期强存 + 私密区后台 30 秒自动锁定
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (ui.activeNote) flushEditorSave(false);
        if (ui.privateUnlocked) ui.privateBgAt = Date.now();
      } else {
        if (ui.privateUnlocked && ui.privateBgAt && Date.now() - ui.privateBgAt > 30 * 1000) {
          lockPrivateZone(false);
        }
        ui.privateBgAt = 0;
        const wf = B.getWatchFolder();
        const now = Date.now();
        if (wf.path && wf.autoOnLaunch && now - (ui.lastAutoWatchSyncAt || 0) > 5000) {
          ui.lastAutoWatchSyncAt = now;
          runWatchFolderSync({ silent: true });
        }
        if (B.hasNative('LocalMdFile') && !ui.activeNote && now - (ui.lastRootRescanAt || 0) > 5000) {
          ui.lastRootRescanAt = now;
          B.rescanRootDirectoryAsync({ appVersionCode: APP_VERSION_CODE })
            .then(hyd => {
              if (hyd && (hyd.permissionLostWarning || hyd.migratedFromPrivateCount > 0 || hyd.addedCount > 0 || hyd.justUpdated)) {
                renderHome();
                if (!$('viewManager').classList.contains('hidden')) renderManager();
                updateSettingsUi();
                handleRootScanResult(hyd);
              }
            })
            .catch(() => {});
        }
      }
    });
    window.addEventListener('pagehide', () => {
      if (ui.activeNote) flushEditorSave(false);
    });
    window.addEventListener('beforeunload', () => {
      if (ui.activeNote) flushEditorSave(false);
    });

    if (mediaDark && mediaDark.addEventListener) {
      mediaDark.addEventListener('change', () => {
        if (B.getSettings().theme === 'system') applyTheme();
      });
    }
  }

  // ===== 统一返回栈 + 屏幕左右边缘侧滑返回上一步 =====
  function canGoBack() {
    if (isChartViewerOpen()) return true;
    if (!$('popoverBackdrop').classList.contains('hidden')) return true;
    if (!$('modalBackdrop').classList.contains('hidden')) return true;
    if (!$('viewGraph').classList.contains('hidden')) return true;
    if (!$('viewSplit').classList.contains('hidden')) return true;
    if (!$('viewEditor').classList.contains('hidden')) return true;
    if (!$('viewSearch').classList.contains('hidden')) return true;
    if (!$('viewSettings').classList.contains('hidden')) return true;
    if (!$('viewManager').classList.contains('hidden')) return true;
    if (ui.batchMode) return true;
    if (ui.viewScope.type !== 'all') return true;
    return false;
  }

  function goBackStep() {
    if (fusionPlaying && skipFusionAnimation) { skipFusionAnimation(); return true; }
    if (isChartViewerOpen()) {
      closeChartViewer();
      return true;
    }
    if (!$('popoverBackdrop').classList.contains('hidden')) {
      closePopover();
      return true;
    }
    if (!$('modalBackdrop').classList.contains('hidden')) {
      closeModal();
      return true;
    }
    if (!$('viewEditor').classList.contains('hidden')) {
      // 编辑页在图谱之上时，返回先关编辑页露出图谱（下方统一处理）
    } else if (!$('viewGraph').classList.contains('hidden')) {
      closeGraphView();
      return true;
    }
    if (!$('viewSplit').classList.contains('hidden')) {
      closeSplitView();
      return true;
    }
    if (!$('viewEditor').classList.contains('hidden')) {
      if (ui.findOpen) {
        closeEditorFindBar();
        return true;
      }
      closeEditor();
      return true;
    }
    if (!$('viewSearch').classList.contains('hidden')) {
      $('viewSearch').classList.add('hidden');
      return true;
    }
    if (!$('viewSettings').classList.contains('hidden')) {
      closeSettings();
      return true;
    }
    if (!$('viewManager').classList.contains('hidden')) {
      if (ui.managerEditMode) {
        finishManagerEditMode();
      } else {
        closeManager();
      }
      return true;
    }
    if (ui.batchMode) {
      exitBatchMode();
      renderHome();
      return true;
    }
    if (ui.viewScope.type === 'folder' && ui.viewScope.path) {
      const parent = B.getParentPath(ui.viewScope.path);
      ui.viewScope = parent ? { type: 'folder', path: parent } : { type: 'all' };
      renderHome();
      return true;
    }
    if (ui.viewScope.type !== 'all') {
      ui.viewScope = { type: 'all' };
      renderHome();
      return true;
    }
    return false;
  }

  function bindEdgeSwipeBack() {
    const shell = $('appShell');
    const leftInd = $('edgeBackLeft');
    const rightInd = $('edgeBackRight');
    const EDGE_ZONE = 36;
    const TRIGGER_DIST = 55;
    let swipe = null;

    const resetIndicators = () => {
      leftInd.style.opacity = '0';
      leftInd.style.transform = 'translateY(-50%) scale(0.85)';
      leftInd.classList.remove('ready');
      rightInd.style.opacity = '0';
      rightInd.style.transform = 'translateY(-50%) scale(0.85)';
      rightInd.classList.remove('ready');
    };

    shell.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      if (!canGoBack()) return;
      if (e.target.closest('input[type="range"], .pattern-pad, .split-toolbar')) return;
      const rect = shell.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      let side = null;
      if (relX <= EDGE_ZONE) side = 'left';
      else if (relX >= rect.width - EDGE_ZONE) side = 'right';
      if (!side) return;
      swipe = { side, startX: e.clientX, startY: e.clientY, active: false, triggered: false, pointerId: e.pointerId };
    }, { passive: true });

    shell.addEventListener('pointermove', e => {
      if (!swipe || e.pointerId !== swipe.pointerId) return;
      const dx = e.clientX - swipe.startX;
      const dy = e.clientY - swipe.startY;
      const inward = swipe.side === 'left' ? dx : -dx;

      if (!swipe.active) {
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
          swipe = null;
          resetIndicators();
          return;
        }
        if (inward > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          swipe.active = true;
        }
      }
      if (!swipe.active) return;

      const progress = Math.min(1, inward / TRIGGER_DIST);
      const ind = swipe.side === 'left' ? leftInd : rightInd;
      const tx = swipe.side === 'left' ? progress * 10 : -progress * 10;
      ind.style.opacity = String(0.3 + progress * 0.7);
      ind.style.transform = `translate(${tx}px, -50%) scale(${0.85 + progress * 0.15})`;
      ind.classList.toggle('ready', inward >= TRIGGER_DIST);
      swipe.triggered = inward >= TRIGGER_DIST;
    }, { passive: true });

    const finishSwipe = e => {
      if (!swipe) return;
      if (e && e.pointerId !== undefined && e.pointerId !== swipe.pointerId) return;
      const shouldBack = swipe.active && swipe.triggered;
      swipe = null;
      resetIndicators();
      if (shouldBack) {
        if (navigator.vibrate) try { navigator.vibrate(12); } catch (_) {}
        goBackStep();
      }
    };

    shell.addEventListener('pointerup', finishSwipe);
    shell.addEventListener('pointercancel', finishSwipe);

    // 兼容 Android 实体/系统侧滑返回键
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App && window.Capacitor.Plugins.App.addListener) {
      window.Capacitor.Plugins.App.addListener('backButton', () => {
        if (!goBackStep() && window.Capacitor.Plugins.App.exitApp) {
          window.Capacitor.Plugins.App.exitApp();
        }
      });
    }
  }


  // ===== v2.0.6 笔记合体融合动画：用户绿幕视频离线转 Alpha WebM，透明叠加在真实笔记界面上 =====
  let fusionPlaying = false;
  let skipFusionAnimation = null;
  let fusionStandby = null; // 合体确认弹窗打开时两侧待命的静止首帧浮层
  function showFusionStandby() {
    if (fusionStandby || fusionPlaying) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const overlay = document.createElement('div');
    overlay.className = 'fusion-overlay fusion-standby fusion-show';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = '<video class="fusion-video" muted playsinline preload="auto"></video>';
    document.body.appendChild(overlay);
    fusionStandby = overlay;
    const video = overlay.querySelector('.fusion-video');
    video.muted = true;
    const seekFirst = () => { try { video.pause(); video.currentTime = 0.01; } catch (_) {} };
    video.addEventListener('loadeddata', seekFirst, { once: true });
    const attach = () => {
      if (fusionStandby !== overlay) return;
      if (fusionBlobUrl) { video.src = fusionBlobUrl; video.load(); }
      else setTimeout(attach, 300);
    };
    attach();
  }
  function hideFusionStandby() {
    if (!fusionStandby || fusionPlaying) return;
    const overlay = fusionStandby;
    fusionStandby = null;
    const video = overlay.querySelector('.fusion-video');
    try { if (video) { video.pause(); video.removeAttribute('src'); video.load(); } } catch (_) {}
    overlay.remove();
  }
  let fusionBlobUrl = null;
  // 空闲时预解码合体动画，保证点击合并的手势内可同步 play()
  (function preloadFusion() {
    const load = () => fetch('media/fusion.webm.b64').then(r => r.ok ? r.text() : Promise.reject()).then(b64 => {
      const bin = atob(b64.replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      fusionBlobUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
    }).catch(() => {});
    if (window.requestIdleCallback) requestIdleCallback(load, { timeout: 4000 }); else setTimeout(load, 1500);
  })();
  // onFlash：闪光时刻回调（合体结果在闪光后出现，悟天克斯在其上方停留）；onDone：动画结束/跳过回调
  function playFusionAnimation(onFlash, onDone) {
    if (typeof onDone !== 'function') { onDone = onFlash; onFlash = null; }
    let flashed = false;
    const doFlash = () => { if (!flashed) { flashed = true; if (onFlash) onFlash(); } };
    if (fusionPlaying) { doFlash(); onDone(); return; }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { doFlash(); onDone(); return; }
    fusionPlaying = true;
    let finished = false;
    let overlay = fusionStandby;
    fusionStandby = null;
    if (overlay) {
      overlay.classList.remove('fusion-standby');
    } else {
      overlay = document.createElement('div');
      overlay.className = 'fusion-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML = '<video class="fusion-video" muted playsinline preload="auto"></video>';
      document.body.appendChild(overlay);
    }
    const video = overlay.querySelector('.fusion-video');
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      skipFusionAnimation = null;
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (_) {}
      overlay.remove();
      fusionPlaying = false;
      doFlash();
      onDone();
    };
    const fadeOutAndFinish = () => {
      if (finished) return;
      overlay.classList.add('fusion-fade-out');
      setTimeout(finish, 260);
    };
    skipFusionAnimation = finish;
    const timer = setTimeout(fadeOutAndFinish, 5800); // 1.45倍速后总时长约5.2s+余量
    video.addEventListener('timeupdate', () => { if (video.currentTime >= 5.3) doFlash(); }); // 媒体时间5.3s，1.45倍速实际约3.7s
    video.addEventListener('ended', fadeOutAndFinish);
    video.addEventListener('error', finish);
    overlay.addEventListener('pointerdown', finish, { once: true });
    requestAnimationFrame(() => overlay.classList.add('fusion-show'));
    if (!fusionBlobUrl) { finish(); return; }
    video.muted = true; // v2.1.0 静音，用户嫌音效难听
    if (!video.src) video.src = fusionBlobUrl;
    try { video.currentTime = 0; } catch (_) {}
    video.playbackRate = 1.45;
    const p = video.play();
    if (p && p.catch) p.catch(() => finish());
  }

  // ===== 笔记合体确认弹窗（编辑标题 + 上下微调顺序 + 可选移入回收站） =====
  function openMergeConfirmModal() {
    let orderIds = ui.selectedOrder.filter(id => !!B.getNoteById(id));
    if (orderIds.length < 2) {
      showToast('请至少选择 2 篇笔记进行合体');
      return;
    }
    const getNoteTitle = id => {
      const n = B.getNoteById(id);
      if (!n) return '无标题';
      return (n.title || (n.filename || '').replace(/\.md$/i, '') || '无标题').trim();
    };

    let titleEdited = false;
    let currentTitle = getNoteTitle(orderIds[0]);
    let trashOriginals = true;

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">合体 ${orderIds.length} 篇笔记</h3>
          <button class="pill-action-btn" id="mgCancel">取消</button>
        </div>
        <div>
          <div class="picker-section-title">合体后的笔记标题（默认保留第 1 篇标题）</div>
          <div class="nb-name-box">
            <input type="text" class="nb-name-input" id="mergeTitleInput" value="${escapeHtml(currentTitle)}" placeholder="输入合体后的笔记标题" maxlength="80" autocomplete="off">
          </div>
        </div>
        <div>
          <div class="picker-section-title">排列顺序（正文中每篇用「## 标题」单独成行，相邻篇之间自动加分割线）</div>
          <div class="merge-order-list" id="mergeOrderList"></div>
        </div>
        <div class="share-merge-row">
          <span>合体后将原笔记移入最近删除</span>
          <button class="toggle on" id="toggleMergeTrash" role="switch" aria-checked="true" aria-label="合体后移入最近删除"></button>
        </div>
        <button class="batch-share-primary" id="btnConfirmMerge">${renderUiIcon('merge', 18)}<span>确认合体并打开</span></button>
      </div>`
    );

    const renderOrderList = () => {
      const el = $('mergeOrderList');
      if (!el) return;
      el.innerHTML = orderIds
        .map((id, idx) => `
          <div class="merge-order-item">
            <span class="merge-idx">${idx + 1}</span>
            <span class="merge-item-title">${escapeHtml(getNoteTitle(id))}</span>
            <div class="merge-move-btns">
              <button type="button" class="merge-move-btn" data-mg-up="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
              <button type="button" class="merge-move-btn" data-mg-down="${idx}" ${idx === orderIds.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
            </div>
          </div>
        `)
        .join('');
      el.querySelectorAll('[data-mg-up]').forEach(btn => {
        btn.onclick = () => {
          const i = Number(btn.getAttribute('data-mg-up'));
          if (i <= 0) return;
          const tmp = orderIds[i - 1];
          orderIds[i - 1] = orderIds[i];
          orderIds[i] = tmp;
          if (!titleEdited && $('mergeTitleInput')) $('mergeTitleInput').value = getNoteTitle(orderIds[0]);
          renderOrderList();
        };
      });
      el.querySelectorAll('[data-mg-down]').forEach(btn => {
        btn.onclick = () => {
          const i = Number(btn.getAttribute('data-mg-down'));
          if (i >= orderIds.length - 1) return;
          const tmp = orderIds[i + 1];
          orderIds[i + 1] = orderIds[i];
          orderIds[i] = tmp;
          if (!titleEdited && $('mergeTitleInput')) $('mergeTitleInput').value = getNoteTitle(orderIds[0]);
          renderOrderList();
        };
      });
    };

    $('mergeTitleInput').addEventListener('input', () => {
      titleEdited = true;
    });
    $('toggleMergeTrash').onclick = () => {
      trashOriginals = !trashOriginals;
      $('toggleMergeTrash').classList.toggle('on', trashOriginals);
      $('toggleMergeTrash').setAttribute('aria-checked', String(trashOriginals));
    };
    $('mgCancel').onclick = closeModal;
    $('btnConfirmMerge').onclick = () => {
      const titleVal = $('mergeTitleInput').value.trim() || getNoteTitle(orderIds[0]);
      const zone = ui.viewScope.type === 'private' ? 'private' : 'normal';
      const folderPath = ui.viewScope.type === 'folder' ? ui.viewScope.path : '';
      const merged = B.mergeNotes(orderIds, titleVal, {
        folderPath,
        zone,
        moveOriginalsToTrash: trashOriginals
      });
      if (merged) {
        playFusionAnimation(
          () => { openEditor(merged.id); },
          () => { showToast('已合体 ' + orderIds.length + ' 篇笔记' + (trashOriginals ? '（原稿已移入回收站）' : ''), 2400); }
        );
      } else hideFusionStandby();
      closeModal();
      exitBatchMode();
      renderHome();
      renderManager();
    };

    renderOrderList();
    showFusionStandby();
  }

  // ===== 文件夹合并（多选≥2：并入第一个文件夹，可重命名，播融合动画） =====
  function openFolderMergeModal() {
    const paths = [...ui.selectedFolders]
      .filter(fp => ![...ui.selectedFolders].some(o => o !== fp && fp.startsWith(o + '/')));
    if (paths.length < 2) { showToast('请至少选择 2 个文件夹进行合并'); return; }
    const firstName = B.getBaseName(paths[0]);
    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">合并 ${paths.length} 个文件夹</h3>
          <button class="pill-action-btn" id="fmCancel">取消</button>
        </div>
        <div>
          <div class="picker-section-title">合并后的文件夹名字（默认第一个文件夹名字）</div>
          <div class="nb-name-box">
            <input type="text" class="nb-name-input" id="folderMergeNameInput" value="${escapeHtml(firstName)}" placeholder="输入合并后的文件夹名字" maxlength="60" autocomplete="off">
          </div>
        </div>
        <div class="picker-section-title">所选文件夹里的笔记和子文件夹都会并入，同名自动改名不丢失</div>
        <button class="batch-share-primary" id="btnConfirmFolderMerge">${renderUiIcon('merge', 18)}<span>确认合并</span></button>
      </div>`
    );
    showFusionStandby();
    $('fmCancel').onclick = closeModal;
    $('btnConfirmFolderMerge').onclick = () => {
      const nameVal = $('folderMergeNameInput').value.trim() || firstName;
      const meta = B.getFolderMeta(paths[0]) || {};
      let target = B.updateFolder(paths[0], nameVal, meta.color, meta.icon);
      for (const src of paths.slice(1)) {
        if (src === target || target.startsWith(src + '/')) continue;
        // 先移子文件夹（同名自动唯一化），再移直属笔记，最后删空文件夹（笔记已移走，不进回收站）
        B.getDirectSubfolders(src).forEach(sub => { B.moveFolder(sub.path, target); });
        B.getNotesForView({ type: 'all' })
          .filter(n => n.folderPath === src)
          .forEach(n => B.moveNoteToFolder(n.id, target));
        B.deleteFolder(src);
      }
      playFusionAnimation(
        () => { ui.viewScope = { type: 'folder', path: target }; renderHome(); },
        () => { showToast(`已合并 ${paths.length} 个文件夹`, 2400); }
      );
      closeModal();
      exitBatchMode();
      renderHome();
      renderManager();
    };
  }

  // ===== 笔记拆分工作台（点行自由插刀 + 一键预切，拆成任意篇） =====
  const SPLIT_HR_RE = /^(-{3,}|\*{3,}|_{3,}|-(?:\s+-)+|~(?:\s*~){2,}|~{3,}|={3,})$/;

  function trimBlankEdges(arr, alsoHr = false) {
    const out = arr.slice();
    const isEdge = l => !l.trim() || (alsoHr && (SPLIT_HR_RE.test(l.trim()) || isHrLine(l)));
    while (out.length && isEdge(out[0])) out.shift();
    while (out.length && isEdge(out[out.length - 1])) out.pop();
    return out;
  }

  function stripCutBoundaryDividers(lines, start, end, total) {
    const out = lines.slice();
    if (start > 0) {
      while (out.length && (!out[0].trim() || isHrLine(out[0]))) out.shift();
    }
    if (end < total) {
      while (out.length && (!out[out.length - 1].trim() || isHrLine(out[out.length - 1]))) out.pop();
    }
    return out;
  }

  function openSplitView(noteId) {
    const note = B.getNoteById(noteId);
    if (!note) return;
    const raw = String(note.content || '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) {
      showToast('空白笔记无法拆分');
      return;
    }
    const lines = trimBlankEdges(raw.split('\n'));
    if (lines.length < 2) {
      showToast('当前笔记只有 1 行，请先换行分段后再拆分');
      return;
    }
    ui.splitNoteId = note.id;
    ui.splitLines = lines;
    ui.splitCuts = new Set();
    ui.splitStripHr = false;
    $('splitViewTitle').textContent = '拆分笔记';
    $('viewSplit').classList.remove('hidden');
    $('splitLinesScroll').scrollTop = 0;
    renderSplitLines();
  }

  function closeSplitView() {
    $('viewSplit').classList.add('hidden');
    ui.splitNoteId = null;
    ui.splitLines = [];
    ui.splitCuts.clear();
    ui.splitStripHr = false;
  }

  function computeSplitSegments() {
    const total = ui.splitLines.length;
    const cuts = [...ui.splitCuts].filter(c => c >= 1 && c < total).sort((a, b) => a - b);
    const bounds = [0, ...cuts, total];
    const segs = [];
    for (let k = 0; k < bounds.length - 1; k++) {
      const sliced = ui.splitLines.slice(bounds[k], bounds[k + 1]);
      const withoutCutHr = stripCutBoundaryDividers(sliced, bounds[k], bounds[k + 1], total);
      const seg = trimBlankEdges(withoutCutHr, ui.splitStripHr);
      if (!seg.length) continue;
      const text = seg.join('\n');
      const m = seg[0].trim().match(/^(#{1,6})\s+(.+?)\s*#*$/);
      const detectedHeading = m ? m[2].trim() : null;
      const bodyWithoutHeading = m ? trimBlankEdges(seg.slice(1)).join('\n') : text;
      segs.push({ detectedHeading, bodyWithHeading: text, bodyWithoutHeading });
    }
    return segs;
  }

  function renderSplitLines() {
    const scroller = $('splitLinesScroll');
    const prevScroll = scroller.scrollTop;
    const count = computeSplitSegments().length;
    const nextBtn = $('btnSplitNext');
    nextBtn.disabled = count < 2;
    nextBtn.textContent = count < 2 ? '下一步 (1篇)' : `下一步 (${count}篇)`;

    let partNum = 1;
    let html = '<div class="split-part-banner">第 1 篇</div>';
    const total = ui.splitLines.length;
    ui.splitLines.forEach((line, i) => {
      const blank = !line.trim();
      html += `<div class="split-line-row ${blank ? 'is-blank' : ''}">
        <span class="split-line-num">${i + 1}</span>
        <span class="split-line-text">${blank ? '（空行）' : escapeHtml(line)}</span>
      </div>`;
      if (i < total - 1) {
        const cutIdx = i + 1;
        const active = ui.splitCuts.has(cutIdx);
        if (active) partNum++;
        html += `<button type="button" class="split-cut-slot ${active ? 'active' : ''}" data-cut-idx="${cutIdx}" aria-label="${active ? '取消此处拆分线' : '在此处插入拆分线'}">
          <span class="split-cut-line"></span>
          <span class="split-cut-pill">${active ? `拆分 · 第 ${partNum} 篇开始 ×` : '+'}</span>
        </button>`;
      }
    });
    $('splitLinesList').innerHTML = html;
    scroller.scrollTop = prevScroll;
  }

  function applySplitPreset(mode) {
    if (mode === 'clear') {
      ui.splitCuts.clear();
      ui.splitStripHr = false;
      renderSplitLines();
      showToast('已清空全部拆分线');
      return;
    }
    const lines = ui.splitLines;
    const nextCuts = new Set();
    const isContent = (l, skipHr) => {
      const t = l.trim();
      return !!t && !(skipHr && SPLIT_HR_RE.test(t));
    };
    const hasBefore = (i, skipHr = false) => lines.slice(0, i).some(l => isContent(l, skipHr));
    const hasAfter = (i, skipHr = false) => lines.slice(i + 1).some(l => isContent(l, skipHr));
    let stripHr = false;
    let emptyMsg = '';

    if (mode === 'h2') {
      lines.forEach((l, i) => {
        if (i > 0 && /^##\s+\S/.test(l.trim()) && hasBefore(i)) nextCuts.add(i);
      });
      emptyMsg = '未检测到可拆分的 ## 二级标题';
    } else if (mode === 'h1') {
      lines.forEach((l, i) => {
        if (i > 0 && /^#\s+\S/.test(l.trim()) && hasBefore(i)) nextCuts.add(i);
      });
      emptyMsg = '未检测到可拆分的 # 一级标题';
    } else if (mode === 'hr') {
      stripHr = true;
      lines.forEach((l, i) => {
        if ((SPLIT_HR_RE.test(l.trim()) || isHrLine(l)) && hasBefore(i, true) && hasAfter(i, true)) nextCuts.add(i);
      });
      emptyMsg = '未检测到可拆分的 --- 分隔线';
    } else if (mode === 'blank') {
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() && !lines[i - 1].trim() && hasBefore(i)) nextCuts.add(i);
      }
      emptyMsg = '未检测到可拆分的空行段落';
    }

    if (!nextCuts.size) {
      showToast(emptyMsg);
      return;
    }
    ui.splitCuts = nextCuts;
    ui.splitStripHr = stripHr;
    renderSplitLines();
    showToast(`已预切为 ${computeSplitSegments().length} 篇，可点缝隙继续增删微调`, 2400);
  }

  function openSplitConfirmModal() {
    const src = B.getNoteById(ui.splitNoteId);
    const segs = computeSplitSegments();
    if (!src || segs.length < 2) {
      showToast('请至少切出 2 篇有内容的笔记');
      return;
    }
    const baseTitle = (src.title || (src.filename || '').replace(/\.md$/i, '') || '未命名').trim();
    const hasDetectedHeading = segs.some(s => !!s.detectedHeading);
    let stripHeading = hasDetectedHeading;
    let trashOriginal = true;
    const fallbackTitle = idx => `${baseTitle} (${idx + 1})`;
    const titles = segs.map((s, idx) => (s.detectedHeading || fallbackTitle(idx)).slice(0, 80));
    const getContent = s => (stripHeading && s.detectedHeading ? s.bodyWithoutHeading : s.bodyWithHeading);
    const previewOf = s => {
      const first = getContent(s).split('\n').find(l => l.trim());
      return first ? first.trim() : '（仅标题，无正文）';
    };

    showModal(
      `<div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="sheet-title">拆分为 ${segs.length} 篇笔记</h3>
          <button class="pill-action-btn" id="spCancel">返回微调</button>
        </div>
        <div>
          <div class="picker-section-title">每篇标题（自动提取 # 标题，可直接修改）</div>
          <div class="split-confirm-list" id="splitConfirmList">
            ${segs.map((s, idx) => `
              <div class="split-confirm-item">
                <span class="merge-idx">${idx + 1}</span>
                <div class="split-confirm-main">
                  <input type="text" class="split-part-title-input" data-sp-idx="${idx}" value="${escapeHtml(titles[idx])}" placeholder="第 ${idx + 1} 篇标题" maxlength="80" autocomplete="off">
                  <div class="split-part-preview" data-sp-preview="${idx}">${escapeHtml(previewOf(s))}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
        ${hasDetectedHeading ? `
          <div class="share-merge-row">
            <span>正文移除用作标题的 # / ## 首行</span>
            <button class="toggle on" id="toggleSplitStripHeading" role="switch" aria-checked="true" aria-label="正文移除标题首行"></button>
          </div>
        ` : ''}
        <div class="share-merge-row">
          <span>拆分后将原笔记移入最近删除</span>
          <button class="toggle on" id="toggleSplitTrash" role="switch" aria-checked="true" aria-label="拆分后移入最近删除"></button>
        </div>
        <button class="batch-share-primary" id="btnConfirmSplit">${renderUiIcon('split', 18)}<span>确认拆分为 ${segs.length} 篇</span></button>
      </div>`
    );

    document.querySelectorAll('#splitConfirmList [data-sp-idx]').forEach(input => {
      input.addEventListener('input', () => {
        titles[Number(input.getAttribute('data-sp-idx'))] = input.value;
      });
    });
    if ($('toggleSplitStripHeading')) {
      $('toggleSplitStripHeading').onclick = () => {
        stripHeading = !stripHeading;
        $('toggleSplitStripHeading').classList.toggle('on', stripHeading);
        $('toggleSplitStripHeading').setAttribute('aria-checked', String(stripHeading));
        document.querySelectorAll('#splitConfirmList [data-sp-preview]').forEach(el => {
          el.textContent = previewOf(segs[Number(el.getAttribute('data-sp-preview'))]);
        });
      };
    }
    $('toggleSplitTrash').onclick = () => {
      trashOriginal = !trashOriginal;
      $('toggleSplitTrash').classList.toggle('on', trashOriginal);
      $('toggleSplitTrash').setAttribute('aria-checked', String(trashOriginal));
    };
    $('spCancel').onclick = closeModal;
    $('btnConfirmSplit').onclick = () => {
      const finalParts = segs.map((s, idx) => ({
        title: (titles[idx] || '').trim() || fallbackTitle(idx),
        content: getContent(s)
      }));
      const created = B.splitNote(src.id, finalParts, { moveOriginalToTrash: trashOriginal });
      closeModal();
      closeSplitView();
      if (!$('viewEditor').classList.contains('hidden')) {
        clearTimeout(ui.saveTimer);
        clearTimeout(ui.undoTimer);
        ui.activeNote = null;
        $('viewEditor').classList.add('hidden');
      }
      renderHome();
      renderManager();
      if (created.length) {
        showToast(`已拆分为 ${created.length} 篇笔记${trashOriginal ? '（原稿已移入回收站）' : ''}`, 2400);
      } else {
        showToast('拆分失败：至少需要 2 篇有内容的笔记');
      }
    };
  }

  // ===== 接收外部 App / 微信「用其他应用打开」的 .mdpack / .md / Word 等文档 =====
  function handleIncomingExternalFile(file) {
    if (!file || !file.type) return;
    if (file.id) {
      if (ui.handledIncomingIds.has(file.id)) return;
      ui.handledIncomingIds.add(file.id);
    }

    if (file.type === 'unsupported') {
      showToast(`暂不支持打开「${file.name || '此文件'}」`, 2800);
      return;
    }

    if (file.type === 'doc_unsupported') {
      showModal(
        `<div class="dialog-card">
          <h3 class="sheet-title">无法直接解析此文档</h3>
          <p class="dialog-msg">${escapeHtml(file.reason || '建议另存为 .docx 后再导入')}</p>
          <div class="dialog-actions">
            <button class="pill-action-btn primary" id="duClose">取消</button>
          </div>
        </div>`,
        { center: true }
      );
      $('duClose').onclick = closeModal;
      return;
    }

    if (file.type === 'doc_convert') {
      const mdContent = String(file.content || '');
      const defaultTitle = (file.defaultTitle || file.name || '转换文档').replace(/\.(docx|doc|rtf|html|htm|md|markdown|txt)$/i, '');
      const folderOpts = ['<option value="">默认（根目录）</option>']
        .concat(
          flattenFoldersTree().map(n =>
            `<option value="${escapeHtml(n.path)}">${'　'.repeat(n.depth)}${escapeHtml(n.name)}</option>`
          )
        )
        .join('');
      const preview = mdContent.trim().slice(0, 420) || '（文档内容为空）';
      const fmt = file.sourceFormat || '文档';

      showModal(
        `<div class="sheet">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <h3 class="sheet-title">${escapeHtml(fmt)} 一键转为 .md</h3>
            <button class="pill-action-btn" id="dcCancel">取消</button>
          </div>
          <p class="dialog-msg" style="margin:0">原文件：${escapeHtml(file.name || '')}（约 ${countWords(mdContent)} 字）</p>
          ${file.warning ? `<div class="doc-convert-warning">${escapeHtml(file.warning)}</div>` : ''}
          <div>
            <div class="picker-section-title">保存文件名（可保留或修改）</div>
            <div class="nb-name-box">
              <input type="text" class="nb-name-input" id="convTitleInput" value="${escapeHtml(defaultTitle)}" placeholder="输入笔记文件名" maxlength="80" autocomplete="off">
              <span style="font-size:12px;color:var(--text-muted);flex-shrink:0">.md</span>
            </div>
          </div>
          <div>
            <div class="picker-section-title">保存到文件夹</div>
            <select class="nb-parent-select" id="convFolderSelect">${folderOpts}</select>
          </div>
          <div>
            <div class="picker-section-title">转换预览</div>
            <div class="path-code-box" style="max-height:110px;overflow-y:auto;font-family:inherit;white-space:pre-wrap;color:var(--text-body)">${escapeHtml(preview)}</div>
          </div>
          <button class="batch-share-primary" id="btnConfirmDocConvert">${renderUiIcon('fileText', 18)}<span>一键转为 .md 并打开</span></button>
        </div>`
      );
      $('dcCancel').onclick = closeModal;
      $('btnConfirmDocConvert').onclick = () => {
        const finalName = $('convTitleInput').value.trim() || defaultTitle;
        const targetFolder = $('convFolderSelect').value || '';
        const note = B.importSingleExternalMd(finalName, mdContent, targetFolder);
        closeModal();
        renderHome();
        renderManager();
        openEditor(note.id);
        showToast(`已转为「${note.filename}」`);
      };
      return;
    }

    if (file.type === 'mdpack') {
      showModal(
        `<div class="dialog-card">
          <h3 class="sheet-title">收到 .mdpack 迁移包</h3>
          <p class="dialog-msg">文件：${escapeHtml(file.name || 'backup.mdpack')}<br>请选择恢复方式：</p>
          <div class="action-list">
            <button class="action-item" id="inPackOverwrite">
              <span><strong>完全覆盖恢复</strong>（换机推荐）</span>
            </button>
            <button class="action-item" id="inPackMerge">
              <span><strong>合并导入防覆盖</strong>（同名自动加序号）</span>
            </button>
          </div>
          <div class="dialog-actions">
            <button class="pill-action-btn" id="inPackCancel">取消</button>
          </div>
        </div>`,
        { center: true }
      );
      $('inPackCancel').onclick = closeModal;
      const run = async mode => {
        closeModal();
        try {
          showToast('正在恢复迁移包…', 1600);
          const res = await B.importMdPackFromCache(file.cachePath, mode);
          if (res && res.ok) {
            applyTheme();
            applyEditorFontSizes();
            updateSettingsUi();
            renderHome();
            renderManager();
            showToast(`${mode === 'overwrite' ? '完全恢复' : '合并导入'}完成（${res.fileCount || 0} 个文件）`, 2800);
          } else {
            showToast('恢复失败：请重试');
          }
        } catch (err) {
          showToast('恢复失败：' + (err && err.message ? err.message : '文件格式错误'), 3000);
        }
      };
      $('inPackOverwrite').onclick = () => run('overwrite');
      $('inPackMerge').onclick = () => run('merge');
      return;
    }

    if (file.type === 'shared_text') {
      const sharedBody = String(file.content || '').trim();
      if (!sharedBody) return;
      const sharedSubject = String(file.subject || '').trim();
      const firstLine = sharedBody.split(/\r?\n/).find(l => l.trim()) || '';
      const defaultTitle = (sharedSubject || firstLine.replace(/^#+\s*/, '').replace(/https?:\/\/\S+/g, '').trim() || '分享速记').slice(0, 32);
      const preview = sharedBody.slice(0, 140) || '（空文本）';
      showModal(
        `<div class="dialog-card">
          <h3 class="sheet-title">收到分享文本 / 链接</h3>
          ${sharedSubject ? `<p class="dialog-msg" style="font-weight:600;color:var(--text-primary);margin:0">${escapeHtml(sharedSubject)}</p>` : ''}
          <div class="path-code-box" style="max-height:110px;overflow-y:auto;font-family:inherit;white-space:pre-wrap;color:var(--text-body)">${escapeHtml(preview)}</div>
          <div class="action-list">
            <button class="action-item" id="shNewNote">
              ${renderUiIcon('fileText', 17)}
              <span><strong>新建一篇笔记</strong></span>
            </button>
            <button class="action-item" id="shAppendInbox">
              ${renderUiIcon('plus', 17)}
              <span><strong>追加到「灵感箱」末尾</strong>（自动带时间戳）</span>
            </button>
          </div>
          <div class="dialog-actions">
            <button class="pill-action-btn" id="shCancel">取消</button>
          </div>
        </div>`,
        { center: true }
      );
      $('shCancel').onclick = closeModal;
      $('shNewNote').onclick = () => {
        const note = B.importSingleExternalMd(defaultTitle, sharedBody, '');
        closeModal();
        renderHome();
        renderManager();
        openEditor(note.id);
        showToast(`已新建「${note.filename}」`);
      };
      $('shAppendInbox').onclick = () => {
        const res = B.appendToInbox(sharedBody, sharedSubject);
        closeModal();
        renderHome();
        renderManager();
        if (res && res.note) {
          openEditor(res.note.id);
          setTimeout(() => {
            const wrap = document.querySelector('.editor-body-wrap');
            if (wrap) wrap.scrollTop = wrap.scrollHeight;
          }, 80);
          showToast(res.created ? '已创建「灵感箱」并写入时间戳内容' : '已追加到「灵感箱」末尾');
        }
      };
      return;
    }

    if (file.type === 'md') {
      const preview = String(file.content || '').trim().slice(0, 90) || '（空正文）';
      showModal(
        `<div class="dialog-card">
          <h3 class="sheet-title">收到外部 .md 笔记</h3>
          <p class="dialog-msg" style="font-weight:600;color:var(--text-primary)">${escapeHtml(file.name || '未命名.md')}</p>
          <div class="path-code-box" style="max-height:84px;overflow:hidden;font-family:inherit;color:var(--text-body)">${escapeHtml(preview)}</div>
          <div class="action-list">
            <button class="action-item" id="inMdDefault">
              <span><strong>导入到「默认」并打开</strong></span>
            </button>
            <button class="action-item" id="inMdPickFolder">
              <span>选择文件夹导入并打开…</span>
            </button>
          </div>
          <div class="dialog-actions">
            <button class="pill-action-btn" id="inMdCancel">取消</button>
          </div>
        </div>`,
        { center: true }
      );
      $('inMdCancel').onclick = closeModal;
      const doImport = targetPath => {
        const note = B.importSingleExternalMd(file.name, file.content, targetPath);
        closeModal();
        renderHome();
        renderManager();
        openEditor(note.id);
        showToast(`已导入至「${B.getBaseName(targetPath)}」`);
      };
      $('inMdDefault').onclick = () => doImport('');
      $('inMdPickFolder').onclick = () => {
        closeModal();
        openFolderPicker({
          title: '选择导入目标文件夹',
          selectedPath: '',
          onPick: targetPath => doImport(targetPath)
        });
      };
    }
  }

  function handleRootScanResult(hyd, { showCleanToast = false } = {}) {
    if (!hyd) return;
    if (hyd.permissionLostWarning) {
      openConfirmDialog({
        title: '需要恢复文件访问权限',
        message: '检测到「所有文件访问权限」未开启，为防止覆盖你在 Documents/MarkdownNotes/ 中的原有笔记，已暂停初始化。点击前往重新授权即可找回全部笔记。',
        confirmText: '去恢复权限',
        onConfirm: () => {
          B.requestStoragePermission().catch(() => {});
        }
      });
      return;
    }
    if (hyd.migratedFromPrivateCount > 0) {
      showToast(`已自动从旧存储目录找回并合并 ${hyd.migratedFromPrivateCount} 篇笔记`, 3200);
      return;
    }
    if (hyd.justUpdated) {
      showToast(`已更新至 v${APP_VERSION}，自动扫描根目录完成（共 ${hyd.noteCount || 0} 篇）`, 2800);
      return;
    }
    if (hyd.addedCount > 0) {
      showToast(`扫描根目录发现并补录 ${hyd.addedCount} 篇新笔记`, 2600);
      return;
    }
    if (showCleanToast) {
      showToast(`扫描完成，当前共 ${hyd.noteCount || 0} 篇笔记、${hyd.folderCount || 0} 个分组`, 2200);
    }
  }

  async function bootstrap() {
    B.init();
    applyTheme();
    applyEditorFontSizes();
    mountStaticIcons();
    bindEvents();
    bindEdgeSwipeBack();
    bindChartViewer();
    window.__mdNotesHandleBack = () => goBackStep();
    window.__mdNotesTestIncoming = file => handleIncomingExternalFile(file);
    renderHome();

    // Android 真机挂载真实文件系统、生命周期强存与外部文件接收
    const localPlugin = B.nativePlugin('LocalMdFile');
    if (localPlugin) {
      if (localPlugin.addListener) {
        localPlugin.addListener('appLifecyclePause', () => {
          if (ui.activeNote) flushEditorSave(false);
        });
        localPlugin.addListener('incomingFile', payload => {
          handleIncomingExternalFile(payload);
        });
      }
      const hyd = await B.hydrateNative({ appVersionCode: APP_VERSION_CODE });
      ui.lastRootRescanAt = Date.now();
      if (hyd && hyd.native) {
        applyTheme();
        applyEditorFontSizes();
        renderHome();
        updateSettingsUi();
        handleRootScanResult(hyd);
      }
      // 处理冷启动传入的外部 .mdpack / .md 文件
      try {
        const pending = await B.consumePendingIncomingFile();
        if (pending && pending.hasPending && pending.file) {
          handleIncomingExternalFile(pending.file);
        }
      } catch (_) {}
      // 启动静默同步常驻导入文件夹
      if (B.getWatchFolder().path && B.getWatchFolder().autoOnLaunch) {
        ui.lastAutoWatchSyncAt = Date.now();
        setTimeout(() => runWatchFolderSync({ silent: true }), 400);
      }
      // 静默检测新版（不打扰用户）
      setTimeout(() => checkForAppUpdate(true), 2200);
    } else if (B.getWatchFolder().path && B.getWatchFolder().autoOnLaunch) {
      ui.lastAutoWatchSyncAt = Date.now();
      setTimeout(() => runWatchFolderSync({ silent: true }), 400);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
