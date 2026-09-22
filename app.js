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
    index: null,
    indexRoot: null,
    indexing: false,
    indexTruncated: false,
    qoOpen: false,
    qoResults: [],
    qoCursor: 0,
    searchToken: 0,
    activateToken: 0,
    renderToken: 0,
    renderCap: RENDER_CAP_STEP,
    find: { marks: [], idx: -1 },
    saveTimer: null,
    watchUnsub: null,
    watchTimer: null,
    searchTimer: null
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
      lineCount: 0,
      dataUrl: null,
      tooLarge: false,
      error: null,
      _html: null,
      _rendered: 0,
      scrollTop: 0,
      jumpLine: null
    };
  }

  /* ------------------------------------------------------------- persistence */
  function scheduleSave() {
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(saveState, 450);
  }
  function saveState() {
    if (!bridge || !bridge.scopedData) return;
    try {
      bridge.scopedData.set(STATE_KEY, {
        root: S.root,
        tabs: S.tabs.map(function (t) { return t.path; }),
        active: S.active,
        expanded: Array.from(S.expanded).slice(0, 200),
        view: S.view,
        wrap: S.wrap,
        hideNoise: S.hideNoise,
        sidebarWidth: S.sidebarW,
        sidebarHidden: S.sidebarHidden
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
    if (!filesApi) {
      $('welcome-title').textContent = 'ChatOSS bridge unavailable';
      $('welcome-sub').textContent = 'Plain IDE has to run inside ChatOSS to read files from your computer.';
      $('welcome-hint').textContent = '';
      btn.hidden = true;
      return;
    }
    if (!S.root) {
      $('welcome-title').textContent = 'Plain IDE';
      $('welcome-sub').textContent = 'Open a project folder and read its code. Everything here is read-only — Plain IDE never modifies your files.';
      $('welcome-hint').textContent = '';
      btn.hidden = false;
      return;
    }
    $('welcome-title').textContent = 'No file open';
    $('welcome-sub').textContent = 'Pick a file in the Explorer, or press the quick-open shortcut to jump straight to one.';
    $('welcome-hint').textContent = 'Folder: ' + S.root;
    btn.hidden = true;
  }
  function renderWelcomeKeys(isMac) {
    var k = isMac === false
      ? ['Ctrl+P', 'Ctrl+Shift+F', 'Ctrl+F', 'Ctrl+B', 'Alt+Z']
      : ['\u2318P', '\u2318\u21E7F', '\u2318F', '\u2318B', '\u2325Z'];
    var rows = [
      [k[0], 'Quick open a file'],
      [k[1], 'Search across the project'],
      [k[2], 'Find in the current file'],
      [k[3], 'Toggle the sidebar'],
      [k[4], 'Toggle word wrap']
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
    for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-active');
    if (!S.active) return;
    var row = tree.querySelector('.tree-row[data-path="' + cssQ(S.active) + '"]');
    if (row) row.classList.add('is-active');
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
    try {
      var un = filesApi.watch(root, function () {
        clearTimeout(S.watchTimer);
        S.watchTimer = setTimeout(function () { refreshVisibleDirs(); }, 700);
      });
      if (typeof un === 'function') S.watchUnsub = un;
      else if (un && typeof un.then === 'function') un.then(function (fn) { if (typeof fn === 'function') S.watchUnsub = fn; });
    } catch (e) { /* watching is optional */ }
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
  function setRoot(folder) {
    stopWatch();
    S.root = folder.replace(/[/\\]+$/, '') || folder;
    S.dirCache.clear();
    S.expanded = new Set();
    S.tabs = [];
    S.active = null;
    S.curTab = null;
    S.index = null;
    S.indexRoot = null;
    S.indexTruncated = false;
    clearFind();
    (async function () {
      var ok = await ensureDir(S.root);
      S.expanded.add(S.root);
      renderAll();
      showPanel('welcome');
      if (ok) {
        startWatch(S.root);
      } else {
        toast('That folder could not be read.', 'error');
      }
      scheduleSave();
    })();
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
    setRoot(folder);
  }

  /* ------------------------------------------------------------------ tabs */
  function renderTabs() {
    var host = $('tabs');
    var frag = document.createDocumentFragment();
    S.tabs.forEach(function (t) {
      var tab = document.createElement('div');
      tab.className = 'tab' + (t.path === S.active ? ' is-active' : '');
      tab.dataset.path = t.path;
      tab.title = t.path;
      tab.addEventListener('click', function () { openFile(t.path); });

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
      close.title = 'Close';
      close.setAttribute('aria-label', 'Close ' + t.name);
      close.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" /></svg>';
      close.addEventListener('click', function (e) { e.stopPropagation(); closeTab(t.path); });
      tab.appendChild(close);

      frag.appendChild(tab);
    });
    host.replaceChildren(frag);

    var has = !!activeTab();
    $('btn-wrap').disabled = !has;
    $('btn-copy-path').disabled = !has;
    $('btn-copy-file').disabled = !has || (activeTab().kind !== 'text');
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
    if (tab) l.push('<span class="st-item">' + esc(relPath(tab.path)) + '</span>');
    left.innerHTML = l.join('');

    var r = [];
    if (tab) {
      r.push('<span class="st-item">' + esc(PlainHighlight.langLabel(tab.langKey || (tab.kind === 'image' ? 'image' : 'text'))) + '</span>');
      if (tab.size) r.push('<span class="st-item">' + esc(fmtBytes(tab.size)) + '</span>');
      if (tab.kind === 'text' && tab.lineCount) r.push('<span class="st-item">' + tab.lineCount.toLocaleString() + ' lines</span>');
      r.push('<span class="st-item">Read-only</span>');
    } else if (S.root) {
      r.push('<span class="st-item">Read-only</span>');
    }
    right.innerHTML = r.join('');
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
      var raw = await filesApi.readFile(tab.path);
      var text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
      if (/\u0000/.test(text.slice(0, 8192))) { tab.kind = 'binary'; tab.loaded = true; return true; }
      tab.content = text;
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
    renderEditor(tab, opts && opts.line);
  }

  async function openFile(path, opts) {
    if (!path) return;
    opts = opts || {};
    var tab = getTab(path);
    if (!tab) {
      tab = mkTab(path, opts.size);
      S.tabs.push(tab);
    }
    await activate(path, opts);
    if (opts.reveal) revealInExplorer(path);
    scheduleSave();
  }

  function closeTab(path) {
    var idx = -1;
    for (var i = 0; i < S.tabs.length; i++) if (S.tabs[i].path === path) { idx = i; break; }
    if (idx < 0) return;
    var wasActive = S.active === path;
    S.tabs.splice(idx, 1);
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
      renderChunks(tab, S.renderToken, null);
    });
    wrap.appendChild(btn);
    host.appendChild(wrap);
  }

  async function renderChunks(tab, token, targetLine) {
    var scroller = $('code-scroll');
    var host = $('code-lines');
    var html = tab._html;
    var total = html.length;
    var cap = Math.min(S.renderCap, total);
    var CHUNK = 900;
    var i = tab._rendered;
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
      if (i < cap) await nextFrame();
    }
    renderStatus();
    var existing = host.querySelector('.load-more');
    if (existing) existing.remove();
    if (total > tab._rendered) appendLoadMore(tab, total);
    scroller.scrollTop = tab.scrollTop || 0;
    if (targetLine) {
      var row = host.querySelector('.cl[data-line="' + targetLine + '"]');
      if (row) {
        row.scrollIntoView({ block: 'center' });
        row.classList.add('cl-flag', 'cl-active');
        setTimeout(function () { row.classList.remove('cl-flag'); }, 1800);
        setSelStatus('Ln ' + targetLine);
      } else if (tab._rendered < total) {
        S.renderCap = Math.min(total, tab._rendered + RENDER_CAP_STEP);
        var more = host.querySelector('.load-more');
        if (more) more.remove();
        await renderChunks(tab, token, targetLine);
        return;
      }
    }
    if (!$('find-widget').hidden && $('find-input').value) runFind();
  }

  function renderCode(tab, targetLine) {
    showPanel('code');
    var host = $('code-lines');
    host.classList.toggle('wrap', !!S.wrap);
    if (!tab._html) tab._html = buildLines(tab);
    tab._rendered = 0;
    S.renderCap = RENDER_CAP_STEP;
    host.replaceChildren();
    var token = ++S.renderToken;
    renderChunks(tab, token, targetLine);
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

  function openFind() {
    var tab = activeTab();
    if (!tab || tab.kind !== 'text' || !tab.content) { toast('Open a text file to search inside it.', 'error'); return; }
    $('find-widget').hidden = false;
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

  /* -------------------------------------------------------------- quick open */
  function updateQoFoot() {
    var foot = $('qo-foot');
    var parts = [];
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

  function renderQuickList() {
    var host = $('qo-list');
    var q = $('qo-input').value.trim().toLowerCase();
    var results = [];
    if (S.index) {
      if (!q) {
        results = S.index.slice(0, 300).map(function (e) { return { e: e }; });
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

  function openQuickOpen() {
    if (!S.root) { toast('Open a folder first.', 'error'); return; }
    S.qoOpen = true;
    S.qoCursor = 0;
    $('palette-overlay').hidden = false;
    var input = $('qo-input');
    input.value = '';
    input.focus();
    renderQuickList();
    if (!S.index || S.indexRoot !== S.root) buildIndex();
  }
  function closeQuickOpen() {
    S.qoOpen = false;
    $('palette-overlay').hidden = true;
  }
  function openQuickPath(path) {
    closeQuickOpen();
    openFile(path, { reveal: true });
  }

  /* --------------------------------------------------------- project search */
  function renderSearchResults(q, res) {
    var host = $('search-results');
    var meta = $('search-meta');
    var matches = (res && res.matches) || [];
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
      head.innerHTML = '<span class="fdot ' + PlainHighlight.langDot(PlainHighlight.detectLang(baseName(path))) + '"></span><span class="truncate">' + esc(baseName(path)) + '</span><span class="sr-count">' + list.length + '</span>';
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
          openFile(m.path, { line: m.lineNumber, reveal: true });
        });
        frag.appendChild(row);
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
      res = await filesApi.search(q, { path: S.root, caseSensitive: $('search-case').checked, maxResults: 500 });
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
    renderSideChrome();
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

  function onKeydown(e) {
    var meta = e.metaKey || e.ctrlKey;
    var key = (e.key || '').toLowerCase();
    if (meta && e.shiftKey && key === 'f') { e.preventDefault(); setView('search'); var si = $('search-input'); si.focus(); si.select(); return; }
    if (meta && e.shiftKey && key === 'e') { e.preventDefault(); setView('explorer'); return; }
    if (meta && !e.shiftKey && key === 'p') { e.preventDefault(); openQuickOpen(); return; }
    if (meta && !e.shiftKey && key === 'f') { e.preventDefault(); openFind(); return; }
    if (meta && !e.shiftKey && key === 'b') { e.preventDefault(); toggleSidebar(); return; }
    if (e.altKey && !meta && !e.ctrlKey && e.code === 'KeyZ') { e.preventDefault(); toggleWrap(); return; }
    if (e.key === 'Escape') {
      if (!$('palette-overlay').hidden) { closeQuickOpen(); return; }
      if (!$('find-widget').hidden) { closeFind(); return; }
    }
  }

  /* ------------------------------------------------------------------- wire */
  function wire() {
    $('btn-open-folder').addEventListener('click', openFolder);
    $('welcome-open').addEventListener('click', openFolder);
    $('side-open-folder').addEventListener('click', openFolder);
    $('ab-open').addEventListener('click', openFolder);

    $('ab-explorer').addEventListener('click', function () { setView('explorer'); });
    $('ab-search').addEventListener('click', function () { setView('search'); });

    $('explorer-refresh').addEventListener('click', function () { refreshTree(true); });
    $('explorer-collapse').addEventListener('click', collapseAll);
    $('explorer-noise').addEventListener('click', toggleNoise);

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

    $('qo-input').addEventListener('input', debounce(function () { S.qoCursor = 0; renderQuickList(); }, 40));
    $('qo-input').addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveQo(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveQo(-1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var r = S.qoResults[S.qoCursor];
        if (r) openQuickPath(r.path);
      } else if (e.key === 'Escape') { e.preventDefault(); closeQuickOpen(); }
    });
    $('palette-overlay').addEventListener('mousedown', function (e) {
      if (e.target === $('palette-overlay')) closeQuickOpen();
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
      if (Array.isArray(saved.expanded)) S.expanded = new Set(saved.expanded.filter(function (p) { return typeof p === 'string'; }));
      if (Array.isArray(saved.tabs)) S.tabs = saved.tabs.filter(function (p) { return typeof p === 'string'; }).map(function (p) { return mkTab(p); });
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
