//! Worktree discovery for `--all-worktrees` (PRD 7.6).
//!
//! Finds the git worktrees that belong to the served root: those of the repository around it, of every
//! repository nested in it (any folder that holds `.git`), and of every repository nested in a worktree
//! found on the way. Each worktree becomes a mounted root under `@worktrees/<label>/`.
//!
//! `git worktree list` reads data that the repository itself holds (`.git/worktrees/*/gitdir`), so a
//! path is mounted only when it is a real folder with a `.git` of its own (PRD R14).

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};

use crate::info::git_raw;
use crate::resolve::{rel_to_string, visible};

/// Repositories examined at most (PRD 7.6).
pub const MAX_REPOS: usize = 256;
/// Worktree mounts at most (PRD 7.6).
pub const MAX_MOUNTS: usize = 32;
/// Folders visited at most while looking for nested repositories.
const MAX_WALK_DIRS: usize = 50_000;
/// Directory depth of that walk, as the scanner's (PRD 7.2).
const MAX_WALK_DEPTH: usize = 64;
/// The most `git worktree list` output read.
const MAX_LIST_BYTES: u64 = 1024 * 1024;

/// One record of `git worktree list --porcelain -z`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorktreeEntry {
    pub path: PathBuf,
    pub bare: bool,
    pub prunable: bool,
}

/// Reads the `-z` form of `git worktree list --porcelain`: every field ends with NUL and every record
/// with one more, so a path with a line break stays whole.
pub fn parse_worktree_list(out: &str) -> Vec<WorktreeEntry> {
    let mut entries = Vec::new();
    let mut current: Option<WorktreeEntry> = None;
    for field in out.split('\0') {
        if let Some(path) = field.strip_prefix("worktree ") {
            if let Some(done) = current.take() {
                entries.push(done);
            }
            current = Some(WorktreeEntry { path: PathBuf::from(path), bare: false, prunable: false });
        } else if field.is_empty() {
            if let Some(done) = current.take() {
                entries.push(done);
            }
        } else if let Some(entry) = current.as_mut() {
            if field == "bare" {
                entry.bare = true;
            } else if field == "prunable" || field.starts_with("prunable ") {
                entry.prunable = true;
            }
        }
    }
    if let Some(done) = current.take() {
        entries.push(done);
    }
    entries
}

/// The label of a mount (PRD 7.6): one path component made from the worktree folder's name, unique among
/// `taken`. `ignored` holds the `--ignore` names.
pub fn label_for(folder: &str, taken: &HashSet<String>, ignored: &[String]) -> String {
    let cleaned: String = folder
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, '.' | '_' | '+' | '-') { c } else { '-' })
        .collect();
    let mut base = cleaned.trim_start_matches('.').to_string();
    if base.is_empty() {
        base = "worktree".to_string();
    } else if !visible(Path::new(&base), false, ignored) {
        base = format!("wt-{base}");
    }
    if !taken.contains(&base) {
        return base;
    }
    let mut n = 2;
    loop {
        let candidate = format!("{base}-{n}");
        if !taken.contains(&candidate) {
            return candidate;
        }
        n += 1;
    }
}

/// What `discover` found: `(label, canonical mounted root)` pairs in label order, and the warnings to print.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Discovery {
    pub mounts: Vec<(String, PathBuf)>,
    pub warnings: Vec<String>,
    /// The common git folder (`.git`) of every repository that was listed. Its `worktrees` folder changes
    /// when a worktree is added or removed, which is what the watcher looks at (PRD 7.6).
    pub git_dirs: Vec<PathBuf>,
}

