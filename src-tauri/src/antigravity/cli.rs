use crate::{ExitState, workspace_windows::WorkspaceWindows};
use std::{
    path::{Path, PathBuf},
    process::{ExitStatus, Stdio},
    sync::atomic::Ordering,
    time::Duration,
};
use tauri::Manager;
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    time::timeout,
};

pub(super) fn project(
    app: &tauri::AppHandle,
    window: &crate::project_owner::ProjectWindow,
) -> Result<PathBuf, String> {
    if app.state::<ExitState>().closing.load(Ordering::SeqCst) {
        return Err("Nimrod is shutting down".into());
    }
    app.state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or_else(|| "Antigravity CLI operation requires an owned project window".into())
}

pub(super) struct Report {
    pub(super) status: ExitStatus,
    pub(super) stdout: String,
    pub(super) stderr: String,
}
async fn bounded(reader: impl AsyncRead + Unpin) -> Result<String, String> {
    const LIMIT: usize = 64 * 1024;
    let mut bytes = Vec::new();
    reader
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err("Antigravity CLI output exceeded limit".into());
    }
    String::from_utf8(bytes).map_err(|_| "Invalid Antigravity CLI output".into())
}
pub(super) async fn run(
    exe: &Path,
    cwd: Option<&Path>,
    command: &[&str],
    args: &[&str],
) -> Result<Report, String> {
    let mut cmd = Command::new(exe);
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd
        .args(command)
        .args(args)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Cannot start Antigravity CLI: {e}"))?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let result = timeout(Duration::from_secs(20), async {
        tokio::try_join!(bounded(stdout), bounded(stderr), async {
            child.wait().await.map_err(|e| e.to_string())
        })
    })
    .await;
    match result {
        Ok(Ok((stdout, stderr, status))) => Ok(Report {
            status,
            stdout,
            stderr,
        }),
        failure => {
            let _ = child.kill().await;
            Err(match failure {
                Ok(Err(message)) => message,
                _ => "Antigravity CLI timed out".into(),
            })
        }
    }
}
