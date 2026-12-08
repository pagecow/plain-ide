/* ============================================================================
   Plain IDE — a read-only, VS Code-style project reader for ChatOSS.
   Open a folder, browse the tree, read the code. Nothing is ever written.
   ============================================================================ */
(function () {
  'use strict';

  /* --------------------------------------------------------------- helpers */
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; }); }
  function $(id) { return document.getElementById(id); }
  /* Wait for the next animation frame, but never hang: an offscreen or
     throttled frame (e.g. a hidden preview) can stop delivering rAF, so fall
     back to a timer that keeps the render loop moving. */
  function nextFrame() {
    return new Promise(function (resolve) {
      var settled = false;
      function settle() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      }
      var timer = setTimeout(settle, 40);
      requestAnimationFrame(settle);
    });
  }
  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }
  function cssQ(s) { return (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'); }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function extOf(name) { var d = String(name).lastIndexOf('.'); return d > 0 ? String(name).slice(d + 1).toLowerCase() : ''; }
  function baseName(p) { var parts = String(p).split(/[/\\]/); return parts[parts.length - 1] || p; }
  function joinPath(dir, name) {
    var sep = (dir.indexOf('\\') >= 0 && dir.indexOf('/') < 0) ? '\\' : '/';
    return dir.slice(-1) === sep ? dir + name : dir + sep + name;
  }
  function fmtBytes(n) {
    if (n == null) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function countLines(s) {
    var c = 1;
    for (var i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) c++;
    return c;
  }
  function lineColAt(text, pos) {
    var line = 1, col = 1;
    var end = Math.max(0, Math.min(pos, text.length));
    for (var i = 0; i < end; i++) {
      if (text.charCodeAt(i) === 10) { line++; col = 1; }
      else col++;
    }
    return { line: line, col: col };
  }
  function offsetAt(text, line, col) {
    var at = 0, cur = 1;
    while (cur < line) {
      var nl = text.indexOf('\n', at);
      if (nl < 0) return text.length;
      at = nl + 1;
      cur++;
    }
    return Math.min(text.length, at + Math.max(0, col - 1));
  }
  function globToRegExp(glob) {
    var g = String(glob || '').trim();
    if (!g) return null;
    var out = '';
    for (var i = 0; i < g.length; i++) {
      var c = g.charAt(i);
      if (c === '*') {
        if (g.charAt(i + 1) === '*') {
          if (g.charAt(i + 2) === '/') { out += '(?:.*/)?'; i += 2; }
          else { out += '.*'; i++; }
        } else out += '[^/]*';
      } else if (c === '?') out += '[^/]';
      else if ('\\^$.|+()[]{}'.indexOf(c) >= 0) out += '\\' + c;
      else out += c;
    }
    return new RegExp('^' + out + '$', 'i');
  }
  function escapeRegExp(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function matchesInclude(path, pattern) {
    var pats = String(pattern || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean);
    if (!pats.length) return true;
    var rel = relPath(path).replace(/\\/g, '/');
    var name = baseName(path);
    return pats.some(function (p) {
      var rx = globToRegExp(p);
      if (!rx) return true;
      if (p.indexOf('/') < 0) return rx.test(name);
      return rx.test(rel) || rx.test(rel.replace(/^.*?\//, ''));
    });
  }
  function toast(msg, kind) {
    var host = $('toasts');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'toast' + (kind === 'error' ? ' is-error' : '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(function () {
      el.classList.add('is-leaving');
      setTimeout(function () { el.remove(); }, 220);
    }, 3000);
  }

  /* ----------------------------------------------------------------- bridge */
  var bridge = window.chatoss || null;
  var filesApi = (bridge && bridge.files) ? bridge.files : null;

  /* ------------------------------------------------------------------ state */
  var STATE_KEY = 'plain-ide.state';
  var NOISE_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', 'venv', 'dist', 'build', 'out', '.next', '.nuxt', 'target', 'vendor', 'Pods', '.cache', 'coverage', '.turbo', '.parcel-cache']);
  var NOISE_FILES = new Set(['.DS_Store']);
  var IMG_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif' };
  var BIN_EXT = new Set(['pdf', 'zip', 'gz', 'tgz', 'tar', 'rar', '7z', 'bz2', 'xz', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp3', 'mp4', 'mov', 'avi', 'mkv', 'wav', 'ogg', 'flac', 'webm', 'class', 'jar', 'exe', 'dll', 'so', 'dylib', 'bin', 'dat', 'db', 'sqlite', 'sqlite3', 'wasm', 'pt', 'onnx', 'pkl', 'pyc', 'o', 'a', 'lib', 'psd', 'sketch', 'fig']);
  var TEXT_HARD_LIMIT = 8 * 1024 * 1024;
  var EDIT_HARD_LIMIT = 2 * 1024 * 1024;
  var EDIT_LINE_LIMIT = 100000;
  var DRAFT_LIMIT = 1024 * 1024;
  var HL_LIMIT = 1200000;
  var RENDER_CAP_STEP = 150000;
  var INDEX_MAX = 40000;

  var S = {
    root: null,
    view: 'explorer',
    expanded: new Set(),
    dirCache: new Map(),
    tabs: [],
    active: null,
    curTab: null,
    wrap: false,
    hideNoise: true,
    sidebarW: 260,
    sidebarHidden: false,
    fontSize: 12.5,
    index: null,
    indexRoot: null,
    indexing: false,
    indexTruncated: false,
    qoOpen: false,
    qoMode: 'files',
    qoResults: [],
    qoCursor: 0,
    recent: [],
    recentRoots: [],
    closedTabs: [],
    searchToken: 0,
    activateToken: 0,
    renderToken: 0,
    renderCap: RENDER_CAP_STEP,
    find: { marks: [], idx: -1 },
    saveTimer: null,
    watchUnsub: null,
    watchTimer: null,
    searchTimer: null,
    editorRefreshTimer: null,
    isMac: true
  };

  function getTab(path) { for (var i = 0; i < S.tabs.length; i++) if (S.tabs[i].path === path) return S.tabs[i]; return null; }
  function activeTab() { return S.active ? getTab(S.active) : null; }

  function relPath(path) {
    if (!S.root) return path;
    if (path === S.root) return '';
    if (path.indexOf(S.root) === 0) return path.slice(S.root.length).replace(/^[/\\]+/, '');
    return path;
  }

  function isNoiseDir(name) { return NOISE_DIRS.has(name); }

  function guessKind(name) {
    var e = extOf(name);
    if (IMG_EXT[e]) return 'image';
    if (BIN_EXT.has(e)) return 'binary';
    return 'text';
  }

  function mkTab(path, size) {
    var name = baseName(path);
    var kind = guessKind(name);
    return {
      path: path,
      name: name,
      kind: kind,
      size: size || null,
      langKey: kind === 'text' ? PlainHighlight.detectLang(name) : null,
      loaded: false,
      content: null,
      diskContent: null,
      eol: '\n',
      dirty: false,
      saving: false,
      external: false,
      pinned: false,
      preview: true,
      lineCount: 0,
      dataUrl: null,
      tooLarge: false,
      error: null,
      suppressWatchUntil: 0,
      _html: null,
      _rendered: 0,
      scrollTop: 0,
      scrollLeft: 0,
      cursorStart: 0,
      cursorEnd: 0,
      jumpLine: null
    };
  }

  function canEdit(tab) {
    return !!(tab && tab.kind === 'text' && tab.loaded && !tab.tooLarge && !tab.error &&
      (tab.content || '').length <= EDIT_HARD_LIMIT && (tab.lineCount || 0) <= EDIT_LINE_LIMIT);
  }

  /* ------------------------------------------------------------- persistence */
  function scheduleSave() {
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(saveState, 450);
  }
  async function saveState() {
    if (!bridge || !bridge.scopedData || typeof bridge.scopedData.set !== 'function') return;
    try {
      var drafts = {};
      S.tabs.forEach(function (t) {
        if (t.dirty && t.content != null && t.content.length <= DRAFT_LIMIT) drafts[t.path] = t.content;
      });
      await bridge.scopedData.set(STATE_KEY, {
        root: S.root,
        tabs: S.tabs.map(function (t) { return { path: t.path, pinned: !!t.pinned, preview: !!t.preview, cursorStart: t.cursorStart || 0, cursorEnd: t.cursorEnd || 0 }; }),
        drafts: drafts,
        active: S.active,
        expanded: Array.from(S.expanded).slice(0, 200),
        view: S.view,
        wrap: S.wrap,
        hideNoise: S.hideNoise,
        sidebarWidth: S.sidebarW,
        sidebarHidden: S.sidebarHidden,
        fontSize: S.fontSize,
        recent: S.recent.slice(0, 30),
        recentRoots: S.recentRoots.slice(0, 8)
      });
    } catch (e) { /* storage is best-effort */ }
  }

  /* ------------------------------------------------------------------ panels */
  function showPanel(name) {
    $('welcome').hidden = name !== 'welcome';
    $('editor-loading').hidden = name !== 'loading';
    $('media-panel').hidden = name !== 'media';
    $('info-panel').hidden = name !== 'info';
    $('code-scroll').hidden = name !== 'code';
    if (name === 'welcome') renderWelcome();
  }
  function setInfo(title, text) {
    $('info-title').textContent = title;
    $('info-text').textContent = text;
  }
  function renderWelcome() {
    var btn = $('welcome-open');
    var newBtn = $('welcome-new-file');
    var recent = $('welcome-recent');
    if (!filesApi) {
      $('welcome-title').textContent = 'ChatOSS bridge unavailable';
      $('welcome-sub').textContent = 'Plain IDE has to run inside ChatOSS to read and edit files on your computer.';
      $('welcome-hint').textContent = '';
      btn.hidden = true;
      newBtn.hidden = true;
      recent.hidden = true;
      return;
    }
    if (!S.root) {
      $('welcome-title').textContent = 'Plain IDE';
      $('welcome-sub').textContent = 'A focused, fast editor for your projects. Open a folder to browse, edit, and search — everything runs locally.';
      $('welcome-hint').textContent = '';
      btn.hidden = false;
      newBtn.hidden = true;
      renderRecent(recent, S.recentRoots, true);
      return;
    }
    $('welcome-title').textContent = 'No file open';
    $('welcome-sub').textContent = 'Pick a file in the Explorer, press the quick-open shortcut, or start a new file.';
    $('welcome-hint').textContent = 'Folder: ' + S.root;
    btn.hidden = true;
    newBtn.hidden = false;
    renderRecent(recent, S.recent.filter(function (p) { return p.indexOf(S.root) === 0; }), false);
  }
  function renderRecent(host, paths, roots) {
    if (!host) return;
    var list = (paths || []).slice(0, 6);
    if (!list.length) { host.hidden = true; host.replaceChildren(); return; }
    var frag = document.createDocumentFragment();
    var title = document.createElement('div');
    title.className = 'welcome-recent-title';
    title.textContent = roots ? 'Recent folders' : 'Recent files';
    frag.appendChild(title);
    list.forEach(function (p) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'recent-row';
      var nm = document.createElement('span');
      nm.className = 'recent-name';
      nm.textContent = baseName(p);
      var dir = document.createElement('span');
      dir.className = 'recent-path';
      dir.textContent = roots ? p : relPath(p);
      row.appendChild(nm);
      row.appendChild(dir);
      row.addEventListener('click', function () {
        if (roots) setRoot(p);
        else openFile(p, { preview: false, reveal: true });
      });
      frag.appendChild(row);
    });
    host.replaceChildren(frag);
    host.hidden = false;
  }
  function renderWelcomeKeys(isMac) {
    var k = isMac === false
      ? ['Ctrl+P', 'Ctrl+Shift+P', 'Ctrl+S', 'Ctrl+Shift+F', 'Ctrl+G', 'Ctrl+B']
      : ['\u2318P', '\u2318\u21E7P', '\u2318S', '\u2318\u21E7F', '\u2318G', '\u2318B'];
    var rows = [
      [k[0], 'Quick open a file'],
      [k[1], 'Open the command palette'],
      [k[2], 'Save the current file'],
      [k[3], 'Search across the project'],
      [k[4], 'Go to a line'],
      [k[5], 'Toggle the sidebar']
    ];
    $('welcome-keys').innerHTML = rows.map(function (r) {
      return '<div class="krow"><span class="kbd">' + esc(r[0]) + '</span><span>' + esc(r[1]) + '</span></div>';
    }).join('');
  }
  function showMedia(tab) {
    $('media-img').src = tab.dataUrl || '';
    $('media-img').alt = tab.name;
    $('media-meta').textContent = tab.name + (tab.size ? ' · ' + fmtBytes(tab.size) : '') + ' · image preview';
    showPanel('media');
  }

  /* ------------------------------------------------------------------- tree */
  function applyLayout() {
    $('sidebar').style.width = S.sidebarW + 'px';
    $('workbench').classList.toggle('sidebar-hidden', S.sidebarHidden);
  }

  function renderSideChrome() {
    $('view-explorer').hidden = S.view !== 'explorer';
    $('view-search').hidden = S.view !== 'search';
    $('ab-explorer').classList.toggle('is-active', S.view === 'explorer');
    $('ab-search').classList.toggle('is-active', S.view === 'search');
    $('explorer-noise').classList.toggle('is-active', S.hideNoise);
    $('btn-wrap').classList.toggle('is-active', S.wrap);
    var rootEl = $('tb-root');
    rootEl.textContent = S.root || 'No folder open';
    rootEl.title = S.root || '';
    var ide = $('ide');
    ide.style.setProperty('--myapp-editor-size', S.fontSize + 'px');
    ide.style.setProperty('--myapp-editor-leading', Math.round(S.fontSize * 1.6) + 'px');
    var tab = activeTab();
    $('btn-save').classList.toggle('is-dirty-save', !!(tab && tab.dirty));
    $('tb-mode').textContent = tab && tab.dirty ? 'Unsaved' : 'Editor';
    $('cc-label').textContent = S.root ? 'Search ' + baseName(S.root) + ' or run commands' : 'Search files or run commands';
    applyLayout();
  }

  async function ensureDir(path, refresh) {
    if (!filesApi) return false;
    if (!refresh && S.dirCache.has(path)) return true;
    try {
      var entries = await filesApi.listDir(path);
      S.dirCache.set(path, (entries || []).map(function (e) {
        return { name: e.name, isDir: !!e.isDir, size: typeof e.size === 'number' ? e.size : 0 };
      }));
      return true;
    } catch (err) {
      if (!S.dirCache.has(path)) S.dirCache.set(path, []);
      var msg = (err && (err.message || String(err))) || 'unknown error';
      toast('Could not read ' + baseName(path) + ' — ' + msg, 'error');
      return false;
    }
  }

  function sortEntries(list) {
    return list.slice().sort(function (a, b) {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }

  function buildRow(e, path, depth, isRoot) {
    var row = document.createElement('div');
    row.className = 'tree-row' + (e.isDir ? ' is-dir' : ' is-file') + (isRoot ? ' is-root' : '');
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-selected', 'false');
    row.tabIndex = -1;
    if (e.isDir) row.setAttribute('aria-expanded', S.expanded.has(path) ? 'true' : 'false');
    row.dataset.path = path;
    if (e.isDir) row.dataset.dir = '1'; else row.dataset.size = String(e.size || 0);
    row.title = path;
    row.style.setProperty('--depth', String(depth));

    var tw = document.createElement('span');
    tw.className = 'twist' + (e.isDir ? '' : ' twist-empty');
    if (e.isDir) {
      tw.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5" /></svg>';
    }
    row.appendChild(tw);

    if (!e.isDir) {
      var dot = document.createElement('span');
      dot.className = 'fdot ' + PlainHighlight.langDot(PlainHighlight.detectLang(e.name));
      row.appendChild(dot);
    }

    var nm = document.createElement('span');
    nm.className = 'tree-name';
    nm.textContent = e.name;
    row.appendChild(nm);

    if (e.isDir) row.classList.toggle('is-open', S.expanded.has(path));
    if (e.name.charAt(0) === '.') row.classList.add('is-dim');

    return row;
  }

  function appendDirRows(frag, dirPath, depth) {
    var entries = S.dirCache.get(dirPath);
    if (!entries) return;
    var list = entries.filter(function (e) {
      if (!S.hideNoise) return true;
      if (e.isDir) return !isNoiseDir(e.name);
      return !NOISE_FILES.has(e.name);
    });
    sortEntries(list).forEach(function (e) {
      var path = joinPath(dirPath, e.name);
      frag.appendChild(buildRow(e, path, depth, false));
      if (e.isDir && S.expanded.has(path) && S.dirCache.has(path)) {
        appendDirRows(frag, path, depth + 1);
      }
    });
  }

  function renderTree() {
    var tree = $('tree');
    var noRoot = $('no-root');
    if (!S.root) {
      tree.replaceChildren();
      noRoot.hidden = false;
      return;
    }
    noRoot.hidden = true;
    var frag = document.createDocumentFragment();
    var rootEntry = { name: baseName(S.root), isDir: true, size: 0 };
    frag.appendChild(buildRow(rootEntry, S.root, 0, true));
    if (S.expanded.has(S.root)) appendDirRows(frag, S.root, 1);
    tree.replaceChildren(frag);
    updateTreeActive();
  }

  function updateTreeActive() {
    var tree = $('tree');
    var prev = tree.querySelectorAll('.tree-row.is-active');
    for (var i = 0; i < prev.length; i++) { prev[i].classList.remove('is-active'); prev[i].setAttribute('aria-selected', 'false'); }
    if (!S.active) return;
    var row = tree.querySelector('.tree-row[data-path="' + cssQ(S.active) + '"]');
    if (row) { row.classList.add('is-active'); row.setAttribute('aria-selected', 'true'); }
  }

  async function toggleDir(path) {
    if (S.expanded.has(path)) {
      S.expanded.delete(path);
      renderTree();
    } else {
      S.expanded.add(path);
      await ensureDir(path);
      renderTree();
    }
    scheduleSave();
  }

  async function revealInExplorer(path) {
    if (!S.root || path.indexOf(S.root) !== 0) return;
    var parts = relPath(path).split(/[/\\]/).filter(Boolean);
    var cur = S.root;
    for (var i = 0; i < parts.length - 1; i++) {
      cur = joinPath(cur, parts[i]);
      if (!S.expanded.has(cur)) {
        S.expanded.add(cur);
        await ensureDir(cur);
      }
    }
    renderTree();
    var row = $('tree').querySelector('.tree-row[data-path="' + cssQ(path) + '"]');
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
      row.classList.add('flash');
      setTimeout(function () { row.classList.remove('flash'); }, 900);
    }
    scheduleSave();
  }

  async function refreshTree(announce) {
    if (!S.root || !filesApi) return;
    S.dirCache.clear();
    await ensureDir(S.root, true);
    var dirs = Array.from(S.expanded).filter(function (d) { return d !== S.root; });
    for (var i = 0; i < dirs.length; i++) {
      var ok = await ensureDir(dirs[i], true);
      if (!ok) S.expanded.delete(dirs[i]);
    }
    S.index = null;
    S.indexRoot = null;
    renderTree();
    if (announce) toast('Folder refreshed');
  }

  function collapseAll() {
    if (!S.root) return;
    S.expanded = new Set([S.root]);
    renderTree();
    scheduleSave();
  }

  function toggleNoise() {
    S.hideNoise = !S.hideNoise;
    S.index = null;
    S.indexRoot = null;
    renderSideChrome();
    renderTree();
    scheduleSave();
  }

  /* --------------------------------------------------------------- watcher */
  function startWatch(root) {
    stopWatch();
    if (!filesApi || typeof filesApi.watch !== 'function') return;
    var pending = [];
    try {
      var un = filesApi.watch(root, function (events) {
        pending = pending.concat(Array.isArray(events) ? events : (events ? [events] : []));
        clearTimeout(S.watchTimer);
        S.watchTimer = setTimeout(function () {
          var batch = pending;
          pending = [];
          refreshVisibleDirs().then(function () { handleWatchEvents(batch); });
        }, 700);
      });
      if (typeof un === 'function') S.watchUnsub = un;
      else if (un && typeof un.then === 'function') un.then(function (fn) { if (typeof fn === 'function') S.watchUnsub = fn; });
    } catch (e) { /* watching is optional */ }
  }
  async function handleWatchEvents(events) {
    if (!events || !events.length) return;
    S.index = null;
    S.indexRoot = null;
    var changed = new Set();
    events.forEach(function (e) { if (e && e.path) changed.add(e.path); });
    for (var i = 0; i < S.tabs.length; i++) {
      var tab = S.tabs[i];
      if (!changed.has(tab.path)) continue;
      if (tab.dirty || tab.saving || Date.now() < tab.suppressWatchUntil) {
        tab.external = true;
        renderTabs();
        renderStatus();
        if (tab.dirty) toast(tab.name + ' changed on disk. Save to overwrite it, or Revert File to reload.');
        continue;
      }
      tab.loaded = false;
      tab.error = null;
      tab._html = null;
      await loadTab(tab);
      if (S.active === tab.path) renderEditor(tab, null);
      else renderTabs();
    }
  }
  function stopWatch() {
    if (S.watchUnsub) {
      try { S.watchUnsub(); } catch (e) { /* ignore */ }
      S.watchUnsub = null;
    }
  }
  async function refreshVisibleDirs() {
    if (!S.root) return;
    var dirs = [S.root].concat(Array.from(S.expanded).filter(function (d) { return d !== S.root; }).slice(0, 40));
    for (var i = 0; i < dirs.length; i++) await ensureDir(dirs[i], true);
    renderTree();
  }

  /* ------------------------------------------------------------ folder open */
  async function setRoot(folder) {
    var dirty = S.tabs.filter(function (t) { return t.dirty; });
    if (dirty.length) {
      var choice = await showUnsavedDialog({ name: dirty.length === 1 ? dirty[0].name : dirty.length + ' files' }, 'Save unsaved changes before switching folders?');
      if (choice === 'cancel') return;
      if (choice === 'save') { var saved = await saveAllTabs(); if (!saved) return; }
    }
    stopWatch();
    S.root = folder.replace(/[/\\]+$/, '') || folder;
    S.recentRoots = [S.root].concat(S.recentRoots.filter(function (p) { return p !== S.root; })).slice(0, 8);
    S.dirCache.clear();
    S.expanded = new Set();
    S.tabs = [];
    S.active = null;
    S.curTab = null;
    S.index = null;
    S.indexRoot = null;
    S.indexTruncated = false;
    clearFind();
    var ok = await ensureDir(S.root);
    S.expanded.add(S.root);
    renderAll();
    showPanel('welcome');
    if (ok) startWatch(S.root);
    else toast('That folder could not be read.', 'error');
    scheduleSave();
  }

  async function openFolder() {
    if (!filesApi) { toast('File access is unavailable here.', 'error'); return; }
    var folder = null;
    try {
      folder = await filesApi.pickFolder();
    } catch (err) {
      toast('Open folder failed — ' + ((err && (err.message || err)) || 'permission denied'), 'error');
      return;
    }
    if (!folder) return;
    await setRoot(folder);
  }

  async function openFileDialog() {
    if (!filesApi || typeof filesApi.openDialog !== 'function') { toast('File access is unavailable here.', 'error'); return; }
    var path = null;
    try { path = await filesApi.openDialog({ multiple: false }); } catch (e) { path = null; }
    if (!path) return;
    if (Array.isArray(path)) path = path[0];
    if (path) openFile(path, { preview: false });
  }

  /* ------------------------------------------------------------------ tabs */
  function renderTabs() {
    var host = $('tabs');
    var frag = document.createDocumentFragment();
    S.tabs.forEach(function (t) {
      var tab = document.createElement('div');
      tab.className = 'tab' + (t.path === S.active ? ' is-active' : '') + (t.dirty ? ' is-dirty' : '') + (t.pinned ? ' is-pinned' : '');
      tab.dataset.path = t.path;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', t.path === S.active ? 'true' : 'false');
      tab.title = t.path + (t.dirty ? ' — unsaved changes' : '') + (t.external ? ' — changed on disk' : '');
      tab.addEventListener('click', function () { openFile(t.path, { preview: false }); });
      tab.addEventListener('dblclick', function () { togglePin(t.path); });
      tab.addEventListener('auxclick', function (e) { if (e.button === 1) { e.preventDefault(); closeTab(t.path); } });
      tab.addEventListener('contextmenu', function (e) { e.preventDefault(); e.stopPropagation(); showTabMenu(e.clientX, e.clientY, t.path); });

      var dot = document.createElement('span');
      dot.className = 'fdot ' + (t.kind === 'image' ? 'fd-img' : PlainHighlight.langDot(t.langKey || PlainHighlight.detectLang(t.name)));
      tab.appendChild(dot);

      var nm = document.createElement('span');
      nm.className = 'tab-name';
      nm.textContent = t.name;
      tab.appendChild(nm);

      var close = document.createElement('button');
      close.className = 'tab-close';
      close.type = 'button';
      close.title = t.dirty ? 'Unsaved changes — click to close' : 'Close';
      close.setAttribute('aria-label', 'Close ' + t.name);
      close.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" /></svg>';
      close.addEventListener('click', function (e) { e.stopPropagation(); closeTab(t.path); });
      tab.appendChild(close);

      frag.appendChild(tab);
    });
    host.replaceChildren(frag);

    var has = !!activeTab();
    var t = activeTab();
    $('btn-save').disabled = !has || !t || t.kind !== 'text' || !canEdit(t);
    $('btn-wrap').disabled = !has;
    $('btn-copy-path').disabled = !has;
    $('btn-copy-file').disabled = !has || (t.kind !== 'text');
  }

  function togglePin(path) {
    var t = getTab(path);
    if (!t) return;
    t.pinned = !t.pinned;
    if (t.pinned) t.preview = false;
    renderTabs();
    scheduleSave();
  }

  function renderBreadcrumbs() {
    var host = $('breadcrumbs');
    var tab = activeTab();
    if (!tab || !S.root) { host.hidden = true; host.replaceChildren(); return; }
    host.hidden = false;
    var parts = relPath(tab.path).split(/[/\\]/).filter(Boolean);
    var frag = document.createDocumentFragment();
    parts.forEach(function (p, i) {
      if (i > 0) {
        var sep = document.createElement('span');
        sep.className = 'cr-sep';
        sep.textContent = '\u203A';
        frag.appendChild(sep);
      }
      var el = document.createElement('span');
      el.className = 'crumb' + (i === parts.length - 1 ? ' is-file' : ' clickable');
      el.textContent = p;
      if (i < parts.length - 1) el.addEventListener('click', function () { revealInExplorer(tab.path); });
      frag.appendChild(el);
    });
    host.replaceChildren(frag);
  }

  function renderStatus() {
    var left = $('st-left'), right = $('st-right');
    var tab = activeTab();
    var l = [];
    l.push('<span class="st-item"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M1.8 3.2h4l1.4 1.6h7v8H1.8z" /></svg><span>' + esc(S.root ? baseName(S.root) : 'No folder') + '</span></span>');
    if (tab) l.push('<span class="st-item truncate">' + esc(relPath(tab.path)) + '</span>');
    left.innerHTML = l.join('');

    var r = [];
    if (tab) {
      if (tab.external) r.push('<span class="st-item st-warn">Changed on disk</span>');
      if (tab.saving) r.push('<span class="st-item">Saving…</span>');
      else if (tab.dirty) r.push('<span class="st-item st-dirty">Unsaved</span>');
      r.push('<span class="st-item">' + esc(PlainHighlight.langLabel(tab.langKey || (tab.kind === 'image' ? 'image' : 'text'))) + '</span>');
      if (tab.size) r.push('<span class="st-item">' + esc(fmtBytes(tab.size)) + '</span>');
      if (tab.kind === 'text' && tab.lineCount) r.push('<span class="st-item">' + tab.lineCount.toLocaleString() + ' lines</span>');
      r.push('<span class="st-item">' + (canEdit(tab) ? 'Editable' : 'Read-only') + '</span>');
      if (tab.kind === 'text') r.push('<span class="st-item">UTF-8</span>');
    }
    right.innerHTML = r.join('');
    document.title = (tab && tab.dirty ? '● ' : '') + (tab ? tab.name + ' — ' : '') + 'Plain IDE';
    renderSideChrome();
  }

  /* ----------------------------------------------------------- file loading */
  async function loadTab(tab) {
    if (!filesApi) { tab.error = 'File access is unavailable.'; tab.loaded = true; return false; }
    try {
      if (tab.kind === 'image') {
        var b64 = await filesApi.readFile(tab.path, { binary: true });
        if (typeof b64 === 'string') tab.dataUrl = 'data:' + (IMG_EXT[extOf(tab.name)] || 'image/png') + ';base64,' + b64;
        tab.loaded = true;
        return true;
      }
      if (tab.kind === 'binary') { tab.loaded = true; return true; }
      if (tab.size && tab.size > TEXT_HARD_LIMIT) { tab.tooLarge = true; tab.loaded = true; return true; }
      tab.tooLarge = false;
      var raw = await filesApi.readFile(tab.path);
      var rawText = String(raw == null ? '' : raw);
      tab.eol = rawText.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
      var text = rawText.replace(/\r\n?/g, '\n');
      if (/\u0000/.test(text.slice(0, 8192))) { tab.kind = 'binary'; tab.loaded = true; return true; }
      if (text.length > TEXT_HARD_LIMIT) {
        tab.tooLarge = true;
        tab.size = text.length;
        tab.content = null;
        tab.loaded = true;
        return true;
      }
      tab.content = text;
      tab.diskContent = text;
      tab.dirty = false;
      tab.external = false;
      tab.lineCount = countLines(text);
      if (!tab.size) tab.size = text.length;
      tab.langKey = tab.langKey || PlainHighlight.detectLang(tab.name);
      tab.loaded = true;
      return true;
    } catch (err) {
      tab.error = (err && (err.message || String(err))) || 'Unknown error';
      tab.loaded = true;
      return false;
    }
  }

  async function activate(path, opts) {
    var tab = getTab(path);
    if (!tab) return;
    S.active = tab.path;
    renderTabs();
    updateTreeActive();
    renderBreadcrumbs();
    renderStatus();
    var myToken = ++S.activateToken;
    if (!tab.loaded || tab.error) {
      showPanel('loading');
      $('editor-loading-text').textContent = 'Opening ' + tab.name + '\u2026';
      await loadTab(tab);
      if (myToken !== S.activateToken) return;
    }
    if (tab._draft != null && tab.kind === 'text') {
      if (tab.error) { tab.error = null; tab.diskContent = tab.diskContent == null ? '' : tab.diskContent; }
      tab.tooLarge = false;
      tab.content = String(tab._draft);
      tab.lineCount = countLines(tab.content);
      tab.dirty = tab.content !== tab.diskContent;
      tab._html = null;
      delete tab._draft;
    }
    renderEditor(tab, opts && opts.line);
    if (canEdit(tab)) {
      var ta = $('code-editor');
      if (ta && !ta.hidden) {
        try { ta.focus({ preventScroll: true }); } catch (e) { ta.focus(); }
      }
    }
  }

  async function openFile(path, opts) {
    if (!path) return;
    opts = opts || {};
    var tab = getTab(path);
    if (!tab) {
      if (opts.preview !== false) {
        var oldPreview = S.tabs.filter(function (t) { return t.preview && !t.dirty && !t.pinned && t.path !== path; })[0];
        if (oldPreview) S.tabs.splice(S.tabs.indexOf(oldPreview), 1);
      }
      tab = mkTab(path, opts.size);
      tab.preview = opts.preview !== false;
      S.tabs.push(tab);
    } else if (opts.preview === false) {
      tab.preview = false;
    }
    if (opts.preview === false) tab.preview = false;
    S.recent = [path].concat(S.recent.filter(function (p) { return p !== path; })).slice(0, 30);
    await activate(path, opts);
    if (opts.reveal) revealInExplorer(path);
    scheduleSave();
  }

  async function closeTab(path, force) {
    var idx = -1;
    for (var i = 0; i < S.tabs.length; i++) if (S.tabs[i].path === path) { idx = i; break; }
    if (idx < 0) return false;
    var tab = S.tabs[idx];
    if (tab.dirty && !force) {
      var choice = await showUnsavedDialog(tab);
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        var saved = await saveTab(tab);
        if (!saved) return false;
      }
    }
    var wasActive = S.active === path;
    S.tabs.splice(idx, 1);
    S.closedTabs.push({ path: tab.path, pinned: tab.pinned });
    if (S.closedTabs.length > 20) S.closedTabs.shift();
    if (wasActive) {
      var next = S.tabs[idx] || S.tabs[idx - 1] || null;
      S.active = next ? next.path : null;
      S.curTab = null;
      if (next) {
        activate(next.path, {});
      } else {
        renderTabs();
        updateTreeActive();
        renderBreadcrumbs();
        renderStatus();
        showPanel('welcome');
      }
    } else {
      renderTabs();
    }
    scheduleSave();
    return true;
  }

  async function closeTabs(paths) {
    for (var i = 0; i < paths.length; i++) {
      var ok = await closeTab(paths[i], false);
      if (!ok) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------ code render */
  function buildLines(tab) {
    var text = tab.content || '';
    if (text.length > HL_LIMIT) return text.split('\n').map(esc);
    return PlainHighlight.highlightLines(text, tab.langKey);
  }

  function renderEditor(tab, line) {
    if (S.curTab && S.curTab !== tab && S.curTab.kind === 'text' && !$('code-scroll').hidden) {
      S.curTab.scrollTop = $('code-scroll').scrollTop;
      S.curTab.scrollLeft = $('code-scroll').scrollLeft;
      var oldEditor = $('code-editor');
      if (oldEditor && !oldEditor.hidden) {
        S.curTab.cursorStart = oldEditor.selectionStart || 0;
        S.curTab.cursorEnd = oldEditor.selectionEnd || 0;
      }
    }
    S.curTab = tab;
    renderTabs();
    updateTreeActive();
    renderBreadcrumbs();
    renderStatus();

    if (tab.error) {
      setInfo('Couldn\u2019t open this file', tab.error);
      showPanel('info');
      return;
    }
    if (tab.tooLarge) {
      setInfo('File too large to display', tab.name + ' is ' + fmtBytes(tab.size) + '. Plain IDE shows text files up to 8 MB.');
      showPanel('info');
      return;
    }
    if (tab.kind === 'image') { showMedia(tab); return; }
    if (tab.kind === 'binary') {
      setInfo('Binary file', tab.name + (tab.size ? ' \u00B7 ' + fmtBytes(tab.size) : '') + ' \u2014 not text, so there is nothing to display.');
      showPanel('info');
      return;
    }
    renderCode(tab, line);
  }

  function appendLoadMore(tab, total) {
    var host = $('code-lines');
    var wrap = document.createElement('div');
    wrap.className = 'load-more';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm';
    btn.textContent = 'Load remaining ' + (total - tab._rendered).toLocaleString() + ' lines';
    btn.addEventListener('click', function () {
      wrap.remove();
      S.renderCap = Math.min(total, S.renderCap + RENDER_CAP_STEP);
      renderChunks(tab, S.renderToken, null, true);
    });
    wrap.appendChild(btn);
    host.appendChild(wrap);
  }

  async function renderChunks(tab, token, targetLine, preserveScroll) {
    var scroller = $('code-scroll');
    var host = $('code-lines');
    var html = tab._html || [];
    var total = html.length;
    var cap = Math.min(S.renderCap, total);
    var CHUNK = 900;
    var i = tab._rendered;
    var keepTop = scroller.scrollTop;
    var keepLeft = scroller.scrollLeft;
    var buf = [];
    while (i < cap) {
      if (token !== S.renderToken) return;
      buf.length = 0;
      var end = Math.min(i + CHUNK, cap);
      for (var k = i; k < end; k++) {
        buf.push('<div class="cl" data-line="' + (k + 1) + '"><span class="ln"></span><span class="lc">' + html[k] + '</span></div>');
      }
      host.insertAdjacentHTML('beforeend', buf.join(''));
      i = end;
      tab._rendered = i;
      syncEditorMetrics();
      if (i < cap) await nextFrame();
    }
    renderStatus();
    var existing = host.querySelector('.load-more');
    if (existing) existing.remove();
    if (total > tab._rendered) appendLoadMore(tab, total);
    if (preserveScroll) {
      scroller.scrollTop = keepTop;
      scroller.scrollLeft = keepLeft;
    } else {
      scroller.scrollTop = tab.scrollTop || 0;
      scroller.scrollLeft = tab.scrollLeft || 0;
    }
    syncEditorMetrics();
    if (targetLine) {
      var row = host.querySelector('.cl[data-line="' + targetLine + '"]');
      if (row) {
        goToLine(targetLine, 1, false);
        row.classList.add('cl-flag');
        setTimeout(function () { row.classList.remove('cl-flag'); }, 1800);
      } else if (tab._rendered < total) {
        S.renderCap = Math.min(total, tab._rendered + RENDER_CAP_STEP);
        var more = host.querySelector('.load-more');
        if (more) more.remove();
        await renderChunks(tab, token, targetLine, preserveScroll);
        return;
      }
    }
    if (!$('find-widget').hidden && $('find-input').value) runFind();
    updateCursorUI();
  }

  function renderCode(tab, targetLine, preserveEditor) {
    showPanel('code');
    var host = $('code-lines');
    tab._renderedLineCount = tab.lineCount;
    host.classList.toggle('wrap', !!S.wrap);
    if (!tab._html) tab._html = buildLines(tab);
    var previousRendered = tab._rendered || 0;
    tab._rendered = 0;
    S.renderCap = preserveEditor
      ? Math.max(RENDER_CAP_STEP, previousRendered)
      : Math.max(RENDER_CAP_STEP, targetLine ? targetLine + 100 : RENDER_CAP_STEP);
    host.replaceChildren();
    setupCodeEditor(tab, !!preserveEditor);
    var token = ++S.renderToken;
    renderChunks(tab, token, targetLine, !!preserveEditor);
  }

  function setupCodeEditor(tab, preserve) {
    var ta = $('code-editor');
    if (!ta) return;
    var editable = canEdit(tab);
    ta.hidden = !editable;
    if (!editable) {
      ta.value = '';
      ta.readOnly = true;
      return;
    }
    if (!preserve) {
      ta.value = tab.content || '';
      var cs = clamp(Number(tab.cursorStart) || 0, 0, ta.value.length);
      var ce = clamp(Number(tab.cursorEnd) || cs, cs, ta.value.length);
      try { ta.setSelectionRange(cs, ce); } catch (e) { /* ignore */ }
    }
    ta.readOnly = !canEdit(tab);
    ta.classList.toggle('wrap', !!S.wrap);
    ta.setAttribute('wrap', S.wrap ? 'soft' : 'off');
    ta.setAttribute('aria-label', canEdit(tab) ? 'Code editor — ' + tab.name : 'Read-only code view — ' + tab.name);
    syncEditorMetrics();
    updateCursorUI();
  }

  function syncEditorMetrics() {
    var ta = $('code-editor');
    var host = $('code-lines');
    var scroller = $('code-scroll');
    if (!ta || !host || !scroller || ta.hidden || scroller.hidden) return;
    var width = S.wrap ? scroller.clientWidth : Math.max(scroller.clientWidth, host.scrollWidth);
    var height = Math.max(scroller.clientHeight, host.scrollHeight);
    ta.style.width = Math.max(1, width) + 'px';
    ta.style.height = Math.max(1, height) + 'px';
    if (!S.wrap) ta.style.width = Math.max(width, ta.scrollWidth) + 'px';
    ta.style.height = Math.max(height, ta.scrollHeight) + 'px';
  }

  function refreshEditorHighlight(tab) {
    if (!tab || activeTab() !== tab || !tab.loaded || tab.kind !== 'text' || $('code-scroll').hidden) return;
    tab._html = null;
    renderCode(tab, null, true);
  }

  function updateCursorUI() {
    var ta = $('code-editor');
    var host = $('code-lines');
    if (!ta || !host || ta.hidden) return;
    var value = ta.value || '';
    var start = ta.selectionStart || 0;
    var end = ta.selectionEnd || 0;
    var lc = lineColAt(value, start);
    var rows = host.querySelectorAll('.cl-cursor');
    for (var i = 0; i < rows.length; i++) rows[i].classList.remove('cl-cursor');
    var row = host.querySelector('.cl[data-line="' + lc.line + '"]');
    if (row) row.classList.add('cl-cursor');
    if (end > start) {
      var lc2 = lineColAt(value, end);
      var chars = end - start;
      setSelStatus(lc.line === lc2.line
        ? 'Ln ' + lc.line + ', Col ' + lc.col + ' · ' + chars.toLocaleString() + ' selected'
        : 'Ln ' + lc.line + '–' + lc2.line + ' · ' + chars.toLocaleString() + ' selected');
    } else {
      setSelStatus('Ln ' + lc.line + ', Col ' + lc.col);
    }
  }

  function goToLine(line, col, focus) {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text') return;
    var max = Math.max(1, tab.lineCount || countLines(tab.content || ''));
    line = clamp(parseInt(line, 10) || 1, 1, max);
    col = Math.max(1, parseInt(col, 10) || 1);
    var ta = $('code-editor');
    if (ta && !ta.hidden && canEdit(tab)) {
      var pos = offsetAt(ta.value, line, col);
      if (focus !== false) ta.focus();
      ta.setSelectionRange(pos, pos);
    }
    var host = $('code-lines');
    var row = host.querySelector('.cl[data-line="' + line + '"]');
    if (row) row.scrollIntoView({ block: 'center' });
    updateCursorUI();
    setSelStatus('Ln ' + line + ', Col ' + col);
  }

  function updateCurrentLineFast(tab) {
    if (!tab || tab._renderedLineCount !== tab.lineCount) return;
    var ta = $('code-editor');
    var host = $('code-lines');
    if (!ta || !host) return;
    var pos = ta.selectionStart || 0;
    var lc = lineColAt(tab.content || '', pos);
    var row = host.querySelector('.cl[data-line="' + lc.line + '"]');
    if (!row) return;
    var start = (tab.content || '').lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
    var end = (tab.content || '').indexOf('\n', pos);
    if (end < 0) end = (tab.content || '').length;
    var lineText = (tab.content || '').slice(start, end);
    var html = '';
    if ((tab.content || '').length <= HL_LIMIT) {
      try { html = PlainHighlight.highlightLines(lineText, tab.langKey)[0] || ''; } catch (e) { html = esc(lineText); }
    } else html = esc(lineText);
    var cell = row.querySelector('.lc');
    if (cell) cell.innerHTML = html;
  }

  function onEditorInput() {
    var tab = activeTab();
    if (!tab || !canEdit(tab)) return;
    var ta = $('code-editor');
    tab.content = ta.value;
    tab.cursorStart = ta.selectionStart || 0;
    tab.cursorEnd = ta.selectionEnd || 0;
    tab.lineCount = countLines(tab.content);
    var wasDirty = tab.dirty;
    tab.dirty = tab.content !== tab.diskContent;
    if (tab.dirty) tab.preview = false;
    tab._html = null;
    tab.external = false;
    var structureChanged = tab._renderedLineCount !== tab.lineCount;
    if (!structureChanged) updateCurrentLineFast(tab);
    updateCursorUI();
    if (wasDirty !== tab.dirty) { renderTabs(); renderStatus(); }
    else renderStatus();
    scheduleSave();
    clearTimeout(S.editorRefreshTimer);
    if (structureChanged) refreshEditorHighlight(tab);
    else S.editorRefreshTimer = setTimeout(function () { refreshEditorHighlight(tab); }, 180);
  }

  /* --------------------------------------------------------------- saving */
  async function saveTab(tab) {
    if (!tab || tab.kind !== 'text' || tab.content == null) return false;
    if (!filesApi || typeof filesApi.writeFile !== 'function') {
      toast('Saving is unavailable here.', 'error');
      return false;
    }
    tab.saving = true;
    renderTabs();
    renderStatus();
    try {
      var output = tab.eol === '\r\n' ? tab.content.replace(/\n/g, '\r\n') : tab.content;
      await filesApi.writeFile(tab.path, output);
      tab.diskContent = tab.content;
      tab.dirty = false;
      tab.external = false;
      tab.size = output.length;
      tab.suppressWatchUntil = Date.now() + 1600;
      toast('Saved ' + tab.name);
      scheduleSave();
      return true;
    } catch (err) {
      toast('Could not save ' + tab.name + ' — ' + ((err && (err.message || err)) || 'permission denied'), 'error');
      return false;
    } finally {
      tab.saving = false;
      renderTabs();
      renderStatus();
    }
  }

  async function saveAllTabs() {
    var dirty = S.tabs.filter(function (t) { return t.dirty && t.kind === 'text'; });
    if (!dirty.length) { toast('No unsaved changes'); return true; }
    for (var i = 0; i < dirty.length; i++) {
      var ok = await saveTab(dirty[i]);
      if (!ok) return false;
    }
    return true;
  }

  async function saveActive(as) {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text' || tab.content == null) return false;
    if (!as) return saveTab(tab);
    if (!filesApi || typeof filesApi.saveDialog !== 'function') return false;
    var path = null;
    try {
      path = await filesApi.saveDialog({ defaultPath: tab.path });
    } catch (e) { path = null; }
    if (!path) return false;
    tab.path = path;
    tab.name = baseName(path);
    tab.langKey = PlainHighlight.detectLang(tab.name);
    tab.pinned = false;
    tab.preview = false;
    S.recent = [path].concat(S.recent.filter(function (p) { return p !== path; })).slice(0, 30);
    var ok = await saveTab(tab);
    if (ok && S.root && path.indexOf(S.root) === 0) refreshTree(false);
    renderTabs();
    renderBreadcrumbs();
    scheduleSave();
    return ok;
  }

  async function createNewFile() {
    if (!filesApi || typeof filesApi.saveDialog !== 'function') { toast('File access is unavailable here.', 'error'); return; }
    if (!S.root) { toast('Open a folder first.'); return; }
    var path = null;
    try {
      path = await filesApi.saveDialog({ defaultPath: joinPath(S.root, 'untitled.txt') });
    } catch (e) { path = null; }
    if (!path) return;
    var tab = mkTab(path, 0);
    try {
      await filesApi.writeFile(path, '');
      tab.loaded = true;
      tab.content = '';
      tab.diskContent = '';
      tab.lineCount = 1;
      tab.preview = false;
    } catch (err) {
      toast('Could not create file — ' + ((err && (err.message || err)) || 'permission denied'), 'error');
      return;
    }
    S.tabs = S.tabs.filter(function (t) { return t.path !== path; });
    S.tabs.push(tab);
    S.recent = [path].concat(S.recent.filter(function (p) { return p !== path; })).slice(0, 30);
    await ensureDir(S.root, true);
    renderTree();
    await activate(path, { preview: false });
    if (S.root && path.indexOf(S.root) === 0) await revealInExplorer(path);
    scheduleSave();
  }

  async function revertActive() {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text') return;
    if (tab.dirty) {
      var choice = await showUnsavedDialog(tab, 'Discard changes and reload this file from disk?');
      if (choice === 'cancel') return;
      if (choice === 'save') { await saveTab(tab); return; }
    }
    tab.loaded = false;
    tab.error = null;
    tab.content = null;
    tab.diskContent = null;
    tab._html = null;
    tab.scrollTop = 0;
    await loadTab(tab);
    renderEditor(tab, null);
    toast('Reloaded ' + tab.name);
    scheduleSave();
  }

  /* ------------------------------------------------------------- dialogs */
  var dialogResolve = null;
  function showUnsavedDialog(tab, message) {
    return new Promise(function (resolve) {
      if (dialogResolve) dialogResolve('cancel');
      dialogResolve = resolve;
      $('confirm-title').textContent = 'Unsaved changes';
      $('confirm-body').textContent = message || ('Do you want to save the changes you made to ' + tab.name + '? Your changes will be lost if you don’t save them.');
      $('confirm-save').textContent = message ? 'Save' : 'Save';
      $('confirm-overlay').hidden = false;
      setTimeout(function () { $('confirm-save').focus(); }, 0);
    });
  }
  function finishDialog(choice) {
    $('confirm-overlay').hidden = true;
    var resolve = dialogResolve;
    dialogResolve = null;
    if (resolve) resolve(choice);
  }

  /* ------------------------------------------------------------------- find */
  function nodeLine(node) {
    var el = node && node.nodeType === 3 ? node.parentElement : node;
    if (!el || !el.closest) return null;
    var cl = el.closest('.cl');
    return (cl && $('code-lines').contains(cl)) ? Number(cl.dataset.line) : null;
  }
  function setSelStatus(text) { $('st-sel').textContent = text || ''; }
  function updateSelectionStatus() {
    var ta = $('code-editor');
    if (ta && document.activeElement === ta) return;
    var sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { setSelStatus(''); return; }
    var a = nodeLine(sel.anchorNode), b = nodeLine(sel.focusNode);
    if (a == null || b == null) { setSelStatus(''); return; }
    var lo = Math.min(a, b), hi = Math.max(a, b);
    setSelStatus(lo === hi ? 'Ln ' + lo : 'Ln ' + lo + '\u2013' + hi + ' \u00B7 ' + (hi - lo + 1) + ' lines');
  }

  function clearFind() {
    var host = $('code-lines');
    var marks = host.querySelectorAll('mark.find-hit');
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i];
      var t = document.createTextNode(m.textContent);
      m.parentNode.replaceChild(t, m);
    }
    if (marks.length) host.normalize();
    S.find.marks = [];
    S.find.idx = -1;
  }

  function collectMarks(q, caseSensitive) {
    var host = $('code-lines');
    var marks = [];
    var walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    var needle = caseSensitive ? q : q.toLowerCase();
    if (!needle) return marks;
    for (var ni = 0; ni < nodes.length && marks.length < 5000; ni++) {
      var node = nodes[ni];
      var raw = node.nodeValue;
      if (!raw) continue;
      var hay = caseSensitive ? raw : raw.toLowerCase();
      var found = [];
      var from = 0;
      while (found.length < 400) {
        var at = hay.indexOf(needle, from);
        if (at < 0) break;
        found.push([at, at + needle.length]);
        from = at + needle.length;
      }
      if (!found.length) continue;
      var frag = document.createDocumentFragment();
      var pos = 0;
      for (var fi = 0; fi < found.length; fi++) {
        var a = found[fi][0], b = found[fi][1];
        if (a > pos) frag.appendChild(document.createTextNode(raw.slice(pos, a)));
        var mark = document.createElement('mark');
        mark.className = 'find-hit';
        mark.textContent = raw.slice(a, b);
        frag.appendChild(mark);
        marks.push(mark);
        pos = b;
      }
      if (pos < raw.length) frag.appendChild(document.createTextNode(raw.slice(pos)));
      var parent = node.parentNode;
      parent.replaceChild(frag, node);
      parent.normalize();
    }
    return marks;
  }

  function focusFindMark() {
    var marks = S.find.marks;
    if (!marks.length) return;
    for (var i = 0; i < marks.length; i++) marks[i].classList.toggle('current', i === S.find.idx);
    var cur = marks[S.find.idx];
    if (cur) cur.scrollIntoView({ block: 'center', inline: 'nearest' });
    $('find-count').textContent = (S.find.idx + 1) + '/' + marks.length;
  }

  function runFind() {
    clearFind();
    var q = $('find-input').value;
    var count = $('find-count');
    if (!q) { count.textContent = ''; return; }
    var marks = collectMarks(q, $('find-case').checked);
    S.find.marks = marks;
    S.find.idx = marks.length ? 0 : -1;
    if (!marks.length) { count.textContent = 'No results'; return; }
    focusFindMark();
  }

  function stepFind(delta) {
    var n = S.find.marks.length;
    if (!n) return;
    S.find.idx = ((S.find.idx + delta) % n + n) % n;
    focusFindMark();
  }

  function openFind(replace) {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text' || tab.content == null) { toast('Open a text file to search inside it.', 'error'); return; }
    $('find-widget').hidden = false;
    if (replace) setReplaceVisible(true);
    var input = $('find-input');
    input.focus();
    input.select();
    if (input.value) runFind();
  }
  function closeFind() {
    $('find-widget').hidden = true;
    clearFind();
    $('find-count').textContent = '';
  }
  function setReplaceVisible(show) {
    $('replace-input').hidden = !show;
    $('replace-one').hidden = !show;
    $('replace-all').hidden = !show;
    $('find-replace-toggle').classList.toggle('is-active', !!show);
    if (show) $('replace-input').focus();
  }
  function toggleReplace() { setReplaceVisible($('replace-input').hidden); }

  function rawFindNext(select) {
    var tab = activeTab();
    var ta = $('code-editor');
    if (!tab || !ta || !canEdit(tab)) return null;
    var q = $('find-input').value;
    if (!q) return null;
    var caseSensitive = $('find-case').checked;
    var hay = caseSensitive ? ta.value : ta.value.toLowerCase();
    var needle = caseSensitive ? q : q.toLowerCase();
    var from = Math.max(0, ta.selectionEnd || 0);
    var at = hay.indexOf(needle, from);
    if (at < 0) at = hay.indexOf(needle, 0);
    if (at < 0) return null;
    if (select) {
      ta.focus();
      ta.setSelectionRange(at, at + q.length);
      var row = $('code-lines').querySelector('.cl[data-line="' + lineColAt(ta.value, at).line + '"]');
      if (row) row.scrollIntoView({ block: 'center' });
      updateCursorUI();
    }
    return { start: at, end: at + q.length };
  }

  function replaceCurrent() {
    var tab = activeTab();
    var ta = $('code-editor');
    if (!tab || !ta || !canEdit(tab)) return;
    var q = $('find-input').value;
    if (!q) return;
    var sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    var caseSensitive = $('find-case').checked;
    var matches = caseSensitive ? sel === q : sel.toLowerCase() === q.toLowerCase();
    var found = matches ? { start: ta.selectionStart, end: ta.selectionEnd } : rawFindNext(true);
    if (!found) { toast('No matches'); return; }
    if (!matches) return;
    ta.setRangeText($('replace-input').value, found.start, found.end, 'end');
    onEditorInput();
    runFind();
    rawFindNext(true);
  }

  function replaceAll() {
    var tab = activeTab();
    var ta = $('code-editor');
    if (!tab || !ta || !canEdit(tab)) return;
    var q = $('find-input').value;
    if (!q) return;
    var caseSensitive = $('find-case').checked;
    var re = new RegExp(escapeRegExp(q), caseSensitive ? 'g' : 'gi');
    var matches = ta.value.match(re);
    if (!matches || !matches.length) { toast('No matches'); return; }
    ta.setRangeText(ta.value.replace(re, $('replace-input').value), 0, ta.value.length, 'end');
    onEditorInput();
    runFind();
    toast('Replaced ' + matches.length.toLocaleString() + ' occurrence' + (matches.length === 1 ? '' : 's'));
  }

  /* -------------------------------------------------------------- commands */
  function cmdKey(mac, other) { return S.isMac ? mac : other; }
  function commandList() {
    return [
      { id: 'quickOpen', label: 'Go to File…', detail: 'Quick open', key: cmdKey('\u2318P', 'Ctrl+P') },
      { id: 'openFolder', label: 'Open Folder…', detail: 'Workspace', key: '' },
      { id: 'openFile', label: 'Open File…', detail: 'File', key: cmdKey('\u2318O', 'Ctrl+O') },
      { id: 'newFile', label: 'New File…', detail: 'File', key: cmdKey('\u2318N', 'Ctrl+N') },
      { id: 'save', label: 'Save', detail: 'File', key: cmdKey('\u2318S', 'Ctrl+S') },
      { id: 'saveAll', label: 'Save All', detail: 'File', key: cmdKey('\u2325\u2318S', 'Ctrl+Alt+S') },
      { id: 'saveAs', label: 'Save As…', detail: 'File', key: cmdKey('\u21E7\u2318S', 'Ctrl+Shift+S') },
      { id: 'revert', label: 'Revert File', detail: 'File', key: '' },
      { id: 'closeEditor', label: 'Close Editor', detail: 'View', key: cmdKey('\u2318W', 'Ctrl+W') },
      { id: 'closeOthers', label: 'Close Other Editors', detail: 'View', key: '' },
      { id: 'closeSaved', label: 'Close Saved Editors', detail: 'View', key: '' },
      { id: 'closeAll', label: 'Close All Editors', detail: 'View', key: '' },
      { id: 'reopenClosed', label: 'Reopen Closed Editor', detail: 'View', key: cmdKey('\u21E7\u2318T', 'Ctrl+Shift+T') },
      { id: 'pinEditor', label: 'Pin / Unpin Editor', detail: 'View', key: '' },
      { id: 'nextTab', label: 'Next Editor', detail: 'View', key: 'Ctrl+Tab' },
      { id: 'prevTab', label: 'Previous Editor', detail: 'View', key: 'Ctrl+Shift+Tab' },
      { id: 'goToLine', label: 'Go to Line / Column…', detail: 'Go', key: cmdKey('\u2318G', 'Ctrl+G') },
      { id: 'find', label: 'Find in File', detail: 'Search', key: cmdKey('\u2318F', 'Ctrl+F') },
      { id: 'replace', label: 'Replace in File', detail: 'Search', key: cmdKey('\u2318H', 'Ctrl+H') },
      { id: 'findInFiles', label: 'Find in Files', detail: 'Search', key: cmdKey('\u21E7\u2318F', 'Ctrl+Shift+F') },
      { id: 'toggleComment', label: 'Toggle Line Comment', detail: 'Edit', key: cmdKey('\u2318/', 'Ctrl+/') },
      { id: 'toggleSidebar', label: 'Toggle Sidebar', detail: 'View', key: cmdKey('\u2318B', 'Ctrl+B') },
      { id: 'toggleWrap', label: 'Toggle Word Wrap', detail: 'View', key: cmdKey('\u2325Z', 'Alt+Z') },
      { id: 'fontInc', label: 'Increase Editor Font Size', detail: 'View', key: '' },
      { id: 'fontDec', label: 'Decrease Editor Font Size', detail: 'View', key: '' },
      { id: 'fontReset', label: 'Reset Editor Font Size', detail: 'View', key: '' },
      { id: 'refresh', label: 'Refresh Explorer', detail: 'Workspace', key: '' },
      { id: 'collapseAll', label: 'Collapse Folders in Explorer', detail: 'Workspace', key: '' },
      { id: 'toggleNoise', label: 'Toggle Hidden / Noise Files', detail: 'Workspace', key: '' },
      { id: 'copyPath', label: 'Copy File Path', detail: 'File', key: '' },
      { id: 'copyRelPath', label: 'Copy Relative File Path', detail: 'File', key: '' },
      { id: 'copyContents', label: 'Copy File Contents', detail: 'File', key: '' },
      { id: 'welcome', label: 'Show Welcome', detail: 'Help', key: '' }
    ];
  }

  function runCommand(id) {
    var t = activeTab();
    if (id === 'quickOpen') openQuickOpen('files');
    else if (id === 'openFolder') openFolder();
    else if (id === 'openFile') openFileDialog();
    else if (id === 'newFile') createNewFile();
    else if (id === 'save') saveActive(false);
    else if (id === 'saveAll') saveAllTabs();
    else if (id === 'saveAs') saveActive(true);
    else if (id === 'revert') revertActive();
    else if (id === 'closeEditor') { if (t) closeTab(t.path); }
    else if (id === 'closeOthers') closeTabs(S.tabs.filter(function (x) { return x.path !== S.active; }).map(function (x) { return x.path; }));
    else if (id === 'closeSaved') closeTabs(S.tabs.filter(function (x) { return !x.dirty; }).map(function (x) { return x.path; }));
    else if (id === 'closeAll') closeTabs(S.tabs.map(function (x) { return x.path; }));
    else if (id === 'reopenClosed') reopenClosedTab();
    else if (id === 'pinEditor') { if (t) togglePin(t.path); }
    else if (id === 'nextTab') cycleTab(1);
    else if (id === 'prevTab') cycleTab(-1);
    else if (id === 'goToLine') openGotoLine();
    else if (id === 'find') openFind(false);
    else if (id === 'replace') openFind(true);
    else if (id === 'findInFiles') { setView('search'); $('search-input').focus(); $('search-input').select(); }
    else if (id === 'toggleComment') toggleLineComment();
    else if (id === 'toggleSidebar') toggleSidebar();
    else if (id === 'toggleWrap') toggleWrap();
    else if (id === 'fontInc') setFontSize(S.fontSize + 0.5);
    else if (id === 'fontDec') setFontSize(S.fontSize - 0.5);
    else if (id === 'fontReset') setFontSize(12.5);
    else if (id === 'refresh') refreshTree(true);
    else if (id === 'collapseAll') collapseAll();
    else if (id === 'toggleNoise') toggleNoise();
    else if (id === 'copyPath') { if (t) copyText(t.path, 'Path copied'); }
    else if (id === 'copyRelPath') { if (t) copyText(relPath(t.path), 'Relative path copied'); }
    else if (id === 'copyContents') { if (t && t.kind === 'text' && t.content != null) copyText(t.content, 'File contents copied'); }
    else if (id === 'welcome') showPanel('welcome');
  }

  function cycleTab(delta) {
    if (S.tabs.length < 2) return;
    var idx = -1;
    for (var i = 0; i < S.tabs.length; i++) if (S.tabs[i].path === S.active) { idx = i; break; }
    var next = (idx + delta + S.tabs.length) % S.tabs.length;
    openFile(S.tabs[next].path, { preview: false });
  }

  function reopenClosedTab() {
    var last = S.closedTabs.pop();
    if (!last) { toast('No recently closed editor'); return; }
    openFile(last.path, { preview: false });
    var t = getTab(last.path);
    if (t) { t.pinned = !!last.pinned; t.preview = false; renderTabs(); }
  }

  function setFontSize(size) {
    S.fontSize = clamp(Math.round(size * 2) / 2, 9, 24);
    renderSideChrome();
    syncEditorMetrics();
    scheduleSave();
  }

  /* ---------------------------------------------------------- context menu */
  function showContextMenu(x, y, items) {
    var host = $('context-menu');
    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      if (item.sep) {
        var sep = document.createElement('div');
        sep.className = 'cm-sep';
        frag.appendChild(sep);
        return;
      }
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-item';
      btn.disabled = !!item.disabled;
      var label = document.createElement('span');
      label.textContent = item.label;
      btn.appendChild(label);
      if (item.key) {
        var key = document.createElement('span');
        key.className = 'cm-key';
        key.textContent = item.key;
        btn.appendChild(key);
      }
      btn.addEventListener('click', function () { hideContextMenu(); if (item.run) item.run(); });
      frag.appendChild(btn);
    });
    host.replaceChildren(frag);
    host.hidden = false;
    var w = host.offsetWidth, h = host.offsetHeight;
    host.style.left = clamp(x, 4, Math.max(4, window.innerWidth - w - 4)) + 'px';
    host.style.top = clamp(y, 4, Math.max(4, window.innerHeight - h - 4)) + 'px';
  }
  function hideContextMenu() { var host = $('context-menu'); if (host) host.hidden = true; }
  function showTabMenu(x, y, path) {
    var t = getTab(path);
    if (!t) return;
    showContextMenu(x, y, [
      { label: t.pinned ? 'Unpin Editor' : 'Pin Editor', run: function () { togglePin(path); } },
      { sep: true },
      { label: 'Close', key: cmdKey('\u2318W', 'Ctrl+W'), run: function () { closeTab(path); } },
      { label: 'Close Others', run: function () { closeTabs(S.tabs.filter(function (x) { return x.path !== path; }).map(function (x) { return x.path; })); } },
      { label: 'Close Saved', run: function () { closeTabs(S.tabs.filter(function (x) { return !x.dirty && x.path !== path; }).map(function (x) { return x.path; })); } },
      { label: 'Close All', run: function () { closeTabs(S.tabs.map(function (x) { return x.path; })); } },
      { sep: true },
      { label: 'Copy Path', run: function () { copyText(path, 'Path copied'); } },
      { label: 'Copy Relative Path', run: function () { copyText(relPath(path), 'Relative path copied'); } },
      { label: 'Reveal in Explorer', run: function () { setView('explorer'); revealInExplorer(path); } }
    ]);
  }

  /* -------------------------------------------------------------- quick open */
  function updateQoFoot() {
    var foot = $('qo-foot');
    var parts = [];
    if (S.qoMode === 'commands') {
      foot.textContent = 'Command Palette · Type to filter, Enter to run';
      return;
    }
    if (S.indexing) parts.push('Indexing\u2026 ' + (S.index ? S.index.length.toLocaleString() : '0') + ' files');
    else if (S.index) parts.push(S.index.length.toLocaleString() + ' files indexed' + (S.indexTruncated ? ' (capped)' : ''));
    else parts.push('Not indexed yet');
    parts.push('Enter to open \u00B7 Esc to close');
    foot.textContent = parts.join(' \u00B7 ');
  }

  async function buildIndex() {
    if (!filesApi || !S.root || S.indexing) return;
    if (S.index && S.indexRoot === S.root) return;
    S.indexing = true;
    S.indexRoot = S.root;
    S.index = [];
    S.indexTruncated = false;
    updateQoFoot();
    var queue = [S.root];
    var BATCH = 12;
    while (queue.length && S.index.length < INDEX_MAX) {
      if (S.indexRoot !== S.root) { S.indexing = false; return; }
      var batch = queue.splice(0, BATCH);
      var results = await Promise.all(batch.map(async function (d) {
        try { return { d: d, entries: await filesApi.listDir(d) }; }
        catch (e) { return { d: d, entries: [] }; }
      }));
      for (var ri = 0; ri < results.length; ri++) {
        var res = results[ri];
        for (var ei = 0; ei < res.entries.length; ei++) {
          var e = res.entries[ei];
          var path = joinPath(res.d, e.name);
          if (e.isDir) {
            if (e.name.charAt(0) !== '.' && !isNoiseDir(e.name)) queue.push(path);
          } else {
            var rel = relPath(path);
            S.index.push({ path: path, name: e.name, rel: rel, lrel: rel.toLowerCase(), lname: e.name.toLowerCase() });
            if (S.index.length >= INDEX_MAX) { S.indexTruncated = true; break; }
          }
        }
        if (S.index.length >= INDEX_MAX) { queue.length = 0; break; }
      }
      updateQoFoot();
      if (S.qoOpen) renderQuickList();
      await nextFrame();
    }
    S.index.sort(function (a, b) { return a.rel.localeCompare(b.rel); });
    S.indexing = false;
    updateQoFoot();
    if (S.qoOpen) renderQuickList();
  }

  function fuzzy(q, text) {
    var qi = 0, score = 0, pos = [], last = -2;
    for (var i = 0; i < text.length && qi < q.length; i++) {
      if (text.charAt(i) === q.charAt(qi)) {
        pos.push(i);
        score += (i === last + 1) ? 4 : 1;
        last = i;
        qi++;
      }
    }
    if (qi < q.length) return null;
    return { score: score - text.length * 0.02, pos: pos };
  }

  function highlightChars(text, positions) {
    if (!positions || !positions.length) return esc(text);
    var mark = new Set(positions);
    var out = '';
    for (var i = 0; i < text.length; i++) {
      out += mark.has(i) ? '<b>' + esc(text.charAt(i)) + '</b>' : esc(text.charAt(i));
    }
    return out;
  }

  function renderCommandList() {
    var host = $('qo-list');
    var q = $('qo-input').value.replace(/^>/, '').trim().toLowerCase();
    var all = commandList();
    var results = [];
    if (!q) {
      results = all.map(function (c) { return { c: c, score: 0 }; });
    } else {
      all.forEach(function (c) {
        var hay = (c.label + ' ' + c.detail).toLowerCase();
        var m = fuzzy(q, hay);
        if (m) results.push({ c: c, score: m.score + (c.label.toLowerCase().indexOf(q) >= 0 ? 20 : 0) });
      });
      results.sort(function (a, b) { return b.score - a.score; });
    }
    S.qoResults = results.map(function (r) { return r.c; });
    if (S.qoCursor >= S.qoResults.length) S.qoCursor = Math.max(0, S.qoResults.length - 1);
    var frag = document.createDocumentFragment();
    if (!S.qoResults.length) {
      var empty = document.createElement('div');
      empty.className = 'qo-empty';
      empty.textContent = 'No matching commands.';
      frag.appendChild(empty);
    } else {
      S.qoResults.forEach(function (c, i) {
        var row = document.createElement('div');
        row.className = 'qo-row' + (i === S.qoCursor ? ' is-sel' : '');
        row.dataset.index = String(i);
        var nm = document.createElement('span');
        nm.className = 'qo-name';
        var m = q ? fuzzy(q, c.label.toLowerCase()) : null;
        nm.innerHTML = m ? highlightChars(c.label, m.pos) : esc(c.label);
        var detail = document.createElement('span');
        detail.className = 'qo-dir command-detail';
        detail.textContent = c.detail;
        row.appendChild(nm);
        row.appendChild(detail);
        if (c.key) {
          var key = document.createElement('span');
          key.className = 'qo-shortcut';
          key.textContent = c.key;
          row.appendChild(key);
        }
        row.addEventListener('click', (function (cmd) { return function () { runQuickCommand(cmd); }; })(c));
        frag.appendChild(row);
      });
    }
    host.replaceChildren(frag);
    var sel = host.querySelector('.qo-row.is-sel');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
    updateQoFoot();
  }

  function runQuickCommand(cmd) {
    if (!cmd) return;
    closeQuickOpen();
    runCommand(cmd.id);
  }

  function renderQuickList() {
    if (S.qoMode === 'commands') { renderCommandList(); return; }
    var host = $('qo-list');
    var q = $('qo-input').value.trim().toLowerCase();
    var results = [];
    if (S.index) {
      if (!q) {
        var seen = new Set();
        S.recent.forEach(function (p) {
          for (var ri = 0; ri < S.index.length && results.length < 300; ri++) {
            if (S.index[ri].path === p && !seen.has(p)) { results.push({ e: S.index[ri] }); seen.add(p); break; }
          }
        });
        for (var ii = 0; ii < S.index.length && results.length < 300; ii++) {
          if (!seen.has(S.index[ii].path)) results.push({ e: S.index[ii] });
        }
      } else {
        for (var i = 0; i < S.index.length; i++) {
          var e = S.index[i];
          var m = fuzzy(q, e.lrel);
          if (!m) continue;
          var bonus = e.lname.indexOf(q) >= 0 ? 10 : 0;
          results.push({ e: e, score: m.score + bonus });
        }
        results.sort(function (a, b) { return b.score - a.score; });
        results = results.slice(0, 300);
      }
    }
    S.qoResults = results.map(function (r) { return r.e; });
    if (S.qoCursor >= S.qoResults.length) S.qoCursor = Math.max(0, S.qoResults.length - 1);

    var frag = document.createDocumentFragment();
    if (!filesApi) {
      var e0 = document.createElement('div');
      e0.className = 'qo-empty';
      e0.textContent = 'ChatOSS bridge unavailable.';
      frag.appendChild(e0);
    } else if (!S.index || (!S.index.length && !S.indexing)) {
      var e1 = document.createElement('div');
      e1.className = 'qo-empty';
      e1.textContent = S.indexing ? 'Indexing\u2026' : 'No files indexed yet.';
      frag.appendChild(e1);
    } else if (!S.qoResults.length) {
      var e2 = document.createElement('div');
      e2.className = 'qo-empty';
      e2.textContent = q ? 'No matching files.' : 'No files.';
      frag.appendChild(e2);
    } else {
      for (var ri = 0; ri < S.qoResults.length; ri++) {
        var entry = S.qoResults[ri];
        var row = document.createElement('div');
        row.className = 'qo-row' + (ri === S.qoCursor ? ' is-sel' : '');
        row.dataset.index = String(ri);
        var nmPos = q ? fuzzy(q, entry.lname) : null;
        var nameSpan = document.createElement('span');
        nameSpan.className = 'qo-name';
        nameSpan.innerHTML = nmPos ? highlightChars(entry.name, nmPos.pos) : esc(entry.name);
        var dir = entry.rel.slice(0, entry.rel.length - entry.name.length).replace(/[/\\]+$/, '');
        if (dir.length > 44) dir = '\u2026' + dir.slice(-44);
        var dirSpan = document.createElement('span');
        dirSpan.className = 'qo-dir';
        dirSpan.textContent = dir;
        row.appendChild(nameSpan);
        row.appendChild(dirSpan);
        row.addEventListener('click', (function (p) {
          return function () { openQuickPath(p); };
        })(entry.path));
        frag.appendChild(row);
      }
    }
    host.replaceChildren(frag);
    var sel = host.querySelector('.qo-row.is-sel');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
    updateQoFoot();
  }

  function moveQo(delta) {
    if (!S.qoResults.length) return;
    S.qoCursor = clamp(S.qoCursor + delta, 0, S.qoResults.length - 1);
    var rows = $('qo-list').querySelectorAll('.qo-row');
    for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('is-sel', i === S.qoCursor);
    if (rows[S.qoCursor]) rows[S.qoCursor].scrollIntoView({ block: 'nearest' });
  }

  function openQuickOpen(mode) {
    mode = mode || 'files';
    if (mode === 'files' && !S.root) { toast('Open a folder first.', 'error'); return; }
    S.qoOpen = true;
    S.qoMode = mode;
    S.qoCursor = 0;
    $('palette-overlay').hidden = false;
    var input = $('qo-input');
    input.value = mode === 'commands' ? '>' : '';
    input.placeholder = mode === 'commands' ? 'Type a command…' : 'Search files by name…';
    input.focus();
    renderQuickList();
    if (mode === 'files' && (!S.index || S.indexRoot !== S.root)) buildIndex();
  }
  function closeQuickOpen() {
    S.qoOpen = false;
    $('palette-overlay').hidden = true;
  }
  function openQuickPath(path) {
    closeQuickOpen();
    openFile(path, { reveal: true });
  }
  function openGotoLine() {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text') { toast('Open a text file first.'); return; }
    closeQuickOpen();
    var overlay = $('goto-overlay');
    var input = $('goto-input');
    var ta = $('code-editor');
    var lc = ta && !ta.hidden ? lineColAt(ta.value, ta.selectionStart || 0) : { line: 1 };
    input.value = String(lc.line);
    overlay.hidden = false;
    input.focus();
    input.select();
  }
  function closeGotoLine() { $('goto-overlay').hidden = true; }
  function submitGotoLine() {
    var raw = $('goto-input').value.trim();
    var m = /^(\d+)(?::(\d+))?$/.exec(raw);
    if (!m) { toast('Enter a line number, for example 42 or 42:8', 'error'); return; }
    closeGotoLine();
    goToLine(Number(m[1]), m[2] ? Number(m[2]) : 1, true);
  }

  /* --------------------------------------------------------- project search */
  function renderSearchResults(q, res) {
    var host = $('search-results');
    var meta = $('search-meta');
    var include = $('search-include').value;
    var matches = ((res && res.matches) || []).filter(function (m) { return matchesInclude(m.path, include); });
    if (!matches.length) {
      meta.textContent = 'No results for \u201C' + q + '\u201D';
      host.replaceChildren();
      return;
    }
    var groups = new Map();
    matches.forEach(function (m) {
      if (!groups.has(m.path)) groups.set(m.path, []);
      groups.get(m.path).push(m);
    });
    meta.textContent = matches.length.toLocaleString() + ' results in ' + groups.size + ' files' + (res.truncated ? ' \u00B7 capped at 500' : '');

    var frag = document.createDocumentFragment();
    groups.forEach(function (list, path) {
      var head = document.createElement('div');
      head.className = 'sr-file';
      var rel = relPath(path);
      var dir = rel.slice(0, Math.max(0, rel.length - baseName(path).length)).replace(/[/\\]+$/, '');
      head.innerHTML = '<span class="fdot ' + PlainHighlight.langDot(PlainHighlight.detectLang(baseName(path))) + '"></span><span class="sr-path truncate">' + esc(baseName(path)) + (dir ? '<span class="sr-dir">' + esc(dir) + '</span>' : '') + '</span><span class="sr-count">' + list.length + '</span>';
      head.title = path;
      frag.appendChild(head);
      list.forEach(function (m) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'sr-row';
        row.dataset.path = m.path;
        row.dataset.line = String(m.lineNumber);
        var ln = document.createElement('span');
        ln.className = 'sr-ln';
        ln.textContent = String(m.lineNumber);
        var text = document.createElement('span');
        text.className = 'sr-text';
        text.innerHTML = snippet(m.line || '', q, $('search-case').checked);
        row.appendChild(ln);
        row.appendChild(text);
        row.addEventListener('click', function () {
          openFile(m.path, { line: m.lineNumber, reveal: true, preview: false });
        });
        frag.appendChild(row);
        var before = (m.contextBefore || []).slice(-1)[0];
        var after = (m.contextAfter || [])[0];
        if (before) {
          var bc = document.createElement('span');
          bc.className = 'sr-context';
          bc.textContent = before;
          frag.appendChild(bc);
        }
        if (after) {
          var ac = document.createElement('span');
          ac.className = 'sr-context';
          ac.textContent = after;
          frag.appendChild(ac);
        }
      });
    });
    host.replaceChildren(frag);
  }

  function highlightQuery(text, q, caseSensitive) {
    if (!q) return esc(text);
    var hay = caseSensitive ? text : text.toLowerCase();
    var needle = caseSensitive ? q : q.toLowerCase();
    var out = '', from = 0, guard = 0;
    for (;;) {
      var at = hay.indexOf(needle, from);
      if (at < 0 || guard++ > 40) break;
      out += esc(text.slice(from, at)) + '<mark>' + esc(text.slice(at, at + needle.length)) + '</mark>';
      from = at + needle.length;
    }
    out += esc(text.slice(from));
    return out;
  }

  function snippet(line, q, caseSensitive) {
    var hay = caseSensitive ? line : line.toLowerCase();
    var needle = caseSensitive ? q : q.toLowerCase();
    var at = hay.indexOf(needle);
    var start = 0, end = line.length;
    if (line.length > 180) {
      if (at > 60) start = at - 60;
      end = Math.min(line.length, start + 180);
    }
    var text = line.slice(start, end);
    return (start > 0 ? '\u2026' : '') + highlightQuery(text, q, caseSensitive) + (end < line.length ? '\u2026' : '');
  }

  async function runProjectSearch() {
    var q = $('search-input').value;
    var meta = $('search-meta');
    var host = $('search-results');
    if (!S.root) { meta.textContent = 'Open a folder to search.'; host.replaceChildren(); return; }
    if (!q.trim()) { meta.textContent = ''; host.replaceChildren(); return; }
    if (!filesApi || typeof filesApi.search !== 'function') { meta.textContent = 'Search is unavailable.'; return; }
    var token = ++S.searchToken;
    meta.textContent = 'Searching\u2026';
    var res;
    try {
      res = await filesApi.search(q, { path: S.root, caseSensitive: $('search-case').checked, maxResults: 500, contextLines: 1 });
    } catch (err) {
      if (token !== S.searchToken) return;
      meta.textContent = 'Search failed \u2014 ' + ((err && (err.message || err)) || 'unknown error');
      host.replaceChildren();
      return;
    }
    if (token !== S.searchToken) return;
    renderSearchResults(q, res);
  }

  /* ------------------------------------------------------------------- copy */
  async function copyText(text, okMsg) {
    if (!bridge || !bridge.clipboard || typeof bridge.clipboard.writeText !== 'function') {
      toast('Clipboard is unavailable.', 'error');
      return;
    }
    try {
      await bridge.clipboard.writeText(text);
      toast(okMsg);
    } catch (e) {
      toast('Copy failed \u2014 the clipboard permission may be off.', 'error');
    }
  }

  function toggleWrap() {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text') return;
    S.wrap = !S.wrap;
    $('code-lines').classList.toggle('wrap', S.wrap);
    var ta = $('code-editor');
    ta.classList.toggle('wrap', S.wrap);
    ta.setAttribute('wrap', S.wrap ? 'soft' : 'off');
    renderSideChrome();
    syncEditorMetrics();
    scheduleSave();
  }

  /* -------------------------------------------------------------- view/keys */
  function setView(v, silent) {
    S.view = v === 'search' ? 'search' : 'explorer';
    if (!silent && S.sidebarHidden) S.sidebarHidden = false;
    renderSideChrome();
    if (S.view === 'search' && !silent) {
      $('search-input').focus();
    }
    scheduleSave();
  }

  function toggleSidebar() {
    S.sidebarHidden = !S.sidebarHidden;
    applyLayout();
    scheduleSave();
  }

  function autoPairKeydown(e) {
    var ta = $('code-editor');
    if (!ta || ta.readOnly || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
    var pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
    var closers = { ')': 1, ']': 1, '}': 1 };
    var value = ta.value;
    var start = ta.selectionStart, end = ta.selectionEnd;
    var key = e.key;
    if (pairs[key]) {
      if (start !== end) {
        e.preventDefault();
        var selected = value.slice(start, end);
        ta.setRangeText(key + selected + pairs[key], start, end, 'end');
        ta.setSelectionRange(start + 1, end + 1);
        onEditorInput();
        return true;
      }
      var next = value.charAt(end);
      if (next === key && (key === '"' || key === "'" || key === '`')) {
        e.preventDefault();
        ta.setSelectionRange(end + 1, end + 1);
        return true;
      }
      if ((key === '"' || key === "'" || key === '`') && /[A-Za-z0-9_]/.test(value.charAt(start - 1))) return false;
      if ((key === '(' || key === '[' || key === '{') && /[A-Za-z0-9_]/.test(next)) return false;
      e.preventDefault();
      ta.setRangeText(key + pairs[key], start, end, 'end');
      ta.setSelectionRange(start + 1, start + 1);
      onEditorInput();
      return true;
    }
    if (closers[key] && value.charAt(start) === key) {
      e.preventDefault();
      ta.setSelectionRange(start + 1, start + 1);
      return true;
    }
    if (key === 'Backspace' && start === end && start > 0) {
      var prev = value.charAt(start - 1);
      if (pairs[prev] && pairs[prev] === value.charAt(start)) {
        e.preventDefault();
        ta.setRangeText('', start - 1, start + 1, 'end');
        onEditorInput();
        return true;
      }
    }
    return false;
  }

  function indentSelection(outdent) {
    var ta = $('code-editor');
    if (!ta || ta.readOnly) return;
    var value = ta.value;
    var start = ta.selectionStart, end = ta.selectionEnd;
    if (start === end && !outdent) {
      ta.setRangeText('    ', start, end, 'end');
      onEditorInput();
      return;
    }
    var lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    var lineEnd = value.indexOf('\n', end);
    if (lineEnd < 0) lineEnd = value.length;
    var block = value.slice(lineStart, lineEnd);
    var lines = block.split('\n');
    var changes = [];
    var next = lines.map(function (line) {
      if (!outdent) { changes.push(4); return '    ' + line; }
      if (line.indexOf('    ') === 0) { changes.push(-4); return line.slice(4); }
      if (line.charAt(0) === '\t') { changes.push(-1); return line.slice(1); }
      var m = /^ {1,3}/.exec(line);
      if (m) { changes.push(-m[0].length); return line.slice(m[0].length); }
      changes.push(0);
      return line;
    });
    ta.setRangeText(next.join('\n'), lineStart, lineEnd, 'select');
    if (start === end) {
      var delta = changes[0] || 0;
      var pos = Math.max(lineStart, start + delta);
      ta.setSelectionRange(pos, pos);
    }
    onEditorInput();
  }

  function insertAutoNewline() {
    var ta = $('code-editor');
    if (!ta || ta.readOnly) return;
    var value = ta.value;
    var start = ta.selectionStart, end = ta.selectionEnd;
    var lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    var before = value.slice(lineStart, start);
    var indent = ( /^([\t ]*)/.exec(before) || ['', ''] )[1];
    var trimmed = before.replace(/\s+$/, '');
    var opens = /[\[{()]$/.test(trimmed);
    var extra = opens ? '    ' : '';
    var insert = '\n' + indent + extra;
    var closes = /^[\t ]*[\])}]/.test(value.slice(end));
    if (opens && closes) {
      ta.setRangeText(insert + '\n' + indent, start, end, 'end');
      var caret = start + insert.length;
      ta.setSelectionRange(caret, caret);
    } else {
      ta.setRangeText(insert, start, end, 'end');
    }
    onEditorInput();
  }

  function toggleLineComment() {
    var tab = activeTab();
    var ta = $('code-editor');
    if (!tab || !ta || ta.readOnly || !canEdit(tab)) return;
    var lang = tab.langKey || 'text';
    var slash = new Set(['javascript', 'typescript', 'java', 'c', 'csharp', 'rust', 'go', 'swift', 'dart', 'php']);
    var hash = new Set(['python', 'ruby', 'shell', 'yaml', 'toml']);
    var dash = new Set(['sql', 'lua']);
    var prefix = slash.has(lang) ? '//' : hash.has(lang) ? '#' : dash.has(lang) ? '--' : null;
    if (!prefix) { toast('Line comments are not configured for ' + PlainHighlight.langLabel(lang)); return; }
    var value = ta.value;
    var start = ta.selectionStart, end = ta.selectionEnd;
    var lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    var lineEnd = value.indexOf('\n', end);
    if (lineEnd < 0) lineEnd = value.length;
    var lines = value.slice(lineStart, lineEnd).split('\n');
    var nonEmpty = lines.filter(function (l) { return l.trim().length; });
    var allCommented = nonEmpty.length > 0 && nonEmpty.every(function (l) {
      var t = l.replace(/^[\t ]+/, '');
      return t === prefix || t.indexOf(prefix + ' ') === 0;
    });
    var next = lines.map(function (line) {
      if (!line.trim()) return line;
      var indent = (/^[\t ]*/.exec(line) || [''])[0];
      var rest = line.slice(indent.length);
      if (allCommented) return indent + rest.replace(new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' ?'), '');
      return indent + prefix + ' ' + rest;
    });
    ta.setRangeText(next.join('\n'), lineStart, lineEnd, 'select');
    onEditorInput();
  }

  function onKeydown(e) {
    var meta = e.metaKey || e.ctrlKey;
    var key = (e.key || '').toLowerCase();
    if (e.key === 'Escape') {
      if (!document.querySelector('#context-menu').hidden) { hideContextMenu(); return; }
      if (!$('confirm-overlay').hidden) { finishDialog('cancel'); return; }
      if (!$('goto-overlay').hidden) { closeGotoLine(); return; }
      if (!$('palette-overlay').hidden) { closeQuickOpen(); return; }
      if (!$('find-widget').hidden) { closeFind(); return; }
    }
    if (key === 'f1' || (meta && e.shiftKey && key === 'p')) { e.preventDefault(); openQuickOpen('commands'); return; }
    if (meta && e.shiftKey && key === 'f') { e.preventDefault(); setView('search'); var si = $('search-input'); si.focus(); si.select(); return; }
    if (meta && e.shiftKey && key === 'e') { e.preventDefault(); setView('explorer'); return; }
    if (meta && e.shiftKey && key === 's') { e.preventDefault(); saveActive(true); return; }
    if (meta && e.altKey && key === 's') { e.preventDefault(); saveAllTabs(); return; }
    if (meta && !e.shiftKey && key === 's') { e.preventDefault(); saveActive(false); return; }
    if (meta && !e.shiftKey && key === 'n') { e.preventDefault(); createNewFile(); return; }
    if (meta && !e.shiftKey && key === 'o') { e.preventDefault(); openFileDialog(); return; }
    if (meta && !e.shiftKey && key === 'w') { e.preventDefault(); var at = activeTab(); if (at) closeTab(at.path); return; }
    if (meta && e.shiftKey && key === 't') { e.preventDefault(); reopenClosedTab(); return; }
    if (meta && !e.shiftKey && key === 'p') { e.preventDefault(); openQuickOpen('files'); return; }
    if (meta && !e.shiftKey && key === 'g') { e.preventDefault(); openGotoLine(); return; }
    if (meta && !e.shiftKey && key === 'f') { e.preventDefault(); openFind(false); return; }
    if (meta && !e.shiftKey && key === 'h') { e.preventDefault(); openFind(true); return; }
    if (meta && !e.shiftKey && key === 'b') { e.preventDefault(); toggleSidebar(); return; }
    if (meta && key === '/') { e.preventDefault(); toggleLineComment(); return; }
    if (meta && e.key === 'Tab') { e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return; }
    if (e.altKey && !meta && !e.ctrlKey && e.code === 'KeyZ') { e.preventDefault(); toggleWrap(); return; }
  }

  /* ------------------------------------------------------------------- wire */
  function wire() {
    $('btn-open-folder').addEventListener('click', openFolder);
    $('welcome-open').addEventListener('click', openFolder);
    $('welcome-new-file').addEventListener('click', createNewFile);
    $('side-open-folder').addEventListener('click', openFolder);
    $('ab-open').addEventListener('click', openFolder);
    $('ab-command').addEventListener('click', function () { openQuickOpen('commands'); });
    $('btn-command-center').addEventListener('click', function () { openQuickOpen('files'); });

    $('ab-explorer').addEventListener('click', function () { setView('explorer'); });
    $('ab-search').addEventListener('click', function () { setView('search'); });

    $('explorer-new-file').addEventListener('click', createNewFile);
    $('explorer-refresh').addEventListener('click', function () { refreshTree(true); });
    $('explorer-collapse').addEventListener('click', collapseAll);
    $('explorer-noise').addEventListener('click', toggleNoise);

    $('btn-save').addEventListener('click', function () { saveActive(false); });
    $('btn-wrap').addEventListener('click', toggleWrap);
    $('btn-copy-path').addEventListener('click', function () {
      var t = activeTab();
      if (t) copyText(t.path, 'Path copied');
    });
    $('btn-copy-file').addEventListener('click', function () {
      var t = activeTab();
      if (t && t.kind === 'text' && t.content != null) copyText(t.content, 'File contents copied');
    });

    $('tree').addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.tree-row') : null;
      if (!row) return;
      var path = row.dataset.path;
      if (!path) return;
      if (row.dataset.dir) toggleDir(path);
      else openFile(path, { size: Number(row.dataset.size) || null });
    });
    $('tree').addEventListener('dblclick', function (e) {
      var row = e.target.closest ? e.target.closest('.tree-row') : null;
      if (!row || row.dataset.dir) return;
      var path = row.dataset.path;
      if (path) openFile(path, { preview: false, size: Number(row.dataset.size) || null });
    });
    $('tree').addEventListener('contextmenu', function (e) {
      var row = e.target.closest ? e.target.closest('.tree-row') : null;
      if (!row) return;
      e.preventDefault();
      e.stopPropagation();
      var path = row.dataset.path;
      showContextMenu(e.clientX, e.clientY, [
        { label: row.dataset.dir ? 'Open Folder in Explorer' : 'Open', run: function () { if (row.dataset.dir) toggleDir(path); else openFile(path, { preview: false }); } },
        { label: 'Copy Path', run: function () { copyText(path, 'Path copied'); } },
        { label: 'Copy Relative Path', run: function () { copyText(relPath(path), 'Relative path copied'); } },
        { label: 'Reveal Active File', disabled: !S.active, run: function () { if (S.active) revealInExplorer(S.active); } }
      ]);
    });

    $('tree').addEventListener('keydown', function (e) {
      var rows = Array.prototype.slice.call($('tree').querySelectorAll('.tree-row'));
      if (!rows.length) return;
      var idx = rows.indexOf(document.activeElement);
      if (idx < 0) idx = rows.indexOf($('tree').querySelector('.tree-row.is-active'));
      if (e.key === 'ArrowDown') { e.preventDefault(); rows[Math.min(rows.length - 1, idx + 1)].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); rows[Math.max(0, idx - 1)].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); rows[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); rows[rows.length - 1].focus(); }
      else if (e.key === 'ArrowRight' && idx >= 0) {
        e.preventDefault();
        var r = rows[idx], p = r.dataset.path;
        if (r.dataset.dir && !S.expanded.has(p)) toggleDir(p);
        else if (r.dataset.dir && rows[idx + 1]) rows[idx + 1].focus();
      } else if (e.key === 'ArrowLeft' && idx >= 0) {
        e.preventDefault();
        var row = rows[idx], path = row.dataset.path;
        if (row.dataset.dir && S.expanded.has(path)) toggleDir(path);
        else {
          var depth = Number(row.style.getPropertyValue('--depth')) || 0;
          for (var j = idx - 1; j >= 0; j--) {
            if ((Number(rows[j].style.getPropertyValue('--depth')) || 0) < depth) { rows[j].focus(); break; }
          }
        }
      } else if (e.key === 'Enter' && idx >= 0) {
        e.preventDefault();
        var el = rows[idx];
        if (el.dataset.dir) toggleDir(el.dataset.path);
        else openFile(el.dataset.path, { preview: false, size: Number(el.dataset.size) || null });
      }
    });

    var editor = $('code-editor');
    editor.addEventListener('input', onEditorInput);
    editor.addEventListener('compositionstart', function () { $('code-scroll').classList.add('is-composing'); });
    editor.addEventListener('compositionend', function () { $('code-scroll').classList.remove('is-composing'); });
    editor.addEventListener('keyup', updateCursorUI);
    editor.addEventListener('click', updateCursorUI);
    editor.addEventListener('select', updateCursorUI);
    editor.addEventListener('focus', updateCursorUI);
    editor.addEventListener('keydown', function (e) {
      if (e.isComposing) return;
      if (autoPairKeydown(e)) return;
      if (e.key === 'Tab') { e.preventDefault(); indentSelection(e.shiftKey); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); insertAutoNewline(); return; }
    });
    $('code-scroll').addEventListener('scroll', function () {
      var t = activeTab();
      if (t && t.kind === 'text') { t.scrollTop = this.scrollTop; t.scrollLeft = this.scrollLeft; }
    });
    window.addEventListener('resize', debounce(syncEditorMetrics, 80));

    $('code-lines').addEventListener('click', function (e) {
      var cl = e.target.closest ? e.target.closest('.cl') : null;
      if (!cl) return;
      var prev = $('code-lines').querySelectorAll('.cl-active');
      for (var i = 0; i < prev.length; i++) prev[i].classList.remove('cl-active');
      cl.classList.add('cl-active');
      setSelStatus('Ln ' + cl.dataset.line);
    });

    document.addEventListener('selectionchange', debounce(updateSelectionStatus, 150));

    $('search-input').addEventListener('input', debounce(runProjectSearch, 280));
    $('search-include').addEventListener('input', debounce(runProjectSearch, 280));
    $('search-case').addEventListener('change', function () { runProjectSearch(); });

    $('find-input').addEventListener('input', debounce(runFind, 140));
    $('find-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });
    $('find-case').addEventListener('change', function () { runFind(); });
    $('find-prev').addEventListener('click', function () { stepFind(-1); });
    $('find-next').addEventListener('click', function () { stepFind(1); });
    $('find-close').addEventListener('click', closeFind);
    $('find-replace-toggle').addEventListener('click', toggleReplace);
    $('replace-one').addEventListener('click', replaceCurrent);
    $('replace-all').addEventListener('click', replaceAll);
    $('replace-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); replaceCurrent(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });

    $('qo-input').addEventListener('input', function () {
      var wantsCommands = $('qo-input').value.charAt(0) === '>';
      var nextMode = wantsCommands ? 'commands' : 'files';
      if (nextMode !== S.qoMode) {
        S.qoMode = nextMode;
        $('qo-input').placeholder = nextMode === 'commands' ? 'Type a command…' : 'Search files by name…';
      }
      S.qoCursor = 0;
      clearTimeout(S.qoInputTimer);
      S.qoInputTimer = setTimeout(renderQuickList, 40);
    });
    $('qo-input').addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveQo(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveQo(-1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var r = S.qoResults[S.qoCursor];
        if (!r) return;
        if (S.qoMode === 'commands') runQuickCommand(r);
        else openQuickPath(r.path);
      } else if (e.key === 'Escape') { e.preventDefault(); closeQuickOpen(); }
    });
    $('palette-overlay').addEventListener('mousedown', function (e) {
      if (e.target === $('palette-overlay')) closeQuickOpen();
    });
    $('goto-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitGotoLine(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeGotoLine(); }
    });
    $('goto-overlay').addEventListener('mousedown', function (e) {
      if (e.target === $('goto-overlay')) closeGotoLine();
    });
    $('confirm-save').addEventListener('click', function () { finishDialog('save'); });
    $('confirm-discard').addEventListener('click', function () { finishDialog('discard'); });
    $('confirm-cancel').addEventListener('click', function () { finishDialog('cancel'); });
    $('confirm-x').addEventListener('click', function () { finishDialog('cancel'); });
    $('confirm-overlay').addEventListener('mousedown', function (e) {
      if (e.target === $('confirm-overlay')) finishDialog('cancel');
    });
    document.addEventListener('click', function (e) {
      var menu = $('context-menu');
      if (!menu.hidden && !(e.target.closest && e.target.closest('#context-menu'))) hideContextMenu();
    });

    var gutter = $('side-gutter');
    var dragging = false;
    gutter.addEventListener('pointerdown', function (e) {
      dragging = true;
      try { gutter.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      document.body.classList.add('col-resizing');
      e.preventDefault();
    });
    gutter.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var rect = $('sidebar').getBoundingClientRect();
      S.sidebarW = clamp(Math.round(e.clientX - rect.left), 170, 620);
      applyLayout();
    });
    gutter.addEventListener('pointerup', function () {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('col-resizing');
      scheduleSave();
    });

    document.addEventListener('keydown', onKeydown);
    window.addEventListener('pagehide', saveState);
    document.addEventListener('visibilitychange', function () { if (document.hidden) saveState(); });

    window.addEventListener('error', function (e) {
      toast('Unexpected error: ' + ((e && e.message) || 'unknown'), 'error');
    });
    window.addEventListener('unhandledrejection', function (e) {
      var r = e && e.reason;
      toast('Unexpected error: ' + ((r && (r.message || String(r))) || 'unknown'), 'error');
    });
  }

  /* ------------------------------------------------------------------- boot */
  function renderAll() {
    renderSideChrome();
    renderTree();
    renderTabs();
    renderBreadcrumbs();
    renderStatus();
    if (!S.active) showPanel('welcome');
  }

  async function boot() {
    wire();
    renderWelcomeKeys(true);
    if (bridge && bridge.platform && typeof bridge.platform.info === 'function') {
      try {
        var info = await bridge.platform.info();
        S.isMac = !info || info.os === 'macos';
        if (info && info.os && info.os !== 'macos') renderWelcomeKeys(false);
      } catch (e) { /* keep the mac labels */ }
    }

    if (!filesApi) {
      renderAll();
      showPanel('welcome');
      return;
    }

    var saved = null;
    try { saved = await bridge.scopedData.get(STATE_KEY); } catch (e) { saved = null; }
    if (saved && typeof saved === 'object') {
      if (typeof saved.root === 'string' && saved.root) S.root = saved.root.replace(/[/\\]+$/, '') || saved.root;
      S.wrap = !!saved.wrap;
      S.hideNoise = saved.hideNoise !== false;
      S.view = saved.view === 'search' ? 'search' : 'explorer';
      S.sidebarW = clamp(Number(saved.sidebarWidth) || 260, 170, 620);
      S.sidebarHidden = !!saved.sidebarHidden;
      S.fontSize = clamp(Number(saved.fontSize) || 12.5, 9, 24);
      if (Array.isArray(saved.recent)) S.recent = saved.recent.filter(function (p) { return typeof p === 'string'; }).slice(0, 30);
      if (Array.isArray(saved.recentRoots)) S.recentRoots = saved.recentRoots.filter(function (p) { return typeof p === 'string'; }).slice(0, 8);
      if (Array.isArray(saved.expanded)) S.expanded = new Set(saved.expanded.filter(function (p) { return typeof p === 'string'; }));
      if (Array.isArray(saved.tabs)) {
        S.tabs = saved.tabs.map(function (item) {
          var path = typeof item === 'string' ? item : (item && item.path);
          if (typeof path !== 'string') return null;
          var tab = mkTab(path);
          if (item && typeof item === 'object') {
            tab.pinned = !!item.pinned;
            tab.preview = item.preview !== false;
            tab.cursorStart = Number(item.cursorStart) || 0;
            tab.cursorEnd = Number(item.cursorEnd) || 0;
          }
          if (saved.drafts && typeof saved.drafts[path] === 'string') tab._draft = saved.drafts[path];
          return tab;
        }).filter(Boolean);
      }
      if (typeof saved.active === 'string' && getTab(saved.active)) S.active = saved.active;
      else S.active = S.tabs.length ? S.tabs[0].path : null;
    }

    renderAll();

    if (S.root) {
      var ok = await ensureDir(S.root);
      if (!ok) {
        S.root = null;
        S.tabs = [];
        S.active = null;
        S.expanded.clear();
        renderAll();
        showPanel('welcome');
        toast('Your last folder is no longer available \u2014 open it again to continue.', 'error');
        return;
      }
      S.expanded.add(S.root);
      var dirs = Array.from(S.expanded).filter(function (d) { return d !== S.root; }).sort(function (a, b) { return a.length - b.length; }).slice(0, 60);
      for (var i = 0; i < dirs.length; i++) {
        var dok = await ensureDir(dirs[i]);
        if (!dok) S.expanded.delete(dirs[i]);
      }
      startWatch(S.root);
      renderAll();
      if (S.active && getTab(S.active)) await activate(S.active, {});
      else showPanel('welcome');
    } else {
      showPanel('welcome');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
