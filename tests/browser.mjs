#!/usr/bin/env node
// Browser acceptance checks (PRD 13) driven over the Chrome DevTools Protocol, no extra packages
// (Node 22 has a global WebSocket and fetch). Usage:
//   node tests/browser.mjs --base http://127.0.0.1:4100 [--chrome PATH] [--ids AC-04,AC-05] [--verbose]
// Prints one JSON array of {id, ok, note} on stdout. Chrome runs headless with a throw-away profile.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const BASE = opt('--base', 'http://127.0.0.1:4100');
const CHROME = opt('--chrome', process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const IDS = (opt('--ids', '') || '').split(',').filter(Boolean);
const VERBOSE = args.includes('--verbose');
// Fixture edits for the live-reload checks. Local mode edits files directly; with --docker NAME the
// server runs inside a Linux container and files are edited there with `docker exec`.
const ROOT = opt('--root', '');
const BIN = opt('--bin', '');
const DOCKER = opt('--docker', '');
const CROOT = opt('--croot', '/tmp/work/tests/fixtures/site');
const CBIN = opt('--cbin', '/tmp/target/release/dbr');
const fx = (rel) => `${DOCKER ? CROOT : ROOT}/${rel}`;
const ops = DOCKER ? {
  read: (p) => spawnSync('docker', ['exec', DOCKER, 'cat', p], { encoding: 'utf8' }).stdout,
  write: (p, c) => { spawnSync('docker', ['exec', '-i', DOCKER, 'sh', '-c', 'cat > "$1"', 'sh', p], { input: c }); },
  remove: (p) => { spawnSync('docker', ['exec', DOCKER, 'rm', '-f', p]); },
  // 50 rewrites in one container-side loop, so the burst really fits in about a second.
  burst: async (p, n, delayMs) => {
    const script = 'i=0; while [ $i -lt ' + n + ' ]; do { printf "# API\\n\\nwrite %s\\n" $i; [ $i -eq ' + (n - 1) + ' ] && printf "\\nFINAL-47\\n"; } > "$1"; i=$((i+1)); sleep ' + (delayMs / 1000) + '; done';
    spawnSync('docker', ['exec', DOCKER, 'sh', '-c', script, 'sh', p]);
  },
} : {
  read: (p) => readFileSync(p, 'utf8'),
  write: (p, c) => writeFileSync(p, c),
  remove: (p) => rmSync(p, { force: true }),
  burst: async (p, n, delayMs) => {
    for (let i = 0; i < n; i++) {
      writeFileSync(p, `# API\n\nwrite ${i}\n` + (i === n - 1 ? '\nFINAL-47\n' : ''));
      await sleep(delayMs);
    }
  },
};
// Runs `fn` with a fixture file edited, and always puts the original content back.
async function withEdit(rel, edit, fn) {
  const original = ops.read(fx(rel));
  try {
    ops.write(fx(rel), edit(original));
    return await fn();
  } finally {
    ops.write(fx(rel), original);
  }
}
function startServer(port) {
  if (DOCKER) {
    spawnSync('docker', ['exec', '-d', DOCKER, CBIN, CROOT, '--port', String(port), '--no-open']);
    return { stop: () => { spawnSync('docker', ['exec', DOCKER, 'pkill', '-INT', '-f', `dbr.*--port ${port}`]); } };
  }
  const proc = spawn(BIN, [ROOT, '--port', String(port), '--no-open'], { stdio: 'ignore' });
  return { stop: () => proc.kill('SIGINT') };
}
async function portAnswers(port, want, timeout = 10000) {
  return waitFor(async () => { try { const r = await fetch(`http://127.0.0.1:${port}/`); return want ? r.ok : false; } catch (e) { return !want; } }, timeout, 100);
}
const log = (...a) => { if (VERBOSE) console.error('[browser]', ...a); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 10000, every = 50) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = null; }
    await sleep(every);
  }
  return null;
}

// ---------------------------------------------------------------- CDP client
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        this.listeners.forEach((l) => l(msg));
      }
    };
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('cdp connect failed')); });
    return new CDP(ws);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(fn) { this.listeners.push(fn); }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function launchChrome() {
  if (!existsSync(CHROME)) throw new Error('Chrome not found at ' + CHROME);
  const dir = mkdtempSync(join(tmpdir(), 'docs-browser-chrome-'));
  const flags = [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--no-proxy-server', '--window-size=1280,800', 'about:blank',
  ];
  // Inside a Linux container Chromium cannot create its sandbox and has a tiny /dev/shm. These flags are
  // used for the throw-away test browser only, never on a desktop.
  if (process.platform === 'linux') flags.splice(1, 0, '--no-sandbox', '--disable-dev-shm-usage');
  const proc = spawn(CHROME, flags, { stdio: 'ignore' });
  const portFile = join(dir, 'DevToolsActivePort');
  const ok = await waitFor(() => existsSync(portFile), 15000, 100);
  if (!ok) { proc.kill(); throw new Error('Chrome did not start'); }
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const cdp = await CDP.connect(`ws://127.0.0.1:${port}${path}`);
  return { cdp, proc, dir };
}

