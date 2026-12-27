#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod acp;
mod antigravity;
mod application_actions;
mod card_plugins;
mod claude;
mod cli;
mod cli_actions;
mod codex;
mod command_usage;
mod copilot;
mod customization_authoring;
mod drafts;
mod fonts;
mod image_drop;
mod keybindings;
mod link_menu;
mod links;
#[cfg(target_os = "linux")]
mod linux_project_identity;
#[cfg(target_os = "linux")]
mod linux_window_appearance;
#[cfg(target_os = "macos")]
mod macos_window_appearance;
mod native_menu;
mod notifications;
mod owned_process;
mod performance_diagnostics;
mod plugin_compiler;
mod popout_store;
mod popout_windows;
mod popouts;
mod preferences;
mod process;
mod project_extensions;
mod project_owner;
mod project_preferences;
mod sdk_prompt;
mod session_catalog;
mod session_deletion;
mod session_files;
mod session_menu;
#[cfg(test)]
mod session_smoke;
mod sessions;
mod settings_window;
#[cfg(any(target_os = "macos", all(test, unix)))]
mod single_instance;
mod tool_image_preview;
mod transcript_logs;
mod ui_templates;
mod webview_navigation;
mod window_appearance;
mod window_presentation;
mod window_state;
mod working_set;
mod workspace_windows;
mod workspaces;
use workspace_windows::{
    WorkspaceWindows, inspect_workspace_session, list_workspace_sessions, open_workspace,
    window_workspace,
};

use sessions::{LaunchMode, SessionFile};

