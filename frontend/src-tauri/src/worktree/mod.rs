//! Native Rust Git Worktree ("Separate Desks") Engine.
//!
//! Gives every AI agent its own isolated working directory + branch backed by
//! `git worktree`, so parallel agents never overwrite each other's files or
//! fight over `.git/index.lock`. Zero external crates beyond std + serde + sha2.

pub mod ipc;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const WORKTREE_BRANCH_PREFIX: &str = "tto/";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeFileStat {
    pub path: String,
    pub status: String, // "M" | "A" | "D" | "R" | "U" | "?"
    pub added: usize,
    pub removed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeDesk {
    pub id: String,
    pub repo_path: String,
    pub worktree_path: String,
    pub branch: String,
    pub base_branch: String,
    pub agent: String,
    pub task_label: String,
    pub head_sha: String,
    pub created_at: u64,
    pub files_changed: usize,
    pub added: usize,
    pub removed: usize,
    pub files: Vec<WorktreeFileStat>,
    /// Other active desk branches that have also modified at least one same file.
    pub overlaps: Vec<String>,
    /// Files overlapping with other active desks.
    pub overlapping_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeDiffResult {
    pub worktree_path: String,
    pub branch: String,
    pub base_branch: String,
    pub file_path: Option<String>,
    pub diff: String,
    pub files: Vec<WorktreeFileStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeMergeResult {
    pub ok: bool,
    pub branch: String,
    pub base_branch: String,
    pub message: String,
    pub conflict_files: Vec<String>,
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitRepoInfo {
    pub is_git_repo: bool,
    pub repo_root: Option<String>,
    pub current_branch: Option<String>,
    pub has_commits: bool,
    pub is_dirty: bool,
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("Failed to run git: {e}"))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        Err(if detail.is_empty() {
            format!("git {} failed with status {}", args.join(" "), output.status)
        } else {
            detail
        })
    }
}

fn slugify(input: &str, fallback: &str, max_len: usize) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in input.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= max_len {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed
    }
}

fn repo_hash(repo_root: &Path) -> String {
    let mut hasher = Sha256::new();
    hasher.update(repo_root.to_string_lossy().as_bytes());
    let hex = format!("{:x}", hasher.finalize());
    hex[..12].to_string()
}

fn worktrees_root() -> PathBuf {
    crate::home_dir().join(".tto-web").join("worktrees")
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn repo_root_of(path: &Path) -> Result<PathBuf, String> {
    if !path.exists() {
        return Err(format!("Folder does not exist: {}", path.display()));
    }
    let out = run_git(path, &["rev-parse", "--show-toplevel"])?;
    Ok(PathBuf::from(out.trim()))
}

fn current_branch_of(repo_root: &Path) -> Option<String> {
    run_git(repo_root, &["symbolic-ref", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            run_git(repo_root, &["rev-parse", "--short", "HEAD"])
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
}

fn has_commits(repo_root: &Path) -> bool {
    run_git(repo_root, &["rev-parse", "--verify", "HEAD"]).is_ok()
}

fn symlink_env_files(repo_root: &Path, worktree_path: &Path) {
    let Ok(entries) = fs::read_dir(repo_root) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with(".env") || name == ".env.example" {
            continue;
        }
        let src = entry.path();
        if !src.is_file() {
            continue;
        }
        let dst = worktree_path.join(&name);
        if dst.exists() {
            continue;
        }
        #[cfg(unix)]
        {
            let _ = std::os::unix::fs::symlink(&src, &dst);
        }
        #[cfg(windows)]
        {
            let _ = fs::copy(&src, &dst);
        }
    }
}

fn count_file_lines(path: &Path) -> usize {
    fs::read_to_string(path)
        .map(|s| s.lines().count())
        .unwrap_or(0)
}

fn collect_desk_files(worktree_path: &Path, base_branch: &str) -> Vec<WorktreeFileStat> {
    let mut map: BTreeMap<String, WorktreeFileStat> = BTreeMap::new();

    // 1. Committed changes relative to base branch.
    let range = format!("{base_branch}...HEAD");
    if let Ok(numstat) = run_git(worktree_path, &["diff", "--numstat", &range]) {
        for line in numstat.lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 3 {
                let added = parts[0].parse::<usize>().unwrap_or(0);
                let removed = parts[1].parse::<usize>().unwrap_or(0);
                let file = parts[2].trim().to_string();
                if !file.is_empty() {
                    map.insert(
                        file.clone(),
                        WorktreeFileStat {
                            path: file,
                            status: "M".to_string(),
                            added,
                            removed,
                        },
                    );
                }
            }
        }
    }
    if let Ok(name_status) = run_git(worktree_path, &["diff", "--name-status", &range]) {
        for line in name_status.lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 2 {
                let code = parts[0].chars().next().unwrap_or('M').to_string();
                let file = parts.last().unwrap_or(&"").trim().to_string();
                if let Some(entry) = map.get_mut(&file) {
                    entry.status = code;
                }
            }
        }
    }

    // 2. Uncommitted tracked changes inside the desk.
    if let Ok(numstat) = run_git(worktree_path, &["diff", "--numstat", "HEAD"]) {
        for line in numstat.lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 3 {
                let added = parts[0].parse::<usize>().unwrap_or(0);
                let removed = parts[1].parse::<usize>().unwrap_or(0);
                let file = parts[2].trim().to_string();
                if !file.is_empty() {
                    let entry = map.entry(file.clone()).or_insert(WorktreeFileStat {
                        path: file,
                        status: "M".to_string(),
                        added: 0,
                        removed: 0,
                    });
                    entry.added = added;
                    entry.removed = removed;
                }
            }
        }
    }