// ---------------------------------------------------------------- page helper
async function openPage(cdp, url, { waitReady = true, base = BASE, fakeEventSource = false } = {}) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const contexts = [];
  const childSessions = [];
  cdp.on((msg) => {
    if (msg.method === 'Target.attachedToTarget' && msg.sessionId === sessionId
        && msg.params.targetInfo.type === 'iframe') {
      childSessions.push(msg.params.sessionId); // a sandboxed iframe may live in its own process
    }
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.executionContextCreated') contexts.push(msg.params.context);
    if (msg.method === 'Runtime.executionContextsCleared') contexts.length = 0;
  });
  const s = (method, params) => cdp.send(method, params, sessionId);
  await s('Page.enable'); await s('Runtime.enable');
  await s('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  // Collect postMessage reports sent by the fixture page inside the sandboxed iframe.
  await s('Page.addScriptToEvaluateOnNewDocument', { source:
    "window.__reports = []; window.addEventListener('message', function (e) { if (e.data && e.data.type === 'fixture-report') window.__reports.push(e.data); });" });
  if (fakeEventSource) {
    // Test-only: the page gets an EventSource that never connects. The test then delivers events itself,
    // at exact moments, so interleavings that depend on server timing can be made deterministic.
    await s('Page.addScriptToEvaluateOnNewDocument', { source:
      "window.__es = []; window.EventSource = function (url) { this.url = url; this.readyState = 1; window.__es.push(this); };" });
  }
  const page = {
    targetId, sessionId, contexts,
    async ev(expression, contextId) {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, contextId });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async goto(u) { await s('Page.navigate', { url: base + u }); },
    async media(scheme) {
      await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    },
    async viewport(w, h) {
      await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    },
    async mouse(type, x, y, extra = {}) {
      await s('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    },
    // `text` is what the key types; without it the page gets the key events but no character is inserted.
    async key(key, code, vk, modifiers = 0, text = undefined) {
      await s('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text });
      await s('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
    },
    async ready(timeout = 10000) {
      return waitFor(() => page.ev("document.body && document.body.dataset.state === 'ready'"), timeout);
    },
    // Evaluates inside the (sandboxed) child frame: in its own session if it is out-of-process,
    // otherwise in its execution context.
    async childEval(expression) {
      if (childSessions.length) {
        const sid = childSessions[childSessions.length - 1];
        const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
        return r.result.value;
      }
      const ctx = await page.childContextId();
      if (ctx === null) return null;
      return page.ev(expression, ctx);
    },
    async childContextId() {
      const { frameTree } = await s('Page.getFrameTree');
      const child = frameTree.childFrames && frameTree.childFrames[0];
      if (!child) return null;
      const ctx = contexts.filter((c) => c.auxData && c.auxData.frameId === child.frame.id).pop();
      return ctx ? ctx.id : null;
    },
    async close() { try { await cdp.send('Target.closeTarget', { targetId }); } catch (e) { /* ignore */ } },
  };
  if (url) {
    await page.goto(url);
    if (waitReady) await page.ready();
  }
  return page;
}

// ---------------------------------------------------------------- the checks
const enc = encodeURIComponent;
const checks = {};

checks['AC-03b'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  const r = await p.ev("({tables: document.querySelectorAll('#preview table').length, boxes: document.querySelectorAll('#preview input[type=checkbox]').length})");
  await p.close();
  return [r.tables === 1 && r.boxes === 2, JSON.stringify(r)];
};

checks['AC-04'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/architecture.md');
  const n = await p.ev("document.querySelectorAll('.mermaid svg').length");
  await p.close();
  return [n === 1, `.mermaid svg count=${n}`];
};

checks['AC-05'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/bad-mermaid.md');
  const r = await p.ev("({box: !!document.querySelector('.mermaid-error'), text: (document.querySelector('.mermaid-error')||{}).textContent || '', h1: (document.querySelector('#preview h1')||{}).textContent || ''})");
  await p.close();
  const ok = r.box && r.text.includes('flowchart LR') && r.text.includes('A --> --> B') && r.h1 === 'Bad Mermaid Page';
  return [ok, `box=${r.box} source_in_box=${r.text.includes('A --> --> B')} h1=${JSON.stringify(r.h1)}`];
};

checks['AC-06'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/flow.html');
  const frames = await p.ev("Array.from(document.querySelectorAll('iframe')).map(f => f.getAttribute('sandbox'))");
  const report = await waitFor(() => p.ev('window.__reports[0] || null'), 8000);
  const color = await waitFor(() => p.childEval("getComputedStyle(document.querySelector('h1')).color"), 5000);
  await p.close();
  const ok = frames.length === 1 && frames[0] === 'allow-scripts allow-popups' && report
    && report.ran === true && report.parentAccess === 'blocked' && report.apiFetch === 'blocked'
    && color === 'rgb(255, 0, 0)';
  return [!!ok, `iframes=${JSON.stringify(frames)} report=${JSON.stringify(report)} h1color=${color}`];
};

checks['AC-07b'] = async (cdp) => {
  const p = await openPage(cdp, '/files/docs/flow.html', { waitReady: false });
  const report = await waitFor(() => p.ev("(function(){var t=document.getElementById('report'); try { var j=JSON.parse(t.textContent); return j.apiFetch==='pending'?null:j; } catch(e){ return null; } })()"), 8000);
  await p.close();
  const ok = report && report.ran === true && report.apiFetch === 'blocked' && report.parentAccess !== 'LEAK';
  return [!!ok, `top-level report=${JSON.stringify(report)}`];
};

checks['AC-09'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  await p.ev("window.__marker = 42; document.querySelector('a[data-internal=\"docs/architecture.md\"]').click(); true");
  const moved = await waitFor(() => p.ev("location.search === '?file=docs/architecture.md' && document.body.dataset.state === 'ready' && document.title.startsWith('docs/architecture.md')"), 8000);
  const r = await p.ev("({marker: window.__marker, search: location.search, selected: (document.querySelector('#tree a.selected')||{}).dataset && document.querySelector('#tree a.selected').dataset.path})");
  await p.close();
  return [!!moved && r.marker === 42 && r.selected === 'docs/architecture.md', JSON.stringify(r)];
};

checks['AC-10'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/links.md');
  const r = await p.ev(`({
    jsHref: document.querySelectorAll('#preview a[href^="javascript"]').length,
    internal: !!document.querySelector('#preview a[data-internal="docs/api.md"]'),
    plain: Array.from(document.querySelectorAll('#preview .plain-link')).map(e => e.tagName + ':' + e.textContent),
    anchorsWithoutHref: Array.from(document.querySelectorAll('#preview a')).filter(a => !a.getAttribute('href')).length
  })`);
  await p.ev("document.querySelector('#preview a[data-internal=\"docs/api.md\"]').click(); true");
  const moved = await waitFor(() => p.ev("location.search === '?file=docs/api.md' && document.body.dataset.state === 'ready' && document.title.startsWith('docs/api.md')"), 8000);
  await p.close();
  const plainOk = r.plain.includes('SPAN:out') && r.plain.includes('SPAN:t');
  return [r.jsHref === 0 && r.internal && plainOk && r.anchorsWithoutHref === 0 && !!moved, JSON.stringify(r) + ` navigated=${!!moved}`];
};

checks['AC-12b'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/big.md');
  const t = await p.ev("(document.querySelector('#preview .state')||{}).textContent");
  await p.close();
  return [t === 'File too large', `state=${JSON.stringify(t)}`];
};

checks['AC-13b'] = async (cdp) => {
  const file = 'docs/中文 筆記.md';
  const p = await openPage(cdp, '/?file=' + file.split('/').map(enc).join('/'));
  const r = await p.ev("({h1: (document.querySelector('#preview h1')||{}).textContent, selected: document.querySelector('#tree a.selected') && document.querySelector('#tree a.selected').dataset.path})");
  await p.close();
  return [r.h1 === 'CJK name' && r.selected === file, JSON.stringify(r)];
};

checks['AC-14b'] = async (cdp) => {
  const p = await openPage(cdp, '/');
  const t = await p.ev("document.getElementById('tree-banners').textContent");
  await p.close();
  return [t.includes('Tree truncated'), `tree banner=${JSON.stringify(t)}`];
};

checks['AC-15'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/utf8-bad.md');
  const r = await p.ev("({banner: document.getElementById('banners').textContent, h1: (document.querySelector('#preview h1')||{}).textContent})");
  await p.close();
  return [r.banner.includes('File contained invalid UTF-8') && r.h1 === 'Bad bytes', JSON.stringify(r)];
};

checks['AC-17'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/subdir/rel.md');
  const w = await waitFor(() => p.ev("(function(){var i=document.querySelector('#preview img'); return i && i.complete && i.naturalWidth>0 ? i.naturalWidth : null;})()"), 8000);
  await p.close();
  return [!!w, `image naturalWidth=${w}`];
};

checks['AC-40'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/architecture.md');
  const first = await p.ev("({open: !!document.querySelector('details[data-dir=\"docs\"]').open, sel: document.querySelector('#tree a.selected') && document.querySelector('#tree a.selected').dataset.path})");
  await p.ev('window.__beforeReload = 1; location.reload(); true');
  await waitFor(() => p.ev("window.__beforeReload === undefined && document.body.dataset.state === 'ready'"), 10000);
  const reloaded = await p.ev("({search: location.search, open: !!document.querySelector('details[data-dir=\"docs\"]').open, sel: document.querySelector('#tree a.selected') && document.querySelector('#tree a.selected').dataset.path})");
  await p.ev("document.querySelector('#tree a[data-path=\"README.md\"]').click(); true");
  await waitFor(() => p.ev("location.search === '?file=README.md' && document.body.dataset.state === 'ready' && document.title.startsWith('README.md')"), 8000);
  await p.ev('history.back(); true');
  const back = await waitFor(() => p.ev("location.search === '?file=docs/architecture.md' && document.body.dataset.state === 'ready' && document.title.startsWith('docs/architecture.md') && (document.querySelector('#preview h1')||{}).textContent === 'Architecture'"), 8000);
  await p.ev('history.forward(); true');
  const fwd = await waitFor(() => p.ev("location.search === '?file=README.md' && document.body.dataset.state === 'ready' && document.title.startsWith('README.md') && (document.querySelector('#preview h1')||{}).textContent === 'Root README'"), 8000);
  await p.close();
  const ok = first.open && first.sel === 'docs/architecture.md' && reloaded.search === '?file=docs/architecture.md'
    && reloaded.open && reloaded.sel === 'docs/architecture.md' && back && fwd;
  return [!!ok, JSON.stringify({ first, reloaded, back: !!back, forward: !!fwd })];
};

checks['AC-41'] = async (cdp) => {
  const urls = ['/?file=does/not/exist.md', '/?file=../../etc/hosts', '/?file=.env'];
  const got = [];
  for (const u of urls) {
    const p = await openPage(cdp, u);
    const r = await p.ev(`(async () => ({ state: (document.querySelector('#preview .state')||{}).textContent, shell: (await fetch(location.href)).status }))()`);
    got.push([u, r.state, r.shell]);
    await p.close();
  }
  const ok = got.every(([, state, shell]) => state === 'File not found' && shell === 200);
  return [ok, JSON.stringify(got)];
};

checks['AC-42'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/long.md#bottom');
  await sleep(300);
  const r = await p.ev("(function(){var h=document.getElementById('user-content-bottom'); if(!h) return null; var b=h.getBoundingClientRect(); return {top: Math.round(b.top), inView: b.top >= 0 && b.bottom <= window.innerHeight, mainScroll: document.getElementById('main').scrollTop}; })()");
  // Re-opening the same long file without a hash must start at the top. A short file would not prove
  // this (the browser clamps the offset itself), so the page must be as tall as the one just left.
  await p.ev("document.querySelector('#tree a[data-path=\"docs/long.md\"]').click(); true");
  await waitFor(() => p.ev("location.search === '?file=docs/long.md' && location.hash === '' && document.body.dataset.state === 'ready'"), 8000);
  await sleep(200);
  const after = await p.ev("document.getElementById('main').scrollTop");
  await p.close();
  return [!!(r && r.inView && r.mainScroll > 0) && after === 0, JSON.stringify({ anchor: r, scrollAfterNavigation: after })];
};


checks['AC-70'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  const width = () => p.ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  const handle = () => p.ev("(function(){var r=document.getElementById('resizer').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + 200};})()");
  const dragTo = async (toX) => {
    const h = await handle();
    await p.mouse('mousePressed', h.x, h.y);
    for (const x of [h.x + (toX - h.x) / 2, toX]) await p.mouse('mouseMoved', x, h.y);
    await p.mouse('mouseReleased', toX, h.y);
    return width();
  };
  const reload = async () => { await p.ev('location.reload(); true'); await sleep(300); await p.ready(); };
  const store = (v) => p.ev(`localStorage.setItem('docs-browser.sidebarWidth', ${JSON.stringify(v)}); true`);
  const out = {};
  try {
    out.start = await width();
    // The grab point inside the 6 px divider must not make the first move jump: +120 px gives exactly +120.
    const h0 = await handle();
    await p.mouse('mousePressed', h0.x, h0.y);
    await p.mouse('mouseMoved', h0.x + 120, h0.y);
    out.duringDrag = await width();
    out.resizingDuringDrag = await p.ev("document.body.classList.contains('resizing')");
    // Losing pointer capture without a pointerup must not leave the drag state stuck.
    await p.ev("document.getElementById('resizer').releasePointerCapture(1); true");
    // Chromium fires `lostpointercapture` when the next pointer event is processed, so move the mouse once
    // (with a real mouse this happens at once).
    await p.mouse('mouseMoved', h0.x + 121, h0.y);
    await sleep(80);
    out.resizingAfterLostCapture = await p.ev("document.body.classList.contains('resizing')");
    await p.mouse('mouseReleased', h0.x + 120, h0.y);
    out.afterDrag = await width();
    out.stored = await p.ev("localStorage.getItem('docs-browser.sidebarWidth')");
    await reload();
    out.afterReload = await width();
    out.tooWide = await dragTo(1270);   // 60% of the 1280 px test window is 768
    out.tooNarrow = await dragTo(5);    // the minimum is 180
    // A stored value from another screen or version is clamped, or ignored when it is not a plain integer.
    await store('5000'); await reload(); out.storedTooBig = await width();
    await store('12');   await reload(); out.storedTooSmall = await width();
    await store(' 420 '); await reload(); out.storedPadded = await width();
    await store('abc');  await reload(); out.storedGarbage = await width();
    // The chosen width survives a smaller window and comes back when the window grows again.
    await store('600');  await reload(); out.chosen600 = await width();
    await p.viewport(800, 800); await sleep(150); out.inSmallWindow = await width();   // 60% of 800 is 480
    await p.viewport(1280, 800); await sleep(150); out.afterRegrow = await width();
    const h = await handle();
    for (const n of [1, 2]) {           // two clicks: a double click resets the width
      await p.mouse('mousePressed', h.x, h.y, { clickCount: n });
      await p.mouse('mouseReleased', h.x, h.y, { clickCount: n });
    }
    await sleep(100);
    out.afterDoubleClick = await width();
    out.aria = await p.ev("(function(){var r=document.getElementById('resizer'); return [r.getAttribute('aria-valuemin'), r.getAttribute('aria-valuenow'), r.getAttribute('aria-valuemax')].join('/');})()");
    await p.ev("document.getElementById('resizer').focus(); true");
    await p.key('ArrowRight', 'ArrowRight', 39);
    out.keyRight = await width();
    await p.key('ArrowLeft', 'ArrowLeft', 37);
    out.keyLeft = await width();
  } finally {
    await p.ev("localStorage.removeItem('docs-browser.sidebarWidth'); true");
    await p.close();
  }
  const near = (a, b, d = 1) => Math.abs(a - b) <= d;
  const ok = out.start === 300 && near(out.duringDrag, 420) && out.resizingDuringDrag === true
    && out.resizingAfterLostCapture === false && near(out.afterDrag, 420) && out.stored === String(out.afterDrag)
    && near(out.afterReload, out.afterDrag) && out.tooWide === 768 && out.tooNarrow === 180
    && out.storedTooBig === 768 && out.storedTooSmall === 180 && out.storedPadded === 300 && out.storedGarbage === 300
    && out.chosen600 === 600 && out.inSmallWindow === 480 && out.afterRegrow === 600
    && out.afterDoubleClick === 300 && out.aria === '180/300/768' && out.keyRight === 316 && out.keyLeft === 300;
  return [ok, JSON.stringify(out)];
};

// ---------------------------------------------------------------- live reload (M4)
const READY = "document.body.dataset.state === 'ready'";
const loadCounter = "(function(){ var f=document.querySelector('iframe.html-frame'); window.__loads=0; f.addEventListener('load', function(){ window.__loads++; }); return true; })()";

checks['AC-43'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/long.md');
  await p.ev("document.getElementById('main').scrollTop = 3000; window.__marker = 43; true");
  const before = await p.ev("document.getElementById('main').scrollTop");
  const t0 = Date.now();
  const res = await withEdit('docs/long.md', (c) => c + '\n\nLIVE-43-MARK\n', async () => {
    const shown = await waitFor(() => p.ev("document.getElementById('preview').textContent.includes('LIVE-43-MARK')"), 2000, 25);
    return { shown: !!shown, ms: Date.now() - t0 };
  });
  const after = await p.ev("({scroll: document.getElementById('main').scrollTop, marker: window.__marker})");
  await p.close();
  const ok = res.shown && after.marker === 43 && Math.abs(after.scroll - before) <= 5;
  return [ok, JSON.stringify({ ...res, scrollBefore: before, scrollAfter: after.scroll, marker: after.marker })];
};

checks['AC-44'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/flow.html');
  await p.ev(loadCounter);
  const loads = await withEdit('docs/flow.html', (c) => c, async () => waitFor(() => p.ev('window.__loads >= 1 ? window.__loads : null'), 2000, 25));
  await p.close();
  return [!!loads, `iframe load events after the edit=${loads}`];
};

// The same behaviour as the AC-45 steps above, but with the events delivered by the test at exact moments
// (a fake EventSource), so it does not depend on how the server's debounce lines up with the client's.
async function deterministicRaces(cdp) {
  const emit = (p, ev) => p.ev(`window.__es[0].onmessage({ data: ${JSON.stringify(JSON.stringify(ev))} }); true`);
  const out = { staleTimer: null, notFoundThenCreated: null };

  // A: `changed` arrives (a 250 ms re-render timer starts), then the file is deleted and `removed`
  // arrives before the timer fires. The timer must not turn "no longer exists" into an error page, and
  // the preview must come back when the file returns.
  const relA = 'docs/live-45-race.md';
  ops.write(fx(relA), '# Race A\n');
  let p = await openPage(cdp, '/?file=' + relA, { fakeEventSource: true });
  try {
    await emit(p, { type: 'changed', path: relA });
    ops.remove(fx(relA));
    await emit(p, { type: 'removed', path: relA });
    await sleep(900); // the stale timer would have fired by now
    const text = await p.ev("(document.querySelector('#preview .state')||{}).textContent");
    ops.write(fx(relA), '# Race A back\n');
    await sleep(700); // the real server's watcher must list the file before the client re-reads the tree
    await emit(p, { type: 'tree' });
    const back = await waitFor(() => p.ev("(document.querySelector('#preview h1')||{}).textContent === 'Race A back'"), 3000, 50);
    out.staleTimer = { stateAfterTimer: text, restored: !!back };
  } finally {
    ops.remove(fx(relA));
    await p.close();
  }

  // B: a deep link to a file that does not exist yet shows "File not found"; when the file appears and a
  // `tree` event lists it, the preview must restore itself (a 404 must mark the file as missing).
  const relB = 'docs/live-45-late.md';
  ops.remove(fx(relB));
  p = await openPage(cdp, '/?file=' + relB, { fakeEventSource: true });
  try {
    const first = await p.ev("(document.querySelector('#preview .state')||{}).textContent");
    ops.write(fx(relB), '# Late file\n');
    await sleep(700);
    await emit(p, { type: 'tree' });
    const shown = await waitFor(() => p.ev("(document.querySelector('#preview h1')||{}).textContent === 'Late file'"), 3000, 50);
    out.notFoundThenCreated = { first, restored: !!shown };
  } finally {
    ops.remove(fx(relB));
    await p.close();
  }
  out.ok = !!(out.staleTimer && out.staleTimer.stateAfterTimer === 'File no longer exists' && out.staleTimer.restored
    && out.notFoundThenCreated && out.notFoundThenCreated.first === 'File not found' && out.notFoundThenCreated.restored);
  return out;
}

checks['AC-45'] = async (cdp) => {
  const rel = 'docs/live-45.md';
  ops.remove(fx(rel));
  const p = await openPage(cdp, '/?file=docs/api.md');
  try {
    ops.write(fx(rel), '# Live 45\n');
    const listed = await waitFor(() => p.ev(`!!document.querySelector('#tree a[data-path="${rel}"]')`), 2500, 50);
    await p.goto('/?file=' + rel);
    await p.ready();
    const first = await p.ev("(document.querySelector('#preview h1')||{}).textContent");
    ops.remove(fx(rel));
    const gone = await waitFor(() => p.ev("(document.querySelector('#preview .state')||{}).textContent === 'File no longer exists'"), 2000, 25);
    const urlKept = await p.ev(`location.search === '?file=${rel}'`);
    ops.write(fx(rel), '# Live 45 again\n');
    const back = await waitFor(() => p.ev("(document.querySelector('#preview h1')||{}).textContent === 'Live 45 again'"), 2500, 25);
    // An edit followed by a delete inside the debounce window must not leave an error page behind:
    // a re-render still pending for the edit must not overwrite "no longer exists".
    ops.write(fx(rel), '# Live 45 edited\n');
    await sleep(300); // the `changed` event has arrived and the client's 250 ms re-render timer is pending
    ops.remove(fx(rel));
    const goneStates = ['File no longer exists', 'File not found'];
    const gone2 = await waitFor(() => p.ev("['File no longer exists', 'File not found'].indexOf((document.querySelector('#preview .state')||{}).textContent) >= 0"), 2500, 25);
    await sleep(1200); // long enough for the stale re-render and the removal event to both land
    const stillGone = await p.ev("(document.querySelector('#preview .state')||{}).textContent");
    ops.write(fx(rel), '# Live 45 third\n');
    const back2 = await waitFor(() => p.ev("(document.querySelector('#preview h1')||{}).textContent === 'Live 45 third'"), 2500, 25);
    const det = await deterministicRaces(cdp);
    return [!!listed && first === 'Live 45' && !!gone && urlKept && !!back && !!gone2 && goneStates.includes(stillGone) && !!back2 && det.ok,
      JSON.stringify({ listed: !!listed, first, goneMessage: !!gone, urlKept, restored: !!back, quickDeleteGone: !!gone2, afterWait: stillGone, restoredAgain: !!back2, deterministic: det })];
  } finally {
    ops.remove(fx(rel));
    await p.close();
  }
};

checks['AC-46'] = async (cdp) => {
  const rel = 'docs/new-46.md';
  ops.remove(fx(rel));
  const p = await openPage(cdp, '/?file=docs/architecture.md');
  try {
    ops.write(fx(rel), '# New 46\n');
    const appeared = await waitFor(() => p.ev(`!!document.querySelector('#tree a[data-path="${rel}"]')`), 2500, 50);
    const stillOpen = await p.ev("!!document.querySelector('details[data-dir=\"docs\"]').open");
    ops.remove(fx(rel));
    const vanished = await waitFor(() => p.ev(`!document.querySelector('#tree a[data-path="${rel}"]')`), 2500, 50);
    return [!!appeared && stillOpen && !!vanished, JSON.stringify({ appeared: !!appeared, docsStillExpanded: stillOpen, vanished: !!vanished })];
  } finally {
    ops.remove(fx(rel));
    await p.close();
  }
};

checks['AC-47'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/api.md');
  const count = () => p.ev("performance.getEntriesByType('resource').filter(function(e){ return e.name.indexOf('/api/file') >= 0; }).length");
  const base = await count();
  const original = ops.read(fx('docs/api.md'));
  try {
    const t0 = Date.now();
    await ops.burst(fx('docs/api.md'), 50, 20);
    const burstMs = Date.now() - t0;
    await sleep(2000);
    const renders = (await count()) - base;
    const final = await p.ev("document.getElementById('preview').textContent.includes('FINAL-47')");
    return [renders <= 5 && final && burstMs <= 2000, JSON.stringify({ rerenders: renders, finalContentShown: final, burstMs })];
  } finally {
    ops.write(fx('docs/api.md'), original);
    await p.close();
  }
};

checks['AC-52'] = async (cdp) => {
  const PORT = 4103;
  const rel = 'docs/after-restart-52.md';
  ops.remove(fx(rel));
  let server = startServer(PORT);
  try {
    if (!(await portAnswers(PORT, true))) return [false, 'test server did not start'];
    const p = await openPage(cdp, '/?file=README.md', { base: `http://127.0.0.1:${PORT}` });
    await p.ev('window.__marker = 52; true');
    await sleep(500); // let the EventSource connect
    server.stop();
    const down = await waitFor(() => p.ev("document.getElementById('live-status').textContent.indexOf('Server unreachable') >= 0 && !document.getElementById('live-status').hidden"), 15000, 100);
    ops.write(fx(rel), '# After restart\n');
    await portAnswers(PORT, false, 5000);
    server = startServer(PORT);
    await portAnswers(PORT, true);
    const cleared = await waitFor(() => p.ev("document.getElementById('live-status').hidden"), 25000, 100);
    // docs/ is closed on this page, and its children are built only when it opens: open it, then look for the file.
    const refetched = await waitFor(() => p.ev(`(function(){var d=document.querySelector('#tree details[data-dir="docs"]');if(d&&!d.open)d.open=true;return !!document.querySelector('#tree a[data-path="${rel}"]')})()`), 10000, 100);
    const marker = await p.ev('window.__marker');
    await p.close();
    return [!!down && !!cleared && !!refetched && marker === 52,
      JSON.stringify({ bannerShown: !!down, bannerCleared: !!cleared, treeRefetched: !!refetched, noManualReload: marker === 52 })];
  } finally {
    server.stop();
    ops.remove(fx(rel));
    await sleep(300);
  }
};

checks['AC-53'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=link-in/architecture.md');
  const shown = await withEdit('docs/architecture.md', (c) => c + '\n\nALIAS-53-MARK\n', async () =>
    waitFor(() => p.ev("document.getElementById('preview').textContent.includes('ALIAS-53-MARK')"), 2000, 25));
  await p.close();
  return [!!shown, `view of link-in/architecture.md re-rendered after editing docs/architecture.md: ${!!shown}`];
};

checks['AC-54'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/flow.html');
  await p.ev(loadCounter);
  const loads = await withEdit('docs/style.css', (c) => c + '\n/* live-54 */\n', async () => waitFor(() => p.ev('window.__loads >= 1 ? window.__loads : null'), 2000, 25));
  await p.close();
  return [!!loads, `iframe load events after editing style.css=${loads}`];
};

// ---- AC-71: Dracula in dark mode, rainbow headings, light mode unchanged
checks['AC-71'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    await p.media('dark');
    await p.goto('/?file=docs/code.md'); await p.ready();
    const cs = (sel, prop) => p.ev(`getComputedStyle(document.querySelector(${JSON.stringify(sel)}))['${prop}']`);
    const dark = {
      bg: await cs('body', 'backgroundColor'), fg: await cs('body', 'color'),
      h1: await cs('#preview h1', 'color'), h2: await cs('#preview h2', 'color'),
      kw: await p.ev("(function(){var k=document.querySelector('#preview .hljs-keyword');return k?getComputedStyle(k).color:null})()"),
      link: await cs('#preview a', 'color'),
    };
    await p.goto('/?file=docs/architecture.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .mermaid svg')"), 10000, 100);
    const mer = await p.ev("(function(){var n=document.querySelector('#preview .mermaid svg .node rect, #preview .mermaid svg .node polygon, #preview .mermaid svg .node path');return n?getComputedStyle(n).fill:null})()");
    const edge = await p.ev("(function(){var e=document.querySelector('#preview .mermaid svg .flowchart-link, #preview .mermaid svg path.flowchart-link');return e?getComputedStyle(e).stroke:null})()");
    await p.media('light');
    await p.goto('/?file=docs/code.md'); await p.ready();
    const light = { bg: await cs('body', 'backgroundColor'), h1: await cs('#preview h1', 'color'), fg: await cs('body', 'color') };
    const want = { bg: 'rgb(40, 42, 54)', fg: 'rgb(248, 248, 242)', h1: 'rgb(255, 85, 85)', h2: 'rgb(255, 184, 108)', link: 'rgb(139, 233, 253)' };
    const ok = dark.bg === want.bg && dark.fg === want.fg && dark.h1 === want.h1 && dark.h2 === want.h2 && dark.link === want.link
      && dark.kw !== null && dark.kw !== dark.fg
      && mer === 'rgb(76, 67, 101)' /* first plain node: the purple accent tint (AC-84) */ && edge === 'rgb(139, 233, 253)'
      && light.bg !== want.bg && light.h1 === light.fg;
    return [ok, JSON.stringify({ dark, mer, edge, light })];
  } finally { await p.close(); }
};

// ---- AC-72: type badges and expand/collapse all
checks['AC-72'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  try {
    const badges = await p.ev("(function(){var o={};document.querySelectorAll('#tree a[data-path]').forEach(function(a){o[a.dataset.path]=(a.querySelector('.badge')||{}).title});return o})()");
    const openCount = () => p.ev("document.querySelectorAll('#tree details[open]').length");
    // Folders are built when they open, so the count at load is only the open path to README.md.
    const total = await p.ev("document.querySelectorAll('#tree details').length");
    await p.ev("document.getElementById('collapse-all').click(); true");
    const afterCollapse = await openCount();
    await p.ev("document.getElementById('expand-all').click(); true");
    const afterExpand = await openCount();
    const allFolders = await p.ev("document.querySelectorAll('#tree details').length");
    const closedAfterExpand = await p.ev("document.querySelectorAll('#tree details:not([open])').length");
    await p.ev("document.getElementById('collapse-all').click(); true");
    const again = await openCount();
    // icons: SVG, no text, drawn in the button's colour (so they follow the theme), expand differs from collapse
    const icons = await p.ev("(function(){function info(b){var s=b.querySelector('svg');var path=s&&s.querySelector('path, rect');return {svg:!!s,text:b.textContent.trim(),stroke:path&&getComputedStyle(path).stroke,color:getComputedStyle(b).color,markup:s&&s.innerHTML}}var e=info(document.getElementById('expand-all')),c=info(document.getElementById('collapse-all'));var fe=info(document.querySelector('.folder-btn[data-action=expand]')),fc=info(document.querySelector('.folder-btn[data-action=collapse]'));return {e:e,c:c,fe:fe,fc:fc}})()");
    const iconOk = ['e', 'c', 'fe', 'fc'].every((k) => icons[k].svg && icons[k].text === '' && icons[k].stroke === icons[k].color)
      && icons.e.markup !== icons.c.markup && icons.e.markup === icons.fe.markup && icons.c.markup === icons.fc.markup;
    await p.media('dark');
    await p.goto('/?file=README.md'); await p.ready();
    const darkStroke = await p.ev("getComputedStyle(document.querySelector('#expand-all svg path')).stroke");
    await p.media('light');
    await p.goto('/?file=README.md'); await p.ready();
    const lightStroke = await p.ev("getComputedStyle(document.querySelector('#expand-all svg path')).stroke");
    const ok = iconOk && darkStroke !== lightStroke && badges['README.md'] === 'Markdown' && badges['docs/flow.html'] === 'HTML' && badges['docs/architecture.md'] === 'Markdown'
      && total >= 2 && afterCollapse === 0 && afterExpand === allFolders && closedAfterExpand === 0 && allFolders >= total && again === 0;
    return [ok, JSON.stringify({ badges: [badges['README.md'], badges['docs/flow.html']], total, allFolders, afterCollapse, afterExpand, closedAfterExpand, again, iconOk, darkStroke, lightStroke, icons })];
  } finally { await p.close(); }
};

// ---- AC-73: fuzzy file name search (flat list, best match first, full path)
checks['AC-73'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  try {
    const typeIn = (v) => p.ev(`(function(){var i=document.getElementById('search');i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    const files = () => p.ev("Array.from(document.querySelectorAll('#tree a[data-path]')).map(function(a){return a.dataset.path})");
    await p.ev("document.getElementById('collapse-all').click(); true");
    await typeIn('arcmd');                      // letters in order, not a substring
    const f1 = await files();
    const shape = await p.ev("(function(){var a=document.querySelector('#tree a[data-path]');return {text:a.textContent,marks:Array.from(a.querySelectorAll('mark')).map(function(m){return m.textContent}).join(''),flat:!document.querySelector('#tree details'),badge:(a.querySelector('.badge')||{}).title}})()");
    await typeIn('mda');                        // wrong order: nothing
    const wrongOrder = await p.ev("(document.querySelector('#tree .tree-empty')||{}).textContent");
    await typeIn('docs flow');                  // two words, all must match
    const f2 = await files();
    await typeIn('zzzz-nothing');
    const none = await p.ev("(document.querySelector('#tree .tree-empty')||{}).textContent");
    await typeIn('');
    const tree = await p.ev("({details:document.querySelectorAll('#tree details').length, open:document.querySelectorAll('#tree details[open]').length, flat:!!document.querySelector('#tree ul.fuzzy-list')})");
    // clicking a result opens the file
    await typeIn('srch-tar');
    await p.ev("document.querySelector('#tree a[data-path]').click(); true");
    await waitFor(() => p.ev("(document.querySelector('#preview h1')||{}).textContent === 'Search target'"), 5000, 50);
    await typeIn('');
    await p.ev("document.activeElement && document.activeElement.blur(); true");
    await p.key('/', 'Slash', 191);
    const focused = await p.ev("document.activeElement && document.activeElement.id");
    const ok = f1[0] === 'docs/architecture.md' && shape.text.includes('docs/architecture.md') && shape.marks.length >= 5 && shape.flat && shape.badge === 'Markdown'
      && wrongOrder === 'No file name matches' && f2[0] === 'docs/flow.html' && none === 'No file name matches'
      && tree.details >= 2 && tree.open === 0 && !tree.flat && focused === 'search';
    return [ok, JSON.stringify({ f1: f1.slice(0, 3), shape, wrongOrder, f2: f2.slice(0, 2), none, tree, focused })];
  } finally { await p.close(); }
};

// ---- AC-74: full-text search
checks['AC-74'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  try {
    await p.ev("document.getElementById('mode-contents').click(); true");
    const typeIn = (v) => p.ev(`(function(){var i=document.getElementById('search');i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    await typeIn('x');
    await waitFor(() => p.ev("/at least 2/.test(document.getElementById('search-results').textContent)"), 3000, 50);
    await typeIn('ZEBRA-needle');
    await waitFor(() => p.ev("document.querySelectorAll('#search-results a.result').length > 0"), 5000, 50);
    const shown = await p.ev("(function(){var r=document.querySelector('#search-results a.result');return {path:r.dataset.path,mark:(r.querySelector('mark')||{}).textContent,line:r.querySelector('.lineno').textContent,treeHidden:document.getElementById('tree').hidden,n:document.querySelectorAll('#search-results a.result').length}})()");
    await p.ev("document.querySelector('#search-results a.result').click(); true");
    await waitFor(() => p.ev("(document.querySelector('#preview h1')||{}).textContent === 'Search target'"), 5000, 50);
    const url = await p.ev('location.search');
    await typeIn('nothing-matches-this-text');
    await waitFor(() => p.ev("/No file contains/.test(document.getElementById('search-results').textContent)"), 5000, 50);
    // the API: short query and hidden folder
    const api = await p.ev("(async function(){var a=await fetch('/api/search?q=a');var b=await (await fetch('/api/search?q=hidden')).json();return {short:a.status,hiddenFiles:b.results.map(function(r){return r.path})}})()");
    const ok = shown.path === 'docs/search-target.md' && shown.mark === 'zebra-needle' && shown.line === '3:' && shown.treeHidden && shown.n === 1
      && url === '?file=docs/search-target.md' && api.short === 400 && !api.hiddenFiles.some((x) => x.startsWith('.hidden'));
    return [ok, JSON.stringify({ shown, url, api })];
  } finally { await p.close(); }
};

// ---- AC-75: folder buttons, full-panel HTML, outline, wrap toggle, settings
checks['AC-75'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/code.md');
  try {
    const q = (e) => p.ev(e);
    const tops = await q("Array.from(document.querySelectorAll('#mode-row button')).map(function(b){return Math.round(b.getBoundingClientRect().top)})");
    const rowFits = await q("(function(){var r=document.getElementById('mode-row');return r.scrollWidth <= r.clientWidth})()");
    const oneLine = tops.length === 3 && Math.max(...tops) - Math.min(...tops) <= 2 && rowFits;
    // outline: hidden panel, hover/pin shows it, entries scroll
    const outline = await q("(function(){var w=document.getElementById('outline-wrap');var a=Array.from(document.querySelectorAll('#outline a')).map(function(x){return x.textContent+'|'+x.className});return {shown:!w.hidden,a:a,panel:getComputedStyle(document.getElementById('outline')).display}})()");
    await q("document.getElementById('outline-toggle').click(); true");
    const pinned = await q("getComputedStyle(document.getElementById('outline')).display");
    const curStyle = await q("(function(){var a=document.querySelector('#outline a.current');var s=getComputedStyle(a);return {shadow:s.boxShadow,border:s.borderLeftWidth,weight:s.fontWeight,bg:s.backgroundColor}})()");
    await q("document.querySelector('#outline a.l2').click(); true");
    const hashAfter = await q('location.hash');
    await q("document.getElementById('outline-toggle').click(); true");
    // folder buttons: collapse all, then expand only docs/ subtree
    await q("document.getElementById('collapse-all').click(); true");
    await q("document.querySelector('#tree details[data-dir=\"docs\"] > summary .folder-btn[data-action=expand]').click(); true");
    const docsOpen = await q("(function(){var d=document.querySelector('#tree details[data-dir=\"docs\"]');return d.open && d.querySelectorAll('details[open]').length === d.querySelectorAll('details').length})()");
    await q("document.querySelector('#tree details[data-dir=\"docs\"] > summary .folder-btn[data-action=collapse]').click(); true");
    const docsClosed = await q("document.querySelectorAll('#tree details[open]').length");
    // wrap toggle
    const wrap0 = await q("getComputedStyle(document.querySelector('#tree a')).whiteSpace");
    await q("document.getElementById('wrap-toggle').click(); true");
    const wrap1 = await q("getComputedStyle(document.querySelector('#tree a')).whiteSpace");
    // settings: open, uncheck wrap sync, full width markdown, reset
    await q("document.getElementById('settings-open').click(); true");
    const dlg = await q("({open:!document.getElementById('settings').hidden, wrapChecked:document.getElementById('set-wrap').checked})");
    await q("document.getElementById('set-wide').click(); true");
    const wide = await q("getComputedStyle(document.getElementById('preview')).maxWidth");
    await q("document.getElementById('settings-reset').click(); true");
    const afterReset = await q("({wrap:getComputedStyle(document.querySelector('#tree a')).whiteSpace, max:getComputedStyle(document.getElementById('preview')).maxWidth, ls:localStorage.getItem('docs-browser.fullWidth')})");
    await p.key('Escape', 'Escape', 27);
    const closed = await q("document.getElementById('settings').hidden");
    // folder icons: a closed and an open one
    const icons = await q("(function(){var d=document.querySelector('#tree details[data-dir=\"docs\"]');var s=d.querySelector('summary');var m=function(){return getComputedStyle(s,'::before').backgroundImage};var o=d.open;d.open=false;var closed=m();d.open=true;var open=m();d.open=o;return {closedSet:closed.indexOf('folder-base.svg')!==-1,openSet:open.indexOf('folder-open.svg')!==-1,differs:closed!==open,w:getComputedStyle(s,'::before').width}})()");
    // outline colours (dark) and the highlighted section while scrolling
    await p.media('dark');
    await p.goto('/?file=docs/outline.md'); await p.ready();
    const colours = await q("Array.from(document.querySelectorAll('#outline a')).slice(0,3).map(function(a){return a.className+':'+getComputedStyle(a).color})");
    const heads = await q("Array.from(document.querySelectorAll('#preview h1[id],#preview h2[id],#preview h3[id]')).length");
    await q("(function(){var h=document.querySelectorAll('#preview h2[id]')[2]; var m=document.getElementById('main'); m.scrollTop = h.getBoundingClientRect().top - m.getBoundingClientRect().top + m.scrollTop; return true})()");
    await sleep(150);
    const spy = await q("(function(){var c=document.querySelectorAll('#outline a.current');var hs=document.querySelectorAll('#preview h2[id]');return {n:c.length,text:c[0]&&c[0].textContent,want:hs[2].textContent}})()");
    await p.media('light');
    // Wrap off + narrow list + big font: names are shown in full, the list scrolls sideways, the toolbar stays put
    await q("localStorage.setItem('docs-browser.sidebarWidth','180'); localStorage.setItem('docs-browser.wrapNames','0'); true");
    await p.goto('/?file=README.md'); await p.ready();
    await q("document.getElementById('sidebar').style.fontSize = '26px'; document.querySelector('#tree details[data-dir=\"docs\"]').open = true; true");
    await sleep(200);
    const pt = await q("(function(){var a=document.querySelector('#tree a[data-path=\"docs/search-target.md\"]');a.scrollIntoView({block:'center'});document.getElementById('side-scroll').scrollLeft=0;var r=a.getBoundingClientRect();return {x:r.left+60,y:r.top+r.height/2}})()");
    await p.mouse('mousePressed', pt.x, pt.y); await p.mouse('mouseReleased', pt.x, pt.y);   // a real click
    await sleep(400);
    const names = await q("(function(){var a=document.querySelector('#tree a[data-path=\"docs/search-target.md\"]');var s=getComputedStyle(a);var sc=document.getElementById('side-scroll');return {nowrap:s.whiteSpace,textOverflow:s.textOverflow,clipped:a.scrollWidth>a.clientWidth,title:a.title,hscroll:sc.scrollWidth>sc.clientWidth,sl:sc.scrollLeft}})()");
    // a hovered row shows its star in full (the mouse is still over the row after the click)
    const rowStar = await q("(function(){var a=document.querySelector('#tree a[data-path=\"docs/search-target.md\"]');return Number(getComputedStyle(a.parentElement.querySelector('.fav-btn')).opacity)})()");
    // scrolled far to the right: every control of the toolbar is still in view and in place
    await q("document.getElementById('side-scroll').scrollLeft = 10000; true");
    const far = await q("(function(){var sb=document.getElementById('sidebar').getBoundingClientRect();var tb=document.getElementById('toolbar').getBoundingClientRect();var ok=Array.from(document.querySelectorAll('#search-row > *, #mode-row > button')).every(function(b){var r=b.getBoundingClientRect();return r.left>=sb.left-1&&r.right<=sb.right+1});return {allIn:ok,moved:document.getElementById('side-scroll').scrollLeft>0,tb:Math.round(tb.left-sb.left)}})()");
    // the row actions (expand, collapse, star) stay at the right edge of the scroll port while names scroll sideways, and rest faint
    const adj = await q("(function(){var sc=document.getElementById('side-scroll');var s=document.querySelector('#tree details[data-dir=\"docs\"] > summary');var n=s.querySelector('.folder-name').getBoundingClientRect();var acts=s.querySelector('.row-actions').getBoundingClientRect();var vr=sc.getBoundingClientRect().left+sc.clientWidth;return {nameW:Math.round(n.width),actRight:Math.round(vr-acts.right),faint:Number(getComputedStyle(s.querySelector('.folder-btn')).opacity),title:s.querySelector('.folder-name').title}})()");
    // the outer panel must never scroll (a browser may do it on focus); it snaps back at once
    const outerBefore = await q("(function(){var s=document.getElementById('sidebar');var d=document.createElement('div');d.id='probe-wide';d.style.cssText='width:2000px;height:1px';s.appendChild(d);s.scrollLeft=60;return s.scrollLeft})()");
    await sleep(100);
    const outerLeft = await q("document.getElementById('sidebar').scrollLeft");
    await q("document.getElementById('probe-wide').remove(); true");
    await q("localStorage.clear(); true");
    // HTML fills the right panel
    await p.goto('/?file=docs/flow.html'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('iframe.html-frame')"), 5000, 50);
    const full = await q("(function(){var m=document.getElementById('main').getBoundingClientRect(),f=document.querySelector('iframe.html-frame').getBoundingClientRect();return {dw:Math.round(m.width-f.width),dl:Math.round(f.left-m.left),dt:Math.round(f.top-m.top),outlineHidden:document.getElementById('outline-wrap').hidden}})()");
    const ok = oneLine && outline.shown && outline.a.length >= 2 && outline.a.some((x) => x.endsWith('|l2')) && outline.panel === 'none'
      && pinned === 'block' && curStyle.shadow === 'none' && curStyle.border === '0px' && Number(curStyle.weight) >= 600 && curStyle.bg !== 'rgba(0, 0, 0, 0)' && hashAfter.length > 1 && docsOpen === true && docsClosed === 0
      && wrap0 !== 'nowrap' && wrap1 === 'nowrap' && dlg.open && dlg.wrapChecked === false && wide === 'none'
      && afterReset.wrap !== 'nowrap' && afterReset.max !== 'none' && closed === true
      && colours[0] === 'l1 current:rgb(255, 85, 85)' && colours[1] === 'l2:rgb(255, 184, 108)' && spy.n === 1 && spy.text === spy.want && icons.closedSet && icons.openSet && icons.differs && icons.w === '14px'
      && names.nowrap === 'nowrap' && names.textOverflow !== 'ellipsis' && names.clipped === false && names.title === 'docs/search-target.md' && names.hscroll === true && names.sl === 0
      && far.allIn === true && far.moved === true && far.tb === 8
      && adj.nameW < 90 && adj.actRight >= 0 && adj.actRight <= 2 && adj.faint >= 0.3 && adj.faint <= 0.4 && adj.title === 'docs' && rowStar === 1
      && outerBefore > 0 && outerLeft === 0
      && full.dw <= 1 && full.dl === 0 && full.dt === 0 && full.outlineHidden === true;
    return [ok, JSON.stringify({ outline, pinned, curStyle, hashAfter, docsOpen, docsClosed, wrap0, wrap1, dlg, wide, afterReset, closed, tops, colours, spy, outerLeft, names, far, adj, rowStar, icons, full })];
  } finally { await p.close(); }
};

// ---- AC-76: light/dark toggle, quote contrast
checks['AC-76'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const bg = () => q("getComputedStyle(document.body).backgroundColor");
    const lum = (rgb) => { const [r, g, b] = rgb.match(/\d+/g).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    await p.media('light');
    await p.goto('/?file=README.md'); await p.ready();
    const light0 = await bg();
    await q("localStorage.removeItem('docs-browser.theme'); true");
    await q("document.getElementById('theme-toggle').click(); true");           // light -> dark
    const dark1 = await bg();
    const links = await q("({l:document.getElementById('hl-light').media,d:document.getElementById('hl-dark').media})");
    await q("document.getElementById('theme-toggle').click(); true");           // dark -> light
    const light2 = await bg();
    await q("document.getElementById('theme-toggle').click(); true");           // dark again, then reload
    await p.goto('/?file=docs/code.md'); await p.ready();
    const afterReload = await bg();
    const stored = await q("localStorage.getItem('docs-browser.theme')");
    // quote contrast in dark
    await q("(function(){var b=document.createElement('blockquote');b.textContent='quote';document.getElementById('preview').appendChild(b);return true})()");
    const qc = await q("(function(){var b=document.querySelector('#preview blockquote');return [getComputedStyle(b).color,getComputedStyle(document.body).backgroundColor]})()");
    // reset follows the system again (system is light here)
    await q("document.getElementById('settings-open').click(); document.getElementById('settings-reset').click(); true");
    const afterReset = await bg();
    const storedAfter = await q("localStorage.getItem('docs-browser.theme')");
    // a bad stored value is ignored
    await q("localStorage.setItem('docs-browser.theme','purple'); true");
    await p.goto('/?file=README.md'); await p.ready();
    const bad = await q("document.documentElement.dataset.theme || 'none'");
    await q("localStorage.clear(); true");
    const D = 'rgb(40, 42, 54)';
    const ok = light0 !== D && dark1 === D && links.l === 'not all' && links.d === 'all' && light2 === 'rgb(255, 255, 255)'
      && afterReload === D && stored === 'dark' && ratio(qc[0], qc[1]) >= 7
      && afterReset === 'rgb(255, 255, 255)' && storedAfter === null && bad === 'none';
    return [ok, JSON.stringify({ light0, dark1, links, light2, afterReload, stored, qc, ratio: ratio(qc[0], qc[1]).toFixed(1), afterReset, storedAfter, bad })];
  } finally { await p.close(); }
};

// ---- AC-77: contents links and the outline really jump (emoji, &, ?, duplicate headings)
checks['AC-77'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/toc.md');
  try {
    const q = (e) => p.ev(e);
    const topOf = (text, nth = 0) => q(`(function(){var hs=Array.from(document.querySelectorAll('#preview h1,#preview h2,#preview h3')).filter(function(h){return h.textContent.indexOf(${JSON.stringify(text)})===0});var h=hs[${nth}];if(!h)return 'no-heading';var m=document.getElementById('main').getBoundingClientRect();return Math.round(h.getBoundingClientRect().top-m.top)+0})()`);
    const results = {};
    const near = (v) => { v = Number(v); return v >= -2 && v <= 80; };
    // the document's own contents links
    for (const [href, text, nth] of [['#executive-summary', 'Executive Summary', 0], ['#-automation-mode', '🤖 Automation Mode', 0], ['#how-to-choose', 'How to Choose?', 0], ['#threat-detection--response', '🛡️ Threat', 0], ['#repeat-1', 'Repeat', 1], ['#%EF%B8%8F-threat-detection--response', '🛡️ Threat', 0]]) {
      await q("document.getElementById('main').scrollTop = 0; true");
      await q(`(function(){var a=document.querySelector('#preview a[data-anchor=${JSON.stringify(decodeURIComponent(href.slice(1)))}]');if(!a)return false;a.click();return true})()`);
      await sleep(250);
      results['toc ' + href] = [await topOf(text, nth), await q('location.hash')];
    }
    // the floating outline
    const n = await q("document.querySelectorAll('#outline a').length");
    results.outlineCount = n;
    for (const i of [2, 3, 4, 5, 6]) {
      await q("document.getElementById('main').scrollTop = 0; true");
      const label = await q(`document.querySelectorAll('#outline a')[${i}].textContent`);
      await q(`document.querySelectorAll('#outline a')[${i}].click(); true`);
      await sleep(250);
      results['outline ' + i] = [label, await q(`(function(){var h=Array.from(document.querySelectorAll('#preview h1[id],#preview h2[id],#preview h3[id]'))[${i}];if(!h)return 'no-heading';var m=document.getElementById('main').getBoundingClientRect();return String(Math.round(h.getBoundingClientRect().top-m.top)+0)})()`)];
    }
    // reload with the hash in the address: lands on the heading
    await p.goto('/?file=docs/toc.md#-automation-mode'); await p.ready();
    await sleep(300);
    results.deepLink = await topOf('🤖 Automation Mode');
    const tocOk = Object.keys(results).filter((k) => k.startsWith('toc ')).every((k) => near(results[k][0]) && results[k][1].length > 1);
    const outOk = [2, 3, 4, 5, 6].every((i) => near(results['outline ' + i][1]));
    const ok = tocOk && outOk && results.outlineCount === 8 && near(results.deepLink);
    return [ok, JSON.stringify(results)];
  } finally { await p.close(); }
};

// ---- AC-78: the copy menu (PRD 7.4): a toggle opens five items; a click copies the chosen text, closes the
// menu and flashes the toggle; Escape and a click outside close it; the tools clear the outline button
const CLIP_STUB = "window.__copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: function (t) { window.__copied.push(t); return Promise.resolve(); } }, configurable: true }); true";
checks['AC-78'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true"); // a bare address reopens remembered tabs (AC-99)
    await p.goto('/'); await p.ready();
    const hiddenWithoutFile = await q("document.getElementById('copy-wrap').hidden");
    await p.goto('/?file=docs/subdir/rel.md'); await p.ready();
    await q(CLIP_STUB);
    const shown = await q("!document.getElementById('copy-wrap').hidden");
    const menuClosed = await q("document.getElementById('copy-menu').hidden");
    const labels = await q("[...document.querySelectorAll('#copy-menu button')].map(function (b) { return b.textContent; })");
    await q("document.getElementById('copy-toggle').click(); true"); await sleep(50);
    const opened = await q("!document.getElementById('copy-menu').hidden");
    await q("document.querySelector('#copy-menu button[data-copy=name]').click(); true"); await sleep(100);
    const copied = await q("window.__copied");
    const closedAfter = await q("document.getElementById('copy-menu').hidden");
    const after = await q("({text: document.getElementById('copy-toggle').textContent, cls: document.getElementById('copy-toggle').className})");
    await sleep(1400);
    const reset = await q("({text: document.getElementById('copy-toggle').textContent, cls: document.getElementById('copy-toggle').className})");
    // Escape closes an open menu
    await q("document.getElementById('copy-toggle').click(); true"); await sleep(50);
    await q("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true"); await sleep(50);
    const escClosed = await q("document.getElementById('copy-menu').hidden");
    // a click outside closes it
    await q("document.getElementById('copy-toggle').click(); true"); await sleep(50);
    await q("document.querySelector('#preview').click(); true"); await sleep(50);
    const outsideClosed = await q("document.getElementById('copy-menu').hidden");
    // an HTML page: the tools are shown too
    await p.goto('/?file=docs/flow.html'); await p.ready();
    const htmlShown = await q("!document.getElementById('copy-wrap').hidden");
    // the tools do not overlap the outline button (a file with headings)
    await p.goto('/?file=docs/code.md'); await p.ready();
    // both axes: the copy toggle and the outline toggle are side by side in the tab bar
    const rects = await q("(function(){var a=document.getElementById('copy-wrap').getBoundingClientRect();var b=document.getElementById('outline-toggle').getBoundingClientRect();return {copy:[a.left,a.top,a.right,a.bottom],outline:[b.left,b.top,b.right,b.bottom],outlineShown:!document.getElementById('outline-wrap').hidden}})()");
    const overlap = rects.outlineShown && !(rects.copy[2] <= rects.outline[0] || rects.outline[2] <= rects.copy[0] || rects.copy[3] <= rects.outline[1] || rects.outline[3] <= rects.copy[1]);
    const inTabbar = await q("!!document.querySelector('#tabbar #copy-wrap')"); // the toggle sits in the tab bar
    // the outline button sits in the tab bar too, so it is above the preview and covers none of its text or tables
    const outlineBar = await q("(function(){var t=document.getElementById('outline-toggle').getBoundingClientRect();var bar=document.getElementById('tabbar').getBoundingClientRect();var pv=document.getElementById('preview').getBoundingClientRect();var hit=document.elementFromPoint((t.left+t.right)/2,(t.top+t.bottom)/2);return {inBar:!!document.querySelector('#tabbar #outline-wrap'),insideBar:t.top>=bar.top&&t.bottom<=bar.bottom,abovePreview:t.bottom<=pv.top,hitIsToggle:hit===document.getElementById('outline-toggle'),fixed:getComputedStyle(document.getElementById('outline-wrap')).position}})()");
    // pinned, the list opens below the bar inside the window
    await q("document.getElementById('outline-toggle').click(); true"); await sleep(120);
    const listOpen = await q("(function(){var o=document.getElementById('outline');var r=o.getBoundingClientRect();return {shown:getComputedStyle(o).display!=='none',right:r.right<=innerWidth,top:r.top>=document.getElementById('tabbar').getBoundingClientRect().bottom,items:o.querySelectorAll('a').length}})()");
    await q("document.getElementById('outline-toggle').click(); true"); await sleep(60);
    const ok = inTabbar === true && hiddenWithoutFile === true && shown === true && menuClosed === true
      && labels.join('|') === 'Copy file name|Copy relative file path|Copy relative folder path|Copy full path|Copy full folder path'
      && opened === true && copied.length === 1 && copied[0] === 'rel.md' && closedAfter === true
      && after.text === '✓' && after.cls.includes('copied') && !reset.cls.includes('copied') && reset.text !== '✓'
      && escClosed === true && outsideClosed === true && htmlShown === true && overlap === false
      && outlineBar.inBar === true && outlineBar.insideBar === true && outlineBar.abovePreview === true && outlineBar.hitIsToggle === true && outlineBar.fixed !== 'fixed'
      && listOpen.shown === true && listOpen.right === true && listOpen.top === true && listOpen.items > 0;
    return [ok, JSON.stringify({ hiddenWithoutFile, shown, labels, opened, copied, closedAfter, after, reset, escClosed, outsideClosed, htmlShown, overlap, rects, outlineBar, listOpen })];
  } finally { await p.close(); }
};

// ---- AC-106: the five copy items give the name, the relative file and folder, the full path and the full
// folder; the root folder of a root-level file is '.' (PRD 7.4). A loopback server supplies the full paths.
checks['AC-106'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/subdir/rel.md'); await p.ready();
    await q(CLIP_STUB);
    await waitFor(() => p.ev("!document.querySelector('#copy-menu button[data-copy=fullFile]').disabled"), 5000, 50);
    const values = {};
    for (const k of ['name', 'relFile', 'relFolder', 'fullFile', 'fullFolder']) {
      await q(`window.__copied = []; document.getElementById('copy-toggle').click(); document.querySelector('#copy-menu button[data-copy=${k}]').click(); true`);
      await sleep(80);
      values[k] = await q('window.__copied[0]');
    }
    await p.goto('/?file=README.md'); await p.ready();
    await q(CLIP_STUB);
    await waitFor(() => p.ev("!document.querySelector('#copy-menu button[data-copy=fullFolder]').disabled"), 5000, 50);
    await q("document.getElementById('copy-toggle').click(); document.querySelector('#copy-menu button[data-copy=relFolder]').click(); true"); await sleep(80);
    const rootFolder = await q('window.__copied[0]');
    const ok = values.name === 'rel.md' && values.relFile === 'docs/subdir/rel.md' && values.relFolder === 'docs/subdir'
      && values.fullFile.endsWith('/docs/subdir/rel.md')
      && values.fullFolder === values.fullFile.slice(0, values.fullFile.lastIndexOf('/'))
      && rootFolder === '.';
    return [ok, JSON.stringify({ values, rootFolder })];
  } finally { await p.close(); }
};

// ---- AC-110: a file or folder that git ignores is gray in the tree (PRD 7.3); a tracked or untracked-but-not-
// ignored entry keeps the normal colour. The demo repository (repo-demo) has an ignored file and folder.
checks['AC-110'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/a.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#tree a[data-path=\"repo-demo/ignored.md\"]')"), 5000, 50);
    const r = await q(`(function () {
      var probe = document.createElement('span'); probe.style.color = 'var(--muted)'; document.body.appendChild(probe);
      var muted = getComputedStyle(probe).color; probe.remove();
      var file = document.querySelector('#tree a[data-path="repo-demo/ignored.md"]');
      var plain = document.querySelector('#tree a[data-path="repo-demo/b.md"]');
      var folder = Array.prototype.find.call(document.querySelectorAll('#tree .folder-name'), function (n) { return n.textContent === 'cache'; });
      var folderPlain = Array.prototype.find.call(document.querySelectorAll('#tree .folder-name'), function (n) { return n.textContent === 'repo-demo'; });
      return {
        muted: muted,
        fileClass: file.className, fileColor: getComputedStyle(file).color,
        plainColor: getComputedStyle(plain).color,
        folderClass: folder ? folder.className : null, folderColor: folder ? getComputedStyle(folder).color : null,
        folderPlainClass: folderPlain ? folderPlain.className : null
      };
    })()`);
    const ok = r.fileClass === 'git-ignored' && r.fileColor === r.muted && r.plainColor !== r.muted
      && r.folderClass === 'folder-name git-ignored' && r.folderColor === r.muted
      && r.folderPlainClass === 'folder-name';
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-112: each changed Markdown block has a bar and a hover (PRD 7.4): a block staged is blue, one not staged
// is green; an unchanged block with a committed time has the time only; an untracked file is new (state n, AC-135).
checks['AC-112'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/marks.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .edit-u')"), 8000, 100);
    const r = await q(`(function () {
      var blocks = Array.prototype.slice.call(document.querySelectorAll('#preview [data-lines]'));
      var by = function (text) { return blocks.find(function (b) { return b.textContent.trim() === text; }); };
      var one = by('one'), two = by('TWO'), three = by('THREE');
      return {
        oneClass: one.className, oneTitle: one.dataset.editText,
        twoClass: two.className, twoTitle: two.dataset.editText,
        threeClass: three.className, threeTitle: three.dataset.editText
      };
    })()`);
    // hovering the block shows the popover at once (no native tooltip): dispatch the mouseover the browser sends
    // the pointer at (600, 300): the popover sits beside it, inside the window
    await q(`(function () {
      var two = Array.prototype.find.call(document.querySelectorAll('#preview [data-lines]'), function (b) { return b.textContent.trim() === 'TWO'; });
      two.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 600, clientY: 300 }));
      return true;
    })()`);
    await sleep(60);
    const pop = await q(`(function () {
      var two = Array.prototype.find.call(document.querySelectorAll('#preview [data-lines]'), function (b) { return b.textContent.trim() === 'TWO'; });
      var p = document.getElementById('edit-popover');
      var b = p.getBoundingClientRect();
      return { shown: !p.hidden, text: p.textContent, native: two.hasAttribute('title'), left: b.left, top: b.top, inside: b.left >= 600 && b.top >= 300 && b.right <= innerWidth && b.bottom <= innerHeight };
    })()`);
    const untracked = await q("fetch('/api/marks?path=repo-demo/b.md').then(function (x) { return x.json().then(function (b) { return { status: x.status, states: b.states }; }); })");
    const ok = r.oneClass === '' && /^T, \d+ years? ago$/.test(r.oneTitle)
      && /^edit-s( edit-joined)?$/.test(r.twoClass) && r.twoTitle.indexOf('Uncommitted changes, staged') === 0 // joined to the next (AC-126)
      && r.threeClass === 'edit-u' && r.threeTitle.indexOf('Uncommitted changes, not staged') === 0
      && pop.shown === true && pop.text.indexOf('Uncommitted changes, staged') === 0 && pop.native === false && pop.inside === true
      && untracked.status === 200 && /^n+$/.test(untracked.states);
    return [ok, JSON.stringify({ ...r, pop, untracked })];
  } finally { await p.close(); }
};

// ---- AC-113: text previews (JSON, YAML, CSV, JSONL) mark changed lines and CSV records; HTML has no marks (PRD 7.4).
checks['AC-113'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/events.jsonl'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .tl.edit-u')"), 8000, 100);
    const jsonl = await q(`(function () {
      var rows = Array.prototype.slice.call(document.querySelectorAll('#preview .tl'));
      return { count: rows.length, classes: rows.map(function (r) { return r.className; }), title: rows[1].dataset.editText };
    })()`);
    await p.goto('/?file=repo-demo/sheet.csv'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .csv-table tr.edit-s')"), 8000, 100);
    const csv = await q(`(function () {
      var trs = Array.prototype.slice.call(document.querySelectorAll('#preview .csv-table tbody tr'));
      return trs.map(function (t) { return t.className + '|' + (t.dataset.editText || ''); });
    })()`);
    const html = await q("fetch('/api/marks?path=docs/flow.html').then(function (x) { return x.status })");
    const ok = jsonl.count === 2 && jsonl.classes[0] === 'tl' && jsonl.classes[1] === 'tl edit-u'
      && jsonl.title.indexOf('Uncommitted changes, not staged') === 0
      && csv.length === 2 && csv[0].indexOf('edit-s') !== -1 && csv[1].indexOf('edit-') === -1
      && html !== 200;
    return [ok, JSON.stringify({ jsonl, csv, html })];
  } finally { await p.close(); }
};

// ---- AC-114: a long text preview is a virtual window (PRD 7.5): only the rows near the reader are in the page, and
// the scroll height covers the whole file, so the scroll bar and the row numbers are right from the start.
checks['AC-114'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/long.jsonl'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview .tl').length > 0"), 8000, 50);
    const r = await q(`(function () {
      var m = document.getElementById('main');
      var rows = document.querySelectorAll('#preview .tl');
      var rowH = rows[0].getBoundingClientRect().height;
      return { rows: rows.length, first: rows[0].querySelector('.tn').textContent, rowH: rowH,
               fullHeight: Math.round(m.scrollHeight), expected: Math.round(1000 * rowH) };
    })()`);
    const ok = r.rows > 0 && r.rows < 200 && r.first === '1' && r.fullHeight >= r.expected && r.fullHeight <= r.expected + 800;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-115: JSON keys are coloured by name (PRD 7.4): every key has a rainbow class, and the same key has the same
// class on every line (events.jsonl has `event` and `n` on both lines).
checks['AC-115'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/events.jsonl'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview .tl .hljs-attr').length > 0"), 8000, 50);
    const keys = await q(`(function () {
      return Array.prototype.map.call(document.querySelectorAll('#preview .tl .hljs-attr'), function (k) {
        return { name: k.textContent, cls: (k.className.match(/rk[0-5]/) || [''])[0] };
      });
    })()`);
    const byName = {};
    let consistent = true;
    keys.forEach(function (k) {
      if (!k.cls) consistent = false;
      if (byName[k.name] && byName[k.name] !== k.cls) consistent = false;
      byName[k.name] = k.cls;
    });
    const ok = keys.length === 4 && consistent && byName['"event"'] !== undefined && byName['"n"'] !== undefined;
    return [ok, JSON.stringify({ count: keys.length, byName, consistent })];
  } finally { await p.close(); }
};

// ---- AC-116: a JSON file opens as a tree (PRD 7.4): folding nodes with the key colours and value types; the Text
// button shows the text rows; a file that is not valid JSON shows the text with a note and no Tree.
checks['AC-116'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/data.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .jt > details')"), 5000, 50);
    const tree = await q(`(function () {
      var root = document.querySelector('#preview .jt > details');
      var keys = Array.prototype.map.call(root.querySelectorAll(':scope > .jt-leaf .jt-key, :scope > details > summary .jt-key'), function (k) { return k.textContent; });
      return { open: root.open, keys: keys, types: Array.prototype.map.call(document.querySelectorAll('#preview .jt-value'), function (v) { return v.className; }), treePressed: document.querySelector('.json-bar button[data-mode=tree]').getAttribute('aria-pressed') };
    })()`);
    // the items node is collapsed: its values are built only when it opens
    const collapsed = await q("document.querySelectorAll('#preview .jt-value.jt-number').length");
    await q("document.querySelector('#preview .jt > details > details > summary').click(); true");
    await waitFor(() => p.ev("document.querySelectorAll('#preview .jt-value.jt-number').length === 3"), 5000, 50);
    const opened = await q("document.querySelectorAll('#preview .jt-value.jt-number').length");
    await q("document.querySelector('.json-bar button[data-mode=text]').click(); true");
    await waitFor(() => p.ev("!!document.querySelector('#preview pre.text-preview code')"), 5000, 50);
    const text = await q("document.querySelector('#preview pre.text-preview code').textContent.indexOf('\"name\": \"fixture\"') !== -1");
    await p.goto('/?file=docs/broken.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('.json-note')"), 5000, 50);
    const broken = await q(`(function () {
      return { note: document.querySelector('.json-note').textContent, treeDisabled: document.querySelector('.json-bar button[data-mode=tree]').disabled, text: !!document.querySelector('#preview pre.text-preview code') };
    })()`);
    const ok = tree.open === true && tree.keys.indexOf('"name": ') !== -1 && tree.keys.indexOf('"items": ') !== -1
      && tree.types.some(function (c) { return c.indexOf('jt-string') !== -1; }) && collapsed === 0 && opened === 3
      && tree.treePressed === 'true' && text === true
      && broken.note.indexOf('Not valid JSON') === 0 && broken.treeDisabled === true && broken.text === true;
    return [ok, JSON.stringify({ tree, collapsed, opened, text, broken })];
  } finally { await p.close(); }
};

// ---- AC-117: Expand all opens every node of the JSON tree and builds its children; Collapse all closes them. The
// two buttons are off in the Text view (PRD 7.4).
checks['AC-117'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/data.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .jt > details')"), 5000, 50);
    const before = await q("document.querySelectorAll('#preview .jt details[open]').length");
    await q("document.querySelector('.json-bar button[data-tree-action=expand]').click(); true");
    await waitFor(() => p.ev("document.querySelectorAll('#preview .jt-value.jt-number').length === 3"), 5000, 50);
    const expanded = await q(`(function () {
      var all = document.querySelectorAll('#preview .jt details');
      return { nodes: all.length, open: Array.prototype.filter.call(all, function (d) { return d.open; }).length,
               numbers: document.querySelectorAll('#preview .jt-value.jt-number').length };
    })()`);
    await q("document.querySelector('.json-bar button[data-tree-action=collapse]').click(); true");
    await waitFor(() => p.ev("document.querySelectorAll('#preview .jt details[open]').length === 0"), 5000, 50);
    const collapsed = await q("document.querySelectorAll('#preview .jt details[open]').length");
    await q("document.querySelector('.json-bar button[data-mode=text]').click(); true");
    await waitFor(() => p.ev("document.querySelector('.json-bar button[data-tree-action=expand]').disabled"), 5000, 50);
    const textMode = await q("[document.querySelector('.json-bar button[data-tree-action=expand]').disabled, document.querySelector('.json-bar button[data-tree-action=collapse]').disabled]");
    const ok = before === 1 && expanded.nodes > 1 && expanded.open === expanded.nodes && expanded.numbers === 3
      && collapsed === 0 && textMode[0] === true && textMode[1] === true;
    return [ok, JSON.stringify({ before, expanded, collapsed, textMode })];
  } finally { await p.close(); }
};