use process::Packet;
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(target_os = "macos")]
use std::sync::Arc;
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{Manager, ipc::Channel};
use tokio::process::Command;
use workspaces::WorkspaceHost;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LaunchConfig {
    cwd: PathBuf,
    pi: PathBuf,
    node: PathBuf,
    mode: LaunchMode,
    session_file: Option<PathBuf>,
    session_id: Option<String>,
    session_name: Option<String>,
    display_instructions: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchInfo {
    cwd: PathBuf,
    session: Option<SessionFile>,
}

#[derive(Serialize)]
struct Defaults {
    pi: String,
    node: String,
    cwd: String,
    home: Option<String>,
}

fn find_program(name: &str) -> Option<PathBuf> {
    which::which(name).ok().or_else(|| {
        // Finder/Dock launches don't inherit the user's interactive PATH.
        ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
            .iter()
            .map(|dir| Path::new(dir).join(name))
            .find(|p| p.is_file())
    })
}

#[tauri::command]
async fn runtime_defaults(app: tauri::AppHandle) -> Defaults {
    // Keep defaults as command names; launch/availability resolve them on PATH.
    // Installed versions and absolute paths belong to explicit Runtime overrides.
    Defaults {
        pi: "pi".into(),
        node: "node".into(),
        home: app.path().home_dir().ok().map(|home| {
            std::fs::canonicalize(&home)
                .unwrap_or(home)
                .to_string_lossy()
                .into_owned()
        }),
        cwd: std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_default(),
    }
}

fn executable(path: &Path) -> Result<PathBuf, String> {
    let path = if path.is_absolute() {
        path.to_path_buf()
    } else {
        which::which(path).map_err(|_| {
            format!(
                "Executable not found: {}. Set its full path in Runtime paths.",
                path.display()
            )
        })?
    };
    if !path.is_file() {
        return Err(format!("Executable not found: {}", path.display()));
    }
    Ok(path)
}

#[tauri::command]
fn pi_runtime_available(pi: PathBuf, node: PathBuf) -> bool {
    executable(&node).is_ok_and(|path| which::which(path).is_ok())
        && executable(&pi).is_ok_and(|path| {
            if path
                .extension()
                .is_some_and(|ext| ext == "js" || ext == "mjs" || ext == "cjs")
            {
                return true; // Pi's JavaScript entry point is launched through Node.
            }
            #[cfg(windows)]
            if path
                .extension()
                .is_some_and(|ext| ext == "cmd" || ext == "bat")
            {
                return false;
            }
            which::which(path).is_ok()
        })
}

fn resource(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    app.path()
        .resolve(
            format!("resources/{name}"),
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn start_pi(
    app: tauri::AppHandle,
    host: tauri::State<'_, WorkspaceHost>,
    window: crate::project_owner::ProjectWindow,
    config: LaunchConfig,
    token: String,
    on_event: Channel<Packet>,
) -> Result<LaunchInfo, String> {
    if app.state::<ExitState>().closing.load(Ordering::SeqCst) {
        return Err("Nimrod is shutting down".into());
    }
    // A pending deletion is not a global launch restriction. Corrupt persisted
    // safety state still prevents saved resumes, not fresh conversations.
    if matches!(config.mode, LaunchMode::Resume) {
        if let Some(error) = app
            .state::<session_deletion::SessionDeletion>()
            .snapshot()
            .error
        {
            return Err(error);
        }
    }
    if token.is_empty() || token.len() > 128 {
        return Err("Invalid session token".into());
    }
    let cwd = config
        .cwd
        .canonicalize()
        .map_err(|e| format!("Invalid project directory: {e}"))?;
    if !cwd.is_dir() {
        return Err("Project must be a directory".into());
    }
    if app
        .state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        != Some(&cwd)
    {
        return Err("Open this directory as a project before starting a session".into());
    }
    let session_name = sessions::validate_launch_name(config.mode, config.session_name.as_deref())?;
    let selected = match (config.mode, config.session_file.as_deref()) {
        (LaunchMode::Resume, Some(path)) => {
            let path = path.to_owned();
            let project = cwd.clone();
            let info =
                tauri::async_runtime::spawn_blocking(move || sessions::inspect(&path, &project))
                    .await
                    .map_err(|e| e.to_string())??;
            if config
                .session_id
                .as_ref()
                .is_some_and(|id| id != &info.session_id)
            {
                return Err(
                    "The remembered session file was replaced with a different session".into(),
                );
            }
            if app
                .state::<session_deletion::SessionDeletion>()
                .blocked(&info.path)
            {
                return Err("Session is quarantined after deletion. Explicitly select it through Resume session to validate and recover it.".into());
            }
            Some(info)
        }
        (LaunchMode::Resume, None) => return Err("Resume requires an exact session file".into()),
        (_, Some(_)) => return Err("Only resume accepts a session file".into()),
        _ => None,
    };
    let node = executable(&config.node)?;
    let pi = executable(&config.pi)?;
    let mut command = if pi
        .extension()
        .is_some_and(|e| e == "js" || e == "mjs" || e == "cjs")
    {
        let mut command = Command::new(&node);
        command.arg(pi);
        command
    } else {
        #[cfg(windows)]
        if pi.extension().is_some_and(|e| e == "cmd" || e == "bat") {
            return Err(
                "On Windows, select Pi's dist/cli.js rather than the npm .cmd wrapper.".into(),
            );
        }
        Command::new(pi)
    };
    command
        .args(["--mode", "rpc", "--offline", "--extension"])
        .arg(resource(&app, "pi-model-scope.ts")?);
    sessions::launch_args(&mut command, config.mode, selected.as_ref(), session_name);
    if let Some(instructions) = config.display_instructions {
        if instructions.len() > 1024 || instructions.contains('\0') {
            return Err("Invalid Pi display instructions".into());
        }
        command
            .arg("--extension")
            .arg(resource(&app, "pi-display-guidance.ts")?)
            .env("NIMROD_PI_DISPLAY_INSTRUCTIONS", instructions);
    }
    let mut paths = vec![node.parent().ok_or("Invalid Node path")?.to_path_buf()];
    paths.extend(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    ));
    command.env(
        "PATH",
        std::env::join_paths(paths).map_err(|e| e.to_string())?,
    );
    host.start(
        window.owner(),
        command,
        cwd.clone(),
        token,
        selected.as_ref().map(|info| info.path.clone()),
        process::Output::channel(on_event),
    )
    .await?;
    Ok(LaunchInfo {
        cwd,
        session: selected,
    })
}

#[tauri::command]
async fn session_file_info(
    host: tauri::State<'_, WorkspaceHost>,
    window: crate::project_owner::ProjectWindow,
    token: String,
    path: PathBuf,
    session_id: String,
) -> Result<SessionFile, String> {
    let cwd = host.cwd(window.owner(), &token).await?;
    let info = tauri::async_runtime::spawn_blocking(move || {
        sessions::reported_file(&path, &cwd, &session_id)
    })
    .await
    .map_err(|e| e.to_string())??;
    host.bind_file(window.owner(), &token, info.path.clone())
        .await?;
    Ok(info)
}

#[tauri::command]
async fn write_pi(
    host: tauri::State<'_, WorkspaceHost>,
    window: crate::project_owner::ProjectWindow,
    token: String,
    message: Value,
) -> Result<(), String> {
    host.write(window.owner(), &token, message).await
}

#[tauri::command]
async fn stop_pi(
    host: tauri::State<'_, WorkspaceHost>,
    window: crate::project_owner::ProjectWindow,
    token: Option<String>,
) -> Result<(), String> {
    host.stop_window(window.owner(), token.as_deref()).await
}

#[tauri::command]
async fn open_link(
    host: tauri::State<'_, WorkspaceHost>,
    window: crate::project_owner::ProjectWindow,
    token: String,
    href: String,
) -> Result<(), String> {
    let cwd = host.cwd(window.owner(), &token).await?;
    open_link_at(&window, &href, &cwd).await
}

#[tauri::command]
async fn open_card_link(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, WorkspaceWindows>,
    href: String,
) -> Result<(), String> {
    let cwd = project_link_cwd(&window, &workspaces)?;
    open_link_at(&window, &href, &cwd).await
}

#[tauri::command]
async fn open_card_location(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, WorkspaceWindows>,
    href: String,
) -> Result<(), String> {
    let cwd = project_link_cwd(&window, &workspaces)?;
    tauri::async_runtime::spawn_blocking(move || links::open_location(&href, &cwd))
        .await
        .map_err(|e| e.to_string())?
}

fn project_link_cwd(
    window: &crate::project_owner::ProjectWindow,
    workspaces: &WorkspaceWindows,
) -> Result<PathBuf, String> {
    workspaces
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or_else(|| "Card links require an owned project window".into())
}

async fn open_link_at(window: &tauri::Window, href: &str, cwd: &Path) -> Result<(), String> {
    match links::parse_link(href, cwd)? {
        links::Link::Web(url) => webview_navigation::launch_browser(window, url).await,
        file => {
            let args = links::editor_args(file)?;
            let editor = find_program("code")
                .or_else(|| {
                    let bundled = PathBuf::from(
                        "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
                    );
                    bundled.is_file().then_some(bundled)
                })
                .ok_or("Install VS Code's code launcher on PATH")?;
            // The CLI forwards to an already running editor; `open --args` does not.
            let mut command = Command::new(editor);
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(10),
                command.args(args).kill_on_drop(true).output(),
            )
            .await
            .map_err(|_| "Editor launch timed out")?
            .map_err(|e| e.to_string())?;
            if result.status.success() {
                Ok(())
            } else {
                Err("Could not open VS Code".into())
            }
        }
    }
}

#[derive(Default)]
struct ExitState {
    closing: AtomicBool,
    ready: AtomicBool,
}

fn request_exit(app: &tauri::AppHandle) {
    if app.get_webview_window("main").is_some()
        && !app
            .state::<WorkspaceWindows>()
            .working
            .lock()
            .unwrap()
            .shutting_down
    {
        use tauri::Emitter;
        let _ = app.emit_to(
            tauri::EventTarget::webview_window("main"),
            "nimrod-close-projects",
            true,
        );
        return;
    }
    let exit = app.state::<ExitState>();
    if exit.closing.swap(true, Ordering::SeqCst) {
        return;
    }
    app.state::<cli_actions::CliActions>().shutdown();
    for window in app.webview_windows().values() {
        if window.label() == settings_window::LABEL {
            continue;
        }
        if window.label().starts_with("popout-") {
            window_state::capture(&window.as_ref().window());
        } else {
            window_state::save(&window.as_ref().window());
        }
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        app.state::<session_deletion::SessionDeletion>()
            .shutdown()
            .await;
        popouts::flush(&app).await;
        let store = app.state::<drafts::Drafts>().inner().clone();
        if let Err(error) = tauri::async_runtime::spawn_blocking(move || store.flush(None, false))
            .await
            .unwrap_or_else(|error| Err(error.to_string()))
        {
            eprintln!("Draft shutdown flush: {error}");
        }
        let host = app.state::<WorkspaceHost>();
        let compiler = app.state::<plugin_compiler::Compiler>();
        let acp = app.state::<acp::AcpHost>();
        let copilot = app.state::<copilot::CopilotHost>();
        let codex = app.state::<codex::CodexHost>();
        let claude = app.state::<claude::ClaudeHost>();
        let (claude_result, result, acp_result, copilot_result, codex_result, ()) = tokio::join!(
            claude.0.shutdown(),
            host.shutdown(),
            acp.shutdown(),
            copilot.shutdown(),
            codex.shutdown(),
            compiler.shutdown()
        );
        if let Err(error) = claude_result {
            eprintln!("Nimrod Claude shutdown: {error}");
        }
        if let Err(error) = codex_result {
            eprintln!("Nimrod Codex shutdown: {error}");
        }
        if let Err(error) = copilot_result {
            eprintln!("Nimrod Copilot shutdown: {error}");
        }
        if let Err(error) = acp_result {
            eprintln!("Nimrod ACP shutdown: {error}");
        }
        if let Err(error) = result {
            eprintln!("Nimrod shutdown: {error}");
        }
        app.state::<ExitState>().ready.store(true, Ordering::SeqCst);
        app.exit(0);
    });
}