    // 3. Untracked new files (excluding symlinked .env files).
    if let Ok(status_out) = run_git(worktree_path, &["status", "--porcelain=v1"]) {
        for line in status_out.lines() {
            if line.len() < 4 {
                continue;
            }
            let code = &line[..2];
            let raw_path = line[3..].trim();
            let file = raw_path
                .split(" -> ")
                .last()
                .unwrap_or(raw_path)
                .trim_matches('"')
                .to_string();
            if file.is_empty() || file.starts_with(".env") {
                continue;
            }
            if code == "??" {
                let lines = count_file_lines(&worktree_path.join(&file));
                map.entry(file.clone()).or_insert(WorktreeFileStat {
                    path: file,
                    status: "A".to_string(),
                    added: lines,
                    removed: 0,
                });
            } else if let Some(entry) = map.get_mut(&file) {
                let first = code.trim().chars().next().unwrap_or('M');
                entry.status = first.to_string();
            }
        }
    }

    map.into_values().collect()
}

pub fn check_git_repo(repo_path: &str) -> GitRepoInfo {
    let path = Path::new(repo_path);
    match repo_root_of(path) {
        Ok(root) => {
            let dirty = run_git(&root, &["status", "--porcelain=v1"])
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            GitRepoInfo {
                is_git_repo: true,
                current_branch: current_branch_of(&root),
                has_commits: has_commits(&root),
                is_dirty: dirty,
                repo_root: Some(root.to_string_lossy().to_string()),
            }
        }
        Err(_) => GitRepoInfo {
            is_git_repo: false,
            repo_root: None,
            current_branch: None,
            has_commits: false,
            is_dirty: false,
        },
    }
}

pub fn create_desk(
    repo_path: &str,
    agent_name: &str,
    task_label: &str,
) -> Result<WorktreeDesk, String> {
    let root = repo_root_of(Path::new(repo_path))
        .map_err(|_| "This folder needs Git turned on before you can create a separate desk.".to_string())?;
    if !has_commits(&root) {
        return Err("Make at least one Git commit in this project before creating a separate desk.".to_string());
    }

    let base_branch = current_branch_of(&root).unwrap_or_else(|| "HEAD".to_string());
    let agent_slug = slugify(agent_name, "agent", 16);
    let task_slug = slugify(task_label, "task", 24);
    let short_id = &uuid::Uuid::new_v4().simple().to_string()[..6];
    let branch_suffix = format!("{agent_slug}-{task_slug}-{short_id}");
    let branch = format!("{WORKTREE_BRANCH_PREFIX}{branch_suffix}");

    let desk_dir = worktrees_root()
        .join(repo_hash(&root))
        .join(&branch_suffix);

    if let Some(parent) = desk_dir.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create desk directory: {e}"))?;
    }

    let desk_str = desk_dir.to_string_lossy().to_string();
    run_git(&root, &["worktree", "add", "-b", &branch, &desk_str, &base_branch])?;
    symlink_env_files(&root, &desk_dir);

    let head_sha = run_git(&desk_dir, &["rev-parse", "--short", "HEAD"])
        .unwrap_or_default()
        .trim()
        .to_string();

    Ok(WorktreeDesk {
        id: short_id.to_string(),
        repo_path: root.to_string_lossy().to_string(),
        worktree_path: desk_str,
        branch,
        base_branch,
        agent: if agent_name.trim().is_empty() {
            "agent".to_string()
        } else {
            agent_name.trim().to_string()
        },
        task_label: if task_label.trim().is_empty() {
            "Separate Desk".to_string()
        } else {
            task_label.trim().to_string()
        },
        head_sha,
        created_at: now_unix(),
        files_changed: 0,
        added: 0,
        removed: 0,
        files: Vec::new(),
        overlaps: Vec::new(),
        overlapping_files: Vec::new(),
    })
}