// ---- AC-118: G goes to the end of a text preview in one press and the last row is shown; g goes back to the top
// (PRD 7.5). The window follows the scroll position, so the DOM stays small at both ends.
checks['AC-118'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/long.jsonl'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview .tl').length > 0"), 8000, 50);
    await p.key('G', 'KeyG', 71);
    await waitFor(() => p.ev("(function () { var m = document.getElementById('main'); return m.scrollTop + m.clientHeight >= m.scrollHeight - 2 && [...document.querySelectorAll('#preview .tl .tn')].some(function (n) { return n.textContent === '1000'; }); })()"), 8000, 50);
    const end = await q(`(function () {
      var m = document.getElementById('main');
      return { atEnd: m.scrollTop + m.clientHeight >= m.scrollHeight - 2, rows: document.querySelectorAll('#preview .tl').length,
               last: document.querySelector('#preview .tl:last-child .tn').textContent };
    })()`);
    await p.key('g', 'KeyG', 71);
    await waitFor(() => p.ev("document.querySelector('#preview .tl .tn').textContent === '1'"), 8000, 50);
    const top = await q("document.getElementById('main').scrollTop");
    const ok = end.atEnd === true && end.last === '1000' && end.rows < 200 && top === 0;
    return [ok, JSON.stringify({ end, top })];
  } finally { await p.close(); }
};

