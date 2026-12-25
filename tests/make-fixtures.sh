#!/usr/bin/env bash
# Builds tests/fixtures/site (PRD section 13.0). Safe to re-run: it recreates the tree.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
base="$here/fixtures"
site="$base/site"

rm -rf "$base"
mkdir -p "$site" "$base/site-evil"

# Outside-root sibling whose name shares the root's prefix.
printf '# secret\nOUTSIDE-ROOT\n' > "$base/site-evil/secret.md"
printf '# outside\n' > "$base/outside.md"

cd "$site"
mkdir -p docs/subdir docs/dir.md .git .hidden node_modules/pkg loop

cat > README.md <<'MD'
# Root README

See [architecture](docs/architecture.md) and [flow](docs/flow.html).

- [x] task done
- [ ] task open

| a | b |
|---|---|
| 1 | 2 |
MD

printf 'plain text note\n' > notes.txt
printf 'SECRET=1\n' > .env
printf '[core]\n\trepositoryformatversion = 0\n' > .git/config
printf '# Hidden note\n' > .hidden/note.md
printf '# pkg\n' > node_modules/pkg/index.md

cat > docs/architecture.md <<'MD'
# Architecture

```mermaid
flowchart LR
    Browser --> API
    API --> Database
```

![diagram](./diagram.svg)
MD

cat > docs/bad-mermaid.md <<'MD'
# Bad Mermaid Page

```mermaid
flowchart LR
    A --> --> B [[[
```
MD

cat > docs/links.md <<'MD'
# Links

[x](javascript:alert(1))

[ok](./api.md)

[out](../../outside.md)

[t](../notes.txt)
MD

{
  echo "# Long page"
  for i in $(seq 1 200); do echo; echo "Paragraph $i."; done
  echo
  echo "## Bottom"
  echo
  echo "end"
} > docs/long.md

# 6 MiB Markdown file (above the 5 MiB cap).
head -c 6291456 /dev/zero | tr '\0' 'a' > docs/big.md

# Invalid UTF-8 bytes inside an otherwise valid Markdown file.
printf '# Bad bytes\n\nbefore \xff\xfe\xfa after\n' > docs/utf8-bad.md

printf '# API\n\nBack to [root](../README.md)\n' > docs/api.md
cat > docs/search-target.md <<'MD'
# Search target

This line has the unique word zebra-needle-42 inside it.

Another line without it.
MD
{
  echo '# Outline page'
  for i in 1 2 3 4; do
    echo; echo "## Section $i"; echo
    for j in $(seq 1 40); do echo "Line $j of section $i."; echo; done
  done
} > docs/outline.md
{
  echo '# Toc page'
  echo
  echo '- [Executive Summary](#executive-summary)'
  echo '- [Workflow](#workflow)'
  echo '  - [🤖 Automation Mode](#-automation-mode)'
  echo '  - [How to Choose?](#how-to-choose)'
  echo '- [Threat Detection & Response](#threat-detection--response)'
  echo '- [Repeat](#repeat-1)'
  echo '- [Threat again](#%EF%B8%8F-threat-detection--response)'
  echo '- [Gone heading](#no-such-heading)'
  for h in '## Executive Summary' '## Workflow' '### 🤖 Automation Mode' '### How to Choose?' '## 🛡️ Threat Detection & Response' '## Repeat' '## Repeat'; do
    echo; echo "$h"; echo
    for j in $(seq 1 30); do echo "Filler $j."; echo; done
  done
} > docs/toc.md
cat > docs/contrast.md <<'MD'
# Contrast

```mermaid
flowchart TD
  A[light cream] --> B[plain node]
  A --> C[near black]
  B --> D[light blue]
  style A fill:#fff3cd
  style C fill:#1a1a1a
  style D fill:#e3f2fd
```
MD
cat > docs/palette.md <<'MD'
# Palette

```mermaid
flowchart LR
  P[first] --> Q[second]
  Q --> R[third]
  R --> S[styled]
  style S fill:#fff3cd
```

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web
  participant A as API
  U->>W: save
  W->>A: put
  A-->>U: ok
