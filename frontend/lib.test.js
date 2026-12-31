// Unit tests for frontend/lib.js. Run with: node --test frontend/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');

test('ut_28 media types and tree badges', () => {
  assert.equal(L.isImage('docs/pic.PNG'), true);
  assert.equal(L.isImage('a.svg'), false);
  assert.equal(L.isPdf('report.pdf'), true);
  assert.equal(L.isPdf('report.pdf.md'), false);
  assert.equal(L.badgeFor('a.md').label, 'Markdown'); assert.equal(L.badgeFor('a.md').cls, 'md');
  assert.equal(L.badgeFor('a.htm').label, 'HTML'); assert.equal(L.badgeFor('a.htm').cls, 'html');
  assert.equal(L.badgeFor('pic.jpg').label, 'Image'); assert.equal(L.badgeFor('pic.jpg').cls, 'img');
  assert.equal(L.badgeFor('report.pdf').label, 'PDF'); assert.equal(L.badgeFor('report.pdf').cls, 'pdf');
  assert.equal(L.isPreviewText('data.json'), true);
  assert.equal(L.isPreviewText('ci.yml'), true);
  assert.equal(L.isPreviewText('a.txt'), false);
  assert.equal(L.badgeFor('data.json').label, 'JSON'); assert.equal(L.badgeFor('data.json').cls, 'json');
  assert.equal(L.badgeFor('ci.yaml').label, 'YAML'); assert.equal(L.badgeFor('ci.yaml').cls, 'yaml'); assert.equal(L.badgeFor('ci.yaml').src, '/icons/yaml.svg'); assert.equal(L.badgeFor('a.md').src, '/icons/markdown.svg');
  assert.equal(L.textLanguage('x.yml'), 'yaml');
  assert.equal(L.textLanguage('x.json'), 'json');
  assert.equal(L.isPreviewText('table.csv'), true);
  assert.equal(L.badgeFor('table.CSV').label, 'CSV'); assert.equal(L.badgeFor('table.CSV').cls, 'csv'); assert.equal(L.badgeFor('table.csv').src, '/icons/csv.svg');
  assert.equal(L.textLanguage('table.csv'), null);
});

test('ac_16 slugs follow the GitHub rules', () => {
  assert.equal(L.slugify('Data Flow'), 'data-flow');
  assert.equal(L.slugify('中文 標題'), '中文-標題');
  assert.equal(L.slugify('  Hello, World! (v2)  '), 'hello-world-v2');
  assert.equal(L.slugify('snake_case and-dash'), 'snake_case-and-dash');
  const slug = L.makeSlugger();
  assert.deepEqual(['Intro', 'Intro', 'Intro', 'Other'].map(slug), ['intro', 'intro-1', 'intro-2', 'other']);
});

test('extension handling matches the server (dot files have none)', () => {
  assert.equal(L.ext('docs/UPPER.MD'), 'md');
  assert.equal(L.ext('.env'), '');
  assert.equal(L.ext('a/b.tar.gz'), 'gz');
  assert.ok(L.isMarkdown('x.markdown') && L.isHtml('y.HTM') && !L.isSupported('z.css'));
});

test('resolveRelative stays inside the root', () => {
  assert.equal(L.resolveRelative('docs/a.md', './b.md'), 'docs/b.md');
  assert.equal(L.resolveRelative('docs/a.md', '../README.md'), 'README.md');
  assert.equal(L.resolveRelative('docs/a.md', '../../x.md'), null);
  assert.equal(L.resolveRelative('README.md', 'docs//api.md'), 'docs/api.md');
  assert.equal(L.resolveRelative('docs/a.md', '/other/x.md'), 'other/x.md');
  assert.equal(L.resolveRelative('a.md', '%E4%B8%AD%20x.md'), '中 x.md');
  assert.equal(L.resolveRelative('a.md', '%zz'), null);
});