// ---- AC-119: the window follows the scroll position (PRD 7.5): in the middle of a long preview the rows shown are the
// rows at that place, and the page still holds only a window of them.
checks['AC-119'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/long.jsonl'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview .tl').length > 0"), 8000, 50);
    await q("(function () { var m = document.getElementById('main'); m.scrollTop = Math.round(m.scrollHeight / 2); return true; })()");
    await waitFor(() => p.ev("[...document.querySelectorAll('#preview .tl .tn')].some(function (n) { return n.textContent === '500'; })"), 8000, 50);
    const r = await q(`(function () {
      var nums = [...document.querySelectorAll('#preview .tl .tn')].map(function (n) { return Number(n.textContent); });
      return { rows: nums.length, first: nums[0], last: nums[nums.length - 1], has500: nums.indexOf(500) !== -1, has1: nums.indexOf(1) !== -1 };
    })()`);
    const ok = r.rows < 200 && r.has500 && !r.has1 && r.first < 500 && r.last > 500;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-124: Cmd/Ctrl K or p opens quick open; fuzzy matches; Enter opens here, Shift Enter in a new tab (PRD 7.5).
checks['AC-124'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true");
    await p.goto('/?file=docs/outline.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#tabs .tab').length === 1"), 5000, 50);
    const r = {};
    const open = () => q("!document.getElementById('quick').hidden");
    const first = () => q("(document.querySelector('#quick-list li[role=option]')||{}).title || ''");
    const active = () => q("(document.querySelector('#quick-list li.active')||{}).title || ''");
    const type = (text) => q(`(function(){var i=document.getElementById('quick-input'); i.value=${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); return true;})()`);
    const tabs = () => q("document.querySelectorAll('#tabs .tab').length");
    const current = () => q("new URL(location.href).searchParams.get('file')");

    await p.key('k', 'KeyK', 75, 4); await sleep(60);
    r.opened = await open();
    r.emptyHint = await q("document.querySelectorAll('#quick-list li[role=option]').length");
    await type('code');
    r.first = await first();
    r.n = await q("document.querySelectorAll('#quick-list li[role=option]').length");
    await p.key('ArrowDown', 'ArrowDown', 40); r.down = await active();
    await p.key('ArrowUp', 'ArrowUp', 38); r.up = await active();
    // Shift Enter: the match opens in a tab of its own
    await p.key('Enter', 'Enter', 13, 8); await sleep(200);
    r.shiftClosed = await q("document.getElementById('quick').hidden");
    r.tabsAfterShift = await tabs();
    r.fileAfterShift = await current();
    // Enter: replaces the active tab with the match
    await p.key('k', 'KeyK', 75, 4); await sleep(60);
    await type('outline');
    await p.key('Enter', 'Enter', 13); await sleep(200);
    r.tabsAfterEnter = await tabs();
    r.fileAfterEnter = await current();
    // Escape closes without opening
    await p.key('k', 'KeyK', 75, 4); await sleep(60);
    await p.key('Escape', 'Escape', 27); await sleep(60);
    r.escClosed = await q("document.getElementById('quick').hidden");
    // p opens the box too, and is not typed into it; inside the box p is a letter
    await q("document.activeElement && document.activeElement.blur(); true");
    await p.key('p', 'KeyP', 80, 0, 'p'); await sleep(60);
    r.pOpened = await open();
    r.pValue = await q("document.getElementById('quick-input').value");
    await p.key('p', 'KeyP', 80, 0, 'p'); await sleep(60);
    r.pInBox = await q("({open:!document.getElementById('quick').hidden,value:document.getElementById('quick-input').value})");
    await p.key('Escape', 'Escape', 27); await sleep(60);
    const ok = r.pOpened === true && r.pValue === '' && r.pInBox.open === true && r.pInBox.value === 'p' && r.opened === true && r.emptyHint === 0 && r.first === 'docs/code.md' && (r.n < 2 || r.down !== r.first) && r.up === r.first
      && r.shiftClosed === true && r.tabsAfterShift === 2 && r.fileAfterShift === 'docs/code.md'
      && r.tabsAfterEnter === 2 && r.fileAfterEnter === 'docs/outline.md' && r.escClosed === true;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-127: the path of the open file sits under the tab bar and stays there while the preview scrolls; at a
// narrow width the file name stays whole and the folders shorten from the left (PRD 7.5).
checks['AC-127'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const file = 'docs/path-bar/a-folder-with-a-long-label/another-long-folder-label-for-the-check/short/long-path-check.md';
    await p.goto(`/?file=${file}`); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#pathbar:not([hidden]) .pb-name')"), 8000, 100);
    const read = `(function () {
      var bar = document.getElementById('pathbar');
      var dir = bar.querySelector('.pb-dir'), name = bar.querySelector('.pb-name');
      var main = document.getElementById('main');
      return { parent: bar.parentElement.id, dir: dir.textContent, name: name.textContent, title: bar.title,
        barTop: Math.round(bar.getBoundingClientRect().top), mainTop: Math.round(main.getBoundingClientRect().top),
        mainScroll: main.scrollTop, barOverflow: bar.scrollWidth > bar.clientWidth,
        nameWhole: name.scrollWidth <= name.clientWidth };
    })()`;
    const wide = await q(read);
    await q("document.getElementById('main').scrollTop = 600");
    const scrolled = await q(read);
    await p.viewport(560, 800);
    await waitFor(() => p.ev("document.querySelector('#pathbar .pb-dir').textContent.indexOf('\\u2026') === 0"), 3000, 50);
    const narrow = await q(read);
    const full = 'docs/path-bar/a-folder-with-a-long-label/another-long-folder-label-for-the-check/short/';
    const ok = wide.parent === 'content' && wide.name === 'long-path-check.md' && wide.dir === full
      && wide.title.endsWith(file) && wide.barTop < wide.mainTop
      && scrolled.mainScroll > 0 && scrolled.barTop === wide.barTop && scrolled.mainTop === wide.mainTop
      && narrow.dir === '…/short/'
      && narrow.name === 'long-path-check.md' && narrow.nameWhole && !narrow.barOverflow;
    return [ok, JSON.stringify({ wide, scrolled, narrow })];
  } finally { await p.close(); }
};

// ---- AC-125: a changed Markdown block shows its changed line numbers in a margin beside its bar (PRD 7.4);
// a committed block shows none.
checks['AC-125'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/marks.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .edit-u[data-edit-lines]')"), 8000, 100);
    const r = await q(`(function () {
      var out = {};
      out.blocks = Array.prototype.map.call(document.querySelectorAll('#preview [data-edit-lines]'), function (el) {
        var margin = el.querySelector(':scope > .edit-margin');
        return { lines: el.dataset.editLines, state: el.classList.contains('edit-u') ? 'u' : 's',
                 margin: margin ? Array.prototype.map.call(margin.querySelectorAll('.edit-run'), function (x) { return x.dataset.text; }).join('') : null };
      });
      var plain = document.querySelector('#preview [data-lines="3-3"]');
      out.plainHasLines = !!(plain && plain.hasAttribute('data-edit-lines'));
      return out;
    })()`);
    const ok = JSON.stringify(r.blocks) === JSON.stringify([
      { lines: '5', state: 's', margin: '5' },
      { lines: '7', state: 'u', margin: '7' },
    ]) && r.plainHasLines === false;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-126: two changed Markdown blocks that follow each other share one bar: the upper bar runs down over
// the gap (PRD 7.4). A changed block with no changed neighbour is not joined.
checks['AC-126'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/marks.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .edit-joined')"), 8000, 100);
    const r = await q(`(function () {
      var five = document.querySelector('#preview [data-lines="5-5"]');
      var seven = document.querySelector('#preview [data-lines="7-7"]');
      var h = five.getBoundingClientRect().height;
      return {
        fiveJoined: five.classList.contains('edit-joined'),
        sevenJoined: seven.classList.contains('edit-joined'),
        barHeight: parseFloat(getComputedStyle(five, '::before').height) - h, // the bar's extra length below the block
        gap: parseFloat(five.style.getPropertyValue('--edit-gap'))
      };
    })()`);
    const ok = r.fiveJoined === true && r.sevenJoined === false && r.gap > 0 && Math.abs(r.barHeight - r.gap) < 1.5;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-120: q closes the current tab, as Alt W does; a pinned tab stays (PRD 7.5).
checks['AC-120'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true"); // remembered tabs from earlier checks
    await p.goto('/?file=docs/code.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#tabs .tab').length === 1"), 5000, 50);
    await p.key('q', 'KeyQ', 81);
    await waitFor(() => p.ev("document.querySelectorAll('#tabs .tab').length === 0"), 5000, 50);
    const closed = await q("document.querySelectorAll('#tabs .tab').length");
    await p.goto('/?file=docs/code.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#tabs .tab').length === 1"), 5000, 50);
    await q("document.querySelector('#tabs .tab .tab-pin').click(); true");
    await sleep(100);
    await p.key('q', 'KeyQ', 81);
    await sleep(150);
    const pinned = await q("document.querySelectorAll('#tabs .tab').length");
    const ok = closed === 0 && pinned === 1;
    return [ok, JSON.stringify({ closed, pinned })];
  } finally { await p.close(); }
};

// ---- AC-121: a JSON array in the tree shows one page of children (200) and a "Show more" button that adds the next
// page; the last page has no button (PRD 7.4).
checks['AC-121'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/many.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .jt > details')"), 5000, 50);
    await q("document.querySelector('#preview .jt > details > details > summary').click(); true"); // the items node (the root is open)
    await waitFor(() => p.ev("document.querySelectorAll('#preview .jt > details > details > .jt-more').length === 1"), 5000, 50);
    const count = `document.querySelectorAll('#preview .jt > details > details > .jt-node').length`;
    const first = await q(`(function () { return { children: ${count}, more: document.querySelector('#preview .jt > details > details > .jt-more').textContent }; })()`);
    await q("document.querySelector('#preview .jt > details > details > .jt-more').click(); true");
    await waitFor(() => p.ev(`${count} === 400`), 5000, 50);
    await q("document.querySelector('#preview .jt > details > details > .jt-more').click(); true");
    await waitFor(() => p.ev(`${count} === 450`), 5000, 50);
    const last = await q(`(function () { return { children: ${count}, more: document.querySelectorAll('#preview .jt > details > details > .jt-more').length }; })()`);
    const ok = first.children === 200 && first.more === 'Show 200 more (250 left)' && last.children === 450 && last.more === 0;
    return [ok, JSON.stringify({ first, last })];
  } finally { await p.close(); }
};

// ---- AC-122: Find searches the JSON value; a result opens its path, flashes the value, and its copy button copies it
// (PRD 7.4).
checks['AC-122'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/many.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .jt > details')"), 5000, 50);
    await q(CLIP_STUB);
    await q(`(function () { var f = document.querySelector('.json-find'); f.value = 'item-417'; f.dispatchEvent(new Event('input')); return true; })()`);
    await waitFor(() => p.ev("document.querySelectorAll('.json-result').length === 1"), 5000, 50);
    const label = await q("document.querySelector('.json-result').textContent");
    await q("document.querySelector('.json-result').click(); true");
    await waitFor(() => p.ev("!!document.querySelector('#preview .jt-hit')"), 5000, 50);
    const hit = await q(`(function () { var h = document.querySelector('#preview .jt-hit'); return { text: h.querySelector('.jt-value').textContent, copy: !!h.querySelector('.jt-copy') }; })()`);
    await q("document.querySelector('#preview .jt-hit .jt-copy').click(); true");
    await sleep(80);
    const copied = await q("window.__copied");
    const ok = label.indexOf('items[417].label = "item-417"') === 0 && hit.text === '"item-417"' && hit.copy === true
      && copied.length === 1 && copied[0] === 'item-417';
    return [ok, JSON.stringify({ label, hit, copied })];
  } finally { await p.close(); }
};

// ---- AC-123: a minified JSON file (one long line) shows its text formatted in the Text view, with several rows and a
// note; its tree works as usual (PRD 7.4).
checks['AC-123'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/minified.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .jt > details')"), 5000, 50);
    await q("document.querySelector('.json-bar button[data-mode=text]').click(); true");
    await waitFor(() => p.ev("document.querySelectorAll('#preview .tl').length > 1"), 5000, 50);
    const r = await q(`(function () {
      var rows = document.querySelectorAll('#preview .tl');
      return { rows: rows.length, note: (document.querySelector('.json-note') || {}).textContent || '', firstLine: rows[1].querySelector('.tc').textContent.trim(), tall: document.getElementById('main').scrollHeight > 10000 };
    })()`);
    const ok = r.rows > 20 && r.tall === true && r.note === 'One long line: shown formatted' && r.firstLine.indexOf('"rows": [') === 0;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-111: a JSONL file is listed with its JSONL badge and shown as plain text (one line per value), not
// highlighted; like the other text previews it is refused on /files/* (PRD 7.4).
checks['AC-111'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/events.jsonl'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview pre')"), 5000, 50);
    const r = await q(`(function () {
      var pre = document.querySelector('#preview pre');
      var badge = document.querySelector('#tree a[data-path="docs/events.jsonl"] img.badge');
      return { text: pre.textContent, highlighted: !!pre.querySelector('.hljs') || pre.querySelector('code').className.indexOf('language-') !== -1,
               badge: badge && badge.title, src: badge && badge.getAttribute('src') };
    })()`);
    const files = await q("fetch('/files/docs/events.jsonl').then(function (x) { return x.status })");
    const ok = r.text.indexOf('"event": "start"') !== -1 && r.text.indexOf('"event": "stop"') !== -1
      && r.highlighted === true && r.badge === 'JSONL' && r.src === '/icons/json.svg' && files === 404;
    return [ok, JSON.stringify({ ...r, files })];
  } finally { await p.close(); }
};

// ---- AC-107: a page that asks for a data file the whitelist refuses gets a prompt; Allow opens that one file
// (and no other) until the server stops (PRD 7.4). The prompt comes from the page's own fetch inside the
// sandboxed iframe (Origin: null); the top-level fetches below send no Origin and must raise no prompt
// (docs/data.json is requested that way, so it must not be allowed afterwards). Needs a server that has not
// allowed docs/table.csv yet.
checks['AC-107'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const status = (path) => q(`fetch('/files/${path}').then(function (r) { return r.status })`);
    await p.goto('/?file=docs/ask.html'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#allow-prompts .allow-prompt')"), 8000, 100);
    const text = await q("document.querySelector('#allow-prompts .allow-text').textContent");
    const before = await status('docs/table.csv');
    const otherBefore = await status('docs/data.json');
    const promptsBefore = await q("document.querySelectorAll('#allow-prompts .allow-prompt').length");
    await q("document.querySelector('#allow-prompts .allow-yes').click(); true");
    await waitFor(() => p.ev("!document.querySelector('#allow-prompts .allow-prompt')"), 8000, 100);
    const after = await status('docs/table.csv');
    const body = await q("fetch('/files/docs/table.csv').then(function (r) { return r.text() })");
    const otherAfter = await status('docs/data.json');
    const notPending = await q("fetch('/api/allow?path=docs/data.json', { method: 'POST' }).then(function (r) { return r.status })");
    const prompts = await q("document.querySelectorAll('#allow-prompts .allow-prompt').length");
    const ok = text.includes('docs/table.csv') && promptsBefore === 1 && prompts === 0 && before === 404 && otherBefore === 404 && after === 200
      && body.startsWith('name,qty') && otherAfter === 404 && notPending === 404;
    return [ok, JSON.stringify({ text, promptsBefore, prompts, before, otherBefore, after, otherAfter, notPending })];
  } finally { await p.close(); }
};

// ---- AC-79: contents links to missing headings are struck through and inert
checks['AC-79'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=docs/toc.md');
  try {
    const q = (e) => p.ev(e);
    const info = await q("(function(){var all=Array.from(document.querySelectorAll('#preview a[data-anchor]'));var dead=all.filter(function(a){return a.classList.contains('dead-link')});var d=dead[0];var s=d&&getComputedStyle(d);return {total:all.length,dead:dead.map(function(a){return a.dataset.anchor}),title:d&&d.title,deco:s&&s.textDecorationLine,cursor:s&&s.cursor}})()");
    const before = await q('location.hash + location.search');
    await q("document.querySelector('#preview a.dead-link').click(); true");
    await sleep(200);
    const after = await q('location.hash + location.search');
    const histLen = await q('history.length');
    // a live link still works and is not marked
    await q("document.querySelector('#preview a[data-anchor=\"how-to-choose\"]').click(); true");
    await sleep(200);
    const live = await q("({hash:location.hash, marked:document.querySelector('#preview a[data-anchor=\"how-to-choose\"]').classList.contains('dead-link')})");
    const ok = info.dead.length === 1 && info.dead[0] === 'no-such-heading' && info.total >= 7 && info.title === '找不到這個標題'
      && info.deco === 'line-through' && info.cursor === 'not-allowed' && before === after && live.hash === '#how-to-choose' && live.marked === false;
    return [ok, JSON.stringify({ info, before, after, histLen, live })];
  } finally { await p.close(); }
};

// ---- AC-80: Mermaid text stays readable on diagram-defined fills, in dark and light mode
checks['AC-80'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const measure = () => q(`(function(){
      function parse(s){var m=/rgba?\\(\\s*([\\d.]+)[ ,]+([\\d.]+)[ ,]+([\\d.]+)/.exec(s);return m?[+m[1],+m[2],+m[3]]:null}
      function lum(c){var v=c.map(function(x){x/=255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)});return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2]}
      function ratio(a,b){var x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)}
      var out={};
      Array.from(document.querySelectorAll('#preview .mermaid g.node')).forEach(function(n){
        var shape=n.querySelector('rect,polygon,circle,ellipse,path');var fill=parse(getComputedStyle(shape).fill);
        var el=n.querySelector('foreignObject span, foreignObject p, foreignObject div, text, tspan');
        var cs=getComputedStyle(el);var isSvg=el.namespaceURI==='http://www.w3.org/2000/svg';
        var txt=parse(isSvg?cs.fill:cs.color);var name=n.textContent.trim();
        out[name]={fill:fill.join(','),text:txt.join(','),ratio:Math.round(ratio(fill,txt)*10)/10};
      });
      return out})()`);
    await p.goto('/'); await p.ready();
    await q("localStorage.removeItem('docs-browser.theme'); true"); // an earlier check may have saved a choice
    const rendered = async (scheme) => {
      await p.media(scheme);
      await p.goto('/?file=docs/contrast.md'); await p.ready();
      await waitFor(() => p.ev("document.querySelectorAll('#preview .mermaid g.node').length >= 4"), 10000, 100);
      await sleep(200);
      return measure();
    };
    const dark = await rendered('dark');
    const light = await rendered('light');
    const names = ['light cream', 'plain node', 'near black', 'light blue'];
    const allReadable = (r) => names.every((n) => r[n] && r[n].ratio >= 4.5);
    const ok = allReadable(dark) && allReadable(light)
      && dark['plain node'].text === '248,248,242';
    return [ok, JSON.stringify({ dark, light })];
  } finally { await p.close(); }
};