fn main() {
    let mut args = std::env::args_os().skip(1).peekable();
    if args.next_if(|arg| arg == "extension").is_some() {
        std::process::exit(cli::extension_skill(args));
    }
    let initial = match std::env::current_dir()
        .map_err(|e| e.to_string())
        .and_then(|cwd| cli::parse(args, &cwd))
    {
        Ok(cli::Request::Action(request, json)) => {
            std::process::exit(cli_actions::client(request, json))
        }
        Ok(cli::Request::Help) => {
            print!("{}", cli::HELP);
            return;
        }
        Ok(request) => request,
        Err(error) => {
            eprintln!("nimrod: {error}");
            std::process::exit(2);
        }
    };
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let primary = match single_instance::start(&context.config().identifier) {
        Ok(Some(primary)) => Arc::new(primary),
        Ok(None) => return, // Forwarded before creating any native runtime/UI.
        Err(error) => {
            eprintln!("nimrod: Cannot establish single-instance ownership: {error}");
            std::process::exit(2);
        }
    };
    let builder = tauri::Builder::default()
        .manage(WorkspaceHost::default())
        .manage(acp::AcpHost::default())
        .manage(antigravity::deletion::AntigravityDeletion::default())
        .manage(copilot::CopilotHost::default())
        .manage(claude::ClaudeHost::default())
        .manage(codex::CodexHost::default())
        .manage(WorkspaceWindows::default())
        .manage(image_drop::ImageDrops::default())
        .manage(project_preferences::ProjectPreferences::default())
        .manage(settings_window::SettingsWindow::default())
        .manage(ExitState::default())
        .manage(popouts::Popouts::default())
        .manage(native_menu::ProjectPickerRequests::default())
        .manage(project_extensions::Activations::default())
        .manage(session_menu::SessionMenus::default())
        .manage(link_menu::LinkMenus::default())
        .manage(cli::CliRequests::default())
        .manage(cli_actions::CliActions::default());
    // Keep the existing Linux/Windows integration. macOS elects/binds above,
    // rather than using the plugin's racy connect/unlink/asynchronous-bind path.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let request = cli::parse(args.into_iter().skip(1).map(Into::into), Path::new(&cwd))
            .unwrap_or_else(cli::Request::Error);
        app.state::<cli::CliRequests>().enqueue(app, request);
    }));
    #[cfg(target_os = "macos")]
    let launch_listener = primary.clone();
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(move |app| {
            app.manage(window_state::WindowStates::new());
            #[cfg(target_os = "macos")]
            launch_listener.listen(app.handle())?;
            if let Err(error) = notifications::initialize(app.handle()) {
                // Notification integration must not prevent normal app startup;
                // subsequent prepare/diagnostics commands report the same failure.
                eprintln!("Notifications initialization: {error}");
            }
            native_menu::install(app.handle())?;
            let home = app.path().home_dir()?;
            let preferences = preferences::Preferences::new(&home);
            app.manage(session_deletion::SessionDeletion::new(&preferences));
            app.manage(drafts::Drafts::new(
                preferences
                    .snapshot()
                    .state_path
                    .parent()
                    .unwrap()
                    .join("drafts"),
            ));
            app.manage(plugin_compiler::Compiler::bundled(
                preferences::directory(
                    &home,
                    std::env::var_os("XDG_CACHE_HOME").map(Into::into),
                    ".cache",
                )
                .join("card-plugins"),
            ));
            app.manage(preferences);
            app.manage(transcript_logs::TranscriptLogs::new());
            drafts::watch(app.handle());
            preferences::watch(app.handle());
            let workspace = match &initial {
                cli::Request::Workspace(path, id) => Some((path.clone(), id.clone())),
                _ => None,
            };
            workspace_windows::open_initial_window(app.handle(), workspace)
                .map_err(std::io::Error::other)?;
            app.state::<cli::CliRequests>().ready(app.handle());
            if let Err(error) = cli_actions::start(app.handle()) {
                eprintln!("Nimrod CLI control unavailable: {error}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            customization_authoring::customization_authoring_context,
            cli_actions::cli_action_window_ready,
            cli_actions::complete_cli_action,
            drafts::drafts_load,
            drafts::drafts_stage,
            drafts::drafts_flush,
            drafts::drafts_references,
            runtime_defaults,
            pi_runtime_available,
            codex::codex_runtime_available,
            claude::claude_runtime_available,
            claude::start_claude,
            claude::write_claude,
            claude::stop_claude,
            copilot::copilot_runtime_available,
            fonts::installed_fonts,
            window_appearance::window_appearance_capabilities,
            window_appearance::apply_window_appearance,
            window_appearance::tint_window_titlebar,
            application_actions::application_action,
            image_drop::read_dropped_image,
            tool_image_preview::read_tool_image_preview,
            tool_image_preview::read_transcript_image_preview,
            tool_image_preview::read_transcript_audio,
            card_plugins::read_card_plugin,
            card_plugins::read_card_plugin_module,
            card_plugins::load_personal_card_plugins,
            session_deletion::delete_session_tree,
            session_deletion::deletion_snapshot,
            session_deletion::acknowledge_deletion,
            session_deletion::confirm_session_deletion,
            session_deletion::recover_deletion_session,
            notifications::prepare_notifications,
            notifications::notify_session,
            notifications::focus_notification_window,
            notifications::test_notification,
            notifications::notification_diagnostics,
            popouts::open_code_popout,
            popouts::sync_popout_sessions,
            popouts::list_session_notes,
            popouts::open_session_note,
            popouts::delete_session_note,
            popouts::count_session_notes,
            popouts::purge_session_notes,
            popouts::code_popout_snapshot,
            popouts::set_response_popout_trim,
            popouts::open_popout_link,
            performance_diagnostics::write_performance_report,
            transcript_logs::append_transcript_logs,
            transcript_logs::transcript_logs_directory,
            transcript_logs::append_diagnostic_logs,
            transcript_logs::diagnostic_logs_directory,
            ui_templates::read_ui_templates,
            preferences::preferences_snapshot,
            project_preferences::scoped_preferences_snapshot,
            project_preferences::project_preferences_settings,
            settings_window::open_global_settings,
            settings_window::settings_window_ready,
            settings_window::window_appearance_preview_snapshot,
            settings_window::preview_window_appearance,
            settings_window::take_project_settings_request,
            settings_window::take_settings_category,
            preferences::preferences_settings,
            preferences::preferences_state,
            preferences::record_command_usage,
            preferences::preferences_migrate,
            open_workspace,
            workspace_windows::list_projects,
            workspace_windows::open_project_directory,
            native_menu::take_project_picker_request,
            session_menu::popup_session_menu,
            project_extensions::discover_project_extension,
            project_extensions::trust_project_extension,
            project_extensions::start_extension_processes,
            project_extensions::stop_extension_processes,
            project_extensions::project_extension_exec,
            working_set::working_set,
            window_workspace,
            list_workspace_sessions,
            inspect_workspace_session,
            workspace_windows::workspace_session_file_info,
            start_pi,
            antigravity::antigravity_runtime_available,
            antigravity::start_antigravity,
            antigravity::mcp::antigravity_mcp_servers,
            antigravity::usage::antigravity_usage,
            antigravity::deletion::antigravity_clean_available,
            antigravity::deletion::preview_antigravity_deletion,
            antigravity::deletion::delete_antigravity_session,
            antigravity::deletion::release_antigravity_deletion,
            acp::write_acp,
            acp::stop_acp,
            copilot::start_copilot,
            copilot::write_copilot,
            copilot::stop_copilot,
            codex::start_codex,
            codex::write_codex,
            codex::stop_codex,
            codex::deletion::reserve_codex_deletion,
            codex::deletion::stop_codex_deletion,
            codex::deletion::release_codex_deletion,
            session_file_info,
            write_pi,
            stop_pi,
            open_link,
            open_card_link,
            open_card_location,
            link_menu::popup_transcript_link_menu,
        ])
        .on_menu_event(|app, event| {
            session_menu::dispatch(app, event.id().as_ref());
            link_menu::dispatch(app, event.id().as_ref());
            if native_menu::is_quit(event.id().as_ref()) {
                request_exit(app);
            } else if event.id().as_ref() == native_menu::SETTINGS_ID {
                if let Err(error) = settings_window::open(app, None) {
                    eprintln!("Open Settings: {error}");
                }
            } else if event.id().as_ref() == native_menu::PROJECT_SETTINGS_ID {
                native_menu::open_project_settings(app);
            } else if native_menu::is_open_project(event.id().as_ref()) {
                native_menu::open_project(app);
            } else if event.id().as_ref() == native_menu::OPEN_RECENT_PROJECT_ID {
                native_menu::open_recent_project(app);
            } else if event.id().as_ref() == native_menu::MINIMIZE_ID {
                if let Some(window) = app
                    .webview_windows()
                    .values()
                    .find(|w| w.is_focused().unwrap_or(false))
                {
                    let _ = window.minimize();
                }
            } else if event.id().as_ref() == native_menu::CLOSE_WINDOW_ID {
                if let Some(window) = app
                    .webview_windows()
                    .values()
                    .find(|w| w.is_focused().unwrap_or(false))
                {
                    let _ = window.close();
                }
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(event) = event {
                image_drop::on_drag(window, event);
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if window.label()=="main" {
                    *window.state::<WorkspaceWindows>().working.lock().unwrap()=Default::default();
                    window_state::forget(window);
                }
                window.state::<image_drop::ImageDrops>().forget(window.label());
                window.app_handle().state::<cli_actions::CliActions>().forget_window(window.label());
                session_menu::forget(window);
                link_menu::forget(window);
                project_extensions::forget(window);
            }
            if window.label() == settings_window::LABEL {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    settings_window::destroyed(window.app_handle());
                }
                // Settings is app-owned: native close must not run project teardown
                // or save its geometry under the welcome/project window's key.
                return;
            }
            if let tauri::WindowEvent::Focused(focused) = event {
                let app = window.app_handle();
                if app
                    .state::<popouts::Popouts>()
                    .on_focus(&working_set::focused(app,window.label()), *focused)
                {
                    if let Err(error) = popouts::hide_inactive(app) {
                        popouts::notify_error(app, error);
                    }
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(error) = popouts::reconcile_visibility(&app).await {
                            popouts::notify_error(&app, error);
                        }
                    });
                }
            }
            if window.label().starts_with("popout-") {
                match event {
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                        window_state::capture(window)
                    }
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let window = window.clone();
                        tauri::async_runtime::spawn(async move {
                            popouts::close_popout(window).await;
                        });
                    }
                    tauri::WindowEvent::Destroyed => {
                        window
                            .app_handle()
                            .state::<popouts::Popouts>()
                            .forget_window(window.label());
                        window_state::forget(window);
                    }
                    _ => {}
                }
                return;
            }
            if matches!(
                event,
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
            ) {
                window_state::capture(window);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label()=="main" {
                    use tauri::Emitter;
                    let _=window.emit_to(tauri::EventTarget::webview_window("main"),"nimrod-close-projects",false);
                    return;
                }
                window.app_handle().state::<antigravity::deletion::AntigravityDeletion>().forget(window.label());
                window.app_handle().state::<cli_actions::CliActions>().forget_window(window.label());
                window
                    .app_handle()
                    .state::<session_deletion::SessionDeletion>()
                    .cancel_owner(window.label());
                window
                    .app_handle()
                    .state::<popouts::Popouts>()
                    .retire(window.label());
                window_state::save(window);
                let window = window.clone();
                tauri::async_runtime::spawn(async move {
                    let app = window.app_handle();
                    app.state::<copilot::CopilotHost>()
                        .retire_window(window.label())
                        .await;
                    app.state::<claude::ClaudeHost>().0.retire_window(window.label()).await;
                    app.state::<codex::CodexHost>().retire_window(window.label()).await;
                    popouts::close_project(app, window.label()).await;
                    let store = app.state::<drafts::Drafts>().inner().clone();
                    if let Err(error) =
                        tauri::async_runtime::spawn_blocking(move || store.flush(None, false))
                            .await
                            .unwrap_or_else(|error| Err(error.to_string()))
                    {
                        eprintln!("Draft window flush: {error}");
                    }
                    let pi = app.state::<WorkspaceHost>();
                    let acp = app.state::<acp::AcpHost>();
                    let copilot = app.state::<copilot::CopilotHost>();
                    let codex = app.state::<codex::CodexHost>();
                    let claude = app.state::<claude::ClaudeHost>();
                    let (claude_result, pi_result, acp_result, copilot_result, codex_result) = tokio::join!(
                        claude.0.stop_window(window.label(), None, true),
                        pi.close_window(window.label()),
                        acp.stop_window(window.label(), None, true),
                        copilot.stop_window(window.label(), None, true),
                        codex.stop_window(window.label(), None, true),
                    );
                    if let Err(error) = codex_result { eprintln!("Nimrod Codex window shutdown: {error}"); }
                    if let Err(error) = claude_result { eprintln!("Nimrod Claude window shutdown: {error}"); }
                    if let Err(error) = pi_result {
                        eprintln!("Nimrod window shutdown: {error}");
                    }
                    if let Err(error) = acp_result {
                        eprintln!("Nimrod ACP window shutdown: {error}");
                    }
                    if let Err(error) = copilot_result {
                        eprintln!("Nimrod Copilot window shutdown: {error}");
                    }
                    let store = app.state::<drafts::Drafts>().inner().clone();
                    if let Err(error) =
                        tauri::async_runtime::spawn_blocking(move || store.flush(None, false))
                            .await
                            .unwrap_or_else(|error| Err(error.to_string()))
                    {
                        eprintln!("Final draft window flush: {error}");
                    }
                    if let Some(cwd) = app
                        .state::<WorkspaceWindows>()
                        .directories
                        .lock()
                        .unwrap()
                        .remove(window.label())
                    {
                        app.state::<project_preferences::ProjectPreferences>()
                            .forget(&cwd);
                    }
                    window_state::forget(&window);
                    let _ = window.destroy();
                });
            }
        })
        .build(context)
        .expect("Could not start Nimrod")
        .run(move |app, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::RunEvent::Exit) {
                primary.shutdown();
            }
            if matches!(event, tauri::RunEvent::Exit) { app.state::<cli_actions::CliActions>().shutdown(); }
            match event {
                tauri::RunEvent::ExitRequested { api, .. } => {
                    if !app.state::<ExitState>().ready.load(Ordering::SeqCst) {
                        api.prevent_exit();
                        request_exit(app);
                    }
                }
                tauri::RunEvent::Exit if !app.state::<ExitState>().ready.load(Ordering::SeqCst) => {
                    window_state::save_cached(app);
                    popouts::save_cached(app);
                }
                _ => {}
            }
        });
}