test('classifyLink applies the PRD 6 link rules', () => {
  const tree = new Set(['README.md', 'docs/api.md', 'docs/architecture.md']);
  const c = (href, from = 'docs/links.md') => L.classifyLink(href, from, tree);
  assert.equal(c('./api.md').kind, 'internal');
  assert.equal(c('./api.md').path, 'docs/api.md');
  assert.equal(c('../README.md#top').hash, 'top');
  assert.equal(c('https://example.com').kind, 'external');
  assert.equal(c('mailto:a@b.c').kind, 'external');
  assert.equal(c('javascript:alert(1)').kind, 'inert');
  assert.equal(c('data:text/html,x').kind, 'inert');
  assert.equal(c('file:///etc/passwd').kind, 'inert');
  assert.equal(c('//evil.example/x').kind, 'inert');
  assert.equal(c('../../outside.md').kind, 'text');
  assert.equal(c('../notes.txt').kind, 'text');
  assert.equal(c('./missing.md').kind, 'text');
  assert.equal(c('./diagram.svg').kind, 'asset');
  assert.equal(c('../node_modules/x/y.css').kind, 'text');
  assert.equal(c('#section').kind, 'anchor');
});

test('rewriteImageSrc resolves against the Markdown file', () => {
  assert.equal(L.rewriteImageSrc('./diagram.svg', 'docs/architecture.md'), '/files/docs/diagram.svg');
  assert.equal(L.rewriteImageSrc('../diagram.svg', 'docs/subdir/rel.md'), '/files/docs/diagram.svg');
  assert.equal(L.rewriteImageSrc('https://x.example/a.png', 'a.md'), 'https://x.example/a.png');
  assert.equal(L.rewriteImageSrc('http://x.example/a.png', 'a.md'), null);
  assert.equal(L.rewriteImageSrc('../../x.png', 'docs/a.md'), null);
  assert.equal(L.rewriteImageSrc('notes.txt', 'a.md'), null);
  assert.equal(L.rewriteImageSrc('中文 圖.png', 'a.md'), '/files/%E4%B8%AD%E6%96%87%20%E5%9C%96.png');
});

test('URL state round-trips, including CJK, spaces and plus signs', () => {
  for (const file of ['docs/architecture.md', 'docs/中文 筆記.md', 'a+b/c d.md', 'x&y.md']) {
    const url = L.buildUrl(file, 'sec tion');
    const u = new URL(url, 'http://127.0.0.1:4100');
    const got = L.parseLocation(u.search, u.hash);
    assert.equal(got.file, file);
    assert.equal(got.hash, 'sec tion');
  }
  assert.equal(L.parseLocation('?file=a+b.md', '').file, 'a+b.md'); // a literal plus stays a plus
  assert.equal(L.parseLocation('?file=a%20b.md', '').file, 'a b.md');
  assert.equal(L.buildUrl(null, ''), '/');
  assert.equal(L.parseLocation('', '').file, null);
  assert.deepEqual(L.ancestors('docs/sub/x.md'), ['docs', 'docs/sub']);
  assert.deepEqual(L.ancestors('README.md'), []);
});

test('collectPaths and decodeMarkdownBytes', () => {
  const tree = [{ name: 'docs', type: 'directory', children: [{ name: 'a.md', type: 'file', path: 'docs/a.md' }] },
    { name: 'R.md', type: 'file', path: 'R.md' }];
  assert.deepEqual([...L.collectPaths(tree)].sort(), ['R.md', 'docs/a.md']);
  assert.equal(L.decodeMarkdownBytes(new TextEncoder().encode('# hi 中')).invalid, false);
  const bad = L.decodeMarkdownBytes(new Uint8Array([0x23, 0x20, 0xff, 0xfe, 0x41]));
  assert.equal(bad.invalid, true);
  assert.ok(bad.text.includes('A'));
});

test('sidebar width is clamped to 180 px .. 60% of the window and stored values are validated', () => {
  assert.equal(L.clampSidebarWidth(300, 1280), 300);
  assert.equal(L.clampSidebarWidth(5, 1280), 180);
  assert.equal(L.clampSidebarWidth(5000, 1280), 768);
  assert.equal(L.clampSidebarWidth(500, 400), 240); // 60% of 400
  assert.equal(L.clampSidebarWidth(500, 200), 180); // the minimum wins in a tiny window
  assert.equal(L.clampSidebarWidth(NaN, 1280), 300);
  assert.equal(L.clampSidebarWidth('420.4', 1280), 420);
  assert.equal(L.parseStoredWidth('420'), 420);
  assert.equal(L.parseStoredWidth('99'), 99);
  for (const bad of [null, undefined, '', 'abc', '-5', '12.5', '99999', '1e3', '0x10', ' ', ' 420 ', '0420', '420\n', '+420']) {
    assert.equal(L.parseStoredWidth(bad), null, String(bad));
  }
});