// ---- AC-84: dark Mermaid gives every plain node and every participant its own accent; light and styled nodes keep theirs
checks['AC-84'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const measure = () => q(`(function(){
      function parse(s){var m=/rgba?\\(\\s*([\\d.]+)[ ,]+([\\d.]+)[ ,]+([\\d.]+)/.exec(s);return m?[+m[1],+m[2],+m[3]]:null}
      function lum(c){var v=c.map(function(x){x/=255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)});return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2]}
      function ratio(a,b){var x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)}
      var nodes={}, minRatio=99;
      Array.from(document.querySelectorAll('#preview .mermaid g.node')).forEach(function(n){
        var shape=n.querySelector('rect,polygon,circle,ellipse,path');var fill=parse(getComputedStyle(shape).fill);
        var el=n.querySelector('foreignObject span, foreignObject p, foreignObject div, text, tspan');var cs=getComputedStyle(el);
        var txt=parse(el.namespaceURI==='http://www.w3.org/2000/svg'?cs.fill:cs.color);
        minRatio=Math.min(minRatio,ratio(fill,txt));nodes[n.textContent.trim()]=fill.join(',');
      });
      var actors={};
      Array.from(document.querySelectorAll('#preview .mermaid rect.actor')).forEach(function(r){
        var f=getComputedStyle(r).fill+'|'+getComputedStyle(r).stroke;(actors[r.getAttribute('name')]=actors[r.getAttribute('name')]||new Set()).add(f)});
      var a={};Object.keys(actors).forEach(function(k){a[k]=Array.from(actors[k])});
      return {nodes:nodes,actors:a,minRatio:Math.round(minRatio*10)/10}})()`);
    await p.goto('/'); await p.ready();
    await q("localStorage.removeItem('docs-browser.theme'); true"); // an earlier check may have saved a choice
    const rendered = async (scheme) => {
      await p.media(scheme);
      await p.goto('/?file=docs/palette.md'); await p.ready();
      await waitFor(() => p.ev("document.querySelectorAll('#preview .mermaid g.node').length >= 4 && document.querySelectorAll('#preview .mermaid rect.actor').length >= 6"), 10000, 100);
      await sleep(200);
      return measure();
    };
    const dark = await rendered('dark');
    const light = await rendered('light');
    const plain = ['first', 'second', 'third'];
    const distinct = (xs) => new Set(xs).size === xs.length;
    const darkActors = Object.values(dark.actors);
    const lightActors = Object.values(light.actors);
    const ok = distinct(plain.map((n) => dark.nodes[n]))                         // each plain node its own colour
      && dark.nodes.styled === '255,243,205'                                     // diagram-defined fill kept
      && darkActors.length === 3 && darkActors.every((s) => s.length === 1)      // top and bottom box agree
      && distinct(darkActors.map((s) => s[0]))                                   // each participant its own colour
      && dark.minRatio >= 4.5
      && new Set(plain.map((n) => light.nodes[n])).size === 1                    // light mode unchanged
      && lightActors.length === 3 && distinct(lightActors.map((s) => s[0]));
    return [ok, JSON.stringify({ dark, light })];
  } finally { await p.close(); }
};

// ---- AC-85: full-screen Mermaid viewer (button, drag to pan, wheel to zoom, Escape to close)
checks['AC-85'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/palette.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview .mermaid').length >= 2"), 10000, 100);
    await sleep(200);
    const r = {};
    r.buttons = await q("document.querySelectorAll('#preview .mermaid .mermaid-zoom').length");
    r.closedAtFirst = await q("document.getElementById('diagram-view').hidden");
    await q("document.querySelector('#preview .mermaid .mermaid-zoom').click()");
    await sleep(150);
    const rect = () => q(`(function(){var b=document.querySelector('#diagram-pan svg').getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
    const scale = () => q("parseFloat(document.getElementById('diagram-view').dataset.scale)");
    const view = await q("({w:innerWidth,h:innerHeight})");
    r.open = !(await q("document.getElementById('diagram-view').hidden"));
    const a = await rect(); const s0 = await scale();
    r.fits = a.l >= 0 && a.t >= 0 && a.l + a.w <= view.w && a.t + a.h <= view.h && a.w > 100;
    r.label = await q("document.getElementById('diagram-zoom').textContent");
    // wheel zooms around the pointer: the point of the diagram under the pointer stays under it
    const cx = a.l + a.w * 0.25, cy = a.t + a.h * 0.5;
    await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -300, buttons: 0 });
    await sleep(100);
    const b = await rect(); const s1 = await scale();
    r.zoomIn = s1 > s0 * 1.3;
    r.anchored = Math.abs(((cx - a.l) / a.w) - ((cx - b.l) / b.w)) < 0.01 && Math.abs(((cy - a.t) / a.h) - ((cy - b.t) / b.h)) < 0.01;
    await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: 600, buttons: 0 });
    await sleep(100);
    r.zoomOut = (await scale()) < s1;
    for (let i = 0; i < 40; i++) await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -800, buttons: 0 });
    await sleep(100);
    r.maxClamped = (await scale()) <= 20.0001;
    for (let i = 0; i < 80; i++) await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: 800, buttons: 0 });
    await sleep(100);
    r.minClamped = (await scale()) >= 0.0499;
    await q("document.getElementById('diagram-fit').click()"); await sleep(100);
    const c = await rect(); r.fitBack = Math.abs((await scale()) - s0) < 1e-6;
    // drag pans by the pointer movement without changing the zoom
    const sx = view.w / 2, sy = view.h - 60;
    await p.mouse('mousePressed', sx, sy);
    for (const k of [0.3, 0.7, 1]) await p.mouse('mouseMoved', sx + 120 * k, sy - 80 * k);
    await p.mouse('mouseReleased', sx + 120, sy - 80);
    await sleep(100);
    const d = await rect();
    r.dragged = Math.abs((d.l - c.l) - 120) < 2 && Math.abs((d.t - c.t) + 80) < 2 && Math.abs(d.w - c.w) < 0.5;
    // keys while open: + zooms, 0 fits, a page shortcut (d = theme) is ignored, Escape closes only the viewer
    const theme0 = await q("document.documentElement.dataset.theme || ''");
    await p.key('+', 'Equal', 187); await sleep(60);
    r.plusKey = (await scale()) > s0;
    await p.key('0', 'Digit0', 48); await sleep(60);
    r.zeroKey = Math.abs((await scale()) - s0) < 1e-6;
    await p.key('d', 'KeyD', 68); await sleep(60);
    r.pageKeysIgnored = (await q("document.documentElement.dataset.theme || ''")) === theme0;
    await p.key('Escape', 'Escape', 27); await sleep(100);
    r.closedByEscape = await q("document.getElementById('diagram-view').hidden && document.getElementById('diagram-pan').children.length === 0");
    // the second diagram opens its own copy, the close button works, a click on the page behind does nothing
    await q("document.querySelectorAll('#preview .mermaid .mermaid-zoom')[1].click()"); await sleep(150);
    r.second = await q("document.querySelectorAll('#diagram-pan svg rect.actor').length >= 3");
    await q("document.getElementById('diagram-close').click()"); await sleep(80);
    r.closedByButton = await q("document.getElementById('diagram-view').hidden");
    const ok = r.buttons === 2 && r.closedAtFirst && r.open && r.fits && /%$/.test(r.label) && r.zoomIn && r.anchored
      && r.zoomOut && r.maxClamped && r.minClamped && r.fitBack && r.dragged && r.plusKey && r.zeroKey
      && r.pageKeysIgnored && r.closedByEscape && r.second && r.closedByButton;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-133: an image of the preview opens in the full-screen viewer (pinch or wheel zoom, drag, double click, keys)
checks['AC-133'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const r = {};
    await p.goto('/?file=docs/wide.png'); await p.ready();
    await waitFor(() => p.ev("(function () { var i = document.querySelector('#preview img.media-image'); return !!i && i.complete && i.naturalWidth > 0; })()"), 5000, 50);
    const hidden = () => q("document.getElementById('diagram-view').hidden");
    const clickImage = async () => {
      const b = await q("(function(){var b=document.querySelector('#preview img.media-image').getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}})()");
      await p.mouse('mousePressed', b.x, b.y); await p.mouse('mouseReleased', b.x, b.y); await sleep(150);
    };
    r.closedAtFirst = await hidden();
    await clickImage();
    r.open = !(await hidden());
    r.name = await q("document.getElementById('diagram-view').getAttribute('aria-label')");
    const rect = () => q(`(function(){var b=document.querySelector('#diagram-pan img').getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
    const scale = () => q("parseFloat(document.getElementById('diagram-view').dataset.scale)");
    const view = await q("({w:innerWidth,h:innerHeight})");
    const a = await rect(); const s0 = await scale();
    r.natural = await q("document.querySelector('#diagram-pan img').naturalWidth");
    r.fits = a.l >= 0 && a.t >= 0 && a.l + a.w <= view.w && a.t + a.h <= view.h && s0 <= 1.0001;
    const cx = a.l + a.w * 0.25, cy = a.t + a.h * 0.5;
    await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -300, buttons: 0 }); await sleep(100);
    const b = await rect(); const s1 = await scale();
    r.zoomIn = s1 > s0 * 1.3;
    r.anchored = Math.abs(((cx - a.l) / a.w) - ((cx - b.l) / b.w)) < 0.01 && Math.abs(((cy - a.t) / a.h) - ((cy - b.t) / b.h)) < 0.01;
    await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: 600, buttons: 0 }); await sleep(100);
    r.zoomOut = (await scale()) < s1;
    const s2 = await scale();
    await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -120, buttons: 0, modifiers: 2 }); await sleep(100);
    r.pinch = (await scale()) > s2 * 1.5;
    for (let i = 0; i < 40; i++) await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -800, buttons: 0 });
    await sleep(100); r.maxClamped = (await scale()) <= 20.0001;
    for (let i = 0; i < 80; i++) await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: 800, buttons: 0 });
    await sleep(100); r.minClamped = (await scale()) >= 0.0499;
    await q("document.getElementById('diagram-fit').click()"); await sleep(100);
    r.fitBack = Math.abs((await scale()) - s0) < 1e-6;
    const c = await rect();
    const sx = view.w / 2, sy = view.h - 60;
    await p.mouse('mousePressed', sx, sy);
    for (const k of [0.3, 0.7, 1]) await p.mouse('mouseMoved', sx + 90 * k, sy - 60 * k);
    await p.mouse('mouseReleased', sx + 90, sy - 60); await sleep(100);
    const d = await rect();
    r.dragged = Math.abs((d.l - c.l) - 90) < 2 && Math.abs((d.t - c.t) + 60) < 2 && Math.abs(d.w - c.w) < 0.5;
    await p.mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -300, buttons: 0 }); await sleep(80);
    await q("document.getElementById('diagram-stage').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 200 }))"); await sleep(100);
    r.dblclickFits = Math.abs((await scale()) - s0) < 1e-6;
    await p.key('+', 'Equal', 187); await sleep(60); r.plusKey = (await scale()) > s0;
    await p.key('0', 'Digit0', 48); await sleep(60); r.zeroKey = Math.abs((await scale()) - s0) < 1e-6;
    await p.key('Escape', 'Escape', 27); await sleep(100);
    r.closedByEscape = await q("document.getElementById('diagram-view').hidden && document.getElementById('diagram-pan').children.length === 0");
    await clickImage(); r.reopens = !(await hidden());
    await p.key('Escape', 'Escape', 27); await sleep(100);
    await p.goto('/?file=docs/viewer.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview img').length === 2 && [...document.querySelectorAll('#preview img')].every(i => i.complete)"), 5000, 50);
    r.zoomable = await q("[...document.querySelectorAll('#preview img')].map(i => i.classList.contains('zoomable'))");
    await q("document.querySelectorAll('#preview img')[0].click()"); await sleep(150);
    r.plainOpens = !(await hidden());
    await p.key('Escape', 'Escape', 27); await sleep(100);
    await q("document.querySelectorAll('#preview img')[1].click()"); await sleep(150);
    r.linkedNoViewer = await hidden();
    const ok = r.closedAtFirst && r.open && r.name === 'Image, full screen' && r.natural === 320 && r.fits && r.zoomIn && r.anchored
      && r.zoomOut && r.pinch && r.maxClamped && r.minClamped && r.fitBack && r.dragged && r.dblclickFits && r.plusKey && r.zeroKey
      && r.closedByEscape && r.reopens && r.zoomable[0] === true && r.zoomable[1] === false && r.plainOpens && r.linkedNoViewer;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-86: the footer shows the version of the running server
checks['AC-86'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  try {
    const q = (e) => p.ev(e);
    await waitFor(() => p.ev("!!document.getElementById('app-version').textContent"), 5000, 50);
    const shown = await q("document.getElementById('app-version').textContent");
    const api = await q("fetch('/api/version').then(function(r){return r.json()})");
    const cargo = /^version = "([^"]+)"/m.exec(readFileSync(new URL('../Cargo.toml', import.meta.url), 'utf8'))[1];
    const geo = await q(`(function(){var f=document.getElementById('sidebar-footer').getBoundingClientRect();var v=document.getElementById('app-version').getBoundingClientRect();
      var s=document.getElementById('settings-open').getBoundingClientRect();
      return {inside:v.left>=f.left&&v.right<=f.right+0.5&&v.top>=f.top&&v.bottom<=f.bottom+0.5,rightOfButtons:v.left>=s.right-0.5,w:v.width}})()`);
    const r = { shown, api, cargo, geo };
    // an untagged build shows its short commit hash after the version; a tagged build shows none
    const hashOk = api.build === null || /^[0-9a-f]{7,40}$/.test(api.build);
    const ok = shown === 'v' + api.version + (api.build ? ' \u00b7 ' + api.build : '') && hashOk && api.version === cargo && /^\d+\.\d+\.\d+$/.test(api.version)
      && geo.inside && geo.rightOfButtons && geo.w > 20;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-87: status bar with created/modified times and git facts
checks['AC-87'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const bar = () => q(`(function(){var b=document.getElementById('fileinfo');return {hidden:b.hidden,text:b.innerText,inside:(function(){var r=b.getBoundingClientRect(),m=document.getElementById('main').getBoundingClientRect();return r.top>=m.bottom-1&&r.bottom<=innerHeight+0.5})(),
      modified:(b.querySelector('.fi-modified')||{}).title||'',branch:(b.querySelector('.fi-branch')||{}).textContent||'',dirty:!!b.querySelector('.fi-dirty')}})()`);
    const r = {};
    await p.goto('/'); await p.ready();
    await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true"); // a bare address reopens remembered tabs (AC-99)
    await p.goto('/'); await p.ready();
    r.hiddenWithoutFile = (await bar()).hidden;
    // committed file in a real repository
    await p.goto('/?file=repo-demo/a.md'); await p.ready();
    await waitFor(() => p.ev("!document.getElementById('fileinfo').hidden"), 5000, 50);
    r.committed = await bar();
    // untracked file: no commit yet, marked as uncommitted
    await p.goto('/?file=repo-demo/b.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#fileinfo .fi-dirty')"), 5000, 50);
    r.untracked = await bar();
    // a change on disk refreshes the modified time
    await p.goto('/?file=repo-demo/b.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#fileinfo .fi-modified')"), 5000, 50);
    const before = (await bar()).modified;
    await sleep(1100);
    r.refreshed = await withEdit('repo-demo/b.md', (c) => c + '\nchanged later\n', () =>
      waitFor(async () => (await q("(document.querySelector('#fileinfo .fi-modified')||{}).title||''")) !== before, 8000, 100));
    // an HTML page also gets the bar, and the full-bleed page still fills the panel above it (loaded last:
    // a navigation started while the previous page is still loading can stall the next page's fetches)
    await p.goto('/?file=docs/flow.html');
    await waitFor(() => p.ev("!!document.querySelector('iframe.html-frame') && !document.getElementById('fileinfo').hidden"), 8000, 50);
    r.html = await bar();
    const c = r.committed, u = r.untracked;
    const ok = r.hiddenWithoutFile
      && !c.hidden && /Modified /.test(c.text) && c.branch.includes('trunk') && /Committed .* ago/.test(c.text)
      && c.text.includes('add the first note') && !c.dirty && c.inside
      && !u.hidden && u.dirty && /Not committed yet/.test(u.text) && u.branch.includes('trunk')
      && !r.html.hidden && /Modified /.test(r.html.text) && r.html.inside
      && r.refreshed;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-92: expanded folders are remembered per root, pruned when gone, and cleared by Reset to defaults
checks['AC-92'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    const openDirs = () => q("[...document.querySelectorAll('details[data-dir]')].filter(d => d.open).map(d => d.dataset.dir).sort()");
    const expandedKeys = () => q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.expanded.') === 0)");
    const r = {};
    await p.goto('/'); await p.ready(); // localStorage is only readable on the served origin
    await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.expanded.') === 0).forEach(k => localStorage.removeItem(k)); true");
    await p.goto('/'); await p.ready();
    await q("(function () { var d = document.querySelector('details[data-dir=\"docs\"]'); d.open = true; return true; })()");
    await waitFor(() => q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.expanded.') === 0).map(k => localStorage.getItem(k)).join('').indexOf('\"docs\"') !== -1"), 3000, 50);
    // reload: the folder opens again without a click
    await p.goto('/'); await p.ready();
    r.afterReload = await openDirs();
    // a saved folder that no longer exists is dropped on restore
    const key = (await expandedKeys())[0];
    await q(`localStorage.setItem(${JSON.stringify(key)}, JSON.stringify(['docs', 'gone/folder'])); true`);
    await p.goto('/'); await p.ready();
    r.pruned = await openDirs();
    r.prunedStored = JSON.parse(await q(`localStorage.getItem(${JSON.stringify(key)})`));
    // another root's key on the same origin is left alone by this page
    const other = 'docs-browser.expanded.0000000000000000';
    await q(`localStorage.setItem('${other}', JSON.stringify(['docs/subdir'])); true`);
    await p.goto('/'); await p.ready();
    r.otherKept = JSON.parse(await q(`localStorage.getItem('${other}')`))[0] === 'docs/subdir';
    // Reset to defaults clears every saved root and collapses the tree
    await q("(function () { document.getElementById('settings-open').click(); document.getElementById('settings-reset').click(); document.getElementById('settings-close').click(); return true; })()");
    await waitFor(async () => {
      const ks = await expandedKeys();
      if (ks.length === 0) return true;
      return ks.length === 1 && (await q(`localStorage.getItem(${JSON.stringify(ks[0])})`)) === '[]';
    }, 3000, 50);
    r.afterReset = await openDirs();
    r.resetRemovedOther = (await q(`localStorage.getItem('${other}')`)) === null;
    const ok = r.afterReload.includes('docs') && r.pruned.includes('docs') && !r.pruned.includes('gone/folder')
      && !r.prunedStored.includes('gone/folder') && r.otherKept && r.afterReset.length === 0 && r.resetRemovedOther;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-93: the file information bar links to the file in VS Code (href only, never clicked)
// ---- AC-102: the page has an icon: a set of file types (the favicon)
checks['AC-102'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    const link = await q("(function(){var l=document.querySelector('link[rel~=icon]');return l?{href:l.getAttribute('href'),type:l.getAttribute('type')}:null})()");
    const res = await q("fetch('/favicon.svg').then(function(r){return {status:r.status,type:r.headers.get('content-type'),text:r.text()}}).then(function(o){return o.text.then(function(t){return {status:o.status,type:o.type,svg:t.indexOf('<svg')===0,fills:(t.match(/fill=\"#[0-9a-f]{6}\"/g)||[]).length}})})");
    const ok = !!link && link.href === '/favicon.svg' && res.status === 200 && /image\/svg\+xml/.test(res.type || '') && res.svg && res.fills >= 4;
    return [ok, JSON.stringify({ link, res })];
  } finally { await p.close(); }
};

// ---- AC-103: each listed file type has its Material icon (an <img> of frontend/icons), named by a tooltip
checks['AC-103'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    const want = { 'README.md': ['Markdown', '/icons/markdown.svg'], 'docs/flow.html': ['HTML', '/icons/html.svg'], 'docs/pic.png': ['Image', '/icons/image.svg'], 'docs/doc.pdf': ['PDF', '/icons/pdf.svg'], 'docs/data.json': ['JSON', '/icons/json.svg'], 'docs/config.yaml': ['YAML', '/icons/yaml.svg'] };
    await waitFor(() => q("Array.from(document.querySelectorAll('#tree img.badge')).length >= 6 && Array.from(document.querySelectorAll('#tree img.badge')).every(function(i){return i.complete})"), 5000, 50);
    const icons = await q(`(function(){var want=${JSON.stringify(want)};var o={};Object.keys(want).forEach(function(path){var a=document.querySelector('#tree a[data-path="'+path+'"]');var img=a&&a.querySelector('img.badge');o[path]={title:img?img.title:null,src:img?img.getAttribute('src'):null,loaded:!!img&&img.complete&&img.naturalWidth>0,text:a?a.querySelector('.badge')&&a.querySelector('.badge').textContent.trim():null,want:want[path]}});return o})()`);
    const ok = Object.keys(icons).every((k) => {
      const v = icons[k];
      return v.title === v.want[0] && v.src === v.want[1] && v.loaded && v.text === '';
    });
    return [ok, JSON.stringify(icons)];
  } finally { await p.close(); }
};

// ---- AC-101: pinned tabs stay put: first in the bar, no close button, never replaced, kept across a reload
checks['AC-101'] = async (cdp) => {
  const p = await openPage(cdp, null);
  const clearTabs = () => p.ev("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true");
  try {
    const q = (e) => p.ev(e);
    const tabs = () => q("Array.from(document.querySelectorAll('#tabs .tab')).map(function(t){return (t.classList.contains('active')?'*':'')+(t.classList.contains('pinned')?'P:':'')+t.dataset.path})");
    const click = (sel, init) => q(`(function(){var a=document.querySelector(${JSON.stringify(sel)});if(!a)return false;a.dispatchEvent(new MouseEvent('click',Object.assign({bubbles:true,cancelable:true,button:0},${JSON.stringify(init || {})})));return true})()`);
    const middle = (sel) => q(`(function(){var a=document.querySelector(${JSON.stringify(sel)});if(!a)return false;a.dispatchEvent(new MouseEvent('auxclick',{bubbles:true,cancelable:true,button:1}));return true})()`);
    const activePath = () => q("(document.querySelector('#tabs .tab.active')||{dataset:{}}).dataset.path || null");
    const r = {};
    await p.goto('/'); await p.ready(); // localStorage is only readable on the served origin
    await clearTabs();
    await p.goto('/?file=README.md'); await p.ready();
    await waitFor(async () => (await activePath()) === 'README.md', 5000, 50);
    await click('#tabs .tab[data-path="README.md"] .tab-pin');
    r.pinned = await tabs();
    r.pinIcon = await q("(function(){var b=document.querySelector('#tabs .tab[data-path=\"README.md\"] .tab-pin');var sv=b&&b.querySelector('svg');return {svg:!!sv,text:b?b.textContent.trim():null,fill:sv?getComputedStyle(sv).fill:null}})()");
    // a command-click opens docs/code.md in a tab of its own; a plain click on another file replaces that unpinned tab
    await click('#tree a[data-path="docs/code.md"]', { ctrlKey: true });
    await waitFor(async () => (await activePath()) === 'docs/code.md', 5000, 50);
    await click('#tree a[data-path="docs/architecture.md"]');
    await waitFor(async () => (await activePath()) === 'docs/architecture.md', 5000, 50);
    r.afterReplace = await tabs();
    // a pinned tab has no close button and a middle click does not close it
    r.closeOnPinned = await q("!!document.querySelector('#tabs .tab[data-path=\"README.md\"] .tab-close')");
    await middle('#tabs .tab[data-path="README.md"]');
    await sleep(100);
    r.afterMiddle = await tabs();
    // a bare address reopens both, the pinned one first
    await p.goto('/'); await p.ready();
    await waitFor(async () => (await tabs()).length === 2, 5000, 50);
    r.restored = await tabs();
    // unpinning turns it back into an ordinary tab, which can be closed again
    await click('#tabs .tab[data-path="README.md"] .tab-pin');
    r.unpinned = await tabs();
    r.closeAfterUnpin = await q("!!document.querySelector('#tabs .tab[data-path=\"README.md\"] .tab-close')");
    const ok = r.pinned.join() === '*P:README.md' && r.pinIcon.svg && r.pinIcon.text === '' && r.pinIcon.fill !== 'none'
      && r.afterReplace.join() === 'P:README.md,*docs/architecture.md'
      && r.closeOnPinned === false
      && r.afterMiddle.join() === 'P:README.md,*docs/architecture.md'
      && r.restored.join() === 'P:README.md,*docs/architecture.md'
      && r.unpinned.join() === 'README.md,*docs/architecture.md'
      && r.closeAfterUnpin === true;
    return [ok, JSON.stringify(r)];
  } finally { await clearTabs().catch(() => {}); await p.close(); }
};

