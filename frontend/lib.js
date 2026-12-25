// Pure logic for the docs-browser frontend (PRD 5, 6). No DOM access, so it can be unit-tested
// with `node --test` and reused unchanged in the browser (global `DocsLib`).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DocsLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var IGNORED = ['.git', 'node_modules', 'dist', 'build', '.cache'];
  var SERVED = ['html', 'htm', 'md', 'markdown', 'css', 'js', 'mjs', 'svg', 'png', 'jpg', 'jpeg',
    'gif', 'webp', 'avif', 'ico', 'bmp', 'woff', 'woff2', 'ttf', 'otf'];
  var SUPPORTED = ['md', 'markdown', 'html', 'htm'];
  var MARKDOWN = ['md', 'markdown'];
  var HTML = ['html', 'htm'];
  var IMAGES = ['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp'];
  // Images the viewer shows and lists in the tree (SVG is excluded: it can carry script).
  var PREVIEW_IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'];
  var PDF = ['pdf'];
  // Text previews: shown as plain text from /api/file, highlighted for JSON and YAML, not for CSV (PRD 7.4).
  var PREVIEW_TEXT = ['json', 'yaml', 'yml', 'csv', 'jsonl'];

  // Lower-cased extension of the last path segment; a dot file such as ".env" has none (as in Rust).
  function ext(path) {
    var base = String(path).split('/').pop();
    var i = base.lastIndexOf('.');
    return i > 0 ? base.slice(i + 1).toLowerCase() : '';
  }

  function inList(list, value) { return list.indexOf(value) !== -1; }
  // PRD 8.4: a rendered page is kept, not drawn again, when the path and the text are the same.
  function canReuse(rendered, path, text) {
    return !!rendered && rendered.path === path && rendered.text === text;
  }
  function isMarkdown(path) { return inList(MARKDOWN, ext(path)); }
  function isHtml(path) { return inList(HTML, ext(path)); }
  function isSupported(path) { return inList(SUPPORTED, ext(path)); }
  function isPreviewImage(path) { return inList(PREVIEW_IMAGES, ext(path)); }
  function isPdf(path) { return inList(PDF, ext(path)); }
  function isPreviewText(path) { return inList(PREVIEW_TEXT, ext(path)); }
  function isCsv(path) { return ext(path) === 'csv'; }
  // The highlighting language of a text preview (highlight.js name), or null for no highlighting (CSV). JSONL is
  // highlighted as JSON line by line: each line is one complete JSON value.
  function textLanguage(path) {
    if (ext(path) === 'csv') return null;
    return (ext(path) === 'json' || ext(path) === 'jsonl') ? 'json' : 'yaml';
  }
  // The small label before a tree entry: its CSS class and its text (PRD 7.3).
  // The type of a listed file: its CSS class, its name (the tooltip) and its icon file (frontend/icons,
  // from the Material Icon Theme, MIT: see frontend/icons/LICENSE-material-icon-theme.txt).
  function badgeFor(path) {
    if (isHtml(path)) return { cls: 'html', label: 'HTML', src: '/icons/html.svg' };
    if (isPreviewImage(path)) return { cls: 'img', label: 'Image', src: '/icons/image.svg' };
    if (isPdf(path)) return { cls: 'pdf', label: 'PDF', src: '/icons/pdf.svg' };
    if (ext(path) === 'json') return { cls: 'json', label: 'JSON', src: '/icons/json.svg' };
    if (ext(path) === 'csv') return { cls: 'csv', label: 'CSV', src: '/icons/csv.svg' };
    // JSONL reuses the JSON icon (Material Icon Theme, MIT); the label says JSONL.
    if (ext(path) === 'jsonl') return { cls: 'jsonl', label: 'JSONL', src: '/icons/json.svg' };
    if (isPreviewText(path)) return { cls: 'yaml', label: 'YAML', src: '/icons/yaml.svg' };
    return { cls: 'md', label: 'Markdown', src: '/icons/markdown.svg' };
  }

  // ---------------------------------------------------------------- edit marks (PRD 7.4)
  // The marks of a file from /api/marks: `times` (seconds, or null when not committed) and `states` (one
  // character per line: 'c' committed, 's' changed and staged, 'u' changed and not staged).
  // A block covers the 1-based lines start..end. Its state is 'u' if any line is 'u', else 's' if any is 's'.
  // Its time and author are those of its newest committed line.
  function blockMark(marks, start, end) {
    var state = null, time = null, author = null;
    for (var n = start; n <= end; n++) {
      var i = n - 1;
      var s = marks.states.charAt(i);
      if (s === 'u') state = 'u';
      else if (s === 's' && state !== 'u') state = 's';
      else if (s === 'n' && state === null) state = 'n';
      var t = marks.times[i];
      if (typeof t === 'number' && (time === null || t * 1000 > time)) {
        time = t * 1000;
        author = (marks.authors && marks.authors[i]) || null;
      }
    }
    return { state: state, time: time, author: author };
  }
  // The hover text: "Uncommitted changes, staged" or "not staged" for a changed block, then the newest committed
  // line's author and time, as "Ann, 57 minutes ago". Empty when there is nothing to say.
  function editMarkText(mark, now) {
    var parts = [];
    if (mark.state === 'u') parts.push('Uncommitted changes, not staged');
    else if (mark.state === 's') parts.push('Uncommitted changes, staged');
    else if (mark.state === 'n') parts.push('New, not committed');
    if (mark.time !== null) parts.push((mark.author ? mark.author + ', ' : '') + formatAgo(mark.time, now));
    return parts.join(' · ');
  }

  // The changed lines of a block (PRD 7.4) as runs of one state: consecutive lines with the same changed state
  // ('s', 'u' or 'n'; 'c' is skipped). `text` is "3–5" or "7". Empty list when no line of the block is changed.
  function changedLineRuns(marks, start, end) {
    var runs = [];
    var last = null;
    for (var n = start; n <= end; n++) {
      var s = marks.states.charAt(n - 1);
      if (s !== 'u' && s !== 's' && s !== 'n') { last = null; continue; }
      if (last && last.state === s && last.end === n - 1) last.end = n;
      else { last = { start: n, end: n, state: s }; runs.push(last); }
    }
    return runs.map(function (r) {
      return { text: r.start === r.end ? String(r.start) : r.start + '\u2013' + r.end, state: r.state };
    });
  }

  // The tree mark of a file's git state (PRD 7.3): the edit-mark colours, u changed and not staged, s staged,
  // n new. A clean or unknown file has no class.
  function treeStateClass(state) {
    if (state === 'u') return 'git-u';
    if (state === 's') return 'git-s';
    if (state === 'n') return 'git-n';
    return '';
  }

  // ---------------------------------------------------------------- slugs (GitHub style)
  function slugify(text) {
    return String(text).trim().toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
      .replace(/\s/g, '-');
  }

  // Duplicates get -1, -2, ... suffixes, like GitHub.
  function makeSlugger() {
    var seen = Object.create(null);
    return function (text) {
      var base = slugify(text);
      var slug = base;
      var n = 0;
      while (seen[slug]) { n += 1; slug = base + '-' + n; }
      seen[slug] = true;
      return slug;
    };
  }

  // ---------------------------------------------------------------- paths and links
  function encodePath(path) {
    return String(path).split('/').map(encodeURIComponent).join('/');
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return null; }
  }

  function splitHref(href) {
    var h = href.indexOf('#');
    var hash = h >= 0 ? href.slice(h + 1) : '';
    var rest = h >= 0 ? href.slice(0, h) : href;
    var q = rest.indexOf('?');
    if (q >= 0) rest = rest.slice(0, q);
    return { path: rest, hash: hash };
  }

  // A file of a worktree mount (`--all-worktrees`, PRD 7.6) is listed as `@worktrees/<label>/path`. Its
  // links and images belong to that worktree: the base is the two leading components, and a link may not
  // climb above them.
  function mountBase(file) {
    var m = /^@worktrees\/([^\/]+)\//.exec(String(file));
    return m ? ['@worktrees', m[1]] : [];
  }

  // Resolves `rel` against the directory of `currentFile`. Returns a root-relative listed path,
  // or null when the target leaves the root (or the worktree it is in) or is malformed.
  function resolveRelative(currentFile, rel) {
    var base = mountBase(currentFile);
    var parts;
    if (rel.charAt(0) === '/') { parts = base.slice(); } else {
      parts = String(currentFile).split('/');
      parts.pop();
    }
    var segs = rel.split('/');
    for (var i = 0; i < segs.length; i++) {
      var seg = safeDecode(segs[i]);
      if (seg === null) return null;
      if (seg === '' || seg === '.') continue;
      if (seg === '..') {
        if (parts.length <= base.length) return null;
        parts.pop();
      } else {
        parts.push(seg);
      }
    }
    return parts.length > base.length ? parts.join('/') : null;
  }

  function hasIgnoredSegment(path) {
    return path.split('/').some(function (s) { return inList(IGNORED, s.toLowerCase()); });
  }

  // kind: 'external' | 'anchor' | 'internal' | 'asset' | 'inert' | 'text'
  //  - external: http, https, mailto (opens in a new tab)
  //  - anchor:   a link to a heading in the same document
  //  - internal: a visible Markdown/HTML file (member of the tree) shown in-app
  //  - asset:    another whitelisted file, opened through /files in a new tab
  //  - inert:    any other scheme; rendered as text with no href
  //  - text:     outside the root, not whitelisted, not visible, or malformed; rendered as text
  // `treePaths` is a Set of every listed Markdown/HTML path; dot-prefixed visibility of assets is
  // decided by the server because the client does not know --include-hidden.
  function classifyLink(href, currentFile, treePaths) {
    href = String(href || '').trim();
    if (!href) return { kind: 'text' };
    if (href.charAt(0) === '#') return { kind: 'anchor', hash: safeDecode(href.slice(1)) || '' };
    var scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
    if (scheme) {
      var s = scheme[1].toLowerCase();
      if (s === 'http' || s === 'https' || s === 'mailto') return { kind: 'external', href: href };
      return { kind: 'inert' };
    }
    if (href.slice(0, 2) === '//') return { kind: 'inert' };

    var parts = splitHref(href);
    var path = resolveRelative(currentFile, parts.path);
    if (path === null) return { kind: 'text' };
    var hash = safeDecode(parts.hash);
    if (hash === null) hash = '';
    if (isSupported(path)) {
      if (treePaths && treePaths.has(path)) return { kind: 'internal', path: path, hash: hash };
      return { kind: 'text' };
    }
    if (inList(SERVED, ext(path)) && !hasIgnoredSegment(path)) return { kind: 'asset', path: path };
    return { kind: 'text' };
  }

  // Returns the URL to load for a Markdown image, or null when the image must not be shown.
  function rewriteImageSrc(src, currentFile) {
    src = String(src || '').trim();
    if (!src) return null;
    if (/^https:\/\//i.test(src)) return src;
    if (/^data:image\//i.test(src)) return src;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(src) || src.slice(0, 2) === '//') return null;
    var path = resolveRelative(currentFile, splitHref(src).path);
    if (path === null) return null;
    if (!inList(IMAGES, ext(path)) || hasIgnoredSegment(path)) return null;
    return '/files/' + encodePath(path);
  }

  // ---------------------------------------------------------------- URL state (PRD 5)
  function parseLocation(search, hash) {
    // Read the raw value: URLSearchParams would turn a literal + into a space, but buildUrl writes %20 and %2B.
    var m = /[?&]file=([^&]*)/.exec(search || '');
    var file = m ? safeDecode(m[1]) : null;
    var h = String(hash || '').replace(/^#/, '');
    var decoded = safeDecode(h);
    return { file: file || null, hash: decoded === null ? '' : decoded };
  }

  function buildUrl(file, hash) {
    var url = '/';
    if (file) url += '?file=' + encodePath(file);
    if (hash) url += '#' + encodeURIComponent(hash);
    return url;
  }

  function ancestors(path) {
    var segs = String(path).split('/');
    segs.pop();
    var out = [];
    for (var i = 0; i < segs.length; i++) out.push(segs.slice(0, i + 1).join('/'));
    return out;
  }

  // Collects every listed file path of a /api/tree response.
  function collectPaths(entries, set) {
    set = set || new Set();
    (entries || []).forEach(function (e) {
      if (e.type === 'file' && e.path) set.add(e.path);
      if (e.children) collectPaths(e.children, set);
    });
    return set;
  }

  // ---------------------------------------------------------------- bytes to text (PRD 6)
  function decodeMarkdownBytes(buffer) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), invalid: false };
    } catch (e) {
      return { text: new TextDecoder('utf-8', { fatal: false }).decode(buffer), invalid: true };
    }
  }

  // ---------------------------------------------------------------- fuzzy file name search (PRD 7.3)
  function queryTokens(query) {
    return String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  // Fuzzy match of one word against a path: the letters must appear in order (any case). Returns
  // { score, pos } or null. A plain substring scores higher than scattered letters, matches in the file
  // name and at the start of a word score higher still, and gaps cost points.
  function isBoundary(text, i) {
    if (i === 0) return true;
    var c = text.charAt(i - 1);
    return c === '/' || c === '-' || c === '_' || c === '.' || c === ' ';
  }
  function fuzzyMatch(word, text) {
    var q = String(word).toLowerCase();
    var t = String(text).toLowerCase();
    if (!q) return null;
    var base = t.lastIndexOf('/') + 1;
    var idx = t.indexOf(q);
    var pos = [];
    var i;
    var substring = idx !== -1;
    if (substring) {
      var inBase = t.indexOf(q, base);
      if (inBase !== -1) idx = inBase;       // prefer the hit inside the file name
      for (i = 0; i < q.length; i++) pos.push(idx + i);
    } else {
      // leftmost greedy to find where the match ends, then walk back to the tightest start
      var end = -1;
      var k = 0;
      for (i = 0; i < t.length && k < q.length; i++) { if (t.charAt(i) === q.charAt(k)) { k++; end = i; } }
      if (k < q.length) return null;
      var j = q.length - 1;
      pos = new Array(q.length);
      for (i = end; i >= 0 && j >= 0; i--) { if (t.charAt(i) === q.charAt(j)) { pos[j] = i; j--; } }
    }
    var score = q.length * 10 - (pos[pos.length - 1] - pos[0] + 1 - q.length); // letters, minus gaps
    for (i = 0; i < pos.length; i++) {
      if (i > 0 && pos[i] === pos[i - 1] + 1) score += 15;
      if (isBoundary(t, pos[i])) score += 10;
    }
    if (substring) score += 100;
    if (pos[0] >= base) score += 40;           // starts inside the file name
    if (isBoundary(t, pos[0])) score += 30;    // starts a word or a folder name
    return { score: score, pos: pos };
  }

  // Every file of a /api/tree response that matches every word of the query, best match first.
  // Each result: { path, name, score, pos } where pos lists the matched character indexes of the path.
  function fuzzyFiles(entries, query) {
    var tokens = queryTokens(query);
    var out = [];
    if (!tokens.length) return out;
    (function walk(list) {
      (list || []).forEach(function (e) {
        if (e.type === 'directory') { walk(e.children); return; }
        var path = String(e.path || e.name);
        var total = 0;
        var all = [];
        for (var i = 0; i < tokens.length; i++) {
          var m = fuzzyMatch(tokens[i], path);
          if (!m) return;
          total += m.score;
          all = all.concat(m.pos);
        }
        var seen = {};
        var pos = all.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; }).sort(function (x, y) { return x - y; });
        out.push({ path: path, name: e.name, score: total - path.length * 0.1, pos: pos });
      });
    })(entries);
    out.sort(function (x, y) { return y.score - x.score || (x.path < y.path ? -1 : x.path > y.path ? 1 : 0); });
    return out;
  }

  // Every directory path of a /api/tree response.
  function collectDirs(entries, prefix, out) {
    out = out || [];
    (entries || []).forEach(function (e) {
      if (e.type === 'directory') {
        var p = prefix ? prefix + '/' + e.name : e.name;
        out.push(p);
        collectDirs(e.children, p, out);
      }
    });
    return out;
  }

  // ---------------------------------------------------------------- colour contrast (PRD 6 Mermaid)
  // Parses 'rgb(r, g, b)' / 'rgba(r, g, b, a)' as returned by getComputedStyle. Returns [r, g, b, a] or null.
  function parseColor(s) {
    var m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(String(s || '').trim());
    if (!m) return null;
    var a = m[4] === undefined ? 1 : (m[4].slice(-1) === '%' ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    return [Number(m[1]), Number(m[2]), Number(m[3]), a];
  }
  function relLuminance(c) {
    var v = c.slice(0, 3).map(function (x) { x = x / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }
  function contrastRatio(a, b) {
    var x = relLuminance(a), y = relLuminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  // The text colour to use on `fill`: the current one when it is readable (WCAG 4.5:1), otherwise whichever
  // of `dark` and `light` reads better. All arguments are [r, g, b, a] arrays; returns one of them.
  function pickTextColor(fill, current, dark, light) {
    if (current && contrastRatio(fill, current) >= 4.5) return current;
    return contrastRatio(fill, dark) >= contrastRatio(fill, light) ? dark : light;
  }

  // ---------------------------------------------------------------- sidebar width (PRD 5)
  var SIDEBAR_DEFAULT = 300;
  var SIDEBAR_MIN = 180;

  // The width is kept between 180 px and 60% of the window (never below 180 px, even in a tiny window).
  function clampSidebarWidth(px, viewportWidth) {
    var max = Math.max(SIDEBAR_MIN, Math.floor(Number(viewportWidth) * 0.6));
    var n = Math.round(Number(px));
    if (!isFinite(n)) n = SIDEBAR_DEFAULT;
    return Math.min(max, Math.max(SIDEBAR_MIN, n));
  }

  // A stored value is trusted only if it is exactly a plain integer of two to four digits, with no
  // spaces, sign or leading zero. Anything else is ignored.
  function parseStoredWidth(value) {
    if (value === null || value === undefined) return null;
    var s = String(value);
    return /^[1-9]\d{1,3}$/.test(s) ? Number(s) : null;
  }

  // "just now", "5 minutes ago", "3 days ago" ... for a time in milliseconds; a time in the future counts as now.
  function formatAgo(ms, now) {
    var sec = Math.floor((now - ms) / 1000);
    if (!(sec >= 60)) return 'just now';
    var units = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [2592000, 'month'], [31536000, 'year']];
    var best = units[0];
    for (var i = 0; i < units.length; i++) if (sec >= units[i][0]) best = units[i];
    var n = Math.floor(sec / best[0]);
    return n + ' ' + best[1] + (n === 1 ? '' : 's') + ' ago';
  }

  // ---------------------------------------------------------------- CSV table (PRD 7.4)
  // RFC 4180 style: "" inside quotes is one quote, a quoted field may hold commas and line breaks, and CR LF,
  // LF or CR ends a row. A byte order mark is dropped. A final line break does not add an empty row.
  // The rows of a CSV text, and for each row the line it starts on (1-based). A quoted field may hold line
  // breaks, so a row can span several lines. Lines are counted by LF; a CRLF counts once.
  function parseCsvRecords(text) {
    var s = String(text);
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    var rows = [], starts = [], row = [], field = '', quoted = false, i = 0, n = s.length;
    var line = 1, start = 1;
    while (i < n) {
      var c = s[i];
      if (quoted) {
        if (c !== '"') { if (c === '\n') line++; field += c; i++; continue; }
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      if (c === '"' && field === '') { quoted = true; i++; continue; }
      if (c === ',') { row.push(field); field = ''; i++; continue; }
      if (c === '\r' || c === '\n') {
        row.push(field); rows.push(row); starts.push(start); row = []; field = '';
        var width = (c === '\r' && s[i + 1] === '\n') ? 2 : 1;
        if (c === '\n' || width === 2) line++;
        start = line;
        i += width;
        continue;
      }
      field += c; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); starts.push(start); }
    return { rows: rows, starts: starts };
  }
  function parseCsv(text) { return parseCsvRecords(text).rows; }
  // JSON.parse for the viewer: the result, or the parser's message (a byte order mark is dropped first).
  function parseJson(text) {
    try {
      return { ok: true, value: JSON.parse(String(text).replace(/^\uFEFF/, '')) };
    } catch (e) {
      return { ok: false, error: String(e.message) };
    }
  }
  // The text of a collapsed node: "[ 12 items ]" or "{ 3 keys }".
  function jsonSummary(value) {
    if (Array.isArray(value)) return '[ ' + value.length + (value.length === 1 ? ' item ]' : ' items ]');
    var n = Object.keys(value).length;
    return '{ ' + n + (n === 1 ? ' key }' : ' keys }');
  }
  function isJson(path) { return ext(path) === 'json'; }
  // A path segment is { key, index }: an object key, or an array index (key is its text).
  // The label of a path: `items[1].token`.
  function jsonPathLabel(segments) {
    return segments.map(function (s, i) {
      return s.index ? '[' + s.key + ']' : (i ? '.' : '') + s.key;
    }).join('');
  }
  // Searches the parsed value for a text: object keys, and leaf values (strings, numbers, booleans, null).
  // Returns at most `limit` results in document order: { segments, label, preview }, and truncated.
  function jsonSearch(value, query, limit) {
    var q = String(query).toLowerCase();
    var out = [], truncated = false;
    if (!q) return { results: out, truncated: false };
    var stack = [{ v: value, segments: [], keyed: false }];
    while (stack.length) {
      var item = stack.pop();
      var v = item.v;
      if (item.segments.length) {
        var last = item.segments[item.segments.length - 1];
        var isLeaf = v === null || typeof v !== 'object';
        var hit = (item.keyed && last.key.toLowerCase().indexOf(q) !== -1);
        if (!hit && isLeaf) hit = String(v).toLowerCase().indexOf(q) !== -1;
        if (hit) {
          if (out.length >= limit) { truncated = true; break; }
          var shown = isLeaf ? JSON.stringify(v) : jsonSummary(v);
          out.push({ segments: item.segments, label: jsonPathLabel(item.segments), preview: shown.length > 80 ? shown.slice(0, 80) + '...' : shown });
        }
      }
      if (v !== null && typeof v === 'object') {
        var array = Array.isArray(v);
        var keys = array ? v.map(function (x, i) { return i; }) : Object.keys(v);
        for (var k = keys.length - 1; k >= 0; k--) {
          stack.push({
            v: v[keys[k]],
            segments: item.segments.concat([{ key: String(keys[k]), index: array }]),
            keyed: !array
          });
        }
      }
    }
    return { results: out, truncated: truncated };
  }
  // True when a text has a very long line (a minified JSON file is one line).
  function hasLongLine(text, limit) {
    var s = String(text), start = 0;
    for (var i = 0; i <= s.length; i++) {
      if (i === s.length || s.charAt(i) === '\n') {
        if (i - start > limit) return true;
        start = i + 1;
      }
    }
    return false;
  }
  // The lines of a text: LF or CRLF separated, a final line break adds no empty line.
  function splitLines(text) {
    var s = String(text);
    if (s === '') return [];
    var parts = s.split('\n');
    if (s.charAt(s.length - 1) === '\n') parts.pop();
    return parts.map(function (p) { return p.replace(/\r$/, ''); });
  }
  // Column names as in a spreadsheet: 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB.
  function columnLetters(index) {
    var s = '';
    for (var k = index + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
    return s;
  }
  var NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
  // A cell that reads as a number is right-aligned.
  function isNumericCell(value) { return NUMBER.test(String(value).trim()); }
  // The tint class of a column; the palette has this many classes in style.css (rb0 .. rb5).
  var RAINBOW_COUNT = 6;
  function rainbowClass(index) { return 'rb' + (index % RAINBOW_COUNT); }
  // A JSON key gets the same colour wherever it appears (PRD 7.4): a hash of its name, modulo the palette size.
  function keyColorClass(name) {
    var h = 0;
    for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return 'rk' + (h % RAINBOW_COUNT);
  }

  // ---------------------------------------------------------------- copy menu (PRD 7.4)
  // The last part of a path: 'docs/a.md' -> 'a.md'.
  function fileName(path) { return String(path).split('/').pop(); }
  // The folder of a path, relative or absolute: 'docs/sub/a.md' -> 'docs/sub', 'a.md' -> '.' (the root),
  // '/Users/x/a.md' -> '/Users/x', '/a.md' -> '/'.
  function parentFolder(path) {
    var s = String(path);
    var i = s.lastIndexOf('/');
    if (i === -1) return '.';
    return i === 0 ? '/' : s.slice(0, i);
  }

  // The path bar (PRD 7.5): a folder shortened from the left until `fits(text)` says the text fits on one line.
  // The whole folder when it fits, else the longest run of last folders that fits ('…/guides/api/'). When even
  // the last folder does not fit, it is returned alone: the page cuts its end with an ellipsis. The folder has
  // no slash at either end; '' (a file in the root) gives ''.
  function fitFolder(folder, fits) {
    if (!folder) return '';
    var full = folder + '/';
    if (fits(full)) return full;
    var parts = folder.split('/');
    if (parts.length === 1) return full;
    for (var k = 1; k < parts.length; k++) {
      var text = '…/' + parts.slice(k).join('/') + '/';
      if (fits(text)) return text;
    }
    return '…/' + parts[parts.length - 1] + '/';
  }

  // ---------------------------------------------------------------- full-screen viewer (PRD 7.4)
  var VIEW_MIN = 0.05, VIEW_MAX = 20;

  // The scale that puts a w x h picture inside a vw x vh window (92% of each side), never above cap.
  function fitScale(vw, vh, w, h, cap) {
    vw = Number(vw); vh = Number(vh); w = Number(w); h = Number(h); cap = Number(cap);
    if (!(vw > 0 && vh > 0 && w > 0 && h > 0)) return 1;
    return Math.min(vw * 0.92 / w, vh * 0.92 / h, cap > 0 ? cap : 1);
  }

  // Zooms the view {x, y, s} by factor around the window point (cx, cy): the content point under it stays.
  function zoomView(v, factor, cx, cy) {
    if (!(factor > 0)) return { x: v.x, y: v.y, s: v.s };
    var ns = Math.min(VIEW_MAX, Math.max(VIEW_MIN, v.s * factor));
    var k = ns / v.s;
    return { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, s: ns };
  }

  return {
    VIEW_MIN: VIEW_MIN, VIEW_MAX: VIEW_MAX, fitScale: fitScale, zoomView: zoomView,
    SIDEBAR_DEFAULT: SIDEBAR_DEFAULT, SIDEBAR_MIN: SIDEBAR_MIN,
    fileName: fileName, parentFolder: parentFolder, fitFolder: fitFolder,
    parseCsv: parseCsv, parseCsvRecords: parseCsvRecords, parseJson: parseJson, jsonSummary: jsonSummary, isJson: isJson, jsonPathLabel: jsonPathLabel, jsonSearch: jsonSearch, hasLongLine: hasLongLine, splitLines: splitLines, columnLetters: columnLetters, isNumericCell: isNumericCell, rainbowClass: rainbowClass, keyColorClass: keyColorClass,
    isCsv: isCsv,
    clampSidebarWidth: clampSidebarWidth, parseStoredWidth: parseStoredWidth,
    parseColor: parseColor, contrastRatio: contrastRatio, pickTextColor: pickTextColor,
    queryTokens: queryTokens, fuzzyMatch: fuzzyMatch, fuzzyFiles: fuzzyFiles, collectDirs: collectDirs,
    formatAgo: formatAgo, blockMark: blockMark, editMarkText: editMarkText, changedLineRuns: changedLineRuns, treeStateClass: treeStateClass,
    ext: ext, canReuse: canReuse, isMarkdown: isMarkdown, isHtml: isHtml, isSupported: isSupported,
    isImage: isPreviewImage, isPdf: isPdf, isPreviewText: isPreviewText, textLanguage: textLanguage,
    badgeFor: badgeFor,
    slugify: slugify, makeSlugger: makeSlugger,
    encodePath: encodePath, resolveRelative: resolveRelative, classifyLink: classifyLink,
    rewriteImageSrc: rewriteImageSrc,
    parseLocation: parseLocation, buildUrl: buildUrl, ancestors: ancestors,
    collectPaths: collectPaths, decodeMarkdownBytes: decodeMarkdownBytes,
  };
});
