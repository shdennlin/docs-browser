// Appended to an HTML page in the viewer's own frame (PRD 7.5, 8.4, 12.4): keeps the scroll position over a live
// reload, makes the viewer's shortcuts work while the focus is in this page, and searches the page for the viewer (7.7).
(function () {
  document.currentScript.remove(); // the page's own scripts and selectors must not see it
  if (window.parent === window) return;
  var channel = new MessageChannel();
  var port = channel.port1;
  var positions = {}; // element path -> [left, top]
  var restoring = false;

  function pathOf(el) {
    if (el === document || el === document.scrollingElement) return '';
    if (el.id) return '#' + el.id;
    var steps = [];
    for (; el.parentElement; el = el.parentElement) steps.unshift(Array.prototype.indexOf.call(el.parentElement.children, el));
    return steps.join('/');
  }
  function find(path) {
    if (path === '') return document.scrollingElement;
    if (path.charAt(0) === '#') return document.getElementById(path.slice(1));
    return path.split('/').reduce(function (el, i) { return el && el.children[i]; }, document.documentElement);
  }

  function record(el) {
    if (el) positions[pathOf(el)] = [el.scrollLeft, el.scrollTop];
  }

  document.addEventListener('scroll', function (e) {
    if (restoring) return;
    record(e.target === document ? document.scrollingElement : e.target);
    port.postMessage({ positions: positions });
  }, { capture: true, passive: true });

  // The page may grow after this runs (images, charts), so try until it has loaded and every position is reached.
  function restore(saved) {
    var deadline = Date.now() + 3000;
    var stops = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    function stop() {
      restoring = false;
      stops.forEach(function (type) { window.removeEventListener(type, stop, true); });
      // From here on the real positions count: a place the new page does not have is forgotten.
      positions = {};
      Object.keys(saved).forEach(function (path) { record(find(path)); });
      port.postMessage({ positions: positions });
    }
    function step() {
      if (!restoring) return;
      var reached = true;
      Object.keys(saved).forEach(function (path) {
        var el = find(path);
        if (!el) { reached = false; return; }
        el.scrollTo({ left: saved[path][0], top: saved[path][1], behavior: 'instant' });
        if (Math.abs(el.scrollLeft - saved[path][0]) > 1 || Math.abs(el.scrollTop - saved[path][1]) > 1) reached = false;
      });
      if ((reached && document.readyState === 'complete') || Date.now() > deadline) stop();
      else setTimeout(step, 50);
    }
    restoring = true;
    stops.forEach(function (type) { window.addEventListener(type, stop, { capture: true, passive: true }); });
    step();
  }

  // A key pressed here never reaches the viewer, so its shortcuts are passed on; `j`, `k`, `g` and `G` scroll this page
  // and are handled here. The default action has to be stopped here and now, or the browser takes `Cmd K`.
  function isShortcut(e) {
    var mod = e.metaKey || e.ctrlKey;
    if (mod) return !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
    if (e.altKey) return e.code === 'KeyW';
    var t = e.composedPath()[0];
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return false;
    return e.key === 'Escape' || e.key.length === 1 && '/?[]qpobdcfjkgG'.indexOf(e.key) !== -1;
  }
  // As the arrow keys do, scroll what the reader clicked last, or the page. A page that does not scroll itself has its
  // text in an element that does, so without a click the one in the middle of the window is taken.
  var clicked = null;
  window.addEventListener('pointerdown', function (e) { clicked = e.composedPath()[0]; }, { capture: true, passive: true });
  function scrollerFrom(el) {
    var html = document.documentElement;
    var root = document.scrollingElement || html;
    var own = getComputedStyle(html).overflowY; // `visible`: the window takes the value of the body
    for (; el; el = el.parentElement || (el.getRootNode().host || null)) {
      var isRoot = el === html || (el === document.body && own === 'visible');
      var box = isRoot ? root : el;
      var overflow = isRoot && own === 'visible' && document.body ? getComputedStyle(document.body).overflowY : getComputedStyle(el).overflowY;
      if (box.scrollHeight > box.clientHeight && (isRoot ? !/hidden|clip/.test(overflow) : /auto|scroll/.test(overflow))) return box;
    }
    return null;
  }
  function scrollByKey(key) {
    var el = (clicked && clicked.isConnected && scrollerFrom(clicked)) || scrollerFrom(document.documentElement)
      || scrollerFrom(document.elementFromPoint(innerWidth / 2, innerHeight / 2));
    if (!el) return;
    var top = key === 'g' ? 0 : key === 'G' ? el.scrollHeight : el.scrollTop + (key === 'j' ? 80 : -80);
    el.scrollTo({ top: top, behavior: 'instant' });
  }
  function passOn(e) {
    window.removeEventListener('keydown', passOn);
    if (e.defaultPrevented || !e.isTrusted || e.isComposing || !e.key || !isShortcut(e)) return;
    e.preventDefault();
    if (!e.metaKey && !e.ctrlKey && !e.altKey && 'jkgG'.indexOf(e.key) !== -1) { scrollByKey(e.key); return; }
    port.postMessage({ key: { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey } });
  }
  // Added again for each key, so that it runs after every listener of the page: a key the page uses stays its own.
  window.addEventListener('keydown', function () {
    window.removeEventListener('keydown', passOn);
    window.addEventListener('keydown', passOn);
  }, true);

  // Find (PRD 7.7): the viewer has the box, this page searches and marks. The colours are added as a constructed
  // sheet, so the document keeps its elements.
  var sheet = null;
  function findInPage(ask) {
    if (!sheet && document.adoptedStyleSheets) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync('::highlight(find){background:#ffe58a;color:#000}::highlight(find-current){background:#ff9632;color:#000}');
      document.adoptedStyleSheets = document.adoptedStyleSheets.concat(sheet);
    }
    var all = DocsFind.ranges(document.body, ask.query);
    var i = ask.jump === 'new' ? DocsFind.firstFrom(all, 0) : Math.max(0, Math.min(ask.index, all.length - 1));
    DocsFind.paint(all, all[i]);
    if (ask.jump && all[i]) DocsFind.reveal(all[i]);
    port.postMessage({ found: { count: all.length, index: i } });
  }

  port.onmessage = function (e) {
    if (e.data.find) findInPage(e.data.find);
    else if (e.data.restore) restore(e.data.restore);
  };
  window.parent.postMessage({ type: 'docs-browser-scroll' }, '*', [channel.port2]);
})();
