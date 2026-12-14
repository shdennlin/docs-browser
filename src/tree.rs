//! File tree scanner (PRD 7, 10.2, 10.3).
//!
//! Symlinks are handled manually: an in-root symlink is listed and followed, an out-of-root,
//! dangling or invisible one is skipped, and a directory symlink that points at the current
//! directory or one of its ancestors (a cycle) is omitted.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::resolve::{
    has_extension, is_indexed, rel_to_string, visible, Resolver, LISTED_EXTENSIONS, MOUNT_DIR,
};

/// Entry cap of PRD 7.2.
pub const MAX_ENTRIES: usize = 50_000;
/// Directory depth cap of PRD 7.2.
pub const MAX_DEPTH: usize = 64;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Directory,
    File,
}

/// One node of `GET /api/tree`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TreeEntry {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: EntryKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<TreeEntry>,
    /// Git ignores this entry, or a folder it is in (PRD 7.3): the viewer shows it in gray.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ignored: bool,
}

/// Snapshot record of a visible, whitelisted file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileInfo {
    /// Canonical path relative to the root, `/` separated.
    pub canonical_rel: String,
}

/// The cached tree state (PRD 10.2): what `/api/tree` returns plus the snapshot index.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TreeState {
    pub entries: Vec<TreeEntry>,
    /// Listed path -> info, for every visible whitelisted file (assets included).
    pub index: HashMap<String, FileInfo>,
    /// Canonical relative path -> every listed path that leads to it.
    pub aliases: HashMap<String, Vec<String>>,
    pub truncated: bool,
}

pub fn scan(resolver: &Resolver) -> TreeState {
    scan_with_limits(resolver, MAX_ENTRIES, MAX_DEPTH)
}

/// Like [`scan`], but fails when the root itself cannot be listed, so that a live rebuild can keep the
/// previous tree instead of swapping in an empty one (PRD 8.3).
pub fn try_scan(resolver: &Resolver) -> std::io::Result<TreeState> {
    fs::read_dir(resolver.root())?;
    Ok(scan(resolver))
}

pub fn scan_with_limits(resolver: &Resolver, max_entries: usize, max_depth: usize) -> TreeState {
    let (mut state, mut used) = scan_root(resolver, max_entries, max_depth, 0);
    if !resolver.has_mounts() {
        return state;
    }
    // Worktree mounts (PRD 7.6): each is scanned as a root of its own, then listed under `@worktrees/<label>/`.
    // One entry count is shared by all roots; a mount that cannot be listed is simply empty.
    let mut folders: Vec<TreeEntry> = Vec::new();
    for mount in resolver.mounts() {
        if state.truncated {
            break;
        }
        let (scanned, after) = scan_root(&mount.resolver, max_entries, max_depth, used);
        used = after;
        state.truncated |= scanned.truncated;
        let prefix = mount.prefix();
        for (listed, info) in scanned.index {
            let canonical_rel = format!("{prefix}{}", info.canonical_rel);
            state.index.insert(format!("{prefix}{listed}"), FileInfo { canonical_rel });
        }
        for (canonical, listed) in scanned.aliases {
            let listed = listed.into_iter().map(|l| format!("{prefix}{l}")).collect();
            state.aliases.insert(format!("{prefix}{canonical}"), listed);
        }
        if !scanned.entries.is_empty() {
            folders.push(TreeEntry {
                name: mount.label.clone(),
                kind: EntryKind::Directory,
                path: None,
                children: prefixed(scanned.entries, &prefix),
                ignored: false,
            });
        }
    }
    if !folders.is_empty() {
        let at = state.entries.iter().rposition(|e| e.kind == EntryKind::Directory).map_or(0, |i| i + 1);
        state.entries.insert(
            at,
            TreeEntry { name: MOUNT_DIR.to_string(), kind: EntryKind::Directory, path: None, children: folders, ignored: false },
        );
    }
    state
}

/// The entries with `prefix` in front of every file path.
fn prefixed(entries: Vec<TreeEntry>, prefix: &str) -> Vec<TreeEntry> {
    entries
        .into_iter()
        .map(|mut e| {
            e.path = e.path.map(|p| format!("{prefix}{p}"));
            e.children = prefixed(e.children, prefix);
            e
        })
        .collect()
}