const FTREE = [
  { name: 'docs', type: 'directory', children: [
    { name: 'architecture.md', type: 'file', path: 'docs/architecture.md' },
    { name: 'API.md', type: 'file', path: 'docs/API.md' },
    { name: 'search-target.md', type: 'file', path: 'docs/search-target.md' },
    { name: 'sub', type: 'directory', children: [{ name: 'deep.html', type: 'file', path: 'docs/sub/deep.html' }] },
  ] },
  { name: 'README.md', type: 'file', path: 'README.md' },
];
const order = (q) => L.fuzzyFiles(FTREE, q).map((r) => r.path);

test('fuzzyMatch: letters in order, any case; null otherwise', () => {
  assert.ok(L.fuzzyMatch('arcmd', 'docs/architecture.md'));
  assert.ok(L.fuzzyMatch('ARCH', 'docs/architecture.md'));
  assert.equal(L.fuzzyMatch('mda', 'docs/architecture.md'), null);   // wrong order
  assert.equal(L.fuzzyMatch('zzz', 'docs/architecture.md'), null);
  assert.deepEqual(L.fuzzyMatch('md', 'a.md').pos, [2, 3]);
  assert.equal(L.fuzzyMatch('', 'a.md'), null);
});

test('fuzzyMatch ranks substring > word start > scattered, and file name > folder', () => {
  const sub = L.fuzzyMatch('arch', 'docs/architecture.md').score;
  const scattered = L.fuzzyMatch('arch', 'docs/search-target.md').score; // s-e-a-r-c-h contains "arch" too
  assert.ok(sub > L.fuzzyMatch('actur', 'docs/architecture.md').score);   // scattered letters
  assert.ok(L.fuzzyMatch('ar', 'docs/architecture.md').score > L.fuzzyMatch('ar', 'docs/search-target.md').score); // word start beats the middle of a word
  assert.ok(sub > 0 && scattered > 0);
  // the same word in the file name beats it in a folder name
  assert.ok(L.fuzzyMatch('guide', 'x/guide.md').score > L.fuzzyMatch('guide', 'guide/x.md').score);
});

test('fuzzyFiles: all words must match, best first, ties by path, folders are not listed', () => {
  assert.deepEqual(order('  '), []);
  assert.equal(order('arcmd')[0], 'docs/architecture.md');
  assert.equal(order('docs/arch')[0], 'docs/architecture.md');
  assert.deepEqual(order('docs deep'), ['docs/sub/deep.html']);
  assert.deepEqual(order('zzz'), []);
  assert.equal(order('md').length, 4);
  assert.ok(!order('sub').includes('docs/sub'));
  const r = L.fuzzyFiles(FTREE, 'api')[0];
  assert.equal(r.path, 'docs/API.md');
  assert.deepEqual(r.pos, [5, 6, 7]);
});

test('collectDirs lists every folder path', () => {
  assert.deepEqual(L.collectDirs(FTREE), ['docs', 'docs/sub']);
});

test('fuzzyFiles puts the better match first even when it comes later in the tree', () => {
  const tree = [
    { name: 'a', type: 'directory', children: [{ name: 'old-notes-readme-v2.md', type: 'file', path: 'a/old-notes-readme-v2.md' }] },
    { name: 'readme.md', type: 'file', path: 'readme.md' },
  ];
  assert.deepEqual(L.fuzzyFiles(tree, 'readme').map((r) => r.path), ['readme.md', 'a/old-notes-readme-v2.md']);
});