// ---- AC-100: favorite files and folders, kept per root and listed above the tree
checks['AC-100'] = async (cdp) => {
  const p = await openPage(cdp, null);
  const clearFavs = () => p.ev("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.favorites.') === 0).forEach(k => localStorage.removeItem(k)); true");
  try {
    const q = (e) => p.ev(e);
    const click = (sel) => q(`(function(){var a=document.querySelector(${JSON.stringify(sel)});if(!a)return false;a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0}));return true})()`);
    const favList = () => q("Array.from(document.querySelectorAll('#fav-list li')).map(li => li.textContent.trim())");
    const starPressed = (path) => q(`(document.querySelector('#tree .fav-btn[data-fav=${JSON.stringify(path)}]')||{getAttribute:()=>null}).getAttribute('aria-pressed')`);
    const r = {};
    await p.goto('/'); await p.ready();
    await clearFavs();
    await p.goto('/?file=README.md'); await p.ready();
    r.emptyHidden = await q("document.getElementById('favorites').hidden");
    // star a file row and a folder summary: both stars sit inside the tree
    await click('#tree .file-row .fav-btn[data-fav="docs/code.md"]');
    await click('#tree details[data-dir="docs"] > summary .fav-btn');
    await waitFor(async () => (await starPressed('docs/code.md')) === 'true', 3000, 50);
    r.stars = [await starPressed('docs/code.md'), await starPressed('docs')];
    r.listed = await favList();
    // a reload of the bare address keeps them, and the list is shown above the tree
    await p.goto('/'); await p.ready();
    await waitFor(async () => (await favList()).length === 2, 3000, 50);
    r.afterReload = await favList();
    r.shown = await q("!document.getElementById('favorites').hidden");
    // the folder entry reveals its folder in the tree; the file entry opens the file
    await q("(function(){var d=document.querySelector('#tree details[data-dir=\"docs\"]');if(d)d.open=false;return true})()");
    await click('#fav-list .fav-folder');
    await waitFor(async () => q("!!(document.querySelector('#tree details[data-dir=\"docs\"]')||{}).open"), 3000, 50);
    await click('#fav-list a[data-path="docs/code.md"]');
    await waitFor(async () => q("(document.querySelector('#tabs .tab.active')||{dataset:{}}).dataset.path === 'docs/code.md'"), 3000, 50);
    r.opened = await q("(document.querySelector('#tabs .tab.active')||{dataset:{}}).dataset.path");
    // unstarring from the list removes the entry and un-presses the tree star
    await click('#fav-list .fav-btn[data-fav="docs/code.md"]');
    await waitFor(async () => (await favList()).length === 1, 3000, 50);
    r.afterUnstar = await favList();
    r.treeStar = await starPressed('docs/code.md');
    const ok = r.emptyHidden === true && r.stars[0] === 'true' && r.stars[1] === 'true' && r.listed.length === 2
      && r.afterReload.length === 2 && r.shown === true && r.opened === 'docs/code.md'
      && r.afterUnstar.length === 1 && r.afterUnstar[0].indexOf('docs') === 0 && r.treeStar === 'false';
    return [ok, JSON.stringify(r)];
  } finally { await clearFavs().catch(() => {}); await p.close(); }
};

// ---- AC-99: open tabs and the active file are remembered per root in localStorage
checks['AC-99'] = async (cdp) => {
  const p = await openPage(cdp, null);
  const clearTabs = () => p.ev("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true");
  try {
    const q = (e) => p.ev(e);
    const tabs = () => q("Array.from(document.querySelectorAll('#tabs .tab')).map(function(t){return (t.classList.contains('active')?'*':'')+t.dataset.path})");
    const activePath = () => q("(document.querySelector('#tabs .tab.active')||{dataset:{}}).dataset.path || null");
    const r = {};
    await p.goto('/'); await p.ready(); // localStorage is only readable on the served origin
    await clearTabs();
    await p.goto('/?file=README.md'); await p.ready();
    // a command-click opens docs/code.md in a tab of its own, so two tabs with the second active
    await q("document.querySelector('#tree a[data-path=\"docs/code.md\"]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,ctrlKey:true})); true");
    await waitFor(async () => (await activePath()) === 'docs/code.md', 5000, 50);
    r.before = await tabs();
    // a bare address (a restart) reopens the active file with both tabs
    await p.goto('/'); await p.ready();
    const restored = await waitFor(async () => (await activePath()) === 'docs/code.md', 5000, 50);
    r.after = await tabs();
    r.location = await q("location.pathname + location.search");
    r.stored = await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).length");
    const ok = !!restored && r.before.length === 2 && r.after.length === 2 && r.after.includes('*docs/code.md') && r.after.includes('README.md') && r.stored === 1;
    return [ok, JSON.stringify(r)];
  } finally { await clearTabs().catch(() => {}); await p.close(); }
};

checks['AC-93'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/code.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#fileinfo .fi-vscode')"), 5000, 50);
    const href = String(await q("document.querySelector('#fileinfo .fi-vscode').getAttribute('href')"));
    const label = await q("document.querySelector('#fileinfo .fi-vscode').textContent");
    const path = decodeURIComponent(href.replace(/^vscode:\/\/file/, ''));
    const ok = /^vscode:\/\/file\//.test(href) && path.startsWith('/') && path.endsWith('/docs/code.md') && label === 'Open in VS Code';
    return [ok, JSON.stringify({ label, tail: path.slice(-24) })];
  } finally { await p.close(); }
};

// ---- AC-95: images and PDF files are listed with badges and shown directly (PRD 7.3, 7.4)
checks['AC-95'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    const tree = await q("[...document.querySelectorAll('#tree a[data-path]')].filter(a => /pic\\.png$|doc\\.pdf$/.test(a.dataset.path)).map(a => ({ p: a.dataset.path, badge: (a.querySelector('.badge') || {}).title }))");
    await p.goto('/?file=docs/pic.png'); await p.ready();
    await waitFor(() => p.ev("(function () { var i = document.querySelector('#preview img.media-image'); return !!i && i.complete && i.naturalWidth > 0; })()"), 5000, 50);
    const img = await q("(function () { var i = document.querySelector('#preview img.media-image'); return { w: i.naturalWidth, src: i.getAttribute('src').split('?')[0] }; })()");
    await p.goto('/?file=docs/doc.pdf'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview iframe.pdf-frame')"), 5000, 50);
    const pdf = await q("(function () { var f = document.querySelector('#preview iframe.pdf-frame'); return { src: f.getAttribute('src'), wide: document.getElementById('preview').classList.contains('wide') }; })()");
    await waitFor(() => p.ev("!document.getElementById('fileinfo').hidden"), 5000, 50);
    const info = await q("!document.getElementById('fileinfo').hidden");
    const ok = tree.some(t => t.p === 'docs/pic.png' && t.badge === 'Image') && tree.some(t => t.p === 'docs/doc.pdf' && t.badge === 'PDF')
      && img.w === 1 && img.src === '/files/docs/pic.png'
      && pdf.src === '/files/docs/doc.pdf' && pdf.wide && info;
    return [ok, JSON.stringify({ tree, img, pdf, info })];
  } finally { await p.close(); }
};

// ---- AC-98: JSON and YAML open as text in the preview, highlighted, with JSON and YAML badges (PRD 7.4)
checks['AC-98'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    const tree = await q("[...document.querySelectorAll('#tree a[data-path]')].filter(a => /data\\.json$|config\\.yaml$/.test(a.dataset.path)).map(a => ({ p: a.dataset.path, badge: (a.querySelector('.badge') || {}).title }))");
    await p.goto('/?file=docs/data.json'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('.json-bar button[data-mode=tree]')"), 5000, 50);
    await q("document.querySelector('.json-bar button[data-mode=text]').click(); true"); // the text view (the tree is the default)
    await waitFor(() => p.ev("!!document.querySelector('#preview pre.text-preview code')"), 5000, 50);
    const json = await q("(function () { var c = document.querySelector('#preview pre.text-preview code'); return { text: c.textContent, highlighted: c.querySelectorAll('span').length > 0, cls: c.className }; })()");
    await p.goto('/?file=docs/config.yaml'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview pre.text-preview code')"), 5000, 50);
    const yaml = await q("(function () { var c = document.querySelector('#preview pre.text-preview code'); return { text: c.textContent, highlighted: c.querySelectorAll('span').length > 0 }; })()");
    const ok = tree.some(t => t.p === 'docs/data.json' && t.badge === 'JSON') && tree.some(t => t.p === 'docs/config.yaml' && t.badge === 'YAML')
      && json.text.indexOf('"name": "fixture"') !== -1 && json.highlighted && json.cls.indexOf('language-json') !== -1
      && yaml.text.indexOf('port: 4747') !== -1 && yaml.highlighted;
    return [ok, JSON.stringify({ tree, json: { highlighted: json.highlighted, cls: json.cls }, yaml: { highlighted: yaml.highlighted } })];
  } finally { await p.close(); }
};

// ---- AC-104: a CSV file opens as a read-only table: column letters, row numbers, a sticky header, numbers
// right-aligned, rainbow column tints, and the cell text is literal (a <b> tag stays text) (PRD 7.4)
checks['AC-104'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/table.csv'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview table.csv-table')"), 5000, 50);
    const t = await q(`(function () {
      var table = document.querySelector('#preview table.csv-table');
      var letters = [...table.querySelectorAll('tr.csv-letters th')].map(function (th) { return th.textContent; });
      var head = [...table.querySelectorAll('tr.csv-head th')].map(function (th) { return th.textContent; });
      var rows = [...table.querySelectorAll('tbody tr')].map(function (tr) { return [...tr.children].map(function (c) { return c.textContent; }); });
      var num = table.querySelector('tbody td.num');
      var stickyHead = getComputedStyle(table.querySelector('tr.csv-letters th')).position === 'sticky'
        && getComputedStyle(table.querySelector('tr.csv-head th')).position === 'sticky';
      var bodyRowNumTop = getComputedStyle(table.querySelector('tbody th')).top;
      var tintClass = (table.querySelector('tbody td').className.match(/^rb\\d/) || [''])[0];
      return {
        letters: letters, head: head, rows: rows,
        numRight: !!num && getComputedStyle(num).textAlign === 'right',
        stickyHead: stickyHead, bodyRowNumTop: bodyRowNumTop,
        tint: tintClass, rawPre: !!document.querySelector('#preview pre'),
        fillsWidth: Math.abs(table.getBoundingClientRect().width - table.parentElement.clientWidth) < 3,
        injected: !!table.querySelector('b'), bold: rows.length > 0 && rows[0][3] === '<b>bold</b>',
      };
    })()`);
    const ok = t.letters.join('|') === '|A|B|C'
      && t.head.join('|') === '1|name|qty|note'
      && t.rows.length === 2
      && t.rows[0].join('|') === '2|widget|3|<b>bold</b>'
      && t.rows[1].join('|') === '3|a, b|4|plain'
      && t.numRight && t.stickyHead && t.bodyRowNumTop !== '0px' && t.tint !== ''
      && t.fillsWidth && !t.rawPre && !t.injected && t.bold;
    return [ok, JSON.stringify(t)];
  } finally { await p.close(); }
};

// ---- AC-105: a wide CSV fills the right panel (width and height); the table is wider than the frame and
// scrolls inside it, and the header rows stay put (PRD 7.4)
checks['AC-105'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/wide.csv'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview table.csv-table')"), 5000, 50);
    const t = await q(`(function () {
      var wrap = document.querySelector('#preview .csv-wrap');
      var table = wrap.querySelector('table');
      var preview = document.querySelector('#preview').getBoundingClientRect();
      var frame = wrap.getBoundingClientRect();
      var headBefore = wrap.querySelector('tr.csv-letters th').getBoundingClientRect().top;
      wrap.scrollTop = 200;
      var headAfter = wrap.querySelector('tr.csv-letters th').getBoundingClientRect().top;
      return {
        previewWidth: preview.width, frameWidth: frame.width, frameBottom: frame.bottom, viewport: window.innerHeight,
        frameHeight: frame.height, tableWider: table.getBoundingClientRect().width > wrap.clientWidth,
        scrollsX: wrap.scrollWidth > wrap.clientWidth, scrollsY: wrap.scrollHeight > wrap.clientHeight,
        letterRowStuck: Math.abs(headAfter - (frame.top + 1)) < 2, letters: table.querySelectorAll('tr.csv-letters th').length,
        headBefore: headBefore, headAfter: headAfter, frameTop: frame.top, scrollTop: wrap.scrollTop,
        // the copy toggle is in the tab bar, above the frame; the outline toggle (#outline-wrap) is hidden for a CSV
        toolsOverlap: (function () {
          var boxes = [document.querySelector('#copy-wrap'), document.querySelector('#outline-wrap')]
            .filter(function (el) { return el && !el.hidden; })
            .map(function (el) { return el.getBoundingClientRect(); });
          return boxes.some(function (r) { return r.width > 0 && r.left < frame.right && r.right > frame.left && r.top < frame.bottom && r.bottom > frame.top; });
        })(),
      };
    })()`);
    // the view keeps 12 px of padding on each side, plus the frame border
    const ok = t.frameWidth >= t.previewWidth - 40
      && t.frameBottom >= t.viewport - 60 && t.frameHeight >= 200
      && t.tableWider && t.scrollsX && t.scrollsY && t.letterRowStuck && t.letters === 17 && !t.toolsOverlap;
    return [ok, JSON.stringify(t)];
  } finally { await p.close(); }
};

