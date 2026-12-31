// Find in the open document (PRD 7.7). Loaded by the viewer, and added by the server to the script of an HTML
// preview, so both search and mark the same way. Keep it ASCII (UT-63).
var DocsFind = (function () {
  var MAX = 2000;
  // Only ASCII case is folded, so an offset means the same in the folded text and in the original.
  function fold(s) { return s.replace(/[A-Z]/g, function (c) { return c.toLowerCase(); }); }
  // The offsets of `query` in `text`, without overlaps.
  function matches(text, query) {
    var out = [];
    if (!query) return out;
    var hay = fold(text), needle = fold(query);
    for (var i = hay.indexOf(needle); i !== -1 && out.length < MAX; i = hay.indexOf(needle, i + needle.length)) out.push(i);
    return out;
  }

  // The matches under `root` as DOM ranges. Text is joined across inline elements, not across blocks.
  function ranges(root, query) {
    if (!root || !query) return [];
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var blocks = new Map(), parts = [], text = '', last = null, node;
    function blockOf(el) {
      if (!blocks.has(el)) {
        var display = getComputedStyle(el).display;
        blocks.set(el, (display === 'inline' || display === 'contents') && el.parentElement ? blockOf(el.parentElement) : el);
      }
      return blocks.get(el);
    }
    while ((node = walker.nextNode())) {
      var el = node.parentElement;
      if (!el || el.closest('script,style,noscript,svg,button,select,textarea,.tn')) continue;
      // hidden text is left out; the text of a closed <details> counts, it is opened to show a match
      if (el.checkVisibility && !el.checkVisibility() && !el.closest('details:not([open])')) continue;
      var block = blockOf(el);
      if (block !== last) { if (last) text += '\n'; last = block; }
      parts.push({ node: node, start: text.length });
      text += node.data;
    }
    var n = 0;
    function point(offset, end) {
      while (n + 1 < parts.length && parts[n + 1].start < offset + (end ? 0 : 1)) n++;
      while (n > 0 && parts[n].start > offset - (end ? 1 : 0)) n--;
      return [parts[n].node, offset - parts[n].start];
    }
    return matches(text, query).map(function (at) {
      var range = document.createRange();
      var a = point(at), b = point(at + query.length, true);
      range.setStart(a[0], a[1]);
      range.setEnd(b[0], b[1]);
      return range;
    });
  }

  // Marks with the CSS Custom Highlight API, which leaves the document as it is. Without it nothing is marked.
  function paint(all, current) {
    if (!window.Highlight || !window.CSS || !CSS.highlights) return;
    CSS.highlights.delete('find');
    CSS.highlights.delete('find-current');
    if (!all.length) return;
    var rest = new Highlight();
    all.forEach(function (r) { if (r !== current) rest.add(r); });
    CSS.highlights.set('find', rest);
    if (current) CSS.highlights.set('find-current', new Highlight(current));
  }

  // Scrolls whatever holds the range until the range is in view, up to and including `top`.
  function reveal(range, top) {
    var el = range.startContainer.parentElement;
    for (var d = el; d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true;
    for (; el; el = el.parentElement) {
      var root = el === document.scrollingElement;
      var style = getComputedStyle(el);
      var down = el.scrollHeight > el.clientHeight && (root || /auto|scroll/.test(style.overflowY));
      var across = el.scrollWidth > el.clientWidth && (root || /auto|scroll/.test(style.overflowX));
      if (down || across) {
        var r = range.getBoundingClientRect();
        var box = root ? { top: 0, left: 0, bottom: el.clientHeight, right: el.clientWidth } : el.getBoundingClientRect();
        var to = { left: el.scrollLeft, top: el.scrollTop, behavior: 'instant' };
        if (down && (r.top < box.top + 40 || r.bottom > box.bottom - 40)) to.top += r.top - (box.top + box.bottom) / 2;
        if (across && (r.left < box.left || r.right > box.right)) to.left += r.left - (box.left + box.right) / 2;
        el.scrollTo(to);
      }
      if (el === top) break;
    }
  }

  // The first range at or below `y`, or the first of all.
  function firstFrom(all, y) {
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect();
      if (r.height && r.bottom > y) return i;
    }
    return 0;
  }
  return { MAX: MAX, matches: matches, ranges: ranges, paint: paint, reveal: reveal, firstFrom: firstFrom };
})();
if (typeof module !== 'undefined') module.exports = DocsFind;
