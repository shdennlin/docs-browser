//! The git state of the files of a served tree (PRD 11, `GET /api/status`): `u` changed and not staged, `s`
//! staged, `n` not in HEAD. Read-only, and no command here runs a clean filter: the entries come from
//! `ls-files -s`, `ls-tree HEAD` and `hash-object --no-filters` (measured in PRD 11).

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use crate::info::{git_raw, git_raw_input};
use crate::resolve::Resolver;
use crate::tree::TreeState;

/// More tracked files than this in one repository gives it no states (PRD 11): hashing them all would take too long.
const MAX_TRACKED: usize = 20_000;

/// Output limit of the entry lists: one line per tracked file, so a large repository needs the larger limit.
const LIST_LIMIT: u64 = 16 * 1024 * 1024;

/// The state of every changed file under `dir` (keys relative to `dir`, `/` separated), or `None` when `dir` is not
/// in a working repository or git does not answer in time. Keys: `u` changed and not staged, `s` staged, `n` not in
/// HEAD. Clean files, ignored files, symlinks and submodules have no key.
pub fn repo_states(dir: &Path) -> Option<BTreeMap<String, char>> {
    if git_raw(dir, &["rev-parse", "--is-inside-work-tree"], 64)?.trim() != "true" {
        return None;
    }
    let index = git_raw(dir, &["ls-files", "-s", "-z"], LIST_LIMIT)?;
    let mut out = BTreeMap::new();
    let mut tracked: Vec<(String, String)> = Vec::new(); // (path, index blob) of regular files
    let entries: Vec<&str> = index.split('\0').filter(|s| !s.is_empty()).collect();
    if entries.len() > MAX_TRACKED {
        return Some(out);
    }
    let mut index_blobs: HashMap<String, (String, String)> = HashMap::new(); // path -> (mode, blob)
    for entry in entries {
        let Some((meta, path)) = entry.split_once('\t') else { continue };
        let mut fields = meta.split(' ');
        let (Some(mode), Some(blob), Some("0")) = (fields.next(), fields.next(), fields.next()) else { continue };
        // A symlink or a submodule is not read: a link could point outside the repository (PRD 11).
        if mode == "120000" || mode == "160000" {
            continue;
        }
        index_blobs.insert(path.to_string(), (mode.to_string(), blob.to_string()));
    }

    // HEAD's blobs. An unborn HEAD has none: every tracked file is new.
    let mut head: HashMap<String, String> = HashMap::new();
    if git_raw(dir, &["rev-parse", "--verify", "--quiet", "HEAD"], 256).is_some() {
        let listing = git_raw(dir, &["ls-tree", "-r", "-z", "HEAD"], LIST_LIMIT)?;
        for entry in listing.split('\0').filter(|s| !s.is_empty()) {
            let Some((meta, path)) = entry.split_once('\t') else { continue };
            let mut fields = meta.split(' ');
            if let (Some(_), Some("blob"), Some(blob)) = (fields.next(), fields.next(), fields.next()) {
                head.insert(path.to_string(), blob.to_string());
            }
        }
    }

    for (path, (_mode, blob)) in &index_blobs {
        match head.get(path) {
            None => {
                out.insert(path.clone(), 'n');
            }
            Some(_) => tracked.push((path.clone(), blob.clone())),
        }
    }

    // Working-file contents, hashed without filters: the same blob id git would store for the file as it is.
    let mut to_hash: Vec<(String, String)> = Vec::new();
    for (path, blob) in &tracked {
        let file = dir.join(path);
        match std::fs::symlink_metadata(&file) {
            Ok(meta) if meta.is_file() => to_hash.push((path.clone(), blob.clone())),
            _ => {
                out.insert(path.clone(), 'u'); // removed from the working tree
            }
        }
    }
    if !to_hash.is_empty() {
        // `hash-object --stdin-paths` takes paths from the top of the repository, while the listing is relative
        // to `dir` (measured: a subfolder's `x.md` is not found): the prefix of `dir` is added.
        let prefix = git_raw(dir, &["rev-parse", "--show-prefix"], 4096)?.trim_end().to_string();
        let names: Vec<String> = to_hash.iter().map(|(p, _)| format!("{prefix}{p}")).collect();
        let input = names.join("\n") + "\n";
        let hashes = git_raw_input(dir, &["hash-object", "--no-filters", "--stdin-paths"], &input, LIST_LIMIT)?;
        let hashes: Vec<&str> = hashes.lines().collect();
        if hashes.len() != to_hash.len() {
            return None;
        }
        for ((path, index_blob), worktree_blob) in to_hash.iter().zip(hashes) {
            if worktree_blob != index_blob {
                out.insert(path.clone(), 'u');
            } else if head.get(path).map(String::as_str) != Some(index_blob.as_str()) {
                out.insert(path.clone(), 's');
            }
        }
    }

    // Untracked and not ignored: new. Nested repositories show as `dir/`; their files are read by their own call.
    let untracked = git_raw(dir, &["ls-files", "--others", "--exclude-standard", "-z"], LIST_LIMIT)?;
    for path in untracked.split('\0').filter(|s| !s.is_empty() && !s.ends_with('/')) {
        out.entry(path.to_string()).or_insert('n');
    }
    Some(out)
}