```
MD
# A 1x1 PNG and a one-page PDF (base64), for the image and PDF previews (PRD 7.3).
printf '%s' 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' | base64 -d > docs/pic.png
# A 320x200 PNG (a gradient) and a page that shows it plainly and inside a link, for the image viewer (PRD 7.4).
python3 - <<'PY'
import struct, zlib
w, h = 320, 200
raw = b''.join(b'\x00' + b''.join(bytes((x * 255 // w, y * 255 // h, 128)) for x in range(w)) for y in range(h))
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
open('docs/wide.png', 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))
PY
cat > docs/viewer.md <<'MD'
# Viewer

![plain](wide.png)

[![linked](wide.png)](palette.md)
MD
printf '%s' 'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgMjAwXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCA0NCA+PgpzdHJlYW0KQlQgL0YxIDI0IFRmIDIwIDkwIFRkIChQREYgU1BJS0UpIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwMzMwIDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNDAwCiUlRU9GCg==' | base64 -d > docs/doc.pdf
# JSON and YAML previews (PRD 7.4). The values are fake; the files are served only through /api/file.
cat > docs/data.json <<'JSON'
{"name": "fixture", "items": [1, 2, 3], "token": "fake-not-a-secret"}
JSON
# A JSON file that is not valid (PRD 7.4): shown as text with a note; the Tree button is off.
printf '{"a": 1,\n  "b": [1, 2\n' > docs/broken.json
# A JSON array longer than one page of the tree (PRD 7.4): 450 items, each with a label; find and copy use them.
{ printf '{"items": ['; for i in $(seq 0 449); do [ "$i" -gt 0 ] && printf ','; printf '{"id": %d, "label": "item-%d"}' "$i" "$i"; done; printf ']}\n'; } > docs/many.json
# Minified JSON: one long line, shown formatted in the Text view (PRD 7.4).
{ printf '{"rows": ['; for i in $(seq 0 299); do [ "$i" -gt 0 ] && printf ','; printf '{"n": %d, "text": "some text %d"}' "$i" "$i"; done; printf ']}\n'; } > docs/minified.json
cat > docs/config.yaml <<'YAML'
service:
  name: fixture
  port: 4747
YAML
# CSV table (PRD 7.4): a quoted comma, a tag that must stay text, and numbers to right-align.
cat > docs/table.csv <<'CSV'
name,qty,note
widget,3,"<b>bold</b>"
"a, b",4,plain
CSV
# A wide CSV (PRD 7.4): 16 columns and 40 rows, so the table is wider than the panel and scrolls inside its frame.
{ printf 'c1'; for c in $(seq 2 16); do printf ',column %s' "$c"; done; echo
  for r in $(seq 1 40); do printf '%s' "$r"; for c in $(seq 2 16); do printf ',%s' $((r * c)); done; echo; done
} > docs/wide.csv
# A page that reads a data file next to it (PRD 7.4): refused until the user allows that file.
cat > docs/ask.html <<'HTML'
<!doctype html>
<html><head><meta charset="utf-8"><title>ask</title></head>
<body><pre id="out">pending</pre><script src="./ask.js"></script></body></html>
HTML
cat > docs/ask.js <<'JS'
fetch('./table.csv').then(function (r) { return r.ok ? r.text() : 'DENIED'; })
  .catch(function () { return 'DENIED'; })
  .then(function (t) { document.getElementById('out').textContent = t.split('\n')[0]; document.title = 'ASK-' + (t === 'DENIED' ? 'DENIED' : 'LOADED'); });
JS
# JSON Lines (PRD 7.4): one JSON value per line, previewed as plain text.
printf '{"event": "start", "n": 1}\n{"event": "stop", "n": 2}\n' > docs/events.jsonl
# A long text preview (PRD 7.4): 1000 lines, shown in chunks as the reader scrolls.
for i in $(seq 1 1000); do echo "{\"n\": $i}"; done > docs/long.jsonl
cat > docs/code.md <<'MD'
# Code sample

## Second level

```js
const answer = 42; // a keyword and a number
function f() { return answer; }
```

[a link](./api.md) and `inline code`.
MD
printf '# Upper extension\n' > docs/UPPER.MD
printf '# CJK name\n' > "docs/中文 筆記.md"
printf '# Relative image\n\n![d](../diagram.svg)\n' > docs/subdir/rel.md

cat > docs/flow.html <<'HTML'
<!doctype html>
<html>
<head><meta charset="utf-8"><title>flow</title><link rel="stylesheet" href="./style.css"></head>
<body>
<h1 id="h">HTML flow page</h1>
<img id="img" src="./diagram.svg" width="40" height="40">
<pre id="report">pending</pre>
<script src="./app.js"></script>
</body>
</html>
HTML

echo 'h1 { color: rgb(255, 0, 0); }' > docs/style.css

# Reports what the sandbox allows. parentAccess is only meaningful when framed.
cat > docs/app.js <<'JS'
(function () {
  var report = { type: 'fixture-report', ran: true, parentAccess: 'n/a', apiFetch: 'pending' };
  if (window.parent !== window) {
    report.parentAccess = 'blocked';
    try { void window.parent.document.title; report.parentAccess = 'LEAK'; } catch (e) {}
  }
  function done() {
    window.__fixtureReport = report;
    var el = document.getElementById('report');
    if (el) el.textContent = JSON.stringify(report);
    try { window.parent.postMessage(report, '*'); } catch (e) {}
    document.title = 'JS-RAN';
  }
  fetch('/api/tree')
    .then(function (r) { return r.text(); })
    .then(function () { report.apiFetch = 'LEAK'; })
    .catch(function () { report.apiFetch = 'blocked'; })
    .then(done);
})();
JS

printf '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="blue"/></svg>\n' > docs/diagram.svg

# A real git repository for the status bar (AC-86 file facts): a.md is committed, b.md is untracked.
# Skipped when git is missing; the check then reports it.
if command -v git >/dev/null 2>&1; then
  mkdir -p repo-demo
  (
    cd repo-demo
    git init -q -b trunk
    printf '# Committed note\n\nstable text\n' > a.md
    git add a.md
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid \
      GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the first note'
    printf '# Draft\n\nnot committed\n' > b.md
    # Ignored by git (PRD 7.3): shown gray in the tree. Not committed, so AC-86's file facts are unchanged.
    printf 'ignored.md\ncache/\n' > .gitignore
    printf '# Ignored note\n' > ignored.md
    mkdir -p cache && printf '# Cached\n' > cache/note.md
    # Text previews (PRD 7.4): a JSONL file with line 2 changed and not staged; a CSV whose record 'widget'
    # is changed and staged, and a multi-line record that is unchanged.
    printf '{"n":1}\n{"n":2}\n' > events.jsonl
    printf 'name,qty\nwidget,3\n"multi\nline",4\n' > sheet.csv
    git add events.jsonl sheet.csv
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid \
      GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the text previews'
    printf '{"n":1}\n{"n":22}\n' > events.jsonl
    printf 'name,qty\nwidget,30\n"multi\nline",4\n' > sheet.csv
    # Edit marks (PRD 7.4): one committed file, then 'two' changed and staged, 'three' changed and not staged.
    printf '# Marks\n\none\n\ntwo\n\nthree\n' > marks.md
    git add marks.md
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid \
      GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the marks note'
    printf '# Marks\n\none\n\nTWO\n\nthree\n' > marks.md
    git add marks.md
    printf '# Marks\n\none\n\nTWO\n\nTHREE\n' > marks.md
    git add sheet.csv
    # Edit marks by line (PRD 7.4, AC-134): 'BETA' is staged and 'GAMMA' is not staged, in one paragraph.
    printf '# Margin\n\nalpha\nbeta\ngamma\n' > margin.md
    git add margin.md
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the margin note' -- margin.md
    printf '# Margin\n\nalpha\nBETA\ngamma\n' > margin.md
    git add margin.md
    printf '# Margin\n\nalpha\nBETA\nGAMMA\n' > margin.md
    # New files (PRD 7.4, AC-135): untracked, so they are new and not in HEAD. ignored.md stays ignored.
    printf '# New\n\nfresh text\n' > new.md
    printf '{"n":1}\n{"n":2}\n' > new-events.jsonl
    # A file with a changed line that is not staged (PRD 8.3, AC-138): the check stages it.
    printf '# Live\n\nfirst line\n' > live.md
    git add live.md
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the live note' -- live.md
    printf '# Live\n\nfirst line changed\n' > live.md
    # Every kind of block with a changed line (PRD 7.4, AC-136). The committed file, then version A (table cell and
    # heading staged) and version B in the working tree (list, code, Mermaid and rule not staged).
    cat > blocks.md <<'EOF'
# Blocks

Intro paragraph.

| a | b |
|---|---|
| 1 | 2 |

- item one
- item two

```js
const x = 1;
```

```mermaid
graph TD
  A --> B
