//! Tauri IPC commands for the Separate Desks (Git worktree) engine.

use super::{
    check_git_repo, create_desk, desk_diff, list_desks, merge_desk, remove_desk, GitRepoInfo,
    WorktreeDesk, WorktreeDiffResult, WorktreeMergeResult,
};

#[tauri::command]
pub async fn worktree_is_git_repo(repo_path: String) -> GitRepoInfo {
    tokio::task::spawn_blocking(move || check_git_repo(&repo_path))
        .await
        .unwrap_or(GitRepoInfo {
            is_git_repo: false,
            repo_root: None,
            current_branch: None,
            has_commits: false,
            is_dirty: false,
        })
}

#[tauri::command]
pub async fn worktree_create(
    repo_path: String,
    agent_name: String,
    task_label: String,
) -> Result<WorktreeDesk, String> {
    tokio::task::spawn_blocking(move || create_desk(&repo_path, &agent_name, &task_label))
        .await
        .map_err(|e| format!("Worktree task failed: {e}"))?
}

#[tauri::command]
pub async fn worktree_list(repo_path: String) -> Result<Vec<WorktreeDesk>, String> {
    tokio::task::spawn_blocking(move || list_desks(&repo_path))
        .await
        .map_err(|e| format!("Worktree task failed: {e}"))?
}

#[tauri::command]
pub async fn worktree_diff(
    worktree_path: String,
    base_branch: String,
    file_path: Option<String>,
) -> Result<WorktreeDiffResult, String> {
    tokio::task::spawn_blocking(move || {
        desk_diff(&worktree_path, &base_branch, file_path.as_deref())
    })
    .await
    .map_err(|e| format!("Worktree task failed: {e}"))?
}

#[tauri::command]
pub async fn worktree_merge(
    repo_path: String,
    worktree_path: String,
    branch: String,
    commit_message: Option<String>,
) -> Result<WorktreeMergeResult, String> {
    tokio::task::spawn_blocking(move || {
        merge_desk(&repo_path, &worktree_path, &branch, commit_message.as_deref())
    })
    .await
    .map_err(|e| format!("Worktree task failed: {e}"))?
}

#[tauri::command]
pub async fn worktree_remove(
    repo_path: String,
    worktree_path: String,
    branch: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || remove_desk(&repo_path, &worktree_path, &branch))
        .await
        .map_err(|e| format!("Worktree task failed: {e}"))?
}