/// Scans one root; `used` entries are already counted against `max_entries`. Returns the tree and the
/// count after this root.
fn scan_root(resolver: &Resolver, max_entries: usize, max_depth: usize, used: usize) -> (TreeState, usize) {
    let mut scanner = Scanner {
        resolver,
        max_entries,
        max_depth,
        count: used,
        truncated: false,
        index: HashMap::new(),
        aliases: HashMap::new(),
    };
    let root = resolver.root().to_path_buf();
    let scope = GitScope { prefix: String::new(), ignored: Rc::new(crate::info::ignored_paths(&root)) };
    let mut chain = vec![root.clone()];
    let entries = scanner.scan_dir(&root, "", &root, &mut chain, 0, false, &scope);
    let state = TreeState {
        entries,
        index: scanner.index,
        aliases: scanner.aliases,
        truncated: scanner.truncated,
    };
    (state, scanner.count)
}

struct Scanner<'a> {
    resolver: &'a Resolver,
    max_entries: usize,
    max_depth: usize,
    count: usize,
    truncated: bool,
    index: HashMap<String, FileInfo>,
    aliases: HashMap<String, Vec<String>>,
}

/// The git repository that governs a folder of the tree (PRD 7.3): the ignore set of `ignored` is relative
/// to the listed folder `prefix` (empty for the served root).
struct GitScope {
    prefix: String,
    ignored: Rc<HashSet<String>>,
}

impl GitScope {
    /// Whether git ignores the listed path `listed` under this scope.
    fn ignores(&self, listed: &str) -> bool {
        let rel = if self.prefix.is_empty() {
            Some(listed)
        } else {
            listed.strip_prefix(self.prefix.as_str()).and_then(|r| r.strip_prefix('/'))
        };
        rel.map_or(false, |r| self.ignored.contains(r))
    }
}