```

---

## Last
EOF
    git add blocks.md
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the blocks note' -- blocks.md
    cat > blocks.md <<'EOF'
# Blocks

Intro paragraph.

| a | b |
|---|---|
| 9 | 2 |

- item one
- item two

```js
const x = 1;
```

```mermaid
graph TD
  A --> B
```

---

## LAST
EOF
    git add blocks.md
    cat > blocks.md <<'EOF'
# Blocks

Intro paragraph.

| a | b |
|---|---|
| 9 | 2 |

- ITEM ONE
- item two

```js
const x = 2;
```

```mermaid
graph TD
  A --> C
```

***

## LAST
EOF
    # A long page with Mermaid blocks (AC-141, AC-142: a re-render must not shrink it) and an HTML page (AC-143),
    # both committed, so nothing changes their git state.
    python3 - <<'PY'
parts = ["# Long mermaid page\n"]
for i in range(48):
    parts.append(f"## Section {i}\n\n" + ("Paragraph %d lorem ipsum dolor sit amet. " % i) * 14 + "\n")
    if i % 12 == 5:
        parts.append("```mermaid\ngraph TD\n  A%d --> B%d\n  B%d --> C%d\n```\n" % (i, i, i, i))
open("long-mermaid.md", "w").write("\n".join(parts))
open("page.html", "w").write("<!doctype html><title>page</title><body>" + "".join("<p style='height:60px'>row %d</p>" % i for i in range(120)) + "</body>")
PY
    git add long-mermaid.md page.html
    GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.invalid \
      GIT_AUTHOR_DATE='2024-01-02T03:04:05Z' GIT_COMMITTER_DATE='2024-01-02T03:04:05Z' \
      git -c commit.gpgsign=false commit -q -m 'add the long page and the html page' -- long-mermaid.md page.html
  )
fi

# A YAML file of 400 lines, every 37th one long enough to wrap (PRD 7.4, AC-140): the scroll position of the
# virtual text window must follow the reader exactly.
python3 - <<'PY'
lines = []
for i in range(400):
    if i % 37 == 0:
        lines.append(f"long_{i}: " + ("lorem ipsum dolor sit amet " * 12).strip())
    else:
        lines.append(f"key_{i}: value_{i}")
open("docs/long-wrap.yaml", "w").write("\n".join(lines) + "\n")
PY

# A deep file with long folder names and enough lines to scroll: the path bar (AC-127) shortens its folders.
mkdir -p docs/path-bar/a-folder-with-a-long-label/another-long-folder-label-for-the-check/short
{ echo "# Long path"; for i in $(seq 1 120); do echo "Line $i of the long path check."; echo; done; } \
  > docs/path-bar/a-folder-with-a-long-label/another-long-folder-label-for-the-check/short/long-path-check.md

# Symlinks (cannot be committed reliably).
ln -s docs link-in
ln -s /etc link-out
ln -s ../site-evil evil
ln -s .git public
ln -s .. loop/self

echo "fixtures built at $site"