/// Every folder at or below `root` that holds `.git`, under the visibility rules of PRD 7.1: hidden,
/// ignored and `node_modules` folders are not entered and symlinks are not followed.
fn find_repos(root: &Path, include_hidden: bool, ignored: &[String]) -> Vec<PathBuf> {
    let mut repos = Vec::new();
    let mut visited = 0usize;
    let mut stack: Vec<(PathBuf, String, usize)> = vec![(root.to_path_buf(), String::new(), 0)];
    while let Some((dir, listed, depth)) = stack.pop() {
        visited += 1;
        if visited > MAX_WALK_DIRS {
            break;
        }
        if dir.join(".git").exists() {
            repos.push(dir.clone());
        }
        if depth >= MAX_WALK_DEPTH {
            continue;
        }
        let Ok(read) = fs::read_dir(&dir) else { continue };
        for entry in read.flatten() {
            let Ok(file_type) = entry.file_type() else { continue };
            if !file_type.is_dir() {
                continue; // a symlink is never followed here
            }
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else { continue };
            let child_listed = if listed.is_empty() { name.clone() } else { format!("{listed}/{name}") };
            if !visible(Path::new(&child_listed), include_hidden, ignored) {
                continue;
            }
            stack.push((entry.path(), child_listed, depth + 1));
        }
    }
    repos.sort();
    repos
}

/// The repository around `root`: the nearest ancestor that holds `.git`, and `root` relative to it. `None`
/// when `root` holds a `.git` itself (then it is found as a nested repository) or nothing above does.
fn enclosing_repo(root: &Path) -> Option<(PathBuf, PathBuf)> {
    if root.join(".git").exists() {
        return None;
    }
    let repo = root.ancestors().skip(1).find(|dir| dir.join(".git").exists())?;
    let sub = root.strip_prefix(repo).ok()?.to_path_buf();
    Some((repo.to_path_buf(), sub))
}

/// Whether `candidate` is already listed through `existing`: the same folder, or a folder inside it that is
/// visible there (PRD 7.6).
fn covered_by(existing: &Path, candidate: &Path, include_hidden: bool, ignored: &[String]) -> bool {
    match candidate.strip_prefix(existing) {
        Ok(rel) => rel.as_os_str().is_empty() || visible(rel, include_hidden, ignored),
        Err(_) => false,
    }
}

/// Runs `git worktree list --porcelain -z` in `repo`.
fn list_worktrees(repo: &Path) -> Option<Vec<WorktreeEntry>> {
    let out = git_raw(repo, &["worktree", "list", "--porcelain", "-z"], MAX_LIST_BYTES)?;
    Some(parse_worktree_list(&out))
}