test('parseColor reads the computed rgb forms', () => {
  assert.deepEqual(L.parseColor('rgb(255, 243, 205)'), [255, 243, 205, 1]);
  assert.deepEqual(L.parseColor('rgba(0, 0, 0, 0.5)'), [0, 0, 0, 0.5]);
  assert.deepEqual(L.parseColor('rgb(1 2 3 / 50%)'), [1, 2, 3, 0.5]);
  assert.equal(L.parseColor('none'), null);
  assert.equal(L.parseColor('#fff'), null);
});

test('contrastRatio and pickTextColor: keep a readable colour, fix an unreadable one', () => {
  const white = [255, 255, 255, 1], black = [0, 0, 0, 1], dark = [30, 31, 41, 1], light = [248, 248, 242, 1];
  assert.ok(Math.abs(L.contrastRatio(white, black) - 21) < 0.01);
  const cream = [255, 243, 205, 1];
  assert.ok(L.contrastRatio(cream, light) < 2);                       // the problem in dark mode
  assert.equal(L.pickTextColor(cream, light, dark, light), dark);     // light text on a light fill -> dark text
  assert.equal(L.pickTextColor(cream, dark, dark, light), dark);      // already readable: unchanged
  assert.equal(L.pickTextColor([30, 30, 30, 1], dark, dark, light), light); // dark text on a dark fill -> light text
  assert.equal(L.pickTextColor([68, 71, 90, 1], light, dark, light), light); // the Dracula node colour is fine
});

test('formatAgo gives a short relative time', () => {
  const now = 1_000_000_000_000;
  const ago = (sec) => L.formatAgo(now - sec * 1000, now);
  assert.equal(ago(0), 'just now');
  assert.equal(ago(59), 'just now');
  assert.equal(ago(60), '1 minute ago');
  assert.equal(ago(5 * 60 + 30), '5 minutes ago');
  assert.equal(ago(3600), '1 hour ago');
  assert.equal(ago(23 * 3600), '23 hours ago');
  assert.equal(ago(86400 * 2), '2 days ago');
  assert.equal(ago(86400 * 45), '1 month ago');
  assert.equal(ago(86400 * 400), '1 year ago');
  assert.equal(L.formatAgo(now + 5000, now), 'just now'); // a clock a little ahead
});

test('ut_32 copy menu: file name and folder of relative and absolute paths', () => {
  assert.equal(L.fileName('docs/a.md'), 'a.md');
  assert.equal(L.fileName('a.md'), 'a.md');
  assert.equal(L.parentFolder('docs/sub/a.md'), 'docs/sub');
  assert.equal(L.parentFolder('docs/a.md'), 'docs');
  assert.equal(L.parentFolder('a.md'), '.');          // a root-level file: the root folder
  assert.equal(L.parentFolder('/Users/x/a.md'), '/Users/x');
  assert.equal(L.parentFolder('/a.md'), '/');
});

test('ut_31 CSV table: parsing, column letters, numbers, rainbow classes', () => {
  // quoted commas, escaped quotes, line breaks inside quotes, CRLF, empty fields, ragged rows
  assert.deepEqual(L.parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(L.parseCsv('name,note\n"a, b","say ""hi"""\n'), [['name', 'note'], ['a, b', 'say "hi"']]);
  assert.deepEqual(L.parseCsv('x,"line1\nline2"\r\ny,z'), [['x', 'line1\nline2'], ['y', 'z']]);
  assert.deepEqual(L.parseCsv('a,,c\r\n'), [['a', '', 'c']]);
  assert.deepEqual(L.parseCsv('1,2,3\n4\n'), [['1', '2', '3'], ['4']]);
  assert.deepEqual(L.parseCsv('a\n\nb'), [['a'], [''], ['b']]);
  assert.deepEqual(L.parseCsv('﻿h1,h2\n'), [['h1', 'h2']]);
  assert.deepEqual(L.parseCsv('a"b,c'), [['a"b', 'c']]); // a quote inside an unquoted field is kept
  assert.deepEqual(L.parseCsv(''), []);
  assert.deepEqual(L.parseCsv('\n'), [['']]);
  // column letters follow the spreadsheet order
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701].map(L.columnLetters), ['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ']);
  // a cell that reads as a number is right-aligned; text is not
  for (const v of ['3', ' -4.5 ', '+1e3', '.5', '0']) assert.equal(L.isNumericCell(v), true, v);
  for (const v of ['', 'a1', '1,000', '1.2.3', '--1', 'NaN', '12abc']) assert.equal(L.isNumericCell(v), false, v);
  // rainbow classes cycle through the palette
  assert.equal(L.rainbowClass(0), 'rb0');
  assert.equal(L.rainbowClass(5), 'rb5');
  assert.equal(L.rainbowClass(6), 'rb0');
  assert.equal(L.isCsv('Data.CSV'), true);
  assert.equal(L.isCsv('data.json'), false);
});

