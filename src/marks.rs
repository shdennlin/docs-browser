//! Edit marks for a Markdown file (PRD 7.4): for each line, when it was last committed, and whether a line
//! changed since then is staged or not. Read-only, and it runs no configured command: `git blame` with
//! `--no-textconv`, `git cat-file` (blob content, no filters), and a line diff computed here.

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use similar::{Algorithm, DiffTag, TextDiff};

/// Time allowed to each line diff. A diff takes longer the more lines changed: 80 changed lines in a 400k-line
/// file take about 0.3 s (measured), a third of the lines about a minute. Past the limit `similar` returns a
/// quick diff that is wrong (it marks every line), so `file_marks` gives up instead and the file has no marks.
const DIFF_TIMEOUT: Duration = Duration::from_secs(1);

use crate::info::git_raw;

/// Blame output carries every line of the file, so it gets a larger limit than the 64 KiB of `git`.
const BLAME_LIMIT: u64 = 16 * 1024 * 1024;

/// The marks of a file, one entry per line as it is on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Marks {
    /// Per line, the commit time in seconds since the Unix epoch, or `null` for a line not committed yet.
    pub times: Vec<Option<i64>>,
    /// Per line: `c` committed, `s` changed and staged, `u` changed and not staged, `n` new (the file is not in
    /// HEAD, so every line is `n`).
    pub states: String,
    /// Per line, the author of its commit (the name git records), or `null` for a line not committed yet.
    pub authors: Vec<Option<String>>,
}

/// The marks of `path`, a file inside a git repository. `None` when the file is not committed, git is missing,
/// or git does not answer in time.
///
/// Only HEAD is blamed. A blame of the working file would run the repository's clean filter, which a folder
/// from an untrusted clone can configure to run any command. Blobs are read with `git cat-file -p`, which runs
/// no filter, and the differences (HEAD against the working file, the index against the working file) are
/// computed here.
pub fn file_marks(path: &Path) -> Option<Marks> {
    let dir = path.parent()?;
    let name = path.file_name()?.to_str()?;
    let worktree = String::from_utf8_lossy(&std::fs::read(path).ok()?).into_owned();

    let lines = worktree.split_inclusive('\n').count();
    let Some(head) = git_raw(dir, &["cat-file", "-p", &format!("HEAD:./{name}")], BLAME_LIMIT) else {
        return new_file_marks(dir, name, lines);
    };
    // --incremental: one header per group of lines and no line text, so a large file stays far below the limit.
    let blame = git_raw(dir, &["blame", "--incremental", "--no-textconv", "HEAD", "--", name], BLAME_LIMIT)?;
    let (head_commit, commit_time, commit_author) = parse_blame(&blame);
    let index = git_raw(dir, &["cat-file", "-p", &format!(":./{name}")], BLAME_LIMIT)?;


    // A working-file line that HEAD also has (unchanged since that commit) takes the commit of its HEAD line.
    let mut head_line: Vec<Option<usize>> = vec![None; lines];
    let started = std::time::Instant::now();
    let head_diff = TextDiff::configure().algorithm(Algorithm::Patience).timeout(DIFF_TIMEOUT).diff_lines(&head, &worktree);
    let head_ops: Vec<_> = head_diff.ops().to_vec();
    if started.elapsed() >= DIFF_TIMEOUT {
        return None;
    }
    for op in &head_ops {
        if op.tag() == DiffTag::Equal {
            for (j, k) in op.old_range().zip(op.new_range()) {
                if let Some(slot) = head_line.get_mut(k) {
                    *slot = Some(j);
                }
            }
        }
    }

    // A working-file line that differs from the index is not staged.
    let mut unstaged = vec![false; lines];
    let started = std::time::Instant::now();
    let index_diff = TextDiff::configure().algorithm(Algorithm::Patience).timeout(DIFF_TIMEOUT).diff_lines(&index, &worktree);
    let index_ops: Vec<_> = index_diff.ops().to_vec();
    if started.elapsed() >= DIFF_TIMEOUT {
        return None;
    }
    for op in &index_ops {
        if matches!(op.tag(), DiffTag::Insert | DiffTag::Replace) {
            for k in op.new_range() {
                if let Some(slot) = unstaged.get_mut(k) {
                    *slot = true;
                }
            }
        }
    }

    let mut times = Vec::with_capacity(lines);
    let mut states = String::with_capacity(lines);
    let mut authors = Vec::with_capacity(lines);
    for k in 0..lines {
        let commit = head_line[k].and_then(|j| head_commit.get(j).cloned().flatten());
        let uncommitted = commit.as_deref().map_or(true, is_zero_hash);
        authors.push(if uncommitted {
            None
        } else {
            commit.as_ref().and_then(|c| commit_author.get(c).cloned())
        });
        let state = if unstaged[k] {
            'u'
        } else if uncommitted {
            's'
        } else {
            'c'
        };
        let time = if uncommitted {
            None
        } else {
            commit.as_ref().and_then(|c| commit_time.get(c).copied())
        };
        times.push(time);
        states.push(state);
    }
    Some(Marks { times, states, authors })
}

