/* MD便签 — 数据持久化与原生桥接层（预览环境用 localStorage 模拟真实 .md 目录与 .mdnotes_meta.json） */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'mdnotes_vfs_v1';
  const HISTORY_STORAGE_KEY = 'mdnotes_history_v1';
  const HAD_PUBLIC_ROOT_KEY = 'mdnotes_had_public_root_v1';
  const LAST_APP_VERSION_CODE_KEY = 'mdnotes_last_app_version_code_v1';
  const HISTORY_MAX_PER_NOTE = 5;
  const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const PRIVATE_FOLDER = '私密';

  const ILLEGAL_CHAR_MAP = {
    '/': '／',
    '\\': '＼',
    ':': '：',
    '*': '＊',
    '?': '？',
    '"': '＂',
    '<': '＜',
    '>': '＞',
    '|': '｜'
  };

  let state = null;

  function hasNative(pluginName) {
    return !!(global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins[pluginName]);
  }

  function nativePlugin(name) {
    return hasNative(name) ? global.Capacitor.Plugins[name] : null;
  }

  function getDiskRelPath(zone, folderPath, filename) {
    if (zone === 'private') return `.private/${filename}`;
    if (zone === 'trash') return `.trash/${filename}`;
    return folderPath ? `${folderPath}/${filename}` : filename;
  }

  function ensureNoteTimesMeta() {
    if (!state.meta) return;
    if (!state.meta.noteTimes || typeof state.meta.noteTimes !== 'object') {
      state.meta.noteTimes = {};
    }
  }

  function rememberNoteTimes(note, oldDiskRel) {
    if (!note || !note.filename) return;
    ensureNoteTimesMeta();
    const key = getDiskRelPath(note.zone || 'normal', note.folderPath || '', note.filename);
    if (oldDiskRel && oldDiskRel !== key) delete state.meta.noteTimes[oldDiskRel];
    state.meta.noteTimes[key] = {
      createdAt: note.createdAt || Date.now(),
      updatedAt: note.updatedAt || Date.now()
    };
  }

  function overlayNoteTimesFromMeta() {
    if (!state || !Array.isArray(state.notes)) return;
    ensureNoteTimesMeta();
    state.notes.forEach(note => {
      if (!note || !note.filename) return;
      const key = getDiskRelPath(note.zone || 'normal', note.folderPath || '', note.filename);
      const saved = state.meta.noteTimes[key];
      if (!saved) return;
      if (saved.createdAt) note.createdAt = saved.createdAt;
      if (saved.updatedAt) note.updatedAt = saved.updatedAt;
    });
  }

  function syncMetaToDisk() {
    const p = nativePlugin('LocalMdFile');
    if (!p || !state || !state.meta) return;
    p.writeMeta({ metaJson: JSON.stringify(state.meta, null, 2) }).catch(err => {
      console.warn('[MdBridge] writeMeta failed:', err);
    });
  }

  function syncWriteNoteToDisk(note, oldDiskRel = null) {
    const p = nativePlugin('LocalMdFile');
    if (!p || !note) return;
    const newRel = getDiskRelPath(note.zone || 'normal', note.folderPath || '', note.filename);
    if (oldDiskRel && oldDiskRel !== newRel) {
      p.moveFile({ oldRelPath: oldDiskRel, newRelPath: newRel })
        .then(() => p.writeNoteFile({ relPath: newRel, content: note.content || '' }))
        .catch(err => console.warn('[MdBridge] move/write failed:', err));
    } else {
      p.writeNoteFile({ relPath: newRel, content: note.content || '' })
        .catch(err => console.warn('[MdBridge] writeNoteFile failed:', err));
    }
  }

  function syncMoveNoteToDisk(oldRel, newRel) {
    const p = nativePlugin('LocalMdFile');
    if (!p || !oldRel || !newRel || oldRel === newRel) return;
    p.moveFile({ oldRelPath: oldRel, newRelPath: newRel }).catch(err => {
      console.warn('[MdBridge] moveFile failed:', err);
    });
  }

  function getNoteHistoryKey(noteOrRel) {
    let raw = '';
    if (typeof noteOrRel === 'string') {
      raw = noteOrRel;
    } else if (noteOrRel) {
      raw = hasNative('LocalMdFile') && noteOrRel.filename
        ? getDiskRelPath(noteOrRel.zone || 'normal', noteOrRel.folderPath || '', noteOrRel.filename)
        : (noteOrRel.id || noteOrRel.filename || '');
    }
    if (!raw) return '';
    let h = 2166136261 >>> 0;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    let h2 = 0x9e3779b9 >>> 0;
    for (let i = raw.length - 1; i >= 0; i--) {
      h2 ^= raw.charCodeAt(i);
      h2 = Math.imul(h2, 2246822507) >>> 0;
    }
    return 'h_' + h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  function readLocalHistoryMap() {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeLocalHistoryMap(map) {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(map));
    } catch (err) {
      console.warn('[MdBridge] write history failed:', err);
    }
  }

  function syncMoveHistoryDir(oldDiskRel, newDiskRel) {
    const p = nativePlugin('LocalMdFile');
    if (!p || !oldDiskRel || !newDiskRel || oldDiskRel === newDiskRel) return;
    const oldKey = getNoteHistoryKey(oldDiskRel);
    const newKey = getNoteHistoryKey(newDiskRel);
    if (!oldKey || !newKey || oldKey === newKey) return;
    p.moveDir({
      oldRelPath: `.mdnotes_history/${oldKey}`,
      newRelPath: `.mdnotes_history/${newKey}`
    }).catch(() => {});
  }

  async function saveHistorySnapshot(note, snapTitle, snapContent) {
    if (!note || note.isDraft) return { ok: false };
    const t = String(snapTitle || '');
    const c = String(snapContent || '');
    if (!t.trim() && !c.trim()) return { ok: false };
    const noteKey = getNoteHistoryKey(note);
    if (!noteKey) return { ok: false };
    const savedAt = Date.now();
    const p = nativePlugin('LocalMdFile');
    if (p) {
      try {
        return await p.saveHistorySnapshot({
          noteKey,
          title: t,
          content: c,
          savedAt,
          maxKeep: HISTORY_MAX_PER_NOTE
        });
      } catch (err) {
        console.warn('[MdBridge] saveHistorySnapshot native failed:', err);
        return { ok: false };
      }
    }
    const map = readLocalHistoryMap();
    const list = Array.isArray(map[noteKey]) ? map[noteKey] : [];
    const entryId = String(savedAt) + '_' + Math.random().toString(36).slice(2, 5);
    list.unshift({ id: entryId, savedAt, title: t, content: c });
    map[noteKey] = list.slice(0, HISTORY_MAX_PER_NOTE);
    writeLocalHistoryMap(map);
    return { ok: true, count: map[noteKey].length };
  }

  async function listHistorySnapshots(note) {
    if (!note || note.isDraft) return [];
    const noteKey = getNoteHistoryKey(note);
    if (!noteKey) return [];
    const p = nativePlugin('LocalMdFile');
    if (p) {
      try {
        const res = await p.listHistorySnapshots({ noteKey });
        return res && Array.isArray(res.snapshots) ? res.snapshots : [];
      } catch (err) {
        console.warn('[MdBridge] listHistorySnapshots native failed:', err);
        return [];
      }
    }
    const map = readLocalHistoryMap();
    return Array.isArray(map[noteKey]) ? map[noteKey].slice(0, HISTORY_MAX_PER_NOTE) : [];
  }

  async function clearHistoryForNote(note) {
    if (!note) return { ok: false };
    const noteKey = getNoteHistoryKey(note);
    if (!noteKey) return { ok: false };
    const p = nativePlugin('LocalMdFile');
    if (p) {
      try {
        return await p.deleteHistoryForNote({ noteKey });
      } catch (_) {
        return { ok: false };
      }
    }
    const map = readLocalHistoryMap();
    if (map[noteKey]) {
      delete map[noteKey];
      writeLocalHistoryMap(map);
    }
    return { ok: true };
  }

  function appendToInbox(rawText, subject = '') {
    const cleanText = String(rawText || '').trim();
    if (!cleanText) return null;
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const tsStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const cleanSubject = String(subject || '').trim();
    const entryHeader = `> 🕒 ${tsStr}${cleanSubject ? ' · ' + cleanSubject : ''}`;
    const entryBlock = `${entryHeader}\n\n${cleanText}`;

    const rootInbox = state.notes.find(
      n => n.zone === 'normal' && n.folderPath === '' && (n.title === '灵感箱' || n.filename === '灵感箱.md')
    );
    const anyInbox = rootInbox || state.notes.find(
      n => n.zone === 'normal' && (n.title === '灵感箱' || n.filename === '灵感箱.md')
    );

    if (anyInbox) {
      const baseContent = (anyInbox.content || '').trimEnd();
      const nextContent = baseContent ? `${baseContent}\n\n---\n\n${entryBlock}` : entryBlock;
      const res = saveNote(Object.assign({}, anyInbox, { content: nextContent }));
      return { note: res.saved || anyInbox, created: false };
    }

    const draft = createDraftNote('', 'normal');
    draft.title = '灵感箱';
    draft.content = `# 灵感箱\n\n${entryBlock}`;
    const res = saveNote(draft);
    return { note: res.saved || draft, created: true };
  }

  function syncDeleteFileFromDisk(relPath) {
    const p = nativePlugin('LocalMdFile');
    if (!p || !relPath) return;
    p.deleteFile({ relPath }).catch(err => console.warn('[MdBridge] deleteFile failed:', err));
  }

  const DEFAULT_WATCH_FOLDER = {
    path: '',
    targetFolder: '',
    autoOnLaunch: true,
    lastSyncAt: 0,
    lastImported: 0
  };
  const PROTECTED_MOCK_ROOTS = new Set([
    'download',
    'downloads',
    'documents',
    'dcim',
    'pictures',
    'music',
    'movies',
    'android'
  ]);
  let watchSyncInFlight = false;

  function normalizeWatchFolder(wf) {
    const src = wf && typeof wf === 'object' ? wf : {};
    return {
      path: String(src.path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
      targetFolder: String(src.targetFolder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
      autoOnLaunch: src.autoOnLaunch !== false,
      lastSyncAt: Number(src.lastSyncAt || 0),
      lastImported: Number(src.lastImported || 0)
    };
  }

  function isMarkdownFileName(name) {
    return /\.(md|markdown)$/i.test(String(name || ''));
  }

  function hasHiddenSegment(relPath) {
    return String(relPath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean)
      .some(seg => seg.startsWith('.'));
  }

  async function hydrateNative(opts = {}) {
    const p = nativePlugin('LocalMdFile');
    if (!p) return { native: false };
    try {
      const prevNoteKeys = new Set(
        (state && Array.isArray(state.notes) ? state.notes : [])
          .map(n => getDiskRelPath(n.zone || 'normal', n.folderPath || '', n.filename))
      );
      let hadPublic = false;
      let prevCode = 0;
      try {
        hadPublic = localStorage.getItem(HAD_PUBLIC_ROOT_KEY) === '1';
        prevCode = Number(localStorage.getItem(LAST_APP_VERSION_CODE_KEY) || 0);
      } catch (_) {}
      const curCode = Number(opts.appVersionCode || 0);
      const justUpdated = prevCode > 0 && curCode > 0 && prevCode !== curCode;

      const res = await p.loadAllFromDisk();
      if (!res || !res.ok) return { native: true, granted: false };

      let diskMeta = null;
      if (res.metaJson && res.metaJson.trim()) {
        try { diskMeta = JSON.parse(res.metaJson); } catch (_) { diskMeta = null; }
      }

      const diskFolders = Array.isArray(res.folders) ? res.folders : [];
      const diskNotes = Array.isArray(res.notes) ? res.notes : [];
      const migratedFromPrivateCount = Number(res.migratedFromPrivateCount || 0);

      // 权限丢失防覆盖保护：曾用公共目录、当前无权限且私有目录为空时，严禁写入示例数据覆盖
      if (!res.granted && hadPublic && !diskFolders.length && !diskNotes.length && !diskMeta) {
        const cachedNormal = state && Array.isArray(state.notes)
          ? state.notes.filter(n => n.zone === 'normal').length
          : 0;
        return {
          native: true,
          granted: false,
          permissionLostWarning: true,
          rootPath: res.rootPath || '',
          justUpdated,
          addedCount: 0,
          migratedFromPrivateCount: 0,
          noteCount: cachedNormal,
          folderCount: state && Array.isArray(state.folders) ? state.folders.length : 0
        };
      }

      let addedCount = 0;
      if (!diskFolders.length && !diskNotes.length && !diskMeta) {
        // 首次安装打开真机 APP：将欢迎示例写入真实 .md 文件，方便立即体验
        const seed = global.MdData.createSeedState();
        seed.meta.settings.rootPath = res.rootPath || 'Documents/MarkdownNotes/';
        state = seed;
        persist();
        for (const f of seed.folders) {
          p.createDir({ relPath: f.path }).catch(() => {});
        }
        for (const n of seed.notes) {
          rememberNoteTimes(n);
          syncWriteNoteToDisk(n);
        }
        persist();
        syncMetaToDisk();
        overlayNoteTimesFromMeta();
      } else {
        if (prevNoteKeys.size > 0) {
          diskNotes.forEach(n => {
            const key = getDiskRelPath(n.zone || 'normal', n.folderPath || '', n.filename);
            if (!prevNoteKeys.has(key)) addedCount++;
          });
        }
        state = {
          folders: diskFolders,
          notes: diskNotes,
          meta: Object.assign(
            {
              pinnedNotes: [],
              pinnedFolders: [],
              folderOrder: [],
              folderMeta: {},
              trashMeta: {},
              settings: {}
            },
            diskMeta || {}
          ),
          mockExternalFiles: [],
          mockPhoneTree: { '': { folders: [], files: [] } }
        };
        state.meta.folderMeta = state.meta.folderMeta || {};
        state.meta.folderOrder = Array.isArray(state.meta.folderOrder) ? state.meta.folderOrder : [];
        diskFolders.forEach(f => {
          if (!f || !f.path) return;
          if (!state.meta.folderMeta[f.path]) {
            state.meta.folderMeta[f.path] = { color: '#F5A623', icon: 'notebook' };
          }
          if (!state.meta.folderOrder.includes(f.path)) {
            state.meta.folderOrder.push(f.path);
          }
        });
        state.meta.settings = Object.assign(
          {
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
            rootPath: res.rootPath || 'Documents/MarkdownNotes/',
            watchFolder: Object.assign({}, DEFAULT_WATCH_FOLDER)
          },
          state.meta.settings || {}
        );
        state.meta.settings.watchFolder = normalizeWatchFolder(state.meta.settings.watchFolder);
        state.meta.settings.rootPath = res.rootPath || state.meta.settings.rootPath;
        overlayNoteTimesFromMeta();
        persist();
      }
      try {
        if (res.granted && (diskNotes.length > 0 || diskFolders.length > 0)) {
          localStorage.setItem(HAD_PUBLIC_ROOT_KEY, '1');
        }
        if (curCode > 0) {
          localStorage.setItem(LAST_APP_VERSION_CODE_KEY, String(curCode));
        }
      } catch (_) {}
      cleanupExpiredTrash();
      return {
        native: true,
        granted: !!res.granted,
        rootPath: res.rootPath,
        justUpdated,
        addedCount,
        migratedFromPrivateCount,
        noteCount: state.notes.filter(n => n.zone === 'normal').length,
        folderCount: state.folders.length
      };
    } catch (err) {
      console.warn('[MdBridge] hydrateNative failed:', err);
      return { native: true, granted: false };
    }
  }

  async function rescanRootDirectoryAsync(opts = {}) {
    const p = nativePlugin('LocalMdFile');
    if (p) {
      return await hydrateNative(Object.assign({ reason: 'rescan' }, opts));
    }
    const curCode = Number(opts.appVersionCode || 0);
    let prevCode = 0;
    try {
      prevCode = Number(localStorage.getItem(LAST_APP_VERSION_CODE_KEY) || 0);
      if (curCode > 0) localStorage.setItem(LAST_APP_VERSION_CODE_KEY, String(curCode));
    } catch (_) {}
    const justUpdated = prevCode > 0 && curCode > 0 && prevCode !== curCode;
    return {
      native: false,
      granted: true,
      justUpdated,
      addedCount: 0,
      migratedFromPrivateCount: 0,
      noteCount: countAllNormalNotes(),
      folderCount: state && Array.isArray(state.folders) ? state.folders.length : 0
    };
  }

  async function checkStoragePermission() {
    const p = nativePlugin('LocalMdFile');
    if (!p) return { granted: true, native: false };
    return await p.checkStoragePermission();
  }

  async function requestStoragePermission() {
    const p = nativePlugin('LocalMdFile');
    if (!p) return { granted: true };
    return await p.requestStoragePermission();
  }

  async function consumePendingIncomingFile() {
    const p = nativePlugin('LocalMdFile');
    if (!p) return { hasPending: false };
    return await p.consumePendingIncomingFile();
  }

  async function importMdPackFromCache(cachePath, mode = 'overwrite') {
    const p = nativePlugin('MigrationPack');
    if (!p) return { ok: false };
    const res = await p.importPackFromCachePath({ cachePath, mode });
    if (res && res.ok) {
      await hydrateNative();
    }
    return res;
  }

  function importSingleExternalMd(name, content, targetFolderPath = '') {
    ensureFolderChain(targetFolderPath);
    const title = (name || '外部导入笔记').replace(/\.(md|txt|markdown)$/i, '').trim() || makeUntitledName();
    const uniqueName = resolveUniqueFileName(targetFolderPath || '', 'normal', title, null);
    const created = {
      id: 'n_in_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      folderPath: targetFolderPath || '',
      title,
      filename: uniqueName,
      content: content || '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      zone: 'normal'
    };
    state.notes.push(created);
    syncWriteNoteToDisk(created, null);
    persist();
    return created;
  }

  // 多篇笔记按顺序合体（每篇用「## 标题」单独成行，相邻篇之间插入分割线；可选将原笔记移入最近删除）
  function mergeNotes(orderedIds, targetTitle, opts = {}) {
    const notes = (orderedIds || [])
      .map(id => state.notes.find(n => n.id === id))
      .filter(Boolean);
    if (notes.length < 2) return null;

    const firstTitle = (notes[0].title || (notes[0].filename || '').replace(/\.md$/i, '') || '未命名').trim();
    const finalTitle = (targetTitle || '').trim() || firstTitle;
    const body = notes
      .map(n => {
        const t = (n.title || (n.filename || '').replace(/\.md$/i, '') || '无标题').trim();
        const c = (n.content || '').trim();
        return c ? `## ${t}\n\n${c}` : `## ${t}`;
      })
      .join('\n\n---\n\n');

    const zone = opts.zone === 'private' ? 'private' : 'normal';
    const folderPath = zone === 'normal' ? (opts.folderPath || '') : '';
    if (zone === 'normal') ensureFolderChain(folderPath);

    if (opts.moveOriginalsToTrash) {
      notes.forEach(n => moveNoteToTrash(n.id));
    }

    const draft = createDraftNote(folderPath, zone);
    draft.title = finalTitle;
    draft.content = body;
    const res = saveNote(draft);
    return res && res.saved ? res.saved : null;
  }

  // 单篇笔记拆分为任意 N 篇（落在原笔记同文件夹 / 私密区；可选将原笔记移入最近删除）
  function splitNote(sourceNoteId, parts, opts = {}) {
    const src = state.notes.find(n => n.id === sourceNoteId);
    if (!src || !Array.isArray(parts) || parts.length < 2) return [];
    const validParts = parts.filter(p => p && ((p.title || '').trim() || (p.content || '').trim()));
    if (validParts.length < 2) return [];

    const zone = src.zone === 'private' ? 'private' : 'normal';
    const folderPath = zone === 'normal' ? (src.folderPath || '') : '';
    if (zone === 'normal') ensureFolderChain(folderPath);

    // 先移走原稿，避免沿用原标题的分篇被追加 (1) 后缀
    if (opts.moveOriginalToTrash) moveNoteToTrash(src.id);

    const baseNow = Date.now();
    const created = [];
    validParts.forEach((part, idx) => {
      const draft = createDraftNote(folderPath, zone);
      draft.title = (part.title || '').trim() || makeUntitledName();
      draft.content = part.content || '';
      const res = saveNote(draft);
      if (res && res.saved) {
        // 时间戳错开：首页按时间倒序时第 1 篇排最前
        const ts = baseNow + (validParts.length - 1 - idx);
        res.saved.createdAt = ts;
        res.saved.updatedAt = ts;
        created.push(res.saved);
      }
    });
    persist();
    return created;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function makeTimestampStr(d = new Date()) {
    return (
      d.getFullYear() +
      pad2(d.getMonth() + 1) +
      pad2(d.getDate()) +
      '_' +
      pad2(d.getHours()) +
      pad2(d.getMinutes()) +
      pad2(d.getSeconds())
    );
  }

  function makeDateCompact(d = new Date()) {
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }

  function makeUntitledName() {
    return '未命名_' + makeTimestampStr(new Date());
  }

  // 文件名非法字符静默替换（严禁导致保存失败）
  function sanitizeFileName(rawTitle) {
    if (!rawTitle) return '';
    return rawTitle
      .trim()
      .replace(/[\/\\:*?"<>|]/g, ch => ILLEGAL_CHAR_MAP[ch] || '_')
      .replace(/\s+/g, ' ')
      .slice(0, 80);
  }

  function getRelPath(folderPath, filename) {
    return folderPath ? `${folderPath}/${filename}` : filename;
  }

  function getParentPath(folderPath) {
    if (!folderPath) return '';
    const idx = folderPath.lastIndexOf('/');
    return idx === -1 ? '' : folderPath.slice(0, idx);
  }

  function getBaseName(folderPath) {
    if (!folderPath) return '默认';
    const idx = folderPath.lastIndexOf('/');
    return idx === -1 ? folderPath : folderPath.slice(idx + 1);
  }

  // 轻量确定性哈希（用于 9 点手势密码本地存储，Step 3 可升级 Android Keystore）
  function hashPattern(patternArr) {
    const str = 'mdnotes_p9_' + patternArr.join('-');
    let h1 = 0xdeadbeef ^ str.length;
    let h2 = 0x41c6ce57 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('[MdBridge] persist failed:', err);
    }
  }

  function ensureFolderChain(folderPath) {
    if (!folderPath) return;
    const parts = folderPath.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!state.folders.some(f => f.path === cur)) {
        state.folders.push({ path: cur, createdAt: Date.now() });
        if (!state.meta.folderMeta[cur]) {
          state.meta.folderMeta[cur] = { color: '#F5A623', icon: 'notebook' };
        }
        if (Array.isArray(state.meta.folderOrder) && !state.meta.folderOrder.includes(cur)) {
          state.meta.folderOrder.push(cur);
        }
      }
    }
  }

  function cleanupExpiredTrash() {
    const now = Date.now();
    const keep = [];
    let changed = false;
    for (const n of state.notes) {
      if (n.zone === 'trash') {
        const tm = state.meta.trashMeta[n.id];
        if (tm && now - tm.deletedAt > TRASH_TTL_MS) {
          delete state.meta.trashMeta[n.id];
          changed = true;
          continue;
        }
      }
      keep.push(n);
    }
    if (changed) {
      state.notes = keep;
      persist();
    }
  }

  function init() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        state = JSON.parse(raw);
      }
    } catch (e) {
      state = null;
    }
    if (!state || !Array.isArray(state.notes) || !Array.isArray(state.folders) || !state.meta) {
      state = global.MdData.createSeedState();
      persist();
    }
    // 补全缺失配置项（兼容老版本缓存）
    state.meta.pinnedNotes = Array.isArray(state.meta.pinnedNotes) ? state.meta.pinnedNotes : [];
    state.meta.pinnedFolders = Array.isArray(state.meta.pinnedFolders) ? state.meta.pinnedFolders : [];
    state.meta.privateFolders = Array.isArray(state.meta.privateFolders) ? state.meta.privateFolders : [];
    state.meta.privateOrigins = state.meta.privateOrigins && typeof state.meta.privateOrigins === 'object' ? state.meta.privateOrigins : {};
    state.meta.privateNoteOrigins = state.meta.privateNoteOrigins && typeof state.meta.privateNoteOrigins === 'object' ? state.meta.privateNoteOrigins : {};
    state.meta.folderOrder = Array.isArray(state.meta.folderOrder) ? state.meta.folderOrder : [];
    state.meta.folderMeta = state.meta.folderMeta || {};
    state.meta.trashMeta = state.meta.trashMeta || {};
    state.meta.noteTimes = state.meta.noteTimes && typeof state.meta.noteTimes === 'object' ? state.meta.noteTimes : {};
    state.meta.settings = Object.assign(
      {
        theme: 'dark',
        viewMode: 'grid',
        sortBy: 'updatedAt',
        titleFontSize: 24,
        bodyFontSize: 16,
        capsuleScale: 100,
        folderScale: 100,
        noteScale: 100,
        biometricEnabled: true,
        dragonBalls: true,
        patternHash: null,
        rootPath: 'Documents/MarkdownNotes/',
        watchFolder: Object.assign({}, DEFAULT_WATCH_FOLDER)
      },
      state.meta.settings || {}
    );
    state.meta.settings.watchFolder = normalizeWatchFolder(state.meta.settings.watchFolder);
    state.mockExternalFiles = Array.isArray(state.mockExternalFiles) ? state.mockExternalFiles : [];
    if (!state.mockPhoneTree) {
      state.mockPhoneTree = global.MdData.createSeedState().mockPhoneTree;
    }
    cleanupExpiredTrash();
    try {
      ensurePrivateFolder();
      // 旧版登记隐藏的私密文件夹/私密区笔记，迁移为真搬入「私密」文件夹
      [...(state.meta.privateFolders || [])].forEach(fp => { if (state.folders.some(f => f.path === fp)) setFolderPrivate(fp, true); });
      state.notes.filter(n => n.zone === 'private').forEach(n => moveNoteToPrivate(n.id));
    } catch (_) {}
    return state;
  }

  function resetDemo() {
    state = global.MdData.createSeedState();
    try { localStorage.removeItem(HISTORY_STORAGE_KEY); } catch (_) {}
    persist();
    return state;
  }

  function getState() {
    return state;
  }

  function getSnapshot() {
    return JSON.parse(JSON.stringify(state));
  }

  function restoreSnapshot(snap) {
    if (!snap || !Array.isArray(snap.notes) || !Array.isArray(snap.folders)) return false;
    state = JSON.parse(JSON.stringify(snap));
    persist();
    return true;
  }

  function getSettings() {
    return state.meta.settings;
  }

  function updateSettings(patch) {
    Object.assign(state.meta.settings, patch);
    persist();
    syncMetaToDisk();
    return state.meta.settings;
  }

  function getFolderMeta(folderPath) {
    return state.meta.folderMeta[folderPath] || { color: '#F5A623', icon: 'notebook' };
  }

  function isFolderPinned(folderPath) {
    return state.meta.pinnedFolders.includes(folderPath);
  }

  function isNotePinned(note) {
    if (note.zone !== 'normal') return false;
    return state.meta.pinnedNotes.includes(getRelPath(note.folderPath, note.filename));
  }

  function setNotePinned(noteId, pinned) {
    const note = state.notes.find(n => n.id === noteId);
    if (!note || note.zone !== 'normal') return false;
    const rel = getRelPath(note.folderPath, note.filename);
    const idx = state.meta.pinnedNotes.indexOf(rel);
    if (pinned && idx === -1) state.meta.pinnedNotes.push(rel);
    if (!pinned && idx !== -1) state.meta.pinnedNotes.splice(idx, 1);
    persist();
    syncMetaToDisk();
    return true;
  }

  function ensurePrivateFolder() {
    if (!state.folders.some(f => f.path === PRIVATE_FOLDER)) {
      state.folders.push({ path: PRIVATE_FOLDER, createdAt: Date.now() });
      state.meta.folderMeta[PRIVATE_FOLDER] = { color: '#7C5CFC', icon: 'lock' };
      if (!state.meta.folderOrder.includes(PRIVATE_FOLDER)) state.meta.folderOrder.push(PRIVATE_FOLDER);
      const pl = nativePlugin('LocalMdFile');
      if (pl) pl.createDir({ relPath: PRIVATE_FOLDER }).catch(() => {});
    }
    return PRIVATE_FOLDER;
  }
  function isFolderPrivate(folderPath) {
    if (!folderPath) return false;
    if (folderPath === PRIVATE_FOLDER || folderPath.startsWith(PRIVATE_FOLDER + '/')) return true;
    return (state.meta.privateFolders || []).some(p => folderPath === p || folderPath.startsWith(p + '/'));
  }
  function isPrivateFolderRoot(folderPath) {
    return getParentPath(folderPath) === PRIVATE_FOLDER;
  }
  function setFolderPrivate(folderPath, on) {
    if (!folderPath || folderPath === PRIVATE_FOLDER) return false;
    state.meta.privateFolders = state.meta.privateFolders || [];
    state.meta.privateOrigins = state.meta.privateOrigins || {};
    if (on) {
      if (folderPath.startsWith(PRIVATE_FOLDER + '/')) return true;
      ensurePrivateFolder();
      const origin = getParentPath(folderPath);
      state.meta.privateFolders = state.meta.privateFolders.filter(p => p !== folderPath && !p.startsWith(folderPath + '/'));
      const res = moveFolder(folderPath, PRIVATE_FOLDER);
      if (!res.ok) return false;
      state.meta.privateOrigins[res.path] = origin;
      persist(); syncMetaToDisk(); return true;
    }
    // 取消私密：真移回原位置（原父夹不存在则回主页）
    state.meta.privateFolders = state.meta.privateFolders.filter(p => p !== folderPath);
    if (folderPath.startsWith(PRIVATE_FOLDER + '/')) {
      let dest = state.meta.privateOrigins[folderPath] || '';
      if (dest && !state.folders.some(f => f.path === dest)) dest = '';
      delete state.meta.privateOrigins[folderPath];
      const res = moveFolder(folderPath, dest);
      if (!res.ok) return false;
    }
    persist(); syncMetaToDisk(); return true;
  }
  function getPrivateFolders() {
    return state.folders.filter(f => isPrivateFolderRoot(f.path));
  }
  function noteInPrivateFolder(note) {
    return note.zone === 'normal' && isFolderPrivate(note.folderPath || '');
  }
  function isNotePrivate(note) {
    return !!note && (note.zone === 'private' || noteInPrivateFolder(note));
  }
  function moveNoteOutOfPrivate(noteId) {
    const note = state.notes.find(n => n.id === noteId);
    if (!note) return null;
    state.meta.privateNoteOrigins = state.meta.privateNoteOrigins || {};
    let dest = state.meta.privateNoteOrigins[noteId] || '';
    if (dest && (isFolderPrivate(dest) || !state.folders.some(f => f.path === dest))) dest = '';
    delete state.meta.privateNoteOrigins[noteId];
    return moveNoteToFolder(noteId, dest);
  }

  function setFolderPinned(folderPath, pinned) {
    const idx = state.meta.pinnedFolders.indexOf(folderPath);
    if (pinned && idx === -1) state.meta.pinnedFolders.push(folderPath);
    if (!pinned && idx !== -1) state.meta.pinnedFolders.splice(idx, 1);
    persist();
    syncMetaToDisk();
    return true;
  }

  // 重名保护：目标文件夹下冲突自动追加 (1), (2)...
  function resolveUniqueFileName(folderPath, zone, baseName, excludeId) {
    const clean = sanitizeFileName(baseName) || makeUntitledName();
    const existing = new Set(
      state.notes
        .filter(n => n.id !== excludeId && n.zone === zone && (zone !== 'normal' || n.folderPath === folderPath))
        .map(n => n.filename.toLowerCase())
    );
    let candidate = `${clean}.md`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
    let idx = 1;
    while (existing.has(`${clean}(${idx}).md`.toLowerCase())) {
      idx++;
    }
    return `${clean}(${idx}).md`;
  }

  function resolveUniqueFolderPath(parentPath, rawName, excludePath) {
    const clean = sanitizeFileName(rawName) || '新建笔记本';
    const existing = new Set(
      state.folders
        .filter(f => f.path !== excludePath && getParentPath(f.path) === parentPath)
        .map(f => getBaseName(f.path).toLowerCase())
    );
    let name = clean;
    if (existing.has(name.toLowerCase())) {
      let i = 1;
      while (existing.has(`${clean}(${i})`.toLowerCase())) i++;
      name = `${clean}(${i})`;
    }
    return parentPath ? `${parentPath}/${name}` : name;
  }

  function getDirectSubfolders(parentPath) {
    const order = state.meta.folderOrder || [];
    const list = state.folders.filter(f => getParentPath(f.path) === parentPath && f.path !== PRIVATE_FOLDER && (isFolderPrivate(parentPath) || !isFolderPrivate(f.path)));
    list.sort((a, b) => {
      const pa = isFolderPinned(a.path) ? 1 : 0;
      const pb = isFolderPinned(b.path) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      const ia = order.indexOf(a.path);
      const ib = order.indexOf(b.path);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    return list;
  }

  function getPinnedFolders() {
    const order = state.meta.folderOrder || [];
    return state.folders
      .filter(f => isFolderPinned(f.path))
      .sort((a, b) => {
        const ia = order.indexOf(a.path);
        const ib = order.indexOf(b.path);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
  }

  function countNotesInFolder(folderPath, recursive = true) {
    return state.notes.filter(n => {
      if (n.zone !== 'normal') return false;
      if (!isFolderPrivate(folderPath) && noteInPrivateFolder(n)) return false;
      if (!recursive) return n.folderPath === folderPath;
      if (!folderPath) return true;
      return n.folderPath === folderPath || n.folderPath.startsWith(folderPath + '/');
    }).length;
  }

  function countAllNormalNotes() {
    return state.notes.filter(n => n.zone === 'normal' && !noteInPrivateFolder(n)).length;
  }

  function countPrivateNotes() {
    return state.notes.filter(n => n.zone === 'private' || noteInPrivateFolder(n)).length;
  }

  function countTrashNotes() {
    return state.notes.filter(n => n.zone === 'trash').length;
  }

  function sortNotes(list) {
    const sortBy = state.meta.settings.sortBy || 'updatedAt';
    return [...list].sort((a, b) => {
      const pa = isNotePinned(a) ? 1 : 0;
      const pb = isNotePinned(b) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (sortBy === 'createdAt') return (b.createdAt || 0) - (a.createdAt || 0);
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function getNotesForView(viewScope) {
    // viewScope: { type: 'folder', path } | { type: 'all' } | { type: 'private' } | { type: 'trash' }
    if (viewScope.type === 'all') {
      return sortNotes(state.notes.filter(n => n.zone === 'normal' && !noteInPrivateFolder(n)));
    }
    if (viewScope.type === 'private') {
      return sortNotes(state.notes.filter(n => n.zone === 'private' || n.folderPath === PRIVATE_FOLDER));
    }
    if (viewScope.type === 'trash') {
      return [...state.notes]
        .filter(n => n.zone === 'trash')
        .sort((a, b) => {
          const da = (state.meta.trashMeta[a.id] && state.meta.trashMeta[a.id].deletedAt) || a.updatedAt;
          const db = (state.meta.trashMeta[b.id] && state.meta.trashMeta[b.id].deletedAt) || b.updatedAt;
          return db - da;
        });
    }
    return sortNotes(state.notes.filter(n => n.zone === 'normal' && n.folderPath === (viewScope.path || '')));
  }

  function getNoteById(noteId) {
    return state.notes.find(n => n.id === noteId) || null;
  }

  function getDisplayPath(note) {
    const root = state.meta.settings.rootPath || 'Documents/MarkdownNotes/';
    if (note.zone === 'private') return `${root}.private/${note.filename}`;
    if (note.zone === 'trash') return `${root}.trash/${note.filename}`;
    return `${root}${getRelPath(note.folderPath, note.filename)}`;
  }

  function createDraftNote(folderPath, zone = 'normal') {
    const now = Date.now();
    return {
      id: 'n_' + now + '_' + Math.random().toString(36).slice(2, 6),
      folderPath: zone === 'normal' ? (folderPath || '') : '',
      title: '',
      filename: '',
      content: '',
      createdAt: now,
      updatedAt: now,
      zone,
      isDraft: true
    };
  }

  // 自动保存（支持新建草稿转正、空稿丢弃、标题即文件名、重名追加(1)、同步更新置顶键名）
  function saveNote(noteObj) {
    const titleTrim = (noteObj.title || '').trim();
    const contentRaw = noteObj.content || '';
    const isEmpty = titleTrim === '' && contentRaw.trim() === '';
    const existingIdx = state.notes.findIndex(n => n.id === noteObj.id);

    if (isEmpty) {
      if (existingIdx !== -1) {
        const old = state.notes[existingIdx];
        const oldRel = getRelPath(old.folderPath, old.filename);
        const oldDiskRel = getDiskRelPath(old.zone, old.folderPath, old.filename);
        state.meta.pinnedNotes = state.meta.pinnedNotes.filter(p => p !== oldRel);
        state.notes.splice(existingIdx, 1);
        persist();
        syncDeleteFileFromDisk(oldDiskRel);
        syncMetaToDisk();
      }
      return { discarded: true };
    }

    const baseName = sanitizeFileName(titleTrim) || makeUntitledName();
    const newFilename = resolveUniqueFileName(noteObj.folderPath || '', noteObj.zone || 'normal', baseName, noteObj.id);
    const now = Date.now();

    if (existingIdx === -1) {
      const saved = {
        id: noteObj.id,
        folderPath: noteObj.zone === 'normal' ? (noteObj.folderPath || '') : '',
        title: titleTrim,
        filename: newFilename,
        content: contentRaw,
        createdAt: noteObj.createdAt || now,
        updatedAt: now,
        zone: noteObj.zone || 'normal'
      };
      state.notes.push(saved);
      rememberNoteTimes(saved);
      persist();
      syncWriteNoteToDisk(saved, null);
      syncMetaToDisk();
      return { saved, discarded: false };
    }

    const old = state.notes[existingIdx];
    const titleSame = (old.title || '') === titleTrim;
    const contentSame = (old.content || '') === contentRaw;
    if (titleSame && contentSame) {
      return { saved: old, discarded: false };
    }

    const oldRel = getRelPath(old.folderPath, old.filename);
    const oldDiskRel = getDiskRelPath(old.zone, old.folderPath, old.filename);
    const newRel = getRelPath(old.folderPath, newFilename);
    let metaChanged = false;
    if (old.zone === 'normal' && oldRel !== newRel) {
      const pIdx = state.meta.pinnedNotes.indexOf(oldRel);
      if (pIdx !== -1) {
        state.meta.pinnedNotes[pIdx] = newRel;
        metaChanged = true;
      }
    }

    old.title = titleTrim;
    old.filename = newFilename;
    old.content = contentRaw;
    old.updatedAt = now;
    rememberNoteTimes(old, oldDiskRel);
    persist();
    const newDiskRel = getDiskRelPath(old.zone, old.folderPath, old.filename);
    syncWriteNoteToDisk(old, oldDiskRel);
    if (oldDiskRel !== newDiskRel) syncMoveHistoryDir(oldDiskRel, newDiskRel);
    syncMetaToDisk();
    return { saved: old, discarded: false };
  }

  function moveNoteToFolder(noteId, targetFolderPath) {
    const note = state.notes.find(n => n.id === noteId);
    if (!note) return null;
    if (note.zone === 'normal' && note.folderPath === targetFolderPath) return note;

    const oldRel = getRelPath(note.folderPath, note.filename);
    const wasPinned = note.zone === 'normal' && state.meta.pinnedNotes.includes(oldRel);
    if (wasPinned) {
      state.meta.pinnedNotes = state.meta.pinnedNotes.filter(p => p !== oldRel);
    }

    if (note.zone === 'trash') {
      delete state.meta.trashMeta[note.id];
    }

    const oldDiskRel = getDiskRelPath(note.zone, note.folderPath, note.filename);
    ensureFolderChain(targetFolderPath);
    const baseName = note.filename.replace(/\.md$/i, '') || sanitizeFileName(note.title) || makeUntitledName();
    note.zone = 'normal';
    note.folderPath = targetFolderPath || '';
    note.filename = resolveUniqueFileName(note.folderPath, 'normal', baseName, note.id);
    note.updatedAt = Date.now();
    rememberNoteTimes(note, oldDiskRel);

    if (wasPinned) {
      state.meta.pinnedNotes.push(getRelPath(note.folderPath, note.filename));
    }
    persist();
    const newDiskRel = getDiskRelPath('normal', note.folderPath, note.filename);
    syncMoveNoteToDisk(oldDiskRel, newDiskRel);
    syncMoveHistoryDir(oldDiskRel, newDiskRel);
    syncMetaToDisk();
    return note;
  }

  function moveNoteToPrivate(noteId) {
    const note = state.notes.find(n => n.id === noteId);
    if (!note || note.folderPath === PRIVATE_FOLDER) return note;
    ensurePrivateFolder();
    state.meta.privateNoteOrigins = state.meta.privateNoteOrigins || {};
    if (note.zone === 'normal' && !isFolderPrivate(note.folderPath || '')) {
      state.meta.privateNoteOrigins[noteId] = note.folderPath || '';
    }
    return moveNoteToFolder(noteId, PRIVATE_FOLDER);
  }

  function moveNoteToTrash(noteId) {
    const note = state.notes.find(n => n.id === noteId);
    if (!note || note.zone === 'trash') return note;
    const oldDiskRel = getDiskRelPath(note.zone, note.folderPath, note.filename);
    const origFolderPath = note.zone === 'normal' ? note.folderPath : '';
    if (note.zone === 'normal') {
      const oldRel = getRelPath(note.folderPath, note.filename);
      state.meta.pinnedNotes = state.meta.pinnedNotes.filter(p => p !== oldRel);
    }
    const baseName = note.filename.replace(/\.md$/i, '') || sanitizeFileName(note.title) || makeUntitledName();
    note.zone = 'trash';
    note.filename = resolveUniqueFileName('', 'trash', baseName, note.id);
    rememberNoteTimes(note, oldDiskRel);
    state.meta.trashMeta[note.id] = { origFolderPath, deletedAt: Date.now() };
    persist();
    const newDiskRel = getDiskRelPath('trash', '', note.filename);
    syncMoveNoteToDisk(oldDiskRel, newDiskRel);
    syncMoveHistoryDir(oldDiskRel, newDiskRel);
    syncMetaToDisk();
    return note;
  }

  function restoreNoteFromTrash(noteId) {
    const note = state.notes.find(n => n.id === noteId && n.zone === 'trash');
    if (!note) return null;
    const tm = state.meta.trashMeta[note.id];
    const targetFolder = tm ? tm.origFolderPath || '' : '';
    return moveNoteToFolder(noteId, targetFolder);
  }

  function deleteNotePermanently(noteId) {
    const note = state.notes.find(n => n.id === noteId);
    if (note) {
      syncDeleteFileFromDisk(getDiskRelPath(note.zone, note.folderPath, note.filename));
      clearHistoryForNote(note);
    }
    state.notes = state.notes.filter(n => n.id !== noteId);
    delete state.meta.trashMeta[noteId];
    persist();
    syncMetaToDisk();
  }

  function emptyTrash() {
    for (const n of state.notes) {
      if (n.zone === 'trash') {
        syncDeleteFileFromDisk(getDiskRelPath('trash', '', n.filename));
        delete state.meta.trashMeta[n.id];
      }
    }
    state.notes = state.notes.filter(n => n.zone !== 'trash');
    persist();
    syncMetaToDisk();
  }

  // 新建笔记本（文件夹）
  function createFolder(parentPath, rawName, color, icon) {
    const newPath = resolveUniqueFolderPath(parentPath || '', rawName, null);
    state.folders.push({ path: newPath, createdAt: Date.now() });
    state.meta.folderMeta[newPath] = { color: color || '#F5A623', icon: icon || 'notebook' };
    state.meta.folderOrder.push(newPath);
    persist();
    const p = nativePlugin('LocalMdFile');
    if (p) p.createDir({ relPath: newPath }).catch(() => {});
    syncMetaToDisk();
    return newPath;
  }

  // 更新文件夹名称/颜色/图标（改名时同步迁移子文件夹、笔记与元数据路径键）
  function updateFolder(oldPath, rawName, color, icon) {
    const parent = getParentPath(oldPath);
    const oldBase = getBaseName(oldPath);
    const targetPath = sanitizeFileName(rawName) === oldBase
      ? oldPath
      : resolveUniqueFolderPath(parent, rawName, oldPath);

    if (targetPath !== oldPath) {
      rewriteFolderPrefix(oldPath, targetPath);
      const p = nativePlugin('LocalMdFile');
      if (p) p.moveDir({ oldRelPath: oldPath, newRelPath: targetPath }).catch(() => {});
    }
    state.meta.folderMeta[targetPath] = { color: color || '#F5A623', icon: icon || 'notebook' };
    persist();
    syncMetaToDisk();
    return targetPath;
  }

  function rewriteFolderPrefix(oldPrefix, newPrefix) {
    const replacePref = p => {
      if (p === oldPrefix) return newPrefix;
      if (p.startsWith(oldPrefix + '/')) return newPrefix + p.slice(oldPrefix.length);
      return p;
    };

    state.folders.forEach(f => { f.path = replacePref(f.path); });
    state.notes.forEach(n => {
      if (n.zone === 'normal') {
        n.folderPath = replacePref(n.folderPath);
      }
    });
    // 更新 trashMeta 原路径
    Object.keys(state.meta.trashMeta).forEach(id => {
      const tm = state.meta.trashMeta[id];
      if (tm && tm.origFolderPath) tm.origFolderPath = replacePref(tm.origFolderPath);
    });
    // 更新 pinnedFolders / folderOrder
    state.meta.pinnedFolders = state.meta.pinnedFolders.map(replacePref);
    state.meta.privateFolders = (state.meta.privateFolders || []).map(replacePref);
    state.meta.folderOrder = (state.meta.folderOrder || []).map(replacePref);
    // 更新 folderMeta
    const nextFolderMeta = {};
    Object.keys(state.meta.folderMeta).forEach(k => {
      nextFolderMeta[replacePref(k)] = state.meta.folderMeta[k];
    });
    state.meta.folderMeta = nextFolderMeta;
    // 更新 pinnedNotes
    state.meta.pinnedNotes = state.meta.pinnedNotes.map(rel => {
      if (rel.startsWith(oldPrefix + '/')) return newPrefix + rel.slice(oldPrefix.length);
      return rel;
    });
  }

  // 文件夹互移（防呆：禁止移入自身或其子孙文件夹）
  function moveFolder(srcPath, destParentPath) {
    const dest = destParentPath || '';
    if (srcPath === dest || dest.startsWith(srcPath + '/')) {
      return { ok: false, reason: '不能将文件夹移入自身或其子文件夹中' };
    }
    if (getParentPath(srcPath) === dest) {
      return { ok: true, path: srcPath };
    }
    const baseName = getBaseName(srcPath);
    const targetPath = resolveUniqueFolderPath(dest, baseName, srcPath);
    rewriteFolderPrefix(srcPath, targetPath);
    persist();
    const p = nativePlugin('LocalMdFile');
    if (p) p.moveDir({ oldRelPath: srcPath, newRelPath: targetPath }).catch(() => {});
    syncMetaToDisk();
    return { ok: true, path: targetPath };
  }

  // 拖拽重排（支持同级排序与跨层级移到目标之前/之后）
  function reorderFolder(srcPath, targetPath, position = 'before') {
    if (!srcPath || !targetPath || srcPath === targetPath || targetPath.startsWith(srcPath + '/')) {
      return { ok: false, reason: '不能将文件夹移入自身或其子文件夹中' };
    }
    const destParent = getParentPath(targetPath);
    let actualSrc = srcPath;
    if (getParentPath(srcPath) !== destParent) {
      const moved = moveFolder(srcPath, destParent);
      if (!moved.ok) return moved;
      actualSrc = moved.path;
    }
    const siblings = getDirectSubfolders(destParent)
      .map(f => f.path)
      .filter(p => p !== actualSrc);
    const tIdx = siblings.indexOf(targetPath);
    if (tIdx === -1) {
      siblings.push(actualSrc);
    } else {
      siblings.splice(position === 'after' ? tIdx + 1 : tIdx, 0, actualSrc);
    }
    const otherPaths = (state.meta.folderOrder || []).filter(p => !siblings.includes(p));
    state.meta.folderOrder = [...otherPaths, ...siblings];
    persist();
    syncMetaToDisk();
    return { ok: true, path: actualSrc };
  }

  // 删除文件夹（内部笔记安全移入回收站）
  function deleteFolder(folderPath) {
    const affectedNotes = state.notes.filter(
      n => n.zone === 'normal' && (n.folderPath === folderPath || n.folderPath.startsWith(folderPath + '/'))
    );
    affectedNotes.forEach(n => moveNoteToTrash(n.id));
    state.folders = state.folders.filter(f => f.path !== folderPath && !f.path.startsWith(folderPath + '/'));
    state.meta.pinnedFolders = state.meta.pinnedFolders.filter(p => p !== folderPath && !p.startsWith(folderPath + '/'));
    state.meta.privateFolders = (state.meta.privateFolders || []).filter(p => p !== folderPath && !p.startsWith(folderPath + '/'));
    state.meta.folderOrder = (state.meta.folderOrder || []).filter(p => p !== folderPath && !p.startsWith(folderPath + '/'));
    Object.keys(state.meta.folderMeta).forEach(k => {
      if (k === folderPath || k.startsWith(folderPath + '/')) delete state.meta.folderMeta[k];
    });
    persist();
    const p = nativePlugin('LocalMdFile');
    if (p) p.deleteDir({ relPath: folderPath }).catch(() => {});
    syncMetaToDisk();
  }

  // 批量删除多个文件夹（剔除被父路径覆盖的子路径，内部笔记安全移入最近删除）
  function deleteFolders(folderPaths) {
    const unique = [...new Set((folderPaths || []).filter(Boolean))].sort((a, b) => a.length - b.length);
    const roots = [];
    unique.forEach(fp => {
      if (!roots.some(r => fp === r || fp.startsWith(r + '/'))) roots.push(fp);
    });
    let trashedNotes = 0;
    roots.forEach(fp => {
      trashedNotes += state.notes.filter(
        n => n.zone === 'normal' && (n.folderPath === fp || n.folderPath.startsWith(fp + '/'))
      ).length;
      deleteFolder(fp);
    });
    return { deletedFolders: roots.length, trashedNotes };
  }

  // 将所选分组（含子分组）下的普通笔记移入私密便签区
  function moveFoldersNotesToPrivate(folderPaths) {
    const targets = [...new Set((folderPaths || []).filter(Boolean))];
    if (!targets.length) return { movedNotes: 0 };
    const matched = state.notes.filter(
      n => n.zone === 'normal' && targets.some(fp => n.folderPath === fp || n.folderPath.startsWith(fp + '/'))
    );
    const seen = new Set();
    let movedNotes = 0;
    matched.forEach(n => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      moveNoteToPrivate(n.id);
      movedNotes++;
    });
    return { movedNotes };
  }

  // 搜索（支持 global/all、folder、private；默认屏蔽私密区与回收站）
  function searchNotes(query, scope = 'global', folderPath = null) {
    const q = (query || '').trim().toLowerCase();
    if (!q) return [];
    let pool;
    if (scope === 'private') {
      pool = state.notes.filter(n => n.zone === 'private' || noteInPrivateFolder(n));
    } else if (scope === 'folder') {
      const target = folderPath || '';
      pool = state.notes.filter(n => {
        if (n.zone !== 'normal') return false;
        if (!isFolderPrivate(target) && noteInPrivateFolder(n)) return false;
        if (!target) return n.folderPath === '';
        return n.folderPath === target || n.folderPath.startsWith(target + '/');
      });
    } else {
      pool = state.notes.filter(n => n.zone === 'normal' && !noteInPrivateFolder(n));
    }
    return sortNotes(
      pool.filter(n =>
        (n.title || '').toLowerCase().includes(q) ||
        (n.filename || '').toLowerCase().includes(q) ||
        (n.content || '').toLowerCase().includes(q)
      )
    );
  }

  // 9 点手势密码设置与校验
  function hasPattern() {
    return !!state.meta.settings.patternHash;
  }

  function setPattern(patternArr) {
    state.meta.settings.patternHash = hashPattern(patternArr);
    persist();
    syncMetaToDisk();
  }

  function verifyPattern(patternArr) {
    if (!state.meta.settings.patternHash) return false;
    return hashPattern(patternArr) === state.meta.settings.patternHash;
  }

  // 指纹/人脸解锁（Android 真机调用 AppLock.authenticate）
  async function verifyBiometric() {
    const p = nativePlugin('AppLock');
    if (p) {
      return await p.authenticate({ title: '解锁私密便签', subtitle: '验证指纹或系统锁屏密码' });
    }
    // 浏览器预览模拟指纹通过
    return { ok: true, simulated: true };
  }

  // 扫描外部 .md（Android 真机调用 LocalMdFile.scanExternal）
  async function scanExternalMd(selectedScopes) {
    const p = nativePlugin('LocalMdFile');
    if (p) {
      const res = await p.scanExternal({ scopes: selectedScopes });
      return (res && res.files) || [];
    }
    const scopes = selectedScopes || [];
    return state.mockExternalFiles.filter(f => scopes.some(s => f.sourceDir.startsWith(s)));
  }

  // 扫描手机目录浏览器（Android 真机调用 LocalMdFile.listDirectory）
  async function listPhoneDirectory(dirPath = '') {
    const p = nativePlugin('LocalMdFile');
    if (p) {
      return await p.listDirectory({ path: dirPath });
    }
    const tree = state.mockPhoneTree || {};
    const node = tree[dirPath] || { folders: [], files: [] };
    return {
      path: dirPath,
      folders: (node.folders || []).map(name => ({
        name,
        path: dirPath ? `${dirPath}/${name}` : name,
        fileCount: countPhoneDirMdRecursive(dirPath ? `${dirPath}/${name}` : name)
      })),
      files: [...(node.files || [])]
    };
  }

  function countPhoneDirMdRecursive(dirPath) {
    const tree = state.mockPhoneTree || {};
    const node = tree[dirPath];
    if (!node) return 0;
    let total = (node.files || []).length;
    (node.folders || []).forEach(sub => {
      total += countPhoneDirMdRecursive(dirPath ? `${dirPath}/${sub}` : sub);
    });
    return total;
  }

  function importFromPhoneDir(dirPath, fileIds, targetFolderPath) {
    ensureFolderChain(targetFolderPath);
    const tree = state.mockPhoneTree || {};
    const node = tree[dirPath];
    if (!node) return 0;
    const idSet = new Set(fileIds);
    const toImport = (node.files || []).filter(f => idSet.has(f.id));
    toImport.forEach(item => {
      const title = item.filename.replace(/\.md$/i, '');
      const uniqueName = resolveUniqueFileName(targetFolderPath || '', 'normal', title, null);
      state.notes.push({
        id: 'n_dir_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        folderPath: targetFolderPath || '',
        title,
        filename: uniqueName,
        content: item.content,
        createdAt: item.updatedAt || Date.now(),
        updatedAt: Date.now(),
        zone: 'normal'
      });
    });
    node.files = (node.files || []).filter(f => !idSet.has(f.id));
    // 同步清理快捷扫描列表中同源同名文件
    const importedNames = new Set(toImport.map(f => f.filename));
    state.mockExternalFiles = state.mockExternalFiles.filter(f => !importedNames.has(f.filename));
    persist();
    return toImport.length;
  }

  function importMockExternalFiles(fileIds, targetFolderPath) {
    ensureFolderChain(targetFolderPath);
    const idSet = new Set(fileIds);
    const toImport = state.mockExternalFiles.filter(f => idSet.has(f.id));
    toImport.forEach(item => {
      const title = item.filename.replace(/\.md$/i, '');
      const uniqueName = resolveUniqueFileName(targetFolderPath || '', 'normal', title, null);
      state.notes.push({
        id: 'n_imp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        folderPath: targetFolderPath || '',
        title,
        filename: uniqueName,
        content: item.content,
        createdAt: item.updatedAt || Date.now(),
        updatedAt: Date.now(),
        zone: 'normal'
      });
    });
    // 模拟移动（剪切）语义：从待扫描外部列表移除已移入文件
    state.mockExternalFiles = state.mockExternalFiles.filter(f => !idSet.has(f.id));
    persist();
    return toImport.length;
  }

  async function importExternalFilesAsync(selectedItems, targetFolderPath, sourceDir) {
    const p = nativePlugin('LocalMdFile');
    if (p) {
      const absPaths = selectedItems.map(item => item.absPath || item.id).filter(Boolean);
      const res = await p.moveExternalFiles({ absPaths, targetFolderPath: targetFolderPath || '' });
      const imported = (res && res.imported) || [];
      imported.forEach(item => {
        state.notes.push({
          id: 'n_ext_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          folderPath: item.folderPath || targetFolderPath || '',
          title: item.title,
          filename: item.filename,
          content: item.content || '',
          createdAt: item.updatedAt || Date.now(),
          updatedAt: item.updatedAt || Date.now(),
          zone: 'normal'
        });
      });
      persist();
      return imported.length;
    }
    const ids = selectedItems.map(i => i.id);
    return sourceDir !== null ? importFromPhoneDir(sourceDir, ids, targetFolderPath) : importMockExternalFiles(ids, targetFolderPath);
  }

  function getWatchFolder() {
    return normalizeWatchFolder(state && state.meta && state.meta.settings && state.meta.settings.watchFolder);
  }

  function setWatchFolder(patch) {
    const next = normalizeWatchFolder(Object.assign({}, getWatchFolder(), patch || {}));
    updateSettings({ watchFolder: next });
    return next;
  }

  function clearWatchFolder() {
    const next = Object.assign({}, DEFAULT_WATCH_FOLDER);
    updateSettings({ watchFolder: next });
    return next;
  }

  function collectFolderChainPaths(folderPath) {
    if (!folderPath) return [];
    const parts = String(folderPath).split('/').filter(Boolean);
    const out = [];
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      out.push(cur);
    }
    return out;
  }

  function importExternalFolderMock(cleanSrc, targetFolderPath = '', opts = {}) {
    const tree = state.mockPhoneTree || {};
    if (!tree[cleanSrc]) {
      return {
        ok: true,
        missing: true,
        movedCount: 0,
        folderCount: 0,
        newFolderCount: 0,
        folders: [],
        rootGroupPath: '',
        deletedSourceRoot: false,
        keptNonMdCount: 0,
        sourceRelPath: cleanSrc
      };
    }

    const cleanTarget = String(targetFolderPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const srcName = getBaseName(cleanSrc);
    const baseGroupPath = cleanTarget ? `${cleanTarget}/${srcName}` : srcName;
    const existingFolders = new Set(state.folders.map(f => f.path));
    const touchedFolders = new Set();
    const createdNewFolders = new Set();
    const removedFileNames = new Set();
    let movedCount = 0;

    const recordFolder = fp => {
      collectFolderChainPaths(fp).forEach(seg => {
        touchedFolders.add(seg);
        if (!existingFolders.has(seg)) createdNewFolders.add(seg);
      });
      ensureFolderChain(fp);
    };

    const walk = (dirPath, subRel, depth) => {
      if (depth > 10) return 0;
      const node = tree[dirPath];
      if (!node) return 0;
      let moved = 0;

      const subNames = [...(node.folders || [])];
      const keepSubNames = [];
      subNames.forEach(subName => {
        if (!subName || subName.startsWith('.')) {
          keepSubNames.push(subName);
          return;
        }
        const childPath = `${dirPath}/${subName}`;
        const nextSub = subRel ? `${subRel}/${subName}` : subName;
        const childMoved = walk(childPath, nextSub, depth + 1);
        moved += childMoved;
        const childNode = tree[childPath];
        const childEmpty = childNode && !(childNode.files || []).length && !(childNode.folders || []).length;
        if (childMoved > 0 && childEmpty && !PROTECTED_MOCK_ROOTS.has(childPath.toLowerCase())) {
          delete tree[childPath];
        } else {
          keepSubNames.push(subName);
        }
      });
      node.folders = keepSubNames;

      const keepFiles = [];
      (node.files || []).forEach(item => {
        if (!item || !isMarkdownFileName(item.filename) || String(item.filename).startsWith('.')) {
          keepFiles.push(item);
          return;
        }
        const noteFolderPath = subRel ? `${baseGroupPath}/${subRel}` : baseGroupPath;
        recordFolder(noteFolderPath);
        const title = String(item.filename).replace(/\.(md|markdown)$/i, '').trim() || makeUntitledName();
        const uniqueName = resolveUniqueFileName(noteFolderPath, 'normal', title, null);
        const created = {
          id: 'n_fdir_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          folderPath: noteFolderPath,
          title: uniqueName.replace(/\.(md|markdown)$/i, ''),
          filename: uniqueName,
          content: item.content || '',
          createdAt: item.updatedAt || Date.now(),
          updatedAt: Date.now(),
          zone: 'normal'
        };
        state.notes.push(created);
        rememberNoteTimes(created);
        removedFileNames.add(dirPath + '/' + item.filename);
        moved++;
      });
      node.files = keepFiles;
      movedCount += moved;
      return moved;
    };

    const totalMoved = walk(cleanSrc, '', 0);
    if (removedFileNames.size) {
      state.mockExternalFiles = (state.mockExternalFiles || []).filter(f => {
        const sd = String(f.sourceDir || '').replace(/\/+$/, '');
        return !removedFileNames.has(sd + '/' + f.filename);
      });
    }

    let deletedSourceRoot = false;
    const srcNode = tree[cleanSrc];
    const srcEmpty = srcNode && !(srcNode.files || []).length && !(srcNode.folders || []).length;
    if (!opts.keepRootDir && totalMoved > 0 && srcEmpty && !PROTECTED_MOCK_ROOTS.has(cleanSrc.toLowerCase())) {
      delete tree[cleanSrc];
      const parentPath = getParentPath(cleanSrc);
      const parentNode = tree[parentPath];
      if (parentNode && Array.isArray(parentNode.folders)) {
        parentNode.folders = parentNode.folders.filter(n => n !== srcName);
      }
      deletedSourceRoot = true;
    }

    if (totalMoved > 0) {
      persist();
      syncMetaToDisk();
    }

    return {
      ok: true,
      missing: false,
      movedCount: totalMoved,
      folderCount: touchedFolders.size,
      newFolderCount: createdNewFolders.size,
      folders: [...touchedFolders],
      rootGroupPath: totalMoved > 0 ? baseGroupPath : '',
      deletedSourceRoot,
      keptNonMdCount: 0,
      sourceRelPath: cleanSrc
    };
  }

  async function importExternalFolderAsync(sourceRelPath, targetFolderPath = '', opts = {}) {
    const cleanSrc = String(sourceRelPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleanSrc) {
      throw new Error('请选择具体的外部文件夹');
    }
    const cleanTarget = String(targetFolderPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const p = nativePlugin('LocalMdFile');
    if (p) {
      const existingFolders = new Set(state.folders.map(f => f.path));
      const res = await p.moveExternalFolder({
        sourceRelPath: cleanSrc,
        targetFolderPath: cleanTarget,
        keepRootDir: !!opts.keepRootDir
      });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || '整夹移入失败');
      }
      if (res.missing) {
        return {
          ok: true,
          missing: true,
          movedCount: 0,
          folderCount: 0,
          newFolderCount: 0,
          folders: [],
          rootGroupPath: '',
          deletedSourceRoot: false,
          keptNonMdCount: 0,
          sourceRelPath: cleanSrc
        };
      }
      const folders = Array.isArray(res.folders) ? res.folders : [];
      const touched = new Set();
      const createdNew = new Set();
      const track = fp => {
        collectFolderChainPaths(fp).forEach(seg => {
          touched.add(seg);
          if (!existingFolders.has(seg)) createdNew.add(seg);
        });
        ensureFolderChain(fp);
      };
      folders.forEach(track);
      const imported = Array.isArray(res.imported) ? res.imported : [];
      imported.forEach(item => {
        const fp = item.folderPath || res.rootGroupPath || cleanTarget;
        track(fp);
        const created = {
          id: 'n_fdir_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          folderPath: fp,
          title: item.title,
          filename: item.filename,
          content: item.content || '',
          createdAt: item.updatedAt || Date.now(),
          updatedAt: item.updatedAt || Date.now(),
          zone: 'normal'
        };
        state.notes.push(created);
        rememberNoteTimes(created);
      });
      if (imported.length) {
        persist();
        syncMetaToDisk();
      }
      return {
        ok: true,
        missing: false,
        movedCount: Number(res.movedCount || imported.length),
        folderCount: touched.size,
        newFolderCount: createdNew.size,
        folders: [...touched],
        rootGroupPath: res.rootGroupPath || '',
        deletedSourceRoot: !!res.deletedSourceRoot,
        keptNonMdCount: Number(res.keptNonMdCount || 0),
        sourceRelPath: cleanSrc
      };
    }
    return importExternalFolderMock(cleanSrc, cleanTarget, opts);
  }

  async function syncWatchFolderAsync() {
    const wf = getWatchFolder();
    if (!wf.path) return { ok: true, skipped: true, movedCount: 0, folderCount: 0, newFolderCount: 0 };
    if (watchSyncInFlight) return { ok: true, busy: true, movedCount: 0, folderCount: 0, newFolderCount: 0 };
    watchSyncInFlight = true;
    try {
      const res = await importExternalFolderAsync(wf.path, wf.targetFolder || '', { keepRootDir: true });
      const now = Date.now();
      setWatchFolder({
        lastSyncAt: now,
        lastImported: res && !res.missing ? Number(res.movedCount || 0) : 0
      });
      return res;
    } finally {
      watchSyncInFlight = false;
    }
  }

  function importRawMdTreeEntries(entries, targetFolderPath = '') {
    const cleanTarget = String(targetFolderPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const existingFolders = new Set(state.folders.map(f => f.path));
    const touchedFolders = new Set();
    const createdNewFolders = new Set();
    let movedCount = 0;
    let rootGroupPath = '';

    (entries || []).forEach(entry => {
      if (!entry) return;
      const relRaw = String(entry.relativePath || entry.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!relRaw || hasHiddenSegment(relRaw)) return;
      const parts = relRaw.split('/').filter(Boolean);
      const fileName = parts[parts.length - 1] || '';
      if (!isMarkdownFileName(fileName)) return;

      const relDir = parts.slice(0, -1).join('/');
      if (!rootGroupPath && parts.length > 1) {
        rootGroupPath = cleanTarget ? `${cleanTarget}/${parts[0]}` : parts[0];
      }
      const noteFolderPath = relDir ? (cleanTarget ? `${cleanTarget}/${relDir}` : relDir) : cleanTarget;
      collectFolderChainPaths(noteFolderPath).forEach(seg => {
        touchedFolders.add(seg);
        if (!existingFolders.has(seg)) createdNewFolders.add(seg);
      });
      ensureFolderChain(noteFolderPath);

      const title = fileName.replace(/\.(md|markdown)$/i, '').trim() || makeUntitledName();
      const uniqueName = resolveUniqueFileName(noteFolderPath, 'normal', title, null);
      const created = {
        id: 'n_raw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        folderPath: noteFolderPath,
        title: uniqueName.replace(/\.(md|markdown)$/i, ''),
        filename: uniqueName,
        content: entry.content || '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        zone: 'normal'
      };
      state.notes.push(created);
      rememberNoteTimes(created);
      syncWriteNoteToDisk(created, null);
      movedCount++;
    });

    if (movedCount > 0) {
      persist();
      syncMetaToDisk();
    }
    return {
      movedCount,
      folderCount: touchedFolders.size,
      newFolderCount: createdNewFolders.size,
      folders: [...touchedFolders],
      rootGroupPath
    };
  }

  function importRawMdFileObjects(fileEntries, targetFolderPath) {
    ensureFolderChain(targetFolderPath);
    fileEntries.forEach(entry => {
      const title = (entry.name || '导入笔记').replace(/\.(md|txt|markdown)$/i, '');
      const uniqueName = resolveUniqueFileName(targetFolderPath || '', 'normal', title, null);
      const created = {
        id: 'n_raw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        folderPath: targetFolderPath || '',
        title,
        filename: uniqueName,
        content: entry.content || '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        zone: 'normal'
      };
      state.notes.push(created);
      syncWriteNoteToDisk(created, null);
    });
    persist();
    return fileEntries.length;
  }

  // 方案 B：导出/导入 .mdpack 迁移包（Android 真机走原生 ZIP + 微信分享）
  async function exportMdPackNative() {
    const p = nativePlugin('MigrationPack');
    if (p) {
      return await p.exportAndSharePack();
    }
    return exportMdPack();
  }

  async function importMdPackNative(mode = 'overwrite') {
    const p = nativePlugin('MigrationPack');
    if (p) {
      const res = await p.pickAndImportPack({ mode });
      if (res && res.ok) {
        await hydrateNative();
      }
      return res;
    }
    return { ok: false, useBrowserPicker: true };
  }
  function exportMdPack() {
    const payload = {
      format: 'mdpack-v1',
      exportedAt: new Date().toISOString(),
      app: 'md笔记',
      version: '1.1.0',
      data: state
    };
    const json = JSON.stringify(payload, null, 2);
    const filename = `md笔记全量备份_${makeDateCompact(new Date())}.mdpack`;
    const blob = new Blob([json], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { filename, noteCount: state.notes.length, folderCount: state.folders.length };
  }

  function importMdPack(rawText, mode = 'overwrite') {
    const parsed = JSON.parse(rawText);
    const incoming = parsed && parsed.data ? parsed.data : parsed;
    if (!incoming || !Array.isArray(incoming.notes) || !Array.isArray(incoming.folders)) {
      throw new Error('无效的 .mdpack 迁移包文件');
    }
    if (mode === 'overwrite') {
      state = incoming;
      persist();
      return { noteCount: state.notes.length, mode };
    }
    // 合并导入（防覆盖）
    incoming.folders.forEach(f => {
      if (!state.folders.some(ex => ex.path === f.path)) {
        state.folders.push(f);
      }
      if (incoming.meta && incoming.meta.folderMeta && incoming.meta.folderMeta[f.path] && !state.meta.folderMeta[f.path]) {
        state.meta.folderMeta[f.path] = incoming.meta.folderMeta[f.path];
      }
    });
    let merged = 0;
    incoming.notes.forEach(n => {
      const uniqueName = resolveUniqueFileName(n.folderPath || '', n.zone || 'normal', (n.filename || n.title || '导入笔记').replace(/\.md$/i, ''), null);
      state.notes.push(Object.assign({}, n, {
        id: 'n_mrg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        filename: uniqueName
      }));
      merged++;
    });
    persist();
    return { noteCount: merged, mode };
  }

  global.MdBridge = {
    init,
    hydrateNative,
    rescanRootDirectoryAsync,
    checkStoragePermission,
    requestStoragePermission,
    resetDemo,
    getState,
    getSnapshot,
    restoreSnapshot,
    getSettings,
    updateSettings,
    getFolderMeta,
    isFolderPinned,
    isNotePinned,
    setNotePinned,
    setFolderPinned,
    isFolderPrivate,
    isPrivateFolderRoot,
    setFolderPrivate,
    getPrivateFolders,
    getParentPath,
    getBaseName,
    getRelPath,
    sanitizeFileName,
    makeUntitledName,
    getDirectSubfolders,
    getPinnedFolders,
    countNotesInFolder,
    countAllNormalNotes,
    countPrivateNotes,
    countTrashNotes,
    getNotesForView,
    getNoteById,
    getDisplayPath,
    createDraftNote,
    saveNote,
    moveNoteToFolder,
    moveNoteToPrivate,
    moveNoteOutOfPrivate,
    isNotePrivate,
    ensurePrivateFolder,
    PRIVATE_FOLDER,
    moveNoteToTrash,
    restoreNoteFromTrash,
    deleteNotePermanently,
    emptyTrash,
    createFolder,
    updateFolder,
    moveFolder,
    reorderFolder,
    deleteFolder,
    deleteFolders,
    moveFoldersNotesToPrivate,
    searchNotes,
    hasPattern,
    setPattern,
    verifyPattern,
    verifyBiometric,
    scanExternalMd,
    listPhoneDirectory,
    importFromPhoneDir,
    importMockExternalFiles,
    importExternalFilesAsync,
    importExternalFolderAsync,
    getWatchFolder,
    setWatchFolder,
    clearWatchFolder,
    syncWatchFolderAsync,
    importRawMdTreeEntries,
    importRawMdFileObjects,
    importSingleExternalMd,
    mergeNotes,
    splitNote,
    saveHistorySnapshot,
    listHistorySnapshots,
    clearHistoryForNote,
    appendToInbox,
    consumePendingIncomingFile,
    exportMdPack,
    exportMdPackNative,
    importMdPack,
    importMdPackNative,
    importMdPackFromCache,
    hasNative,
    nativePlugin
  };
})(window);