// ---- AC-90: every code block has a copy button; it copies the code and not the button's text
checks['AC-90'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/code.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview pre .code-copy').length >= 1"), 5000, 50);
    const before = await q("(function(){var pre=document.querySelector('#preview pre');return {n:document.querySelectorAll('#preview pre .code-copy').length,code:(pre.querySelector('code')||pre).textContent}})()");
    await q("window.__copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: function (t) { window.__copied.push(t); return Promise.resolve(); } }, configurable: true }); true");
    await q("document.querySelector('#preview pre .code-copy').click()");
    await waitFor(() => p.ev("document.querySelector('#preview pre .code-copy').classList.contains('copied')"), 3000, 50);
    const after = await q("(function(){var pre=document.querySelector('#preview pre');return {code:(pre.querySelector('code')||pre).textContent,label:document.querySelector('#preview pre .code-copy').textContent,sent:window.__copied[0]||null}})()");
    await p.goto('/?file=docs/palette.md'); await p.ready();
    await waitFor(() => p.ev("document.querySelectorAll('#preview .mermaid svg').length >= 2"), 10000, 100);
    const onDiagrams = await q("document.querySelectorAll('#preview .mermaid .code-copy').length");
    const r = { buttons: before.n, codeKept: before.code === after.code, copied: after.label, sentIsCode: after.sent === before.code, onDiagrams };
    const ok = before.n >= 1 && r.codeKept && after.label === '\u2713' && r.sentIsCode && onDiagrams === 0;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-81: in-page tabs
checks['AC-81'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    // remembered tabs (AC-99) live in localStorage of the origin: start from none
    await p.goto('/'); await p.ready();
    await p.ev("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true");
    await p.goto('/?file=README.md'); await p.ready();
    const q = (e) => p.ev(e);
    const tabs = () => q("Array.from(document.querySelectorAll('#tabs .tab')).map(function(t){return (t.classList.contains('active')?'*':'')+t.dataset.path})");
    const h1 = () => q("(document.querySelector('#preview h1')||{}).textContent");
    const loc = () => q('location.search');
    const click = (sel, init) => q(`(function(){var a=document.querySelector(${JSON.stringify(sel)});a.dispatchEvent(new MouseEvent('click',Object.assign({bubbles:true,cancelable:true,button:0},${JSON.stringify(init || {})})));return true})()`);
    const settle = async (text) => { await waitFor(async () => (await h1()) === text, 5000, 50); await sleep(80); };
    const r = {};
    r.first = await tabs();
    r.barVisible = await q("!document.getElementById('tabs').hidden");
    // a plain click replaces the active tab
    await click('#tree a[data-path="docs/architecture.md"]'); await sleep(300);
    r.replace = await tabs();
    // a real command-click (modifiers: 4) opens a new tab
    const pt = await q("(function(){var a=document.querySelector('#tree a[data-path=\"docs/code.md\"]');var b=a.getBoundingClientRect();return {x:b.left+40,y:b.top+b.height/2}})()");
    await p.mouse('mousePressed', pt.x, pt.y, { modifiers: 4 }); await p.mouse('mouseReleased', pt.x, pt.y, { modifiers: 4 });
    await settle('Code sample');
    r.cmdClick = await tabs(); r.cmdUrl = await loc();
    // an open file is activated, not opened twice (ctrl-click)
    await click('#tree a[data-path="docs/architecture.md"]', { ctrlKey: true }); await sleep(300);
    r.reuse = await tabs();
    // a link inside the document, command-click: another tab
    await click('#tree a[data-path="docs/code.md"]'); await sleep(300);   // back to code.md (replaces architecture? no: activates the open tab)
    await click('#preview a[data-internal="docs/api.md"]', { metaKey: true }); await sleep(400);
    r.docLink = await tabs();
    // scroll position is kept per tab
    await click('#tree a[data-path="docs/outline.md"]', { metaKey: true }); await settle('Outline page');
    await q("document.getElementById('main').scrollTop = 600; true");
    await sleep(100);
    await q("document.querySelector('#tabs .tab[data-path=\"docs/code.md\"]').click(); true"); await settle('Code sample');
    const switched = await loc();
    await q("document.querySelector('#tabs .tab[data-path=\"docs/outline.md\"]').click(); true"); await settle('Outline page');
    await sleep(200);
    r.scrollBack = await q("Math.round(document.getElementById('main').scrollTop)");
    r.switched = switched;
    // a reload keeps the tab list (sessionStorage) and shows the file in the address
    const before = await tabs();
    await p.goto('/?file=docs/code.md'); await p.ready(); await sleep(300);
    r.reload = await tabs(); r.beforeReload = before.map((x) => x.replace('*', ''));
    // close: the x button, then a middle click, then the rest
    const n0 = (await tabs()).length;
    await q("document.querySelector('#tabs .tab:not(.active) .tab-close').click(); true"); await sleep(200);
    r.closeX = (await tabs()).length === n0 - 1;
    await q("(function(){var t=document.querySelector('#tabs .tab.active');t.dispatchEvent(new MouseEvent('auxclick',{bubbles:true,cancelable:true,button:1}));return true})()"); await sleep(400);
    r.closeMiddle = await tabs();
    while ((await tabs()).length) { await q("document.querySelector('#tabs .tab .tab-close').click(); true"); await sleep(250); }
    r.emptyUrl = await loc();
    r.emptyText = await q("(document.querySelector('#preview .state')||{}).textContent");
    r.emptyBar = await q("document.getElementById('tabs').hidden");
    // duplicate file names get a folder in the label
    await p.goto('/?file=docs/subdir/rel.md'); await p.ready();
    await q("(function(){var a=document.querySelector('#tree a[data-path=\"README.md\"]');a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,metaKey:true}));return true})()"); await sleep(300);
    r.labels = await q("Array.from(document.querySelectorAll('#tabs .tab-name')).map(function(n){return n.textContent})");
    const ok = r.first.length === 1 && r.first[0] === '*README.md' && r.barVisible === true
      && JSON.stringify(r.replace) === '["*docs/architecture.md"]'
      && JSON.stringify(r.cmdClick) === '["docs/architecture.md","*docs/code.md"]' && r.cmdUrl === '?file=docs/code.md'
      && JSON.stringify(r.reuse) === '["*docs/architecture.md","docs/code.md"]'
      && r.docLink.length === 3 && r.docLink[2] === '*docs/api.md'
      && r.switched === '?file=docs/code.md' && r.scrollBack >= 590 && r.scrollBack <= 610
      && r.reload.length === r.beforeReload.length && r.reload.filter((x) => x.startsWith('*')).join() === '*docs/code.md'
      && r.closeX === true && r.closeMiddle.length === r.reload.length - 2
      && r.emptyUrl === '' && /Select a file/.test(r.emptyText) && r.emptyBar === true
      && r.labels.includes('rel.md') && r.labels.includes('README.md');
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-82: keyboard shortcuts
checks['AC-82'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready(); // a bare address reopens remembered tabs (AC-99): start from none
    await q("Object.keys(localStorage).filter(k => k.indexOf('docs-browser.tabs.') === 0).forEach(k => localStorage.removeItem(k)); true");
    await p.media('light');
    await p.goto('/?file=docs/outline.md'); await p.ready();
    await q("window.__copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: function (t) { window.__copied.push(t); return Promise.resolve(); } }, configurable: true }); true");
    const r = {};
    const focused = () => q("document.activeElement && document.activeElement.id");
    const top = () => q("Math.round(document.getElementById('main').scrollTop)");
    await q("document.activeElement && document.activeElement.blur(); true");
    await p.key('/', 'Slash', 191); r.slash = await focused();
    await q("document.activeElement.blur(); true");
    await p.key('k', 'KeyK', 75, 4); r.cmdK = await focused();                 // Command K opens quick open (AC-124)
    await p.key('Escape', 'Escape', 27); await sleep(50);
    await q("document.activeElement && document.activeElement.blur(); true");
    await p.key('k', 'KeyK', 75, 2); r.ctrlK = await focused();                // Control K
    await p.key('Escape', 'Escape', 27); await sleep(50);
    await q("document.activeElement && document.activeElement.blur(); true");
    await p.key('p', 'KeyP', 80); r.p = await focused();                       // p, for a browser that keeps Command K
    await p.key('Escape', 'Escape', 27); await sleep(50);
    await q("document.activeElement && document.activeElement.blur(); true");
    await p.key('/', 'Slash', 191); r.slash2 = await focused();               // / focuses the list's search
    // typing in the box does not trigger single keys
    const bg0 = await q("getComputedStyle(document.body).backgroundColor");
    await p.key('d', 'KeyD', 68);
    r.typingSafe = (await q("getComputedStyle(document.body).backgroundColor")) === bg0;
    await p.key('p', 'KeyP', 80); r.pInSearch = await q("document.getElementById('quick').hidden");
    await q("document.activeElement.blur(); true");
    // scrolling
    await p.key('j', 'KeyJ', 74); await sleep(80); r.j = await top();
    await p.key('j', 'KeyJ', 74); await sleep(80); r.j2 = await top();
    await p.key('k', 'KeyK', 75); await sleep(80); r.k = await top();
    await p.key('G', 'KeyG', 71, 8); await sleep(150);
    r.G = await q("(function(){var m=document.getElementById('main');return m.scrollTop+m.clientHeight>=m.scrollHeight-2})()");
    await p.key('g', 'KeyG', 71); await sleep(150); r.g = await top();
    // outline, theme, copy name
    await p.key('o', 'KeyO', 79); r.o1 = await q("document.getElementById('outline-toggle').getAttribute('aria-pressed')");
    await p.key('o', 'KeyO', 79); r.o2 = await q("document.getElementById('outline-toggle').getAttribute('aria-pressed')");
    await p.key('d', 'KeyD', 68); await sleep(100); r.dark = await q("getComputedStyle(document.body).backgroundColor");
    await p.key('d', 'KeyD', 68); await sleep(100); r.light = await q("getComputedStyle(document.body).backgroundColor");
    await p.key('c', 'KeyC', 67); await sleep(100); r.copied = await q("window.__copied");
    // tabs: [ ] and Alt+W
    await q("(function(){var a=document.querySelector('#tree a[data-path=\"docs/code.md\"]');a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,metaKey:true}));return true})()");
    await sleep(400);
    r.tabsNow = await q("Array.from(document.querySelectorAll('#tabs .tab')).map(function(t){return (t.classList.contains('active')?'*':'')+t.dataset.path})");
    await p.key('[', 'BracketLeft', 219); await sleep(400); r.prev = await q('location.search');
    await p.key(']', 'BracketRight', 221); await sleep(400); r.next = await q('location.search');
    await p.key('w', 'KeyW', 87, 1); await sleep(400);                        // Alt W closes the active tab
    r.afterClose = await q("({tabs:document.querySelectorAll('#tabs .tab').length,url:location.search})");
    // help dialog: ? opens it, keys are ignored while it is open, Escape closes it
    await p.key('?', 'Slash', 191, 8); await sleep(100);
    r.help = await q("({open:!document.getElementById('shortcuts').hidden,rows:document.querySelectorAll('#shortcuts-table tr').length})");
    const t0 = await top(); await p.key('j', 'KeyJ', 74); await sleep(80); r.ignoredWhileOpen = (await top()) === t0;
    await p.key('p', 'KeyP', 80); r.pIgnored = await q("document.getElementById('quick').hidden");
    await p.key('Escape', 'Escape', 27); await sleep(100); r.helpClosed = await q("document.getElementById('shortcuts').hidden");
    const ok = r.slash === 'search' && r.cmdK === 'quick-input' && r.ctrlK === 'quick-input' && r.p === 'quick-input'
      && r.typingSafe === true && r.pInSearch === true && r.pIgnored === true
      && r.j === 80 && r.j2 === 160 && r.k === 80 && r.G === true && r.g === 0
      && r.o1 === 'true' && r.o2 === 'false' && r.dark === 'rgb(40, 42, 54)' && r.light === 'rgb(255, 255, 255)'
      && r.copied.length === 1 && r.copied[0] === 'outline.md'
      && r.tabsNow.length === 2 && r.prev !== r.next && r.afterClose.tabs === 1
      && r.help.open === true && r.help.rows >= 9 && r.ignoredWhileOpen === true && r.helpClosed === true;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-83: sidebar layout: theme and settings at the bottom, scope switch inside the search box
checks['AC-83'] = async (cdp) => {
  const p = await openPage(cdp, '/?file=README.md');
  try {
    await p.ev("(function(){var a=document.querySelector('#tree a[data-path=\"docs/code.md\"]');a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,metaKey:true}));return true})()");
    await sleep(400);
    const tab = await p.ev("(function(){var act=document.querySelector('#tabs .tab.active'),idle=document.querySelector('#tabs .tab:not(.active)');var A=getComputedStyle(act),I=getComputedStyle(idle);return {actShadow:A.boxShadow,actBg:A.backgroundColor,actClose:getComputedStyle(act.querySelector('.tab-close')).visibility,idleShadow:I.boxShadow,idleBg:I.backgroundColor,idleClose:getComputedStyle(idle.querySelector('.tab-close')).visibility,idleColor:I.color,actColor:A.color}})()");
    const help = await p.ev("(function(){var b=document.getElementById('shortcuts-open'),f=document.getElementById('sidebar-footer'),th=document.getElementById('theme-toggle').getBoundingClientRect(),r=b.getBoundingClientRect(),sb=document.getElementById('sidebar').getBoundingClientRect();return {inFooter:f.contains(b),leftmost:r.right<=th.left,atLeft:Math.round(r.left-sb.left)<=12,atBottom:sb.bottom-r.bottom<=12,text:b.textContent}})()");
    await p.ev("document.getElementById('shortcuts-open').click(); true"); await sleep(100);
    const helpOpen = await p.ev("({open:!document.getElementById('shortcuts').hidden,rows:document.querySelectorAll('#shortcuts-table tr').length})");
    await p.key('Escape', 'Escape', 27); await sleep(100);
    const helpClosed = await p.ev("document.getElementById('shortcuts').hidden");
    const helpOk = help.inFooter && help.leftmost && help.atLeft && help.atBottom && help.text === '?' && helpOpen.open && helpOpen.rows >= 9 && helpClosed === true;
    const tabOk = /-2px/.test(tab.actShadow) && /inset/.test(tab.actShadow) && !/^rgb[^)]*\) 0px 2px/.test(tab.actShadow)
      && tab.idleShadow === 'none' && tab.actBg !== tab.idleBg && tab.actClose === 'visible' && tab.idleClose === 'hidden' && tab.idleColor !== tab.actColor;
    const r = await p.ev(`(function(){
      function R(sel){var b=document.querySelector(sel).getBoundingClientRect();return {l:Math.round(b.left),r:Math.round(b.right),t:Math.round(b.top),b:Math.round(b.bottom)}}
      var side=R('#sidebar'),foot=R('#sidebar-footer'),theme=R('#theme-toggle'),set=R('#settings-open'),input=R('#search'),sw=R('#mode-switch'),
          names=R('#mode-names'),cont=R('#mode-contents'),tree=R('#side-scroll'),row=R('#mode-row');
      return {side:side,foot:foot,theme:theme,set:set,input:input,sw:sw,names:names,cont:cont,tree:tree,
        inFooter:document.getElementById('sidebar-footer').contains(document.getElementById('theme-toggle'))&&document.getElementById('sidebar-footer').contains(document.getElementById('settings-open')),
        notInToolbar:!document.getElementById('toolbar').contains(document.getElementById('theme-toggle'))&&!document.getElementById('toolbar').contains(document.getElementById('settings-open')),
        switchInBox:document.getElementById('search-box').contains(document.getElementById('mode-switch')),
        pad:parseFloat(getComputedStyle(document.getElementById('search')).paddingRight),swW:sw.r-sw.l,
        listButtons:document.querySelectorAll('#mode-row button').length,
        namesInRow:!!document.querySelector('#mode-row #mode-names,#mode-row #mode-contents')}})()`);
    const ok = helpOk && tabOk && r.inFooter && r.notInToolbar && r.foot.b >= r.side.b - 12 && r.theme.t > r.tree.b - 2 && r.set.t > r.tree.b - 2
      && r.switchInBox && r.sw.l >= r.input.l && r.sw.r <= r.input.r && r.input.r - r.sw.r <= 8 && r.sw.t >= r.input.t && r.sw.b <= r.input.b
      && r.cont.r <= r.input.r && r.names.r <= r.cont.l + 1 && r.pad >= r.swW
      && r.listButtons === 3 && r.namesInRow === false;
    return [ok, JSON.stringify(Object.assign({ tab, help, helpOpen, helpClosed }, r))];
  } finally { await p.close(); }
};

// ---------------------------------------------------------------- run
// ---- AC-134: each changed line number of the Markdown margin takes the colour of its own state (PRD 7.4): in one
// paragraph, line 4 is staged (blue) and line 5 is not staged (green); the bar of the block is the block's state.
checks['AC-134'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/margin.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .edit-u[data-edit-lines]')"), 8000, 100);
    const r = await q(`(function () {
      var b = document.querySelector('#preview [data-edit-lines]');
      if (!b) return { found: false };
      return {
        found: true, cls: b.className, lines: b.dataset.editLines,
        runs: Array.prototype.map.call(b.querySelectorAll(':scope > .edit-margin > .edit-run'), function (r) {
          return { text: r.dataset.text, cls: r.className, color: getComputedStyle(r).color };
        })
      };
    })()`);
    const ok = r.found === true && /(^| )edit-u( |$)/.test(r.cls) && r.lines === '4\n5'
      && JSON.stringify(r.runs) === JSON.stringify([
        { text: '4', cls: 'edit-run edit-run-s', color: 'rgb(56, 139, 253)' },
        { text: '5', cls: 'edit-run edit-run-u', color: 'rgb(46, 160, 67)' },
      ]);
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-135: a file that is not in HEAD is new (PRD 7.4, 11): its blocks and text rows get the amber state n with
// the margin of their lines; the marks answer 200 with only n; an ignored file has no marks.
checks['AC-135'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/new.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .edit-n')"), 8000, 100);
    const md = await q(`(function () {
      return Array.prototype.map.call(document.querySelectorAll('#preview .edit-n'), function (el) {
        return {
          tag: el.tagName, bar: getComputedStyle(el, '::before').backgroundColor, title: el.dataset.editText,
          runs: Array.prototype.map.call(el.querySelectorAll(':scope > .edit-margin > .edit-run'), function (r) {
            return { text: r.dataset.text, color: getComputedStyle(r).color };
          })
        };
      });
    })()`);
    const amber = 'rgb(210, 153, 34)';
    const mdOk = md.length === 2 && md.every(function (b) { return b.bar === amber && b.title === 'New, not committed'; })
      && JSON.stringify(md.map(function (b) { return b.runs; })) === JSON.stringify([
        [{ text: '1', color: amber }], [{ text: '3', color: amber }],
      ]);
    await p.goto('/?file=repo-demo/new-events.jsonl'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('.text-preview .tl.edit-n')"), 8000, 100);
    const rows = await q("Array.prototype.map.call(document.querySelectorAll('.text-preview .tl'), function (r) { return r.className; })");
    const rowsOk = rows.length === 2 && rows.every(function (c) { return c.indexOf('edit-n') >= 0; });
    const api = await q("fetch('/api/marks?path=repo-demo/new.md').then(function (x) { return x.json().then(function (b) { return { status: x.status, states: b.states }; }); })");
    const ignored = await q("fetch('/api/marks?path=repo-demo/ignored.md').then(function (x) { return x.status })");
    const ok = mdOk && rowsOk && api.status === 200 && /^n+$/.test(api.states) && ignored === 404;
    return [ok, JSON.stringify({ md, rows, api, ignored })];
  } finally { await p.close(); }
};

// ---- AC-136: the margin numbers of changed blocks are not part of their text (PRD 7.4): the runs are empty and the
// number is in data-text (drawn by CSS), so a block's textContent, the selection, a heading and its outline have none.
checks['AC-136'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/blocks.md'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('#preview .edit-u[data-edit-lines]')"), 8000, 100);
    const r = await q(`(function () {
      var blocks = Array.prototype.map.call(document.querySelectorAll('#preview [data-edit-lines]'), function (el) {
        var runs = Array.prototype.slice.call(el.querySelectorAll(':scope > .edit-margin > .edit-run'));
        var clone = el.cloneNode(true);
        Array.prototype.forEach.call(clone.querySelectorAll('.edit-margin'), function (m) { m.remove(); });
        var selectText = function () {
          var rg = document.createRange(); rg.selectNodeContents(el);
          var sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg);
          var s = sel.toString(); sel.removeAllRanges(); return s;
        };
        var withMargin = selectText();
        var m = el.querySelector(':scope > .edit-margin');
        if (m) m.remove();
        var withoutMargin = selectText();
        if (m) el.appendChild(m);
        return {
          tag: el.tagName,
          runs: runs.length,
          runsEmpty: runs.length > 0 && runs.every(function (x) { return x.textContent === ''; }),
          numbers: runs.map(function (x) { return x.dataset.text; }).join(','),
          textClean: el.textContent === clone.textContent,
          selectedClean: withMargin === withoutMargin
        };
      });
      var h2 = document.querySelector('#preview h2');
      var outline = Array.prototype.map.call(document.querySelectorAll('#outline a, .outline a, [class*=outline] a'), function (a) { return a.textContent.trim(); });
      return { blocks: blocks, heading: h2 ? h2.textContent : null, outline: outline };
    })()`);
    const ok = r.blocks.length === 6 && r.blocks.every(function (b) { return b.runs === 1 && b.runsEmpty && b.numbers && b.textClean && b.selectedClean; })
      && r.heading === 'LAST' && r.outline.indexOf('LAST') >= 0;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-138: an open file is re-rendered when the git state changes (PRD 8.3): staging a changed file turns its
// bar from not staged (green) into staged (blue) without a reload.
checks['AC-138'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=repo-demo/live.md'); await p.ready();
    const before = await waitFor(() => p.ev("!!document.querySelector('#preview .edit-u')"), 8000, 100);
    execFileSync('git', ['-C', fx('repo-demo'), 'add', 'live.md']);
    const after = await waitFor(() => p.ev("!!document.querySelector('#preview .edit-s') && !document.querySelector('#preview .edit-u')"), 4000, 100);
    const reloads = await q("performance.getEntriesByType('navigation').length");
    return [before === true && after === true && reloads === 1, JSON.stringify({ before, after, reloads })];
  } finally { await p.close(); }
};

// ---- AC-141, AC-142, AC-143: a git change must not redraw the open file (PRD 8.4). The recording notes the scroll
// position and the height of the page on every frame; a page that is replaced and shrinks (its Mermaid blocks)
// shows up as a lower scrollHeight and a moved scrollTop.
const REC_START = `(function () {
  var main = document.getElementById('main');
  window.__rec = []; window.__recOn = true;
  (function tick() { if (!window.__recOn) return; window.__rec.push([main.scrollTop, main.scrollHeight]); requestAnimationFrame(tick); })();
  return true;
})()`;
const REC_STOP = `(function () {
  window.__recOn = false;
  var r = window.__rec, tops = r.map(function (x) { return x[0]; }), hs = r.map(function (x) { return x[1]; });
  return { frames: r.length, firstTop: tops[0], minTop: Math.min.apply(null, tops), maxTop: Math.max.apply(null, tops),
           firstH: hs[0], minH: Math.min.apply(null, hs) };
})()`;
const gitRefPair = async () => {
  execFileSync('git', ['-C', fx('repo-demo'), 'update-ref', 'refs/heads/flick-test', 'HEAD']);
  await sleep(1500);
  execFileSync('git', ['-C', fx('repo-demo'), 'update-ref', '-d', 'refs/heads/flick-test']);
  await sleep(1500);
};
const openLongMermaid = async (p) => {
  await p.goto('/?file=repo-demo/long-mermaid.md'); await p.ready();
  await waitFor(() => p.ev("document.querySelectorAll('#preview .mermaid svg').length >= 4"), 15000, 100);
  await p.ev("(function(){ var m = document.getElementById('main'); m.scrollTop = m.scrollHeight - m.clientHeight - 200; window.__h1 = document.querySelector('#preview h1'); return true; })()");
  await sleep(500);
};

checks['AC-141'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    await openLongMermaid(p);
    await p.ev(REC_START);
    await gitRefPair();
    const r = await p.ev(REC_STOP);
    const same = await p.ev("window.__h1 === document.querySelector('#preview h1') && document.body.contains(window.__h1)");
    const ok = same === true && r.frames > 20 && r.minH === r.firstH && r.minTop === r.firstTop && r.maxTop === r.firstTop;
    return [ok, JSON.stringify({ same, ...r })];
  } finally { await p.close(); }
};

checks['AC-142'] = async (cdp) => {
  const file = fx('repo-demo/long-mermaid.md');
  const original = readFileSync(file, 'utf8');
  const p = await openPage(cdp, null);
  try {
    await openLongMermaid(p);
    await p.ev(REC_START);
    writeFileSync(file, original + '\nAC142 NEW LINE\n');
    await sleep(2500);
    const r = await p.ev(REC_STOP);
    const shown = await p.ev("document.getElementById('preview').textContent.indexOf('AC142 NEW LINE') >= 0");
    const minHeight = await p.ev("document.getElementById('preview').style.minHeight");
    const replaced = await p.ev("window.__h1 !== document.querySelector('#preview h1')");
    const ok = shown === true && replaced === true && minHeight === '' && r.frames > 20
      && r.minH >= r.firstH - 2 && r.minTop === r.firstTop && r.maxTop === r.firstTop;
    return [ok, JSON.stringify({ shown, replaced, minHeight, ...r })];
  } finally { writeFileSync(file, original); await p.close(); }
};

checks['AC-143'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    await p.goto('/?file=repo-demo/page.html'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('iframe.html-frame')"), 8000, 50);
    await p.ev("window.__frame = document.querySelector('iframe.html-frame'); window.__loads = 0; window.__frame.addEventListener('load', function () { window.__loads++; }); true");
    await gitRefPair();
    const r = await p.ev("({ same: window.__frame === document.querySelector('iframe.html-frame') && document.body.contains(window.__frame), loads: window.__loads })");
    return [r.same === true && r.loads === 0, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-144: an HTML preview keeps its scroll position when it is reloaded (PRD 8.4). The frame has an opaque
// origin, so the page itself reports and restores it, with a script the server adds for the viewer's frame only.
checks['AC-144'] = async (cdp) => {
  const rel = 'repo-demo/page.html';
  const p = await openPage(cdp, null);
  try {
    await p.goto('/?file=' + rel); await p.ready();
    const child = async (e) => { try { return await p.childEval(e); } catch (x) { return null; } }; // null while it reloads
    const has = (mark) => waitFor(() => child(`document.readyState === 'complete' && document.body.textContent.includes('${mark}')`), 5000, 25);
    const filled = () => waitFor(() => child("!!document.querySelector('#box p')"), 5000, 25);
    const r = {};
    await has('row 119');
    await child('window.scrollTo(0, 3000); true'); await sleep(200);
    const inner = "<!doctype html><style>html{scroll-behavior:smooth}body{margin:0}#box{height:300px;overflow:auto}</style><div><div id='box'></div></div>"
      + "<script>window.got=[];addEventListener('message',function(e){got.push(1)});setTimeout(function(){document.getElementById('box').innerHTML='<p style=\"height:5000px\">late</p>'},400)</script>";
    await withEdit(rel, (c) => c + '<p>MARK-A</p>', async () => {
      r.shownA = !!(await has('MARK-A')); await sleep(300);
      r.page = await child('Math.round(scrollY)');
      // an asset change reloads it too
      await child('window.__old = true; window.scrollTo(0, 2000); true'); await sleep(200);
      await withEdit('docs/style.css', (c) => c + '\n/* live-144 */\n', async () => {
        r.assetReload = !!(await waitFor(() => child("!window.__old && document.readyState === 'complete'"), 5000, 25)); await sleep(300);
        r.asset = await child('Math.round(scrollY)');
      });
      await sleep(600);
      // a page that scrolls inside an element and fills it late, saved by removing and writing the file
      ops.write(fx(rel), inner); await filled(); await sleep(200);
      await child("window.dispatchEvent(new WheelEvent('wheel')); document.getElementById('box').scrollTop = 1500; true"); // the reader scrolls: restoring ends await sleep(200);
      ops.remove(fx(rel));
      await waitFor(() => p.ev("document.getElementById('preview').textContent.includes('no longer exists')"), 5000, 25);
      ops.write(fx(rel), inner + '<p>MARK-B</p>');
      r.shownB = !!(await has('MARK-B')); await filled(); await sleep(300);
      r.box = await child("Math.round(document.getElementById('box').scrollTop)");
      r.scripts = await child('document.scripts.length'); r.pageMessages = await child('got.length');
      // outside the viewer's frame the file is served as it is
      const direct = await fetch(BASE + '/files/' + rel);
      r.direct = (await direct.text()) === inner + '<p>MARK-B</p>';
      // leaving the file and coming back starts at the top
      await child("document.getElementById('box').scrollTop = 700; true"); await sleep(200);
      await p.ev("document.querySelector('#tree a[data-path=\"README.md\"]').click(); true"); await sleep(500);
      await p.ev('history.back(); true'); await filled(); await sleep(500);
      r.again = await child("Math.round(document.getElementById('box').scrollTop)");
    });
    await sleep(1000); // the event of putting the file back must not reach the next check (AC-143 counts reloads)
    const ok = r.shownA && r.page === 3000 && r.assetReload && r.asset === 2000 && r.shownB && r.box === 1500
      && r.scripts === 1 && r.pageMessages === 0 && r.direct === true && r.again === 0;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-146: the viewer's shortcuts work while the focus is inside an HTML preview (PRD 7.5). The frame gets the
// keys then, so its script passes on the ones that the page itself does not use.
checks['AC-146'] = async (cdp) => {
  const rel = 'repo-demo/page.html';
  const p = await openPage(cdp, null);
  try {
    const r = {};
    const page = "<!doctype html><p id='top'>MARK-146</p><input id='field'><div id='box' style='height:200px;overflow:auto'><p style='height:1000px'>inner</p></div><div style='height:3000px'></div>"
      + "<script>addEventListener('load',function(){addEventListener('keydown',function(e){if(e.key==='d')e.preventDefault()})});</script>";
    await withEdit(rel, () => page, async () => {
      await p.goto('/?file=' + rel); await p.ready();
      await waitFor(() => p.childEval("document.readyState === 'complete' && !!document.getElementById('field')").catch(() => null), 5000, 25);
      const box = await p.ev("(function () { var b = document.querySelector('iframe.html-frame').getBoundingClientRect(); return [b.left, b.top]; })()");
      const click = async (sel) => {
        let inside = null;
        for (let i = 0; i < 5 && !inside; i++) { // a click just after the load can come before the frame takes input
          const at = await p.childEval(`(function () { var b = document.querySelector('${sel}').getBoundingClientRect(); return [b.left + 5, b.top + 5]; })()`);
          await p.mouse('mousePressed', box[0] + at[0], box[1] + at[1]); await p.mouse('mouseReleased', box[0] + at[0], box[1] + at[1]);
          inside = await waitFor(() => p.childEval('document.hasFocus()'), 500, 25);
        }
        await sleep(300); // the browser sends the keys to the frame a moment after the focus is there
        return inside;
      };
      const quick = () => p.ev("!document.getElementById('quick').hidden && document.activeElement === document.getElementById('quick-input')");
      const press = async (...k) => { await p.key(...k); await sleep(150); };
      const opens = async (...k) => {
        await press(...k);
        const open = await quick();
        if (open) await press('Escape', 'Escape', 27);
        return open && !(await quick()) && await p.ev("document.activeElement === document.querySelector('iframe.html-frame')");
      };
      const dark = () => p.ev("getComputedStyle(document.body).backgroundColor");
      r.focused = !!(await click('#top'));
      r.cmdK = await opens('k', 'KeyK', 75, 4);
      r.ctrlK = await opens('k', 'KeyK', 75, 2);
      r.p = await opens('p', 'KeyP', 80, 0, 'p'); // the focus went back to the frame each time
      await press('?', 'Slash', 191, 8, '?');
      r.help = await p.ev("!document.getElementById('shortcuts').hidden");
      await press('Escape', 'Escape', 27);
      await click('#top');
      const before = await dark(); await press('d', 'KeyD', 68, 0, 'd');
      r.pageKeyWins = (await dark()) === before; // the page uses `d` itself
      // the page scrolls itself; after a click in an element that scrolls, that element does
      const scrolled = async (get) => {
        const seen = [];
        for (const k of [['j', 'KeyJ', 74, 0, 'j'], ['j', 'KeyJ', 74, 0, 'j'], ['k', 'KeyK', 75, 0, 'k'], ['G', 'KeyG', 71, 8, 'G'], ['g', 'KeyG', 71, 0, 'g']]) {
          await press(...k); seen.push(await p.childEval(get));
        }
        return seen.join();
      };
      const pos = (el) => `(function () { var e = ${el}, y = Math.round(e.scrollTop); return y > 160 && Math.abs(e.scrollHeight - e.clientHeight - y) <= 1 ? 'end' : y; })()`;
      r.scroll = await scrolled(pos('document.scrollingElement'));
      await click('#box'); r.boxScroll = await scrolled(pos("document.getElementById('box')"));
      r.pageStays = await p.childEval('scrollY');
      await click('#field');
      await press('j', 'KeyJ', 74, 0, 'j'); await press('p', 'KeyP', 80, 0, 'p');
      r.typed = await p.childEval("document.getElementById('field').value"); r.typingOpens = await quick();
      r.cmdKTyping = await opens('k', 'KeyK', 75, 4);
      await click('#top'); await press('/', 'Slash', 191, 0, '/');
      r.search = await p.ev("document.activeElement === document.getElementById('search')");
      // a key that the page sends while the reader is elsewhere does nothing
      await p.childEval("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true })); true"); await sleep(150);
      r.sentFromPage = await quick();
      await click('#top'); await press('w', 'KeyW', 87, 1);
      r.closed = await p.ev("document.querySelector('iframe.html-frame') === null");
    });
    await sleep(1000); // as in AC-144
    const ok = r.focused && r.cmdK && r.ctrlK && r.p && r.help && r.pageKeyWins && r.scroll === '80,160,80,end,0' && r.boxScroll === '80,160,80,end,0' && r.pageStays === 0 && r.typed === 'jp' && !r.typingOpens
      && r.cmdKTyping && r.search && !r.sentFromPage && r.closed;
    return [!!ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-145: every previewed type keeps the reader's place when the open file is drawn again (PRD 8.4): after an
// edit, a git event, and a save that removes the file and writes it again. A type that the tree lists must be in
// KEEP_PLACE (or stand for another one there), so a new type cannot be added without this check.
const tallPng = (shade) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const n = Buffer.alloc(4); n.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([n, body, crc]);
  };
  const h = 4000 + shade; // the height tells the versions apart
  const head = Buffer.alloc(13); head.writeUInt32BE(40, 0); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc(41 * h, 120))), chunk('IEND', Buffer.alloc(0))]);
};
const lines = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('\n') + '\n';
const MAIN = "document.getElementById('main')";
const hasText = (v) => `document.getElementById('preview').textContent.includes('version-${v}')`;
const KEEP_PLACE = {
  md: {
    make: (v) => `# version-${v}\n\n\`\`\`\n${'wide '.repeat(200)}\n\`\`\`\n\n` + lines(300, (i) => `line ${i}\n`),
    set: `${MAIN}.scrollTop = 1200; document.querySelector('#preview pre code').scrollLeft = 300; document.querySelector('#preview pre').scrollLeft = 300`,
    get: `[${MAIN}.scrollTop, Math.max(document.querySelector('#preview pre code').scrollLeft, document.querySelector('#preview pre').scrollLeft)]`,
    want: [1200, 300],
  },
  yaml: { make: (v) => `version: version-${v}\n` + lines(1500, (i) => `k${i}: v`), set: `${MAIN}.scrollTop = 1200`, get: `[${MAIN}.scrollTop]`, want: [1200], shown: () => 'true' },
  jsonl: { make: (v) => `{"v":"version-${v}"}\n` + lines(1500, (i) => `{"n":${i}}`), set: `${MAIN}.scrollTop = 1200`, get: `[${MAIN}.scrollTop]`, want: [1200], shown: () => 'true' },
  csv: {
    make: (v) => lines(1, () => Array.from({ length: 60 }, (_, i) => `column ${i}`).join(',')) + `version-${v}\n` + lines(500, (i) => Array.from({ length: 60 }, () => `v${i}`).join(',')),
    set: "var w = document.querySelector('.csv-wrap'); w.scrollTop = 1200; w.scrollLeft = 500",
    get: "[document.querySelector('.csv-wrap').scrollTop, document.querySelector('.csv-wrap').scrollLeft]", want: [1200, 500],
  },
  // The tree: opened nodes (one on the second page of children), a closed node with an open child, the search text.
  json: {
    make: (v) => JSON.stringify({ v: `version-${v}`, a: { b: { c: 1 } }, list: Array.from({ length: 450 }, (_, i) => ({ id: i })) }),
    set: `var r = document.querySelector('.jt > details'); var kid = (d, k) => Array.from(d.children).find((c) => c.jtKey === k);
      var a = kid(r, 'a'); a.jtFill(); kid(a, 'b').jtFill(); kid(a, 'b').open = true; a.open = false;
      var l = kid(r, 'list'); l.jtFill(); l.open = true; l.jtMore(); kid(l, '300').jtFill(); kid(l, '300').open = true;
      var f = document.querySelector('.json-find'); f.value = '449'; f.focus(); f.dispatchEvent(new Event('input'));
      await new Promise((ok) => setTimeout(ok, 400)); ${MAIN}.scrollTop = 1200`,
    get: `(function () { var r = document.querySelector('.jt > details'); var kid = (d, k) => Array.from(d.children).find((c) => c.jtKey === k) || { children: [] };
      return [${MAIN}.scrollTop, kid(r, 'a').open, kid(kid(r, 'a'), 'b').open, kid(r, 'list').open, kid(kid(r, 'list'), '300').open,
        document.querySelector('.json-find').value, document.querySelectorAll('.json-result').length]; })()`,
    want: [1200, false, true, true, true, '449', 1],
  },
  png: {
    make: tallPng, set: `${MAIN}.scrollTop = 1200`, get: `[${MAIN}.scrollTop]`, want: [1200],
    shown: (v) => `(document.querySelector('.media-image') || {}).naturalHeight === ${4000}+${v}`,
  },
  html: {
    make: (v) => `<!doctype html><p>version-${v}</p><div style="height:5000px"></div>`, frame: true,
    set: 'window.scrollTo(0, 1200)', get: '[Math.round(scrollY)]', want: [1200], shown: (v) => `document.body.textContent.includes('version-${v}')`,
  },
};
const SAME_VIEW = { markdown: 'md', yml: 'yaml', htm: 'html', jpg: 'png', jpeg: 'png', gif: 'png', webp: 'png', avif: 'png' };
const NO_PLACE = ['pdf']; // the browser's own PDF viewer does not tell its position (PRD 8.4)
async function keepPlaceRun(cdp, types, bad) {
  const file = (t) => `repo-demo/keep-place.${t}`;
  const pages = {};
  // An evaluation in a frame that is loaded again may never answer, so each one has a limit.
  const at = (t, e) => Promise.race([
    (KEEP_PLACE[t].frame ? pages[t].childEval(e) : pages[t].ev(e)).catch(() => null),
    sleep(2000).then(() => null),
  ]);
  // The limits are long for a busy computer: a wrong place stays wrong, so waiting longer hides nothing.
  const verify = (step, v) => Promise.all(types.map(async (t) => {
    const k = KEEP_PLACE[t];
    const shown = await waitFor(() => at(t, k.shown ? k.shown(v) : hasText(v)), 10000, 50);
    const right = await waitFor(async () => JSON.stringify(await at(t, k.get)) === JSON.stringify(k.want), 8000, 50);
    if (!shown || !right) bad.push(`${step} ${t}: ${shown ? '' : 'new text missing, '}${JSON.stringify(await at(t, k.get))} instead of ${JSON.stringify(k.want)}`);
  }));
  const place = () => Promise.all(types.map((t) => at(t, `(async function () { ${KEEP_PLACE[t].set}; return true; })()`)));
  try {
    types.forEach((t) => ops.write(fx(file(t)), KEEP_PLACE[t].make(0)));
    await sleep(700);
    await Promise.all(types.map(async (t) => { pages[t] = await openPage(cdp, '/?file=' + file(t)); }));
    await sleep(500);
    await place(); await sleep(300);
    await verify('before', 0);
    types.forEach((t) => ops.write(fx(file(t)), KEEP_PLACE[t].make(1)));
    await sleep(1200); await verify('edit', 1);
    await place(); await sleep(300);
    await gitRefPair(); await verify('git', 1);
    await place(); await sleep(300);
    types.forEach((t) => ops.remove(fx(file(t))));
    const gone = await Promise.all(types.map((t) => waitFor(() => pages[t].ev("document.getElementById('preview').textContent.includes('no longer exists')"), 5000, 50)));
    types.forEach((t, i) => { if (!gone[i]) bad.push(`removed ${t}: no message`); });
    types.forEach((t) => ops.write(fx(file(t)), KEEP_PLACE[t].make(2)));
    await sleep(1200); await verify('rewrite', 2);
    if (!pages.csv) return;
    // another file starts at the top: the place belongs to the file it was taken from
    await pages.csv.ev("document.querySelector('#tree a[data-path=\"README.md\"]').click(); true"); await sleep(400);
    await pages.csv.ev('history.back(); true');
    await waitFor(() => at('csv', "!!document.querySelector('.csv-wrap')"), 5000, 50); await sleep(300);
    const back = await at('csv', KEEP_PLACE.csv.get);
    if (JSON.stringify(back) !== '[0,0]') bad.push('back csv: ' + JSON.stringify(back));
  } finally {
    await Promise.all(Object.values(pages).map((p) => p.close()));
    types.forEach((t) => ops.remove(fx(file(t))));
    await sleep(1000); // the events of these files must not reach the next check
  }
}
checks['AC-145'] = async (cdp) => {
  const listed = readFileSync(new URL('../src/resolve.rs', import.meta.url), 'utf8').match(/LISTED_EXTENSIONS[^=]*= &\[([^\]]*)\]/)[1].match(/\w+/g);
  const missing = listed.filter((x) => !KEEP_PLACE[SAME_VIEW[x] || x] && !NO_PLACE.includes(x));
  const bad = [];
  // Each page holds one connection for its events and a browser opens six to a server, so a few pages at a time.
  const all = Object.keys(KEEP_PLACE);
  for (let i = 0; i < all.length; i += 4) await keepPlaceRun(cdp, all.slice(i, i + 4), bad);
  return [missing.length === 0 && bad.length === 0, JSON.stringify({ types: all, missing, bad })];
};

// ---- AC-150: in a frame the file list goes when a file opens (PRD 7.3); the choice for the viewer alone stays.
checks['AC-150'] = async (cdp) => {
  if (!BIN) return [false, 'needs --bin'];
  const port = 4123, proc = spawn(BIN, [ROOT, '--port', String(port), '--no-open', '--allow-frame', 'http://127.0.0.1:4124'], { stdio: 'ignore' });
  let file = '';
  const web = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(`<script>heard = 0; addEventListener('message', (e) => { if (e.origin === 'http://127.0.0.1:${port}' && e.data.type === 'docs-browser-escape') heard++; })</script><iframe style="width:1100px;height:700px" src="http://127.0.0.1:${port}/${file}"></iframe>`); }).listen(4124, '127.0.0.1');
  const p = await openPage(cdp, null);
  try {
    await waitFor(() => fetch(`http://127.0.0.1:${port}/`).then(() => true).catch(() => null), 5000, 50);
    const child = (e) => p.childEval(e).catch(() => null);
    const load = async (base, at) => { await p.ev(`location.href = ${JSON.stringify(base + at)}; true`); await sleep(300); };
    const ready = () => waitFor(() => child("document.body && document.body.dataset.state === 'ready'"), 5000, 50);
    const state = () => child("[document.getElementById('sidebar').getBoundingClientRect().width > 0, decodeURIComponent(location.search), localStorage.getItem('docs-browser.sidebarHidden')].join()");
    const click = async (sel, more = '') => { await child(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0${more} })); true`); await sleep(300); };
    const row = '#sidebar a[data-path="README.md"]';
    const r = {};
    await load('http://127.0.0.1:4124', '/'); await ready(); r.start = await state();
    await click(row, ', metaKey: true'); r.newTab = await state();
    await click(row); r.opened = await state();
    await click('#sidebar-toggle'); r.back = await state();
    file = '?file=docs/outline.md';
    await load('http://127.0.0.1:4124', '/x'); await ready(); r.named = await state();
    // Escape: first for what is open in the viewer, then for the page around it.
    const press = async (key, code, vk, text) => { await p.key(key, code, vk, 0, text); await sleep(250); return p.ev('heard'); };
    const esc = () => press('Escape', 'Escape', 27);
    await p.mouse('mousePressed', 700, 400); await p.mouse('mouseReleased', 700, 400);
    await press('p', 'KeyP', 80, 'p'); r.escQuick = await esc();
    await press('f', 'KeyF', 70, 'f'); r.escFind = await esc();
    await child("document.getElementById('settings-open').click(); true"); r.escSettings = await esc();
    r.escFree = await esc();
    file = '?file=docs/flow.html';
    await load('http://127.0.0.1:4124', '/y'); await ready(); await sleep(500);
    await p.mouse('mousePressed', 700, 400); await p.mouse('mouseReleased', 700, 400); r.escHtml = await esc();
    await load(`http://127.0.0.1:${port}`, '/?file=docs/outline.md'); await p.ready();
    r.alone = await p.ev("document.getElementById('sidebar').getBoundingClientRect().width > 0");
    const ok = r.start === 'true,,' && r.newTab === 'true,?file=README.md,' && r.opened === 'false,?file=README.md,' && r.back === 'true,?file=README.md,'
      && r.named === 'false,?file=docs/outline.md,' && r.alone === true
      && r.escQuick === 0 && r.escFind === 0 && r.escSettings === 0 && r.escFree === 1 && r.escHtml === 1;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); web.close(); web.closeAllConnections(); proc.kill('SIGINT'); }
};