/// The common git folder of `repo` (the `.git` folder that holds `worktrees/`), canonical.
fn common_git_dir(repo: &Path) -> Option<PathBuf> {
    let out = git_raw(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"], 4096)?;
    fs::canonicalize(out.trim()).ok()
}

/// Finds the worktrees to mount next to `root` (a canonical path). A repository that cannot be listed adds
/// a warning and no worktrees. `keep` holds the labels of mounts that already exist, by mounted path: such a
/// mount keeps its label, so a worktree added later never renames one that tabs and favorites refer to.
pub fn discover(root: &Path, include_hidden: bool, ignored: &[String], keep: &HashMap<PathBuf, String>) -> Discovery {
    discover_with(root, include_hidden, ignored, keep, &list_worktrees, &common_git_dir)
}

/// [`discover`] with the two git questions replaced, for tests.
pub fn discover_with(
    root: &Path,
    include_hidden: bool,
    ignored: &[String],
    keep: &HashMap<PathBuf, String>,
    list: &dyn Fn(&Path) -> Option<Vec<WorktreeEntry>>,
    common: &dyn Fn(&Path) -> Option<PathBuf>,
) -> Discovery {
    let mut out = Discovery::default();
    // (worktree folder, mounted root): the folder gives the label, the root is what is served.
    let mut found: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut roots: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut seen_repos: HashSet<PathBuf> = HashSet::new();
    let mut queue: VecDeque<(PathBuf, bool)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), true));
    let mut examined = 0usize;
    let (mut warned_repos, mut warned_mounts) = (false, false);

    while let Some((dir, is_primary)) = queue.pop_front() {
        let mut repos: Vec<(PathBuf, PathBuf)> =
            find_repos(&dir, include_hidden, ignored).into_iter().map(|r| (r, PathBuf::new())).collect();
        if is_primary {
            repos.extend(enclosing_repo(&dir));
        }
        for (repo, sub) in repos {
            if !seen_repos.insert(repo.clone()) {
                continue;
            }
            if examined >= MAX_REPOS {
                if !warned_repos {
                    warned_repos = true;
                    out.warnings.push(format!("--all-worktrees looks at {MAX_REPOS} repositories at most; the rest are skipped"));
                }
                continue;
            }
            examined += 1;
            if let Some(dir) = common(&repo) {
                if !out.git_dirs.contains(&dir) {
                    out.git_dirs.push(dir);
                }
            }
            let Some(entries) = list(&repo) else {
                out.warnings.push(format!(
                    "could not list the worktrees of {} (git is missing, too old, slow, or this is not a repository)",
                    repo.display()
                ));
                continue;
            };
            for entry in entries {
                if entry.bare || entry.prunable {
                    continue;
                }
                let Ok(folder) = fs::canonicalize(&entry.path) else { continue };
                if folder == repo || !folder.is_dir() || !folder.join(".git").exists() {
                    continue; // the repository itself, or nothing that is a worktree
                }
                let mounted = if sub.as_os_str().is_empty() { folder.clone() } else { folder.join(&sub) };
                let Ok(mounted) = fs::canonicalize(&mounted) else { continue };
                // A tracked symlink named like the subfolder must not lead out of its worktree.
                if !mounted.starts_with(&folder) || !mounted.is_dir() || roots.iter().any(|r| covered_by(r, &mounted, include_hidden, ignored)) {
                    continue;
                }
                if found.len() >= MAX_MOUNTS {
                    if !warned_mounts {
                        warned_mounts = true;
                        out.warnings.push(format!("--all-worktrees mounts {MAX_MOUNTS} worktrees at most; the rest are skipped"));
                    }
                    continue;
                }
                // A worktree lists the same worktrees as its repository: no second `git` run for it.
                seen_repos.insert(folder.clone());
                roots.push(mounted.clone());
                found.push((folder, mounted.clone()));
                queue.push_back((mounted, false));
            }
        }
    }

    found.sort_by(|a, b| a.1.cmp(&b.1));
    let mut taken: HashSet<String> = HashSet::new();
    // Existing mounts keep their label; the others get theirs in path order.
    let mut labelled: Vec<(Option<String>, PathBuf, PathBuf)> = Vec::new();
    for (folder, mounted) in found {
        let kept = keep.get(&mounted).filter(|l| !taken.contains(*l)).cloned();
        if let Some(label) = &kept {
            taken.insert(label.clone());
        }
        labelled.push((kept, folder, mounted));
    }
    for (kept, folder, mounted) in labelled {
        let label = match kept {
            Some(label) => label,
            None => {
                let name = folder.file_name().and_then(|n| n.to_str()).map(str::to_owned).unwrap_or_else(|| rel_to_string(&folder));
                let label = label_for(&name, &taken, ignored);
                taken.insert(label.clone());
                label
            }
        };
        out.mounts.push((label, mounted));
    }
    // Labels were given in path order, so they do not depend on the order git lists the worktrees in; the
    // mounts are shown and scanned in label order (PRD 7.6).
    out.git_dirs.sort();
    out.mounts.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()).then_with(|| a.0.cmp(&b.0)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TestDir;
    use std::process::Command;

    /// UT-47: the `-z` list, and the labels.
    #[test]
    fn ut_47_worktree_list_and_labels() {
        let out = "worktree /r/main\0HEAD aaa\0branch refs/heads/main\0\0\
                   worktree /r/b\nad\0HEAD bbb\0detached\0\0\
                   worktree /r/bare\0bare\0\0\
                   worktree /r/gone\0HEAD ccc\0prunable gitdir file points to non-existent location\0\0";
        let got = parse_worktree_list(out);
        let paths: Vec<_> = got.iter().map(|e| e.path.to_str().unwrap()).collect();
        assert_eq!(paths, vec!["/r/main", "/r/b\nad", "/r/bare", "/r/gone"]);
        assert_eq!(got.iter().map(|e| e.bare).collect::<Vec<_>>(), vec![false, false, true, false]);
        assert_eq!(got.iter().map(|e| e.prunable).collect::<Vec<_>>(), vec![false, false, false, true]);
        assert!(parse_worktree_list("").is_empty());

        let none = HashSet::new();
        let ignore = vec!["private".to_string()];
        assert_eq!(label_for("feat x", &none, &[]), "feat-x");
        assert_eq!(label_for("build", &none, &[]), "wt-build");
        assert_eq!(label_for("Node_Modules", &none, &[]), "wt-Node_Modules");
        assert_eq!(label_for("private", &none, &ignore), "wt-private");
        assert_eq!(label_for(".hidden", &none, &[]), "hidden");
        assert_eq!(label_for("...", &none, &[]), "worktree");
        assert_eq!(label_for("中文 doc", &none, &[]), "中文-doc");
        assert_eq!(label_for("a/b", &none, &[]), "a-b");
        let taken: HashSet<String> = ["feat".to_string(), "feat-2".to_string()].into_iter().collect();
        assert_eq!(label_for("feat", &taken, &[]), "feat-3");
    }

    fn git(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .status()
            .expect("git runs");
        assert!(status.success(), "git {args:?} in {}", dir.display());
    }

    fn repo_with(dir: &TestDir, rel: &str, files: &[&str]) -> PathBuf {
        for f in files {
            dir.write(&format!("{rel}/{f}"), &format!("# {f}"));
        }
        let path = dir.path.join(rel);
        git(&path, &["init", "-q", "-b", "main"]);
        git(&path, &["add", "."]);
        git(&path, &["commit", "-q", "-m", "init"]);
        path
    }

    fn mounts_of(d: &Discovery) -> Vec<(String, String)> {
        d.mounts.iter().map(|(l, p)| (l.clone(), p.to_str().unwrap().to_string())).collect()
    }

    /// UT-48: real repositories: what is found, what is skipped, and the same result twice.
    #[test]
    fn ut_48_discovery_in_real_repositories() {
        let base = TestDir::new("ut48");
        let main = repo_with(&base, "main", &["README.md", "docs/a.md"]);
        git(&main, &["worktree", "add", "-q", "../wt/feat x", "-b", "feat-x"]);
        git(&main, &["worktree", "add", "-q", ".claude/worktrees/hid", "-b", "hid"]);
        git(&main, &["worktree", "add", "-q", "inner-wt", "-b", "inner"]); // visible inside the root
        git(&main, &["worktree", "add", "-q", "../wt/gone", "-b", "gone"]);
        fs::remove_dir_all(base.path.join("wt/gone")).unwrap(); // prunable
        // a sub-repository of the root, with a worktree outside
        let sub = repo_with(&base, "main/libs/sub", &["sub.md"]);
        git(&sub, &["worktree", "add", "-q", "../../../wt/sub-feat", "-b", "sub-feat"]);
        // a repository inside a worktree, with a worktree of its own
        let deep = repo_with(&base, "wt/feat x/deep/inner", &["inner.md"]);
        git(&deep, &["worktree", "add", "-q", "../../../inner-feat", "-b", "inner-feat"]);
        // a forged entry: git's own data names a folder that is no worktree
        base.write("victim/secret.md", "# secret");
        base.write("main/.git/worktrees/forged/gitdir", &format!("{}\n", base.path.join("victim/.git").display()));

        let root = fs::canonicalize(&main).unwrap();
        let first = discover(&root, false, &[], &HashMap::new());
        let canon = |rel: &str| fs::canonicalize(base.path.join(rel)).unwrap().to_str().unwrap().to_string();
        let expected = vec![
            ("inner-feat".to_string(), canon("wt/inner-feat")),
            ("feat-x".to_string(), canon("wt/feat x")),
            ("sub-feat".to_string(), canon("wt/sub-feat")),
            ("hid".to_string(), canon("main/.claude/worktrees/hid")),
        ];
        let mut want = expected.clone();
        want.sort_by(|a, b| a.0.cmp(&b.0)); // label order
        assert_eq!(mounts_of(&first), want, "warnings: {:?}", first.warnings);
        assert_eq!(discover(&root, false, &[], &HashMap::new()), first, "the same on a second run");

        // with --include-hidden the hidden worktree is part of the root already
        let shown = discover(&root, true, &[], &HashMap::new());
        assert!(!shown.mounts.iter().any(|(l, _)| l == "hid"), "{:?}", shown.mounts);

        // a served subfolder mounts the same subfolder of each worktree that has it
        let docs = fs::canonicalize(main.join("docs")).unwrap();
        let from_docs = discover(&docs, false, &[], &HashMap::new());
        let labels: Vec<_> = from_docs.mounts.iter().map(|(l, _)| l.as_str()).collect();
        assert!(labels.contains(&"feat-x") && labels.contains(&"hid") && labels.contains(&"inner-wt"), "{labels:?}");
        let feat = from_docs.mounts.iter().find(|(l, _)| l == "feat-x").unwrap();
        assert_eq!(feat.1, PathBuf::from(canon("wt/feat x/docs")));

        // a root that is itself a worktree finds the main checkout and the others
        let from_wt = discover(&fs::canonicalize(base.path.join("wt/feat x")).unwrap(), false, &[], &HashMap::new());
        assert!(from_wt.mounts.iter().any(|(_, p)| *p == PathBuf::from(canon("main"))), "{:?}", from_wt.mounts);
    }

    /// A repository that cannot be listed adds a warning and nothing else; the caps hold.
    #[test]
    fn ut_48_failure_and_caps() {
        let base = TestDir::new("ut48caps");
        base.mkdir("r/.git");
        let root = fs::canonicalize(base.path.join("r")).unwrap();
        let failing = discover_with(&root, false, &[], &HashMap::new(), &|_| None, &|_| None);
        assert!(failing.mounts.is_empty() && failing.warnings.len() == 1, "{failing:?}");

        // 40 fake worktrees that each hold a `.git`
        for i in 0..40 {
            base.mkdir(&format!("w/wt{i:02}/.git"));
        }
        let all: Vec<WorktreeEntry> = (0..40)
            .map(|i| WorktreeEntry { path: base.path.join(format!("w/wt{i:02}")), bare: false, prunable: false })
            .collect();
        let capped = discover_with(&root, false, &[], &HashMap::new(), &|_| Some(all.clone()), &|_| None);
        assert_eq!(capped.mounts.len(), MAX_MOUNTS);
        assert_eq!(capped.warnings.len(), 1, "{:?}", capped.warnings);
    }

    /// A worktree whose copy of the served subfolder is a symlink out of the worktree is not mounted.
    #[test]
    fn ut_48_symlinked_subfolder_is_not_mounted() {
        let base = TestDir::new("ut48link");
        base.mkdir("r/.git");
        base.write("r/docs/a.md", "# a");
        base.mkdir("wt/.git");
        base.write("elsewhere/secret.md", "# secret");
        base.symlink(base.path.join("elsewhere"), "wt/docs");
        base.mkdir("ok/.git");
        base.write("ok/docs/a.md", "# ok");
        let root = fs::canonicalize(base.path.join("r/docs")).unwrap();
        let entries = vec![
            WorktreeEntry { path: base.path.join("wt"), bare: false, prunable: false },
            WorktreeEntry { path: base.path.join("ok"), bare: false, prunable: false },
        ];
        let got = discover_with(&root, false, &[], &HashMap::new(), &|_| Some(entries.clone()), &|_| None);
        let labels: Vec<_> = got.mounts.iter().map(|(l, _)| l.as_str()).collect();
        assert_eq!(labels, vec!["ok"], "{got:?}");
    }
}