test('ut_37 JSONL: its own badge, highlighted as JSON line by line (one JSON value per line)', () => {
  assert.equal(L.badgeFor('events.jsonl').label, 'JSONL');
  assert.equal(L.badgeFor('events.jsonl').cls, 'jsonl');
  assert.equal(L.badgeFor('events.jsonl').src, '/icons/json.svg');
  assert.equal(L.badgeFor('data.json').label, 'JSON');
  assert.equal(L.textLanguage('events.jsonl'), 'json');
  assert.equal(L.keyColorClass('event'), L.keyColorClass('event'));
  assert.equal(L.textLanguage('data.json'), 'json');
  assert.equal(L.isPreviewText('x.JSONL'), true);
});

test('ut_40 edit marks: a block takes the most urgent state of its lines and the newest committed time', () => {
  const marks = { times: [1000, null, 3000, null], states: 'cscu', authors: ['Ann', null, 'Bo', null] };
  assert.deepEqual(L.blockMark(marks, 1, 1), { state: null, time: 1000000, author: 'Ann' });
  assert.deepEqual(L.blockMark(marks, 2, 2), { state: 's', time: null, author: null });
  assert.deepEqual(L.blockMark(marks, 1, 4), { state: 'u', time: 3000000, author: 'Bo' });
  const now = 1000000 + 57 * 60 * 1000;
  assert.equal(L.editMarkText({ state: null, time: 1000000, author: 'Ann' }, now), 'Ann, 57 minutes ago');
  assert.equal(L.editMarkText({ state: null, time: 1000000, author: null }, now), '57 minutes ago');
  assert.equal(L.editMarkText({ state: 'u', time: null, author: null }, now), 'Uncommitted changes, not staged');
  assert.equal(L.editMarkText({ state: 's', time: 1000000, author: 'Ann' }, now), 'Uncommitted changes, staged · Ann, 57 minutes ago');
});

test('ut_42 CSV record start lines and line splitting (a quoted line break spans lines)', () => {
  const r = L.parseCsvRecords('a,b\n"x\ny",2\n3,4\n');
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.starts, [1, 2, 4]);
  assert.deepEqual(L.parseCsvRecords('\uFEFFq\r\nw\r\n').starts, [1, 2]);
  assert.deepEqual(L.splitLines('a\r\nb\n'), ['a', 'b']);
  assert.deepEqual(L.splitLines('a\n\nb'), ['a', '', 'b']);
  assert.deepEqual(L.splitLines(''), []);
});

test('ut_44 JSON search: keys and values in document order, with paths; the limit cuts the list', () => {
  const v = { name: 'fixture', items: [1, 'needle', { token: 'x' }], token: 'fake' };
  const r = L.jsonSearch(v, 'needle', 10);
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].label, 'items[1]');
  assert.equal(L.jsonSearch(v, 'token', 10).results[0].label, 'items[2].token');
  assert.equal(L.jsonSearch(v, 'f', 10).results.length, 2); // fixture, fake
  assert.equal(L.jsonSearch({ a: 1, b: 2, c: 3 }, '', 10).results.length, 0);
  const many = { list: Array.from({ length: 50 }, (_, i) => 'v' + i) };
  const cut = L.jsonSearch(many, 'v', 5);
  assert.equal(cut.results.length, 5);
  assert.equal(cut.truncated, true);
  assert.equal(L.hasLongLine('a\n' + 'x'.repeat(3000), 2000), true);
  assert.equal(L.hasLongLine('a\nb', 2000), false);
});


