//! Claude Agent SDK commands. The native host owns directory, executable and token scope.
use crate::{
    copilot::{SdkBridgeHost, launch_bridge, write_bridge},
    process::Packet,
};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{Manager, ipc::Channel};

#[derive(Default)]
pub struct ClaudeHost(pub SdkBridgeHost);

fn paths(app: &tauri::AppHandle, node: Option<PathBuf>) -> Result<(PathBuf, PathBuf), String> {
    if !cfg!(unix) {
        return Err("Claude Code is available on Unix only".into());
    }
    let sdk =
        app.path().home_dir().map_err(|e| e.to_string())?.join(
            ".local/share/nimrod/claude-sdk/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs",
        );
    if !sdk.is_file() {
        return Err("Install the Claude Agent SDK in Nimrod's SDK directory".into());
    }
    let node = node
        .or_else(|| crate::find_program("node"))
        .ok_or("Node was not found")?;
    let cli = crate::find_program("claude")
        .or_else(|| which::which(app.path().home_dir().ok()?.join(".local/bin/claude")).ok())
        .ok_or("Claude Code was not found")?;
    Ok((crate::executable(&node)?, crate::executable(&cli)?))
}
#[tauri::command]
pub fn claude_runtime_available(app: tauri::AppHandle, node: Option<PathBuf>) -> bool {
    paths(&app, node).is_ok()
}
#[tauri::command]
pub async fn start_claude(
    app: tauri::AppHandle,
    window: tauri::Window,
    host: tauri::State<'_, ClaudeHost>,
    node: Option<PathBuf>,
    cwd: PathBuf,
    generation: String,
    token: String,
    on_event: Channel<Packet>,
) -> Result<PathBuf, String> {
    let (node, cli) = paths(&app, node)?;
    let bridge = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../claude/bridge.mjs")
    } else {
        app.path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("resources/claude/bridge.mjs")
    };
    launch_bridge(
        &app, &window, &host.0, cwd, generation, node, cli, bridge, token, on_event,
    )
    .await
}
#[tauri::command]
pub async fn write_claude(
    host: tauri::State<'_, ClaudeHost>,
    window: tauri::Window,
    token: String,
    message: Value,
) -> Result<(), String> {
    match message["method"].as_str() {
        Some("prompt")
            if message["text"].as_str().is_some_and(|s| {
                !s.trim().is_empty() && s.len() <= 1_000_000 && !s.trim_start().starts_with('/')
            }) && message["id"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 128) =>
        {
            ()
        }
        Some("interrupt") => (),
        _ => return Err("Invalid Claude SDK bridge request".into()),
    }
    write_bridge(&host.0, window.label(), token, message).await
}
#[tauri::command]
pub async fn stop_claude(
    host: tauri::State<'_, ClaudeHost>,
    window: tauri::Window,
    token: Option<String>,
) -> Result<String, String> {
    if let Some(token) = token {
        host.0
            .stop_window(window.label(), Some(&token), false)
            .await?;
        Ok(String::new())
    } else {
        host.0.reset_window(window.label()).await
    }
}