/// The states of every file listed in `tree`, keyed by the listed path (PRD 11): the served root's repository (or
/// the repository it lies in), each worktree mount's repository, and each repository nested in them (a folder with
/// a `.git`, found among the parents of listed files). Only listed paths are returned.
pub fn tree_states(resolver: &Resolver, tree: &TreeState) -> BTreeMap<String, char> {
    let mut scopes: Vec<(PathBuf, String)> = vec![(resolver.root().to_path_buf(), String::new())];
    scopes.extend(resolver.mounts().iter().map(|m| (m.resolver.root().to_path_buf(), m.prefix())));
    let mut repos: Vec<(PathBuf, String)> = Vec::new();
    for (base, prefix) in &scopes {
        repos.push((base.clone(), prefix.clone()));
        // Nested repositories: every folder between the base and a listed file that holds a `.git`.
        for key in tree.index.keys() {
            let Some(rest) = key.strip_prefix(prefix.as_str()) else { continue };
            let mut dir = base.clone();
            let parts: Vec<&str> = rest.split('/').collect();
            for part in &parts[..parts.len().saturating_sub(1)] {
                dir = dir.join(part);
                if dir.join(".git").exists() {
                    let nested_prefix = format!("{}{}/", prefix, dir.strip_prefix(base).unwrap_or(&dir).to_string_lossy());
                    if !repos.iter().any(|(p, _)| *p == dir) {
                        repos.push((dir.clone(), nested_prefix));
                    }
                }
            }
        }
    }
    let mut out = BTreeMap::new();
    for (dir, prefix) in repos {
        let Some(states) = repo_states(&dir) else { continue };
        for (path, state) in states {
            let key = format!("{prefix}{path}");
            if tree.index.contains_key(&key) {
                out.insert(key, state);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TestDir;

    /// UT-58: states come from the index, HEAD and no-filter hashes; clean, ignored and symlinked files have no
    /// key; a same-size edit in the same second is still `u`; a folder used as the root is keyed relative to it.
    #[test]
    fn ut_58_states_are_u_s_n_and_clean_or_ignored_or_linked_have_none() {
        let dir = TestDir::new("ut58");
        let outside = TestDir::new("ut58-outside");
        let git = |args: &[&str]| {
            std::process::Command::new("git")
                .arg("-C")
                .arg(&dir.path)
                .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"])
                .args(args)
                .status()
                .unwrap()
        };
        assert!(git(&["init", "-q"]).success());
        dir.write("a.md", "one\n");
        dir.write("b.md", "one\n");
        dir.write("e.md", "one\n");
        dir.write("h.md", "abc\n");
        dir.write("sub/x.md", "one\n");
        dir.write(".gitignore", "f.md\n");
        let secret = outside.write("secret.md", "x\n");
        std::os::unix::fs::symlink(&secret, dir.path.join("link.md")).unwrap();
        assert!(git(&["add", "."]).success());
        assert!(git(&["commit", "-q", "-m", "first"]).success());

        dir.write("a.md", "two\n"); // changed, not staged: u
        dir.write("b.md", "two\n");
        assert!(git(&["add", "b.md"]).success()); // staged: s
        dir.write("c.md", "new\n");
        assert!(git(&["add", "c.md"]).success()); // staged but not committed: n
        dir.write("d.md", "x\n"); // untracked: n
        dir.write("h.md", "abd\n"); // same size as HEAD, edited in the same second: u
        dir.write("f.md", "hidden\n"); // ignored: no key
        dir.write("sub/x.md", "two\n"); // a folder root sees only its own files

        let mut expected = BTreeMap::new();
        expected.insert("a.md".to_string(), 'u');
        expected.insert("b.md".to_string(), 's');
        expected.insert("c.md".to_string(), 'n');
        expected.insert("d.md".to_string(), 'n');
        expected.insert("h.md".to_string(), 'u');
        expected.insert("sub/x.md".to_string(), 'u'); // the whole repository, keyed from its root
        assert_eq!(repo_states(&dir.path), Some(expected));

        let mut sub = BTreeMap::new();
        sub.insert("x.md".to_string(), 'u');
        assert_eq!(repo_states(&dir.path.join("sub")), Some(sub));
        assert_eq!(repo_states(&outside.path), None, "a folder outside any repository has no states");
    }
}
