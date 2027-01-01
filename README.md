# docs-browser

A zero-config local browser for the documentation in a folder: a file tree on the left, a preview on the
right. It renders Markdown (GitHub flavour), Mermaid diagrams and HTML files, and updates the preview when
a file changes. One static binary, no configuration file, no network access needed.

![docs-browser showing a Markdown page with Mermaid diagrams (dark theme)](docs/images/screenshot-dark.png)

![docs-browser showing an HTML file in a sandboxed frame](docs/images/screenshot-html.png)

<sub>Screenshots use the fictional demo docs in `examples/demo-docs`. Light theme: [docs/images/screenshot-light.png](docs/images/screenshot-light.png). Regenerate with `docs-browser examples/demo-docs --port 4790` and `node tests/screenshot.mjs`.</sub>

```bash
dbr .            # serve the current folder at http://127.0.0.1:4747 and open it
dbr ./docs --port 8080    # the browser opens automatically; add --no-open to keep it closed
dbr docs/notes.md  # serves the git repository that holds the file (or its folder) and opens that file
```

## Install

From a checkout of this repository:

```bash
cargo install --locked --path .
```

From GitHub, pinned to a release tag:

```bash
cargo install --locked --git https://github.com/shdennlin/docs-browser --tag v0.6.0
```

The command it installs is `dbr` (the project and repository are still called docs-browser).

`--locked` makes cargo use the committed `Cargo.lock`, which is what pins exact dependency versions.
Supported platforms: macOS and Linux. Windows is not supported.

## Usage

```text
dbr [OPTIONS] [DIRECTORY]

  --port <PORT>      TCP port, 0 asks the OS for a free one      [default: 4747, then the next free one]
  --host <HOST>      address to bind: an IP address or localhost [default: 127.0.0.1]
  --no-open          do not open the page in the default browser (it opens by default)
  --include-hidden   make dot-prefixed files and folders visible and readable
  --ignore <NAME>    hide every file or folder with this exact name, at any depth (repeatable; adds to the built-in list: .git, node_modules, dist, build, .cache)
  --all-worktrees    also list the git worktrees of the repository, of every repository inside the folder and of the
                     repositories inside those worktrees, under @worktrees/ (found once at startup)
  --allow-frame <ORIGIN>
                     let pages of this origin, such as http://127.0.0.1:8080, show the viewer in a frame (repeatable;
                     none may by default)
  -v, --verbose      log every request to stderr
  -h, --help         print help
  -V, --version      print the version
```

- Exit codes: `0` normal stop, `1` runtime error such as a port already in use, `2` bad usage or a
  directory that is missing, not a directory, or cannot be read.
- The URL is printed at startup (`Serving <folder> at http://127.0.0.1:4747`). A file argument also prints `Opening <url>`, the page for that file. If 4747 is busy and `--port` was not given, the next free port is used and a `note:` line says so.
- Listed: Markdown (`.md`, `.markdown`), HTML (`.htm`, `.html`), images (`.png`, `.jpg`, `.jpeg`, `.gif`,
  `.webp`, `.avif`), PDF, and JSON, YAML and CSV (`.json`, `.yaml`, `.yml`, `.csv`). Images and PDF are shown directly;
  JSON and YAML are shown as highlighted text; CSV is shown as a read-only table with column letters and a rainbow tint per column. A page can also load the CSS, JavaScript, images and fonts next to it.
- `--all-worktrees` finds the git worktrees that belong to the folder (the repository around it, every repository
  inside it, and the repositories inside those worktrees) with `git worktree list`, and lists each one in the same
  tree under `@worktrees/<name>/`. One `Worktree <name>: <path>` line is printed for each at startup. A worktree added or removed later
  (`git worktree add`, `remove`, or a folder deleted by hand) is found without a restart: the tree updates and a
  `Worktree` line is printed. A worktree is listed only when its folder holds
  its own `.git`, and the name `@worktrees` is reserved while the flag is on. Everything else (the whitelist, hidden
  files, symlinks that leave a worktree) works inside each worktree as it does for the folder itself.
- `/?file=docs/architecture.md#section` opens a file directly; the address bar always shows the current file.
- Drag the divider between the list and the preview to change the width of the list (keyboard: focus the
  divider, then Left, Right or Home; double click resets it). The width is remembered by the browser.