// ---- AC-147: the file list can be hidden and shown again (PRD 7.3): the button, `b`, `/`, inside an HTML preview too.
checks['AC-147'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    await p.goto('/?file=docs/outline.md'); await p.ready();
    await p.ev("localStorage.removeItem('docs-browser.sidebarHidden'); true");
    const state = () => p.ev(`(function () {
      var w = function (id) { return Math.round(document.getElementById(id).getBoundingClientRect().width); };
      var b = document.getElementById('sidebar-toggle');
      return [w('sidebar') > 0, w('resizer') > 0, w('content') === innerWidth, !!b && b.getAttribute('aria-expanded'), !!b && b.getBoundingClientRect().width > 0].join();
    })()`);
    const shown = 'true,true,false,true,true', hidden = 'false,false,true,false,true';
    const click = () => p.ev("(document.getElementById('sidebar-toggle') || document.body).click(); true");
    const press = async (...k) => { await p.key(...k); await sleep(150); };
    const b = () => press('b', 'KeyB', 66, 0, 'b');
    const r = {};
    r.start = await state();
    await click(); r.clicked = await state();
    await p.goto('/?file=docs/outline.md'); await p.ready(); r.reload = await state();
    await click(); r.again = await state();
    await b(); r.key = await state();
    await press('/', 'Slash', 191, 0, '/');
    r.slash = await state(); r.search = await p.ev("document.activeElement === document.getElementById('search')");
    await press('b', 'KeyB', 66, 0, 'b'); r.typed = await p.ev("document.getElementById('search').value"); r.typing = await state();
    await p.ev("var s = document.getElementById('search'); s.value = ''; s.dispatchEvent(new Event('input')); s.blur(); true");
    await b();
    await p.ev("document.getElementById('settings-open').click(); document.getElementById('settings-reset').click(); document.getElementById('settings-close').click(); document.activeElement.blur(); true");
    r.reset = await state();
    await p.goto('/?file=docs/flow.html'); await p.ready();
    await waitFor(() => p.childEval("document.readyState === 'complete'").catch(() => null), 5000, 25);
    await p.ev("document.querySelector('iframe.html-frame').focus(); true"); await sleep(400);
    await b(); r.frame = await state();
    await p.ev("localStorage.removeItem('docs-browser.sidebarHidden'); true");
    const ok = r.start === shown && r.clicked === hidden && r.reload === hidden && r.again === shown && r.key === hidden
      && r.slash === shown && r.search === true && r.typed === 'b' && r.typing === shown && r.reset === shown && r.frame === hidden;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

// ---- AC-148: find in the open document only (PRD 7.7): `f`, the count, Enter, a long text file, an HTML page.
checks['AC-148'] = async (cdp) => {
  const name = (t) => `repo-demo/find-needle.${t}`;
  const body = {
    md: '# Title\n\nfirst nee**dle** here\n\n' + lines(200, (i) => `filler ${i}\n`) + '\n```\nin code: NEEDLE\n```\n',
    yaml: lines(1500, (i) => (i === 4 || i === 1199 ? `k${i}: needle` : `k${i}: v`)),
    html: "<!doctype html><p>a needle</p><div style='height:3000px'></div><p>b <em>nee</em>dle</p><p style='display:none'>needle</p>",
    json: '{"a":"needle"}',
  };
  const p = await openPage(cdp, null);
  try {
    Object.keys(body).forEach((t) => ops.write(fx(name(t)), body[t]));
    await sleep(700);
    const r = {};
    const press = async (...k) => { await p.key(...k); await sleep(300); };
    const enter = (shift) => press('Enter', 'Enter', 13, shift ? 8 : 0, '\r');
    const type = async (v) => { await p.ev(`(function () { var i = document.getElementById('find-input'); if (i) { i.value = '${v}'; i.dispatchEvent(new Event('input')); } })()`); await sleep(400); };
    const count = () => p.ev("(document.getElementById('find-count') || {}).textContent");
    const marks = "['find', 'find-current'].map(function (n) { var h = CSS.highlights.get(n); return h ? h.size : 0; }).join()";
    const seen = "(function () { var h = CSS.highlights.get('find-current'); if (!h) return false; var x = Array.from(h)[0].getBoundingClientRect(); return x.height > 0 && x.top >= 0 && x.bottom <= innerHeight; })()";
    const open = async (t) => { await p.goto('/?file=' + name(t)); await p.ready(); await sleep(300); await press('f', 'KeyF', 70, 0, 'f'); };
    await open('md');
    r.opened = await p.ev("!!document.getElementById('find') && !document.getElementById('find').hidden && document.activeElement.id === 'find-input'");
    await type('needle');
    r.md = [await count(), await p.ev(marks), await p.ev(seen)].join(' ');
    await enter(); r.next = [await count(), await p.ev(seen)].join(' ');
    await enter(); r.wrap = await count();
    await enter(true); r.back = await count();
    ops.write(fx(name('md')), body.md + '\nlast needle\n'); await sleep(1500);
    r.live = [await count(), await p.ev(marks)].join(' ');
    await press('Escape', 'Escape', 27);
    r.closed = [await p.ev("document.getElementById('find').hidden"), await p.ev(marks)].join(' ');
    await open('yaml'); await type('needle');
    r.yaml = [await count(), await p.ev(seen)].join(' ');
    await enter(); await sleep(300); r.far = [await count(), await p.ev(seen), await p.ev("document.getElementById('main').scrollTop > 5000")].join(' ');
    await open('html'); await sleep(300); await type('needle');
    const child = (e) => p.childEval(e).catch(() => null);
    r.html = [await count(), await child(marks)].join(' ');
    await enter(); r.htmlNext = [await count(), await child('scrollY > 2000'), await child(seen)].join(' ');
    await press('Escape', 'Escape', 27); r.htmlClosed = await child(marks);
    await p.ev("document.querySelector('iframe.html-frame').focus(); true"); await sleep(400);
    await press('f', 'KeyF', 70, 0, 'f'); r.fromFrame = await p.ev("document.activeElement.id");
    await open('json');
    r.tree = await p.ev("document.activeElement.className + ' ' + document.getElementById('find').hidden");
    const want = { opened: true, md: '1 / 2 1,1 true', next: '2 / 2 true', wrap: '1 / 2', back: '2 / 2', live: '2 / 3 2,1', closed: 'true 0,0',
      yaml: '1 / 2 true', far: '2 / 2 true true', html: '1 / 2 1,1', htmlNext: '2 / 2 true true', htmlClosed: '0,0', fromFrame: 'find-input', tree: 'json-find true' };
    return [JSON.stringify(r) === JSON.stringify(want), JSON.stringify(r)];
  } finally {
    await p.close();
    Object.keys(body).forEach((t) => ops.remove(fx(name(t))));
    await sleep(1000);
  }
};

// ---- AC-139: the file tree marks each changed file with its git state (PRD 7.3, 11); a clean or ignored file has none.
checks['AC-139'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/'); await p.ready();
    // the states arrive after the tree: wait for the first mark, not just for the row
    await waitFor(() => p.ev("!!document.querySelector('#tree a[data-path=\"repo-demo/events.jsonl\"].git-u')"), 8000, 100);
    const r = await q(`(function () {
      var cls = function (path) {
        var a = document.querySelector('#tree a[data-path="' + path + '"]');
        if (!a) return 'MISSING';
        return Array.prototype.filter.call(a.classList, function (c) { return ['git-u', 'git-s', 'git-n'].indexOf(c) >= 0; }).join(' ');
      };
      return { events: cls('repo-demo/events.jsonl'), sheet: cls('repo-demo/sheet.csv'), bmd: cls('repo-demo/b.md'),
               amd: cls('repo-demo/a.md'), ignored: cls('repo-demo/ignored.md') };
    })()`);
    const api = await q("fetch('/api/status').then(function (x) { return x.json(); })");
    const ok = r.events === 'git-u' && r.sheet === 'git-s' && r.bmd === 'git-n' && r.amd === '' && r.ignored === ''
      && api['repo-demo/events.jsonl'] === 'u' && api['repo-demo/sheet.csv'] === 's' && api['repo-demo/b.md'] === 'n'
      && !('repo-demo/a.md' in api) && !('repo-demo/ignored.md' in api);
    return [ok, JSON.stringify({ ...r, api: { events: api['repo-demo/events.jsonl'], sheet: api['repo-demo/sheet.csv'], b: api['repo-demo/b.md'] } })];
  } finally { await p.close(); }
};

// ---- AC-140: a text preview's scroll position is exact (PRD 7.4): 25 px steps move the page by 25 px each; the
// browser's scroll anchoring must not jump it when the virtual window changes the spaces.
checks['AC-140'] = async (cdp) => {
  const p = await openPage(cdp, null);
  try {
    const q = (e) => p.ev(e);
    await p.goto('/?file=docs/long-wrap.yaml'); await p.ready();
    await waitFor(() => p.ev("!!document.querySelector('.text-preview .tl')"), 8000, 100);
    const r = await q(`(async function () {
      var main = document.getElementById('main');
      var frame = function () { return new Promise(function (res) { requestAnimationFrame(function () { setTimeout(res, 30); }); }); };
      main.scrollTop = 0; await frame();
      var seq = [];
      for (var i = 0; i < 60; i++) { main.scrollTop += 25; await frame(); seq.push(main.scrollTop); }
      var steps = []; for (var j = 1; j < seq.length; j++) steps.push(seq[j] - seq[j - 1]);
      var biggest = Math.max.apply(null, steps.map(Math.abs));
      return { final: seq[seq.length - 1], biggestStep: biggest };
    })()`);
    const ok = r.final === 1500 && r.biggestStep <= 26;
    return [ok, JSON.stringify(r)];
  } finally { await p.close(); }
};

const wanted = IDS.length ? IDS : Object.keys(checks);
const out = [];
let browser;
try {
  browser = await launchChrome();
  log('chrome up');
  for (const id of wanted) {
    if (!checks[id]) { out.push({ id, ok: false, note: 'no such browser check' }); continue; }
    try {
      const [ok, note] = await checks[id](browser.cdp);
      out.push({ id, ok, note });
    } catch (e) {
      out.push({ id, ok: false, note: 'exception: ' + e.message });
    }
    log(id, out[out.length - 1].ok);
  }
} catch (e) {
  for (const id of wanted) out.push({ id, ok: false, note: 'browser unavailable: ' + e.message });
} finally {
  if (browser) {
    browser.cdp.close(); browser.proc.kill();
    await sleep(200);
    try { rmSync(browser.dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}
console.log(JSON.stringify(out));
process.exit(0);