// UT-46: the path bar's folder is shortened from the left, the file name is never part of it.
test('ut_46 path bar folder: whole when it fits, else the last folders, else an ellipsis', () => {
  assert.equal(L.fitFolder('', () => false), ''); // a file in the root: no folder
  assert.equal(L.fitFolder('docs/a', (t) => t.length <= 20), 'docs/a/');
  assert.equal(L.fitFolder('docs/guides/api', (t) => t.length <= 13), '…/guides/api/');
  assert.equal(L.fitFolder('docs/guides/api', (t) => t.length <= 6), '…/api/');
  assert.equal(L.fitFolder('docs/guides/api', (t) => t.length <= 3), '…/api/'); // the last folder, cut by the page
  assert.equal(L.fitFolder('docs', () => false), 'docs/'); // a single folder is never shortened
});

// UT-45: a Markdown block's changed line numbers: consecutive changed lines become one range; committed lines are skipped.
test('ut_45 changed line runs: one run per state change, committed lines skipped', () => {
  const marks = { states: 'cccsuccscu' }; // lines 1..10: changed at 4 (s), 5 (u), 8 (s) and 10 (u)
  assert.deepEqual(L.changedLineRuns(marks, 1, 10), [
    { text: '4', state: 's' }, { text: '5', state: 'u' }, { text: '8', state: 's' }, { text: '10', state: 'u' },
  ]);
  assert.deepEqual(L.changedLineRuns(marks, 1, 3), []);
  assert.deepEqual(L.changedLineRuns(marks, 6, 6), []);
  assert.deepEqual(L.changedLineRuns(marks, 4, 5), [{ text: '4', state: 's' }, { text: '5', state: 'u' }]);
});

// UT-57: runs of one state, the new state n, and the block state priority u over s over n over c.
test('ut_57 per-line runs, new state and block priority', () => {
  assert.deepEqual(L.changedLineRuns({ states: 'nnn' }, 1, 3), [{ text: '1\u20133', state: 'n' }]);
  assert.deepEqual(L.changedLineRuns({ states: 'cuc' }, 1, 3), [{ text: '2', state: 'u' }]);
  assert.equal(L.blockMark({ states: 'ncn', times: [null, null, null], authors: [] }, 1, 3).state, 'n');
  assert.equal(L.blockMark({ states: 'sn', times: [null, null], authors: [] }, 1, 2).state, 's');
  assert.equal(L.blockMark({ states: 'un', times: [null, null], authors: [] }, 1, 2).state, 'u');
  assert.equal(L.editMarkText({ state: 'n', time: null, author: null }, 0), 'New, not committed');
});

// UT-52: a file of a worktree mount keeps its links inside its own worktree; a link that climbs out is plain text.
test('ut_52 links inside a worktree mount stay in that mount', () => {
  const f = '@worktrees/feat/docs/a.md';
  assert.equal(L.resolveRelative(f, './b.md'), '@worktrees/feat/docs/b.md');
  assert.equal(L.resolveRelative(f, '../README.md'), '@worktrees/feat/README.md');
  assert.equal(L.resolveRelative(f, '/x.md'), '@worktrees/feat/x.md');
  assert.equal(L.resolveRelative(f, '../../README.md'), null);
  assert.equal(L.resolveRelative(f, '../../../x.md'), null);
  assert.equal(L.resolveRelative('@worktrees/feat/a.md', '../x.md'), null);
  assert.equal(L.resolveRelative('@worktrees/feat/a.md', '/'), null);
  // outside a mount nothing changes
  assert.equal(L.resolveRelative('docs/a.md', '../README.md'), 'README.md');
  assert.equal(L.resolveRelative('docs/a.md', '../../x.md'), null);
  assert.equal(L.classifyLink('../../README.md', f, new Set(['README.md'])).kind, 'text');
  assert.equal(L.classifyLink('../README.md', f, new Set(['@worktrees/feat/README.md'])).kind, 'internal');
  assert.equal(L.rewriteImageSrc('../../pic.png', f), null);
  assert.equal(L.rewriteImageSrc('pic.png', f), '/files/' + L.encodePath('@worktrees/feat/docs/pic.png'));
});

