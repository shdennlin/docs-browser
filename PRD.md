# Local Docs Browser — PRD (v1.4)

## 0. Revision Notes

| Version | Change |
|---|---|
| v1.4.102 (2027-01-02) | In a frame of another page (`--allow-frame`) the file list goes when a file opens, so that the file gets the whole width; the button and `b` bring it back. An `Escape` with nothing to close is passed to that page (7.3, 7.5, 12.5; AC-150; added on request) |
| v1.4.101 (2027-01-02) | Opt-in `--allow-frame <ORIGIN>` (repeatable): pages of the named origins may show the viewer in a frame. Without it nothing changes: `frame-ancestors 'none'` (9, 12.5; AC-149, UT-65; added on request) |
| v1.4.100 (2026-12-31) | `f` finds text in the open document only, without the file list; `Cmd/Ctrl F` stays the browser's own (7.7; AC-148, UT-64; added on request) |
| v1.4.99 (2026-12-31) | The file list can be hidden and shown again, with a button at the left end of the tab bar or with `b`; the choice is remembered (7.3, 7.5; AC-147; added on request) |
| v1.4.98 (2026-12-31) | `j`, `k`, `g` and `G` scroll an HTML page while the focus is inside its preview; v1.4.97 left them out (7.5; AC-146) |
| v1.4.97 (2026-12-31) | The shortcuts work while the focus is inside an HTML preview; before, after a click in the page every key went to its frame, so neither `Cmd/Ctrl K` nor `p` opened quick open and the browser took `Cmd K` itself (7.5, 12.4; AC-146) |
| v1.4.96 (2026-12-31) | Every previewed type keeps the reader's place when the open file is drawn again, by one rule instead of one per type (8.4; AC-145). Until now only the scroll position of the page was put back; measured before the change, a CSV table went back to its first row and column on every edit and git event (8.4 said otherwise), a JSON tree closed its opened nodes, a tall image and the sideways scroll of a Markdown code block went back to 0, and a save that removes the file and writes it again lost the place of every type but HTML. AC-145 covers each type the tree lists, so a new type cannot be added without it. PDF is a stated limit |
| v1.4.95 (2026-12-31) | An HTML preview keeps its scroll position when the file or one of its assets changes; before, every reload went back to the top, because the frame was loaded again and its opaque origin hides the position from the viewer (8.4, 12.4; AC-144, UT-63) |
| v1.4.94 (2026-12-31) | `p` opens quick open, as `Cmd K` and `Ctrl K` do, for a browser that uses `Cmd K` itself (Zen binds it to its search); as a single key it works when no text field has focus and no dialog is open (7.5; AC-82, AC-124) |
| v1.4.93 (2026-12-26) | A git change no longer redraws the open file. A `git` event (a stage or a commit, even of another file) re-rendered the open file every time: a Markdown page was replaced, its Mermaid blocks shrank and grew back, and a page scrolled near its end lost up to 1000 px of scroll for a moment (measured on a 19000 px page with 4 Mermaid blocks: `scrollHeight` 18977, then 17931, back to 18977 within 250 ms, `scrollTop` 18029 clamped to 16983); an HTML page lost its scroll position. The client now keeps the rendered Markdown when the text is the same (it clears and re-applies the edit marks and the file info only), leaves an HTML, image or PDF preview alone on a `git` event (file info only), and, when the text did change, holds the preview's height at its old value while the new page renders and then puts the scroll position back (8.4; AC-141, AC-142, AC-143, UT-62). Text previews were measured and did not move, so they are unchanged. The suite asks `node --test` for the TAP reporter: Node 26 prints the spec format by default, which the suite's checks of UT-28 to UT-62 and AC-16 could not read (§13) |
| v1.4.92 (2026-12-17) | A text preview's scroll position is exact: the virtual window of a JSON, YAML or JSONL file (v1.4.79) changes the height of its spaces as the window moves, and the browser's scroll anchoring then moved the scroll position by up to several thousand pixels for a 25 px scroll (measured on a 4000-line YAML with wrapped rows). `.text-preview` sets `overflow-anchor: none` (7.4; AC-140, UT-61) |
| v1.4.91 (2026-12-17) | Git state in the live view: the index, HEAD, packed-refs and refs of each served repository send `{"type":"git"}` on `/api/events` (8.1, 8.3; AC-137, UT-59), so an open file's edit marks refresh when a change is staged or committed (AC-138). The file tree marks each file that is changed and not staged (green), staged (blue) or new (amber), from `GET /api/status` (7.3, 11; AC-139, UT-58, UT-60). A repository nested in the served tree is recognised by its `.git` folder (a deviation from the first sketch, which discovered them only with `--all-worktrees`; measured: the served folder of AC-138 is not a repository itself). The status uses `ls-files`, `ls-tree` and `hash-object --no-filters` only, never `git status`, `git diff` or a command that runs a clean filter; symlinks and submodules get no state, and a repository with more than 20000 tracked files gets none |
| v1.4.90 (2026-12-17) | Edit marks: the margin numbers are empty runs whose number is in `data-text` and drawn by CSS, so they are not part of a changed block's text (a heading's text, its outline entry and the code copy stay clean; a check measured `LAST23` for a heading) (7.4; AC-136). The suite exits 0 when no check fails and every skipped check is an opener check (AC-63, AC-68); other skips fail the run (13; `tests/test_suite_exit.py`) |
| v1.4.89 (2026-12-17) | Edit marks per line: the changed line numbers in the Markdown margin take the colour of their own line's state (green not staged, blue staged, amber new) as runs of one state, instead of the block's state (7.4, 11; AC-134, UT-45, UT-57). A file that is not in HEAD and not ignored (untracked, or staged but not committed) is new: every line gets the state `n`, so its preview shows an amber bar and margin instead of nothing (7.4, 11; AC-112, AC-135, UT-39, UT-56) |
| v1.1 | Sandboxed iframe, symlink-safe path resolution, deep-link URLs |
| v1.2 | Architecture switched to Rust (axum + notify + clap + rust-embed) |
| v1.3 | Target user and platforms, risk register, Host/Origin validation, `/files/*` sandbox header, acceptance criteria, task breakdown |
| v1.4 | `/files/*` serves an **extension whitelist** only; visibility checked on both the requested and the canonical path and compared case-insensitively; one coherent symlink policy (followed, listed, watched, aliased); event pipeline rebuilt as *update state, then broadcast*; every acceptance criterion owned by exactly one milestone; unit tests separated from acceptance criteria; decisions D1 to D10 |
| v1.4.1 (2026-11-24) | T-0.3 findings: `follow_symlinks(false)` is required on Linux, real-path events make `aliases` mandatory, ignored directories may still be watched (8.1); debouncer limits, directory detection, `Rescan` API (8.2); drop the watcher on any initial `watch()` error (8.5); new AC-57. Earlier in this revision, M0 measurements folded in: `style-src 'unsafe-inline'` is required by Mermaid (12.5); macOS `canonicalize` returns the on-disk case and APFS keeps the stored Unicode form (12.2); pinned crate versions, `rust-version`, package `exclude` (10.1); `/files//a` added to AC-20; Linux-specific variants for AC-28, AC-63, AC-68, AC-69 and a Linux-run recipe in 13 |
| v1.4.2 (2026-11-24) | M1: directory scan uses `std::fs::read_dir`; `walkdir` removed (10.1, 10.3); resolver steps 3 and 7 clarified (lexical normalization, extension checked on listed name and canonical target, non-regular files denied) |
| v1.4.3 (2026-11-24) | CP-2: app-shell CSP gains `frame-ancestors 'none'` (12.5); every response, including the Host/Origin 403, carries the security headers (11); `/api/file` bounds the read itself and `/files/*` bounds the stream to the opened length (11); `tower-http` and `mime_guess` dropped (fixed MIME table, one header middleware); `rust-embed` needs its `include-exclude` feature to keep vendor bookkeeping files out of the binary (10.1) |
| v1.4.4 (2026-11-24) | M3: frontend tests run as `node --test frontend/*.test.js` (Node 22 treats `node --test frontend/` as a file path, not a directory); client-side link classification uses the tree for Markdown/HTML targets and leaves dot-prefix visibility of assets to the server (6) |
| v1.4.5 (2026-11-24) | CP-3: heading ids are prefixed `user-content-`, slugs come from rendered text, navigation resets scroll and layout, anchor scroll waits for images (6, AC-42) |
| v1.4.6 (2026-11-24) | M4: `notify-debouncer-mini` replaced by raw `notify` events with an `Access`-event filter and an own quiet-period debounce, after a Linux-only self-triggering rebuild loop (8.1, 8.2, 10.1); AC-48 and AC-57 check that an idle server is silent |
| v1.4.7 (2026-11-24) | CP-4: deleting a symlink is classified; `resync` on every rescan; late SSE streams see shutdown; invisible paths filtered in the watcher; client reconnects by hand when the browser gives up, connects before the first fetch, cancels a pending re-render on `removed` (8.2, 8.3, 8.5) |
| v1.4.8 (2026-11-24) | M5: `--open` checks run on macOS only with `DOCS_BROWSER_SUITE_OPEN=1` (the opener cannot be intercepted: the `open` crate calls `/usr/bin/open` by absolute path); the browse URL is a pure function with a unit test (AC-63, AC-68); README added |
| v1.4.9 (2026-11-24) | CP-5: unreadable directory exits 2; startup, warning and error paths are escaped; log writes ignore a closed stderr; `--verbose` omits the query string; `--open` uses a detached opener; AC-37, 60, 67, 69 strengthened; README install path (9.1, 9.3, 13) |
| v1.4.10 (2026-11-24) | AC-26c and AC-27 use ports of their own: a shared port made AC-26c fail in a full run only (13) |
| v1.4.11 (2026-11-24) | D11, approved by the user: `Origin: null` is accepted for GET and HEAD on `/files/*` only, because Chromium 156 sends it for the assets of a sandboxed HTML preview and the strict rule broke them; found only when the suite ran with Chromium inside the Linux container (12.1, 15, AC-26a, AC-26b) |
| v1.4.12 (2026-11-24) | AC-45 also runs two interleavings deterministically, with the test delivering `changed`, `removed` and `tree` events itself through a fake EventSource: a pending re-render must not overwrite "no longer exists", and a 404 must mark the file missing so a later `tree` event restores it (8.4, 8.5) |
| v1.4.13 (2026-11-24) | Final whole-project review: the release profile of 10.1 is now in `Cargo.toml`; unused `anyhow` and `tokio-stream` removed; a literal `+` in `?file=` stays a plus (5); folders the user closed are not re-opened by a tree update, ancestors open on navigation only (5); a rescan runs once the watcher is registered, so changes during the first scan are not lost (8.1); only an `http://` origin counts as same-origin (12.1); watcher and rebuild error text is escaped (9.3); release 0.1.2 carries D11 |
| v1.4.14 (2026-11-24) | Resizable sidebar added on request: drag, keyboard, double click, 180 px to 60% limits, remembered in `localStorage` (5, AC-70, T-3.5) |
| v1.4.15 (2026-11-24) | Sidebar review fixes: a drag follows one pointer and also ends on lost capture and window blur; no jump at the grab point; the chosen width survives a smaller window; a stored value must be a strict integer; AC-70 checks all of it (5) |
| v1.4.16 (2026-11-24) | Added on request: Dracula theme in dark mode (page, Markdown, code, Mermaid, rainbow headings), `MD`/`HTML` badges, expand/collapse all, file name filter and full-text search (`GET /api/search`, 7.3, 11), default port 4747 instead of 3000 (4 browser ACs, 2 unit tests, T-3.6) |
| v1.4.17 (2026-11-25) | Release 0.1.3: includes everything of v1.4.14 to v1.4.16 (sidebar, theme, search, badges, expand/collapse, default port 4747); `Cargo.toml` and the README install tag updated |
| v1.4.18 (2026-11-25) | Added on request: per-folder expand/collapse buttons, wrap toggle, HTML fills the right panel, floating outline, settings dialog (7.3, 7.4; AC-75, T-3.7) |
| v1.4.19 (2026-11-25) | Outline entries use the heading colours and the current section is highlighted; folder icons; fix: selecting a file no longer scrolls the list sideways when names do not wrap (7.3, 7.4; AC-75) |
| v1.4.20 (2026-11-25) | Light/dark toggle button (remembered; reset follows the system again) and lighter quote text, 7:1 contrast (6 Theme; AC-76) |
| v1.4.21 (2026-11-25) | The list controls fit on one line: expand all, collapse all and wrap became icon buttons (7.3; AC-75) |
| v1.4.22 (2026-11-25) | Fix: the search box and buttons no longer scroll away with a sideways-scrolled list (they sit outside the scrolling part); buttons wrap at 180 px (7.3; AC-75) |
| v1.4.23 (2026-11-25) | File name search is fuzzy, ranked and shows full paths (7.3; AC-73); the outer panel snaps back if a browser scrolls it (AC-75) |
| v1.4.24 (2026-11-25) | Fix: contents links to headings with an emoji selector (`🛡️`, `🕵️`) did not jump; the anchor lookup now ignores U+FE0E/U+FE0F/U+200D and leading hyphens (7.4; AC-77) |
| v1.4.25 (2026-11-25) | Copy file name button (7.4; AC-78) |
| v1.4.26 (2026-11-25) | The current outline entry loses its coloured left border; background and bold remain (7.4; AC-75) |
| v1.4.27 (2026-11-25) | Contents links to missing headings are struck through and inert (7.4; AC-79) |
| v1.4.28 (2026-11-25) | Folder buttons sit right after the folder name; every file and folder has a tooltip with its full path; with Wrap off names are shown in full and the list scrolls sideways (an ellipsis variant was tried and dropped on request) (7.3; AC-75) |
| v1.4.29 (2026-11-25) | Mermaid text is re-coloured per node when a diagram's own fill makes the theme's text unreadable (below 4.5:1), in both themes (6 Mermaid; AC-80) |
| v1.4.30 (2026-11-25) | Expand/collapse icons are SVG line icons (two chevrons apart; framed box with a minus) in the text colour, the same in the toolbar and on folders (7.3; AC-72) |
| v1.4.31 (2026-11-25) | In-page tabs (command/control click, middle click), keyboard shortcuts with a help dialog (7.5; AC-81, AC-82); layout: theme and settings buttons in a bottom bar, the Names/Contents switch inside the search box (7.3; AC-83) |
| v1.4.32 (2026-11-25) | The active tab is marked by an underline (reference look) and idle tabs hide their `×`; a `?` shortcuts button at the bottom left of the list (7.3, 7.5; AC-83) |
| v1.4.33 (2026-11-25) | Release 0.1.4: includes everything of v1.4.18 to v1.4.32 (Mermaid contrast, fuzzy file name search, copy file name, dead contents links, tabs and keyboard shortcuts, light/dark toggle, bottom bar, settings dialog and the other list and outline refinements); the Linux container suite passes all 101 rows; `Cargo.toml` and the README install tag updated |
| v1.4.34 (2026-11-25) | Dark Mermaid: every plain flowchart node and every sequence-diagram participant gets its own Dracula accent (tinted fill, accent border); nodes the diagram styled itself and the light theme are unchanged (7.4; AC-84; AC-80 no longer expects plain nodes to share one colour) |
| v1.4.35 (2026-11-25) | Full-screen Mermaid viewer: a button on every diagram opens it over the page; drag pans, the wheel zooms around the pointer, `Esc` closes (7.4; AC-85) |
| v1.4.36 (2026-11-25) | Release 0.2.0: includes v1.4.34 (dark Mermaid accents) and v1.4.35 (full-screen Mermaid viewer) on top of 0.1.4, plus the README screenshots and the demo docs; `Cargo.toml` and the README install tag updated |
| v1.4.37 (2026-11-25) | The running server's version is shown at the right end of the bar at the bottom of the file list, from the new `GET /api/version` (7.3, 11; AC-86); the README install command uses the real GitHub URL |
| v1.4.38 (2026-11-25) | A status bar under the preview shows the created and modified times and, inside a git repository, the branch, the last commit of the file and whether it has uncommitted changes, from the new `GET /api/info` (7.3, 11; AC-87, UT-19, UT-20); the diagram's full-screen button is a text glyph instead of an `<svg>` (7.4; fixes AC-04); AC-71 follows the dark accents |
| v1.4.39 (2026-11-25) | Release 0.3.0: includes v1.4.34 to v1.4.38 (dark Mermaid accents, full-screen Mermaid viewer, version in the footer, file information bar). Security: `GET /api/info` no longer runs `git status`, which executes a repository's configured clean filters; `dirty` is computed with filter-free commands (UT-21). `Cargo.toml` and the README install tag updated ; the Linux container suite passes all 108 rows |
| v1.4.40 (2026-11-25) | `--open` is the default (`--no-open` turns it off); without `--port`, a busy 4747 moves to the next free port from 4748 to 4766 with a note, an explicit busy port is still an error (9, 9.1; AC-64, AC-88, UT-22); the tests pass `--no-open` |
| v1.4.41 (2026-11-25) | `dbr <file.md>` serves the nearest enclosing git repository (or the file's folder), opens that file with `?file=`, and prints the root and the URL (9, 9.1; AC-60, AC-89, UT-23, UT-24) |
| v1.4.87 (2026-12-14) | `--all-worktrees` follows the repository while the server runs: the `worktrees` folder inside each repository's git folder is watched, and a worktree that is added, removed or deleted by hand runs discovery again; mounts that exist keep their label, the resolver, the watcher and the tree are updated, and clients get `tree` (7.6, 8.1, 9.1; D12; AC-131, AC-132, UT-53, UT-54). A worktree whose served subfolder is a symlink leading out of it is not mounted (7.6, UT-48) |
| v1.4.88 (2026-12-14) | Image viewer: a click on an image of the preview (a Markdown image or an image file) opens it in the full-screen viewer that diagrams use; a trackpad pinch or the wheel zooms around the pointer, a drag pans, a double click, `Fit` or `0` fits it again, `Esc` closes (7.4; T-3.16; AC-133, UT-55). The zoom and fit rules move to `frontend/lib.js` (`fitScale`, `zoomView`) and are shared by diagrams and images |
| v1.4.86 (2026-12-14) | Opt-in `--all-worktrees`: the git worktrees of the served root's repository (or of the repository around it), of every repository nested in the root (any folder that holds `.git`) and of every repository nested in those worktrees are listed in the tree under the reserved folder `@worktrees/<label>/`; they are found once at startup with `git worktree list --porcelain -z` (7.6, 8.1, 9, 12.2, 12.3; R14, D12; AC-128 to AC-130, UT-47 to UT-52). **Deviation from the first sketch (a `?root=<rootKey>` query on every endpoint):** the root is part of the listed path, as a mount prefix. A query is lost by the relative URLs of HTML and Markdown pages (`style.css` would load from the wrong root), and every worktree has the same relative paths, which would collide in the tree index, the aliases, the events, the allowed data files and the remembered tabs and favorites. The served root keeps the empty prefix, so without the flag nothing changes |
| v1.4.85 (2026-12-04) | The file path of the open file is shown in a bar under the tab bar, above the preview, so it stays in view while the preview scrolls; the file name is always whole, and the folders shorten from the left when the width is short (`…/guides/api/`); the tooltip is the full path (7.5; AC-127, UT-46) |
| v1.4.84 (2026-12-02) | Two changed Markdown blocks that follow each other share one bar: the upper block's bar runs down over the gap to the lower one; a committed block between them keeps its gap (7.4; AC-126) |
| v1.4.83 (2026-12-02) | Edit marks in the Markdown preview also show the changed line numbers in a narrow margin beside each changed block's bar, as runs (`4–5`, `8`); the rendered layout is unchanged (7.4; AC-125, UT-45) |
| v1.4.82 (2026-12-02) | Quick open: `Cmd K` or `Ctrl K` opens a box that lists the files whose names match the typed letters (fuzzy, best first); `Enter` opens the match in the active tab, `Shift Enter` in a tab of its own, the arrow keys move, `Escape` closes (7.5; AC-124). The `/` key still focuses the search of the file list; AC-82 expects that |
| v1.4.81 (2026-12-01) | The JSON tree pages big arrays and objects: 200 children at a time with a Show more button (7.4; AC-121); Find in tree searches keys and values and opens a result's path, with a copy button on each value (7.4; AC-122, UT-44); a minified JSON (one long line) shows its text formatted in the Text view (7.4; AC-123) |
| v1.4.80 (2026-12-01) | `q` closes the current tab, as `Alt W` does; a pinned tab stays (7.5; AC-120) |
| v1.4.79 (2026-12-01) | A text preview (JSON, YAML, JSONL) is a virtual window instead of chunks: only the rows near the reader (plus 40 above and below) are in the page; the spaces above and below them give the full height, so the scroll bar is right from the start. Memory and the time per scroll stay flat: on a 4 MB file with 187k lines, 74 rows and about 1,130 DOM nodes at first paint, after G and after g (7.4, 7.5; AC-114, AC-118, AC-119) |
| v1.4.78 (2026-12-01) | A chunked text preview keeps two screens of rows loaded below the window: the next chunk is added on scroll before the reader reaches the loaded end, instead of only when the end marker comes into view (7.5; AC-119, AC-114) |
| v1.4.77 (2026-12-01) | G on a chunked text preview loads the remaining chunks a frame at a time and scrolls to the bottom, so the end is reached in one press; before it went only to the rows loaded so far (7.5; AC-118) |
| v1.4.76 (2026-12-01) | The JSON tree view has Expand all and Collapse all (7.4; AC-117): Expand all opens every node and builds the children of each; Collapse all closes every node and keeps the children built; both are off in the Text view |
| v1.4.75 (2026-12-01) | A JSON file opens as a tree by default (7.4; AC-116): folding nodes built on first open (`details`), keys coloured as above, values coloured by type, a `{ N keys }` or `[ N items ]` summary; a Tree/Text switch above it (the choice is kept for the page); a file that is not valid JSON (`JSON.parse`) is shown as text with the parser's message, and Tree is off |
| v1.4.74 (2026-12-01) | JSON and JSONL keys are coloured in a rainbow by name: the same key has the same colour on every line (a hash of the name into six colours), so a JSONL file reads like the CSV columns; JSONL is highlighted as JSON line by line (7.4; AC-111, AC-115, UT-37) |
| v1.4.73 (2026-12-01) | Large files: a text preview (JSON, YAML, JSONL) is drawn in chunks of 400 lines, the next chunk added when the end of the list scrolls into view (7.4; AC-114); the edit marks read `git blame --incremental` (the porcelain output of a large file went over the 16 MiB limit and the marks were lost) and give up (no marks) when a line diff takes more than a second, instead of showing a wrong diff (7.4, 11; UT-38) |
| v1.4.72 (2026-12-01) | The edit-mark popover shows the author of the newest committed line before the time (`Ann, 57 minutes ago`), from `git blame`; `GET /api/marks` returns `authors` per line (7.4, 11; AC-112, UT-38, UT-40) |
| v1.4.71 (2026-12-01) | The edit-mark hover is a popover, not the native tooltip: it appears at once (`EDIT_POPOVER_DELAY_MS` = 0), next to the block or line, and hides on leaving it or scrolling; the text is set with `textContent` (7.4; AC-112, AC-113) |
| v1.4.70 (2026-12-01) | Edit marks cover every text preview except HTML: Markdown blocks as before; JSON, YAML, JSONL and CSV lines (each text line is a row with its number and a bar; CSV records get a bar on their row number); `GET /api/marks` accepts the text previews (7.4, 11; AC-113, UT-42). Lines are highlighted one by one, so a multi-line string or comment may be highlighted less exactly |
| v1.4.69 (2026-12-01) | Security fix of v1.4.68: edit marks blame only HEAD (`git blame --no-textconv HEAD`), never the working file, because a blame of the working file runs the repository's clean filter (measured: a configured `filter.<name>.clean` created a file); the working file is compared with HEAD and the index in Rust (`similar`). A file that is not committed yet has no marks. UT-41 checks that a malicious clean filter does not run (7.4, 11; AC-112, UT-41) |
| v1.4.68 (2026-12-01) | Edit marks in the Markdown preview (7.4; AC-112, UT-38 to UT-40): each top-level block that has a line changed since the last commit gets a bar at its left (green: not staged, blue: staged) and, on hover, `Uncommitted changes, staged` or `not staged`, then the newest committed time of its lines ("57 minutes ago"); no author. Computed on each open from `GET /api/marks` (`git blame --no-textconv`, `git cat-file` of the index and a line diff in Rust; no `git diff`, no filter runs). Not in git, or untracked: no marks. Deleted lines have no mark in this version |
| v1.4.67 (2026-12-01) | A file or folder that git ignores is gray in the tree, as in VS Code: the tree entry has `"ignored": true` (computed once per scan from `git ls-files --others --ignored --exclude-standard --directory`; tracked files are never gray); JSONL (`.jsonl`) is listed, previewed as plain text, one value per line, with a JSONL badge (7.3, 7.4, 9.1, 11, R5; AC-110, AC-111, UT-36, UT-37) |
| v1.4.66 (2026-11-30) | Release 0.6.0: includes v1.4.56 to v1.4.65 (CSV files as a read-only table with column letters, row numbers, a sticky header and a rainbow tint per column, filling the right panel; a copy menu of five items at the right end of the tab bar, with `/api/info` now answering for JSON, YAML and CSV so the full paths work; a refused data file can be allowed one file at a time from a prompt, only for requests with `Origin: null`; the `c` shortcut fixed; the outline button moved into the tab bar). **Breaking:** the command is now `dbr`; there is no `docs-browser` command, so scripts that call it must change. `Cargo.toml`, `Cargo.lock` and the README install tag are updated |
| v1.4.65 (2026-11-30) | The outline button moves from a fixed spot over the top right of the page into the tab bar, left of the copy menu button, so it no longer covers text or tables; `#top-tools` is removed (7.4; AC-78) |
| v1.4.64 (2026-11-30) | Fix: the `c` shortcut copies the file name again (it called the removed copy button since v1.4.59 and did nothing); the menu and the key share one copy function (7.5; AC-82). Test runner: AC-89 expects the CSV error text, UT-31 and UT-32 run as frontend tests |
| v1.4.63 (2026-11-30) | The command is renamed from `docs-browser` to the short `dbr`: one binary (`[[bin]] name = "dbr"` in `Cargo.toml`), the clap name, the Makefile, the release workflow and the test scripts follow. The package, the repository, the library (`docs_browser`) and the `docs-browser.*` `localStorage` keys keep their names, so saved tabs, folders and favorites survive (9, 10.6; AC-64, AC-109) |
| v1.4.62 (2026-11-30) | Security review of v1.4.61: a refused data file raises the prompt only for a request with `Origin: null` (a `fetch` from a sandboxed page, measured in Chromium); an image, a link or a request without `Origin` is refused quietly. The prompt no longer says which page asked (7.4, R5; AC-107, AC-108, UT-35) |
| v1.4.61 (2026-11-29) | A page that asks `/files/*` for a data file (JSON, YAML, CSV) is refused as before, but the viewer now shows a prompt and the user can allow that one file until the server stops: new `GET /api/denied` and `POST /api/allow`, an SSE `denied` event (7.4, 11, R5; AC-107, UT-33, UT-34) |
| v1.4.60 (2026-11-29) | The copy menu button moves from the floating tool group to the right end of the tab bar (`#tabbar`), so the CSV view no longer reserves a right gutter (7.4; AC-78, AC-105) |
| v1.4.59 (2026-11-29) | The copy button is a menu with five items: file name, relative file path, relative folder path, full path and full folder path; the full paths need the server on this computer (7.4; AC-78, AC-106, UT-32). The CSV view keeps a right gutter so the file tools do not cover the table (7.4; AC-105) |
| v1.4.58 (2026-11-29) | CSV view fills the right panel in width and height (the `wide` layout, as for HTML); the table stretches to the panel width and a wider one scrolls inside its frame (7.4; AC-105, AC-104) |
| v1.4.57 (2026-11-29) | CSV files open as a read-only table (7.4; AC-104, UT-31): column letters and row numbers, a sticky header, numbers right-aligned, a rainbow tint per column, cells as text only, at most 1000 rows shown |
| v1.4.56 (2026-11-29) | CSV (`.csv`) is listed, previewed as plain text through `/api/file` like JSON and YAML, shown with a CSV icon and badge, never highlighted, and accepted as a file argument (7.3, 7.4, 9.1, R5; UT-27, UT-29, UT-30, `lib.test.js`) |
| v1.4.55 (2026-11-26) | Release 0.5.0: includes v1.4.43 to v1.4.54 (`--ignore NAME`; the copy button and expanded folders remembered per root with a VS Code link; images, PDF, JSON and YAML previews; any listed type as a file argument; lazy folder building; favorites; remembered and pinned tabs; the footer build hash; the favicon; one icon per type, now the Material Icon Theme's) |
| v1.4.54 (2026-11-26) | The type icons and the folder icons are the Material Icon Theme's icons (MIT, `frontend/icons/`): one file icon per listed type as an `<img>`, and the `folder-base` and `folder-open` icons as the folder's background (7.3; AC-103, AC-75) |
| v1.4.53 (2026-11-26) | The text badges of the tree (`MD`, `HTML`, `IMG`, `PDF`, `JSON`, `YAML`) are one inline SVG icon per file type in the favicon's palette, with the type name as tooltip; the fuzzy list and Favorites use the same icon (7.3, 7.4; AC-103, UT-28) |
| v1.4.52 (2026-11-26) | The page has an icon: a folder with a sheet showing the listed file types (`favicon.svg`, linked from the page head; 7.3; AC-102) |
| v1.4.51 (2026-11-26) | Tabs can be pinned (a pin button on each tab): pinned tabs come first, have no close button, are never replaced by a plain click, and are kept with the other tabs in `localStorage` (7.5; AC-101) |
| v1.4.50 (2026-11-26) | The footer version shows the short commit hash after the version when the build has no tag (`v0.4.0 · e708566`); `/api/version` returns it as `build` (null for a tagged build); `build.rs` records it (7.3; AC-86) |
| v1.4.49 (2026-11-26) | Files and folders can be starred (a star beside each row and folder); the stars are listed in a Favorites section above the tree, kept per served root in `localStorage` (`docs-browser.favorites.<rootKey>`); `Reset to defaults` clears them (7.3; AC-100) |
| v1.4.48 (2026-11-26) | Open tabs and the active file are remembered per served root in `localStorage` (7.5; AC-99) instead of the tab's `sessionStorage`, so a restart of the server or the browser reopens them; a bare address opens the remembered file (a file in the address still wins) |
| v1.4.47 (2026-11-25) | A file argument accepts every type the tree lists: images, PDF, JSON and YAML as well as Markdown and HTML; SVG and other types are refused (9.1; AC-89, UT-30) |
| v1.4.46 (2026-11-25) | JSON, YAML and YML are listed and previewed as text through `/api/file` (7.4; AC-97, AC-98, UT-29); `/files/*` still refuses them; this widens the exposure recorded under R5 |
| v1.4.45 (2026-11-25) | Images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`) and PDF are listed in the tree with `IMG`/`PDF` badges and shown directly (7.3, 7.4; AC-95, AC-96, UT-27, UT-28); PDF is added to the `/files/*` whitelist; the file argument, search and `/api/file` keep their document-only rules |
| v1.4.44 (2026-11-25) | Expanded folders are remembered per served root in `localStorage` (7.3; AC-92, UT-26); the file information bar links to the file in VS Code on loopback (7.3; AC-93, AC-94); `/api/version` returns `rootKey`; `/api/info` returns `absolutePath` on loopback only |
| v1.4.43 (2026-11-25) | `--ignore NAME` (repeatable) hides exact names at any depth and only adds to the built-in list (9.1, 7.1; AC-91, UT-25); an HTML file argument is accepted, because the startup check uses the `/files/*` whitelist; code-copy button on code blocks (7.4; AC-90); §14 and D3/D4 record the decisions not taken |
| v1.4.42 (2026-11-25) | Release 0.4.0: includes v1.4.40 (browser opens by default, `--no-open`; a busy default port moves to the next free one) and v1.4.41 (a file argument serves its git repository and opens the file) on top of 0.3.0; `Cargo.toml`, `Cargo.lock` and the README install tag updated |

Review basis: two `/reviewer:spec` rounds (logs under `.claude/reviewer/runs/`, not versioned with this file). Findings are not cited by ID in this document.

## 1. Product Overview

A lightweight local web server for browsing and previewing project documentation.

The tool scans a target directory and provides:

- A file tree on the left
- A preview panel on the right
- Markdown rendering
- Mermaid diagram rendering
- Raw HTML rendering (sandboxed)
- Live reload when files change
- Shareable deep-link URLs for every file

Primary use case:

```bash
dbr .
```

Then open `http://127.0.0.1:4747` (the exact URL is printed at startup). The default port is 4747 because 3000 and the other usual dev-server ports are often taken; `--port` overrides it.

### 1.1 Target user, platforms and browsers

- **Target user:** a developer reading documentation in their own local repository, on their own machine, as a single user.
- **Supported platforms (MVP):** macOS and Linux. Both are verified by running the full acceptance suite (T-5.3). Windows is **not supported** (see §14).
- **Browsers:** current Chrome is the verification target. Safari and Firefox are best effort and not verified.
- **Not a target:** serving documentation to other people, hosting on a shared machine, or exposing a directory to a network.

## 2. Problem

Developers often have documentation scattered across a repository:

```text
project/
├── README.md
├── CLAUDE.md
├── docs/
│   ├── architecture.md
│   ├── flow.html
│   └── api.md
└── plans/
    └── migration.md
```

Existing tools usually focus on only one use case: Markdown preview only, static HTML serving only, full documentation-site generation, or manual sidebar configuration. The goal is a zero-config local viewer for existing files.

**Evidence from trying existing tools** (hands-on, 2026-11-24, on a fixture folder with `.md`, Mermaid and `.html` files):

- `gh-markdown-preview`: renders Markdown and Mermaid and live-reloads, but has no file tree, serves `.html` as an unsandboxed same-origin page, and follows a symlink pointing outside its root (it served `/etc/hosts`).
- `meread` 1.0.1: in directory mode serves only `README.md`; other paths return 404, Mermaid is shown as code, relative images 404, and `.html` is treated as Markdown.

## 3. Goals

The MVP should allow users to:

1. Start the server with one command.
2. Automatically scan the current directory.
3. Browse files using a collapsible folder tree.
4. Render `.md` files as formatted Markdown.
5. Render Mermaid blocks inside Markdown.
6. Render `.html` files as normal web pages, safely isolated.
7. Automatically refresh previews when files change.
8. Open any file directly by URL, and restore it on page refresh.

### 3.1 Measurable targets

Measured by task T-5.4. Conditions: release build, Apple-silicon Mac, SSD, warm file cache, 5,000 files of at most 20 KB each, directory depth at most 6. A miss is recorded and does not by itself block the MVP.

| Target | Value |
|---|---|
| Process start to listening | ≤ 500 ms |
| `GET /api/tree`, first request | ≤ 1 s |
| `GET /api/tree`, repeat request (cached) | ≤ 50 ms |
| File saved to preview re-rendered | ≤ 2 s |
| Release binary size | recorded, no limit (dominated by Mermaid) |

## 4. Non-Goals

The MVP does not provide:

- Documentation publishing, static-site export, or hosting for other people
- Authentication, TLS/HTTPS, or multi-user access
- Any write operation: editing, uploading, deleting, renaming
- Git integration
- Full IDE functionality, a search index, regular expressions, fuzzy matching of file contents (file names are fuzzy, 7.3), or a plugin system
- Preview of file types other than Markdown and HTML
- Windows support
- A configuration file or environment-variable configuration (CLI flags only)
- Polling fallback when the OS file watcher is unavailable
- Supporting `--host 0.0.0.0` as a safe mode. It works, but it is an explicitly unsafe mode (§4.1)

### 4.1 Risk register

| # | Risk | Blast radius | Mitigation / acceptance |
|---|---|---|---|
| R1 | Server bound to a non-loopback address | Every readable file under the root is readable by anyone on that network, and `Host` validation is off | Warn at startup (§9.2). **Accepted**: the user opted in. Origin check stays on (§12.1); whitelist and hidden rules still apply |
| R2 | DNS rebinding | A remote page reads the served directory through the loopback server | `Host` and `Origin` validation (§12.1). **Accepted** for non-loopback binds (R1) |
| R3 | An HTML file's script reads other files | Whole served root | `/files/*` sent with `Content-Security-Policy: sandbox`, plus iframe `sandbox` (§6, §12.4) |
| R4 | Symlink, `..` or case-variant escape | Files outside the root, or ignored folders | Canonical-path check, both-path visibility, case-insensitive comparison (§12.2, §12.3) |
| R5 | Secrets inside the root | Credentials | Whitelist of served extensions (§7.1); hidden and ignored paths unreadable by default. JSON, YAML, CSV and JSONL previews (§7.4) are readable through `/api/file` only, and such files often hold credentials or personal data (CSV exports especially): this widens the exposure accepted here. A data file is served through `/files/*` only after the user allowed that one file in the viewer (§7.4): in memory, one file at a time, until the server stops, and only for a file already waiting in the denied list; every other check still applies, so hidden, ignored and out-of-root files cannot be allowed. A page can choose what to ask for and so what the prompt names: **accepted**, the prompt shows the file and the page that is open, and does not claim which page asked. **Residual, accepted**: any sandboxed page, including one on another website, can send `Origin: null` and so raise a prompt for a file that exists in the root (it cannot read the file; the prompt names the file, and says only which page is open now, not who asked); a whitelisted file (e.g. `.md`) containing a secret is served |
| R6 | XSS through Markdown or Mermaid | Same origin as the app shell | Raw HTML off, link-scheme allowlist, Mermaid `strict`, app-shell CSP (§6, §12.5) |
| R7 | Tampered vendored JavaScript | Everything the app shell can do | Pinned versions plus SHA-256 checked by a test (§12.6) |
| R8 | Scanner or watcher exhausts resources | Local slowdown | Entry cap, depth cap, ignored folders never scanned or watched (§7, §8) |
| R9 | Swap-to-symlink race between resolution and open | One out-of-root file read | **Accepted**: needs a local attacker with write access to the root |
| R10 | A sandboxed HTML page makes outbound network requests | The page's own content can be sent out; it cannot read other served files | **Accepted**: the page is user-supplied and could do so in any browser |
| R11 | OS watcher limits (inotify watch limit, FSEvents differences) | Live reload silently stops | Detect and tell the user: live reload disabled banner (§8.5) |
| R12 | Browsers allow about 6 HTTP/1.1 connections per host; each tab holds one SSE stream | Many tabs on one server can stall requests | **Accepted**; server caps SSE streams at 32 (§8.3) |
| R13 | Dev-use assumption: someone runs it on an untrusted multi-user machine | Other local users can reach the port | Out of target (§1.1); documented |
| R14 | `--all-worktrees` serves the directories that git metadata names | A `.git/worktrees/*/gitdir` file is data of the repository (an unpacked archive can carry a forged one), so it decides which directories are listed next to the root | Opt-in flag. A worktree is mounted only when its directory exists and holds its own `.git`; every other rule (whitelist, visibility, symlinks, sandbox) applies inside it unchanged (§12.2, §12.3); every mount is printed at startup and counted in the §9.2 warning. **Accepted**: the user asked for it |

## 5. User Experience

### Start server

```bash
dbr .
dbr ./docs --port 8080
```

### UI

```text
┌─────────────────────┬──────────────────────────────┐
│ Files               │ Preview                      │
│                     │                              │
│ ▼ project           │ # Architecture               │
│   README.md         │                              │
│   CLAUDE.md         │ Web → API → Database        │
│   ▼ docs            │                              │
│     architecture.md │                              │
│     flow.html       │                              │
│     api.md          │                              │
│   ▼ plans           │                              │
│     migration.md    │                              │
└─────────────────────┴──────────────────────────────┘
```

Clicking a file updates the preview without reloading the entire application.

### Sidebar width

The width of the file list can be changed by dragging the divider between the list and the preview (mouse or touch). The divider is also a keyboard control: focus it, then Left and Right change the width by 16 px (48 px with Shift) and Home restores the default. A double click restores the default of 300 px. The width stays between 180 px and 60% of the window, even when the window is resized, and is remembered in the browser's `localStorage` (key `docs-browser.sidebarWidth`). A stored value is used only if it is exactly a plain integer of two to four digits (no spaces, sign or leading zero) and is then clamped to the limits; anything else gives the default. The width the user chose is kept when the window shrinks and comes back when it grows again. A drag follows one pointer, moves the divider by exactly the distance the pointer moved, and ends on release, cancel, lost pointer capture or the window losing focus. While dragging, the preview iframe cannot swallow the mouse. Added after the first release plan, on request, 2026-11-24 (AC-70, T-3.5).

**Hiding the file list** (AC-147): a button at the left end of the tab bar, or the `b` key, hides the list and its divider so that the preview gets the whole width, and shows them again. The choice is remembered (`localStorage`, key `docs-browser.sidebarHidden`); `Reset to defaults` shows the list. `/` shows a hidden list before it focuses the search box. While the list is hidden the tab bar stays, even with no file open. **In a frame of another page** (`--allow-frame`, §12.5; AC-150) the list is only there to choose: it shows when no file is open, and goes when one opens, also one named in the address. Opening in a new tab (`Ctrl`/`Cmd` click) leaves it. The button and `b` still toggle it, and neither reads or writes the remembered choice, which belongs to the viewer on its own. An `Escape` that closes nothing in the viewer, also one pressed inside an HTML preview, is announced to the top page as the message `{ type: 'docs-browser-escape' }`, which holds nothing else, so that page can close the frame.

### Deep-link behaviour

- Selecting a file updates the address bar, e.g. `http://127.0.0.1:4747/?file=docs/architecture.md`.
- Opening that URL (or pressing refresh) loads the app with that file already selected and previewed.
- The sidebar auto-expands all ancestor folders of the selected file and highlights it.
- Browser Back/Forward move between previously viewed files.
- Heading anchors use the URL hash: `/?file=docs/architecture.md#data-flow` scrolls to that heading.
- File names with spaces, CJK or other non-ASCII characters work; the `file` value is percent-encoded in the URL.

### Path identity

Everywhere a file path appears (tree, `?file=`, API, SSE events) it is the **listed path**: the path as it appears in the tree, relative to the root, using `/`. A file reachable through an in-root symlink has one listed path per route (e.g. `docs/a.md` and `link-in/a.md`). Events for such a file are delivered for every listed path (§8.2).

## 6. File Rendering

### Markdown

Supported: `.md`, `.markdown` (extension matched case-insensitively). Files are read as UTF-8; invalid bytes are replaced and a banner "File contained invalid UTF-8" is shown.

Render: headings, tables, task lists, code blocks, links, images, GitHub-flavored Markdown. Task lists need the `markdown-it-task-lists` plugin (vendored, §12.6).

**Raw inline HTML inside Markdown is disabled, with no opt-in in the MVP** (`markdown-it` option `html: false`). Rendering it in the app origin would bypass the isolation below (D3).

**Links:**

- Allowed schemes: `http`, `https`, `mailto`, and relative links. Any other scheme (`javascript:`, `data:`, `vbscript:`, `file:`) renders as inert text with no `href`.
- Relative links to a supported file (`.md`, `.markdown`, `.html`, `.htm`) switch the preview in-app and update the URL without a full page load.
- Relative links to any other whitelisted file open `/files/<path>` in a new tab; the sandbox header (§12.4) may stop a built-in viewer from rendering. Accepted.
- Relative links that resolve outside the root, or to a file that is not whitelisted or not visible, render as plain text (D5).
- External links open in a new tab with `rel="noopener noreferrer"`.
- Link targets are percent-decoded once before resolution.
- Heading anchors use a GitHub-compatible slug: lowercase, punctuation stripped, spaces to `-`, duplicates suffixed `-1`, `-2`; non-ASCII letters (e.g. CJK) are kept. The slug is computed from the heading's rendered text, and the element id carries the prefix `user-content-` (as on GitHub) so that a heading such as `# Tree` cannot clobber an element of the page; URL hashes stay unprefixed. The slug function lives in `frontend/lib.js` and is unit-tested. Opening a file starts at the top of the page; only a hash scrolls, and only after images have loaded (bounded wait).

**Images:** a relative image path is resolved against the directory of the Markdown file that contains it, then rewritten to `/files/...`. `https` images are allowed by the app-shell CSP (§12.5).

### Theme

Light mode keeps the system look. When the system is in dark mode the page uses the Dracula palette: background `#282a36`, text `#f8f8f2`, links `#8be9fd`, code blocks with the Dracula highlight.js style, Mermaid diagrams with Dracula colours, and rainbow headings (h1 to h6 in red, orange, yellow, green, cyan, purple). A change of the system setting while the page is open re-renders the Mermaid diagrams. The sun/moon button in the bar at the bottom of the file list, next to the settings button, switches between light and dark and the choice is remembered in `localStorage` (`docs-browser.theme`, values `light` or `dark`, anything else is ignored); until it is pressed, and after `Reset to defaults`, the page follows the system. Quote text has a contrast of at least 7:1 against the page.

### Mermaid

Blocks with the `mermaid` language tag render as diagrams. Mermaid runs with `securityLevel: 'strict'`. If a block fails to parse, that block shows an error box containing the parser message and the source; the rest of the page still renders.

A diagram may set its own fill colours (`style X fill:#fff3cd`). After a diagram is rendered, the viewer measures the text of every node and cluster against that shape's own fill and, when the contrast is below 4.5:1 (WCAG AA), changes the text to a dark (`#1e1f29`) or a light (`#f8f8f2`) colour, whichever reads better; text that is already readable is left alone. This applies in light and in dark mode. Fills with no colour or that are mostly transparent are skipped.

### HTML

Supported: `.html`, `.htm`.

HTML **must** render inside an `<iframe>`:

```html
<iframe
  src="/files/docs/flow.html"
  sandbox="allow-scripts allow-popups"
  referrerpolicy="no-referrer">
</iframe>
```

- `allow-same-origin` is **never** granted: the page runs in an opaque origin, so its scripts cannot read the parent DOM or call `/api/*` as the app.
- `allow-top-navigation` and `allow-forms` are never granted.
- **The iframe is not the only protection.** Every response from `/files/*` also carries `Content-Security-Policy: sandbox allow-scripts allow-popups`, so the same restrictions apply when someone opens `/files/docs/flow.html` directly as a top-level page (§12.4).

Local relative assets work, because `<img>`, `<link rel=stylesheet>` and `<script src>` loads do not require CORS:

```html
<img src="./diagram.png">
<link rel="stylesheet" href="./style.css">
<script src="./app.js"></script>
```

**Accepted limitation (D4):** a sandboxed page has an opaque origin, so `fetch()`, `XMLHttpRequest` and web-font loads of relative files from inside the HTML fail. There is no opt-in flag in the MVP (§14).

### Other states

- A deep link to a file of an unsupported type shows "Unsupported file type".
- A file larger than 5 MiB is not rendered by `/api/file`; the preview shows "File too large".
- Navigating inside the iframe (a link between two HTML pages) stays in the iframe and does not update the address bar. Accepted.
- API errors and a lost server connection: see §8.5.

## 7. File Tree

The sidebar:

- Scans directories automatically
- Lists folders and the files of the **listed** types only: the documents (`.md`, `.markdown`, `.html`, `.htm`), the images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`), `.pdf` and the text previews `.json`, `.yaml`, `.yml`, `.csv`, `.jsonl` (§7.4). SVG is served but not listed, because it can carry script.
- Collapses and expands folders
- Sorts folders before files
- Hides folders that contain no supported file at any depth

### 7.1 Visibility and the served-extension whitelist

**Visibility.** A relative path is *visible* when none of its components is a dot-prefixed name and none equals, **compared case-insensitively**, one of the ignore-list names `.git`, `node_modules`, `dist`, `build`, `.cache`.

- `--include-hidden` makes dot-prefixed components acceptable. The five ignore-list names are **always** excluded, even with `--include-hidden`; there is no override for them. `--ignore NAME` (§9.1) adds names to this list and cannot remove any of them.
- Visibility is evaluated on **both** the listed path and the canonical path (§12.2). A symlink named `public` that points at `.git` is therefore not visible.

**Served-extension whitelist (D7).** `/files/*` serves a file only when its extension, compared case-insensitively, is one of:

```text
html htm md markdown css js mjs svg png jpg jpeg gif webp avif ico bmp woff woff2 ttf otf
```

Any other extension, including no extension, returns 404 even if the path is visible. `/api/file` additionally accepts only `md` and `markdown`. Consequences: `.env`, `.json`, `.txt`, keys and other secrets are never served in either mode. The one exception is a data file (`.json`, `.yaml`, `.yml`, `.csv`) that the user allowed for this run (§7.4).

`--include-hidden` therefore makes only **whitelisted files under dot-prefixed folders** (such as `.github/README.md`) visible and readable. That residual exposure is accepted (D8).

### 7.2 Symlinks and limits

- Symlinks whose canonical target is inside the root are listed and followed (D10); others are not listed (§12.3).
- The scanner stops at 50,000 entries and the UI shows a "Tree truncated" banner. Maximum directory depth is 64.
- The tree and the file index are built in memory and cached (§10.2).
- With `--all-worktrees`, the listed roots are the served root plus the worktree mounts of §7.6; the entry cap below is shared by all of them.

### 7.3 File name filter and full-text search

The top of the file list has a search box with a `Names` / `Contents` switch inside its right end, and a row of three list controls: expand all, collapse all and wrap. A bar at the bottom of the list holds, from the left, a `?` button that opens the list of shortcuts, the theme button and the settings button. The `/` key focuses the box (when no other field has focus) and `Escape` clears it.

- **Names (default):** typing searches the file paths fuzzily: the letters of each word must appear in order, in any case (`arcmd` finds `docs/architecture.md`), and every word of the query must match. The tree is replaced by a flat list of the matching files, best match first, each with its badge and its full path (folder part dimmed, matched letters marked). A plain substring beats scattered letters, a match inside the file name beats one in a folder name, a match at the start of a word beats one in the middle, gaps cost points, ties go to the shorter then the alphabetically first path. At most 200 files are listed, then a line says how many more match. With no match the list says "No file name matches"; clearing the box brings the tree back with the folders as the user had them.
- **Contents:** typing (after 250 ms, at least two characters) calls `GET /api/search` and replaces the tree with a result list: the path, the number of matching lines and up to three lines with the hit marked and the line number. Clicking a result opens the file. The tree comes back when the switch returns to `Names`. A tree event while a content search is shown repeats the search.
- **Favorites:** every file row and folder row has a star (`☆`; `★` when starred). The star, and on a folder row the expand and collapse buttons, sit in one group at the right edge of the row and are always there, faint (about 35 % opacity); they show in full while the row or the button is hovered, and a starred star always shows in full. Starred paths are listed in a Favorites section above the tree, in the order they were starred; the section is hidden when the list is empty. A file entry opens the file; a folder entry opens every folder on its way and the folder itself, and scrolls it into view. The stars are kept per served root in `localStorage` (key `docs-browser.favorites.<rootKey>`, an array of paths); entries that no longer exist are not shown but stay stored. `Reset to defaults` clears them (AC-100).
- `Expand all` opens every folder, `Collapse all` closes every folder; the choice is remembered like a manual click. Every opened or closed folder is also remembered in this browser's `localStorage`, per served root (the key comes from `/api/version` as `rootKey`, a hash that never shows the path); on the next load those folders open again, and folders that no longer exist are dropped. `Reset to defaults` clears the remembered folders of every root (AC-92).
- Each file in the list carries a type icon: the Material Icon Theme icon for its type (`markdown`, `html`, `image`, `pdf`, `json`, `yaml`, `csv`), copied into `frontend/icons/` and served from `/icons/` (MIT licence, kept as `frontend/icons/LICENSE-material-icon-theme.txt`). Its type name is its tooltip (`Markdown`, `HTML`, `Image`, `PDF`, `JSON`, `YAML`, `CSV`). The CSV icon was drawn for this project, not taken from the Material Icon Theme. The same icon appears in the fuzzy name list and the Favorites list (AC-103).
- Each folder shows two small icon buttons (always there, faint until the row or the button is hovered): the expand icon opens the folder and everything inside it, the collapse icon closes them. In the nowrap mode (`Wrap` off) the tree scrolls sideways and this button group, with the stars, stays at the right edge of the list while names scroll under it. Clicking a button does not toggle the folder itself. The expand icon is two chevrons pointing away from each other (up and down), the collapse icon a framed box with a minus in front of a second frame; the toolbar buttons and the folder buttons use the same two icons, drawn as SVG lines in the text colour so that they follow the theme (light and dark).
- The three list controls (the expand-all and collapse-all icons, wrap `↵`) sit on one line in the default 300 px list, left aligned.
- The wrap button switches long names between wrapping and one line per name shown in full (the list then scrolls sideways). Selecting a file only scrolls the list vertically, never sideways. The search box and the buttons are outside the scrolling part, so they stay in place however far the list is scrolled sideways; the outer panel snaps back to 0 if a browser scrolls it. In a very narrow list (180 px) the buttons wrap onto a second line. Every file and folder has a tooltip with its full path. The folder icon buttons sit right after the folder name, not at the right edge.
- Each folder has a small icon, closed or open: the Material Icon Theme `folder-base` and `folder-open` icons from `frontend/icons/`, shown as the folder's background (AC-75).

- **File information:** a thin bar under the preview (hidden while no file is open) shows `Created <date time>` and `Modified <n minutes ago>` (the tooltip is the full time) and, at the right, for a file inside a git repository: `⎇ <branch>`, `Committed <ago> · <short hash>` with the commit subject, or `Not committed yet`, and `● uncommitted changes` when the file differs from its last commit. `Created` is the file system's birth time and is left out where it is not available; it is the time the file appeared on this computer, so a freshly cloned or synced file shows that day, not the day it was written. The bar is filled again after every reload caused by a change on disk. It appears for Markdown and HTML pages alike. On a loopback bind the bar also has an `Open in VS Code` link (`vscode://file/<absolute path>`, percent-encoded per path segment); the server sends the absolute path in `/api/info` (`absolutePath`) only when bound to loopback, so a non-loopback bind shows no link (AC-93, AC-94).
- **Version:** the bar at the bottom of the file list shows `v` and the version of the running server (for example `v0.2.0`) at its right end, in small muted text; the tooltip is `dbr v0.2.0`. An untagged build also shows its short commit hash after the version (`v0.4.0 · e708566`, tooltip `(build e708566)`); a tagged build shows the version only (`/api/version` returns `build`, null for a tagged build). It comes from `GET /api/version`, so after an upgrade a page left open shows the new number only once it is reloaded.

- **Git states in the tree:** a file row has the state of `GET /api/status` (§11) as a 2 px bar at its left edge, in the edit-mark colours: green changed and not staged (`u`), blue staged (`s`), amber new, not in HEAD (`n`). The states are fetched on `tree`, `changed`, `resync` and `git` events (§8.3), not on each scan (AC-139, UT-60). Folders show no state in this version.

### 7.4 Outline and settings

- **Outline:** for a Markdown file with headings, a small `☰` button sits at the right end of the tab bar, just left of the copy menu button, so it never covers the page's text or tables. Hovering it shows the heading list below the bar (indented by level, in the same colours as the headings in dark mode; the section being read is highlighted with a background and bold text, without a coloured side border); clicking a heading scrolls to it and sets the `#hash`. Contents links inside a document (`[x](#some-heading)`) jump the same way: the link is matched to a heading id exactly, or, failing that, ignoring the invisible emoji selectors (U+FE0E, U+FE0F), the joiner (U+200D) and leading hyphens, because headings such as `🛡️ Title` keep those characters in their id while many tools leave them out of the link. A contents link whose heading does not exist (an out-of-date table of contents) is shown grey and struck through, with the tooltip `找不到這個標題`, and a click does nothing (the address bar is left alone). Clicking the button pins the list open or closed again (remembered). Files without headings and HTML files show no outline.
- **Copy menu:** while a file is open, a `❐` button at the right end of the tab bar, above the preview, opens a menu with five items: copy file name (`rel.md`), copy relative file path (`docs/subdir/rel.md`), copy relative folder path (`docs/subdir`; `.` for a file at the root), copy full path and copy full folder path. The full paths come from the server (`absolutePath`, sent only to a loopback server, §7.3); without it those two items are disabled. A click copies the text, closes the menu and shows `✓` on the button for about a second. Escape and a click outside close the menu. The menu appears on HTML pages too, and is absent when no file is open (AC-78, AC-106).
- **Copy code:** every code block (not Mermaid) has a small `Copy` button at its top right. It copies the block's text without the button's label and shows `✓` for about a second; a failed copy shows `!`. Diagrams and files without code blocks have none (AC-90).
- **HTML pages** fill the whole right panel: no padding, border or rounded corners.
- **Images and PDF:** an image is shown at its natural size, scaled down to the panel width, straight from `/files/*`. A PDF fills the right panel like an HTML page, in a frame that gets the usual `/files/*` sandbox header (Chromium still renders the PDF there, measured). The tree marks them `IMG` and `PDF`. Both show the file information bar (AC-95).
- **Git-ignored entries:** a file or folder that git ignores (by `.gitignore`, `.git/info/exclude` or the global excludes file) is shown in gray in the tree, as VS Code shows it; a tracked file is never gray, and an untracked file that is not ignored keeps the normal colour. The mark comes from `GET /api/tree` (`"ignored": true`, only on ignored entries) and is computed at each scan with one `git ls-files` run (no clean filter or textconv runs, a 2-second limit like `/api/info`; outside a repository nothing is gray). Ignored entries are still listed and openable as before (AC-110, UT-36).
- **Edit marks:** in the Markdown preview (two changed blocks that follow each other share one bar, which runs down over the gap between them; with the changed line numbers of each changed block in a narrow margin left of its bar, as runs such as `4–5` and `8`, each run in the colour of the state of its own lines (green not staged, blue staged, amber new), so a block with a staged and a not-staged line shows both colours in its margin while its bar shows the block's state, where not staged wins; a block with only committed lines shows none), and on the lines of a JSON, YAML, JSONL or CSV file (not HTML), of a file inside a git repository, each top-level block (paragraph, heading, list, table, quote, code block, Mermaid diagram, rule) whose lines differ from the last commit gets a bar at its left edge: green when a line is changed and not staged, blue when changed and staged (a line that differs from the index is not staged), amber when the file is new and not committed (every line is new). A block with an unchanged line shows no bar. On hover, a popover next to the block shows `Uncommitted changes, staged` or `Uncommitted changes, not staged` (or `New, not committed` for a new file), then the newest committed time of its lines as `N minutes ago`; a block with only committed lines shows only the time. The author's name is shown before the time, as `Ann, 57 minutes ago`: the author and time of the block's newest committed line (`git blame`'s `author`). A block with only committed lines shows the author and the time. The marks come from `GET /api/marks` (§11), computed on each open of a file, so a change is seen after a reload or a live update. Deleted lines have no mark in this version. A file that is ignored or outside a repository has no marks. A file that is not in HEAD and not ignored (untracked, or staged but not committed) is new: every line is `n`, and the preview shows its blocks as above (AC-112, AC-135, UT-38, UT-39, UT-40, UT-56). The numbers are drawn by CSS from each run's `data-text`, so they are not part of the block's text, its selection, its heading or its outline (AC-136).
- **JSON, YAML and CSV:** a `.json`, `.yaml`, `.yml`, `.csv` or `.jsonl` file is listed with its type icon and shown as text in the preview. JSONL (one JSON value per line) has its own badge, reuses the JSON icon, and is not highlighted, because a JSON highlighter would flag every line after the first (AC-111, UT-37). JSON and YAML are highlighted; CSV is a table (next bullet); JSONL is highlighted as JSON line by line. The text comes from `/api/file`, with the same reader and the same 5 MiB cap as Markdown; `/files/*` refuses these types by default, so an HTML page cannot load them. **Allowing a data file:** when a page asks `/files/*` for one, the server answers `404` as before. If the request has `Origin: null` (what a browser sends for a `fetch` made by a sandboxed page), it remembers the file (at most 20 wait; the oldest is dropped) and sends a `denied` event with its path; a request without `Origin` (an image, a link, a script tag) is refused quietly and raises nothing. The viewer then shows a prompt above the preview, `A page in a preview asked to read <path>. Open now: <page>.`, with `Allow this file` and `Ignore` (names written as text only). `Allow this file` calls `POST /api/allow?path=<path>`, and the HTML page reloads and can read that one file. The permission is kept in memory only, so a restart clears it; `Ignore` just hides the prompt. A file that was never refused cannot be allowed. No YAML or CSV is parsed and nothing is reformatted (AC-98, AC-97, AC-107).
- **CSV table:** a `.csv` file is shown as a read-only table, like a spreadsheet. Column letters `A`, `B`, `C` … and row numbers sit at the edges; the first row is a header, and the column letters and the header stay at the top while the table scrolls; the row numbers stay at the left. Numbers are right-aligned. Each column has its own tint from a rainbow palette (six tints, cycling), stronger in the header. Cells are written as text only, so a `<b>` in a cell is shown as typed. The view always uses the whole right panel, width and height, as an HTML page does; a table narrower than the panel stretches to fill it, and a wider one scrolls inside the frame. The file is parsed in the browser: quoted fields may hold commas, quotes (`""`) and line breaks, a byte order mark is dropped, and a final line break adds no row. At most 1000 rows are shown, with a note of the total. Empty files say so (AC-104, UT-31).
- **Settings:** the `⚙` button in the bar at the bottom of the file list opens a dialog with: wrap long names, keep the outline open, use the full width for Markdown, and `Reset to defaults` (also resets the sidebar width). The dialog closes with `×`, `Esc` or a click outside. Everything is stored in `localStorage` of the browser only. The theme is switched with its own button (§6 Theme), not in this dialog; `Reset to defaults` also returns the theme to the system setting.

- **Full-screen diagram:** every rendered Mermaid diagram has a small `⤢` button (a text glyph, so that a diagram stays the only `<svg>` in its block) at its top right (dimmed, full strength on hover or focus). It opens a copy of the diagram over the whole page, fitted to the window (at most 400 %). Dragging with the left mouse button pans; the mouse wheel (or a trackpad pinch) zooms around the pointer, so the point under the pointer stays under it; the zoom stays between 5 % and 2000 %. A bar at the top right has `−`, the zoom level, `+`, `Fit` and `×`; a double click and the key `0` also fit, `+` and `-` zoom. `Esc` or `×` closes it; while it is open the other page shortcuts are ignored. Diagrams that failed to render have no button. The copy keeps the diagram's colours.
- **Scroll position of a text preview:** the rows of a JSON, YAML or JSONL preview are a virtual window (§11 is not involved): the spaces above and below it give the full height. The scroll position follows the reader's scroll exactly, so a scroll of 25 px moves the page by 25 px and never jumps to another part of the file: `.text-preview` sets `overflow-anchor: none`, so the browser's scroll anchoring does not adjust the scroll position when the spaces change height (AC-140, UT-61).

- **Image viewer:** a click on an image in the preview opens it in the same full-screen viewer as a diagram (the page behind it is not scrolled). This covers a Markdown image and an image file opened from the tree; the images of an HTML page live in a sandboxed frame and are not covered, and an image inside a link, the small tree badges and an image that failed to load do not open it (an image inside a link keeps its link). An image has a zoom-in cursor, and `Enter` on a focused image opens it too. The viewer shows the picture at its natural size, or scaled down so that all of it is inside the window (92 % of each side) when it is larger, never above 100 %; `Fit` and a double click and `0` go back to that size. A trackpad pinch (a wheel event with `ctrlKey`) or the wheel zooms around the pointer, a drag pans, `+` and `-` zoom, and `Esc` or `×` closes it, exactly as for a diagram; the zoom stays between 5 % and 2000 %. The viewer's name and its close button say `Image` while it shows an image. The computation is shared: `fitScale(viewW, viewH, w, h, cap)` and `zoomView(view, factor, cx, cy)` in `frontend/lib.js` (UT-55).

The server searches on demand, with no index. It walks the listed `.md`, `.markdown`, `.html` and `.htm` files, resolving every one through the resolver (§12.2) with the `/files/*` rules, so hidden folders, the ignore list, out-of-root symlinks and other extensions are never searched. A file reachable through several in-root symlinks is searched once, under its first listed path. Matching is a plain substring test per line, ignoring ASCII case (other letters are matched exactly). HTML is searched by its text with the tags removed. Limits: query 2 to 200 characters, files over 5 MiB skipped, at most 100 result files, 3 lines per file, 256 MiB read per search; hitting a limit sets `truncated`.

### 7.5 Tabs and keyboard shortcuts

- **Tabs:** a tab bar above the preview lists the open files (hidden when none is open). The active tab has a lighter background and a 2 px accent line under it, and shows its `×`; the other tabs are plain text and show their `×` only when hovered. A plain click on a file (list, search result, link inside a document) replaces the active tab; a command-click or control-click, or a middle click, opens the file in a tab of its own. A file that is already open is activated instead of being opened twice. Each tab remembers its scroll position. A tab closes with its `×`, a middle click, or `Alt W`; closing the active tab activates its right neighbour (else the left one), closing the last one shows "Select a file from the list". Tabs with the same file name show the folder as well, the full path is the tooltip. The tab list and the active file are kept in the browser's `localStorage`, per served root (key `docs-browser.tabs.<rootKey>`, the same `rootKey` as the remembered folders), so a reload and a restart of the server or the browser reopen them. A bare address (no `?file=`) opens the remembered active file; a file named in the address wins. Stored paths that no longer exist are dropped. `Reset to defaults` clears them with the remembered folders (AC-99). A tab can be pinned with the pin button on it (the pin is faint until hovered; a pinned tab always shows it). Pinned tabs come first, keep their order, and show a short name; a pinned tab has no close button, so `×`, a middle click and `Alt W` leave it open, and it is never replaced by a plain click (that opens a new tab instead). Unpinning makes it an ordinary tab again. The pinned paths are stored with the tabs (AC-101). The address bar always shows the active tab; the browser's back and forward buttons act like a plain click.
- **File path:** under the tab bar, a bar shows the path of the open file (relative to the root), above the preview and outside its scrolling area, so it stays in view. The file name is always whole; when the folders do not fit, they shorten from the left to the longest run of last folders that fits, with `…/` in front (`…/guides/api/`); when even the last folder does not fit, it is cut at its end with an ellipsis, and at the narrowest width the file name is cut the same way. The tooltip is the full path once the server has sent it. The bar is hidden when no file is open (AC-127, UT-46).
- **Shortcuts** (single keys work when no text field has focus and no dialog is open): `/` focuses the search box of the file list; `Cmd/Ctrl K` or `p` opens quick open (a box over the page that lists the file names matching the typed letters, best first; `Enter` opens the selected file in the active tab, `Shift Enter` in a new tab, the arrow keys move the selection, `Escape` closes); `[` and `]` previous and next tab; `Alt W` or `q` close the tab (a pinned tab stays); `j` and `k` scroll down and up by 80 px; `g` and `G` go to the top and the bottom; `b` hides or shows the file list; `f` finds in the open document (7.7); `o` keeps the outline open or closed; `d` switches light and dark; `c` copies the file name; `?` opens the list of shortcuts (also with the `?` button at the bottom left of the file list and in the settings dialog); `Escape` closes it. `Cmd W` is left to the browser, which does not let a page take it.
- **Shortcuts inside an HTML preview** (AC-146): a key pressed while the focus is in the page goes to its frame, which the viewer cannot listen to, so the script of §8.4 passes the shortcuts on over its channel and stops the browser's own action. The page comes first: a key whose default action it prevents, or that it keeps from reaching its window, is not passed on, and a single key is not when a field of the page has the focus. A page that uses such a key without preventing the default action gets it as well as the viewer. `j`, `k`, `g` and `G` are not passed on: the script scrolls the page itself by the same steps. As with the arrow keys, what scrolls is the innermost element around the last click that can scroll up and down, or else the page; when the page itself does not scroll and nothing was clicked, it is the element in the middle of the window. Not covered: the cases of §8.4 in which the script is not there, a frame inside the page, and a PDF, which the browser's own viewer shows.

### 7.6 Worktree mounts (`--all-worktrees`)

Off by default: without the flag nothing in this section applies, and no `git` command runs for it. With `dbr --all-worktrees`, the git worktrees that belong to the served root are listed in the same tree, so one page shows every checkout.

- **Repositories searched.** A repository is a folder that holds `.git` (a folder, or a file as in a worktree). They are (a) every repository inside the served root, at any depth: the scanner already lists their files as part of the root, and now their worktrees are looked for as well; folders are visited under the rules of §7.1 (hidden, ignored and `node_modules` folders are not entered, symlinks are not followed, depth 64); (b) the repository around the served root, found by walking up to the first `.git` (as in §9.1); (c) the same search inside every mounted worktree, so the worktrees of a sub-repository of a worktree are found too. This repeats until nothing new appears. Each repository is examined once (compared by canonical path); at most 256 are examined.
- **Worktrees.** For each repository, `git worktree list --porcelain -z` runs (2-second limit, no prompt, no optional locks, as `GET /api/info`, §11). A path is canonicalized before it is compared (`/tmp` and `/private/tmp` are one). A worktree is **skipped** when: it is the repository itself; it is bare or prunable; its folder is missing or is not a folder; it does not hold its own `.git`; or its root is already listed, meaning it is the served root or another mount, or lies inside one of them where it is visible (§7.1). A worktree under a hidden or ignored folder of a root (`.claude/worktrees/x`, `.worktrees/x`) is **not** listed by that root, so it is mounted. When the served root is a subfolder of its repository (`dbr repo/docs`), the mounted root of each worktree is the same subfolder (`<worktree>/docs`), and a worktree without it, or where it is a symlink that leaves the worktree, is skipped. At most 32 mounts; the rest are skipped with a warning.
- **Mount.** A mounted root is a root in every sense of §12: it has its own canonical path, its own visibility check on the paths relative to it (its own absolute path may contain dot folders), its own scan, and its own symlink rule. Its files are listed and served under `@worktrees/<label>/<path inside the worktree>`. The served root keeps the empty prefix: its paths, `?file=` URLs and the storage of tabs, favorites and folders are the same as without the flag.
- **Label.** One path component built from the name of the worktree folder: every character other than a letter, a digit, `.`, `_`, `+` or `-` becomes `-`, leading dots are removed, and a label that is empty, is an ignored name (§7.1, `--ignore`) or would be hidden gets the prefix `wt-` (a worktree folder named `build` becomes `wt-build`), and an empty one becomes `worktree`. Labels are given in the order of the mounts' canonical paths, so they do not depend on the order git lists the worktrees in; a label already taken gets `-2`, `-3` and so on. The mounts are then shown and scanned in label order. A label is the same on every start while the set of worktrees is the same, because tabs and favorites store the path.
- **Reserved name.** With the flag, `@worktrees` as the first component always means the mounts: a file or folder of that name in the served root is neither listed nor served, and `@worktrees/<unknown label>/...` is a 404.
- **Tree.** `@worktrees` is a folder after the other folders of the root, with one folder per mount. A mount with nothing to list is left out.
- **Entry cap.** The cap of §7.2 is one count for the served root and all mounts: the served root is scanned first, then the mounts in label order.
- **Rebuild and failure.** A rebuild scans every root again. A mounted root that cannot be listed (its worktree was removed) drops only its own subtree; the other mounts and the served root keep their entries.
- **Finding worktrees again.** While the server runs, discovery runs again when a worktree is probably added or removed: (a) anything changes in the `worktrees` folder of the common git folder (`git rev-parse --git-common-dir`) of a repository that was examined, which is what `git worktree add`, `remove`, `move`, `prune` and `repair` touch; (b) a mounted folder itself disappears (deleted by hand, so git still lists it, as prunable); (c) the OS reports lost events (§8.2). The run starts after the usual quiet period (§8.2), and once right after the watcher is registered, so a worktree made while the server was starting is not missed. Mounts that exist **keep their label** (a new worktree whose folder has the same name gets `-2`), so the tabs and favorites of the others are untouched. Only when the set of mounts differs does anything change: the resolver is replaced, new roots are watched and gone ones dropped (§8.1), the tree is rebuilt and clients get `tree`; stderr gets `Worktree <label>: <path>` for each new mount and `Worktree <label>: removed` for each one that is gone. A run that finds the same set changes nothing, so the writes git makes in that folder during ordinary work (a commit in a worktree) cost one `git worktree list` per repository. A repository created after startup is found by the walk of that same run, but nothing starts a run for it alone: its own worktrees are noticed at the next run for another reason, or at a restart. A warning that comes again on every run is printed once.
- **Links.** The viewer resolves a relative link or image against the file's own mount (`resolveRelative`, UT-52): `/x.md` means the mount's root, and a `../` that would leave the mount makes the link plain text (D5). An HTML page's own relative URLs are resolved by the browser and may name a file of another mount, as a page can name any file of the served set (R3).
- **No git, or a failure.** When `git` cannot be run, or a repository's listing fails or times out, that repository adds no worktrees, a `warning:` line names it, and the server serves what it has.
- **Startup output.** The first line is unchanged (`Serving <root> at <url>`, AC-01); one line follows for each mount: `Worktree <label>: <canonical path>`.

### 7.7 Find in the open document

`Cmd/Ctrl F` belongs to the browser and searches the whole page, the file list included. `f` opens a box over the preview that searches the open document only (AC-148): every match is marked, the current one in another colour, with its number and the count; `Enter` and `Shift Enter` (or the two buttons) go to the next and previous match, around the ends; `Escape` closes and removes the marks. ASCII case is ignored; other letters must be equal. At most 2000 matches are counted (`2000+`).

- A match may span inline elements (a highlighted word) but not two blocks.
- A text preview (YAML, JSONL, the Text view of JSON) builds only the rows near the view, so the lines of the whole file are searched and rows are marked as they are built.
- A JSON tree has `Find in tree`: `f` puts the focus there instead.
- A CSV table is searched in the rows it shows (the first 1000).
- An HTML page searches and marks itself, with the script of §8.4 and the same code (`frontend/find.js`). Not covered: the cases of §8.4 in which the script is not there, and a frame inside the page. An image and a PDF have no box.
- When the file is drawn again the search runs again, keeps the number of the current match and does not move the reader. Opening another file closes the box.
- Marking uses the CSS Custom Highlight API and leaves the document as it is; a browser without it counts and scrolls but marks nothing.

## 8. Live Reload

The server watches the root and pushes events to the browser.

### 8.1 Watch scope

- The OS watch is registered on the canonical root, recursively, with `notify::Config::default().with_follow_symlinks(false)` (set on the `notify::RecommendedWatcher` itself). This setting is **required**: measured in T-0.3 (`docs/spikes/T-0.3.md`), on Linux the default `follow_symlinks: true` delivers events for files outside the root, reported as `outlink/o.md`. With `false`, in-root symlink targets are covered by the single root watch and out-of-root targets produce no events, on both macOS and Linux (D10). Measured on the raw `RecommendedWatcher` in T-0.3, and verified end to end by AC-57 (M4): changing `follow_symlinks(false)` to `true` makes AC-57 fail on Linux.
- Event paths are mapped to root-relative paths **lexically** (strip the canonical root prefix); `canonicalize` is not used on event paths, because a deleted path cannot be canonicalized.
- Event paths are **real paths**: with `follow_symlinks(false)` an in-root link target is always reported under its real path (`docs/a.md`, never `link-in/a.md`), so the `aliases` map in §8.2 is mandatory, not an optimisation.
- Events whose relative path is not visible (§7.1) are dropped. `notify` has no exclude option, so ignored directories are filtered from events but **may still be watched by the OS** (measured on Linux: 208 inotify watches for a tree where only 3 directories are visible). This is accepted for the MVP (a recursive watch also covers directories created later); the watch-limit failure is handled in §8.5. Per-directory non-recursive watches are future work (§14).
- With `--all-worktrees` (§7.6) one watcher is created and every mounted root is registered on it, except a mount that lies inside a root that is already watched (that recursive watch covers it). An event path belongs to every root whose path is a prefix of it; it is mapped to that root's relative path, checked for visibility **there**, and turned into a listed path by the root's prefix. A mounted root that is removed rebuilds the tree (§7.6).
- With `--all-worktrees` the `worktrees` folder of every examined repository's common git folder is watched too (§7.6). When it lies inside a watched root, that root's recursive watch already covers it (the events are noticed before the visibility filter drops them, because `.git` is never visible). When it lies outside every root (a bare repository), it is registered on its own, not recursively; while the folder does not exist yet its parent is watched, not recursively, so that its creation is seen, and the watch moves to it afterwards. Roots and watches are added and dropped while the server runs; a failure to register a new one is a `warning:` and the other watches go on.

### 8.2 State, classification and aliases

The server keeps a **snapshot** (part of the cached tree, §10.2):

- `index`: every visible whitelisted file → `{ canonical_rel, kind }`
- `aliases`: `canonical_rel` → all listed paths that lead to it

After a debounce window (default 200 ms), each affected relative path is classified against the snapshot:

| In snapshot | On disk now | Result |
|---|---|---|
| yes | exists | `changed` |
| yes | missing | `removed` (and the snapshot entry is deleted) |
| no | exists and visible and whitelisted | file added: snapshot updated, `tree` |
| no | missing | ignored |

A created, deleted or renamed **directory**, a `notify` rescan or overflow notice, and any watcher error that signals lost events trigger a full rescan.

Details measured in T-0.3: `notify-debouncer-mini` emits only `Any` or `AnyContinuous` plus a path, with no create, modify, remove or rename kind and no file-versus-directory flag. Treat both kinds as "this path was touched". A directory event is recognised by comparing with the snapshot and by `stat` (a path that was a directory in the snapshot and is now missing). A rename arrives as two events (old and new path) and is not paired. A path created and removed inside one window still arrives; the "not in snapshot, missing on disk" row covers it. A rescan is `DebouncedEventBatch::Rescan` (immediate, not debounced; the enum is `#[non_exhaustive]`, so matches need a wildcard arm); on macOS several can arrive in one burst, and the "at most one rebuild at a time" rule in §8.3 coalesces them. **Changed in M4 (measured, Linux only):** the server's own reads do trigger events. Listing a directory emits inotify access events for it, and `notify-debouncer-mini` forwards them as touched paths; every tree rebuild then caused the next one, forever (an idle Linux server sent a `tree` event every few hundred milliseconds and never sent a keep-alive). macOS FSEvents has no such events, so the macOS suite passed while the Linux suite failed. The watcher therefore consumes raw `notify` events, **ignores every `Access` event** (a read is not a change; `relevance()` in `watch.rs`, covered by UT-12) and debounces itself: after the first event it waits until 200 ms pass without another, and never longer than 1 s. AC-48 and AC-57 now also require an idle server to stay silent for 2 s. Events for paths that are not visible are dropped inside the watcher callback, before they reach the channel, so a storm in `node_modules` or `.git` queues nothing. A removed path is matched against canonical paths and against listed paths, so deleting a symlink removes the entries listed through it.

Every `changed` and `removed` result is delivered once per **listed path** of that file (using `aliases`), so a viewer of `link-in/a.md` is notified when `docs/a.md` changes.

### 8.3 Pipeline and SSE stream

**Git state.** The index, HEAD and packed-refs of each served repository's git folder, and its `refs` folder, are watched (the git folder non-recursively, so `objects/` is never queued; `refs` recursively). A change to one of those names sends `{"type":"git"}` to every stream, even when the served root is a subfolder of the repository, where the git folder is outside the root (AC-137, UT-59). The client re-renders the open file on `git` (AC-138). Serving `/api/marks`, `/api/info`, `/api/status` and `/api/tree` runs no command that writes the index (`GIT_OPTIONAL_LOCKS=0`), so an idle or read-only server sends no `git` event (AC-137).

Order of operations is **update state, then broadcast** (never the reverse):

```text
notify -> debounce -> classify against snapshot -> update snapshot/tree (swap) -> broadcast
```

A `tree` event is emitted only **after** the new tree has been swapped in, so a client that re-fetches `/api/tree` on receipt always sees the new tree. At most one rebuild runs at a time; events arriving during a rebuild schedule exactly one more rebuild. If a rebuild fails (I/O error), the previous tree is kept, the error is logged, and the next event retries. When events were lost (a rescan), `resync` is sent even if the rebuild failed. On shutdown the flag is set with `send_replace`, so a stream that subscribes late still sees it.

`GET /api/events` is a Server-Sent Events stream:

- Messages are JSON: `{ "type": <t>, "path": "docs/architecture.md" }` where `<t>` is `changed`, `removed`, `tree`, `resync`, `unavailable` or `bye`. `path` is present only for `changed` and `removed`.
- A keep-alive SSE comment is sent every 15 s. (Measured: write to delivered debounced batch is 200 to 224 ms with a 200 ms window; the notify-to-browser budget in the live-reload criteria is therefore at least 300 ms for that leg.)
- The broadcast channel is bounded. A subscriber that lags receives one `resync`; the client then re-fetches the tree and the open file.
- The server allows at most 32 concurrent SSE streams; further requests get 503 (§4.1 R12).
- On SIGINT or SIGTERM the server sends `bye` to every stream, closes them and exits (§9.1). Open streams never block shutdown: a 2 s deadline applies.

### 8.4 Client behaviour

- Open Markdown file `changed`: re-fetch `/api/file`. If the text is the same as the one on the page (a touch, or a `git` event), the page is **kept**: only the edit marks are cleared and applied again, the dead-link marks are redone and the file info is read again. If the text differs, the page is rendered again with its height held: before the render the preview's minimum height is set to its current height, and after it the minimum is removed and the scroll position is put back, so the page never gets shorter than the reader's position while Mermaid blocks and images load (AC-141, AC-142, UT-62).
- `git` (8.3): an open Markdown file is handled as above. An open HTML, image or PDF file is **not reloaded** (it does not show git state); only its file info is read again (AC-143). Text previews (JSON, YAML, JSONL, CSV) are rendered again and keep the reader's place by the next rule.
- **The reader's place** (AC-145): drawing the open file again, for whatever reason (an edit, a `git` event, a `resync`, a theme change), replaces the elements of the preview, so the client takes the place before and puts it back after, in one spot for all types: the scroll position of the page and of every scrolled element in the preview (a CSV table, a wide code block), the opened nodes of a JSON tree with the pages of children loaded, and the text and focus of `Find in tree`. A scrolled element is found again by its kind and its number among that kind; when their count changed it is left at its start, and an array item of a JSON tree is known by its index. An image is waited for (at most 3 s) before the position is set. The place is kept while the file is missing or cannot be read, so a save that removes the file and writes it again does not lose it, and it is dropped when another file is opened. An HTML page does this itself (below). **PDF is a limit:** the browser's viewer does not tell its position, so a changed PDF opens at its start again.
- Open HTML file `changed`, **or any changed asset** (CSS, JS, image) while an HTML file is open: reload the iframe and keep its scroll position (AC-144, UT-63). The frame has an opaque origin, so the viewer cannot read or set it; the page does it itself, with a small script that the server appends to an HTML response for the viewer's own frame (12.4). The script reports the position of the page and of every element that was scrolled over a private message channel; after a reload the viewer sends the last report back, and the script applies it until the page has loaded and the position is reached, for at most 3 s, or until the reader scrolls, clicks or types. The position is dropped when another file is opened. It is not kept when the page's own CSP forbids inline scripts, for a UTF-16 file, or when the browser sends no `Sec-Fetch-*` headers (a plain `http` address other than the loopback one).
- Open file `removed`: the preview shows "File no longer exists" and keeps the URL. If the file reappears (a `tree` event includes it), the preview restores itself.
- `tree`: re-fetch `/api/tree`, re-render the sidebar, preserve expanded folders.
- `resync` and every reconnect: re-fetch tree and open file.

### 8.5 Failure behaviour

- If the OS watcher cannot start (for example the inotify watch limit is reached), the server keeps serving, prints `warning: live reload disabled: <reason>` and sends `{ "type": "unavailable" }` on `/api/events`. The UI shows "Live reload unavailable". `watch()` fails synchronously with `notify::ErrorKind::MaxFilesWatch` (display `OS file watch limit reached.`) and a recursive watch can fail partway, leaving a half-registered watcher that silently misses changes: on **any** error from the initial `watch()` the server drops the watcher entirely before reporting unavailable. For `MaxFilesWatch` the warning also suggests raising `fs.inotify.max_user_watches`.
- If an API request fails or the SSE stream closes, the UI shows "Server unreachable, retrying" and keeps the last rendered content; `EventSource` reconnects automatically and the banner clears after the resync.
- On `bye` the UI shows "Server stopped"; because the stream then closes, it is replaced at once by "Server unreachable, retrying" (accepted, it follows the rule above).
- If the browser gives up on the stream (the server answered 503 because it is at its stream limit), the UI shows "Live reload unavailable" and reconnects by hand with a growing delay; it never claims to be retrying while it is not.
- The client opens the event stream before its first fetch, so nothing that changes after startup is missed. A file that answers 404 is marked missing, so a later `tree` event that lists it restores the preview; a pending re-render is cancelled when a `removed` event arrives and is postponed while a navigation is still rendering.

## 9. CLI

```bash
dbr [directory]
```

`directory` defaults to `.`. The command is `dbr`; the project, the package and the repository are still called docs-browser, and there is no `docs-browser` command (AC-109).

Options: `<path>` is a directory (default `.`) or a Markdown/HTML file (see 9.1), `--port <N>` (default 4747, see 9.1), `--host <ADDR>` (default `127.0.0.1`), `--no-open`, `--include-hidden`, `--ignore <NAME>` (repeatable), `--all-worktrees` (§7.6), `--allow-frame <ORIGIN>` (repeatable, §12.5), `--verbose` (alias `-v`), `--help`, `--version`. `--open` is still accepted (hidden) for earlier scripts.

### 9.1 Startup and exit behaviour

- On success, print to stderr a line such as `Serving /abs/root at http://127.0.0.1:4747`.
- Directory missing, not a directory, or not readable: `error: directory not found: <path>`, `error: not a directory: <path>` or `error: cannot read directory: <path>: <reason>`, exit **2**. An unreadable directory is refused instead of silently serving an empty tree.
- Explicit `--port N` already in use, permission denied (port below 1024 without privilege), or address not available: `error: cannot bind <addr>:<port>: <reason>`, exit **1**. No fallback for an explicit port.
- Without `--port`: 4747 is tried first; if it is in use, the next free port from 4748 to 4766 is used and the line `note: port 4747 is busy, using <port>` goes to stderr; if all of those are busy, the OS picks a free port. Any other bind error is reported at once (exit **1**).
- Invalid `--host` or `--port`: clap usage error, exit **2**.
- `--port 0` asks the OS for a free port; the printed URL shows the real port.
- A file argument of any type the tree lists (§7.4): `.md`, `.markdown`, `.html`, `.htm`, the images `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.pdf`, `.json`, `.yaml`, `.yml`, `.csv`, `.jsonl` (SVG is refused): the served root is the nearest enclosing git repository, found by walking up from the file's folder to the first `.git` (a folder or a file, as in a worktree); without one, the file's own folder. No `git` command runs for this. The page opens that file with `?file=<path relative to the root>`, and the line `Opening <url>` is printed. Other file types (for example `.svg`, `.txt`) exit `2` with `error: not a Markdown, HTML, image, PDF, JSON, YAML or CSV file: <path>`; a file that the viewer would refuse (for example a hidden file without `--include-hidden`) exits `2` with `error: cannot open file: <path>: <reason>`. The `Serving` line shows the real root.
- Opening the printed URL in the default browser is the default. `--no-open` turns it off. With a wildcard host (`0.0.0.0`) it opens `http://127.0.0.1:<port>/`. If opening fails (for example on a headless host), print `warning: could not open a browser for <url>: <reason>` and continue.
- No configuration file is read.
- `--ignore <NAME>` (repeatable) hides every file or folder whose name equals NAME exactly, at any depth, in the tree, `/files/*`, `/api/file` and live reload. It adds to the five built-in names (§7.1) and never removes one. A NAME that is empty, contains `/` or `\`, or is `.` or `..` exits `2`. Unlike the built-in names, matching is case-sensitive.
- SIGINT or SIGTERM: close SSE streams (§8.3) and exit **0** within 2 s.
- `--all-worktrees` (§7.6): the worktrees are found before the server starts listening; the line `Worktree <label>: <path>` is printed once for each mount, after the `Serving` line, and `warning:` lines name a repository that could not be listed. While the server runs, a mount found later prints the same line, and one that is gone prints `Worktree <label>: removed` (§7.6). The flag changes nothing else about startup, exit codes or the file argument.

### 9.2 Non-loopback host: warn only (D2)

When `--host` is not a loopback address, print to stderr before serving:

```text
WARNING: binding to <addr> exposes every visible file under <root> to your network.
```

With `--all-worktrees` and at least one mount, the line reads `WARNING: binding to <addr> exposes every visible file under <root> and <n> mounted worktree(s) to your network.` and each mounted path is printed as in §9.1.

The server still starts.

### 9.3 Logging

- Default (stderr): the startup line, warnings, errors, and one line per **denied** request, e.g. `denied: outside-root GET /files/link-out/hosts`.
- `--verbose`: additionally one line per request: `METHOD path status duration`.
- Paths in log lines, **including the directory in the startup, warning and error messages**, are escaped so control characters (CR, LF, ESC) cannot forge log lines. Log writes never panic: they are ignored when stderr is closed.
- `--verbose` logs the request path without the query string.
- No metrics and no log files in the MVP.

## 10. Suggested Architecture (Rust)

The deliverable is a **single self-contained binary**, no runtime dependencies:

```bash
cargo install --locked --git <repo> --tag vX.Y.Z    # `cargo install --locked docs-browser` only if the crate name is free (§15)
dbr .
```

### 10.1 Crates

Versions are chosen in task T-0.1, written to `Cargo.toml` as minor-pinned requirements, and `Cargo.lock` is committed. Measured at T-0.1: axum 0.8.9 (the `/{*path}` wildcard and an SSE route both ran), notify 9.0.0 (needs rustc 1.91, so `rust-version = "1.91"` is set; `notify-debouncer-mini` 0.8.0 was used until M4). `Cargo.toml` also sets `exclude = ["/tests/fixtures", "/.claude", "/target"]`: without it `cargo package` follows the fixture symlink `link-out -> /etc` and reads files outside the project (T-0.5).

| Concern | Crate | Notes |
|---|---|---|
| HTTP server, routing | `axum` + `tokio` | **Wildcard route syntax differs between axum 0.7 (`/*path`) and 0.8 (`/{*path}`).** T-0.1 compiles a wildcard route against the chosen version first. axum's `Path` and `Query` extractors already percent-decode; see §12.2 |
| SSE streams | `futures-util` (`stream::unfold`) | `tokio-stream` and `tower-http` were dropped: the stream is a small `unfold`, and headers are set by one small axum middleware |
| File watching | `notify` (raw events) with a quiet-period debounce in `watch.rs` | `notify-debouncer-mini` was dropped in M4: it forwards the inotify access events that the tree scan itself causes on Linux (see §8.2). §8.2 classifies against the snapshot, because event kinds are not reliable |
| CLI parsing | `clap` (derive) | |
| Embedded frontend | `rust-embed` | |
| Directory scan | `std::fs::read_dir` (`walkdir` dropped in M1: the scanner lists one directory at a time and decides about symlinks itself) | Symlinks are handled manually (§10.3) |
| MIME types | a fixed table in `server.rs` (`mime_guess` dropped in M2: the whitelist is small and fixed) | `.js` must map to `text/javascript`, `.svg` to `image/svg+xml` |
| Open browser | `open` | |
| Serialization | `serde`, `serde_json` | |

Edition 2021 and the release profile (`opt-level = 3`, `lto = "thin"`, `strip = true`, present in `Cargo.toml`) follow the sibling project `claude-code-stats`. `anyhow` was dropped: startup errors use a small `Failure` type that carries the exit code.

### 10.2 State ownership and concurrency

```text
AppState {
  root:           PathBuf                       // canonical, set once at startup
  include_hidden: bool                          // set once at startup
  tree:           RwLock<Arc<TreeState>>        // swapped, never mutated in place
  events:         broadcast::Sender<Event>      // bounded
  sse_slots:      Semaphore(32)
}

TreeState {
  entries:  Vec<TreeEntry>                      // what /api/tree returns
  index:    HashMap<RelPath, FileInfo>          // visible whitelisted files (snapshot, §8.2)
  aliases:  HashMap<RelPath, Vec<RelPath>>      // canonical_rel -> listed paths
  truncated: bool
}
```

- The watcher runs on its own thread and sends raw events into a channel.
- One **state task** consumes debounced events, classifies, builds the next `TreeState`, swaps it in, then broadcasts (§8.3). It is the only writer of `tree`.
- Handlers only read `AppState`; the request path never mutates it.

### 10.3 Backend responsibilities

- Serve the embedded shell for `/` (including `/?file=...`).
- `GET /api/tree`: return the cached tree.
- `GET /api/file`: read a Markdown file after the shared resolver (§12.2).
- `GET /files/*`: read-only serving through the same resolver, whitelist enforced, headers in §11.
- `GET /api/events`: the SSE stream (§8.3).
- **Scanner and symlinks:** list each directory with `read_dir`; `DirEntry::file_type` does not follow symlinks, so links are never followed implicitly. For each symlink entry, call `canonicalize`.
  - Skip it if the target is outside the root, dangling, or not visible (§7.1, both paths).
  - A **directory** symlink whose canonical target is the current directory or **an ancestor of it** is a cycle: it is omitted from the tree.
  - Any other in-root symlink is listed and, for directories, expanded. The same target can therefore appear under several listed paths; the entry cap and the depth cap bound any blow-up.
  - `aliases` records every listed path per canonical path.
- **One resolver:** a single `resolve(root, include_hidden, input)` function (§12.2) is the only code that turns a request path into a filesystem path. Handlers never call `std::fs` with raw input.

### 10.4 Embedded frontend

- Plain HTML and vanilla JavaScript; no bundler for the MVP.
- Pure logic (link rewriting, slug function, URL state, event handling) lives in `frontend/lib.js` so it is unit-tested with `node --test` without a browser.
- Vendored libraries (§12.6): `markdown-it` (`html: false`, tables), `markdown-it-task-lists`, `mermaid` (a single minified build whose file name is pinned), `highlight.js`.
- Debug builds read assets from disk; release builds embed them.

### 10.5 Suggested layout

```text
docs-browser/
├── Cargo.toml / Cargo.lock
├── Makefile                  # help, build, run, test, clean (as in claude-code-stats)
├── src/
│   ├── main.rs               # clap args, startup, exit codes, signals
│   ├── server.rs             # axum routes, headers, Host/Origin, SSE
│   ├── resolve.rs            # the resolver
│   ├── tree.rs               # scanner, visibility, aliases
│   └── watch.rs              # notify, debounce, classify, state task
├── frontend/
│   ├── index.html  app.js  lib.js  style.css
│   └── vendor/               # pinned JS, VERSIONS, CHECKSUMS
├── tests/
│   ├── make-fixtures.sh      # builds the fixture tree (§13.0)
│   └── ...                   # Rust unit and integration tests, node tests
├── docs/spikes/              # one file per spike task (T-0.x)
└── PRD.md
```

### 10.6 Release and rollback

- Ships as a git tag; users install with `cargo install --locked --git <repo> --tag vX.Y.Z`. `--locked` makes cargo honour the committed `Cargo.lock`, which is what pins exact versions; the requirements in `Cargo.toml` pin only the minor version.
- The installed command is `dbr` from the first release that includes v1.4.63. A tag before that installs `docs-browser`; installing a newer tag does not remove it, so after the upgrade an old `docs-browser` can remain in cargo's bin folder next to `dbr` until it is deleted by hand. The release assets keep the names `docs-browser-<tag>-<target>` and contain the `dbr` program.
- There is no server-side state and no migration.
- **Rollback trigger:** any failure in the smoke subset (AC-01, AC-07a, AC-20, AC-21, AC-25) run against the tagged build. **Rollback** is installing the previous tag.
- Prebuilt cross-platform binaries are future work (§14).

## 11. Basic API

All endpoints accept `GET` and `HEAD`. Any other method returns **405**.

### Get file tree

```http
GET /api/tree
```

```json
[
  {
    "name": "docs",
    "type": "directory",
    "children": [
      { "name": "architecture.md", "type": "file", "path": "docs/architecture.md" }
    ]
  }
]
```

Truncation (§7.2) is signalled by the response header `X-Tree-Truncated: 1`.

### Read Markdown

```http
GET /api/file?path=docs/architecture.md
```

Returns the raw file as `text/plain; charset=utf-8`; the client renders it. Only `.md` and `.markdown` are accepted.

### Serve repository files

```http
GET /files/docs/example.html
```

Only whitelisted extensions (§7.1) are served; the `Content-Type` comes from the fixed table in §10.1.

### Search

```http
GET /api/search?q=needle
```

Returns `200` with `{ "query", "results": [{ "path", "count", "matches": [{ "line", "before", "hit", "after", "more_before", "more_after" }] }], "truncated", "files_scanned" }`. A missing, too short (under 2 characters) or too long (over 200) `q` returns `400`. The Host and Origin rules (§12.1) apply as for every other route.

### Version

```http
GET /api/version
```

Returns `200` with `{ "version": "0.2.0" }`, the version in `Cargo.toml` that the running binary was built from. The Host and Origin rules (§12.1) apply as for every other route.

### Allowing a data file

```http
GET /api/denied
POST /api/allow?path=docs/table.csv
```

`GET /api/denied` returns `200` with `{ "paths": [...] }`, the data files pages asked `/files/*` for and were refused that wait for an answer. `POST /api/allow` takes one of those paths (canonical, relative to the root) and returns `204`; any other path, or one already answered, returns `404`. After it, `GET /files/<path>` serves that one file with its content type (`text/csv`, `application/json`, `text/yaml`) and the usual `/files/*` headers until the server stops. Both routes follow the same Host and Origin rules as every other `/api/*` route (§12.1): a sandboxed page, whose origin is `null`, cannot call them, so a page cannot allow itself.

### Edit marks

```http
GET /api/marks?path=repo-demo/marks.md
```

Markdown only (the path rules of `/api/file`). Returns `200` with `{ "times": [...], "states": "...", "authors": [...] }`: one entry per line of the file as it is on disk. `times[i]` is the commit time of line `i+1` in seconds since the Unix epoch, or `null` when the line is not committed; `states[i]` is `c` committed, `s` changed and staged, `u` changed and not staged, or `n` new: the file is not in HEAD, so every line is `n`, and `times` and `authors` are `null`. `authors[i]` is the name git records as the author of that line's commit, or `null` for a line not committed yet. Computed with `git blame --porcelain --no-textconv HEAD` (never the working file: a blame of the working file runs the clean filter), `git cat-file -p HEAD:./<name>` and `:./<name>` for the committed and index copies, and line diffs in Rust (`similar` crate) of HEAD against the working file and of the index against the working file. No `git diff`, `git status` or working-file blame runs. A file that is not in HEAD is new (`git cat-file -p HEAD:./<name>` fails) and gets `n` on every line unless git ignores it (`git check-ignore -q`). `404` when the file is ignored, the file is outside a repository, or git does not answer within the time limit (blame gets 16 MiB of output, the other git calls 64 KiB).

### Git status

```http
GET /api/status
```

Returns `200` with `{ "<listed path>": "n" | "s" | "u" }` for each file of the served tree that has a state; paths are those of `/api/tree`, mounts included. `u`: the file differs from its index entry (changed and not staged; not-staged wins over staged); `s`: the index entry differs from HEAD (staged); `n`: the file is not in HEAD (untracked, or staged but not committed). Clean and ignored files have no key. Computed per repository with `git ls-files -s -z` (index entries), `git ls-tree -r -z HEAD` (committed entries) and `git hash-object --no-filters --stdin-paths` (working-file contents, compared with the index blob, so a same-size edit in the same second is seen). Measured: none of these runs a clean filter, while `git status`, `git diff`, `git ls-files -m` and `git update-index --refresh` do. Symlinks (mode 120000) and submodules (160000) are skipped, so no path outside the repository is read. A repository with more than 20000 tracked files, or a git call past its 2 s limit, gives no keys for it.

### File information

```http
GET /api/info?path=docs/architecture.md
```

The path is resolved with the `/files/*` rules (§12.2), so hidden folders, the ignore list, out-of-root symlinks and directories answer `404`. Returns `200` with `{ "size", "modified", "created", "git" }`: times are milliseconds since the Unix epoch, `created` is the birth time and is `null` where the platform does not record it, `git` is `null` outside a repository, otherwise `{ "branch", "commit", "dirty" }` with `commit` either `null` (never committed) or `{ "hash", "time", "subject" }` (seconds, subject cut to 200 characters; no author or e-mail). `branch` is the short hash on a detached HEAD. Git is optional: the server runs `git` with a 2 second limit, without a terminal prompt or optional locks; when git is missing, slow or failing the `git` part is `null`. `dirty` is worked out without `git status` or `git diff`, because those run the clean filters a repository names in its config (`filter.<name>.clean` is an arbitrary command) and a folder from an untrusted clone could then run code: the file's hash (`git hash-object --no-filters`) is compared with its blob in `HEAD`, and an untracked file counts as changed unless `git check-ignore` says it is ignored. Consequently a file whose line endings git converts (`core.autocrlf`, `eol` attributes) can show as changed.

### Deep-link route

```http
GET /?file=docs/architecture.md
```

Served by the same HTML shell as `/` and **always HTTP 200**. The table below applies to `/api/*` and `/files/*`, not to the shell. An invalid, missing, hidden or non-whitelisted `file` renders the app with "File not found" in the preview pane. The query string carries the file path and the hash carries the heading anchor, so they never collide.

### Status codes

| Condition | Status | Body |
|---|---|---|
| Resolver denies the path (traversal, outside root, not visible, not whitelisted, symlink escape, not found, directory, permission denied, missing `path` parameter) | **404**, never 403, so existence is not revealed | empty |
| `Host` or `Origin` not allowed (§12.1) | 403 | empty |
| Method other than GET/HEAD | 405 | empty |
| `/api/file` on a visible file whose extension is not `md`/`markdown` | 415 | empty |
| `/api/file` larger than 5 MiB | 413 | empty |
| More than 32 SSE streams | 503 | empty |
| Internal error (I/O failure) | 500 | empty; details only in the stderr log |

### Headers

| Response | Headers |
|---|---|
| `/files/*` | `Content-Security-Policy: sandbox allow-scripts allow-popups`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-cache`, `Last-Modified` |
| `/api/*` | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` |
| `/` and embedded assets | the app-shell CSP (§12.5), `Cache-Control: no-cache`, `ETag` |
| all | **no** `Access-Control-Allow-*` header |

## 12. Security

### 12.1 Network binding, Host and Origin validation

- Default bind is `127.0.0.1`. Other addresses require explicit `--host` and print the warning in §9.2.
- **Loopback bind:** a request is rejected with 403 unless its `Host` header is exactly one of `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>`. Other loopback aliases such as `127.0.0.2` are rejected.
- **Origin** (every endpoint, both bind modes): if an `Origin` header is present, its host and port must equal the request's `Host` header (same origin); otherwise 403. A missing `Origin` is allowed. **One exception (D11):** `Origin: null` (exactly that lowercase value) is accepted for `GET` and `HEAD` requests to `/files/*` only. A sandboxed HTML preview has an opaque origin, and some browsers (measured: Chromium 156) send `Origin: null` when it loads its own CSS, scripts and images, which broke relative assets (PRD 6). `/api/*`, `/api/events` and every other method keep the strict rule; `/files/*` sends no CORS headers and always carries `Content-Security-Policy: sandbox`, so a page with a null origin can load those resources but not read them.
- **Non-loopback bind:** the `Host` allowlist is disabled, because the server cannot know every name it is reached by; the Origin rule above stays on (D9). Risk R1 applies.

### 12.2 Path resolution (Rust rules)

Every request that names a file (`/api/file`, `/files/*`, deep-link `?file=`) goes through one resolver:

1. At startup, `ROOT = std::fs::canonicalize(directory)`.
2. **Decoding:** the resolver itself never percent-decodes. It receives the single-decoded string produced by axum's extractors. A literal `%2e%2e` that survives that one decoding is just a file name and will not exist. Task T-0.9 verifies the extractor's behaviour.
3. Reject if the input contains a NUL byte or a backslash, or if `Path::new(input).components()` contains `ParentDir`, `RootDir` or `Prefix`. `.` segments, empty segments and a trailing slash are dropped before lookup (so `./README.md`, `docs//api.md` and `README.md/` all resolve like `README.md`); the normalized form is the listed path. This is safe because every later check runs on the normalized path.
4. `TARGET = canonicalize(ROOT.join(input))`. If it fails (not found, permission denied), deny.
5. Accept only if `TARGET.starts_with(&ROOT)`. `Path::starts_with` compares whole components, so a sibling directory that merely shares a name prefix (`docs-evil` next to `docs`) is rejected.
6. `LISTED = input`, `CANON = TARGET` made relative to `ROOT`. **Both** must be visible (§7.1, case-insensitive). Deny otherwise.
7. `TARGET` must be a regular file (a directory, FIFO, socket or device is denied), and the extension must pass the whitelist for the endpoint (§7.1) on **both** the listed name and the canonical target. Checking both is deliberate: a link `a.md -> data.json` is refused because of its target, and `a.txt -> docs/api.md` is refused because of its name.
8. Every denial returns 404 and logs `denied: <reason> <method> <escaped path>` (§9.3).

9. **Mounts (`--all-worktrees`, §7.6).** Before step 3, if the first component of the input is `@worktrees`, the second must be the label of a mount, otherwise the request is denied as not found. Steps 3 to 8 then run with that mount's canonical root as `ROOT` and the rest of the path as the input; visibility (step 6) is checked on the paths relative to the mount root only. `listed_rel` and `canonical_rel` of the result carry the prefix `@worktrees/<label>/`, so every key built from them (tree index, aliases, allowed data files, events, search results) is unique across roots. With no mounts the step does nothing.

Measured in T-0.8 (`docs/spikes/T-0.8.md`): the macOS fixture volume (APFS) is case-insensitive, and `canonicalize` returns the **on-disk spelling** for a case-variant request (`Node_Modules/pkg/index.md` becomes `node_modules/pkg/index.md`, `.GIT/config` becomes `.git/config`), so a case-insensitive visibility check on the canonical path blocks them. On Linux the same inputs fail with NotFound. Visibility comparisons stay case-insensitive on every platform, and both sides of step 5 come from `canonicalize`.

APFS preserves the stored Unicode normalization form and finds a file under either NFC or NFD spelling. Therefore never compare a request string against a `read_dir` name byte-wise; compare canonical paths, or normalize both to NFC for comparison only.

### 12.3 Symlink policy

- A symlink whose canonical target is inside the root is allowed: listed, served, followed by the scanner. Change events reach it through `aliases` (§8.2).
- A symlink whose target is outside the root, dangling, or not visible is not listed, not served and never watched.
- With `--all-worktrees` the root of a symlink is the mount it is in: a link from a worktree to the served root, to another worktree, or to a file outside, is outside its root, and is not listed, not served and never watched.
- Cycles are cut by the ancestor rule in §10.3.

### 12.4 HTML isolation

Two independent layers:

1. The preview iframe carries `sandbox="allow-scripts allow-popups"` (§6).
2. `/files/*` responses carry `Content-Security-Policy: sandbox allow-scripts allow-popups`, for **every** whitelisted type (including `.svg`), and therefore also when the URL is opened directly as a top-level page.

The viewer's own frame gets one addition: an HTML response to a `GET` with `Sec-Fetch-Dest: iframe` and `Sec-Fetch-Site: same-origin` ends with the script of §8.4 and §7.5. Neither layer is relaxed for it: the script runs with the page's rights, the viewer accepts its handshake only from the frame it shows now, and it stores the scroll position that arrives as an opaque value that it only sends back to that frame. A key that arrives (§7.5) is handled as a shortcut only while that frame has the focus, so a page can at most do what the shortcuts do, and cannot press keys in a dialog or field of the viewer. The file on disk and every other response are unchanged.

Neither layer grants `allow-same-origin`. `/api/*` and `/files/*` send no CORS headers.

### 12.5 App-shell CSP

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: https:; frame-src 'self'; connect-src 'self';
object-src 'none'; base-uri 'none'; frame-ancestors 'none'
```

**`--allow-frame <ORIGIN>`** (repeatable, AC-149) replaces `'none'` in `frame-ancestors` with the named origins, and changes no other directive or header. An origin is `http://` or `https://`, a host of letters, digits, `.` and `-`, and an optional port from 1 to 65535. Anything else (a path, a trailing `/`, a wildcard, a space, `;`) is a usage error, exit **2**, so the option can neither open the viewer to every page nor add a directive. The framing page has another origin: it can place the viewer and choose its address, but cannot read it, and the Origin rule of §12.1 still refuses its requests to `/api/*`.

Measured in T-0.4 (`docs/spikes/T-0.4.md`): Mermaid injects an inline `<style>` element and inline `style` attributes, so `style-src` must keep `'unsafe-inline'`. Under a strict `style-src 'self'` it still renders but with 37 CSP violations and unstyled (black) shapes. `script-src 'self'` is sufficient; no `'unsafe-eval'` is needed.

### 12.6 Vendored JavaScript

- Exact versions and the pinned Mermaid build file name are recorded in `frontend/vendor/VERSIONS`.
- `frontend/vendor/CHECKSUMS` holds the SHA-256 of each vendored file; a test recomputes and compares them.
- Licence files are kept next to each library.

## 13. Acceptance Criteria

Two kinds of checks:

- **Suite exit code.** `python3 tests/suite.py` exits 0 when no check fails and every SKIP is an opener check (AC-63, AC-68: they open a browser tab, so they run only with `DOCS_BROWSER_SUITE_OPEN=1`). Any other SKIP, such as no Node or no Chrome, makes the run fail.
- **UT-nn** are unit or library tests, run with `cargo test` or `node --test`. They need no running server.
- **AC-nn** are system-level checks against a running binary (`curl`, browser). Each AC names the **milestone that delivers it** in the `M` column. A browser check is a manual assertion with the expected result stated; T-3.4 tries to automate them with headless Chrome.

`BASE` is `http://127.0.0.1:4100`, started with `dbr tests/fixtures/site --port 4100` unless stated.

**Linux runs** (measured in `docs/spikes/host-dependent-acs.md`): run the binary in a Docker container (`rust:1`) on the container's own filesystem, not a bind mount (a macOS folder mounted into a container stays case-insensitive and has no native inotify). Use `docker run --network host`, so the server stays bound to `127.0.0.1` and the Mac's Chrome can reach it with `Host: 127.0.0.1:<port>`; `-p` publishing does not reach a loopback-bound server. The image has no `lsof`, `ss` or `netstat`. The runner is `python3 tests/suite.py`; it prints one `ID | M | status | note` row per criterion on each platform.

### 13.0 Fixtures

`tests/make-fixtures.sh` creates `tests/fixtures/site/` (symlinks, `.git` and invalid bytes cannot be committed reliably):

```text
site/
├── README.md              # heading, GFM table, 2 task items, link to docs/architecture.md
├── notes.txt              # visible, not whitelisted
├── .env                   # SECRET=1
├── .git/config
├── .hidden/note.md        # whitelisted file under a dot folder
├── node_modules/pkg/index.md
├── loop/self -> ..        # cycle
├── link-in  -> docs       # in-root symlink
├── link-out -> /etc       # outside root
├── evil     -> ../site-evil   # outside root, name shares the root's prefix
├── public   -> .git       # symlink to an ignored folder
├── docs/
│   ├── architecture.md    # one valid mermaid block, one relative image
│   ├── bad-mermaid.md     # one invalid mermaid block plus a heading
│   ├── links.md           # [x](javascript:alert(1)), [ok](./api.md), [out](../../outside.md), [t](../notes.txt)
│   ├── long.md            # 200 lines, heading "Bottom" at the end
│   ├── big.md             # 6 MiB
│   ├── utf8-bad.md        # contains invalid UTF-8 bytes
│   ├── api.md
│   ├── UPPER.MD           # uppercase extension
│   ├── dir.md/            # a directory named like a Markdown file
│   ├── 中文 筆記.md        # CJK name with a space
│   ├── subdir/rel.md      # image ![](../diagram.svg)
│   ├── flow.html          # relative css/js/img; its script reports to the parent via postMessage:
│   │                      #   {ran, parentAccess:'blocked'|'LEAK', apiFetch:'blocked'|'LEAK'}
│   ├── style.css  app.js  diagram.svg
../site-evil/secret.md
```

### 13.1 Functional

| ID | M | Requirement | Verification | Expected |
|---|---|---|---|---|
| AC-109 | M2 | §9 command name | `dbr --version`; `dbr --help` | Exit `0`; the version line starts `dbr `; the usage line starts `Usage: dbr`; the binary under test is named `dbr` |
| AC-01 | M2 | §9 start | Start; `curl -s -o /dev/null -w '%{http_code}' $BASE/` | `200` within 2 s; stderr's first line starts `Serving ` and contains the canonical root and `http://127.0.0.1:4100` |
| AC-02 | M2 | §7 tree | `curl -s $BASE/api/tree` | Contains `README.md`, `docs/architecture.md`, `docs/中文 筆記.md`, `docs/flow.html`, `.hidden` absent; no `.env`, `.git`, `node_modules`, `notes.txt`, `link-out`, `evil`, `public`, `loop/self`; `link-in/architecture.md` present; directories before files; folders without supported files absent |
| AC-03a | M2 | §11 Markdown API | `curl -si "$BASE/api/file?path=README.md"` | `200`, `text/plain; charset=utf-8`, body equals the file |
| AC-03b | M3 | §6 Markdown | Browser `/?file=README.md` | 1 `<table>` and 2 checkbox inputs |
| AC-04 | M3 | §6 Mermaid | Browser `/?file=docs/architecture.md` | `document.querySelectorAll('.mermaid svg').length === 1` |
| AC-05 | M3 | §6 Mermaid error | Browser `/?file=docs/bad-mermaid.md` | Error box containing the source is visible; the heading is still rendered |
| AC-06 | M3 | §6 HTML | Browser `/?file=docs/flow.html` | One iframe with `sandbox` exactly `allow-scripts allow-popups`; report has `ran: true`, `parentAccess: 'blocked'`, `apiFetch: 'blocked'`; `h1` is red (CSS loaded) |
| AC-07a | M2 | §12.4 header | `curl -sI $BASE/files/docs/flow.html` | `content-security-policy: sandbox allow-scripts allow-popups` present |
| AC-07b | M3 | §12.4 top-level | Open `$BASE/files/docs/flow.html` directly in a tab | Report shows `apiFetch: 'blocked'` and `parentAccess` is not `LEAK` |
| AC-08 | M2 | §11 assets | `curl -sI` each of `/files/docs/style.css`, `app.js`, `diagram.svg` | `200`; types `text/css`, `text/javascript`, `image/svg+xml`; each has `x-content-type-options: nosniff` |
| AC-09 | M3 | §6 links | In `/?file=README.md`, click "architecture" | URL becomes `/?file=docs/architecture.md`; a `window.__marker` set before the click is still defined |
| AC-10 | M3 | §6 link rules | Browser `/?file=docs/links.md` | The `javascript:` link has no `href`; `./api.md` navigates in-app; `../../outside.md` and `../notes.txt` render as plain text |
| AC-11 | M2 | §6 unsupported | `curl -s -o /dev/null -w '%{http_code}' "$BASE/api/file?path=notes.txt"` | `415` |
| AC-12a | M2 | §6 size | `curl -s -o /dev/null -w '%{http_code}' "$BASE/api/file?path=docs/big.md"` | `413` |
| AC-12b | M3 | §6 size UI | Browser `/?file=docs/big.md` | Shows "File too large" |
| AC-13a | M2 | §5 encoding | `curl -s -o /dev/null -w '%{http_code}' "$BASE/api/file?path=docs/%E4%B8%AD%E6%96%87%20%E7%AD%86%E8%A8%98.md"` | `200` |
| AC-13b | M3 | §5 encoding UI | Browser `/?file=docs/%E4%B8%AD%E6%96%87%20%E7%AD%86%E8%A8%98.md` | Page renders; the file is highlighted in the tree |
| AC-14a | M2 | §7.2 cap header | Generate 60,000 `.md` files in a temp root; `curl -sI $BASE/api/tree` | `x-tree-truncated: 1` |
| AC-14b | M3 | §7.2 cap UI | Same root in the browser | Shows "Tree truncated" |
| AC-15 | M3 | §6 UTF-8 | Browser `/?file=docs/utf8-bad.md` | Page renders with the banner "File contained invalid UTF-8" |
| AC-16 | M3 | §6 slugs | `node --test frontend/*.test.js` slug cases: `Data Flow` → `data-flow`, duplicate `Intro` → `intro`, `intro-1`, `中文 標題` keeps CJK | All pass |
| AC-70 | M3 | §5 sidebar width | Browser, in a 1280 px window: drag the divider 120 px to the right (and release the pointer capture without a pointerup, then move the mouse once), reload, drag far right and far left; seed `localStorage` with `5000`, `12`, ` 420 ` and `abc`; seed `600`, shrink the window to 800 px and grow it back; double click the divider; focus it and press Right and Left | 300 becomes exactly 420 (stored, and 420 after the reload) and `body.resizing` is cleared after the lost capture; far right gives 768 (60% of the window), far left 180; the seeded values give 768, 180, 300 and 300; 600 becomes 480 in the 800 px window and 600 again afterwards; the double click gives 300; `aria-valuemin/now/max` read `180/300/768`; Right gives 316 and Left gives 300 |
| AC-71 | M3 | §6 theme | Browser in dark mode `/?file=docs/code.md` then `docs/architecture.md`; then in light mode | Dark: body `rgb(40, 42, 54)` on text `rgb(248, 248, 242)`, h1 `rgb(255, 85, 85)`, h2 `rgb(255, 184, 108)`, links `rgb(139, 233, 253)`, a highlighted keyword in another colour than the text, the first Mermaid node the purple accent tint `rgb(76, 67, 101)` (§7.4, AC-84) and lines `rgb(139, 233, 253)`; light: white background and h1 the same colour as the text |
| AC-72 | M3 | §7.3 badges, expand/collapse | Browser `/`: read the type icons' tooltips, click `Collapse all`, `Expand all`, `Collapse all` | `README.md` and Markdown files read `Markdown`, `docs/flow.html` reads `HTML`; the open folders go to 0, to all of them, to 0; the expand-all, collapse-all and both folder buttons hold an SVG and no text, the SVG lines are drawn in the button's text colour (differs between light and dark mode), expand and collapse use different drawings and the folder buttons use the same two as the toolbar |
| AC-73 | M3 | §7.3 fuzzy file name search | Browser: type `arcmd`, `mda`, `docs flow`, `zzzz-nothing`, clear, `srch-tar` and click the result; press `/` | `arcmd` lists `docs/architecture.md` first as a flat list with the full path, an `MD` badge and the matched letters marked; `mda` and `zzzz-nothing` give "No file name matches"; `docs flow` lists `docs/flow.html` first; clearing brings the tree back with the folders closed; the click opens `Search target`; the box has focus after `/` |
| AC-74 | M3 | §7.3, §11 content search | Browser, `Contents` switch: type `x`, `ZEBRA-needle`, click the result, type a text nobody has; `fetch('/api/search?q=a')`, `fetch('/api/search?q=hidden')` | "at least 2 characters"; one result `docs/search-target.md`, line `3:`, hit `zebra-needle`, tree hidden; the preview opens and the URL is `?file=docs/search-target.md`; "No file contains"; status `400`; nothing from `.hidden/` |
| AC-75 | M3 | §7.3, §7.4 folder buttons, wrap, outline, settings, HTML panel | Browser: `docs/code.md` outline hover, pin and click; folder expand/collapse icon buttons on `docs`; `Wrap`; settings dialog (open, full width, reset, `Esc`); then `docs/flow.html` | Outline lists `Code sample` and `Second level` (hidden until hover or pin), `Section n` entries in the heading colours with exactly one highlighted: the section scrolled to; a folder icon differs between open and closed; with `Wrap` off, a 180 px list and a large font, a wide name is shown in full on one line (no ellipsis, tooltip = its path), the list scrolls sideways, a real click on a row leaves `scrollLeft` at 0, and after scrolling fully to the right all toolbar controls are still inside the panel and in place; after scrolling, the folder's button group is within 2 px of the right edge of the list and is faint (opacity 0.3 to 0.4); a hovered file row shows its star in full (opacity 1); if the outer panel is scrolled (`scrollLeft = 60`) it is back at 0 at once; the HTML iframe has the same width as the panel and sits at its top left, with no outline |
| AC-76 | M3 | §6 theme toggle, quote contrast | Browser with the system in light mode: press the theme button, again, again and reload; `Reset to defaults`; store `purple` and reload | Dark `rgb(40, 42, 54)`, then light, then dark again and still dark after the reload (`docs-browser.theme` is `dark`); the highlight.js sheets switch with it; quote text against the page is at least 7:1; reset gives light and removes the stored value; the bad value is ignored |
| AC-77 | M3 | §7.4 contents links, outline | Browser `/?file=docs/toc.md` (headings with emoji, `&`, `?` and a duplicate): click each contents link, including `#threat-detection--response` and `#%EF%B8%8F-threat-detection--response` for `🛡️ Threat Detection & Response`; click outline entries 3 to 7; open `/?file=docs/toc.md#-automation-mode` | Every click leaves the heading within 80 px of the top of the panel and sets the `#hash`; the deep link lands on the heading |
| AC-78 | M3 | §7.4 copy menu | Browser `/?file=docs/subdir/rel.md` with the clipboard stubbed: read the toggle; open it; read the five item labels; click `Copy file name`; then open it and press Escape; open it and click outside; `/?file=docs/flow.html`; `/?file=docs/code.md` | The toggle is hidden without a file and shown with one; the five labels are `Copy file name`, `Copy relative file path`, `Copy relative folder path`, `Copy full path`, `Copy full folder path`; the menu opens; the click copies `rel.md`, closes the menu and shows `✓` on the toggle, which resets after the wait; Escape and an outside click close it; the toggle shows on the HTML page; the toggle is inside the tab bar (`#tabbar`) and does not overlap the outline button; on `docs/code.md` the outline button is also inside the tab bar, within its bounds and above the preview, is the element hit at its own centre and is not `position: fixed`; clicking it opens the list below the bar, inside the window, with at least one entry |
| AC-108 | M2 | §7.4 allowing a data file | `curl` on a server with the site fixture: `GET /files/docs/table.csv` with no `Origin`, then with `Origin: null`; `GET /api/denied` after each; `POST /api/allow?path=docs/table.csv` with `Origin: null`, then without; `GET /files/docs/table.csv` | `404` and nothing pending; `404` and `docs/table.csv` pending; the allow with `Origin: null` is `403` and the file is still `404`; the plain allow is `204`; then `200` with `text/csv` |
| AC-132 | M4 | §7.6, §8.1 worktrees found again, git folder outside the root | A bare repository `bare.git` with worktrees `wt/one` and `wt/two`; `dbr wt/one --port 0 --all-worktrees`; then `git -C bare.git worktree add ../wt/three -b three`; then `git -C bare.git worktree remove --force ../wt/two` | At start `@worktrees/two/README.md` is listed; within 8 s `@worktrees/three/README.md` is listed; within 8 s nothing under `@worktrees/two/` is listed; `README.md` and the `three` files stay |
| AC-140 | M3 | §7.4 scroll position of a text preview | Browser `/?file=docs/long-wrap.yaml` (400 lines, every 37th line long enough to wrap): from the top, 60 times: scroll down by 25 px, wait one frame, read `scrollTop` | Each step moves the page by 25 px (no step moves it by more than 26 px); after 60 steps `scrollTop` is 1500 |
| AC-141 | M4 | §8.4 unchanged Markdown is kept on a git event | Browser `/?file=repo-demo/long-mermaid.md` (about 8000 px, 4 Mermaid blocks): scroll to 200 px above the end, mark the `h1` element with a property, record `scrollTop` and `scrollHeight` on every frame; from the check run `git -C repo-demo update-ref refs/heads/flick-test HEAD`, wait 1.5 s, then `update-ref -d` and wait 1.5 s | The marked `h1` is still the same element (the page was not replaced); no frame has a `scrollHeight` below its first value or a `scrollTop` different from its first value |
| AC-142 | M4 | §8.4 changed Markdown keeps its height and scroll position | Same page and recording; from the check append a line to `repo-demo/long-mermaid.md` on disk and wait 2 s (the file is restored after the check) | The new line is on the page (the page was rendered again); no frame has a `scrollHeight` more than 2 px below its first value or a `scrollTop` different from its first value; the preview has no `min-height` style afterwards |
| AC-143 | M4 | §8.4 an HTML preview is not reloaded on a git event | Browser `/?file=repo-demo/page.html`: count the `load` events of its iframe; run the `update-ref` / `update-ref -d` pair of AC-141 from the check, wait 2 s | The iframe element is the same one and the count is 0 |
| AC-144 | M4 | §8.4 an HTML preview keeps its scroll position on a reload | Browser `/?file=repo-demo/page.html`: scroll the page to 3000 px and append to the file; scroll to 2000 px and edit `docs/style.css`; replace the file with a page that scrolls inside an element and fills it 400 ms after load, scroll that to 1500 px, remove the file and write it again with a new line; fetch `/files/repo-demo/page.html` outside the viewer; open another file and go back | Each reload shows the new content at the same position (3000, 2000, 1500 px); the page has only its own script element and its `message` listener got nothing; the fetched file is byte for byte the one on disk; after going back the page is at the top |
| AC-145 | M4 | §8.4 the reader's place, every type | Browser, for one new file of each previewed type in `repo-demo` (Markdown with a wide code block, YAML, JSONL, CSV, JSON tree, a 4000 px PNG, HTML): scroll to 1200 px, and sideways in the code block and the CSV table; in the tree open nodes (one on the second page of children, one inside a closed node) and search `449`; then change the file, run the `update-ref` pair of AC-141, and remove the file and write it again; then open another file and go back to the CSV | After each step the new content is shown and all positions, opened nodes and the search are as before; the CSV is at its start after going back; every extension of `LISTED_EXTENSIONS` is one of these types, shares the view of one, or is `pdf` |
| AC-146 | M4 | §7.5 shortcuts inside an HTML preview | Browser `/?file=repo-demo/page.html` with a page that has a text field and an element that scrolls, and prevents the default action of `d`: click in the page, then `Cmd K`, `Ctrl K`, `p` (Escape after each), `?`, `d`, `j` `j` `k` `G` `g`; click in an element of the page that scrolls, the same five keys; click the field, `j`, `p`, `Cmd K`; click the page, `/`; let the page send itself a `p` event; click the page, `Alt W` | `Cmd K`, `Ctrl K` and `p` open quick open and `Escape` gives the focus back to the page; `?` opens the list; `d` does not switch the theme; the page scrolls to 80, 160, 80 px, the end and the top, then the element does the same while the page stays; `j` and `p` are typed into the field and open nothing, `Cmd K` opens quick open there too; `/` focuses the search box; the page's own event does nothing; `Alt W` closes the tab |
| AC-147 | M3 | §7.3 hiding the file list | Browser `/?file=docs/outline.md`: click the tab bar button; reload; click it again; `b`; `/`; type `b` into the search box; `b` outside it, then `Reset to defaults`; open `docs/flow.html`, focus its frame, `b` | The list and divider go and the content takes the whole width, the button stays; the reload keeps it hidden; the button and `b` toggle it; `/` shows it and focuses the box, where `b` is only typed; `Reset to defaults` shows it; `b` works inside the HTML preview too |
| AC-148 | M3 | §7.7 find in the document | Browser, new files in `repo-demo`: a Markdown file with a word split by bold and one in a code block, a 1500-line YAML with matches on lines 5 and 1200, an HTML page with a match far down and one hidden, a JSON file. On each, `f` and type the word; `Enter`, `Shift Enter`, `Escape`; append to the Markdown file; `f` with the focus inside the HTML frame | The counts are `1 / 2`, the matches are marked and the current one is in view (also on line 1200 and inside the frame); `Enter` wraps around; after the append the count is `2 / 3` with the same current number; `Escape` removes every mark; `f` in the frame focuses the box; on the JSON tree `f` focuses `Find in tree` |
| AC-149 | M5 | §9, §12.5 `--allow-frame` | Start with no option, then with `--allow-frame http://127.0.0.1:4121 --allow-frame https://board.example.com`; read the headers of the shell, `/api/tree` and a file; with the option, in a browser open a page of origin `http://127.0.0.1:4121`, then one of `http://127.0.0.1:4122`, that each frame the viewer; request `/api/tree` with `Origin: http://127.0.0.1:4121`; start with `--allow-frame` `*`, `http://127.0.0.1:*`, `http://a/` and `http://a;x` | Without the option `frame-ancestors 'none'`; with it exactly the two origins and every other header the same; only the page of the named origin gets the viewer (it loads the file list); the request is refused with 403; each bad value exits 2 |
| AC-150 | M5 | §7.3 the file list in a frame | A page on `http://127.0.0.1:4124` frames the viewer, started with `--allow-frame` for it: load it without a file; `Cmd` click `README.md` in the list; click it; click the list button; frame `/?file=docs/outline.md`; press `Escape` with quick open, find and the settings open in turn, then with nothing open, then inside an HTML preview; open that address on its own | The list shows, stays after the `Cmd` click, goes after the click, comes back with the button, and is gone at once for the named file; `docs-browser.sidebarHidden` is never written; on its own the viewer shows the list; the page hears only the last two `Escape` keys |
| AC-133 | M3 | §7.4 image viewer | Browser `/?file=docs/wide.png` (a 320 × 200 picture): the viewer is closed; click the picture; wheel up at a point, wheel down, 40 wheel-ups, 80 wheel-downs; a wheel event with `ctrlKey` (a pinch) at a point; `Fit`; drag by (90, -60) px; double click; keys `+`, `0`, `Escape`; then `/?file=docs/viewer.md` (a plain Markdown image and one inside a link): click the plain image, then the linked one | Nothing is open at first; the click opens a viewer named `Image, full screen` whose picture has natural width 320 and is fully inside the window at no more than 100 %; wheel up zooms in and the picture point under the pointer does not move (within 1 %); wheel down zooms out; the zoom never exceeds 2000 % nor goes below 5 %; the pinch zooms too; `Fit` and the double click restore the first zoom; the drag moves the picture by the same distance without changing its size; `+` zooms, `0` fits; `Escape` closes and empties the viewer, and the same click opens it again; the image inside a link opens no viewer |
| AC-134 | M3 | §7.4 per-line colours in the margin | Browser `/?file=repo-demo/marks.md` in a block where one line is staged and the next line, in the same block, is changed and not staged: read the margin runs of that block (text and colour) and the class of its bar | Two margin runs: the staged line's number in blue and the not-staged line's number in green; the bar has `edit-u`, because not staged wins for the block |
| AC-135 | M5 | §7.4 new files, §11 state `n` | Browser `/?file=repo-demo/new.md` (not committed, untracked) and an untracked JSON Lines file of `repo-demo`: read the bars, the margins and the row classes; `GET /api/marks?path=repo-demo/new.md`; `GET /api/marks` for an ignored file of `repo-demo` | Every block of `new.md` has `edit-n`, an amber bar and margin, and a hover starting `New, not committed`; the JSON Lines rows have `tl edit-n`; the marks answer `200` with only `n` in `states`; the ignored file answers `404` |
| AC-136 | M3 | §7.4 margin numbers are not block text | Browser `/?file=repo-demo/blocks.md` (a table, a list, a fenced code block, a Mermaid diagram, a rule and a heading are changed): for each changed block read its `textContent`, its `.edit-run` elements and the selection of the block; read the heading's `textContent` and its outline entry | Every `.edit-run` has an empty `textContent` and its number in `data-text`; the heading's `textContent` is `LAST`; no selection contains a margin number; the outline entry reads `LAST` |
| AC-137 | M4 | §8.1, §8.3 git event, no self-trigger | Temp repository `repo` with `sub/one.md` committed; `dbr repo/sub --port <p> --no-open`; open `/api/events`; change `sub/one.md` and run `git -C repo add sub/one.md`; then request `/api/marks?path=one.md`, `/api/info?path=one.md`, `/api/status` and `/api/tree` and wait 2 s; then `git -C repo commit -m x` | One `{"type":"git"}` after the `add` within 3 s (the git folder is outside the served root); no `git` event during or after the reads; one more after the commit |
| AC-138 | M4 | §8.3 open file refreshes after a stage | Browser `/?file=repo-demo/live.md` (committed, then a line changed and not staged): read the bar class of that block; run `git -C repo-demo add live.md` from the check, without reloading the page | The bar is `edit-u` before and `edit-s` within 3 s after the `add`, with no page reload |
| AC-139 | M5 | §7.3 git states in the tree, §11 status | Browser `/`: read the state of the tree rows of `repo-demo/events.jsonl`, `repo-demo/sheet.csv`, `repo-demo/b.md`, `repo-demo/a.md`, `repo-demo/ignored.md`; `GET /api/status` | `events.jsonl` has `u` (changed, not staged), `sheet.csv` has `s`, `b.md` has `n`, `a.md` and `ignored.md` have no state; the API lists the same keys with the same values |
| AC-131 | M4 | §7.6, §8.1 worktrees found again | Build the AC-128 fixture; `dbr main --port 0 --all-worktrees` with `/api/events` open; `git worktree add ../wt/late -b late`; write `wt/late/README.md`; `git worktree remove --force ../wt/late`; delete `main/.claude/worktrees/hid` with `rm -r` | Within 8 s `@worktrees/late/README.md` is listed and stderr has `Worktree late:`; the write gives a `changed` event for `@worktrees/late/README.md`; after the removal nothing under `@worktrees/late/` is listed; after the deletion nothing under `@worktrees/hid/` is listed; `README.md` and `@worktrees/feat-x/docs/a.md` stay |
| AC-130 | M4 | §8.1, §7.6 live reload in a mount | Build the AC-128 fixture; `dbr main --port 0 --all-worktrees`; open `/api/events`; write `wt/feat-x/docs/a.md`; create `wt/feat-x/docs/new.md`; remove the `wt/feat-x` folder (`git worktree remove --force`) | A `changed` event for `@worktrees/feat-x/docs/a.md`; a `tree` event after which `@worktrees/feat-x/docs/new.md` is listed; after the removal a `tree` event, `@worktrees/feat-x` is gone, `README.md` and `@worktrees/hid/README.md` are still listed |
| AC-129 | M5 | §12.2, §12.3, R14 mounts do not widen access | Build the AC-128 fixture, and add `main/@worktrees/real.md`, `wt/feat-x/link-main -> main/README.md`, `wt/feat-x/link-out -> /etc`, `wt/feat-x/.git`-folder content, a forged `main/.git/worktrees/forged/gitdir` that points at `victim/.git` where `victim/` has `secret.md` and no `.git`; `dbr main --port 0 --all-worktrees`; request `/api/file?path=@worktrees/real.md`, `@worktrees/nolabel/README.md`, `@worktrees/feat-x/../README.md`, `/files/@worktrees/feat-x/.git/config`, `/files/@worktrees/feat-x/link-main`, `/files/@worktrees/feat-x/link-out/hosts`, `/files/@worktrees/forged/secret.md`; read `/api/tree` | Every request is `404`; the tree has no `@worktrees/real.md`, no `link-main`, no `link-out`, no `forged`; only the mounts of AC-128 are printed |
| AC-128 | M5 | §7.6, §9 `--all-worktrees` | In a temp folder: a repository `main` (committed `README.md` and `docs/a.md`), a worktree `wt/feat-x` (its `docs/a.md` holds the word `zebra-feat`), a worktree `main/.claude/worktrees/hid`, a sub-repository `main/libs/sub` (committed `sub.md`) and its worktree `wt/sub-feat`. Run `dbr main --port 0` and `dbr main --port 0 --all-worktrees`; read stderr, `/api/tree`, `/api/file?path=@worktrees/feat-x/docs/a.md`, `/files/@worktrees/feat-x/docs/a.md`, `/api/search?q=zebra-feat` | Without the flag: no `@worktrees` in the tree, the paths answer `404`, no `Worktree` line. With it: the first stderr line starts with `Serving`, then exactly one `Worktree <label>: <path>` line each for `feat-x`, `hid` and `sub-feat` (none for `main`); the tree lists `README.md`, `libs/sub/sub.md`, `@worktrees/feat-x/docs/a.md`, `@worktrees/hid/README.md`, `@worktrees/sub-feat/sub.md` and no `.claude`; both reads answer `200` with the word `zebra-feat`; the search finds it only at `@worktrees/feat-x/docs/a.md` |

| UT-54 | M5 | §8.1 watch targets, §7.6 worktree events | `src/watch.rs` (`ut_54`): with a root and a bare git folder outside it, `update` watches the root and the git folder (no `worktrees` yet), then the `worktrees` folder once it exists, and only the root when the git folder is dropped; a git folder inside the root and a mount inside the root get no watch of their own; `worktree_event` is true for the `worktrees` folder, its entries and their files, and for a mounted folder itself, and false for the git folder's other files, the served root and ordinary files | The targets as listed; the event rule as listed |
| UT-55 | M5 | §7.4 image viewer zoom and fit | `frontend/lib.test.js` (`ut_55`): `fitScale(1000, 800, 320, 200, 1)` is `1`, `fitScale(1000, 800, 4000, 1000, 1)` is `0.23` (width bound), `fitScale(1000, 800, 500, 4000, 1)` is `0.184` (height bound), a cap of `4` lets a 100 × 50 picture fit at `4`, and a size of `0`, a negative or a non-number gives `1`; `zoomView({x:0,y:0,s:1}, 2, 100, 50)` is `{x:-100,y:-50,s:2}` and the content point under `(100,50)` stays there; the zoom is clamped to `0.05` and `20` and a clamped step moves nothing further; a non-positive factor leaves the view as it is | The values as listed |
| UT-56 | M5 | §7.4, §11 new file and ignored file marks | `src/marks.rs` (`ut_56`): in a real repository an untracked file gets `n` on every line with no times and no authors, and still `n` after `git add`; a file matched by `.gitignore` and a file outside any repository give `None` | Ignored files and files outside repositories have no marks |
| UT-57 | M3 | §7.4 per-line runs and state priority | `frontend/lib.test.js` (`ut_57`): `changedLineRuns` of `nnn` for lines 1 to 3 gives `1–3` in state `n`; `blockMark` of `ncn` gives `n`, of `sn` gives `s`, of `un` gives `u`; `editMarkText` of state `n` gives `New, not committed` | Priority `u` over `s` over `n` over `c` |
| UT-58 | M5 | §11 git status | `src/status.rs` (`ut_58`): in a real repository a changed unstaged file is `u`, a staged change is `s`, an untracked file and a staged new file are `n`; a clean file, an ignored file and a symlink to a file outside the repository have no key; a same-size edit in the same second is `u` | Hashes, not stat data, decide |
| UT-59 | M4 | §8.1, §8.3 git state paths | `src/watch.rs` (`ut_59`): `is_git_state` is true for `index`, `HEAD`, `packed-refs` directly in a git folder and for a path under its `refs`, and for `.git/index` of a repository nested in the served tree; false for `index.lock`, for `objects/ab/cd` and for a file named `index` outside a `.git` folder; a root that is a subfolder of its repository gets the git folder as a non-recursive target | Exact names only; `objects/` is never a target. A nested repository is recognised by its `.git` structure, since discovery runs only with `--all-worktrees` |
| UT-61 | M3 | §7.4 text preview scroll position | `frontend/lib.test.js` (`ut_61`): the `.text-preview` rule of `frontend/style.css` sets `overflow-anchor: none` | The virtual window must not be moved by the browser's scroll anchoring |
| UT-62 | M4 | §8.4 reuse of a rendered page | `frontend/lib.test.js` (`ut_62`): `canReuse(rendered, path, text)` is true only when `rendered` is set and has the same path and the same text; false for another path, another text, `null` and a rendered state that was dropped | A page is kept only when nothing it shows has changed |
| UT-63 | M4 | §8.4, §12.4 scroll script only in the viewer's frame | `src/server.rs` (`ut_63`): `wants_scroll_script` is true only for a `GET` of `text/html` with `Sec-Fetch-Dest: iframe` and `Sec-Fetch-Site: same-origin`; false for `HEAD`, another type, a top-level page, a cross-site frame and a request without these headers | The script itself has no `</script` and is ASCII, so it cannot end early or depend on the page's encoding |
| UT-64 | M3 | §7.7 matching | `frontend/lib.test.js` (`ut_64`): `matches` of `frontend/find.js` ignores ASCII case only, keeps the offsets, does not overlap matches, returns nothing for an empty query and stops at 2000 | The offsets are those of the original text |
| UT-65 | M5 | §12.5 frame origins | `src/server.rs` (`ut_65`): `shell_csp` ends in `frame-ancestors 'none'` without origins and in exactly the named ones with them; `parse_frame_origin` refuses wildcards, paths, other schemes, bad ports and every character that could end the directive | Only `frame-ancestors` differs |
| UT-60 | M3 | §7.3 git state marks in the tree | `frontend/lib.test.js` (`ut_60`): `treeStateClass` gives `git-u`, `git-s` and `git-n` for the three states and an empty string for a clean file or an unknown value | The classes match the edit-mark colours |
| UT-53 | M5 | §7.6 finding worktrees again | `src/watch.rs` (`ut_53`): real `git`: `refresh` gives false when nothing changed; true after `git worktree add`, with the old mount keeping its label while the new one whose folder has the same name gets `-2`; true after `git worktree remove`; true after the folder is deleted by hand; false on a repeat | Mounts `feat`; `feat`, `feat-2`; `feat`; none |
| UT-52 | M5 | §7.6 links inside a mount | `frontend/lib.test.js` (`ut_52`): `resolveRelative` from `@worktrees/feat/docs/a.md`: `./b.md` gives `@worktrees/feat/docs/b.md`, `../README.md` gives `@worktrees/feat/README.md`, `/x.md` gives `@worktrees/feat/x.md`, `../../README.md` and `../../../x.md` give `null`; from `docs/a.md` nothing changes, and `@worktrees` alone is an ordinary folder name there | Links stay in their mount; a link that climbs out is plain text |
| UT-51 | M5 | §8.1 events across roots | `src/watch.rs` (`ut_51`): with one mount outside the root and one inside a hidden folder of it, `classify` gives the listed path with the mount prefix for a change, a removal and a new file; a path in the hidden folder is dropped for the served root and kept for the mount; a path in an ignored folder of the mount is dropped; `visible_paths` keeps a path under any root and drops the rest | `@worktrees/feat/docs/a.md` changed; `@worktrees/hid/x.md` kept; ignored and outside paths dropped |
| UT-50 | M5 | §7.6 scan of several roots | `src/tree.rs` (`ut_50`): the tree of a root with two mounts holds the `@worktrees` folder last among the folders, with one folder per mount; `index` and `aliases` keys carry the prefix; a real `@worktrees` folder in the root is not listed; a mount whose folder is removed disappears and the rest stays; the entry cap counts all roots together | Prefixed keys, no collision between a path and the same path in a mount, one shared cap |
| UT-49 | M5 | §12.2 mounts in the resolver | `src/resolve.rs` (`ut_49`): `@worktrees/feat/docs/a.md` resolves under the mount's root with prefixed `listed_rel` and `canonical_rel`; an unknown label, `@worktrees`, `@worktrees/feat`, `@worktrees/feat/../x`, a symlink to the primary root, a symlink out of the mount and `.git/config` in the mount are all denied; a mount root under a dot folder resolves; a root with no mounts treats `@worktrees` as an ordinary name | Each denial has its reason; the dot-folder mount resolves |
| UT-48 | M5 | §7.6 discovery | `src/worktrees.rs` (`ut_48`): in a temp repository with real `git`: a worktree outside, one under `.claude/worktrees`, one of a sub-repository, one of a sub-repository inside a worktree are all found; the repository itself, a worktree inside a visible folder of the root, a bare or prunable entry, a path with no `.git` and a forged `gitdir` are not; with the root `repo/docs` each worktree's `docs` is the mount; the result is the same on a second run | Found set and labels as listed; nothing forged |
| UT-47 | M5 | §7.6 worktree list and labels | `src/worktrees.rs` (`ut_47`): `parse_worktree_list` reads `-z` records (path, `bare`, `prunable`, a path with a line break kept whole); `label_for` gives `feat-x` for `feat x`, `wt-build` for `build`, `wt-private` for an `--ignore private` name, `hidden` for `.hidden`, `worktree` when nothing is left, and `-2` for the second `feat` | Labels as written |

| UT-46 | M5 | §7.5 path bar folder | `frontend/lib.test.js` (`ut_46`): `fitFolder` gives the whole folder when it fits, else the longest run of last folders with `…/` in front; the last folder alone when even that does not fit; a single folder is never shortened; an empty folder gives '' | `docs/a/` when it fits; `…/guides/api/`, then `…/api/` as the width shrinks; '' for a file in the root |
| UT-45 | M5 | §7.4 changed line runs | `frontend/lib.test.js` (`ut_45`): states `cccsuccscu` give the runs `4` (`s`), `5` (`u`), `8` (`s`) and `10` (`u`) for lines 1 to 10; a block with no changed line gives an empty list | One run per state change; committed lines are skipped |
| UT-43 | M5 | §11 git output read while git runs | `src/info.rs` (`ut_43`): a list of 2000 ignored names (more than the 64 KiB pipe buffer) is read in full within the time limit |
| UT-42 | M5 | §7.4 CSV records and lines | `frontend/lib.test.js` (`ut_42`): `parseCsvRecords` gives the start line of each record, a quoted line break spans lines, a BOM and CRLF count once; `splitLines` drops a final line break and CR |
| UT-41 | M5 | §7.4 edit marks, no filter runs | `src/marks.rs` (`ut_41`): a repository with a clean filter (`a.md filter=evil`, `filter.evil.clean` touching a marker file) configured after the commit; `file_marks` gives `csu` and the marker file is not created |
| AC-121 | M3 | §7.4 JSON tree paging | Browser `/?file=docs/many.json` (450 items): open the items node; read its children and the Show more button; press it twice | 200 children and the text `Show 200 more (250 left)`; 400 after the first press; 450 and no button after the second |
| AC-120 | M3 | §7.5 q closes the tab | Browser `/?file=docs/code.md`: press `q`; then pin the tab and press `q` again | No tab after the first `q`; the pinned tab stays after the second |
| AC-122 | M3 | §7.4 JSON find and copy | Browser `/?file=docs/many.json`: type `item-417` in Find in tree; read the one result; click it; read the flashed value; press its copy button with the clipboard stubbed | One result labelled `items[417].label = "item-417"`; the value `"item-417"` is flashed and has a copy button; the copied text is `item-417` |
| AC-123 | M3 | §7.4 minified JSON | Browser `/?file=docs/minified.json` (one long line): press Text; read the rows, the first row and the note | More than 20 rows in the window and a scroll height above 10000 px; the first row starts `"rows": [`; the note is `One long line: shown formatted` |
| AC-124 | M3 | §7.5 quick open | Browser `/?file=docs/outline.md` with no remembered tabs: `Cmd K`; type `code`; `Down` then `Up`; `Shift Enter`; `Cmd K`, type `outline`, `Enter`; `Cmd K`, `Escape`; `p`, `p`, `Escape` | The box opens with no list; `docs/code.md` is first; `Down` moves the selection to another match and `Up` back; `Shift Enter` closes the box and opens `docs/code.md` in a new tab (2 tabs); `Enter` opens `docs/outline.md` in the active tab (still 2 tabs); `Escape` closes the box; the first `p` opens the box with an empty field, the second is typed into it |
| AC-125 | M3 | §7.4 changed line numbers in Markdown | Browser `/?file=repo-demo/marks.md`: read the blocks with a changed line number (`data-edit-lines`) and their margin text; read the block of line 3 (`data-lines="3-3"`) | Two blocks: line `5`, staged, margin `"5"`; line `7`, not staged, margin `"7"`; line 3 has no `data-edit-lines` |
| AC-126 | M3 | §7.4 joined edit bars | Browser `/?file=repo-demo/marks.md`: read the block of line 5 (`edit-joined`), the block of line 7, and the height of the block's bar | Line 5 is joined, line 7 is not; the bar of line 5 is longer than its block by the gap to the next block |
| AC-127 | M3 | §7.5 file path bar | Browser `/?file=docs/path-bar/a-folder-with-a-long-label/another-long-folder-label-for-the-check/short/long-path-check.md`: read the path bar at 1280 px wide; scroll `#main` to 600 px and read it again; resize to 560 px and read it again | At 1280 px the bar is a child of `#content` above `#main`, its folder is the whole folder and its name is `long-path-check.md`; after scrolling it is in the same place; at 560 px the folder is `…/short/`, the name is whole and the bar does not overflow |
| AC-119 | M3 | §7.5 the window follows the scroll | Browser `/?file=docs/long.jsonl` (1000 lines): set the scroll position to half the height; read the row numbers shown | 122 rows or fewer; row 500 is among them; row 1 is not; the first shown is below 500 and the last above 500 |
| AC-118 | M3 | §7.5 G and g on a text preview | Browser `/?file=docs/long.jsonl` (1000 lines): press G, wait until the window is at the bottom and shows row 1000; press g and wait for row 1 | At the bottom after G (within 2 px) with row 1000 last and fewer than 200 rows in the page; at the top after g, with row 1 shown |
| AC-117 | M3 | §7.4 JSON tree expand and collapse all | Browser `/?file=docs/data.json`: press Expand all, read the open nodes and the numbers built; press Collapse all; press Text and read the two buttons | Every node is open, the three numbers of `items` are built; after Collapse all no node is open; in the Text view both buttons are disabled |
| AC-116 | M3 | §7.4 JSON tree view | Browser `/?file=docs/data.json`: read the tree (root open, keys and value types); press Text, then open `/?file=docs/broken.json` | The root is open with the `name` and `items` keys and string and number values; Text shows the text rows; the broken file shows a note starting `Not valid JSON`, the Tree button is disabled, and the text rows are shown |
| AC-115 | M3 | §7.4 JSON key colours | Browser `/?file=repo-demo/events.jsonl`: read the class of every highlighted key (`hljs-attr`) on both lines | Four keys, each with a `rk0`..`rk5` class, and the same name has the same class on both lines |
| AC-114 | M3 | §7.4 virtual text window | Browser `/?file=docs/long.jsonl` (1000 lines): count the rows in the page, the first row number, the row height, and the scroll height | Fewer than 200 rows in the page; the first row is 1; the scroll height is the 1000 rows at the row height, plus the padding (within 800 px) |
| AC-113 | M3 | §7.4 edit marks on text previews | Browser `/?file=repo-demo/events.jsonl` (line 2 changed, not staged) and `/?file=repo-demo/sheet.csv` (record `widget` changed and staged; `"multi\nline"` unchanged): read the row classes and the CSV body rows; `GET /api/marks?path=docs/flow.html` | Two rows, the second `tl edit-u` with a hover starting `Uncommitted changes, not staged`; the CSV body has two rows, the first with `edit-s` and the second with no mark; HTML answers not `200` |
| AC-112 | M3 | §7.4 edit marks | Browser `/?file=repo-demo/marks.md` (committed, then `TWO` staged and `THREE` not staged): read the class and the hover of the blocks `one`, `TWO` and `THREE`; `GET /api/marks?path=repo-demo/b.md` (untracked) | `one` has no bar and a time-only hover ending in `ago`; `TWO` has `edit-s` and a hover starting `Uncommitted changes, staged`; `THREE` has `edit-u` and a hover starting `Uncommitted changes, not staged`; the untracked file answers `200` and its `states` are all `n` |
| AC-110 | M3 | §7.3 git-ignored entries are gray | Browser `/?file=repo-demo/a.md` (the demo repository has an uncommitted `.gitignore` with `ignored.md` and `cache/`): read the colour of `ignored.md`, of `b.md` (untracked, not ignored) and of the folder `cache` and `repo-demo` | `ignored.md` has class `git-ignored` and the muted colour; `b.md` has another colour; `cache` has class `folder-name git-ignored` and the muted colour; `repo-demo` is plain |
| AC-111 | M3 | §7.4 JSONL preview | Browser `/?file=docs/events.jsonl`: read the preview text, whether any token is highlighted, the tree badge and `GET /files/docs/events.jsonl` | Both lines are shown as typed; nothing is highlighted; the badge title is `JSONL` with `/icons/json.svg`; `/files/` answers `404` |
| AC-107 | M3 | §7.4 allowing a data file | Browser `/?file=docs/ask.html` (a page that fetches `./table.csv` from inside its sandboxed iframe): read the prompt; `GET /files/docs/table.csv` and `/files/docs/data.json` from the viewer (no `Origin`) before and after clicking `Allow this file`; then `POST /api/allow?path=docs/config.yaml` (never requested) | The prompt names `docs/table.csv`; both files answer `404` before; after the click the prompt is gone, `table.csv` answers `200` with `name,qty` first and `data.json` still `404`; `data.json`, requested only without `Origin`, raised no prompt and cannot be allowed (`404`) |
| AC-106 | M3 | §7.4 copy menu, five items | Browser `/?file=docs/subdir/rel.md` with the clipboard stubbed: click each item in turn; then `/?file=README.md` and click `Copy relative folder path` | The copied texts are `rel.md`, `docs/subdir/rel.md`, `docs/subdir`, the absolute path ending in `/docs/subdir/rel.md`, and the absolute folder of that path; for `README.md` the relative folder is `.` |
| AC-79 | M3 | §7.4 dead contents links | Browser `/?file=docs/toc.md` (contents with `#no-such-heading` and emoji links): inspect, click the dead link, click `#how-to-choose` | Only `no-such-heading` is marked, with `line-through`, `cursor: not-allowed` and the tooltip `找不到這個標題`; the click leaves the address unchanged; the live link jumps and is not marked (the emoji links are not marked either) |
| AC-80 | M3 | §6 Mermaid contrast | Browser `/?file=docs/contrast.md` (nodes with `fill:#fff3cd`, `#1a1a1a`, `#e3f2fd` and one unstyled) in dark mode, then in light mode | In both modes every node's text against its own fill is at least 4.5:1; the unstyled node keeps the Dracula colours (`68,71,90` fill, `248,248,242` text) in dark mode |
| AC-81 | M3 | §7.5 tabs | Browser `/?file=README.md`: plain click, command-click (real mouse, modifier 4), control-click on an open file, command-click on a link inside a document, scroll and switch tabs, reload, close with `×` and a middle click, close all, two files named alike | A plain click replaces the active tab; the command-click opens a second tab and the address shows its file; an open file is activated not duplicated; the document link opens a third tab; the scroll position (600) comes back; the tab list survives the reload with the address file active; `×` and the middle click close tabs; no tab left gives the empty state and `/`; equal names show `rel.md` and `README.md` with their folder as needed |
| AC-82 | M3 | §7.5 shortcuts | Browser `/?file=docs/outline.md`: `/`, `Cmd K`, `Ctrl K`, `p` (Escape after each), `/`, `d` and `p` inside the search box, `j` `j` `k` `G` `g`, `o` twice, `d` twice, `c`, `[` `]` with two tabs, `Alt W`, `?`, `j` and `p` while the dialog is open, `Escape` | `/` focuses the search box and `Cmd K`, `Ctrl K` and `p` focus the quick open box; typing `d` in the search box does not switch the theme and typing `p` there does not open quick open; the page scrolls 80, 160, 80 px, then to the bottom and top; the outline button toggles; the theme switches to Dracula and back; `outline.md` is copied; `[` and `]` change the tab; `Alt W` closes one; the dialog lists at least 9 rows, ignores `j` and `p` and closes on `Escape` |
| AC-83 | M3 | §7.3 layout | Browser `/?file=README.md`: measure the theme button, the settings button, the `Names`/`Contents` switch and the list controls | Theme and settings buttons are in the bottom bar and not in the toolbar; the switch lies inside the search box at its right end (the box has room for it); the list controls are three buttons and do not include the switch; the bottom bar starts with the `?` button (leftmost, at the left and bottom edge of the list), which opens the shortcuts dialog and `Escape` closes it; with two tabs open the active one has a bottom accent line and a lighter background and shows its `×`, the other has no shadow and a hidden `×` |
| AC-84 | M3 | §7.4 Mermaid colours | Browser `docs/palette.md` (a flowchart with three plain nodes and one `style` node, and a three-participant sequence diagram) in dark and in light mode | Dark: the three plain nodes have three different fills; the `style` node keeps its own fill; each participant has one fill and border colour on both its top and bottom box, different from the other participants; every node text has contrast >= 4.5. Light: plain nodes keep the single theme fill; participants keep the theme's own distinct colours |
| AC-85 | M3 | §7.4 full-screen diagram | Browser `docs/palette.md` (two diagrams): click the button of the first; wheel up at a point, wheel down, 40 wheel-ups, 80 wheel-downs; `Fit`; drag by (120, -80) px; keys `+`, `0`, `d`, `Escape`; open the second, click `×` | There is one button per diagram and the viewer is closed at first; it opens with the whole diagram inside the window; the zoom grows on wheel up and the diagram point under the pointer does not move (within 1 % of the size); it shrinks on wheel down; it never exceeds 2000 % nor goes below 5 %; `Fit` restores the first zoom; the drag moves the diagram by the same distance without changing its size; `+` zooms, `0` fits, `d` does not switch the theme; `Escape` closes and empties the viewer; the second diagram opens its own copy (3 participants) and `×` closes it |
| AC-86 | M3 | §7.3, §11 version | Browser `/?file=README.md`: read the footer's version text and its position; `fetch('/api/version')`; the version in `Cargo.toml` | The text is `v` plus the API's version, which equals the `Cargo.toml` version and has the form `x.y.z`; the text lies inside the bottom bar, to the right of the settings button |
| AC-87 | M3 | §7.3, §11 file information | Browser: `/` (no file), `repo-demo/a.md` (committed in a repository on branch `trunk`), `repo-demo/b.md` (untracked), `docs/flow.html`; then edit `repo-demo/b.md` on disk; `fetch('/api/info?path=...')` for `.hidden/x`, `link-out/passwd`, `../x`, `docs` | No bar without a file; for `a.md` the bar lies under the preview with `Modified`, `trunk`, `Committed … ago`, the commit subject and no uncommitted mark; for `b.md` `Not committed yet` and the uncommitted mark; the HTML page has the bar too; the modified time changes after the edit; the four other paths answer `404` |
| AC-17 | M3 | §6 image base | Browser `/?file=docs/subdir/rel.md` | The image's `naturalWidth > 0` |

### 13.2 Security

| ID | M | Requirement | Verification | Expected |
|---|---|---|---|---|
| AC-20 | M2 | §12.2 traversal | `curl -s -o /dev/null -w '%{http_code}' --path-as-is` for `/files/../../etc/hosts`, `/files/%2e%2e/%2e%2e/etc/hosts`, `/files/%252e%252e/etc/hosts`, `/files//a` (leading slash after decoding); and `/api/file?path=../../etc/hosts`, `path=/etc/hosts`, `path=docs%5C..%5C..%5Cetc%5Chosts`, `path=README.md%00` | All `404`; no body contains `localhost` |
| AC-21 | M2 | §12.3 symlink out | `curl -s -o /dev/null -w '%{http_code}' $BASE/files/link-out/hosts` | `404` |
| AC-22 | M2 | §12.3 symlink in | `curl -s -o /dev/null -w '%{http_code}' $BASE/files/link-in/architecture.md` | `200` |
| AC-23 | M2 | §12.2 prefix | `curl -s -o /dev/null -w '%{http_code}' $BASE/files/evil/secret.md` | `404` |
| AC-24 | M2 | §10.3 cycle | `time curl -s $BASE/api/tree` | ≤ 2 s; finite; no `loop` entry |
| AC-25 | M2 | §7.1 hidden | Default, then `--include-hidden`: `/files/.hidden/note.md`, `/files/.env`, `/files/.git/config`, `/files/node_modules/pkg/index.md` | Default: all `404`. With `--include-hidden`: `.hidden/note.md` → `200`; `.env`, `.git/config`, `node_modules/...` still `404` |
| AC-26a | M2 | §12.1 Host/Origin | `curl -s -o /dev/null -w '%{http_code}'` on `$BASE/api/tree` with: `-H 'Host: evil.example:4100'`; `-H 'Host: 127.0.0.2:4100'`; `-H 'Origin: http://evil.example'`; no extra headers | `403`; `403`; `403`; `200`. A `403` response also carries `x-content-type-options: nosniff` and `cache-control: no-store`. With `Origin: null`: `/api/tree` gives `403`, `GET /files/docs/style.css` gives `200`, `POST` to it gives `403` (D11) |
| AC-26b | M4 | §12.1 events | `curl -s -o /dev/null -w '%{http_code}' -H 'Origin: http://evil.example' $BASE/api/events`, and the same with `-H 'Origin: null'` | `403`; `403` (D11 does not cover the event stream) |
| AC-26c | M5 | §12.1 non-loopback | Start with `--host 0.0.0.0` on a port of its own (the runner uses 4118: 4101 is held by the AC-25 server for the whole run); `curl -H 'Host: anything:<port>'` (no Origin) then `curl -H 'Host: a:<port>' -H 'Origin: http://b:<port>'` | `200`; `403` |
| AC-27 | M5 | §9.2 warning | `dbr tests/fixtures/site --host 0.0.0.0 --port <port>` (the runner uses 4119) | stderr contains `WARNING` and `exposes`; listens on the wildcard address (`0.0.0.0:<port>` or `*:<port>`); process keeps running |
| AC-28 | M2 | §12.1 default bind | `tests/listening.sh 4100` (uses `lsof`; falls back to `/proc/net/tcp` where `lsof` is absent, as in the Linux image) | `127.0.0.1:4100` only |
| AC-29 | M2 | §11 methods | `curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/file`; `-X PUT $BASE/files/x` | `405`; `405` |
| AC-30 | M2 | §11 CORS | `curl -sI -H 'Origin: http://localhost:9' $BASE/files/docs/style.css \| grep -ic access-control` | `0` |
| AC-31 | M2 | §12.5 CSP | `curl -sI $BASE/ \| grep -i content-security-policy` | Contains `default-src 'self'`, `object-src 'none'` and `frame-ancestors 'none'` |
| AC-32 | M0 | §12.6 vendor | `make test` runs the checksum test; then flip one byte of a vendored file | Passes; fails after the edit |
| AC-33 | M2 | §7.1 case | `/files/Node_Modules/pkg/index.md`, `/files/.GIT/config` (default and `--include-hidden`); `/files/docs/UPPER.MD` | `404`; `404`; `200` |
| AC-34 | M2 | §7.1 whitelist | `/files/notes.txt`, `/files/.env` (both modes), `/files/docs/flow.html` | `404`; `404`; `200` |
| AC-35 | M2 | §12.2 file kind | `/files/docs`, `/api/file?path=docs/dir.md`, `/api/file` (no parameter) | `404` for all three |
| AC-36 | M2 | §7.1 both paths | `/files/public/config` | `404`; `public` absent from the tree |
| AC-37 | M5 | §9.3 log safety | `curl -s "$BASE/files/%0d%0aX"`; inspect stderr. Then start the server on a directory whose name contains a newline and `WARNING: forged line` | The `denied:` line is one line (the request path stays percent-encoded and never reaches the log with raw control bytes); the startup line is one line with the newline escaped as `\x0a`, and no line starts with `WARNING: forged` |

### 13.3 Deep links and live reload

| ID | M | Requirement | Verification | Expected |
|---|---|---|---|---|
| AC-40 | M3 | §5 deep link | Fresh load of `/?file=docs/architecture.md`; reload; Back/Forward | File shown; `docs` expanded and file highlighted; reload keeps state; Back/Forward move between viewed files |
| AC-41 | M3 | §11 invalid | `/?file=does/not/exist.md`, `/?file=../../etc/hosts`, `/?file=.env` | `curl` status `200` for the shell; page shows "File not found" |
| AC-42 | M3 | §5 anchor | `/?file=docs/long.md#bottom` | The "Bottom" heading is in the viewport; opening another file afterwards starts at the top |
| AC-43 | M4 | §8.4 Markdown | Open `README.md`, append a line | The line appears within 2 s with no navigation; scroll position kept |
| AC-44 | M4 | §8.4 HTML | Open `docs/flow.html`, `touch` it | The iframe fires a new `load` event within 2 s |
| AC-45 | M4 | §8.4 removed | Delete the open file; then recreate it | "File no longer exists" with URL unchanged; the preview restores within 2 s of recreation |
| AC-46 | M4 | §8.2 tree | Create `docs/new.md`; later delete it | Appears in the sidebar within 2 s, then disappears; expanded folders stay expanded |
| AC-47 | M4 | §8.2 debounce | Write one file 50 times within 1 s | At most 5 re-renders in a 2 s window; the final content is shown |
| AC-48 | M4 | §8.1 ignored | `curl -N $BASE/api/events` while modifying `node_modules/pkg/index.md` | No event within 3 s |
| AC-50 | M4 | §8.3 shutdown | Connect an SSE client, send SIGINT | Client receives `bye`; process exits `0` within 2 s |
| AC-51 | M4 | §8.3 keep-alive | `curl -N $BASE/api/events` for 16 s | At least one `:` comment line arrives |
| AC-52 | M4 | §8.5 reconnect | Open a file in the browser, stop the server, restart it on the same port | Banner "Server unreachable, retrying" appears, then clears; the tree and the file are re-fetched without a manual reload |
| AC-53 | M4 | §8.2 aliases | Open `/?file=link-in/architecture.md`; edit `docs/architecture.md` | The view re-renders within 2 s |
| AC-54 | M4 | §8.4 asset reload | Open `docs/flow.html`; edit `docs/style.css` | The iframe reloads within 2 s |
| AC-55 | M4 | §8.3 order | Loop 100 times: create a file, wait for the `tree` event, immediately `curl /api/tree` | The new file is present in 100 of 100 responses |
| AC-56 | M4 | §8.3 SSE cap | Open 33 SSE connections | The 33rd gets `503` |
| AC-57 | M4 | §8.1 out-of-root link | `curl -N $BASE/api/events` while modifying `../site-evil/secret.md` (reached through the fixture symlink `evil`), on Linux and macOS | No event within 3 s (Linux would deliver one with the default `follow_symlinks`) |

### 13.4 CLI

| ID | M | Requirement | Verification | Expected |
|---|---|---|---|---|
| AC-60 | M5 | §9.1 bad dir | `dbr /no/such/dir; echo $?`; `dbr <dir with mode 000>; echo $?` (skipped when running as root) | stderr `error: directory not found: ...` / `cannot read directory`; exit `2` for both (a file argument is AC-89) |
| AC-61 | M5 | §9.1 port busy | Start two instances on port 4100 | Second prints `error: cannot bind 127.0.0.1:4100: ...`; exit `1` |
| AC-62 | M5 | §9.1 `--port 0` | `dbr tests/fixtures/site --port 0` | Startup line shows a non-zero port that answers `200` |
| AC-63 | M5 | §9.1 `--open` | macOS: run with `--open`; the runner does this only when `DOCS_BROWSER_SUITE_OPEN=1` is set, because it opens a real tab. Linux container (no desktop): run with `--open` | macOS: the OS accepts the request to open `http://127.0.0.1:<port>/` (no `warning:` on stderr) and the server answers `200`. Linux: stderr contains `warning: could not open a browser for http://127.0.0.1:<port>/` and the server still answers `200` |
| AC-64 | M5 | §9 help/version | `dbr --help`; `--version` | Exit `0`; help lists `--port` (with `[default: 4747]`), `--host`, `--no-open`, `--include-hidden`, `--all-worktrees`, `--verbose` |
| AC-65 | M5 | §9.1 zero config | Run AC-01 with `HOME=$(mktemp -d)` and an empty cwd | Passes |
| AC-66 | M5 | §9.3 logging | Run AC-20's requests with and without `--verbose` | `denied:` lines in both; per-request lines only with `--verbose` |
| AC-67 | M5 | §3.1 targets | Benchmark (T-5.4) on the §3.1 workload | Measured values recorded in the repository; misses listed |
| AC-68 | M5 | §9.1 wildcard open | macOS: `--host 0.0.0.0 --open` (same opt-in as AC-63). Linux container: same flags. The URL itself is also covered by the unit test `browse_url_never_uses_a_wildcard_address` | macOS: no `warning:` and the server answers `200`. Linux: the warning names `http://127.0.0.1:<port>/`, never `0.0.0.0` |
| AC-69 | M5 | §9.1 bind errors | macOS: `dbr . --port 80` as an unprivileged user. Linux: the same inside a container started with `--user 1000 --sysctl net.ipv4.ip_unprivileged_port_start=1024` (without the sysctl, Docker allows the bind, measured) | `error: cannot bind ...`; exit `1` |
| AC-88 | M5 | §9.1 default port fallback | Hold `127.0.0.1:4747` with a listener; run `dbr tests/fixtures/site` (no `--port`); then `dbr tests/fixtures/site --port 4747` | The startup line shows a port from 4748 to 4766 that answers `200`; stderr has `note: port 4747 is busy, using`; the explicit busy port exits `1` with `error: cannot bind 127.0.0.1:4747` |
| AC-89 | M5 | §9.1 file argument | Make a folder `repo/.git`, `repo/sub dir/中文 note.md`, `repo/.secret.md` and a folder `plain/` with `p.md` and `p.png`. Also `plain/p.json` and `plain/p.svg`. Run `dbr repo/sub dir/中文 note.md --port 0`; `dbr plain/p.md --port 0`; `dbr plain/p.png --port 0`; `dbr plain/p.json --port 0`; `dbr plain/p.svg`; `dbr repo/.secret.md` | Repo case: the `Serving` line shows `repo`, the `Opening` line has `?file=sub%20dir/%E4%B8%AD%E6%96%87%20note.md`, `/api/file` for that path answers `200`, `/api/tree` lists `sub dir`. Plain case: the root is `plain` and the URL has `?file=p.md`. `p.png` and `p.json` print `Opening` with `?file=p.png` and `?file=p.json`; `p.svg` exits `2` with `not a Markdown, HTML, image, PDF, JSON or YAML file`; the hidden file exits `2` with `cannot open file` |
| AC-91 | M5 | §9.1 `--ignore` | `dbr base --port 0 --ignore drafts --ignore private`, where `base` holds `drafts/a.md`, `docs/drafts/b.md`, `docs/drafts-old/c.md`, `docs/keep.md`, `private/p.md`, `node_modules/x.md`; then `dbr base --ignore a/b` and `dbr base --ignore ""` | `/api/file` for `drafts/a.md`, `docs/drafts/b.md` and `private/p.md` answers `404`; `docs/keep.md` answers `200`; `/api/tree` lists `drafts-old` and not `node_modules`; the two invalid names exit `2` |
| AC-95 | M3 | §7.3, §7.4 images and PDF | Browser `/`: read the type icons of `docs/pic.png` and `docs/doc.pdf` (tooltips `Image` and `PDF`); then `/?file=docs/pic.png` and `/?file=docs/doc.pdf` | The badges read `IMG` and `PDF`; the image loads with natural width `1` from `/files/docs/pic.png`; the PDF is an `iframe.pdf-frame` with `src` `/files/docs/doc.pdf` in a wide panel; the file information bar is shown for both |
| AC-96 | M3 | §7.1, §7.4 listing and serving of images and PDF | `GET /files/docs/doc.pdf` and `/files/docs/pic.png`; `GET /api/tree`; `GET /api/file?path=docs/doc.pdf` on the site fixture | The PDF answers `200`, `application/pdf` and the `/files/*` sandbox header; the PNG answers `200` `image/png`; the tree lists `pic.png` and `doc.pdf` and not `diagram.svg`; `/api/file` does not answer `200` for the PDF |
| AC-92 | M3 | §7.3 remembered folders | Browser `/`: clear the `docs-browser.expanded.*` keys; open `docs`; reload. Then store `docs` and `gone/folder` under the same key and reload. Then set another root's key; then `Reset to defaults` | After the reload `docs` is open; the stored list keeps only `docs`; the other root's key is untouched by this page; `Reset to defaults` removes every key and leaves no folder open |
| AC-93 | M3 | §7.3 VS Code link | Browser `/?file=docs/code.md`: read the `Open in VS Code` link of the file information bar (its `href` only; the link is never clicked) | The link reads `Open in VS Code`; its `href` is `vscode://file/` followed by the absolute path of `docs/code.md`, percent-encoded per segment |
| AC-94 | M5 | §7.3 absolute path and root key | Start the server on loopback and on `--host 0.0.0.0` with the site fixture; read `/api/info?path=docs/code.md` and `/api/version` on each | `absolutePath` is present on loopback and absent on `0.0.0.0`; `rootKey` is 16 lowercase hex digits and equal on both |
| AC-97 | M5 | §7.4 JSON and YAML previews | `GET /api/file?path=docs/data.json` and `docs/config.yaml`; `GET /files/docs/data.json`; `GET /api/tree` on the site fixture | The two `/api/file` answers are `200` with `text/plain`, and the bodies hold the fixture text; `/files/docs/data.json` answers `404`; the tree lists `data.json` and `config.yaml` |
| AC-103 | M3 | §7.3, §7.4 type icons | Browser `/`: for `README.md`, `docs/flow.html`, `docs/pic.png`, `docs/doc.pdf`, `docs/data.json` and `docs/config.yaml`, read each row's `img.badge`: its `src`, its tooltip, whether the image loaded, and that it has no text | Each `src` is `/icons/markdown.svg`, `html.svg`, `image.svg`, `pdf.svg`, `json.svg` or `yaml.svg`; each tooltip is the type name (`Markdown`, `HTML`, `Image`, `PDF`, `JSON`, `YAML`); each image has loaded; none has text |
| AC-102 | M3 | §7.3 icon | Browser `/`: read the page's `link[rel~=icon]`; `fetch('/favicon.svg')` | The link points to `/favicon.svg` with type `image/svg+xml`; the response is 200, an SVG document, with at least four colour fills (the folder, the sheet and the file-type marks) |
| AC-101 | M3 | §7.5 pinned tabs | Browser `/?file=README.md`: clear the `docs-browser.tabs.*` keys; pin `README.md`; command-click `docs/code.md`; plain-click `docs/architecture.md`; middle-click the pinned tab; load `/`; unpin `README.md` | After pinning the bar is `P:README.md`; after the plain click it is `P:README.md` then `*docs/architecture.md` (the unpinned `docs/code.md` tab was replaced, the pinned one kept); the pinned tab has no close button and survives the middle click; the bare reload shows both, pinned first; after unpinning the order is `README.md`, `*docs/architecture.md` and `README.md` has a close button again |
| AC-100 | M3 | §7.3 favorites | Browser `/?file=README.md`: clear the `docs-browser.favorites.*` keys; star `docs/code.md` in its row and `docs` in its summary; reload `/`; click the `docs` entry in the Favorites list, then the `docs/code.md` entry; un-star `docs/code.md` from the list | The Favorites section is hidden before any star; both stars are pressed; the list holds both after the reload; the `docs` entry opens the folder in the tree; the file entry activates the `docs/code.md` tab; after un-starring the list holds one entry and the tree star is not pressed |
| AC-99 | M3 | §7.5 remembered tabs | Browser `/?file=README.md`: clear the `docs-browser.tabs.*` keys; command-click `docs/code.md` in the tree; load `/` with no `file` | Before the reload, two tabs with `docs/code.md` active; after it, the same two tabs with `docs/code.md` active, the address shows `file=`, and exactly one `docs-browser.tabs.*` key is stored |
| AC-105 | M3 | §7.4 CSV table, full panel | Browser `/?file=docs/wide.csv` (16 columns, 40 rows): read the frame `.csv-wrap` and the preview; scroll the frame down by 200 px and read the top of the letter row again | The frame is at least as wide as the preview less 40 px (the padding on both sides and the border), reaches the bottom of the viewport less 60 px and is at least 200 px high; the table is wider than the frame and the frame scrolls both ways; after the frame scrolls 200 px, the letter row sits at the frame's top edge (pinned); the table has 17 letter cells (corner and `A` to `P`); the copy toggle (in the tab bar) and any visible outline button do not overlap the frame |
| AC-104 | M3 | §7.4 CSV table | Browser `/?file=docs/table.csv` (fixture: a header row, a quoted `"a, b"` cell, a `<b>bold</b>` cell, numbers) | The table `table.csv-table` has column letters `A`, `B`, `C` in its first row and `1 name qty note` as its header row; body rows are `2 widget 3 <b>bold</b>` and `3 a, b 4 plain` as text (no `<b>` element); numeric cells are right-aligned; the letter row and header are `position: sticky`; body row numbers are not pinned to the top; cells carry a `rb0`–`rb5` tint class; no `pre` is used |
| AC-98 | M3 | §7.4 JSON and YAML previews | Browser `/`: read the JSON and YAML type icons; then `/?file=docs/data.json` and `/?file=docs/config.yaml` | The badges read `JSON` and `YAML`; each preview is a `pre.text-preview` whose `code` holds the file text, highlighted (it has spans); the JSON code has the class `language-json` |
| AC-90 | M3 | §7.4 code copy | Browser `/?file=docs/code.md`: click the `Copy` button of the first code block; then `/?file=docs/palette.md` | Each code block has one button and the mermaid diagrams have none; after the click the button shows `✓` and the block's code text is unchanged |

### 13.5 Unit tests

| ID | M | Test | Expected |
|---|---|---|---|
| UT-01 | M1 | Resolver with traversal inputs: `..`, absolute, backslash, NUL, `%2e%2e` literal | `Denied` for each; a literal `%2e%2e` is only "not found" |
| UT-02 | M1 | Sibling prefix `docs-evil` vs `docs` | `Denied` |
| UT-03 | M1 | Symlink inside root, outside root, dangling | Allowed, `Denied`, `Denied` |
| UT-04 | M1 | `visible()` with dot names, ignore-list names in other cases (`Node_Modules`, `.GIT`), `--include-hidden` on and off | Case-insensitive; ignore list excluded in both modes |
| UT-05 | M1 | Both-path visibility: `public -> .git` | `Denied` |
| UT-06 | M1 | Whitelist and extension case (`UPPER.MD`, `.PNG`, `.env`, no extension) | Matches §7.1 |
| UT-07 | M1 | Directory target, permission denied, non-UTF-8 name | `Denied` |
| UT-08 | M1 | Scanner: ancestor cycle (`loop/self -> ..`) omitted; depth cap 64 | Terminates; entry omitted |
| UT-09 | M1 | Scanner: cap of 50,000 entries | `truncated = true` |
| UT-10 | M1 | `aliases`: `link-in/x` and `docs/x` share one canonical path | Both listed paths present |
| UT-11 | M1 | Folders with no supported file are pruned | Pruned |
| UT-12 | M4 | Classifier table in §8.2 (in/out of snapshot × exists/missing) | `changed`, `removed`, `tree`, ignored as specified |
| UT-13 | M4 | Broadcast channel capacity 1, send 100 events | The slow subscriber receives exactly one `resync` |
| UT-14 | M4 | Watcher init failure injected | Server keeps running; `unavailable` event sent |
| UT-15 | M4 | Rebuild coalescing: 10 events during a rebuild | Exactly one extra rebuild; never two in flight |
| UT-16 | M4 | Rebuild failure | Previous tree kept; no `tree` event; next event retries |
| UT-17 | M3 | Content search | Finds text in visible Markdown and HTML only (tags ignored, ASCII case folded, ignore list, hidden folders, other extensions, symlinks once, out-of-root and oversized files skipped); snippets cut on character boundaries |
| UT-18 | M3 | Search query and limits | Query under 2 and over 200 characters refused, trimmed otherwise; 100 files then `truncated` |
| UT-19 | M3 | File information, plain folder | A file outside any repository has size, modified time and no `git`; a directory and a missing path give nothing |
| UT-20 | M3 | File information, repository | In a fresh repository on branch `trunk`: an untracked file shows the branch, no commit and `dirty`; after a commit it shows the commit subject, a time and not `dirty`; an edit makes it `dirty` again |
| UT-21 | M3 | File information, untrusted repository | A repository whose config names a clean filter that creates a marker file: reading the file's information never creates the marker, still reports the file as changed after an edit and as unchanged after it is restored |
| UT-22 | M5 | §9.1 default port fallback | Busy start port: the bind moves to the next free port in range; all tries busy: an OS-chosen port is used |
| UT-23 | M5 | §9.1 file argument root | The root is the nearest `.git` above the file (a folder or a `.git` file); none: the file's folder; unsupported and missing files are refused |
| UT-24 | M5 | §9.1 file URL | `?file=` value is percent-encoded per byte with `/` kept; the base URL is kept |
| UT-27 | M3 | §7.1, §7.4 extension sets | `LISTED_EXTENSIONS` has the documents, the raster images and `pdf`, and not `svg` or `json`; `pdf` is served and is not a Markdown extension |
| UT-28 | M3 | §7.3 badges and media types | `frontend/lib.test.js` `ut_28`: `isImage`, `isPdf` and `badgeFor` give the labels `Markdown`, `HTML`, `Image` and `PDF` |
| UT-40 | M5 | §7.4 edit marks, block state | `frontend/lib.test.js` (`ut_40`): `blockMark` takes `u` over `s` over `c` and the newest committed time; `editMarkText` gives `Uncommitted changes, not staged` or `staged`, then `57 minutes ago` |
| UT-39 | M5 | §7.4 edit marks, staged and not staged | `src/marks.rs` (`ut_39`): in a real repository a committed line is `c`, a line changed and added to the index is `s`, a line changed after that is `u` (untracked files: UT-56) |
| UT-38 | M5 | §7.4 edit marks, blame parsing | `src/marks.rs` (`ut_38`): the commit of each blame line and its committer time are read from porcelain output |
| UT-37 | M5 | §7.4 JSONL | `frontend/lib.test.js` (`ut_37`): `badgeFor` gives the JSONL label, class and JSON icon; `textLanguage` is null for JSONL and `json` for JSON; `isPreviewText` accepts `.JSONL` |
| UT-36 | M5 | §7.3 git-ignored entries | `src/tree.rs` (`ut_36`): in a repository, an ignored file and an ignored folder and everything in it are marked; a tracked file matching an ignore pattern and an untracked file that is not ignored are not |
| UT-35 | M5 | §7.4 allowing a data file | `server.rs` (`ut_35`): only the exact `Origin: null` counts as a sandboxed page; no `Origin`, `NULL`, a foreign origin and the server's own origin do not |
| UT-34 | M5 | §7.4 allowing a data file | `server.rs` (`ut_34`): a path nobody asked for is refused by `allow_pending`; a refused file is announced once (one `denied` event for two requests) and waits; after the allow it is served and no longer waits, and a second allow is refused; more than 20 waiting files drop the oldest |
| UT-33 | M5 | §7.4 allowing a data file | `resolve.rs` (`ut_33`): `Endpoint::Data` accepts `.csv` and `.json` under the usual checks and refuses `.md` (`not-whitelisted`), a hidden folder, a symlink out of the root, a missing file and `..` |
| UT-32 | M5 | §7.4 copy menu paths | `frontend/lib.test.js` (`ut_32`): `fileName` gives the last path part; `parentFolder` gives `docs/sub` for `docs/sub/a.md`, `.` for a root-level file, `/Users/x` for `/Users/x/a.md` and `/` for `/a.md` |
| UT-31 | M5 | §7.4 CSV table | `frontend/lib.test.js` (`ut_31`): `parseCsv` handles quoted commas, `""` escapes, line breaks inside quotes, CRLF, empty fields, ragged rows, a BOM and the empty file; `columnLetters` gives `A`, `Z`, `AA`, `AZ`, `BA`, `ZZ`; `isNumericCell` accepts `-4.5`, `+1e3`, `.5` and rejects `1,000` and `12abc`; `rainbowClass` cycles through `rb0`–`rb5`; `isCsv` |
| UT-30 | M5 | §9.1 file argument types | `resolve_entry` accepts every listed type (documents, images, PDF, JSON, YAML, YML) and refuses SVG, `.txt`, `.env`, `.js` and a name without an extension |
| UT-29 | M5 | §7.4 text previews | `docs/data.json`, `docs/config.yaml` and `docs/notes.md` read through `/api/file` (`ApiText`); `/files/*` refuses the JSON and YAML (`NotWhitelisted`); `/api/file` refuses a PNG; JSON is indexed and `.txt` is not |
| UT-26 | M5 | §7.3 root key | `root_key` is 16 lowercase hex digits, the same for the same root, different for another root, and does not contain the path |
| UT-25 | M5 | §9.1 `--ignore` | A listed name hides that exact component at any depth; a longer name, a substring or another case stays visible; the built-in five stay hidden; a request for a hidden path is `NotVisible` |

Case-variant inputs in UT-01 to UT-07 are portable only as "denied": on macOS the lookup succeeds and the visibility check then blocks it, on Linux the lookup fails with NotFound (T-0.8). Assertions on canonical strings (for example for `link-out`, which is `/private/etc/hosts` on macOS and `/etc/hosts` on Linux) must be platform-aware.

### 13.6 Coverage matrix

| Requirement | Checked by |
|---|---|
| §3 goals 1 to 8 | AC-01, AC-02, AC-03b, AC-04, AC-06, AC-43, AC-40 |
| §5 sidebar width | AC-70 |
| §6 Markdown, links, images, UTF-8, slugs | AC-03a/b, AC-09, AC-10, AC-15, AC-16, AC-17 |
| §6 Mermaid and error box | AC-04, AC-05 |
| §6, §12.4 HTML isolation | AC-06, AC-07a/b |
| §7 tree, caps | AC-02, AC-14a/b, UT-08, UT-09, UT-11 |
| §7.3 name filter, search, badges | AC-72, AC-73, AC-74, UT-17, UT-18 |
| §7.3 folder buttons, wrap; §7.4 outline, settings | AC-75 |
| §6 theme toggle | AC-76 |
| §7.4 contents links and outline jumps | AC-77 |
| §7.4 copy file name | AC-78 |
| §7.4 dead contents links | AC-79 |
| §6 Mermaid contrast | AC-80 |
| §7.5 tabs and shortcuts | AC-81, AC-82 |
| §7.3 sidebar layout | AC-83 |
| §7.4 Mermaid colours (dark) | AC-84 |
| §7.4 full-screen diagram and image viewer | AC-85, AC-133, UT-55 |
| §7.3, §11 version display | AC-86 |
| §7.3, §11 file information | AC-87, UT-19, UT-20, UT-21 |
| §7.3 remembered folders, VS Code link | AC-92, AC-93, AC-94, UT-26 |
| §7.5 remembered tabs | AC-99 |
| §7.3 favorites | AC-100 |
| §7.5 pinned tabs | AC-101 |
| §7.3 icon | AC-102 |
| §7.3, §7.4 type icons | AC-103 |
| §7.3, §7.4 images and PDF | AC-95, AC-96, UT-27, UT-28 |
| §7.4 JSON and YAML previews | AC-97, AC-98, UT-29 |
| §7.4 CSV table | AC-104, AC-105, UT-31 |
| §7.4 copy menu | AC-78, AC-106, UT-32 |
| §7.3 git-ignored entries | AC-110, UT-36 |
| §7.4 JSONL preview | AC-111, UT-37 |
| §7.4 edit marks | AC-112, AC-113, AC-135, AC-136, UT-38, UT-39, UT-40, UT-41, UT-42, UT-56 |
| §8.1, §8.3 git state event | AC-137, AC-138, UT-59 |
| §8.4 git event and re-render | AC-141, AC-142, AC-143, UT-62 |
| §8.4 HTML scroll position | AC-144, UT-63 |
| §8.4 the reader's place | AC-145 |
| §7.5 shortcuts inside an HTML preview | AC-146 |
| §7.3 hiding the file list | AC-147 |
| §7.7 find in the document | AC-148, UT-64 |
| §12.5 `--allow-frame` | AC-149, UT-65 |
| §7.3 the file list in a frame | AC-150 |
| §7.3 git states in the tree, §11 git status | AC-139, UT-58, UT-60 |
| §7.4 virtual text window | AC-114, AC-140, UT-61 |
| §7.4 JSON key colours | AC-111, AC-115, UT-37 |
| §7.4 JSON tree view | AC-98, AC-116, AC-117, AC-121, AC-122, AC-123, UT-44 |
| §7.4 changed line numbers in Markdown | AC-125, AC-134, UT-45, UT-57 |
| §7.4 joined edit bars | AC-126 |
| §7.5 file path bar | AC-127, UT-46 |
| §7.6 worktree mounts and finding them again, §9 `--all-worktrees`, §8.1 watch, §12.2 and §12.3 mounts | AC-128 to AC-132, UT-47 to UT-54 |
| §7.5 G and g on a text preview | AC-118 |
| §7.5 the window follows the scroll | AC-119 |
| §7.5 q closes the tab | AC-120 |
| §7.5 quick open | AC-82, AC-124 |
| §7.4 allowing a data file | AC-107, AC-108, UT-33, UT-34, UT-35 |
| §7.4 code copy | AC-90 |
| §6 theme | AC-71 |
| §7.1 visibility, whitelist, case | AC-25, AC-33, AC-34, AC-36, UT-04 to UT-06 |
| §8 live reload | AC-43 to AC-48, AC-50 to AC-57, UT-12 to UT-16 |
| §8.5 failures | AC-52, UT-14 |
| §9 CLI | AC-60 to AC-69, AC-01, AC-27, AC-109 |
| §9.3 logging | AC-37, AC-66 |
| §11 API shape, headers, status | AC-03a, AC-08, AC-11, AC-12a, AC-29, AC-30, AC-35 |
| §12.1 Host/Origin | AC-26a/b/c |
| §12.2, §12.3 resolver and symlinks | AC-20 to AC-24, AC-35, UT-01 to UT-07, UT-10 |
| §12.5, §12.6 CSP, vendoring | AC-31, AC-32 |
| §3.1 targets | AC-67 |

## 14. Future Features

- Windows support (UNC and `\\?\` canonical prefixes, case rules)
- Opt-in flag to relax HTML isolation (e.g. CORS on `/files/*`) for pages that need `fetch()` of local files: not adopted; revisit only with a concrete need
- Opt-in for Markdown raw HTML, with sanitization: deferred
- Remove names from the built-in ignore list: not adopted (D1 is fixed; `--ignore` only adds)
- Polling fallback when the OS watcher is unavailable
- Browser automation for all browser checks in §13
- Table of contents
- Keyboard navigation
- Config file such as `.docs-browser.json`: not adopted; revisit only with a concrete need
- Prebuilt cross-platform release binaries

## 15. Decisions and Open Questions

### Decisions

| ID | Decision |
|---|---|
| D1 | Hidden (dot-prefixed) and ignored paths are not readable by default. `--include-hidden` opens dot-prefixed paths only; `.git`, `node_modules`, `dist`, `build`, `.cache` are always excluded |
| D2 | A non-loopback `--host` produces a warning only; it is not refused |
| D3 | Markdown raw HTML is off, with no opt-in flag in the MVP. Not adopted; revisit only with a concrete need |
| D4 | HTML previews cannot `fetch()` local files (opaque origin); no opt-in flag in the MVP. Not adopted; revisit only with a concrete need |
| D5 | Markdown links that resolve outside the root, or to non-visible or non-whitelisted files, render as plain text |
| D6 | A sub-hash on an HTML deep link is ignored |
| D7 | `/files/*` serves only the extension whitelist in §7.1; everything else is 404 |
| D8 | The residual exposure of `--include-hidden` (whitelisted files in dot folders) is accepted |
| D9 | The Origin check stays on in non-loopback mode, as a same-origin comparison with `Host` |
| D10 | In-root symlinks are followed and listed; the watcher covers them through the root watch, and events are delivered per listed path via `aliases` |
| D11 | `Origin: null` is accepted for GET and HEAD on `/files/*` only, so HTML previews keep their relative assets in browsers that send it (12.1). Approved by the user after a measurement; the strict same-origin rule stays for `/api/*` and the event stream |
| D12 | `--all-worktrees` lists worktrees as mounts of the one tree, under `@worktrees/<label>/` (a path prefix, not a query), found at startup and again when a repository's `worktrees` folder changes (7.6); a link that leaves its mount is plain text (D5); a worktree that git names but that has no `.git` of its own is never mounted. The default stays one root, with no `git` run for it |

### Open questions

1. Is the crate name `docs-browser` available on crates.io? Not checked. `cargo install --git` is the install path until it is.
2. When, if ever, should Windows be supported?

## 16. Milestones and Tasks

Each task lists the acceptance criteria (AC) and unit tests (UT) it delivers. **Every AC and UT belongs to exactly one milestone**, the one in its `M` column in §13. After each milestone there is a **checkpoint task**: run `/reviewer:result` on that milestone's diff; do not start the next milestone while any **CRITICAL or HIGH** finding remains.

A spike task is done when `docs/spikes/<task>.md` exists and answers every question listed for that task.

### M0 — Validate assumptions, scaffolding

| Task | Description | Depends | Done when |
|---|---|---|---|
| T-0.1 | Scaffold the crate; choose and pin crate versions; compile a hello-world axum server with a wildcard route and an SSE route | none | `cargo run` serves a wildcard path and a stream; versions recorded in `Cargo.toml` |
| T-0.6 | `tests/make-fixtures.sh` builds the §13.0 tree | none | `ls -laR tests/fixtures/site` shows the listed symlinks, `.git`, `big.md`, `utf8-bad.md` |
| T-0.7 | Makefile with `help`, `build`, `run`, `test`, `clean` | T-0.1 | `make help` lists the targets; `make test` runs `cargo test` |
| T-0.2 | Vendor `markdown-it`, `markdown-it-task-lists`, `mermaid`, `highlight.js`; write `VERSIONS` and `CHECKSUMS`; checksum test | T-0.7 | AC-32 |
| T-0.3 | Spike on `notify` + `notify-debouncer-mini` on macOS and Linux. Questions: does a recursive watch follow symlinks? Can ignored directories be excluded? Is removal distinguishable? What does overflow look like? What is the inotify watch limit failure? | T-0.1 | Spike note answers all five |
| T-0.4 | Check that Mermaid renders under the planned CSP | T-0.2 | Spike note states the final `style-src` |
| T-0.5 | `cargo package --list` and `cargo publish --dry-run` | T-0.2 | Package list contains `frontend/` |
| T-0.8 | macOS spike: what does `canonicalize` return for `/files/Node_Modules/...` and `.GIT/config`; is the volume case-insensitive; Unicode normalization of the CJK fixture | T-0.6 | Spike note answers all three |
| T-0.9 | axum extractor spike: what do `Path` and `Query` return for `%2e%2e`, `%252e`, `%00`, `%5C`? | T-0.1 | Spike note lists the decoded strings; confirms the resolver never needs to decode |
| **CP-0** | Checkpoint review | all above | No CRITICAL or HIGH |

### M1 — Resolver and scanner (library level)

| Task | Description | Depends | Done when |
|---|---|---|---|
| T-1.1 | `resolve.rs`, `visible()`, whitelist | T-0.8, T-0.9 | UT-01 to UT-07 |
| T-1.2 | `tree.rs`: scanner, ancestor cycle rule, caps, aliases, pruning | T-1.1 | UT-08 to UT-11 |
| **CP-1** | Checkpoint review | T-1.1, T-1.2 | No CRITICAL or HIGH |

### M2 — Server and security (HTTP level)

| Task | Description | Depends | Done when |
|---|---|---|---|
| T-2.0 | `main.rs` minimal: `directory`, `--port`, `--host`, startup line, `AppState`, initial tree build | T-1.2 | AC-01, AC-28 |
| T-2.1 | Routes `/api/tree`, `/api/file`, `/files/*` with the §11 status codes | T-2.0 | AC-02, AC-03a, AC-08, AC-11, AC-12a, AC-13a, AC-14a, AC-24, AC-29, AC-35 |
| T-2.2 | Headers: `/files/*` sandbox CSP, no CORS, caching, app-shell CSP | T-2.1 | AC-07a, AC-30, AC-31 |
| T-2.3 | `Host` and `Origin` validation (loopback mode) | T-2.1 | AC-26a |
| T-2.4 | Security behaviours through HTTP: traversal, symlinks, hidden, whitelist, case | T-2.1 | AC-20, AC-21, AC-22, AC-23, AC-25, AC-33, AC-34, AC-36 |
| **CP-2** | Checkpoint review | T-2.0 to T-2.4 | No CRITICAL or HIGH |

### M3 — Frontend

| Task | Description | Depends | Done when |
|---|---|---|---|
| T-3.1 | `lib.js` (slug, link rewriting, URL state) with `node --test` | T-0.2 | AC-16 |
| T-3.2a | Shell, tree, Markdown rendering, link and image rules, UTF-8 banner | T-2.2, T-3.1 | AC-03b, AC-09, AC-10, AC-13b, AC-15, AC-17 |
| T-3.2b | Mermaid with error box | T-3.2a, T-0.4 | AC-04, AC-05 |
| T-3.2c | HTML iframe preview and the top-level check | T-3.2a | AC-06, AC-07b |
| T-3.3 | Deep links, history, anchors, not-found, size and truncation states | T-3.2a | AC-12b, AC-14b, AC-40, AC-41, AC-42 |
| T-3.5 | Resizable sidebar (added after M5, on request): divider, drag, keyboard, double click, limits, `localStorage` | T-3.2a | AC-70 |
| T-3.6 | Dracula theme, rainbow headings, `MD`/`HTML` badges, expand/collapse all, name filter, full-text search and `GET /api/search`, default port 4747 (added after M5, on request) | T-3.5 | AC-71, AC-72, AC-73, AC-74, UT-17, UT-18, AC-64 |
| T-3.7 | Folder buttons, wrap toggle, full-panel HTML, floating outline, settings dialog (added on request) | T-3.6 | AC-75 |
| T-3.8 | Light/dark toggle button and quote contrast (added on request) | T-3.7 | AC-76 |
| T-3.9 | Fuzzy ranked file name search, outer-panel snap-back, lenient anchor lookup for emoji headings (added on request) | T-3.8 | AC-73, AC-75, AC-77 |
| T-3.10 | Copy file name button (added on request) | T-3.9 | AC-78 |
| T-3.11 | Mark contents links to missing headings (added on request) | T-3.10 | AC-79 |
| T-3.12 | Mermaid text contrast per node (added on request) | T-3.11 | AC-80 |
| T-3.13 | In-page tabs and keyboard shortcuts; theme/settings bar at the bottom, scope switch in the search box (added on request) | T-3.12 | AC-81, AC-82, AC-83 |
| T-3.14 | Dark Mermaid: a distinct Dracula accent per plain node and per participant (added on request) | T-3.13 | AC-84 |
| T-3.15 | Full-screen Mermaid viewer with drag and wheel zoom (added on request) | T-3.14 | AC-85 |
| T-3.16 | Image viewer: a click opens an image in the diagram viewer; shared `fitScale` and `zoomView`; a 320 × 200 fixture (added on request) | T-3.15 | AC-133, UT-55 |
| T-3.17 | Per-line margin colours: each changed line number of the Markdown margin takes the colour of its own state, as runs of one state; `changedLineRuns` (added on request) | T-3.16 | AC-134, UT-57 |
| T-3.16 | Version in the footer and `GET /api/version` (added on request) | T-3.15 | AC-86 |
| T-3.17 | File information status bar and `GET /api/info` (times and optional git facts, added on request) | T-3.16 | AC-87, UT-19, UT-20, UT-21 |
| T-3.4 | Try a headless-Chrome script for the browser checks; keep it only if it is stable | T-3.3 | Script committed, or note explaining why not |
| **CP-3** | Checkpoint review | T-3.1 to T-3.3 | No CRITICAL or HIGH |

### M4 — Live reload

| Task | Description | Depends | Done when |
|---|---|---|---|
| T-4.1 | `watch.rs`: watch scope, debounce, `follow_symlinks(false)`, watcher-failure handling | T-0.3, T-2.0 | AC-47, AC-48, AC-57 |
| T-4.2 | State task: snapshot, classifier, aliases, rebuild-then-broadcast, coalescing, failure handling | T-4.1, T-1.2 | UT-12, UT-15, UT-16, AC-46, AC-53, AC-55 |
| T-4.3 | `/api/events`: keep-alive, bounded channel, `resync`, `unavailable`, `bye`, 32-stream cap, graceful shutdown, events Origin check | T-4.2 | UT-13, UT-14, AC-26b, AC-50, AC-51, AC-56 |
| T-4.4 | Client event handling, restore, failure banners, asset reload | T-4.3, T-3.3 | AC-43, AC-44, AC-45, AC-52, AC-54 |
| T-4.5 | Git state event: git folder and `refs` targets, `{"type":"git"}`, client re-render on `git` (added on request) | T-4.4 | AC-137, AC-138, UT-59 |
| T-4.6 | A git event does not redraw the open file: reuse of unchanged Markdown, held height while a changed page renders, no reload of HTML or media (added on request) | T-4.5 | AC-141, AC-142, AC-143, UT-62 |
| T-4.7 | An HTML preview keeps its scroll position on a live reload: the scroll script for the viewer's frame and its message channel (added on request) | T-4.6 | AC-144, UT-63 |
| T-4.8 | The reader's place is kept for every previewed type by one take-and-restore step, with one check over all types (added on request) | T-4.7 | AC-145 |
| T-4.9 | The shortcuts work while the focus is inside an HTML preview: the script of T-4.7 passes them on (added on request) | T-4.7 | AC-146 |
| T-4.10 | The file list can be hidden and shown again (added on request) | T-4.9 | AC-147 |
| T-4.11 | Find in the open document (added on request) | T-4.10 | AC-148, UT-64 |
| **CP-4** | Checkpoint review | T-4.1 to T-4.4 | No CRITICAL or HIGH |

### M5 — CLI, hardening, release

| Task | Description | Depends | Done when |
|---|---|---|---|
| T-5.1 | Full CLI: flags, exit codes, host warning, `--open`, verbose, log escaping, non-loopback Origin rule | T-4.3 | AC-26c, AC-27, AC-37, AC-60 to AC-66, AC-68, AC-69 |
| T-5.6 | Default port fallback and `--open` by default with `--no-open` (added on request) | T-5.1 | AC-64, AC-88, UT-22 |
| T-5.7 | A file argument serves its git repository (or folder) and opens the file (added on request) | T-5.6 | AC-60, AC-89, UT-23, UT-24 |
| T-5.8 | `--all-worktrees`: discovery, mounts in the resolver, scan, watcher and links (added on request) | T-5.7, T-4.2 | AC-64, AC-128 to AC-130, UT-47 to UT-52 |
| T-5.9 | `--all-worktrees` follows the repository while the server runs: swappable resolver, a watcher that changes its targets, discovery again with stable labels (added on request) | T-5.8 | AC-131, AC-132, UT-53, UT-54 |
| T-5.10 | Edit marks of a new file: a file not in HEAD and not ignored gets state `n` on every line (`file_marks`, `GET /api/marks`); amber bar, margin and row class in the preview (added on request) | T-5.9, T-3.17 | AC-135, UT-56 |
| T-3.18 | Edit marks: the margin numbers are empty runs with `data-text`, drawn by CSS (added on request) | T-3.17 | AC-136 |
| T-3.20 | Text preview scroll position: `overflow-anchor: none` on `.text-preview` (added on request) | T-3.19 | AC-140, UT-61 |
| T-3.19 | Git state marks in the tree: `treeStateClass`, bars on file rows, refetch on `tree`, `changed`, `resync` and `git` (added on request) | T-3.18, T-5.12 | AC-139, UT-60 |
| T-5.11 | Suite exit code: 0 when every skip is an opener check (added on request) | T-5.10 | `tests/test_suite_exit.py` |
| T-5.12 | `GET /api/status`: per-repository states from `ls-files`, `ls-tree` and no-filter hashes; symlinks and submodules skipped; the 20000-file limit (added on request) | T-5.11 | UT-58 |
| T-5.13 | `--allow-frame`: pages of named origins may show the viewer in a frame (added on request) | T-5.12 | AC-149, UT-65 |
| T-5.14 | In a frame the file list goes when a file opens (added on request) | T-5.13 | AC-150 |
| T-5.2 | README | T-5.1 | `make help` documented; install path stated |
| T-5.3 | **MVP exit gate:** run the whole §13 suite on macOS **and** on Linux | T-5.1 | Every AC and UT passes on both. A criterion may be waived only by an explicit, dated note in this PRD, approved by its owner |
| T-5.4 | Benchmark on the §3.1 workload | T-5.1 | AC-67 |
| T-5.5 | Tag `v0.1.0`, then a no-op `v0.1.1`; install each; roll back by installing `v0.1.0` over `v0.1.1`; run the smoke subset after each | T-5.3 | Smoke subset passes on both tags |
| **CP-5** | Final result review | T-5.1 to T-5.5 | No CRITICAL or HIGH |