fn parse_branch_meta(branch: &str) -> (String, String, String) {
    let stripped = branch.strip_prefix(WORKTREE_BRANCH_PREFIX).unwrap_or(branch);
    let parts: Vec<&str> = stripped.split('-').collect();
    if parts.len() >= 3 {
        let agent = parts[0].to_string();
        let id = parts[parts.len() - 1].to_string();
        let task = parts[1..parts.len() - 1].join(" ");
        (id, agent, task)
    } else {
        (stripped.to_string(), "agent".to_string(), stripped.replace('-', " "))
    }
}

pub fn list_desks(repo_path: &str) -> Result<Vec<WorktreeDesk>, String> {
    let root = repo_root_of(Path::new(repo_path))?;
    let base_branch = current_branch_of(&root).unwrap_or_else(|| "HEAD".to_string());
    let porcelain = run_git(&root, &["worktree", "list", "--porcelain"])?;

    let mut desks: Vec<WorktreeDesk> = Vec::new();
    let mut cur_path: Option<String> = None;
    let mut cur_head = String::new();
    let mut cur_branch: Option<String> = None;

    let flush = |desks: &mut Vec<WorktreeDesk>,
                 cur_path: &mut Option<String>,
                 cur_head: &mut String,
                 cur_branch: &mut Option<String>| {
        if let (Some(wt_path), Some(br)) = (cur_path.take(), cur_branch.take()) {
            if br.starts_with(WORKTREE_BRANCH_PREFIX) && Path::new(&wt_path).exists() {
                let (id, agent, task_label) = parse_branch_meta(&br);
                let files = collect_desk_files(Path::new(&wt_path), &base_branch);
                let added: usize = files.iter().map(|f| f.added).sum();
                let removed: usize = files.iter().map(|f| f.removed).sum();
                let files_changed = files.len();
                let short_head = cur_head.chars().take(7).collect();
                let created_at = fs::metadata(&wt_path)
                    .and_then(|m| m.created().or_else(|_| m.modified()))
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                desks.push(WorktreeDesk {
                    id,
                    repo_path: root.to_string_lossy().to_string(),
                    worktree_path: wt_path,
                    branch: br,
                    base_branch: base_branch.clone(),
                    agent,
                    task_label,
                    head_sha: short_head,
                    created_at,
                    files_changed,
                    added,
                    removed,
                    files,
                    overlaps: Vec::new(),
                    overlapping_files: Vec::new(),
                });
            }
        }
        cur_head.clear();
    };

    for line in porcelain.lines() {
        if line.is_empty() {
            flush(&mut desks, &mut cur_path, &mut cur_head, &mut cur_branch);
            continue;
        }
        if let Some(p) = line.strip_prefix("worktree ") {
            cur_path = Some(p.trim().to_string());
        } else if let Some(h) = line.strip_prefix("HEAD ") {
            cur_head = h.trim().to_string();
        } else if let Some(b) = line.strip_prefix("branch refs/heads/") {
            cur_branch = Some(b.trim().to_string());
        }
    }
    flush(&mut desks, &mut cur_path, &mut cur_head, &mut cur_branch);

    // Cross-desk overlap detection: warn when two separate desks edit the same file.
    let mut file_owners: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for desk in &desks {
        for f in &desk.files {
            file_owners
                .entry(f.path.clone())
                .or_default()
                .push(desk.branch.clone());
        }
    }
    for desk in &mut desks {
        let mut peer_branches: BTreeSet<String> = BTreeSet::new();
        let mut overlap_files: BTreeSet<String> = BTreeSet::new();
        for f in &desk.files {
            if let Some(owners) = file_owners.get(&f.path) {
                if owners.len() > 1 {
                    overlap_files.insert(f.path.clone());
                    for owner in owners {
                        if owner != &desk.branch {
                            peer_branches.insert(owner.clone());
                        }
                    }
                }
            }
        }
        desk.overlaps = peer_branches.into_iter().collect();
        desk.overlapping_files = overlap_files.into_iter().collect();
    }

    desks.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(desks)
}

pub fn desk_diff(
    worktree_path: &str,
    base_branch: &str,
    file_path: Option<&str>,
) -> Result<WorktreeDiffResult, String> {
    let wt = Path::new(worktree_path);
    if !wt.exists() {
        return Err("This desk folder no longer exists.".to_string());
    }
    let branch = current_branch_of(wt).unwrap_or_else(|| "HEAD".to_string());
    let base = if base_branch.trim().is_empty() {
        "HEAD"
    } else {
        base_branch.trim()
    };
    let files = collect_desk_files(wt, base);

    let mut args = vec!["diff", base];
    if let Some(fp) = file_path {
        if !fp.trim().is_empty() {
            args.push("--");
            args.push(fp.trim());
        }
    }
    let mut diff = run_git(wt, &args).unwrap_or_default();

    // If a requested file is untracked, synthesize a readable added-lines diff.
    if diff.trim().is_empty() {
        if let Some(fp) = file_path {
            let full = wt.join(fp.trim());
            if full.is_file() {
                if let Ok(content) = fs::read_to_string(&full) {
                    let mut synthetic = format!("--- /dev/null\n+++ b/{}\n@@ -0,0 +1,{} @@\n", fp.trim(), content.lines().count());
                    for line in content.lines().take(500) {
                        synthetic.push('+');
                        synthetic.push_str(line);
                        synthetic.push('\n');
                    }
                    diff = synthetic;
                }
            }
        }
    }

    Ok(WorktreeDiffResult {
        worktree_path: worktree_path.to_string(),
        branch,
        base_branch: base.to_string(),
        file_path: file_path.map(|s| s.to_string()),
        diff,
        files,
    })
}

