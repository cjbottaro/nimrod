mod cli;
pub(crate) mod deletion;
pub(crate) mod mcp;
pub(crate) mod usage;
use crate::{acp, process::Packet};
use deletion::AntigravityDeletion;
use std::path::PathBuf;
use tauri::{Manager, ipc::Channel};
use tokio::process::Command;

// Fixed product invocation: never accept executable/arguments from the webview.
fn antigravity_executable(app: &tauri::AppHandle) -> Option<PathBuf> {
    which::which("agy")
        .ok()
        .or_else(|| {
            let home = app.path().home_dir().ok()?;
            which::which(home.join(".local/bin/agy")).ok()
        })
        .or_else(|| crate::find_program("agy").and_then(|path| which::which(path).ok()))
}

#[tauri::command]
pub fn antigravity_runtime_available(app: tauri::AppHandle) -> bool {
    antigravity_executable(&app).is_some()
}

#[tauri::command]
pub async fn start_antigravity(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    host: tauri::State<'_, acp::AcpHost>,
    cwd: PathBuf,
    token: String,
    on_event: Channel<Packet>,
) -> Result<PathBuf, String> {
    let executable = antigravity_executable(&app).ok_or("Antigravity CLI (agy) not found")?;
    let mut command = Command::new(executable);
    command.arg("acp");
    let observer = app
        .state::<AntigravityDeletion>()
        .observe(window.owner(), &cwd);
    acp::launch(
        &app,
        &window,
        &host,
        &cwd,
        token,
        acp::Program(command, Some(observer)),
        on_event,
    )
    .await
}