- Expanded folders are remembered per served folder in the browser, so they open again on the next visit.
- On a loopback address the file information bar has an `Open in VS Code` link (it needs VS Code's `vscode://`
  handler). It is not shown when the server listens on another address.

## Security model

The server is read-only and meant for one person on one machine.

- It binds to `127.0.0.1` by default. `--host 0.0.0.0` works but prints a warning: every visible file is then
  readable by your network, and the `Host` check is off (the `Origin` check stays on). With `--all-worktrees`
  that includes the files of every listed worktree.
- No other page can show the viewer in a frame, so none can trick you into clicking in it. `--allow-frame` makes an
  exception for the origins you name; that page still cannot read what the frame shows.
- Every request path is resolved against the canonical root. `..`, absolute paths, symlinks that leave the
  folder, and case variants such as `Node_Modules` are refused with a plain 404.
- `.git`, `node_modules`, `dist`, `build` and `.cache` are never served. Dot-prefixed files are hidden unless
  you pass `--include-hidden`. File types outside the whitelist (for example `.env`, `.txt`) are never served.
  JSON, YAML and CSV files are readable as text (CSV as a table) through the viewer, but a page cannot load
  them directly. When a previewed page tries to, the viewer shows a prompt and you can allow that one file
  until the server stops (nothing is saved to disk). These files often hold credentials or personal data, so
  keep secrets out of folders you open with dbr.
- HTML files run inside a sandboxed `<iframe>` without `allow-same-origin`, and every `/files/*` response also
  carries `Content-Security-Policy: sandbox`, so a page cannot read your other files through the server.
  Because of that, JavaScript in a previewed page cannot `fetch()` your local files. The one exception is a
  JSON, YAML or CSV file next to the page: its `fetch()` works only after you click `Allow this file` in the
  prompt, and only for that file.
- Markdown cannot contain raw HTML, links with schemes other than `http`, `https` and `mailto` are inert,
  and Mermaid runs in strict mode.

The full requirements, decisions and acceptance criteria are in [PRD.md](PRD.md).

## Development

```bash
make help        # list the targets
make test        # Rust tests, vendored-file checksums, frontend unit tests
make build       # release build
python3 tests/suite.py --milestone all   # every acceptance criterion of PRD section 13
```

- `tests/suite.py` prints one `ID | M | status | note` row per criterion. Browser checks drive a headless
  Chrome over the DevTools protocol (`tests/browser.mjs`, no extra packages) and need Chrome installed.
- On macOS, the two `--open` checks would open a real browser tab, so they run only with
  `DOCS_BROWSER_SUITE_OPEN=1`.
- `tests/linux-browser.sh` runs the browser checks against a server built and served inside a Linux container
  (Docker), with Chrome on the host.
- `frontend/vendor/` holds the pinned browser libraries; `tests/check-vendor.sh` verifies their checksums.
- `docs/spikes/` records the measurements behind the design; `docs/benchmark.md` the performance numbers.

## Search, theme and file list

- Type in the box above the file list to filter by file name; switch to `Contents` to search inside the Markdown and HTML files. `/` focuses the box.
- `Expand all` / `Collapse all` open or close every folder; each file carries an `MD` or `HTML` badge.
- In dark mode the page uses the Dracula palette with rainbow headings; light mode is unchanged. The sun/moon button switches between light and dark (remembered); without it the page follows the system.
- Hover a folder for its expand / collapse icons (open or close everything inside it); `Wrap` toggles long names; a floating `☰` outline lists the headings; `⚙` opens the settings. HTML pages fill the right panel.
- Command/Control-click (or middle-click) a file to open it in a new tab; `[` `]` switch tabs, `Alt W` closes one. Shortcuts: `/` search the file list, `Cmd/Ctrl K` or `p` quick open (`Shift Enter` in a new tab), `j` `k` `g` `G` scroll, `f` find in the open document (`Cmd/Ctrl F` stays the browser's own), `b` hide or show the file list, `o` outline, `d` light/dark, `c` copy the file name, `?` shows the full list.
- Every Mermaid diagram has a `⤢` button that opens it full screen: drag to pan, mouse wheel (or pinch) to zoom, `Fit` or `0` to refit, `Esc` to close.
- A status bar under the preview shows when the file was created and last modified and, inside a git repository, the branch, the file's last commit and whether it has uncommitted changes (git is optional; nothing is shown if it is missing).