/// The marks of a file that is not in HEAD (PRD 7.4): untracked, or staged but not committed. Every line is new
/// (`n`), with no time and no author. `None` when git is not a working repository here, or the file is ignored.
///
/// `git cat-file` failing is read as "not in HEAD". A git that is slow past its limit fails the same way, so a
/// committed file can briefly show as new; the next open of the file corrects it.
fn new_file_marks(dir: &Path, name: &str, lines: usize) -> Option<Marks> {
    git_raw(dir, &["rev-parse", "--is-inside-work-tree"], 64 * 1024)?;
    // `check-ignore -q` exits 0 when the file is ignored, and `git_raw` answers only for a successful exit.
    if git_raw(dir, &["check-ignore", "-q", "--", name], 64 * 1024).is_some() {
        return None;
    }
    Some(Marks { times: vec![None; lines], states: "n".repeat(lines), authors: vec![None; lines] })
}

/// The commit of each line in blame order, the committer time of each commit, and its author's name.
fn parse_blame(text: &str) -> (Vec<Option<String>>, HashMap<String, i64>, HashMap<String, String>) {
    let mut lines: Vec<Option<String>> = Vec::new();
    let mut times = HashMap::new();
    let mut authors = HashMap::new();
    let mut current = String::new();
    for line in text.lines() {
        if line.starts_with('\t') {
            continue; // the file's own text
        }
        if let Some(t) = line.strip_prefix("committer-time ") {
            if let Ok(t) = t.parse::<i64>() {
                times.entry(current.clone()).or_insert(t);
            }
            continue;
        }
        if let Some(name) = line.strip_prefix("author ") {
            authors.entry(current.clone()).or_insert_with(|| name.to_string());
            continue;
        }
        // A group header: `<hash> <original line> <final line> [<lines in group>]`. The group covers
        // `final line` .. `final line + lines in group - 1`; a porcelain header without the count covers one line.
        let mut parts = line.split(' ');
        let (Some(hash), Some(_), Some(final_line)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        if hash.len() < 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let Ok(final_line) = final_line.parse::<usize>() else { continue };
        let count = parts.next().and_then(|c| c.parse::<usize>().ok()).unwrap_or(1);
        current = hash.to_string();
        if final_line == 0 {
            continue;
        }
        let end = final_line - 1 + count;
        if lines.len() < end {
            lines.resize(end, None);
        }
        for slot in &mut lines[final_line - 1..end] {
            *slot = Some(hash.to_string());
        }
    }
    (lines, times, authors)
}

fn is_zero_hash(hash: &str) -> bool {
    hash.bytes().all(|b| b == b'0')
}

#[cfg(test)]
mod tests {
    use super::*;

    /// UT-38 (parsing part): each line gets the commit it belongs to; the time comes from the commit's first header.
    #[test]
    fn ut_38_parse_blame_reads_each_line_commit_and_its_time() {
        let zero = "0".repeat(40);
        let a = "a".repeat(40);
        // incremental format: a group header covers its lines (`final line` and `lines in group`)
        let text = format!(
            "{a} 1 1 2\nauthor x\ncommitter-time 100\nfilename a.md\n{zero} 3 3 1\nauthor Not Committed Yet\ncommitter-time 200\nfilename a.md\n"
        );
        let text = text.replace("author x\n", "author Ann\n");
        let (lines, times, authors) = parse_blame(&text);
        assert_eq!(lines, vec![Some(a.clone()), Some(a.clone()), Some(zero)]);
        assert_eq!(times.get(&a), Some(&100));
        assert_eq!(authors.get(&a).map(String::as_str), Some("Ann"));
    }

    /// UT-39: in a real repository a line is `c` when committed, `s` when changed and staged, `u` when changed
    /// and not staged; an untracked file has no marks.
    #[test]
    fn ut_39_marks_say_committed_staged_or_not_staged() {
        use crate::testutil::TestDir;
        let dir = TestDir::new("ut39");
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
        let file = dir.write("a.md", "one\ntwo\nthree\n");
        assert!(git(&["add", "a.md"]).success());
        assert!(git(&["commit", "-q", "-m", "first"]).success());
        std::fs::write(&file, "one\nTWO\nthree\n").unwrap();
        assert!(git(&["add", "a.md"]).success());
        std::fs::write(&file, "one\nTWO\nTHREE\n").unwrap();
        let marks = file_marks(&file).expect("tracked file has marks");
        assert_eq!(marks.states, "csu");
        assert!(marks.times[0].is_some() && marks.times[1].is_none() && marks.times[2].is_none());
    }

    /// UT-56: a file that is not in HEAD and not ignored is new: every line is `n`, with no time and no author,
    /// whether it is untracked or staged. A file matched by `.gitignore`, and a file outside any repository, has none.
    #[test]
    fn ut_56_new_files_are_n_and_ignored_or_outside_have_none() {
        use crate::testutil::TestDir;
        let dir = TestDir::new("ut56");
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
        dir.write("kept.md", "# kept\n");
        assert!(git(&["add", "kept.md"]).success());
        assert!(git(&["commit", "-q", "-m", "first"]).success());
        dir.write(".gitignore", "secret.md\n");
        let new = dir.write("new.md", "# new\none\ntwo\n");
        let marks = file_marks(&new).expect("an untracked file is new, not unmarked");
        assert_eq!(marks.states, "nnn");
        assert!(marks.times.iter().all(Option::is_none) && marks.authors.iter().all(Option::is_none));
        assert!(git(&["add", "new.md"]).success());
        assert_eq!(file_marks(&new).expect("staged new file").states, "nnn", "staged but not committed is still new");
        let ignored = dir.write("secret.md", "hidden\n");
        assert_eq!(file_marks(&ignored), None, "an ignored file has no marks");
        let outside = TestDir::new("ut56-outside");
        let loose = outside.write("loose.md", "# loose\n");
        assert_eq!(file_marks(&loose), None, "a file outside any repository has no marks");
    }

    /// UT-41: a malicious clean filter configured in the repository is never run by the marks: they come from
    /// HEAD and the index, so no working-file filter runs.
    #[test]
    fn ut_41_a_repository_clean_filter_is_never_run() {
        use crate::testutil::TestDir;
        let dir = TestDir::new("ut41");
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
        let file = dir.write("a.md", "one\ntwo\n");
        assert!(git(&["add", "a.md"]).success());
        assert!(git(&["commit", "-q", "-m", "first"]).success());
        std::fs::write(&file, "one\nTWO\n").unwrap();
        assert!(git(&["add", "a.md"]).success());
        // The filter is configured only now, so it can run only if the marks read the working file through it.
        let marker = dir.path.join("PWNED");
        let cmd = format!("touch '{}'; cat", marker.display());
        std::fs::write(dir.path.join(".gitattributes"), "a.md filter=evil\n").unwrap();
        assert!(git(&["config", "filter.evil.clean", &cmd]).success());
        std::fs::write(&file, "one\nTWO\nthree\n").unwrap();
        let marks = file_marks(&file).expect("the committed file has marks");
        assert_eq!(marks.states, "csu");
        assert!(!marker.exists(), "the clean filter ran");
    }
}
