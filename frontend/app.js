// docs-browser frontend (PRD 5 to 8). Pure helpers live in lib.js (global DocsLib).
(function () {
  'use strict';

  var L = window.DocsLib;
  var ID_PREFIX = 'user-content-';
  var $ = function (sel) { return document.querySelector(sel); };
  var els = { tree: $('#tree'), preview: $('#preview'), banners: $('#banners'), treeBanners: $('#tree-banners') };

  var state = {
    missing: false,
    rendered: null, // { path, text } of the Markdown page on screen, or null (PRD 8.4)
    reuse: null,    // the rendered page the running live re-render may keep
    gitStates: {}, // listed path -> 'u' | 's' | 'n' from /api/status (PRD 7.3, 11)
    tree: [],
    treePaths: new Set(),
    treeDirs: new Set(),  // every folder path of the tree
    favs: new Set(),      // the favorites, read once per render
    truncated: false,
    current: null,
    token: 0,
    expanded: new Set(),
    expandedReady: false, // true once the saved folders were restored for this page
    rootKey: null,        // the served root's key from /api/version (keys the saved folders)
    tabs: [],      // [{ path, scroll }]
    active: -1,    // index into tabs, -1 when no file is open
    query: '',
    mode: 'names',
  };

  // ------------------------------------------------------------ Markdown renderer
  var md = window.markdownit({ html: false, linkify: false, typographer: false })
    .use(window.markdownitTaskLists, { enabled: false, label: false });

  // Each top-level block records its source lines as data-lines="start-end" (1-based, inclusive) for the
  // edit marks (PRD 7.4). markdown-it gives the 0-based, end-exclusive range in token.map.
  md.core.ruler.push('block_lines', function (s) {
    s.tokens.forEach(function (t) {
      if (t.level !== 0 || !t.map) return;
      t.attrSet('data-lines', (t.map[0] + 1) + '-' + t.map[1]);
    });
  });

  md.core.ruler.push('docs_links', function (s) {
    var env = s.env;
    s.tokens.forEach(function (block) {
      if (block.type !== 'inline' || !block.children) return;
      var kids = block.children;
      for (var i = 0; i < kids.length; i++) {
        var t = kids[i];
        if (t.type !== 'link_open') continue;
        var close = i + 1;
        while (close < kids.length && kids[close].type !== 'link_close') close++;
        var c = L.classifyLink(t.attrGet('href'), env.path, env.treePaths);
        if (c.kind === 'external') {
          t.attrSet('target', '_blank');
          t.attrSet('rel', 'noopener noreferrer');
        } else if (c.kind === 'internal') {
          t.attrSet('href', L.buildUrl(c.path, c.hash));
          t.attrSet('data-internal', c.path);
          t.attrSet('data-hash', c.hash || '');
        } else if (c.kind === 'anchor') {
          t.attrSet('href', '#' + encodeURIComponent(c.hash));
          t.attrSet('data-anchor', c.hash);
        } else if (c.kind === 'asset') {
          t.attrSet('href', '/files/' + L.encodePath(c.path));
          t.attrSet('target', '_blank');
          t.attrSet('rel', 'noopener noreferrer');
        } else {
          // inert scheme, outside the root, not whitelisted, not visible: plain text, no href
          t.tag = 'span';
          t.attrs = [['class', 'plain-link']];
          if (kids[close]) kids[close].tag = 'span';
        }
      }
    });
  });

  var defaultImage = md.renderer.rules.image;
  md.renderer.rules.image = function (tokens, idx, options, env, self) {
    var token = tokens[idx];
    var src = L.rewriteImageSrc(token.attrGet('src'), env.path);
    if (src === null) {
      return '<span class="blocked-image">' + md.utils.escapeHtml(token.content || '') + '</span>';
    }
    token.attrSet('src', src);
    return defaultImage(tokens, idx, options, env, self);
  };

  // The slug comes from the rendered text (not the Markdown source) and ids carry a prefix, as on
  // GitHub, so a heading such as "# Tree" cannot clobber an element of the page itself.
  function inlineText(inline) {
    var out = '';
    ((inline && inline.children) || []).forEach(function (c) {
      if (c.type === 'text' || c.type === 'code_inline') out += c.content;
      else if (c.type === 'softbreak') out += ' ';
    });
    return out;
  }

  md.renderer.rules.heading_open = function (tokens, idx, options, env, self) {
    tokens[idx].attrSet('id', ID_PREFIX + env.slugger(inlineText(tokens[idx + 1])));
    return self.renderToken(tokens, idx, options);
  };

  md.renderer.rules.fence = function (tokens, idx) {
    var token = tokens[idx];
    var lang = (token.info || '').trim().split(/\s+/)[0];
    // The line range (data-lines) goes on the outer element, which the edit marks look for.
    var lines = token.level === 0 && token.map ? ' data-lines="' + (token.map[0] + 1) + '-' + token.map[1] + '"' : '';
    if (lang === 'mermaid') {
      return '<div class="mermaid-block" data-source="' + md.utils.escapeHtml(token.content) + '"' + lines + '></div>\n';
    }
    var code = token.content;
    if (lang && window.hljs && window.hljs.getLanguage(lang)) {
      try {
        var out = window.hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        return '<pre' + lines + '><code class="hljs language-' + md.utils.escapeHtml(lang) + '">' + out + '</code></pre>\n';
      } catch (e) { /* fall through to plain text */ }
    }
    return '<pre' + lines + '><code>' + md.utils.escapeHtml(code) + '</code></pre>\n';
  };

  // Dark mode uses the Dracula palette for diagrams (light mode keeps Mermaid's default theme).
  var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  var THEME_KEY = 'docs-browser.theme';
  function effectiveDark() {
    var t = document.documentElement.dataset.theme;
    return t === 'dark' || (t !== 'light' && darkQuery.matches);
  }
  // `choice` is 'light', 'dark' or null (follow the system).
  function applyTheme(choice, save) {
    if (choice === 'light' || choice === 'dark') document.documentElement.dataset.theme = choice;
    else delete document.documentElement.dataset.theme;
    var hl = { light: document.getElementById('hl-light'), dark: document.getElementById('hl-dark') };
    if (choice) { hl.light.media = choice === 'light' ? 'all' : 'not all'; hl.dark.media = choice === 'dark' ? 'all' : 'not all'; }
    else { hl.light.media = '(prefers-color-scheme: light)'; hl.dark.media = '(prefers-color-scheme: dark)'; }
    var btn = document.getElementById('theme-toggle');
    if (btn) {
      btn.textContent = effectiveDark() ? '\u263E' : '\u2606'.replace('\u2606', '\u263C');
      btn.title = effectiveDark() ? 'Dark theme: switch to light' : 'Light theme: switch to dark';
      btn.setAttribute('aria-pressed', String(effectiveDark()));
    }
    if (save) { try { if (choice) localStorage.setItem(THEME_KEY, choice); else localStorage.removeItem(THEME_KEY); } catch (e) { /* storage may be off */ } }
  }
  (function () { var t = null; try { t = localStorage.getItem(THEME_KEY); } catch (e) { /* storage may be off */ } applyTheme(t === 'light' || t === 'dark' ? t : null, false); })();
  function initMermaid() {
    if (!window.mermaid) return;
    var cfg = { startOnLoad: false, securityLevel: 'strict' };
    if (effectiveDark()) {
      cfg.theme = 'base';
      cfg.themeVariables = {
        darkMode: true, background: '#282a36', fontFamily: 'inherit',
        primaryColor: '#44475a', primaryTextColor: '#f8f8f2', primaryBorderColor: '#bd93f9',
        secondaryColor: '#6272a4', secondaryTextColor: '#f8f8f2', secondaryBorderColor: '#8be9fd',
        tertiaryColor: '#21222c', tertiaryTextColor: '#f8f8f2', tertiaryBorderColor: '#6272a4',
        lineColor: '#8be9fd', textColor: '#f8f8f2', mainBkg: '#44475a', nodeBorder: '#bd93f9',
        clusterBkg: '#21222c', clusterBorder: '#6272a4', titleColor: '#ff79c6',
        edgeLabelBackground: '#282a36', noteBkgColor: '#44475a', noteTextColor: '#f8f8f2',
        noteBorderColor: '#f1fa8c', actorBkg: '#44475a', actorBorder: '#bd93f9', actorTextColor: '#f8f8f2',
        actorLineColor: '#6272a4', signalColor: '#f8f8f2', signalTextColor: '#f8f8f2',
        labelBoxBkgColor: '#44475a', labelBoxBorderColor: '#bd93f9', labelTextColor: '#f8f8f2',
        loopTextColor: '#f8f8f2', activationBkgColor: '#6272a4', sequenceNumberColor: '#282a36'
      };
    }
    window.mermaid.initialize(cfg);
  }
  initMermaid();
  var themeChange = function () { initMermaid(); if (state.current && !/\.html?$/i.test(state.current)) reloadCurrent(); };
  function switchTheme(choice, save) { applyTheme(choice, save); themeChange(); }
  if (darkQuery.addEventListener) darkQuery.addEventListener('change', function () { if (!document.documentElement.dataset.theme) { applyTheme(null, false); themeChange(); } });
  document.getElementById('theme-toggle').addEventListener('click', function () { switchTheme(effectiveDark() ? 'light' : 'dark', true); });

  // ------------------------------------------------------------ icons
  // Line icons drawn with currentColor, so they follow the theme. Expand all: two chevrons pointing away
  // from each other. Collapse all: a framed box with a minus, in front of a second frame.
  var SVG_OPEN = '<svg class="icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
  var ICON_EXPAND = SVG_OPEN + '<path d="M4.5 5.5 8 2l3.5 3.5"/><path d="M4.5 10.5 8 14l3.5-3.5"/></svg>';
  var ICON_COLLAPSE = SVG_OPEN + '<path d="M5.5 3.5h7a1 1 0 0 1 1 1v7"/><rect x="2.5" y="5.5" width="8" height="8" rx="1"/><path d="M4.5 9.5h4"/></svg>';
  $('#expand-all').innerHTML = ICON_EXPAND;
  $('#collapse-all').innerHTML = ICON_COLLAPSE;

  // ------------------------------------------------------------ small DOM helpers
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  function banner(text, target) {
    var div = document.createElement('div');
    div.className = 'banner';
    div.setAttribute('role', 'status');
    div.textContent = text;
    (target || els.banners).appendChild(div);
  }

  function showState(text) {
    state.rendered = null;
    clear(els.preview);
    var div = document.createElement('div');
    div.className = 'state';
    div.textContent = text;
    els.preview.appendChild(div);
  }

  function setReady() { document.body.dataset.state = 'ready'; }

  // ------------------------------------------------------------ favorites
  // A file or a folder can be starred. The list is kept per served root in localStorage (key
  // docs-browser.favorites.<rootKey>), as an array of paths in the order they were starred.
  var FAV_PREFIX = 'docs-browser.favorites.';
  function favKey() { return state.rootKey ? FAV_PREFIX + state.rootKey : null; }
  function readFavorites() {
    try {
      var key = favKey();
      var raw = key ? JSON.parse(localStorage.getItem(key) || '[]') : [];
      if (!Array.isArray(raw)) return [];
      return raw.filter(function (x, i) { return typeof x === 'string' && x !== '' && raw.indexOf(x) === i; });
    } catch (e) { return []; }
  }
  function saveFavorites(list) {
    var key = favKey();
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(list)); } catch (e) { /* storage may be off */ }
  }
  function setStar(btn, on) {
    var p = btn.dataset.fav;
    btn.textContent = on ? '★' : '☆';
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? 'Remove from favorites' : 'Add to favorites';
    btn.setAttribute('aria-label', (on ? 'Remove from favorites: ' : 'Add to favorites: ') + p);
  }
  function starButton(path) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fav-btn';
    btn.dataset.fav = path;
    btn.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation(); // a star inside a link or a folder summary does neither
      toggleFavorite(path);
    });
    setStar(btn, state.favs.has(path));
    return btn;
  }
  function toggleFavorite(path) {
    var list = readFavorites();
    var i = list.indexOf(path);
    if (i === -1) list.push(path); else list.splice(i, 1);
    saveFavorites(list);
    state.favs = new Set(list);
    Array.prototype.forEach.call(els.tree.querySelectorAll('.fav-btn'), function (b) {
      if (b.dataset.fav === path) setStar(b, state.favs.has(path));
    });
    renderFavorites();
  }
  // Lists the favorites that still exist in the tree, in the order they were starred.
  function renderFavorites() {
    var box = $('#favorites'), ul = $('#fav-list');
    clear(ul);
    var shown = readFavorites().filter(function (p) { return state.treePaths.has(p) || state.treeDirs.has(p); });
    box.hidden = shown.length === 0;
    shown.forEach(function (p) {
      var isDir = !state.treePaths.has(p);
      var name = p.split('/').pop() + (isDir ? '/' : '');
      var li = document.createElement('li');
      var target;
      if (isDir) {
        target = document.createElement('button');
        target.type = 'button';
        target.className = 'fav-folder';
        target.addEventListener('click', function () { revealFolder(p); });
      } else {
        target = document.createElement('a');
        target.href = L.buildUrl(p, '');
        target.dataset.path = p;
        target.appendChild(makeBadge(name));
      }
      target.title = p;
      target.appendChild(document.createTextNode(name));
      li.appendChild(target);
      li.appendChild(starButton(p));
      ul.appendChild(li);
    });
  }
  // Opens every folder on the way to `dir` and the folder itself, then brings it into view.
  function revealFolder(dir) {
    L.ancestors(dir + '/_').forEach(function (d) { state.expanded.add(d); });
    renderTree();
    var d = els.tree.querySelector('details[data-dir="' + CSS.escape(dir) + '"]');
    if (d) { d.scrollIntoView({ block: 'nearest' }); }
  }

  // ------------------------------------------------------------ tree
  function renderTree() {
    clear(els.tree);
    state.favs = new Set(readFavorites());
    if (state.mode === 'names' && L.queryTokens(state.query).length) { renderFuzzy(); markSelected(false); renderFavorites(); return; }
    els.tree.appendChild(buildList(state.tree, ''));
    markSelected(false); // a re-render must not re-open a folder the user closed
    saveExpanded();
    renderFavorites();
  }

  // The type icon of a file: an SVG in the type's colour; its name is the tooltip.
  function makeBadge(path) {
    var b = L.badgeFor(path);
    var img = document.createElement('img');
    img.className = 'badge ' + b.cls;
    img.src = b.src;
    img.alt = '';
    img.title = b.label;
    img.width = 14;
    img.height = 14;
    return img;
  }

  var FUZZY_LIMIT = 200;

  // The spans of a fuzzy result's path: the folder muted, the matched letters in a mark.
  function fuzzyLabel(r) {
    var cut = r.path.lastIndexOf('/') + 1;
    var hit = {};
    r.pos.forEach(function (x) { hit[x] = true; });
    var spans = [];
    [['fz-dir', 0, cut], ['fz-name', cut, r.path.length]].forEach(function (part) {
      if (part[1] === part[2]) return;
      var span = document.createElement('span');
      span.className = part[0];
      var i = part[1];
      while (i < part[2]) {
        var on = !!hit[i];
        var j = i;
        while (j < part[2] && !!hit[j] === on) j++;
        var chunk = r.path.slice(i, j);
        if (on) { var m = document.createElement('mark'); m.textContent = chunk; span.appendChild(m); }
        else span.appendChild(document.createTextNode(chunk));
        i = j;
      }
      spans.push(span);
    });
    return spans;
  }

  // Matches as a flat list, best first: the full path with the matched letters marked.
  function renderFuzzy() {
    var res = L.fuzzyFiles(state.tree, state.query);
    if (!res.length) {
      var none = document.createElement('div');
      none.className = 'tree-empty';
      none.textContent = 'No file name matches';
      els.tree.appendChild(none);
      return;
    }
    var ul = document.createElement('ul');
    ul.className = 'fuzzy-list';
    res.slice(0, FUZZY_LIMIT).forEach(function (r) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = L.buildUrl(r.path, '');
      a.dataset.path = r.path;
      a.title = r.path;
      a.appendChild(makeBadge(r.path));
      fuzzyLabel(r).forEach(function (span) { a.appendChild(span); });
      li.appendChild(a);
      ul.appendChild(li);
    });
    els.tree.appendChild(ul);
    if (res.length > FUZZY_LIMIT) {
      var more = document.createElement('div');
      more.className = 'tree-empty';
      more.textContent = (res.length - FUZZY_LIMIT) + ' more matches; type more letters to narrow';
      els.tree.appendChild(more);
    }
  }

  function buildList(entries, prefix) {
    var ul = document.createElement('ul');
    entries.forEach(function (e) {
      var li = document.createElement('li');
      if (e.type === 'directory') {
        var dirPath = prefix ? prefix + '/' + e.name : e.name;
        var details = document.createElement('details');
        details.dataset.dir = dirPath;
        if (state.expanded.has(dirPath)) details.open = true;
        // A folder's children are built only when it opens (once), so a collapsed tree costs one level per open folder.
        var built = false;
        function fillChildren() {
          if (built) return;
          built = true;
          details.appendChild(buildList(e.children || [], dirPath));
        }
        details.addEventListener('toggle', function () {
          // Rendering opens the folders already in state.expanded, and each open fires a toggle event.
          // Those echoes change nothing, so they are skipped and do not trigger a save.
          if (details.open === state.expanded.has(dirPath)) return;
          if (details.open) { state.expanded.add(dirPath); fillChildren(); } else state.expanded.delete(dirPath);
          scheduleSaveExpanded();
        });
        var summary = document.createElement('summary');
        var nameSpan = document.createElement('span');
        nameSpan.className = 'folder-name' + (e.ignored ? ' git-ignored' : '');
        nameSpan.textContent = e.name;
        nameSpan.title = dirPath;
        summary.appendChild(nameSpan);
        // expand, collapse and star sit in one group at the right edge; it stays in view when names scroll sideways
        var actions = document.createElement('span');
        actions.className = 'row-actions';
        summary.appendChild(actions);
        [['expand', ICON_EXPAND, 'Open this folder and everything in it'], ['collapse', ICON_COLLAPSE, 'Close this folder and everything in it']].forEach(function (b) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'folder-btn';
          btn.dataset.action = b[0];
          btn.innerHTML = b[1];
          btn.title = b[2];
          btn.setAttribute('aria-label', b[2] + ': ' + dirPath);
          btn.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation(); // do not toggle the folder itself
            var sub = [dirPath].concat(L.collectDirs(e.children || [], dirPath));
            sub.forEach(function (d) { if (b[0] === 'expand') state.expanded.add(d); else state.expanded.delete(d); });
            renderTree();
          });
          actions.appendChild(btn);
        });
        actions.appendChild(starButton(dirPath));
        details.appendChild(summary);
        if (state.expanded.has(dirPath)) fillChildren();
        li.appendChild(details);
      } else {
        var a = document.createElement('a');
        a.href = L.buildUrl(e.path, '');
        a.dataset.path = e.path;
        a.title = e.path;
        a.appendChild(makeBadge(e.name));
        a.appendChild(document.createTextNode(e.name));
        if (e.ignored) a.className = 'git-ignored'; // git ignores this file: gray, as in VS Code
        var gitClass = L.treeStateClass(state.gitStates[e.path]);
        if (gitClass) a.classList.add(gitClass); // changed, staged or new (PRD 7.3)
        li.className = 'file-row';
        li.appendChild(a);
        var fileActions = document.createElement('span');
        fileActions.className = 'row-actions';
        fileActions.appendChild(starButton(e.path));
        li.appendChild(fileActions);
      }
      ul.appendChild(li);
    });
    return ul;
  }

  // `expandAncestors` is true on navigation only (PRD 5): the folders of the opened file open then.
  function markSelected(expandAncestors) {
    if (expandAncestors && state.current) {
      // Folders that are not open have no children in the DOM yet, so a change re-renders the tree from state.
      var changed = false;
      L.ancestors(state.current).forEach(function (dir) {
        if (state.expanded.has(dir)) return;
        state.expanded.add(dir);
        changed = true;
      });
      if (changed) { renderTree(); return; }
    }
    var prev = els.tree.querySelector('a.selected');
    if (prev) prev.classList.remove('selected');
    if (!state.current) return;
    saveExpanded();
    var link = Array.prototype.find.call(els.tree.querySelectorAll('a[data-path]'), function (a) {
      return a.dataset.path === state.current;
    });
    if (link) {
      link.classList.add('selected');
      if (state.mode === 'names') {
        // Vertical only: scrollIntoView would also scroll the list sideways when names do not wrap.
        var sb = $('#side-scroll');
        var top = sb.getBoundingClientRect().top;
        var lr = link.getBoundingClientRect();
        if (lr.top < top) sb.scrollTop -= top - lr.top + 4;
        else if (lr.bottom > sb.getBoundingClientRect().bottom) sb.scrollTop += lr.bottom - sb.getBoundingClientRect().bottom + 4;
      }
    }
  }

  // Expanded folders are remembered per served root (the server's rootKey), so two roots, or the
  // 4747 and 4748 fallbacks, keep separate state. Folders that no longer exist are dropped on restore.
  function expandedKey() { return state.rootKey ? EXPANDED_PREFIX + state.rootKey : null; }
  function restoreExpanded() {
    var key = expandedKey();
    if (key) {
      try {
        var saved = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(saved)) {
          var known = new Set(L.collectDirs(state.tree));
          state.expanded = new Set(saved.filter(function (d) { return typeof d === 'string' && known.has(d); }));
        }
      } catch (e) { /* storage may be off or damaged: start collapsed */ }
    }
    state.expandedReady = true;
  }
  function saveExpanded() {
    var key = expandedKey();
    if (!key || !state.expandedReady) return;
    try { localStorage.setItem(key, JSON.stringify(Array.from(state.expanded))); } catch (e) { /* storage may be off */ }
  }
  // Clicks in quick succession share one write: the set is serialised once, after the last click.
  var expandedTimer = 0;
  function scheduleSaveExpanded() {
    clearTimeout(expandedTimer);
    expandedTimer = setTimeout(saveExpanded, 250);
  }
  // A reload or a close within the 250 ms window still keeps the last change.
  window.addEventListener('pagehide', function () {
    if (!expandedTimer) return;
    clearTimeout(expandedTimer);
    expandedTimer = 0;
    saveExpanded();
  });
  function forgetExpanded() {
    try {
      Object.keys(localStorage).filter(function (k) { return k.indexOf(EXPANDED_PREFIX) === 0 || k.indexOf(TABS_PREFIX) === 0 || k.indexOf(FAV_PREFIX) === 0; })
        .forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { /* storage may be off */ }
  }

  async function loadTree() {
    var res = await fetch('/api/tree');
    if (!res.ok) throw new Error('tree request failed: ' + res.status);
    state.tree = await res.json();
    state.treePaths = L.collectPaths(state.tree);
    state.treeDirs = new Set(L.collectDirs(state.tree));
    if (!state.expandedReady) restoreExpanded();
    clear(els.treeBanners);
    state.truncated = res.headers.get('x-tree-truncated') === '1';
    if (state.truncated) banner('Tree truncated', els.treeBanners);
    renderTree();
    if (state.mode === 'contents' && state.query.trim().length >= 2) runSearch();
    loadStatus();
  }

  // The git state of every listed file (PRD 7.3, 11), fetched after the tree and on changes. Several changes in a
  // quick burst cost one request: the state is fetched once the burst is quiet.
  var statusTimer = null;
  function scheduleStatus() {
    clearTimeout(statusTimer);
    statusTimer = setTimeout(loadStatus, 300);
  }
  function loadStatus() {
    clearTimeout(statusTimer);
    return fetch('/api/status', { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('status request failed: ' + res.status);
      return res.json();
    }).then(function (states) {
      state.gitStates = states || {};
      var rows = els.tree.querySelectorAll('a[data-path]');
      Array.prototype.forEach.call(rows, function (a) {
        a.classList.remove('git-u', 'git-s', 'git-n');
        var cls = L.treeStateClass(state.gitStates[a.dataset.path]);
        if (cls) a.classList.add(cls);
      });
    }).catch(function () { /* the next event retries */ });
  }

  // ------------------------------------------------------------ preview
  // Heading ids keep the invisible emoji selectors (U+FE0E/U+FE0F) and the joiner (U+200D), as GitHub's
  // do, but contents links written by other tools often do not. Look for the exact id first, then for one
  // that is the same once those characters and leading hyphens are ignored.
  function anchorKey(s) { return String(s).replace(/[\uFE0E\uFE0F\u200D]/g, '').replace(/^-+/, ''); }
  function findAnchor(hash) {
    var exact = document.getElementById(ID_PREFIX + hash);
    if (exact) return exact;
    var want = anchorKey(hash);
    var all = els.preview.querySelectorAll('[id^="' + ID_PREFIX + '"]');
    for (var i = 0; i < all.length; i++) {
      if (anchorKey(all[i].id.slice(ID_PREFIX.length)) === want) return all[i];
    }
    return null;
  }

  // A contents link whose heading does not exist (an out-of-date table of contents) is shown struck
  // through and does nothing, so it is clear that the document is stale and not the viewer broken.
  function markDeadLinks() {
    Array.prototype.forEach.call(els.preview.querySelectorAll('a[data-anchor]'), function (a) {
      var hash = a.getAttribute('data-anchor');
      if (hash && !findAnchor(hash)) {
        a.classList.add('dead-link');
        a.title = '\u627E\u4E0D\u5230\u9019\u500B\u6A19\u984C';
      }
    });
  }

  function scrollToHash(hash) {
    if (!hash) return;
    var target = findAnchor(hash);
    if (target) target.scrollIntoView({ block: 'start' });
  }

  // Images load after layout; wait for them (bounded) so an anchor scroll lands on the right place.
  function waitForImages(root, timeout) {
    var pending = Array.prototype.filter.call(root.querySelectorAll('img'), function (i) { return !i.complete; });
    if (!pending.length) return Promise.resolve();
    var loaded = Promise.all(pending.map(function (img) {
      return new Promise(function (resolve) {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      });
    }));
    return Promise.race([loaded, new Promise(function (resolve) { setTimeout(resolve, timeout); })]);
  }

  // A diagram can set its own fill colours (`style X fill:#fff3cd`). The theme's text colour may then be
  // unreadable on them (white on cream in dark mode, dark on near-black in light mode), so every node and
  // cluster gets text of a readable colour measured against its own fill.
  var TEXT_DARK = [30, 31, 41, 1];
  var TEXT_LIGHT = [248, 248, 242, 1];
  function fixMermaidContrast(root) {
    Array.prototype.forEach.call(root.querySelectorAll('g.node, g.cluster'), function (node) {
      var shape = node.querySelector('rect, polygon, circle, ellipse, path');
      if (!shape) return;
      var fill = L.parseColor(getComputedStyle(shape).fill);
      if (!fill || fill[3] < 0.5) return; // no fill, or a see-through one: the page behind it decides
      var texts = node.querySelectorAll('text, tspan, foreignObject div, foreignObject span, foreignObject p');
      Array.prototype.forEach.call(texts, function (el) {
        var cs = getComputedStyle(el);
        var isSvg = el.namespaceURI === 'http://www.w3.org/2000/svg';
        var cur = L.parseColor(isSvg ? cs.fill : cs.color);
        var want = L.pickTextColor(fill, cur, TEXT_DARK, TEXT_LIGHT);
        if (want === cur) return;
        var css = 'rgb(' + want[0] + ', ' + want[1] + ', ' + want[2] + ')';
        if (isSvg) el.style.setProperty('fill', css, 'important');
        el.style.setProperty('color', css, 'important');
      });
    });
  }

  // Dark mode: the theme gives every node and every sequence-diagram participant one colour. Give each its
  // own Dracula accent instead (a dark tint of the accent as fill, the accent itself as border), like the
  // light theme does for participants. Nodes the diagram styled itself (style/classDef) keep their colours.
  var ACCENTS = [[189, 147, 249], [139, 233, 253], [80, 250, 123], [255, 184, 108], [255, 121, 198], [255, 85, 85], [241, 250, 140]];
  var DARK_BG = [40, 42, 54];
  function accentCss(c) { return 'rgb(' + c.join(', ') + ')'; }
  function tintCss(c) { return 'rgb(' + c.map(function (v, i) { return Math.round(DARK_BG[i] + (v - DARK_BG[i]) * 0.24); }).join(', ') + ')'; }
  function paint(shape, i) {
    var c = ACCENTS[i % ACCENTS.length];
    shape.style.setProperty('fill', tintCss(c), 'important');
    shape.style.setProperty('stroke', accentCss(c), 'important');
  }
  function colorizeMermaid(root) {
    var i = 0;
    Array.prototype.forEach.call(root.querySelectorAll('g.node'), function (node) {
      if (node.getAttribute('class').replace(/\b(node|default)\b/g, '').trim()) return; // classDef / class
      var shape = node.querySelector('rect, polygon, circle, ellipse, path');
      if (!shape || /fill/.test(shape.getAttribute('style') || '')) return;                // style X fill:...
      paint(shape, i++);
    });
    var seen = {}, count = 0;
    var actors = Array.prototype.slice.call(root.querySelectorAll('rect.actor')).sort(function (a, b) { return a.getAttribute('x') - b.getAttribute('x'); });
    actors.forEach(function (r) {
      var name = r.getAttribute('name') || r.nextElementSibling && r.nextElementSibling.textContent || '';
      if (!(name in seen)) seen[name] = count++;
      paint(r, seen[name]);
    });
  }

  // Full-screen diagram viewer (PRD 7.4): a button on each diagram opens a copy of its SVG over the page.
  // Drag pans, the wheel zooms around the pointer, Escape closes.
  function addDiagramButton(block) {
    if (!block.querySelector('svg')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'mermaid-zoom';
    b.title = 'View full screen'; b.setAttribute('aria-label', 'View diagram full screen');
    b.textContent = '\u2922'; // a text glyph, not an <svg>: the page and its tests count a diagram's own svg
    b.addEventListener('click', function () { openDiagram(block); });
    block.appendChild(b);
  }

  // Copy button on every code block (PRD 7.4): copies the block's text, shows a tick for a moment.
  function addCodeCopy(root) {
    Array.prototype.forEach.call(root.querySelectorAll('pre'), function (pre) {
      if (pre.closest('.mermaid, .mermaid-block') || pre.querySelector('.code-copy')) return;
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'code-copy';
      b.textContent = 'Copy'; b.title = 'Copy code'; b.setAttribute('aria-label', 'Copy code');
      b.addEventListener('click', function () {
        var code = pre.querySelector('code') || pre;
        copyText(code.textContent).then(function () {
          b.textContent = '\u2713'; b.classList.add('copied');
          setTimeout(function () { b.textContent = 'Copy'; b.classList.remove('copied'); }, 1200);
        }, function () { b.textContent = '!'; setTimeout(function () { b.textContent = 'Copy'; }, 1200); });
      });
      pre.appendChild(b);
    });
  }

  async function renderMermaid(root, token) {
    var blocks = root.querySelectorAll('.mermaid-block');
    var n = 0;
    for (var i = 0; i < blocks.length; i++) {
      if (token !== state.token) return;
      var block = blocks[i];
      var source = block.getAttribute('data-source') || '';
      var id = 'mmd-' + token + '-' + (n++);
      try {
        await window.mermaid.parse(source);
        var out = await window.mermaid.render(id, source);
        block.className = 'mermaid';
        block.innerHTML = out.svg;
        if (effectiveDark()) colorizeMermaid(block);
        fixMermaidContrast(block);
        addDiagramButton(block);
      } catch (e) {
        var stray = document.getElementById('d' + id);
        if (stray) stray.remove();
        block.className = 'mermaid-error';
        clear(block);
        var title = document.createElement('div');
        title.className = 'mermaid-error-title';
        title.textContent = 'Mermaid diagram could not be rendered: ' + String((e && e.message) || e).split('\n')[0];
        var pre = document.createElement('pre');
        pre.textContent = source;
        block.appendChild(title);
        block.appendChild(pre);
      }
      block.removeAttribute('data-source');
    }
  }

  async function renderMarkdown(path, hash, token) {
    var res = await fetch('/api/file?path=' + encodeURIComponent(path));
    if (token !== state.token) return;
    if (res.status === 404) { state.missing = true; return showState('File not found'); }
    if (res.status === 415) return showState('Unsupported file type');
    if (res.status === 413) return showState('File too large');
    if (!res.ok) return showState('Could not load the file (HTTP ' + res.status + ')');
    var decoded = L.decodeMarkdownBytes(await res.arrayBuffer());
    if (token !== state.token) return;
    if (decoded.invalid) banner('File contained invalid UTF-8');
    if (L.canReuse(state.reuse, path, decoded.text)) {
      // Nothing the page shows has changed (a touch, or a git event): keep it, only the marks and dead links follow.
      state.rendered = state.reuse;
      markDeadLinks();
      await refreshEditMarks(path, token);
      return;
    }
    els.preview.classList.remove('wide');
    els.preview.innerHTML = md.render(decoded.text, {
      path: path,
      treePaths: state.treePaths,
      slugger: L.makeSlugger(),
    });
    markDeadLinks();
    addCodeCopy(els.preview);
    markZoomable();
    await renderMermaid(els.preview, token);
    await waitForImages(els.preview, 3000);
    if (token !== state.token) return;
    scrollToHash(hash);
    state.rendered = { path: path, text: decoded.text };
    applyEditMarks(path, token, markdownBlocks(), true); // not awaited: the marks come after the page
  }

  function markdownBlocks() {
    return Array.prototype.map.call(els.preview.querySelectorAll('[data-lines]'), function (el) {
      var r = el.dataset.lines.split('-');
      return { el: el, start: Number(r[0]), end: Number(r[1]) };
    });
  }

  // The marks of a page that stays on screen: read them first, then clear and set them in one step, so the
  // bars never disappear for a moment (PRD 8.4).
  async function refreshEditMarks(path, token) {
    var marks = await fetchMarks(path, token);
    if (token !== state.token) return;
    var items = markdownBlocks();
    items.forEach(function (it) {
      it.el.classList.remove('edit-u', 'edit-s', 'edit-n', 'edit-joined');
      it.el.style.removeProperty('--edit-gap');
      delete it.el.dataset.editText;
      delete it.el.dataset.editLines;
      Array.prototype.forEach.call(it.el.querySelectorAll(':scope > .edit-margin'), function (m) { m.remove(); });
    });
    if (!marks) return;
    markItems(marks, items, true);
    joinEditBars(items);
  }

  // Edit marks (PRD 7.4): a bar on each changed block (green: not staged, blue: staged) and, on hover, the
  // state and the newest committed time. A file outside git has no marks (404) and shows none.
  // `items` is [{ el, start, end }]: the element and its 1-based line range. Markdown passes its blocks; text
  // previews pass their rows; CSV passes its records. A file outside git has no marks and nothing changes.
  // The marks of a file, or null when it has none (outside git, not committed, or no answer).
  async function fetchMarks(path, token) {
    var marks = null;
    try {
      var res = await fetch('/api/marks?path=' + encodeURIComponent(path));
      if (res.ok) marks = await res.json();
    } catch (e) { marks = null; }
    return token === state.token ? marks : null;
  }
  // `withLines` (Markdown, PRD 7.4): also put the changed line numbers in a narrow margin beside the bar.
  function markItems(marks, items, withLines) {
    var now = Date.now();
    items.forEach(function (it) {
      var mark = L.blockMark(marks, it.start, it.end);
      if (mark.state === 'u') it.el.classList.add('edit-u');
      else if (mark.state === 's') it.el.classList.add('edit-s');
      else if (mark.state === 'n') it.el.classList.add('edit-n');
      var text = L.editMarkText(mark, now);
      if (text) it.el.dataset.editText = text;
      if (withLines && mark.state) {
        // The margin: one run per state, each in its own colour (PRD 7.4). data-edit-lines keeps the plain text.
        var runs = L.changedLineRuns(marks, it.start, it.end);
        if (runs.length) {
          it.el.dataset.editLines = runs.map(function (r) { return r.text; }).join('\n');
          var margin = document.createElement('span');
          margin.className = 'edit-margin';
          margin.setAttribute('aria-hidden', 'true');
          runs.forEach(function (r) {
            var span = document.createElement('span');
            span.className = 'edit-run edit-run-' + r.state;
            span.dataset.text = r.text; // drawn by CSS: the number is not part of the block's text (PRD 7.4)
            margin.appendChild(span);
          });
          it.el.appendChild(margin);
        }
      }
    });
  }
  async function applyEditMarks(path, token, items, withLines) {
    var marks = await fetchMarks(path, token);
    if (!marks) return;
    markItems(marks, items, withLines);
    if (withLines) joinEditBars(items);
  }
  // Two changed Markdown blocks that follow each other in the page share one bar: the upper block's bar runs
  // down over the gap to the lower one (PRD 7.4). Only neighbours are joined, so a committed block between
  // them keeps its gap. The gap is measured after layout and set as a custom property.
  function joinEditBars(items) {
    items.forEach(function (it) {
      var next = it.el.nextElementSibling;
      var changed = function (el) { return el && (el.classList.contains('edit-u') || el.classList.contains('edit-s') || el.classList.contains('edit-n')); };
      if (!changed(it.el) || !changed(next)) return;
      var gap = next.getBoundingClientRect().top - it.el.getBoundingClientRect().bottom;
      if (gap > 0) {
        it.el.style.setProperty('--edit-gap', gap + 'px');
        it.el.classList.add('edit-joined');
      }
    });
  }

  // The edit-mark popover (PRD 7.4): a box that appears on hover, with no native tooltip delay.
  var EDIT_POPOVER_DELAY_MS = 0; // the time before it appears
  var editPop = document.createElement('div');
  editPop.id = 'edit-popover';
  editPop.setAttribute('role', 'tooltip');
  editPop.hidden = true;
  document.body.appendChild(editPop);
  var editPopTimer = 0;
  // The popover sits beside the pointer, not the element: a line of a horizontally scrolled preview can have
  // its box off-screen, and the box would then be pinned to the window edge.
  function showEditPop(el, x, y) {
    clearTimeout(editPopTimer);
    editPopTimer = setTimeout(function () {
      editPop.textContent = el.dataset.editText;
      editPop.hidden = false;
      var w = editPop.offsetWidth, h = editPop.offsetHeight;
      var left = x + 14;
      if (left + w > window.innerWidth - 8) left = x - w - 14;
      var top = y + 18;
      if (top + h > window.innerHeight - 8) top = y - h - 8;
      editPop.style.left = Math.max(8, left) + 'px';
      editPop.style.top = Math.max(8, top) + 'px';
    }, EDIT_POPOVER_DELAY_MS);
  }
  function hideEditPop() {
    clearTimeout(editPopTimer);
    editPop.hidden = true;
  }
  els.preview.addEventListener('mouseover', function (e) {
    var el = e.target.closest ? e.target.closest('[data-edit-text]') : null;
    if (el && els.preview.contains(el)) showEditPop(el, e.clientX, e.clientY); else hideEditPop();
  });
  els.preview.addEventListener('mouseleave', hideEditPop);
  window.addEventListener('scroll', hideEditPop, true);

  // Images and PDF files are shown straight from `/files/*` (PRD 7.4). A PDF gets the same sandbox header
  // as every `/files/*` response, which Chromium still renders inside the frame (measured in a spike).
  async function renderMedia(path, token) {
    var url = '/files/' + L.encodePath(path);
    var head = await fetch(url, { method: 'HEAD' });
    if (token !== state.token) return;
    if (!head.ok) { state.missing = true; return showState('File not found'); }
    clear(els.preview);
    if (L.isPdf(path)) {
      els.preview.classList.add('wide');
      var frame = document.createElement('iframe');
      frame.className = 'html-frame pdf-frame';
      frame.setAttribute('title', path);
      frame.src = url;
      els.preview.appendChild(frame);
    } else {
      var img = document.createElement('img');
      img.className = 'media-image';
      img.alt = path;
      img.src = url + '?v=' + Date.now(); // a file changed on disk shows its new picture
      els.preview.appendChild(img);
      markZoomable();
      await waitForImages(els.preview, 3000); // its height is needed to put the scroll position back
    }
  }

  // JSON, YAML and CSV files are shown as text from `/api/file` (same reader and size cap as Markdown). The file
  // text only ever enters through textContent; highlight.js then colours the element and escapes it itself.
  // CSV has no highlight language, so its code element is left as plain text.
  async function renderText(path, token) {
    var res = await fetch('/api/file?path=' + encodeURIComponent(path), { cache: 'no-store' });
    if (token !== state.token) return;
    if (res.status === 404) { state.missing = true; return showState('File not found'); }
    if (!res.ok) throw new Error('request failed: ' + res.status);
    var text = await res.text();
    if (token !== state.token) return;
    if (L.isCsv(path)) return renderCsv(text, path, token);
    if (L.isJson(path)) return renderJson(text, path, token);
    return renderTextRows(text, path, token);
  }

  // JSON (PRD 7.4): a tree of folding nodes (Tree, the default) or the text rows (Text). A file that is not valid
  // JSON is shown as text, with a note. A node builds its children a page at a time (JSON_PAGE), then "Show more".
  // Find searches the parsed value and opens the path of a result. Each value has a copy button. A file with a very
  // long line (minified) shows its text formatted, since its rows cannot be shown one line each.
  var jsonViewChoice = 'tree';
  var JSON_PAGE = 200;
  var JSON_FIND_LIMIT = 200;
  var jsonFindTimer = 0;
  function renderJson(text, path, token) {
    var parsed = L.parseJson(text);
    var formatted = parsed.ok && L.hasLongLine(text, 2000);
    var textView = formatted ? JSON.stringify(parsed.value, null, 2) : text;
    stopTextChunks();
    clear(els.preview);
    var bar = document.createElement('div');
    bar.className = 'json-bar';
    var find = document.createElement('input');
    find.type = 'search';
    find.className = 'json-find';
    find.placeholder = 'Find in tree';
    find.setAttribute('aria-label', 'Find in tree');
    var results = document.createElement('div');
    results.className = 'json-results';
    results.hidden = true;
    var view = document.createElement('div');
    view.className = 'json-view';
    els.preview.appendChild(bar);
    els.preview.appendChild(results);
    els.preview.appendChild(view);
    function runFind(query) {
      clear(results);
      results.hidden = !query;
      if (!query) return;
      var found = L.jsonSearch(parsed.value, query, JSON_FIND_LIMIT);
      var note = document.createElement('div');
      note.className = 'json-result-note';
      note.textContent = found.results.length
        ? found.results.length + (found.truncated ? '+' : '') + ' results'
        : 'No results';
      results.appendChild(note);
      found.results.forEach(function (r) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'json-result';
        b.textContent = r.label + ' = ' + r.preview;
        b.addEventListener('click', function () { revealJsonPath(r.segments); });
        results.appendChild(b);
      });
    }
    find.addEventListener('input', function () {
      clearTimeout(jsonFindTimer);
      jsonFindTimer = setTimeout(function () { runFind(find.value); }, 200);
    });
    function show(mode) {
      jsonViewChoice = mode;
      clear(view);
      clear(results);
      results.hidden = true;
      if (mode === 'tree' && parsed.ok) view.appendChild(renderJsonTree(parsed.value));
      else renderTextRows(textView, path, token, view, formatted);
      Array.prototype.forEach.call(bar.querySelectorAll('button[data-mode]'), function (b) {
        b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
      });
      var treeOn = mode === 'tree' && parsed.ok;
      Array.prototype.forEach.call(bar.querySelectorAll('button[data-tree-action]'), function (b) { b.disabled = !treeOn; });
      find.disabled = !treeOn;
      if (!treeOn) find.value = '';
      if (treeOn) closeFind(); else refreshFind();
    }
    ['Tree', 'Text'].forEach(function (label) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.mode = label.toLowerCase();
      b.textContent = label;
      if (label === 'Tree' && !parsed.ok) { b.disabled = true; b.title = 'Not valid JSON: ' + parsed.error; }
      b.addEventListener('click', function () { show(b.dataset.mode); });
      bar.appendChild(b);
    });
    // Expand all opens every node (its first page of children); collapse all closes them.
    [['expand', 'Expand all'], ['collapse', 'Collapse all']].forEach(function (action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.treeAction = action[0];
      b.textContent = action[1];
      b.addEventListener('click', function () {
        var root = view.querySelector('.jt > details');
        if (!root) return;
        if (action[0] === 'expand') openJsonTree(root); else closeJsonTree(root);
      });
      bar.appendChild(b);
    });
    bar.appendChild(find);
    if (formatted) {
      var fnote = document.createElement('span');
      fnote.className = 'json-note';
      fnote.textContent = 'One long line: shown formatted';
      bar.appendChild(fnote);
    }
    if (!parsed.ok) {
      var note = document.createElement('span');
      note.className = 'json-note';
      note.textContent = 'Not valid JSON, shown as text (' + parsed.error + ')';
      bar.appendChild(note);
    }
    show(parsed.ok ? jsonViewChoice : 'text');
    find.jsonRun = runFind; // restorePlace
  }

  // The path of a result opens: each folder on it builds and opens, and the value is shown and flashed.
  function revealJsonPath(segments) {
    var root = els.preview.querySelector('.json-view > .jt > details');
    if (!root) return;
    var node = root;
    var target = null;
    for (var s = 0; s < segments.length; s++) {
      var child = findJsonChild(node, segments[s].key);
      if (!child) return;
      if (s === segments.length - 1) { target = child; break; }
      if (child.tagName !== 'DETAILS') return;
      if (child.jtFill) child.jtFill();
      child.open = true;
      node = child;
    }
    if (!target) return;
    target.scrollIntoView({ block: 'center' });
    target.classList.add('jt-hit');
    setTimeout(function () { target.classList.remove('jt-hit'); }, 1500);
  }
  // A child of a node by its key, loading pages of the node until it is found.
  function findJsonChild(node, key) {
    if (node.jtFill) node.jtFill();
    node.open = true;
    var find = function () {
      return Array.prototype.find.call(node.children, function (c) { return c.jtKey === key; }) || null;
    };
    var found = find();
    var more = !!node.jtMore;
    // jtMore adds the next page and says whether more remain; the page just added is searched too.
    while (!found && more) {
      more = node.jtMore();
      found = find();
    }
    return found;
  }
  // Opens a node and, recursively, the children already built under it. A node builds its first page of children.
  function openJsonTree(node) {
    if (node.jtFill) node.jtFill();
    node.open = true;
    Array.prototype.forEach.call(node.children, function (c) {
      if (c.tagName === 'DETAILS') openJsonTree(c);
    });
  }
  function closeJsonTree(node) {
    node.open = false;
    Array.prototype.forEach.call(node.querySelectorAll('details'), function (c) { c.open = false; });
  }

  function renderJsonTree(value) {
    var root = document.createElement('div');
    root.className = 'jt';
    root.appendChild(jsonNode(null, value, 0, false));
    return root;
  }
  // A key: an object key coloured by its name, or an array index.
  function jsonKey(key, isIndex) {
    var k = document.createElement('span');
    k.className = 'jt-key ' + (isIndex ? 'jt-index' : L.keyColorClass(key));
    k.textContent = isIndex ? key : JSON.stringify(key) + ': ';
    return k;
  }
  // The copy button of a value: its text (a string as it is, anything else as formatted JSON).
  function jsonCopyButton(value) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'jt-copy';
    b.textContent = '❐';
    b.title = 'Copy this value';
    b.setAttribute('aria-label', 'Copy this value');
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation(); // do not open or close the node
      var text = typeof value === 'string' ? value
        : (value !== null && typeof value === 'object') ? JSON.stringify(value, null, 2)
        : String(value);
      copyText(text);
    });
    return b;
  }
  function jsonNode(key, value, depth, isIndex) {
    if (value !== null && typeof value === 'object') {
      var d = document.createElement('details');
      d.className = 'jt-node';
      var s = document.createElement('summary');
      if (key !== null) s.appendChild(jsonKey(key, isIndex));
      var count = document.createElement('span');
      count.className = 'jt-count';
      count.textContent = L.jsonSummary(value);
      s.appendChild(count);
      s.appendChild(jsonCopyButton(value));
      d.appendChild(s);
      var array = Array.isArray(value);
      var keys = array ? value.map(function (v, i) { return i; }) : Object.keys(value);
      var shown = 0;
      var built = false;
      var more = null;
      // Adds the next page of children, before the "Show more" button.
      function addPage() {
        var end = Math.min(shown + JSON_PAGE, keys.length);
        for (; shown < end; shown++) {
          var k = keys[shown];
          var child = jsonNode(array ? String(k) : k, value[k], depth + 1, array);
          child.jtKey = String(k);
          d.insertBefore(child, more);
        }
        if (shown < keys.length) {
          if (!more) {
            more = document.createElement('div');
            more.className = 'jt-more';
            more.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); addPage(); });
            d.appendChild(more);
          }
          more.textContent = 'Show ' + Math.min(JSON_PAGE, keys.length - shown) + ' more (' + (keys.length - shown) + ' left)';
        } else if (more) {
          more.remove();
          more = null;
        }
      }
      d.jtFill = function () {
        if (built) return;
        built = true;
        addPage();
      };
      d.jtShown = function () { return shown; };
      // Loads the next page; true while more children remain.
      d.jtMore = function () {
        d.jtFill();
        if (shown < keys.length) addPage();
        return shown < keys.length;
      };
      d.addEventListener('toggle', function () { if (d.open) d.jtFill(); });
      if (depth === 0) { d.open = true; d.jtFill(); }
      return d;
    }
    var row = document.createElement('div');
    row.className = 'jt-leaf';
    if (key !== null) row.appendChild(jsonKey(key, isIndex));
    var v = document.createElement('span');
    var kind = value === null ? 'null' : typeof value;
    v.className = 'jt-value jt-' + kind;
    v.textContent = kind === 'string' ? JSON.stringify(value) : String(value);
    row.appendChild(v);
    row.appendChild(jsonCopyButton(value));
    return row;
  }

  // The text rows of a text preview (PRD 7.4, 7.5). The file's lines are kept as text; only the rows near the
  // reader's position are in the page, so memory and the time per scroll stay flat for any file size. Rows are one
  // line high (white-space: pre), so the full height is the line count times one row height and the scroll bar
  // is right for the whole file from the start.
  var TEXT_OVERSCAN = 40; // rows kept above and below the visible ones
  var textWindow = null;  // { scroller, onScroll } while a text preview is shown
  function stopTextChunks() {
    if (textWindow) {
      textWindow.scroller.removeEventListener('scroll', textWindow.onScroll);
      window.removeEventListener('resize', textWindow.onScroll);
    }
    textWindow = null;
  }
  function renderTextRows(text, path, token, host, noMarks) {
    stopTextChunks();
    var main = $('#main');
    var lines = L.splitLines(text);
    var lang = L.textLanguage(path);
    var hl = !!(lang && window.hljs && window.hljs.getLanguage && window.hljs.getLanguage(lang));
    var pre = document.createElement('pre');
    pre.className = 'text-preview';
    var code = document.createElement('code');
    if (lang) code.className = 'language-' + lang + (hl ? ' hljs' : '');
    var topSpace = document.createElement('div');
    var box = document.createElement('div');
    var bottomSpace = document.createElement('div');
    code.appendChild(topSpace);
    code.appendChild(box);
    code.appendChild(bottomSpace);
    pre.appendChild(code);
    clear(host || els.preview);
    (host || els.preview).appendChild(pre);
    if (!lines.length) return;

    var marks = null;
    // One line of the file as a row: its number, and its text (highlighted per line for JSON and YAML).
    function makeRow(i) {
      var line = lines[i];
      var row = document.createElement('div');
      row.className = 'tl';
      var num = document.createElement('span');
      num.className = 'tn';
      num.textContent = String(i + 1);
      var body = document.createElement('span');
      body.className = 'tc';
      if (hl) {
        try {
          body.innerHTML = window.hljs.highlight(line, { language: lang, ignoreIllegals: true }).value;
          // JSON keys get a rainbow colour by name (PRD 7.4)
          body.querySelectorAll('.hljs-attr').forEach(function (k) { k.classList.add(L.keyColorClass(k.textContent)); });
        } catch (e) { body.textContent = line; }
      } else {
        body.textContent = line;
      }
      if (!line) body.textContent = ' ';
      row.appendChild(num);
      row.appendChild(body);
      if (marks) markItems(marks, [{ el: row, start: i + 1, end: i + 1 }]);
      return row;
    }
    // One sample row sets the height of every row.
    box.appendChild(makeRow(0));
    var rowH = Math.max(1, box.firstChild.getBoundingClientRect().height);
    clear(box);

    var first = -1, last = -1;
    // Builds the rows of the window the reader can see (plus the overscan) and sizes the spaces around them.
    function update() {
      if (token !== state.token || !pre.isConnected) return stopTextChunks();
      var mr = main.getBoundingClientRect();
      var codeTop = code.getBoundingClientRect().top - mr.top + main.scrollTop; // content y of the code block
      var view = main.scrollTop - codeTop;                                     // the viewport top, in rows from the top
      var a = Math.max(0, Math.floor(view / rowH) - TEXT_OVERSCAN);
      var b = Math.min(lines.length, Math.ceil((view + main.clientHeight) / rowH) + TEXT_OVERSCAN);
      if (b < a) b = a;
      if (a === first && b === last) return;
      first = a;
      last = b;
      clear(box);
      for (var i = a; i < b; i++) box.appendChild(makeRow(i));
      topSpace.style.height = a * rowH + 'px';
      bottomSpace.style.height = (lines.length - b) * rowH + 'px';
      if (textWindow && textWindow.onDraw) textWindow.onDraw();
    }
    var pending = false;
    function onScroll() {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; update(); });
    }
    // For find (PRD 7.7): the lines of the whole file, a way to bring one into view, and the rows built now.
    function goTo(i) {
      main.scrollTop += code.getBoundingClientRect().top - main.getBoundingClientRect().top + i * rowH - main.clientHeight / 2;
      update();
    }
    function row(i) { return i >= first && i < last ? box.children[i - first] : null; }
    textWindow = { scroller: main, onScroll: onScroll, update: update, lines: lines, goTo: goTo, row: row, pre: pre,
      from: function () { return Math.max(0, Math.floor((main.scrollTop - (code.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop)) / rowH)); } };
    main.addEventListener('scroll', onScroll);
    window.addEventListener('resize', onScroll);
    update();
    // The marks arrive after the first rows: the window is built again with them.
    if (noMarks) return;
    fetchMarks(path, token).then(function (m) {
      if (!m || !textWindow || textWindow.onScroll !== onScroll) return;
      marks = m;
      first = last = -1;
      update();
    });
  }

  // G goes to the end of the file: the window follows the scroll position (PRD 7.5).
  function scrollToEnd() {
    var main = $('#main');
    main.scrollTop = main.scrollHeight;
    // The window follows on the next frame; building it now and scrolling again lands on the real end at once.
    if (textWindow && textWindow.update) textWindow.update();
    main.scrollTop = main.scrollHeight;
  }

  // CSV files are a read-only table, like a spreadsheet (PRD 7.4). Every cell is written with textContent, so
  // the file's text is never parsed as HTML. Rows past CSV_MAX_ROWS are left out so a large file stays
  // responsive; a note says how many rows there are.
  var CSV_MAX_ROWS = 1000;
  function csvCell(tag, text, cls) {
    var cell = document.createElement(tag);
    if (cls) cell.className = cls;
    cell.textContent = text;
    return cell;
  }
  function renderCsv(text, path, token) {
    var parsed = L.parseCsvRecords(text);
    var rows = parsed.rows;
    var view = document.createElement('div');
    view.className = 'csv-view';
    // A table uses the whole right panel, width and height, like an HTML page (the `wide` class).
    els.preview.classList.add('wide');
    clear(els.preview);
    els.preview.appendChild(view);
    if (!rows.length) { view.appendChild(csvCell('p', 'Empty file.', 'csv-note')); return; }
    var cols = 0;
    rows.forEach(function (r) { if (r.length > cols) cols = r.length; });
    if (rows.length > CSV_MAX_ROWS) {
      view.appendChild(csvCell('p', 'Showing the first ' + CSV_MAX_ROWS + ' of ' + rows.length + ' rows.', 'csv-note'));
    }
    var table = document.createElement('table');
    table.className = 'csv-table';
    var thead = document.createElement('thead');
    var letters = document.createElement('tr');
    letters.className = 'csv-letters';
    letters.appendChild(csvCell('th', '', 'csv-corner'));
    for (var c = 0; c < cols; c++) letters.appendChild(csvCell('th', L.columnLetters(c), L.rainbowClass(c)));
    thead.appendChild(letters);
    var head = null;
    var body = document.createElement('tbody');
    var recordRows = [];
    rows.slice(0, CSV_MAX_ROWS).forEach(function (r, index) {
      var tr = document.createElement('tr');
      recordRows.push(tr);
      var isHead = index === 0;
      if (isHead) tr.className = 'csv-head';
      tr.appendChild(csvCell('th', String(index + 1), 'csv-rownum'));
      for (var k = 0; k < cols; k++) {
        var value = k < r.length ? r[k] : '';
        var tag = isHead ? 'th' : 'td';
        var cls = L.rainbowClass(k) + (!isHead && L.isNumericCell(value) ? ' num' : '');
        var cell = csvCell(tag, value, cls);
        if (value) cell.title = value;
        tr.appendChild(cell);
      }
      if (isHead) { head = tr; thead.appendChild(tr); } else body.appendChild(tr);
    });
    table.appendChild(thead);
    table.appendChild(body);
    // Each record's lines: from its first line to the line before the next record (PRD 7.4).
    var total = L.splitLines(text).length;
    applyEditMarks(path, token, recordRows.map(function (tr, i) {
      var end = i + 1 < parsed.starts.length ? parsed.starts[i + 1] - 1 : total;
      return { el: tr, start: parsed.starts[i], end: end };
    }));
    var wrap = document.createElement('div');
    wrap.className = 'csv-wrap';
    wrap.appendChild(table);
    view.appendChild(wrap);
    // The header row sticks under the column letters; its offset is the letters row's measured height.
    if (head) {
      var offset = letters.getBoundingClientRect().height + 'px';
      head.querySelectorAll('th').forEach(function (th) { th.style.top = offset; });
    }
  }

  async function renderHtml(path, token) {
    var head = await fetch('/files/' + L.encodePath(path), { method: 'HEAD' });
    if (token !== state.token) return;
    if (!head.ok) { state.missing = true; return showState('File not found'); }
    var frame = document.createElement('iframe');
    frame.className = 'html-frame';
    frame.setAttribute('sandbox', 'allow-scripts allow-popups');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', path);
    els.preview.classList.add('wide');
    clear(els.preview);
    await new Promise(function (resolve) {
      frame.addEventListener('load', resolve, { once: true });
      frame.src = '/files/' + L.encodePath(path);
      els.preview.appendChild(frame);
    });
  }

  // `opts.keepScroll` is used by live reload: the page is re-rendered in place.
  // Status bar under the preview (PRD 7.3): created and modified times and, in a git repository, the
  // branch, the last commit of the file and whether it has uncommitted changes. Quiet on any failure.
  function fmtTime(ms) {
    var d = new Date(ms), p2 = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function infoSpan(parent, cls, text, title) {
    var s = document.createElement('span');
    if (cls) s.className = cls;
    s.textContent = text;
    if (title) s.title = title;
    parent.appendChild(s);
    return s;
  }
  async function loadInfo(path, token) {
    var bar = $('#fileinfo');
    try {
      var r = await fetch('/api/info?path=' + encodeURIComponent(path), { cache: 'no-store' });
      if (!r.ok) throw new Error('no info');
      var info = await r.json();
      if (token !== state.token) return;
      state.absolutePath = typeof info.absolutePath === 'string' ? info.absolutePath : null;
      fitPathBar();
      updateCopyMenu();
      clear(bar);
      var now = Date.now();
      // Only a loopback server sends absolutePath (PRD 7.3); the custom scheme opens the file in VS Code.
      if (typeof info.absolutePath === 'string') {
        var vs = document.createElement('a');
        vs.className = 'fi-vscode';
        vs.href = 'vscode://file' + L.encodePath(info.absolutePath);
        vs.textContent = 'Open in VS Code';
        vs.title = info.absolutePath;
        bar.appendChild(vs);
      }
      if (typeof info.created === 'number') infoSpan(bar, 'fi-created', 'Created ' + fmtTime(info.created), new Date(info.created).toString());
      if (typeof info.modified === 'number') infoSpan(bar, 'fi-modified', 'Modified ' + L.formatAgo(info.modified, now), new Date(info.modified).toString());
      if (info.git) {
        var g = document.createElement('span');
        g.className = 'fi-git';
        infoSpan(g, 'fi-branch', '\u2387 ' + info.git.branch, 'git branch');
        if (info.git.commit) {
          var c = info.git.commit;
          infoSpan(g, 'fi-commit', 'Committed ' + L.formatAgo(c.time * 1000, now) + ' \u00b7 ' + c.hash, new Date(c.time * 1000).toString());
          if (c.subject) infoSpan(g, 'fi-sub', c.subject, c.subject);
        } else {
          infoSpan(g, 'fi-commit', 'Not committed yet');
        }
        if (info.git.dirty) infoSpan(g, 'fi-dirty', '\u25cf uncommitted changes', 'The file differs from its last commit');
        bar.appendChild(g);
      }
      bar.hidden = bar.childNodes.length === 0;
    } catch (e) {
      if (token === state.token) { clear(bar); bar.hidden = true; }
    }
  }

  // The reader's place in the preview (PRD 8.4). Drawing a file again replaces every element of the preview, so
  // whatever an element holds itself is taken before and put back after, for all file types in one spot: what is
  // scrolled (the page, and any element in the preview such as a CSV table or a wide code block), the opened nodes
  // of a JSON tree and its search. An HTML page is in a frame of its own origin and does this itself (frameScroll).
  // Edit marks add their classes after the page is drawn, so they do not count.
  function scrollKind(el) {
    return el.tagName + '.' + Array.prototype.filter.call(el.classList, function (c) { return c.indexOf('edit-') !== 0; }).join('.');
  }
  function takePlace() {
    var place = { main: $('#main').scrollTop, scrolled: [], tree: null, find: null };
    var kinds = {};
    Array.prototype.forEach.call(els.preview.querySelectorAll('*'), function (el) {
      var kind = scrollKind(el);
      var nth = kinds[kind] = (kinds[kind] || 0) + 1;
      if (el.scrollTop || el.scrollLeft) place.scrolled.push({ kind: kind, nth: nth, top: el.scrollTop, left: el.scrollLeft });
    });
    place.scrolled.forEach(function (p) { p.of = kinds[p.kind]; });
    var root = els.preview.querySelector('.jt > details');
    if (root) place.tree = takeJsonNode(root);
    var find = els.preview.querySelector('.json-find');
    if (find && (find.value || find === document.activeElement)) {
      place.find = { value: find.value, focused: find === document.activeElement, start: find.selectionStart, end: find.selectionEnd };
    }
    return place;
  }
  function restorePlace(place) {
    var root = els.preview.querySelector('.jt > details');
    if (root && place.tree) restoreJsonNode(root, place.tree);
    var find = els.preview.querySelector('.json-find');
    if (find && !find.disabled && place.find) {
      find.value = place.find.value;
      find.jsonRun(find.value);
      if (place.find.focused) { find.focus({ preventScroll: true }); find.setSelectionRange(place.find.start, place.find.end); }
    }
    if (place.scrolled.length) {
      var byKind = {};
      Array.prototype.forEach.call(els.preview.querySelectorAll('*'), function (el) {
        var kind = scrollKind(el);
        (byKind[kind] = byKind[kind] || []).push(el);
      });
      place.scrolled.forEach(function (p) {
        var same = byKind[p.kind] || [];
        if (same.length !== p.of) return; // one was added or removed: which one was scrolled is not known
        same[p.nth - 1].scrollTop = p.top;
        same[p.nth - 1].scrollLeft = p.left;
      });
    }
    $('#main').scrollTop = place.main; // last: the parts above give the page its height
  }
  // A node of the JSON tree whose children were built: whether it is open, how many are shown, and those below it.
  function takeJsonNode(node) {
    var kept = { open: node.open, shown: node.jtShown(), nodes: {} };
    Array.prototype.forEach.call(node.children, function (c) {
      if (c.tagName === 'DETAILS' && c.jtShown()) kept.nodes[c.jtKey] = takeJsonNode(c);
    });
    return kept;
  }
  function restoreJsonNode(node, kept) {
    if (kept.shown) node.jtFill();
    while (node.jtShown() < kept.shown && node.jtMore()) { /* the pages the reader had loaded */ }
    node.open = kept.open;
    Array.prototype.forEach.call(node.children, function (c) {
      if (c.tagName === 'DETAILS' && Object.prototype.hasOwnProperty.call(kept.nodes, c.jtKey)) restoreJsonNode(c, kept.nodes[c.jtKey]);
    });
  }

  // Holds the preview at its current height, or lets it go. The page's scroll height is the measure, not the
  // preview's own: with a minimum height the last block's bottom margin no longer sticks out of the preview, and
  // the page would be that margin (14 px) shorter (PRD 8.4).
  function holdPreviewHeight(on) {
    var pv = els.preview;
    pv.style.minHeight = '';
    if (!on) return;
    var main = $('#main');
    var before = main.scrollHeight;
    var h = Math.ceil(pv.getBoundingClientRect().height);
    pv.style.minHeight = h + 'px';
    var lost = before - main.scrollHeight;
    if (lost > 0) pv.style.minHeight = (h + lost) + 'px';
  }

  async function showFile(path, hash, opts) {
    var keepScroll = !!(opts && opts.keepScroll);
    var savedScroll = $('#main').scrollTop;
    // Kept until the file is drawn: it may be missing or unreadable for a moment while it is saved.
    state.place = keepScroll ? state.place || takePlace() : null;
    if (!keepScroll) {
      if (state.active >= 0 && state.tabs[state.active]) state.tabs[state.active].scroll = savedScroll;
      adoptTab(path);
    }
    var token = ++state.token;
    // A live re-render keeps the preview's height until the new page is built, so Mermaid blocks and images
    // that load late never make the page shorter than the reader's position (PRD 8.4).
    holdPreviewHeight(keepScroll);
    state.reuse = keepScroll && opts.reuse ? state.rendered : null;
    state.rendered = null;
    document.body.dataset.state = 'rendering';
    clear(els.banners);
    state.missing = false;
    if (!keepScroll) {
      // Every navigation starts from the top with the default layout; only an anchor scrolls later.
      els.preview.classList.remove('wide');
      $('#main').scrollTop = 0;
      frameScroll = null;
      closeFind();
    }
    state.current = path;
    state.absolutePath = null; // until this file's info arrives (loadInfo)
    fitPathBar();
    updateCopyButton();
    markSelected(true);
    if (!path) {
      document.title = 'docs-browser';
      $('#fileinfo').hidden = true;
      showState('Select a file from the list');
      return setReady();
    }
    document.title = path + ' - docs-browser';
    loadInfo(path, token);
    try {
      if (L.isImage(path) || L.isPdf(path)) await renderMedia(path, token);
      else if (L.isPreviewText(path)) await renderText(path, token);
      else if (L.isHtml(path)) await renderHtml(path, token);
      else await renderMarkdown(path, hash, token); // other types: the server answers 404 or 415
    } catch (e) {
      if (token === state.token) showState('Could not load the file: ' + (e && e.message ? e.message : e));
    }
    if (token === state.token) {
      els.preview.style.minHeight = '';
      if (keepScroll) {
        if (!els.preview.querySelector(':scope > .state')) { restorePlace(state.place); state.place = null; }
      }
      else if (opts && typeof opts.scroll === 'number' && !hash) $('#main').scrollTop = opts.scroll;
      refreshFind();
      setReady();
    }
  }

  // ------------------------------------------------------------ tabs (PRD 7.5)
  var tabsEl = $('#tabs');
  var TABS_PREFIX = 'docs-browser.tabs.';
  var EXPANDED_PREFIX = 'docs-browser.expanded.';

  // The open tabs and the active one are kept per served root (the server's rootKey), in this browser's
  // localStorage: a restart of the server or of the browser opens the same files again.
  function tabsKey() { return state.rootKey ? TABS_PREFIX + state.rootKey : null; }
  function saveTabs() {
    var key = tabsKey();
    if (!key) return;
    var active = state.active >= 0 && state.tabs[state.active] ? state.tabs[state.active].path : null;
    var pinned = state.tabs.filter(function (t) { return t.pinned; }).map(function (t) { return t.path; });
    try { localStorage.setItem(key, JSON.stringify({ tabs: state.tabs.map(function (t) { return t.path; }), active: active, pinned: pinned })); } catch (e) { /* storage may be off */ }
  }
  // Stored paths that still exist in the tree are kept (all of them when the tree is not known).
  function readTabs() {
    var none = { tabs: [], active: null, pinned: [] };
    try {
      var key = tabsKey();
      var raw = key ? JSON.parse(localStorage.getItem(key) || 'null') : null;
      if (!raw || typeof raw !== 'object') return none;
      var known = function (x) { return typeof x === 'string' && (!state.treePaths.size || state.treePaths.has(x)); };
      return {
        tabs: Array.isArray(raw.tabs) ? raw.tabs.filter(known) : [],
        active: known(raw.active) ? raw.active : null,
        pinned: Array.isArray(raw.pinned) ? raw.pinned.filter(known) : []
      };
    } catch (e) { return none; }
  }

  function tabLabel(path) {
    var parts = path.split('/');
    var name = parts[parts.length - 1];
    var same = state.tabs.filter(function (t) { return t.path.split('/').pop() === name; }).length > 1;
    return same && parts.length > 1 ? parts[parts.length - 2] + '/' + name : name;
  }

  // Pin icon: an outline line drawing (Lucide-style); a pinned tab fills it with currentColor in style.css.
  var PIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>';
  function renderTabs() {
    clear(tabsEl);
    tabsEl.hidden = state.tabs.length === 0;
    state.tabs.forEach(function (t, i) {
      var tab = document.createElement('div');
      tab.className = 'tab' + (i === state.active ? ' active' : '');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(i === state.active));
      tab.dataset.index = String(i);
      tab.dataset.path = t.path;
      tab.title = t.path;
      var name = document.createElement('span');
      name.className = 'tab-name';
      name.textContent = tabLabel(t.path);
      var pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'tab-pin';
      pin.setAttribute('aria-pressed', String(!!t.pinned));
      pin.setAttribute('aria-label', (t.pinned ? 'Unpin tab ' : 'Pin tab ') + t.path);
      pin.title = t.pinned ? 'Unpin tab' : 'Pin tab';
      pin.innerHTML = PIN_ICON; // outline when unpinned; filled through CSS when pinned
      tab.appendChild(name);
      tab.appendChild(pin);
      if (t.pinned) {
        tab.classList.add('pinned'); // a pinned tab has no close button: unpin it first
      } else {
        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'tab-close';
        close.setAttribute('aria-label', 'Close tab ' + t.path);
        close.textContent = '×';
        tab.appendChild(close);
      }
      tabsEl.appendChild(tab);
    });
    saveTabs();
  }

  // Pinned tabs come first, in the order they were pinned or opened; the active tab stays the same file.
  function pinnedFirst(tabs) {
    return tabs.filter(function (t) { return t.pinned; }).concat(tabs.filter(function (t) { return !t.pinned; }));
  }
  function togglePin(i) {
    var t = state.tabs[i];
    if (!t) return;
    var activePath = state.active >= 0 && state.tabs[state.active] ? state.tabs[state.active].path : null;
    t.pinned = !t.pinned;
    state.tabs = pinnedFirst(state.tabs);
    state.active = activePath ? state.tabs.findIndex(function (x) { return x.path === activePath; }) : -1;
    renderTabs();
  }

  // Called by showFile for every navigation: the file being shown belongs to a tab. An open tab is activated;
  // otherwise the active tab is replaced (a plain click), or a first tab is made when none is open.
  function adoptTab(path) {
    if (!path) { state.active = -1; renderTabs(); return; }
    var i = state.tabs.findIndex(function (t) { return t.path === path; });
    if (i === -1) {
      if (state.active >= 0 && state.tabs[state.active] && !state.tabs[state.active].pinned) { state.tabs[state.active] = { path: path, scroll: 0 }; i = state.active; }
      else { state.tabs.push({ path: path, scroll: 0 }); i = state.tabs.length - 1; }
    }
    state.active = i;
    renderTabs();
  }

  function activateTab(i) {
    var t = state.tabs[i];
    if (!t || i === state.active) return;
    history.pushState({}, '', L.buildUrl(t.path, ''));
    return showFile(t.path, '', { scroll: t.scroll || 0 });
  }

  function closeTab(i) {
    if (i < 0 || i >= state.tabs.length || state.tabs[i].pinned) return;
    var wasActive = i === state.active;
    state.tabs.splice(i, 1);
    if (!wasActive) {
      if (i < state.active) state.active -= 1;
      renderTabs();
      return;
    }
    var next = state.tabs[Math.min(i, state.tabs.length - 1)];
    state.active = -1;
    if (next) {
      history.replaceState({}, '', L.buildUrl(next.path, ''));
      showFile(next.path, '', { scroll: next.scroll || 0 });
    } else {
      history.replaceState({}, '', '/');
      showFile(null, '');
    }
  }

  function stepTab(delta) {
    if (state.tabs.length < 2 || state.active < 0) return;
    activateTab((state.active + delta + state.tabs.length) % state.tabs.length);
  }

  tabsEl.addEventListener('click', function (e) {
    var tab = e.target.closest && e.target.closest('.tab');
    if (!tab) return;
    var i = Number(tab.dataset.index);
    if (e.target.closest('.tab-pin')) togglePin(i);
    else if (e.target.closest('.tab-close')) closeTab(i);
    else activateTab(i);
  });
  tabsEl.addEventListener('auxclick', function (e) {
    var tab = e.target.closest && e.target.closest('.tab');
    if (tab && e.button === 1) { e.preventDefault(); closeTab(Number(tab.dataset.index)); }
  });
  tabsEl.addEventListener('mousedown', function (e) { if (e.button === 1) e.preventDefault(); }); // no autoscroll

  // `opts.newTab`: open in a tab of its own (an already open file is just activated).
  function navigate(path, hash, opts) {
    if (opts && opts.newTab && !state.tabs.some(function (t) { return t.path === path; })) {
      state.tabs.push({ path: path, scroll: 0 });
    }
    if (framed && !(opts && opts.newTab)) setSideHidden(true, false);
    history.pushState({}, '', L.buildUrl(path, hash));
    return showFile(path, hash || '');
  }

  // ------------------------------------------------------------ events
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a || e.defaultPrevented || e.button !== 0 || e.shiftKey || e.altKey) return;
    var mod = e.metaKey || e.ctrlKey;
    var internal = a.getAttribute('data-path') || a.getAttribute('data-internal');
    if (internal) {
      e.preventDefault();
      navigate(internal, a.getAttribute('data-hash') || '', { newTab: mod });
      return;
    }
    if (mod) return; // other links keep the browser's own behaviour
    var anchor = a.getAttribute('data-anchor');
    if (anchor !== null) {
      e.preventDefault();
      if (a.classList.contains('dead-link')) return; // no such heading: leave the address alone
      history.pushState({}, '', L.buildUrl(state.current, anchor));
      scrollToHash(anchor);
    }
  });

  // middle click on a file link opens it in a new tab
  document.addEventListener('auxclick', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a || e.button !== 1) return;
    var internal = a.getAttribute('data-path') || a.getAttribute('data-internal');
    if (!internal) return;
    e.preventDefault();
    navigate(internal, a.getAttribute('data-hash') || '', { newTab: true });
  });

  window.addEventListener('popstate', function () {
    var loc = L.parseLocation(location.search, location.hash);
    showFile(loc.file, loc.hash);
  });

  // ------------------------------------------------------------ live reload (PRD 8)
  var live = { down: false, timer: null, pendingSince: 0, source: null, retry: 0, reconnectTimer: null };

  function statusBanner(text) {
    var el = $('#live-status');
    el.textContent = text;
    el.hidden = !text;
  }

  // `opts.reuse`: a Markdown page whose text did not change stays as it is (PRD 8.4). Only live events ask for it;
  // a theme change or a resync draws the page again.
  function reloadCurrent(opts) {
    if (!state.current) return Promise.resolve();
    return showFile(state.current, '', { keepScroll: true, reuse: !!(opts && opts.reuse) });
  }

  // A burst of saves re-renders once: trailing 250 ms debounce, but never wait more than 1 s.
  function scheduleReload() {
    var now = Date.now();
    if (!live.pendingSince) live.pendingSince = now;
    clearTimeout(live.timer);
    var wait = Math.min(250, Math.max(0, 1000 - (now - live.pendingSince)));
    live.timer = setTimeout(function fire() {
      // Never re-render under a navigation that is still loading; try again shortly.
      if (document.body.dataset.state === 'rendering') {
        live.timer = setTimeout(fire, 100);
        return;
      }
      live.pendingSince = 0;
      reloadCurrent({ reuse: true });
    }, wait);
  }

  // A page asked for a data file the whitelist refuses: offer to allow that one file until the server
  // stops (PRD 7.4). The names are written with textContent: the page chooses them.
  function showAllowPrompt(path) {
    var box = $('#allow-prompts');
    if (!box || !path) return;
    var existing = box.children;
    for (var i = 0; i < existing.length; i++) if (existing[i].getAttribute('data-path') === path) return;
    var row = document.createElement('div');
    row.className = 'allow-prompt';
    row.setAttribute('role', 'status');
    row.setAttribute('data-path', path);
    var text = document.createElement('span');
    text.className = 'allow-text';
    text.textContent = 'A page in a preview asked to read ' + path + '.' + (state.current ? ' Open now: ' + state.current + '.' : '');
    var allow = document.createElement('button');
    allow.type = 'button';
    allow.className = 'allow-yes';
    allow.textContent = 'Allow this file';
    var ignore = document.createElement('button');
    ignore.type = 'button';
    ignore.className = 'allow-no';
    ignore.textContent = 'Ignore';
    ignore.addEventListener('click', function () { row.remove(); });
    allow.addEventListener('click', function () {
      allow.disabled = true;
      fetch('/api/allow?path=' + encodeURIComponent(path), { method: 'POST' }).then(function (r) {
        if (!r.ok) throw new Error('refused');
        row.remove();
        reloadHtml();
      }).catch(function () { text.textContent = 'Could not allow ' + path + '.'; allow.disabled = false; });
    });
    row.appendChild(text);
    row.appendChild(allow);
    row.appendChild(ignore);
    box.appendChild(row);
  }

  function loadPendingDenials() {
    return fetch('/api/denied').then(function (r) { return r.ok ? r.json() : { paths: [] }; })
      .then(function (d) { (d.paths || []).forEach(showAllowPrompt); })
      .catch(function () { /* the next event announces it */ });
  }

  // The open HTML page has a frame with an opaque origin, so a script in it (`src/frame_scroll.js`) reports two things.
  // Its scroll position (PRD 8.4): the last report goes back after a reload, the value is only echoed. And a shortcut
  // pressed while the focus is in the frame (PRD 7.5): it is handled here as if it was pressed in the viewer.
  var frameScroll = null; // { path, positions }
  window.addEventListener('message', function (e) {
    var frame = els.preview.querySelector('iframe.html-frame');
    if (!frame || e.source !== frame.contentWindow || !e.data || e.data.type !== 'docs-browser-scroll' || !e.ports[0]) return;
    var port = e.ports[0];
    var path = state.current;
    frameFind = { frame: frame, port: port };
    port.onmessage = function (m) {
      if (state.current !== path || !m.data) return;
      if (m.data.found) { if (!findEl.hidden) showCount(m.data.found.count, m.data.found.index); return; }
      if (m.data.positions) frameScroll = { path: path, positions: m.data.positions };
      // only while the focus is there: a page cannot press keys in a dialog or a field of the viewer
      else if (m.data.key && document.activeElement === frame) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', Object.assign({}, m.data.key, { bubbles: true, cancelable: true })));
      }
    };
    if (frameScroll && frameScroll.path === path) port.postMessage({ restore: frameScroll.positions });
    refreshFind();
  });

  // ------------------------------------------------------------ find in the document (PRD 7.7)
  var findEl = $('#find');
  var findInput = $('#find-input');
  var findAt = 0, findCount = 0;
  var frameFind = null; // { frame, port } of the HTML page that is shown
  var findFocus = null;
  function showCount(count, index) {
    findCount = count;
    findAt = index;
    $('#find-count').textContent = !findInput.value ? '' : count ? (index + 1) + ' / ' + count + (count >= DocsFind.MAX ? '+' : '') : 'No results';
  }
  // `jump`: 'new' goes to the first match from here, 'go' to match `findAt`, nothing only marks again.
  function runFind(jump) {
    if (findEl.hidden) return;
    var query = findInput.value;
    var frame = els.preview.querySelector('iframe.html-frame');
    if (textWindow) textWindow.onDraw = null;
    DocsFind.paint([]);
    if (frame) {
      if (frameFind && frameFind.frame === frame) frameFind.port.postMessage({ find: { query: query, index: findAt, jump: jump } });
    } else if (textWindow && textWindow.pre.isConnected) {
      findInText(textWindow, query, jump);
    } else {
      var all = DocsFind.ranges(els.preview, query);
      var i = jump === 'new' ? DocsFind.firstFrom(all, $('#main').getBoundingClientRect().top) : Math.max(0, Math.min(findAt, all.length - 1));
      DocsFind.paint(all, all[i]);
      if (jump && all[i]) DocsFind.reveal(all[i], $('#main'));
      showCount(all.length, i);
    }
  }
  // A long text file has only the rows near the view, so the file's lines are searched and the rows marked as they come.
  function findInText(view, query, jump) {
    var hits = [];
    for (var n = 0; n < view.lines.length && hits.length < DocsFind.MAX; n++) {
      DocsFind.matches(view.lines[n], query).forEach(function (at, nth) { hits.push({ line: n, nth: nth }); });
    }
    if (hits.length > DocsFind.MAX) hits.length = DocsFind.MAX;
    var i = Math.max(0, Math.min(findAt, hits.length - 1));
    if (jump === 'new') {
      var from = view.from();
      i = 0;
      for (var k = 0; k < hits.length; k++) if (hits[k].line >= from) { i = k; break; }
    }
    var hit = hits[i];
    var lines = {};
    hits.forEach(function (h) { lines[h.line] = true; });
    function mark() {
      var all = [], current = null;
      Object.keys(lines).forEach(function (line) {
        var row = view.row(Number(line));
        if (!row) return;
        var found = DocsFind.ranges(row.querySelector('.tc'), query);
        if (hit && Number(line) === hit.line) current = found[hit.nth];
        all = all.concat(found);
      });
      DocsFind.paint(all, current);
      return current;
    }
    if (jump && hit) view.goTo(hit.line);
    var current = mark();
    if (jump && current) DocsFind.reveal(current, $('#main'));
    view.onDraw = mark;
    showCount(hits.length, i);
  }
  // The open file was drawn again: the same match is marked and the reader stays where they are.
  function refreshFind() { runFind(''); }
  function openFind() {
    var tree = els.preview.querySelector('.json-find');
    if (tree && !tree.disabled) { tree.focus(); tree.select(); return; }
    if (!state.current || L.isImage(state.current) || L.isPdf(state.current)) return;
    if (findEl.hidden) findFocus = document.activeElement;
    findEl.hidden = false;
    findInput.focus();
    findInput.select();
    findAt = 0;
    runFind(findInput.value ? 'new' : '');
  }
  function closeFind() {
    if (findEl.hidden) return;
    var hadFocus = findEl.contains(document.activeElement);
    findInput.value = '';
    runFind(''); // clears the marks, in the page of an HTML preview too
    findEl.hidden = true;
    showCount(0, 0);
    if (hadFocus && findFocus && findFocus.isConnected) findFocus.focus();
  }
  function stepFind(by) {
    if (!findCount) return;
    findAt = (findAt + by + findCount) % findCount;
    runFind('go');
  }
  var findTimer = 0;
  findInput.addEventListener('input', function () {
    clearTimeout(findTimer);
    findTimer = setTimeout(function () { findAt = 0; runFind('new'); }, 150);
  });
  findInput.addEventListener('keydown', function (e) {
    if (e.isComposing) return;
    if (e.key === 'Enter') stepFind(e.shiftKey ? -1 : 1);
    else if (e.key === 'Escape') closeFind();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  $('#find-next').addEventListener('click', function () { stepFind(1); });
  $('#find-prev').addEventListener('click', function () { stepFind(-1); });
  $('#find-close').addEventListener('click', closeFind);

  function reloadHtml() {
    var frame = els.preview.querySelector('iframe.html-frame');
    if (frame) frame.src = frame.src;
  }

  function resync() {
    return loadTree().then(function () { return reloadCurrent(); }).catch(function () { /* the next event retries */ });
  }

  function handleLive(ev) {
    var current = state.current;
    switch (ev.type) {
      case 'changed':
        scheduleStatus(); // an edit changes a file's state (changed and not staged)
        if (!current) return;
        if (ev.path === current) {
          if (L.isHtml(current)) reloadHtml(); else scheduleReload();
        } else if (L.isHtml(current) && !L.isSupported(ev.path)) {
          reloadHtml(); // an asset of the open HTML page (CSS, JS, image)
        }
        break;
      case 'removed':
        if (ev.path === current) {
          // Cancel a pending or running re-render first, or it would overwrite this state with an error.
          clearTimeout(live.timer);
          live.pendingSince = 0;
          state.token++;
          state.missing = true;
          state.place = state.place || takePlace(); // it may come back (a save that removes the file first)
          showState('File no longer exists');
          setReady();
        }
        break;
      case 'tree':
        loadTree().then(function () {
          if (state.current && state.missing && state.treePaths.has(state.current)) {
            state.missing = false;
            scheduleReload(); // the file is back: restore the preview
          }
        }).catch(function () { /* the next event retries */ });
        break;
      case 'git':
        // The index, HEAD or refs changed (a stage or a commit): the open file's marks and info may be stale (PRD 8.3),
        // and the tree's states too.
        scheduleStatus();
        if (current && !state.missing) {
          // HTML, image and PDF previews show no git state: they are not reloaded (PRD 8.4), only the file info is.
          if (L.isImage(current) || L.isPdf(current) || (L.isHtml(current) && !L.isPreviewText(current))) loadInfo(current, state.token);
          else scheduleReload();
        }
        break;
      case 'denied': showAllowPrompt(ev.path); break;
      case 'resync': resync(); break;
      case 'unavailable': statusBanner('Live reload unavailable'); break;
      case 'bye': statusBanner('Server stopped'); break;
      default: break;
    }
  }

  function connectLive() {
    if (!window.EventSource) return;
    if (live.source) live.source.close();
    var source = new EventSource('/api/events');
    live.source = source;
    source.onopen = function () {
      live.retry = 0;
      if (live.down) {
        live.down = false;
        statusBanner('');
        resync(); // events may have been missed while the connection was down
      }
    };
    source.onmessage = function (m) {
      var ev;
      try { ev = JSON.parse(m.data); } catch (e) { return; }
      handleLive(ev);
    };
    source.onerror = function () {
      live.down = true;
      if (source.readyState === EventSource.CLOSED) {
        // The browser gave up (for example a 503 because the server is at its stream limit):
        // reconnect by hand with a growing delay, and do not claim that it is retrying meanwhile.
        statusBanner('Live reload unavailable');
        live.retry = Math.min(live.retry + 1, 5);
        clearTimeout(live.reconnectTimer);
        live.reconnectTimer = setTimeout(connectLive, 1000 * Math.pow(2, live.retry));
      } else {
        // EventSource reconnects by itself; keep the last rendered content and say so.
        statusBanner('Server unreachable, retrying');
      }
    };
  }

  // ------------------------------------------------------------ sidebar resizer (PRD 5)
  var SIDEBAR_KEY = 'docs-browser.sidebarWidth';
  var resizer = $('#resizer');
  var preferredWidth = L.SIDEBAR_DEFAULT; // what the user chose; kept when the window shrinks and grows back
  var sidebarWidth = L.SIDEBAR_DEFAULT;   // what is applied now: the preferred width within today's limits
  var activePointer = null;
  var dragStartX = 0;
  var dragStartWidth = 0;

  function renderSidebar(save) {
    sidebarWidth = L.clampSidebarWidth(preferredWidth, window.innerWidth);
    document.documentElement.style.setProperty('--side', sidebarWidth + 'px');
    resizer.setAttribute('aria-valuenow', String(sidebarWidth));
    resizer.setAttribute('aria-valuemin', String(L.SIDEBAR_MIN));
    resizer.setAttribute('aria-valuemax', String(L.clampSidebarWidth(1e6, window.innerWidth)));
    if (save) {
      try { localStorage.setItem(SIDEBAR_KEY, String(preferredWidth)); } catch (e) { /* storage may be off */ }
    }
  }

  function setSidebar(px, save) {
    preferredWidth = L.clampSidebarWidth(px, window.innerWidth);
    renderSidebar(save);
  }

  // Ends a drag however it ended: release, cancel, lost capture or the window losing focus.
  function finishDrag() {
    if (activePointer === null) return;
    activePointer = null;
    document.body.classList.remove('resizing');
    renderSidebar(true);
  }

  resizer.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || activePointer !== null) return; // one pointer at a time
    e.preventDefault();
    try { resizer.setPointerCapture(e.pointerId); } catch (err) { /* the drag still works while the pointer stays over the divider */ }
    activePointer = e.pointerId;
    dragStartX = e.clientX;
    dragStartWidth = sidebarWidth;
    document.body.classList.add('resizing');
  });
  resizer.addEventListener('pointermove', function (e) {
    if (e.pointerId !== activePointer) return;
    setSidebar(dragStartWidth + (e.clientX - dragStartX), false);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (name) {
    resizer.addEventListener(name, function (e) {
      if (e.pointerId === activePointer) finishDrag();
    });
  });
  window.addEventListener('blur', finishDrag);
  resizer.addEventListener('dblclick', function () { setSidebar(L.SIDEBAR_DEFAULT, true); });
  resizer.addEventListener('keydown', function (e) {
    var step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowLeft') setSidebar(sidebarWidth - step, true);
    else if (e.key === 'ArrowRight') setSidebar(sidebarWidth + step, true);
    else if (e.key === 'Home') setSidebar(L.SIDEBAR_DEFAULT, true);
    else return;
    e.preventDefault();
  });
  window.addEventListener('resize', function () { renderSidebar(false); });

  (function restoreSidebar() {
    var saved = null;
    try { saved = L.parseStoredWidth(localStorage.getItem(SIDEBAR_KEY)); } catch (e) { /* storage may be off */ }
    preferredWidth = saved === null ? L.SIDEBAR_DEFAULT : saved;
    renderSidebar(false);
  })();

  // ------------------------------------------------------------ hiding the file list (PRD 7.3)
  var SIDE_HIDDEN_KEY = 'docs-browser.sidebarHidden';
  var sideToggle = $('#sidebar-toggle');
  function setSideHidden(on, save) {
    if (on && $('#sidebar').contains(document.activeElement)) document.activeElement.blur();
    document.body.classList.toggle('side-hidden', on);
    sideToggle.setAttribute('aria-expanded', String(!on));
    if (save) { try { localStorage.setItem(SIDE_HIDDEN_KEY, on ? '1' : '0'); } catch (e) { /* storage may be off */ } }
  }
  // In a frame of another page (--allow-frame) the list is only for choosing: it goes when a file opens, and
  // that is not the person's setting for the viewer on its own.
  var framed = window.parent !== window;
  function toggleSide() { setSideHidden(!document.body.classList.contains('side-hidden'), !framed); }
  sideToggle.addEventListener('click', toggleSide);
  try { setSideHidden(!framed && localStorage.getItem(SIDE_HIDDEN_KEY) === '1', false); } catch (e) { /* storage may be off */ }

  // ------------------------------------------------------------ outline (PRD 7.4)
  var OUTLINE_KEY = 'docs-browser.outlinePinned';
  var outlineWrap = $('#outline-wrap');
  var outlineEl = $('#outline');
  var outlineBtn = $('#outline-toggle');
  function updateOutline() {
    clear(outlineEl);
    var heads = els.preview.classList.contains('wide') ? [] : els.preview.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]');
    outlineWrap.hidden = heads.length === 0;
    Array.prototype.forEach.call(heads, function (h) {
      var hash = h.id.slice(ID_PREFIX.length);
      var a = document.createElement('a');
      a.className = 'l' + h.tagName.charAt(1);
      a.href = L.buildUrl(state.current, hash);
      a.dataset.anchor = hash;
      a.textContent = h.textContent;
      outlineEl.appendChild(a);
    });
    markCurrentHeading();
  }
  function markCurrentHeading() {
    var links = outlineEl.querySelectorAll('a');
    if (!links.length) return;
    var limit = $('#main').getBoundingClientRect().top + 48;
    var current = -1;
    var heads = els.preview.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]');
    for (var i = 0; i < heads.length; i++) { if (heads[i].getBoundingClientRect().top <= limit) current = i; else break; }
    if (current < 0) current = 0;
    Array.prototype.forEach.call(links, function (a, i) { a.classList.toggle('current', i === current); });
  }
  var spyFrame = 0;
  $('#main').addEventListener('scroll', function () {
    if (spyFrame) return;
    spyFrame = requestAnimationFrame(function () { spyFrame = 0; markCurrentHeading(); });
  });
  var outlineTimer = null;
  new MutationObserver(function () { clearTimeout(outlineTimer); outlineTimer = setTimeout(updateOutline, 0); })
    .observe(els.preview, { childList: true });
  function setPinned(on, save) {
    outlineWrap.classList.toggle('pinned', on);
    outlineBtn.setAttribute('aria-pressed', String(on));
    var co = $('#set-outline'); if (co) co.checked = on;
    if (save) { try { localStorage.setItem(OUTLINE_KEY, on ? '1' : '0'); } catch (e) { /* storage may be off */ } }
  }
  outlineBtn.addEventListener('click', function () { setPinned(!outlineWrap.classList.contains('pinned'), true); });
  try { setPinned(localStorage.getItem(OUTLINE_KEY) === '1', false); } catch (e) { /* storage may be off */ }

  // The panel itself never scrolls, only #side-scroll does. Some browsers still scroll an overflow:hidden
  // box when a child gets focus; put it back so the search box and buttons cannot slide out of view.
  $('#sidebar').addEventListener('scroll', function () {
    var sb = $('#sidebar');
    if (sb.scrollLeft !== 0) sb.scrollLeft = 0;
    if (sb.scrollTop !== 0) sb.scrollTop = 0;
  });

  // ------------------------------------------------------------ wrap toggle for the left panel
  var WRAP_KEY = 'docs-browser.wrapNames';
  var wrapBtn = $('#wrap-toggle');
  function setWrap(on, save) {
    $('#sidebar').classList.toggle('nowrap', !on);
    wrapBtn.setAttribute('aria-pressed', String(on));
    wrapBtn.title = on ? 'Long names wrap (click: one line per name)' : 'One line per name, scroll sideways (click: wrap)';
    var cw = $('#set-wrap'); if (cw) cw.checked = on;
    if (save) { try { localStorage.setItem(WRAP_KEY, on ? '1' : '0'); } catch (e) { /* storage may be off */ } }
  }
  wrapBtn.addEventListener('click', function () { setWrap(wrapBtn.getAttribute('aria-pressed') !== 'true', true); });
  try { setWrap(localStorage.getItem(WRAP_KEY) !== '0', false); } catch (e) { /* storage may be off */ }

  // ------------------------------------------------------------ copy the file name (PRD 7.4)
  var copyWrap = $('#copy-wrap'), copyToggle = $('#copy-toggle'), copyMenu = $('#copy-menu');
  var copyTimer = null;
  var ABSOLUTE_ITEMS = ['fullFile', 'fullFolder'];
  // ------------------------------------------------------------ path bar (PRD 7.5)
  // The path of the open file, under the tab bar and above the scrolling preview. The file name is always
  // whole; the folders shorten from the left to fit the width (L.fitFolder). The tooltip is the full path
  // once the server has sent it (loadInfo), else the relative path.
  var pathBar = $('#pathbar');
  var pathDir = pathBar.querySelector('.pb-dir');
  var pathName = pathBar.querySelector('.pb-name');
  function fitPathBar() {
    var rel = state.current || '';
    pathBar.hidden = !rel;
    if (!rel) { pathDir.textContent = ''; pathName.textContent = ''; return; }
    var cut = rel.lastIndexOf('/');
    var folder = cut === -1 ? '' : rel.slice(0, cut);
    pathName.textContent = rel.slice(cut + 1);
    pathBar.title = state.absolutePath || rel;
    pathDir.textContent = L.fitFolder(folder, function (text) {
      pathDir.textContent = text;
      return pathDir.scrollWidth <= pathDir.clientWidth;
    });
  }
  if (window.ResizeObserver) new ResizeObserver(function () { if (state.current) fitPathBar(); }).observe(pathBar);

  function updateCopyButton() {
    copyWrap.hidden = !state.current;
    setCopyMenuOpen(false);
    updateCopyMenu();
  }
  // The two full-path items need the absolute path, which only a loopback server sends (PRD 7.3).
  function updateCopyMenu() {
    copyMenu.querySelectorAll('button[data-copy]').forEach(function (b) {
      var needsAbsolute = ABSOLUTE_ITEMS.indexOf(b.dataset.copy) !== -1;
      b.disabled = needsAbsolute && !state.absolutePath;
      b.title = b.disabled ? 'Needs the server on this computer' : '';
    });
  }
  function setCopyMenuOpen(open) {
    copyMenu.hidden = !open;
    copyToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  // The text of one copy item for the open file, or null when it is not available.
  function copyValue(kind) {
    if (!state.current) return null;
    if (kind === 'name') return L.fileName(state.current);
    if (kind === 'relFile') return state.current;
    if (kind === 'relFolder') return L.parentFolder(state.current);
    if (!state.absolutePath) return null;
    if (kind === 'fullFile') return state.absolutePath;
    if (kind === 'fullFolder') return L.parentFolder(state.absolutePath);
    return null;
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* fall through */ }
      ta.remove();
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }
  copyToggle.addEventListener('click', function () { setCopyMenuOpen(copyMenu.hidden); });
  // a click outside the menu, or Escape, closes it
  document.addEventListener('click', function (e) { if (!copyWrap.contains(e.target)) setCopyMenuOpen(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !copyMenu.hidden) { setCopyMenuOpen(false); copyToggle.focus(); }
  });
  // Copies one of the five values and flashes the result on the toggle. The menu and the `c` key share it.
  function copyChosen(kind) {
    var text = copyValue(kind);
    if (text === null) return;
    setCopyMenuOpen(false);
    copyText(text).then(function () {
      copyToggle.classList.add('copied');
      copyToggle.textContent = '\u2713';
    }, function () {
      copyToggle.textContent = '!';
    }).then(function () {
      clearTimeout(copyTimer);
      copyTimer = setTimeout(function () { copyToggle.classList.remove('copied'); copyToggle.textContent = '\u2750'; }, 1200);
    });
  }

  copyMenu.addEventListener('click', function (e) {
    var item = e.target.closest('button[data-copy]');
    if (!item || item.disabled) return;
    copyChosen(item.dataset.copy);
  });

  // ------------------------------------------------------------ settings (PRD 5, Settings)
  var WIDE_KEY = 'docs-browser.fullWidth';
  var settingsEl = $('#settings');
  var lastFocus = null;
  function setWide(on, save) {
    document.body.classList.toggle('fullwidth', on);
    $('#set-wide').checked = on;
    if (save) { try { localStorage.setItem(WIDE_KEY, on ? '1' : '0'); } catch (e) { /* storage may be off */ } }
  }
  try { setWide(localStorage.getItem(WIDE_KEY) === '1', false); } catch (e) { /* storage may be off */ }
  $('#set-wrap').checked = wrapBtn.getAttribute('aria-pressed') === 'true';
  $('#set-outline').checked = outlineWrap.classList.contains('pinned');
  function openSettings() { lastFocus = document.activeElement; settingsEl.hidden = false; $('#settings-close').focus(); }
  function closeSettings() { settingsEl.hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  $('#settings-open').addEventListener('click', openSettings);
  $('#settings-close').addEventListener('click', closeSettings);
  settingsEl.addEventListener('click', function (e) { if (e.target === settingsEl) closeSettings(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !settingsEl.hidden) closeSettings(); });
  $('#set-wrap').addEventListener('change', function (e) { setWrap(e.target.checked, true); });
  $('#set-outline').addEventListener('change', function (e) { setPinned(e.target.checked, true); });
  $('#set-wide').addEventListener('change', function (e) { setWide(e.target.checked, true); });
  $('#settings-reset').addEventListener('click', function () {
    [WRAP_KEY, OUTLINE_KEY, WIDE_KEY, SIDEBAR_KEY, SIDE_HIDDEN_KEY].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
    setWrap(true, false); setPinned(false, false); setWide(false, false); setSideHidden(false, false); setSidebar(L.SIDEBAR_DEFAULT, false); switchTheme(null, true);
    forgetExpanded();
    state.expanded = new Set();
    renderTree();
  });

  // ------------------------------------------------------------ search and folder buttons (PRD 7.3)
  var searchInput = $('#search');
  var modeNames = $('#mode-names');
  var modeContents = $('#mode-contents');
  var resultsEl = $('#search-results');
  var searchSeq = 0;
  var searchTimer = null;

  function setMode(mode) {
    state.mode = mode;
    modeNames.setAttribute('aria-pressed', String(mode === 'names'));
    modeContents.setAttribute('aria-pressed', String(mode === 'contents'));
    searchInput.placeholder = mode === 'names' ? 'Search file names  ( / )' : 'Search inside files  ( / )';
    var contents = mode === 'contents';
    resultsEl.hidden = !contents;
    els.tree.hidden = contents;
    $('#expand-all').disabled = contents;
    $('#collapse-all').disabled = contents;
    if (contents) { scheduleSearch(0); } else { clear(resultsEl); renderTree(); markSelected(false); }
  }

  function note(text) {
    clear(resultsEl);
    var d = document.createElement('div');
    d.className = 'results-note';
    d.textContent = text;
    resultsEl.appendChild(d);
  }

  function scheduleSearch(delay) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, delay);
  }

  async function runSearch() {
    var q = state.query.trim();
    var seq = ++searchSeq;
    if ([...q].length < 2) { note(q ? 'Type at least 2 characters' : 'Type to search inside the Markdown and HTML files'); return; }
    var data;
    try {
      var res = await fetch('/api/search?q=' + encodeURIComponent(q));
      if (seq !== searchSeq) return;
      if (!res.ok) { note('Search failed (' + res.status + ')'); return; }
      data = await res.json();
    } catch (e) { if (seq === searchSeq) note('Search failed: server unreachable'); return; }
    if (seq !== searchSeq) return;
    clear(resultsEl);
    if (!data.results.length) { note('No file contains "' + data.query + '"'); return; }
    data.results.forEach(function (r) {
      var a = document.createElement('a');
      a.className = 'result';
      a.href = L.buildUrl(r.path, '');
      a.dataset.path = r.path;
      a.title = r.path;
      var head = document.createElement('div');
      head.className = 'result-path';
      head.textContent = r.path;
      var cnt = document.createElement('span');
      cnt.className = 'result-count';
      cnt.textContent = r.count + (r.count === 1 ? ' line' : ' lines');
      head.appendChild(cnt);
      a.appendChild(head);
      r.matches.forEach(function (m) {
        var line = document.createElement('div');
        line.className = 'result-line';
        var no = document.createElement('span');
        no.className = 'lineno';
        no.textContent = m.line + ':';
        line.appendChild(no);
        line.appendChild(document.createTextNode((m.more_before ? '…' : '') + m.before));
        var mark = document.createElement('mark');
        mark.textContent = m.hit;
        line.appendChild(mark);
        line.appendChild(document.createTextNode(m.after + (m.more_after ? '…' : '')));
        a.appendChild(line);
      });
      resultsEl.appendChild(a);
    });
    if (data.truncated) note('Showing the first ' + data.results.length + ' files; narrow the query to see more');
    else if (data.results.length) { /* complete */ }
  }

  searchInput.addEventListener('input', function () {
    state.query = searchInput.value;
    if (state.mode === 'names') { renderTree(); } else { scheduleSearch(250); }
  });
  searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { searchInput.value = ''; state.query = ''; searchInput.blur(); if (state.mode === 'names') renderTree(); else scheduleSearch(0); }
  });
  modeNames.addEventListener('click', function () { setMode('names'); });
  modeContents.addEventListener('click', function () { setMode('contents'); });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    var typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setSideHidden(false, true); searchInput.focus(); searchInput.select(); }
  });
  $('#expand-all').addEventListener('click', function () {
    state.expanded = new Set(L.collectDirs(state.tree));
    renderTree();
  });
  $('#collapse-all').addEventListener('click', function () {
    state.expanded = new Set();
    renderTree();
  });

  // ------------------------------------------------------------ full-screen diagram (PRD 7.4)
  var diagramEl = $('#diagram-view'), diagramStage = $('#diagram-stage'), diagramPan = $('#diagram-pan');
  var dv = { x: 0, y: 0, s: 1, w: 0, h: 0, fit: 1 };
  var dvCap = 4; // fit never scales above this: 4 for a diagram, 1 for a picture
  function dvApply() {
    diagramPan.style.transform = 'translate(' + dv.x + 'px,' + dv.y + 'px) scale(' + dv.s + ')';
    $('#diagram-zoom').textContent = Math.round(dv.s * 100) + '%';
    diagramEl.dataset.scale = String(dv.s);
  }
  function dvZoomAt(factor, cx, cy) {
    var v = L.zoomView(dv, factor, cx, cy);
    dv.x = v.x; dv.y = v.y; dv.s = v.s; dvApply();
  }
  function dvFit() {
    var vw = diagramStage.clientWidth, vh = diagramStage.clientHeight;
    var s = L.fitScale(vw, vh, dv.w, dv.h, dvCap);
    dv.fit = s; dv.s = s; dv.x = (vw - dv.w * s) / 2; dv.y = (vh - dv.h * s) / 2; dvApply();
  }
  function openDiagram(block) {
    var svg = block.querySelector('svg');
    if (!svg) return;
    var vb = svg.viewBox && svg.viewBox.baseVal;
    var box = svg.getBoundingClientRect();
    dv.w = (vb && vb.width) || box.width || 800; dv.h = (vb && vb.height) || box.height || 600;
    clear(diagramPan);
    dvCap = 4;
    dvLabel('Diagram');
    var copy = svg.cloneNode(true);
    copy.setAttribute('width', dv.w); copy.setAttribute('height', dv.h);
    copy.style.maxWidth = 'none';
    diagramPan.appendChild(copy);
    lastFocus = document.activeElement;
    diagramEl.hidden = false;
    dvFit();
    $('#diagram-close').focus();
  }
  function dvLabel(kind) {
    diagramEl.setAttribute('aria-label', kind + ', full screen');
    $('#diagram-close').setAttribute('aria-label', 'Close ' + kind.toLowerCase());
  }
  // Image viewer (PRD 7.4): the same viewer, showing a copy of a picture of the preview at its natural size.
  function openImage(img) {
    var w = img.naturalWidth, h = img.naturalHeight;
    if (!(w > 0 && h > 0)) return; // not loaded, or broken: nothing to show
    dv.w = w; dv.h = h; dvCap = 1;
    clear(diagramPan);
    dvLabel('Image');
    var copy = document.createElement('img');
    copy.src = img.currentSrc || img.src; copy.alt = img.alt || '';
    copy.width = w; copy.height = h; copy.draggable = false;
    diagramPan.appendChild(copy);
    lastFocus = document.activeElement;
    diagramEl.hidden = false;
    dvFit();
    $('#diagram-close').focus();
  }
  // A picture that opens the viewer gets a zoom-in cursor (CSS, `.zoomable`) and can be focused for Enter.
  function markZoomable() {
    Array.prototype.forEach.call(els.preview.querySelectorAll('img'), function (img) {
      if (!viewable(img)) return;
      img.classList.add('zoomable'); img.tabIndex = 0;
      img.setAttribute('title', img.getAttribute('title') || 'Click to zoom');
    });
  }
  function viewable(img) {
    return img && img.tagName === 'IMG' && !img.closest('a, .badge, .mermaid, #diagram-view') && els.preview.contains(img);
  }
  els.preview.addEventListener('click', function (e) {
    if (e.button === 0 && viewable(e.target)) openImage(e.target);
  });
  els.preview.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('zoomable') && viewable(e.target)) openImage(e.target);
  });
  function closeDiagram() {
    diagramEl.hidden = true; clear(diagramPan);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  $('#diagram-close').addEventListener('click', closeDiagram);
  $('#diagram-fit').addEventListener('click', dvFit);
  $('#diagram-in').addEventListener('click', function () { dvZoomAt(1.25, diagramStage.clientWidth / 2, diagramStage.clientHeight / 2); });
  $('#diagram-out').addEventListener('click', function () { dvZoomAt(0.8, diagramStage.clientWidth / 2, diagramStage.clientHeight / 2); });
  diagramStage.addEventListener('wheel', function (e) {
    e.preventDefault();
    var r = diagramStage.getBoundingClientRect();
    var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    dvZoomAt(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  var dvDrag = null;
  diagramStage.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    dvDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: dv.x, oy: dv.y };
    diagramStage.setPointerCapture(e.pointerId); diagramStage.classList.add('dragging');
  });
  diagramStage.addEventListener('pointermove', function (e) {
    if (!dvDrag || e.pointerId !== dvDrag.id) return;
    dv.x = dvDrag.ox + (e.clientX - dvDrag.x); dv.y = dvDrag.oy + (e.clientY - dvDrag.y); dvApply();
  });
  function dvEnd(e) { if (dvDrag && e.pointerId === dvDrag.id) { dvDrag = null; diagramStage.classList.remove('dragging'); } }
  diagramStage.addEventListener('pointerup', dvEnd);
  diagramStage.addEventListener('pointercancel', dvEnd);
  diagramStage.addEventListener('dblclick', dvFit);
  window.addEventListener('resize', function () { if (!diagramEl.hidden) dvFit(); });

  // ------------------------------------------------------------ keyboard shortcuts (PRD 7.5)
  var shortcutsEl = $('#shortcuts');
  function openShortcuts() { lastFocus = document.activeElement; shortcutsEl.hidden = false; $('#shortcuts-close').focus(); }
  function closeShortcuts() { shortcutsEl.hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  $('#shortcuts-close').addEventListener('click', closeShortcuts);
  shortcutsEl.addEventListener('click', function (e) { if (e.target === shortcutsEl) closeShortcuts(); });
  $('#settings-shortcuts').addEventListener('click', function () { closeSettings(); openShortcuts(); });
  $('#shortcuts-open').addEventListener('click', openShortcuts);

  function focusSearch() { searchInput.focus(); searchInput.select(); }

  // ------------------------------------------------------------ quick open (PRD 7.5)
  var quickEl = $('#quick');
  var quickInput = $('#quick-input');
  var quickList = $('#quick-list');
  var QUICK_LIMIT = 50;
  var quickResults = [];
  var quickIndex = 0;
  function quickOpen() { return !quickEl.hidden; }
  function openQuick() {
    lastFocus = document.activeElement;
    quickEl.hidden = false;
    quickInput.value = '';
    renderQuick();
    quickInput.focus();
  }
  function closeQuick() {
    quickEl.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function renderQuick() {
    var query = quickInput.value;
    quickResults = query.trim() ? L.fuzzyFiles(state.tree, query).slice(0, QUICK_LIMIT) : [];
    quickIndex = 0;
    quickList.textContent = '';
    if (!quickResults.length) {
      var li = document.createElement('li');
      li.className = 'quick-empty';
      li.textContent = query.trim() ? 'No file name matches' : 'Type part of a file name';
      quickList.appendChild(li);
      return;
    }
    quickResults.forEach(function (r, i) {
      var li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.dataset.index = String(i);
      li.title = r.path;
      fuzzyLabel(r).forEach(function (span) { li.appendChild(span); });
      quickList.appendChild(li);
    });
    markQuick();
  }
  function markQuick() {
    var items = quickList.querySelectorAll('li[role="option"]');
    for (var i = 0; i < items.length; i++) {
      var on = i === quickIndex;
      items[i].classList.toggle('active', on);
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) items[i].scrollIntoView({ block: 'nearest' });
    }
  }
  // Enter opens in the active tab; Shift Enter (or a click with Ctrl/Cmd or Shift) in a tab of its own.
  function chooseQuick(newTab) {
    var r = quickResults[quickIndex];
    if (!r) return;
    closeQuick();
    navigate(r.path, '', { newTab: newTab });
  }
  quickInput.addEventListener('input', renderQuick);
  quickList.addEventListener('mousemove', function (e) {
    var li = e.target.closest && e.target.closest('li[role="option"]');
    if (li && Number(li.dataset.index) !== quickIndex) { quickIndex = Number(li.dataset.index); markQuick(); }
  });
  quickList.addEventListener('click', function (e) {
    var li = e.target.closest && e.target.closest('li[role="option"]');
    if (!li) return;
    quickIndex = Number(li.dataset.index);
    chooseQuick(e.shiftKey || e.metaKey || e.ctrlKey);
  });
  quickEl.addEventListener('click', function (e) { if (e.target === quickEl) closeQuick(); });
  function quickKey(e) {
    if (e.isComposing) return;
    var n = quickResults.length;
    if (e.key === 'Escape') { closeQuick(); }
    else if (e.key === 'Enter') { chooseQuick(e.shiftKey); }
    else if (e.key === 'ArrowDown' && n) { quickIndex = (quickIndex + 1) % n; markQuick(); }
    else if (e.key === 'ArrowUp' && n) { quickIndex = (quickIndex - 1 + n) % n; markQuick(); }
    else return;
    e.preventDefault();
  }

  // In a frame, an Escape with nothing left to close is for the page around it, which cannot hear it (PRD 7.5).
  // Looked at before any other listener: one of them may just have closed what the key was for.
  var escapeIsFree = false;
  window.addEventListener('keydown', function (e) {
    escapeIsFree = e.key === 'Escape' && !e.isComposing && framed && diagramEl.hidden && shortcutsEl.hidden && settingsEl.hidden
      && copyMenu.hidden && findEl.hidden && !quickOpen();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!diagramEl.hidden) {
      var dk = e.key;
      if (dk === 'Escape') closeDiagram();
      else if (dk === '+' || dk === '=') dvZoomAt(1.25, diagramStage.clientWidth / 2, diagramStage.clientHeight / 2);
      else if (dk === '-' || dk === '_') dvZoomAt(0.8, diagramStage.clientWidth / 2, diagramStage.clientHeight / 2);
      else if (dk === '0') dvFit();
      else if (dk !== 'Tab') return;
      if (dk !== 'Tab') e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && !shortcutsEl.hidden) { closeShortcuts(); return; }
    if (!settingsEl.hidden || !shortcutsEl.hidden) return;
    var mod = e.metaKey || e.ctrlKey;
    var key = e.key || '';
    if (quickOpen()) {
      if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === 'k') { e.preventDefault(); closeQuick(); return; }
      if (e.target === quickInput || e.target === document.body) quickKey(e);
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === 'k') { e.preventDefault(); openQuick(); return; }
    if (e.altKey && !mod && e.code === 'KeyW') { e.preventDefault(); closeTab(state.active); return; }
    var t = e.target;
    var typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (typing || mod || e.altKey) return;
    var main = $('#main');
    switch (key) {
      case '[': stepTab(-1); break;
      case ']': stepTab(1); break;
      case 'j': main.scrollBy(0, 80); break;
      case 'k': main.scrollBy(0, -80); break;
      case 'q': closeTab(state.active); break; // as Alt W: a pinned tab stays
      case 'g': main.scrollTop = 0; break;
      case 'G': scrollToEnd(); break;
      case 'p': openQuick(); break; // as Cmd/Ctrl K, which some browsers keep for themselves
      case 'b': toggleSide(); break;
      case 'f': openFind(); break; // Cmd/Ctrl F stays the browser's own
      case 'Escape': if (!findEl.hidden) closeFind(); else if (escapeIsFree) window.top.postMessage({ type: 'docs-browser-escape' }, '*'); else return; break;
      case 'o': setPinned(!outlineWrap.classList.contains('pinned'), true); break;
      case 'd': switchTheme(effectiveDark() ? 'light' : 'dark', true); break;
      case 'c': if (state.current) copyChosen('name'); break;
      case '?': openShortcuts(); break;
      default: return;
    }
    e.preventDefault();
  });

  // ------------------------------------------------------------ version (PRD 7.3)
  var versionReady = fetch('/api/version').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (j && typeof j.rootKey === 'string') state.rootKey = j.rootKey;
    if (!j || typeof j.version !== 'string') return;
    var el = $('#app-version');
    var build = typeof j.build === 'string' && j.build ? j.build : '';
    el.textContent = 'v' + j.version + (build ? ' \u00b7 ' + build : '');
    el.title = 'docs-browser v' + j.version + (build ? ' (build ' + build + ')' : '');
  }).catch(function () { /* the footer simply stays without a version */ });

  // ------------------------------------------------------------ start
  (async function start() {
    loadPendingDenials();
    connectLive(); // before the first fetch: nothing that changes from here on can be missed
    await versionReady; // the root key must be known before the saved folders are restored
    try {
      await loadTree();
    } catch (e) {
      banner('Server unreachable, retrying');
    }
    var stored = readTabs();
    state.tabs = stored.tabs.map(function (x) { return { path: x, scroll: 0, pinned: stored.pinned.indexOf(x) !== -1 }; });
    state.tabs = pinnedFirst(state.tabs);
    state.active = -1;
    var loc = L.parseLocation(location.search, location.hash);
    var file = loc.file, hash = loc.hash;
    // A file named in the address (a file argument, a link) wins; a bare address reopens the file that
    // was active last time in this root.
    if (!file && stored.active) { file = stored.active; hash = ''; history.replaceState({}, '', L.buildUrl(file, '')); }
    if (framed && file) setSideHidden(true, false);
    await showFile(file, hash);
  })();
})();