pub fn merge_desk(
    repo_path: &str,
    worktree_path: &str,
    branch: &str,
    commit_message: Option<&str>,
) -> Result<WorktreeMergeResult, String> {
    let root = repo_root_of(Path::new(repo_path))?;
    let wt = Path::new(worktree_path);
    let base_branch = current_branch_of(&root).unwrap_or_else(|| "main".to_string());

    if !branch.starts_with(WORKTREE_BRANCH_PREFIX) {
        return Err("Refusing to merge a non-TTO branch.".to_string());
    }

    // Refuse to merge if main folder has uncommitted changes (never clobber user work).
    let main_status = run_git(&root, &["status", "--porcelain=v1"])?;
    if !main_status.trim().is_empty() {
        return Ok(WorktreeMergeResult {
            ok: false,
            branch: branch.to_string(),
            base_branch,
            message: "Your main folder has unsaved changes. Commit or stash them before combining this desk.".to_string(),
            conflict_files: Vec::new(),
            commit_sha: None,
        });
    }

    // Auto-commit any uncommitted changes inside the desk so nothing is lost.
    if wt.exists() {
        let wt_status = run_git(wt, &["status", "--porcelain=v1"]).unwrap_or_default();
        let has_real_changes = wt_status.lines().any(|l| {
            let p = l.get(3..).unwrap_or("").trim();
            !p.is_empty() && !p.starts_with(".env")
        });
        if has_real_changes {
            let _ = run_git(wt, &["add", "-A", "--", ".", ":!.env*"]);
            let msg = commit_message
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("chore(desk): save work from {branch}"));
            let _ = run_git(wt, &["commit", "-m", &msg]);
        }
    }

    // Attempt clean squash merge into main folder.
    let merge_res = run_git(&root, &["merge", "--squash", branch]);
    if let Err(err) = merge_res {
        let conflicts_raw = run_git(&root, &["diff", "--name-only", "--diff-filter=U"])
            .unwrap_or_default();
        let conflict_files: Vec<String> = conflicts_raw
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect();
        // Reset cleanly so main folder stays untouched.
        let _ = run_git(&root, &["reset", "--merge"]);
        return Ok(WorktreeMergeResult {
            ok: false,
            branch: branch.to_string(),
            base_branch,
            message: if !conflict_files.is_empty() {
                "Both desks edited the same lines. Stopped safely so nothing was overwritten.".to_string()
            } else {
                format!("Could not combine safely: {err}")
            },
            conflict_files,
            commit_sha: None,
        });
    }

    // Commit the squashed changes on the main branch if anything was staged.
    let staged = run_git(&root, &["diff", "--cached", "--name-only"]).unwrap_or_default();
    let commit_sha = if !staged.trim().is_empty() {
        let msg = commit_message
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("feat(desk): merge {branch}"));
        run_git(&root, &["commit", "-m", &msg])?;
        run_git(&root, &["rev-parse", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string())
    } else {
        None
    };

    // Clean up temporary desk and branch.
    let _ = remove_desk(repo_path, worktree_path, branch);

    Ok(WorktreeMergeResult {
        ok: true,
        branch: branch.to_string(),
        base_branch,
        message: if commit_sha.is_some() {
            "Combined into your main project and cleaned up the desk.".to_string()
        } else {
            "No new changes to combine. Desk cleaned up.".to_string()
        },
        conflict_files: Vec::new(),
        commit_sha,
    })
}

pub fn remove_desk(repo_path: &str, worktree_path: &str, branch: &str) -> Result<(), String> {
    let root = repo_root_of(Path::new(repo_path))?;
    if !branch.starts_with(WORKTREE_BRANCH_PREFIX) {
        return Err("Refusing to remove a non-TTO branch.".to_string());
    }
    let _ = run_git(&root, &["worktree", "remove", "--force", worktree_path]);
    let _ = run_git(&root, &["worktree", "prune"]);
    let _ = run_git(&root, &["branch", "-D", branch]);
    Ok(())
}
