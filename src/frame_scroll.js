// Appended to an HTML page in the viewer's own frame (PRD 7.5, 8.4, 12.4): keeps the scroll position over a live
// reload, and passes the viewer's shortcuts on while the focus is in this page.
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

  // A key pressed here never reaches the viewer, so its shortcuts are passed on. `j`, `k`, `g` and `G` are not: they
  // scroll the viewer's own panel. The default action has to be stopped here and now, or the browser takes `Cmd K`.
  function isShortcut(e) {
    var mod = e.metaKey || e.ctrlKey;
    if (mod) return !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
    if (e.altKey) return e.code === 'KeyW';
    var t = e.composedPath()[0];
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return false;
    return e.key.length === 1 && '/?[]qpodc'.indexOf(e.key) !== -1;
  }
  function passOn(e) {
    window.removeEventListener('keydown', passOn);
    if (e.defaultPrevented || !e.isTrusted || e.isComposing || !e.key || !isShortcut(e)) return;
    e.preventDefault();
    port.postMessage({ key: { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey } });
  }
  // Added again for each key, so that it runs after every listener of the page: a key the page uses stays its own.
  window.addEventListener('keydown', function () {
    window.removeEventListener('keydown', passOn);
    window.addEventListener('keydown', passOn);
  }, true);

  port.onmessage = function (e) { restore(e.data); };
  window.parent.postMessage({ type: 'docs-browser-scroll' }, '*', [channel.port2]);
})();