// UT-55: the full-screen viewer's fit and zoom rules.
test('ut_55 viewer fit and zoom', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b);
  near(L.fitScale(1000, 800, 320, 200, 1), 1);
  near(L.fitScale(1000, 800, 4000, 1000, 1), 0.23);
  near(L.fitScale(1000, 800, 500, 4000, 1), 0.184);
  near(L.fitScale(1000, 800, 100, 50, 4), 4);
  for (const bad of [0, -5, 'x', NaN]) near(L.fitScale(1000, 800, bad, 200, 1), 1);
  assert.deepEqual(L.zoomView({ x: 0, y: 0, s: 1 }, 2, 100, 50), { x: -100, y: -50, s: 2 });
  const v = L.zoomView({ x: 30, y: -20, s: 1.5 }, 1.7, 210, 90);
  near((210 - v.x) / v.s, (210 - 30) / 1.5); near((90 - v.y) / v.s, (90 + 20) / 1.5);
  assert.equal(L.zoomView({ x: 0, y: 0, s: 19 }, 10, 5, 5).s, 20);
  assert.equal(L.zoomView({ x: 0, y: 0, s: 0.06 }, 0.1, 5, 5).s, 0.05);
  const top = L.zoomView({ x: 3, y: 4, s: 20 }, 2, 9, 9);
  assert.deepEqual(top, { x: 3, y: 4, s: 20 });
  assert.deepEqual(L.zoomView({ x: 1, y: 2, s: 3 }, 0, 9, 9), { x: 1, y: 2, s: 3 });
  assert.deepEqual(L.zoomView({ x: 1, y: 2, s: 3 }, -1, 9, 9), { x: 1, y: 2, s: 3 });
});

// UT-60: a file's tree mark is the edit-mark colour of its git state; a clean or unknown file has none.
test('ut_60 tree state classes match the edit-mark colours', () => {
  assert.equal(L.treeStateClass('u'), 'git-u');
  assert.equal(L.treeStateClass('s'), 'git-s');
  assert.equal(L.treeStateClass('n'), 'git-n');
  assert.equal(L.treeStateClass(undefined), '');
  assert.equal(L.treeStateClass('x'), '');
});

// UT-61: the virtual text window keeps the reader's scroll position: the browser's scroll anchoring must not move it.
test('ut_61 text previews set overflow-anchor none', () => {
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  const rule = css.match(/\.text-preview\s*\{[^}]*\}/);
  assert.ok(rule, 'a .text-preview rule exists');
  assert.match(rule[0], /overflow-anchor:\s*none/);
});

// UT-62 (PRD 8.4): a rendered page is kept only when the path and the text are the same.
test('ut_62 canReuse is true only for the same path and the same text', () => {
  const rendered = { path: 'a.md', text: '# A\n' };
  assert.equal(L.canReuse(rendered, 'a.md', '# A\n'), true);
  assert.equal(L.canReuse(rendered, 'b.md', '# A\n'), false);
  assert.equal(L.canReuse(rendered, 'a.md', '# A\nmore\n'), false);
  assert.equal(L.canReuse(null, 'a.md', '# A\n'), false);
  assert.equal(L.canReuse(undefined, 'a.md', ''), false);
  assert.equal(L.canReuse({ path: 'a.md', text: '' }, 'a.md', ''), true);
});

// find in the document (PRD 7.7)
const Find = require('./find.js');
test('ut_64 matches fold ASCII case only, keep offsets and do not overlap', () => {
  assert.deepEqual(Find.matches('Alpha ALPHA alpha', 'alPha'), [0, 6, 12]);
  assert.deepEqual(Find.matches('aaaa', 'aa'), [0, 2]);
  assert.deepEqual(Find.matches('\u00c4 \u00e4 \u6587\u4ef6', '\u00e4'), [2]);
  assert.deepEqual(Find.matches('\u0130x', 'x'), [1]);
  assert.deepEqual(Find.matches('text', ''), []);
  assert.equal(Find.matches('a'.repeat(3000), 'a').length, Find.MAX);
});