impl Scanner<'_> {
    /// `read_from` is the lexical path to read (may go through a symlink); `canonical_dir` is the
    /// canonical path of that directory; `chain` holds the canonical paths of the directories on the
    /// current descent. `in_ignored` is true inside a folder git ignores; `scope` is the repository
    /// that governs this folder (a nested `.git` starts a new one).
    #[allow(clippy::too_many_arguments)]
    fn scan_dir(
        &mut self,
        read_from: &Path,
        listed_prefix: &str,
        canonical_dir: &Path,
        chain: &mut Vec<PathBuf>,
        depth: usize,
        in_ignored: bool,
        scope: &GitScope,
    ) -> Vec<TreeEntry> {
        let Ok(read_dir) = fs::read_dir(read_from) else {
            return Vec::new();
        };
        let mut names: Vec<(String, PathBuf, fs::FileType)> = Vec::new();
        for entry in read_dir.flatten() {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue; // names that are not valid UTF-8 are never listed
            };
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            names.push((name, entry.path(), file_type));
        }
        names.sort_by(|a, b| a.0.cmp(&b.0));

        let include_hidden = self.resolver.include_hidden();
        let ignored = self.resolver.ignored();
        let root = self.resolver.root().to_path_buf();
        let mut out: Vec<TreeEntry> = Vec::new();

        for (name, path, file_type) in names {
            if self.truncated {
                break;
            }
            let listed = if listed_prefix.is_empty() {
                name.clone()
            } else {
                format!("{listed_prefix}/{name}")
            };
            if !visible(Path::new(&listed), include_hidden, ignored) {
                continue;
            }
            // With worktree mounts the first component `@worktrees` belongs to them (PRD 7.6).
            if listed_prefix.is_empty() && self.resolver.has_mounts() && name.eq_ignore_ascii_case(MOUNT_DIR) {
                continue;
            }
            let git_ignored = in_ignored || scope.ignores(&listed);

            // Work out the canonical target and whether it is a directory.
            let (canonical, is_dir, is_symlink) = if file_type.is_symlink() {
                let Ok(target) = fs::canonicalize(&path) else {
                    continue; // dangling
                };
                let Ok(rel) = target.strip_prefix(&root) else {
                    continue; // outside the root
                };
                if !visible(rel, include_hidden, ignored) {
                    continue;
                }
                let Ok(meta) = fs::metadata(&target) else {
                    continue;
                };
                if !meta.is_dir() && !meta.is_file() {
                    continue; // FIFO, socket or device: never listed or indexed
                }
                (target.clone(), meta.is_dir(), true)
            } else if file_type.is_dir() {
                (canonical_dir.join(&name), true, false)
            } else if file_type.is_file() {
                (canonical_dir.join(&name), false, false)
            } else {
                continue;
            };

            if is_dir {
                if depth >= self.max_depth {
                    continue;
                }
                // Cycle: the target is the current directory or one of its ancestors.
                if is_symlink && chain.iter().any(|a| a == &canonical || a.starts_with(&canonical))
                {
                    continue;
                }
                self.count += 1;
                if self.count > self.max_entries {
                    self.truncated = true;
                    break;
                }
                chain.push(canonical.clone());
                // A folder with its own `.git` starts a repository: its ignore rules apply to its own subtree.
                let nested;
                let child_scope = if canonical.join(".git").exists() {
                    nested = GitScope { prefix: listed.clone(), ignored: Rc::new(crate::info::ignored_paths(&canonical)) };
                    &nested
                } else {
                    scope
                };
                let children = self.scan_dir(&path, &listed, &canonical, chain, depth + 1, git_ignored, child_scope);
                chain.pop();
                if !children.is_empty() {
                    out.push(TreeEntry {
                        name,
                        kind: EntryKind::Directory,
                        path: None,
                        children,
                        ignored: git_ignored,
                    });
                }
            } else {
                // Index every visible whitelisted file; list only the previewable ones.
                if !is_indexed(Path::new(&name)) || !is_indexed(&canonical) {
                    continue;
                }
                self.count += 1;
                if self.count > self.max_entries {
                    self.truncated = true;
                    break;
                }
                let canonical_rel = canonical
                    .strip_prefix(&root)
                    .map(rel_to_string)
                    .unwrap_or_default();
                self.aliases
                    .entry(canonical_rel.clone())
                    .or_default()
                    .push(listed.clone());
                self.index.insert(
                    listed.clone(),
                    FileInfo {
                        canonical_rel: canonical_rel.clone(),
                    },
                );
                if has_extension(Path::new(&name), LISTED_EXTENSIONS) {
                    out.push(TreeEntry {
                        name,
                        kind: EntryKind::File,
                        path: Some(listed),
                        children: Vec::new(),
                        ignored: git_ignored,
                    });
                }
            }
        }

        // Directories before files, then by lower-cased name.
        out.sort_by(|a, b| {
            let ka = (a.kind != EntryKind::Directory, a.name.to_lowercase());
            let kb = (b.kind != EntryKind::Directory, b.name.to_lowercase());
            ka.cmp(&kb)
        });
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TestDir;

    fn names(entries: &[TreeEntry]) -> Vec<String> {
        entries.iter().map(|e| e.name.clone()).collect()
    }

    fn find<'a>(entries: &'a [TreeEntry], path: &str) -> Option<&'a TreeEntry> {
        for e in entries {
            if e.path.as_deref() == Some(path) {
                return Some(e);
            }
            if let Some(found) = find(&e.children, path) {
                return Some(found);
            }
        }
        None
    }

    #[test]
    fn ut_08_cycles_are_omitted_and_depth_is_capped() {
        let dir = TestDir::new("ut08");
        dir.write("README.md", "# r");
        dir.write("a/page.md", "# p");
        dir.symlink("..", "loop/self"); // points at the root, an ancestor of loop/
        dir.symlink("../a", "a/b"); // points at its own parent
        let r = Resolver::new(&dir.path, false).unwrap();
        let tree = scan(&r);

        // The scan terminates, lists the real files and shows no cycle entry.
        assert!(find(&tree.entries, "README.md").is_some());
        assert!(find(&tree.entries, "a/page.md").is_some());
        assert!(!names(&tree.entries).contains(&"loop".to_string()), "loop/ holds only a cycle");
        let a = tree.entries.iter().find(|e| e.name == "a").unwrap();
        assert_eq!(names(&a.children), vec!["page.md".to_string()]);

        // Depth cap: a file 10 levels down is not listed with max_depth 4.
        let deep = TestDir::new("ut08deep");
        let mut rel = String::new();
        for i in 0..10 {
            rel.push_str(&format!("d{i}/"));
        }
        deep.write(&format!("{rel}deep.md"), "# deep");
        deep.write("top.md", "# top");
        let r = Resolver::new(&deep.path, false).unwrap();
        let tree = scan_with_limits(&r, 1000, 4);
        assert!(find(&tree.entries, "top.md").is_some());
        assert!(find(&tree.entries, &format!("{rel}deep.md")).is_none());
        let full = scan_with_limits(&r, 1000, 64);
        assert!(find(&full.entries, &format!("{rel}deep.md")).is_some());
    }

    #[test]
    fn ut_09_entry_cap_sets_truncated() {
        let dir = TestDir::new("ut09");
        for i in 0..20 {
            dir.write(&format!("f{i:02}.md"), "# f");
        }
        let r = Resolver::new(&dir.path, false).unwrap();
        let capped = scan_with_limits(&r, 5, 64);
        assert!(capped.truncated);
        assert!(capped.entries.len() <= 5);
        let full = scan_with_limits(&r, 100, 64);
        assert!(!full.truncated);
        assert_eq!(full.entries.len(), 20);
    }

    #[test]
    fn ut_10_aliases_link_listed_paths_to_one_canonical_path() {
        let dir = TestDir::new("ut10");
        dir.write("docs/x.md", "# x");
        dir.write("docs/style.css", "h1{}");
        dir.symlink("docs", "link-in");
        let r = Resolver::new(&dir.path, false).unwrap();
        let tree = scan(&r);

        let aliases = tree.aliases.get("docs/x.md").expect("aliases for docs/x.md");
        let mut sorted = aliases.clone();
        sorted.sort();
        assert_eq!(sorted, vec!["docs/x.md".to_string(), "link-in/x.md".to_string()]);
        assert_eq!(tree.index["link-in/x.md"].canonical_rel, "docs/x.md");
        // Assets are indexed (for change classification) but not listed in the tree.
        assert!(tree.index.contains_key("docs/style.css"));
        assert!(find(&tree.entries, "docs/style.css").is_none());
        assert!(find(&tree.entries, "link-in/x.md").is_some());
    }

    #[test]
    fn ut_11_pruning_sorting_and_skipped_entries() {
        let outer = TestDir::new("ut11");
        outer.write("site/zeta.md", "# z");
        outer.write("site/Alpha.md", "# a");
        outer.write("site/only-text/notes.txt", "t");
        outer.write("site/deep/er/est/found.md", "# f");
        outer.write("site/node_modules/pkg/index.md", "# n");
        outer.write("site/.hidden/h.md", "# h");
        outer.write("outside/o.md", "# o");
        outer.symlink(outer.path.join("outside"), "site/link-out");
        outer.symlink("missing", "site/dangling");
        let r = Resolver::new(&outer.path.join("site"), false).unwrap();
        let tree = scan(&r);

        let top = names(&tree.entries);
        // Directories first, then files by lower-cased name.
        assert_eq!(top, vec!["deep", "Alpha.md", "zeta.md"]);
        // A directory with no supported file at any depth is pruned; a deep match keeps its chain.
        assert!(find(&tree.entries, "deep/er/est/found.md").is_some());
        assert!(!top.contains(&"only-text".to_string()));
        // Ignored, hidden, out-of-root and dangling entries are absent.
        for absent in ["node_modules", ".hidden", "link-out", "dangling"] {
            assert!(!top.contains(&absent.to_string()), "{absent}");
        }
        // include_hidden opens the dot folder but never node_modules.
        let r2 = Resolver::new(&outer.path.join("site"), true).unwrap();
        let tree2 = scan(&r2);
        let top2 = names(&tree2.entries);
        assert!(top2.contains(&".hidden".to_string()));
        assert!(!top2.contains(&"node_modules".to_string()));
    }

    #[test]
    fn ut_09_default_caps_match_the_prd() {
        assert_eq!(MAX_ENTRIES, 50_000);
        assert_eq!(MAX_DEPTH, 64);
    }

    #[test]
    fn ut_11_special_file_symlinks_are_not_indexed() {
        let dir = TestDir::new("ut11fifo");
        dir.write("real.md", "# r");
        // The FIFO must carry a whitelisted extension, otherwise the extension check hides the bug.
        let fifo = dir.path.join("pipe.md");
        let made = std::process::Command::new("mkfifo").arg(&fifo).status();
        if !matches!(made, Ok(s) if s.success()) {
            eprintln!("ut_11: skipping the FIFO sub-case (mkfifo unavailable)");
            return;
        }
        dir.symlink("pipe.md", "fifo-link.md");
        let r = Resolver::new(&dir.path, false).unwrap();
        let tree = scan(&r);
        assert!(find(&tree.entries, "real.md").is_some());
        assert!(!tree.index.contains_key("fifo-link.md"));
        assert!(find(&tree.entries, "fifo-link.md").is_none());
        assert_eq!(
            r.resolve("fifo-link.md", crate::resolve::Endpoint::Files),
            Err(crate::resolve::Denied::NotRegularFile)
        );
    }

    fn flatten_marks(entries: &[TreeEntry], out: &mut Vec<(String, bool)>) {
        for e in entries {
            out.push((e.name.clone(), e.ignored));
            flatten_marks(&e.children, out);
        }
    }

    /// UT-36: an entry git ignores is marked, and so everything inside an ignored folder; a tracked file
    /// that matches an ignore pattern and an untracked file that is not ignored are not marked.
    #[test]
    fn ut_36_git_ignored_entries_are_marked() {
        let dir = TestDir::new("ut36");
        dir.write(".gitignore", "draft.md\nscratch/\n");
        dir.write("a.md", "# a");
        dir.write("draft.md", "# d");
        dir.write("scratch/out.md", "# o");
        dir.write("tracked.md", "# t");
        dir.write("new.md", "# n");
        let git = |args: &[&str]| std::process::Command::new("git").arg("-C").arg(&dir.path).args(args).status().unwrap();
        assert!(git(&["init", "-q"]).success());
        assert!(git(&["add", "-f", "tracked.md"]).success());
        let resolver = Resolver::new(&dir.path, false).unwrap();
        let state = scan(&resolver);
        let mut marks = Vec::new();
        flatten_marks(&state.entries, &mut marks);
        let mark = |name: &str| marks.iter().find(|(n, _)| n == name).map(|(_, m)| *m);
        assert_eq!(mark("draft.md"), Some(true));
        assert_eq!(mark("scratch"), Some(true));
        assert_eq!(mark("out.md"), Some(true));
        assert_eq!(mark("tracked.md"), Some(false));
        assert_eq!(mark("new.md"), Some(false));
        assert_eq!(mark("a.md"), Some(false));
    }

    /// UT-50: several roots in one tree: prefixed keys, the reserved folder, a vanished mount, one cap.
    #[test]
    fn ut_50_scan_of_several_roots() {
        let main = TestDir::new("ut50main");
        main.write("README.md", "# main");
        main.write("docs/a.md", "# main a");
        main.write("@worktrees/real.md", "# a real folder with the reserved name");
        let one = TestDir::new("ut50one");
        one.write("README.md", "# one");
        one.write("docs/a.md", "# one a");
        let two = TestDir::new("ut50two");
        two.write("x.md", "# two x");
        let resolver = || {
            Resolver::new(&main.path, false)
                .unwrap()
                .with_mounts(vec![("feat".to_string(), one.path.clone()), ("two".to_string(), two.path.clone())])
                .unwrap()
        };
        let tree = scan(&resolver());

        // `@worktrees` follows the other folders and comes before the files
        assert_eq!(names(&tree.entries), vec!["docs", "@worktrees", "README.md"]);
        let mounts = tree.entries.iter().find(|e| e.name == "@worktrees").unwrap();
        assert_eq!(names(&mounts.children), vec!["feat", "two"]);
        for path in ["docs/a.md", "README.md", "@worktrees/feat/docs/a.md", "@worktrees/feat/README.md", "@worktrees/two/x.md"] {
            assert!(find(&tree.entries, path).is_some(), "{path} is listed");
            assert!(tree.index.contains_key(path), "{path} is indexed");
        }
        // the same relative path in two roots does not collide, and aliases are keyed the same way
        assert_eq!(tree.index["docs/a.md"].canonical_rel, "docs/a.md");
        assert_eq!(tree.index["@worktrees/feat/docs/a.md"].canonical_rel, "@worktrees/feat/docs/a.md");
        assert_eq!(tree.aliases["@worktrees/feat/docs/a.md"], vec!["@worktrees/feat/docs/a.md".to_string()]);
        // the reserved name: the real file is not listed
        assert!(find(&tree.entries, "@worktrees/real.md").is_none() && !tree.index.contains_key("@worktrees/real.md"));
        assert!(!tree.truncated);

        // a mount whose folder vanished after startup drops its own subtree only: same resolver, scanned again
        let live = resolver();
        assert!(scan(&live).index.contains_key("@worktrees/two/x.md"));
        fs::remove_dir_all(&two.path).unwrap();
        let tree = scan(&live);
        let mounts = tree.entries.iter().find(|e| e.name == "@worktrees").unwrap();
        assert_eq!(names(&mounts.children), vec!["feat"]);
        assert!(find(&tree.entries, "README.md").is_some() && !tree.index.contains_key("@worktrees/two/x.md"));
        assert!(try_scan(&live).is_ok(), "a vanished mount does not fail the rebuild");

        // one cap for all roots: 3 entries in the served root, then the first mount runs it over
        let capped = scan_with_limits(&live, 5, 64);
        assert!(capped.truncated);
        assert!(capped.index.len() <= 5, "{}", capped.index.len());
    }
}
