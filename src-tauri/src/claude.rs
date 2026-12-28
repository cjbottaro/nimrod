//! Claude Agent SDK commands. The native host owns directory, executable and token scope.
use crate::{
    copilot::{BridgeLaunch, SdkBridgeHost, launch_bridge, write_bridge},
    process::Packet,
};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{Manager, ipc::Channel};

#[derive(Default)]
pub struct ClaudeHost(pub SdkBridgeHost);

fn paths(
    app: &tauri::AppHandle,
    node: Option<PathBuf>,
    cli: Option<PathBuf>,
) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    if !cfg!(unix) {
        return Err("Claude Code is available on Unix only".into());
    }
    let directory = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/claude")
    } else {
        app.path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("resources/claude")
    };
    let bridge = directory.join("bridge.mjs");
    let sdk = directory.join("node_modules/@anthropic-ai/claude-agent-sdk");
    if !bridge.is_file() || !sdk.join("sdk.mjs").is_file() {
        return Err("Nimrod's bundled Claude Agent SDK resources are missing".into());
    }
    let meta = std::fs::read(sdk.join("package.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    if meta.as_ref().and_then(|v| v["version"].as_str()) != Some("0.3.336") {
        return Err("Unexpected bundled Claude Agent SDK version".into());
    }
    let node = node
        .or_else(|| crate::find_program("node"))
        .ok_or("Node was not found")?;
    let cli = cli
        .filter(|p| p != std::path::Path::new("claude"))
        .or_else(|| crate::find_program("claude"))
        .or_else(|| which::which(app.path().home_dir().ok()?.join(".local/bin/claude")).ok())
        .ok_or("Claude Code was not found")?;
    Ok((crate::executable(&node)?, crate::executable(&cli)?, bridge))
}
#[tauri::command]
pub fn claude_runtime_available(
    app: tauri::AppHandle,
    node: Option<PathBuf>,
    cli: Option<PathBuf>,
) -> bool {
    paths(&app, node, cli).is_ok()
}
// Keep the Tauri IPC arguments flat; the shared launcher receives a typed config.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn start_claude(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    host: tauri::State<'_, ClaudeHost>,
    node: Option<PathBuf>,
    cli: Option<PathBuf>,
    cwd: PathBuf,
    generation: String,
    token: String,
    on_event: Channel<Packet>,
) -> Result<PathBuf, String> {
    let (node, cli, bridge) = paths(&app, node, cli)?;
    launch_bridge(
        &app,
        &window,
        &host.0,
        BridgeLaunch {
            directory: cwd,
            generation,
            node,
            cli,
            bridge,
            token,
            on_event,
        },
    )
    .await
}
#[tauri::command]
pub async fn write_claude(
    host: tauri::State<'_, ClaudeHost>,
    window: crate::project_owner::ProjectWindow,
    token: String,
    message: Value,
) -> Result<(), String> {
    let string = |key: &str, max: usize| {
        message[key].as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.len() <= max && !s.chars().any(char::is_control)
        })
    };
    let uuid = |key: &str| {
        message[key]
            .as_str()
            .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok_and(|id| id.to_string() == s))
    };
    if !string("id", 128)
        || serde_json::to_vec(&message)
            .map_err(|e| e.to_string())?
            .len()
            > 13 * 1024 * 1024
    {
        return Err("Invalid or oversized Claude request".into());
    }
    let valid = match message["method"].as_str() {
        Some("open") => match message["mode"].as_str() {
            Some("resume") => uuid("sessionId") && message.get("title").is_none(),
            Some("saved" | "temporary") => {
                message.get("sessionId").is_none()
                    && (message.get("guidance").is_none()
                        || message["guidance"]
                            .as_str()
                            .is_some_and(|s| s.len() <= 8192))
                    && (message.get("title").is_none() || string("title", 512))
            }
            _ => false,
        },
        Some("list" | "interrupt" | "mcp" | "models" | "context" | "usage") => true,
        Some("delete" | "retention") => uuid("sessionId"),
        Some("decision") => uuid("decision") && message["allow"].is_boolean(),
        Some("reconnect") => string("name", 256),
        Some("mode") => matches!(
            message["value"].as_str(),
            // The CLI refuses bypass unless the session launched with it enabled.
            Some("default" | "plan" | "acceptEdits" | "auto" | "dontAsk" | "bypassPermissions")
        ),
        Some("effort") => matches!(
            message["value"].as_str(),
            Some("low" | "medium" | "high" | "xhigh" | "max")
        ),
        Some("model") => string("value", 256),
        Some("rename") => string("title", 512),
        Some("skill") => {
            message["text"]
                .as_str()
                .is_some_and(|s| s.len() <= 65536 && s.starts_with('/'))
                && crate::sdk_prompt::validate_skill_prompt(&message).is_ok()
        }
        Some("prompt") => {
            matches!(
                message["mode"].as_str(),
                Some("normal" | "steer" | "followUp")
            ) && crate::sdk_prompt::validate_prompt(&message).is_ok()
                && !message["text"]
                    .as_str()
                    .unwrap_or("")
                    .trim_start()
                    .starts_with('/')
        }
        _ => false,
    };
    if !valid {
        return Err("Invalid Claude SDK bridge request".into());
    }
    write_bridge(&host.0, window.owner(), token, message).await
}
#[tauri::command]
pub async fn stop_claude(
    host: tauri::State<'_, ClaudeHost>,
    window: crate::project_owner::ProjectWindow,
    token: Option<String>,
) -> Result<String, String> {
    if let Some(token) = token {
        host.0
            .stop_window(window.owner(), Some(&token), false)
            .await?;
        Ok(String::new())
    } else {
        host.0.reset_window(window.owner()).await
    }
}
