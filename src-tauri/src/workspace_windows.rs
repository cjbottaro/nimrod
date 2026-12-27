//! Directory-to-window routing. Opening a workspace never launches Pi.
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};
use tauri::Manager;

#[derive(Default)]
pub struct WorkspaceWindows {
    pub working: Mutex<crate::working_set::WorkingSet>,
    pub admissions: crate::project_owner::Admissions,
    pub lifecycle: tokio::sync::Mutex<()>,
    pub publisher: Mutex<()>,
    pub close: crate::shell_close::Coordinator,
    pub directories: Mutex<HashMap<String, PathBuf>>,
    routing: Mutex<()>,
    next: AtomicUsize,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceOpened {
    pub cwd: PathBuf,
    pub current: bool,
}

#[tauri::command]
pub async fn window_workspace(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, WorkspaceWindows>,
) -> Result<Option<PathBuf>, String> {
    Ok(workspaces
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned())
}

/// Read app-managed history and native window membership without launching agents.
#[tauri::command]
pub async fn list_projects(app: tauri::AppHandle) -> Vec<ProjectEntry> {
    let snapshot = app.state::<crate::preferences::Preferences>().snapshot();
    let mut open: Vec<_> = app
        .state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .values()
        .cloned()
        .collect();
    let registry = app.state::<WorkspaceWindows>();
    let set = registry.working.lock().unwrap();
    if !set.parked {
        open.extend(
            set.entries
                .iter()
                .filter(|e| !e.suppressed)
                .map(|e| e.cwd.clone()),
        );
    }
    project_entries(snapshot.state.get("nimrod.workspaces.v1"), &open)
}

#[derive(serde::Serialize)]
pub struct ProjectEntry {
    cwd: String,
    open: bool,
}

fn project_entries(recent: Option<&serde_json::Value>, open: &[PathBuf]) -> Vec<ProjectEntry> {
    let mut paths: Vec<String> = recent
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .map(str::to_owned)
        .collect();
    let mut extra: Vec<_> = open
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    extra.sort();
    paths.extend(extra);
    let mut seen = std::collections::HashSet::new();
    paths
        .into_iter()
        .filter(|p| seen.insert(p.clone()))
        .map(|cwd| ProjectEntry {
            open: open.iter().any(|p| p == std::path::Path::new(&cwd)),
            cwd,
        })
        .collect()
}

#[tauri::command]
pub async fn open_project_directory(
    app: tauri::AppHandle,
    cwd: PathBuf,
) -> Result<WorkspaceOpened, String> {
    route_workspace(&app, None, cwd)
}

#[tauri::command]
pub async fn open_workspace(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    cwd: PathBuf,
) -> Result<WorkspaceOpened, String> {
    route_workspace(&app, Some(window.owner()), cwd)
}

/// Create exactly one initial window. Configured windows have `create: false`,
/// so a cold CLI launch never creates a welcome window alongside its workspace.
/// The workspace router registers the directory before mounting its frontend.
pub fn open_initial_window(
    app: &tauri::AppHandle,
    launch: Option<(PathBuf, Option<String>)>,
) -> Result<(), String> {
    if let Some((cwd, id)) = launch {
        route_launch(app, cwd, id)?;
    } else {
        open_main(app, None)?;
    }
    Ok(())
}

fn open_main(app: &tauri::AppHandle, cwd: Option<&std::path::Path>) -> Result<(), String> {
    let registry = app.state::<WorkspaceWindows>();
    {
        let snapshot = app.state::<crate::preferences::Preferences>().snapshot();
        let mut set = registry.working.lock().unwrap();
        let standalone = registry
            .directories
            .lock()
            .unwrap()
            .iter()
            .filter(|(label, _)| label.starts_with("workspace-"))
            .map(|(_, path)| path.clone())
            .collect();
        set.restore(&snapshot, &standalone);
        if let Some(path) = cwd {
            set.open(path)?;
            if let Some(welcome) = set.welcome.take() {
                crate::working_set::retire_welcome(app, welcome);
            }
        }
        set.changed();
    }
    crate::working_set::publish(app);
    if let Some(window) = app.get_webview_window("main") {
        crate::window_presentation::focus(app, &window)?;
        let owner = crate::working_set::focused(app, "main");
        if app
            .state::<crate::popouts::Popouts>()
            .on_focus(&owner, true)
        {
            crate::popouts::hide_inactive(app)?;
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = crate::popouts::reconcile_visibility(&app).await {
                    crate::popouts::notify_error(&app, error);
                }
            });
        }
        return Ok(());
    }
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .ok_or("Missing main window")?
        .clone();
    config.url = tauri::WebviewUrl::App("index.html?projects".into());
    config.title = registry.working.lock().unwrap().title();
    registry.working.lock().unwrap().issue();
    let builder = tauri::WebviewWindowBuilder::from_config(app, &config)
        .map_err(|e| e.to_string())?
        .on_page_load(|window, event| {
            if matches!(event.event(), tauri::webview::PageLoadEvent::Started)
                && event.url().query() == Some("projects")
            {
                window
                    .state::<WorkspaceWindows>()
                    .working
                    .lock()
                    .unwrap()
                    .issue();
            }
        });
    let (builder, restore) = crate::window_state::prepare_project(builder, app, None);
    let window = crate::window_presentation::prepare(builder, app, "main")
        .build()
        .map_err(|e| e.to_string())?;
    restore(&window);
    Ok(())
}

pub fn route_workspace(
    app: &tauri::AppHandle,
    source: Option<&str>,
    cwd: PathBuf,
) -> Result<WorkspaceOpened, String> {
    route(app, source, cwd, None)
}

pub fn route_launch(
    app: &tauri::AppHandle,
    cwd: PathBuf,
    desktop_app_id: Option<String>,
) -> Result<WorkspaceOpened, String> {
    route(app, None, cwd, desktop_app_id)
}

/// Serialize canonical-path ownership for forwarded and in-app opens.
fn route(
    app: &tauri::AppHandle,
    source: Option<&str>,
    cwd: PathBuf,
    desktop_app_id: Option<String>,
) -> Result<WorkspaceOpened, String> {
    #[cfg(not(target_os = "linux"))]
    let _ = desktop_app_id;
    if source.is_some_and(|label| {
        label != "main" && !label.starts_with("workspace-") && !label.starts_with("project-")
    }) {
        return Err("This auxiliary window cannot be rebound to a project".into());
    }
    let workspaces = app.state::<WorkspaceWindows>();
    let cwd = cwd
        .canonicalize()
        .map_err(|e| format!("Invalid project directory: {e}"))?;
    if !cwd.is_dir() {
        return Err("Project must be a directory".into());
    }
    if app
        .state::<crate::ExitState>()
        .closing
        .load(Ordering::SeqCst)
    {
        return Err("Nimrod is shutting down".into());
    }
    let _route = workspaces.routing.lock().unwrap();
    if let Err(error) = app
        .state::<crate::preferences::Preferences>()
        .remember_project(&cwd)
    {
        eprintln!("Remember project: {error}");
    }
    let existing = workspaces
        .directories
        .lock()
        .unwrap()
        .iter()
        .find(|(owner, path)| owner.starts_with("workspace-") && **path == cwd)
        .map(|(label, _)| label.clone());
    if let Some(label) = existing {
        let window = app
            .get_webview_window(&label)
            .ok_or("Standalone project is closing")?;
        #[cfg(target_os = "linux")]
        if let Some(id) = desktop_app_id {
            crate::linux_project_identity::install(&window, id).map_err(|e| e.to_string())?;
        }
        crate::window_presentation::focus(app, &window)?;
        return Ok(WorkspaceOpened {
            cwd,
            current: source == Some(label.as_str()),
        });
    }
    let shared = workspaces.working.lock().unwrap().owns(&cwd);
    if shared
        || desktop_app_id.is_none()
        || !app.state::<crate::window_state::WindowStates>().wayland
    {
        // Only an explicit welcome form submission adopts its runtime. A
        // forwarded launch must not inherit a pending creation or Resume.
        if let Some(owner) = source {
            let mut set = workspaces.working.lock().unwrap();
            if set.welcome.as_deref() == Some(owner) && !set.shutting_down && !shared {
                set.adopt(&cwd, owner)?;
                workspaces
                    .directories
                    .lock()
                    .unwrap()
                    .insert(owner.into(), cwd.clone());
                set.changed();
                drop(set);
                crate::working_set::publish(app);
                return Ok(WorkspaceOpened { cwd, current: true });
            }
        }
        open_main(app, Some(&cwd))?;
        return Ok(WorkspaceOpened {
            cwd,
            current: false,
        });
    }
    let label = format!(
        "workspace-{}",
        workspaces.next.fetch_add(1, Ordering::SeqCst)
    );
    workspaces
        .directories
        .lock()
        .unwrap()
        .insert(label.clone(), cwd.clone());
    let builder =
        tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App("index.html".into()));
    #[cfg(target_os = "linux")]
    let builder = if desktop_app_id.is_some() {
        builder.visible(false).focused(false)
    } else {
        builder
    };
    let builder = builder
        .inner_size(1100.0, 800.0)
        .min_inner_size(560.0, 420.0);
    let (builder, restore) = crate::window_state::prepare_project(builder, app, Some(&cwd));
    let result = crate::window_presentation::prepare(builder, app, &label)
        .title(format!("Nimrod — {}", cwd.display()))
        .build();
    let window = match result {
        Ok(window) => window,
        Err(e) => {
            workspaces.directories.lock().unwrap().remove(&label);
            return Err(e.to_string());
        }
    };
    #[cfg(target_os = "linux")]
    if let Some(id) = desktop_app_id {
        crate::linux_project_identity::install(&window, id).map_err(|error| error.to_string())?;
    }
    restore(&window);
    crate::window_presentation::focus(app, &window)?;
    Ok(WorkspaceOpened {
        cwd,
        current: false,
    })
}

#[tauri::command]
pub async fn inspect_workspace_session(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    path: PathBuf,
) -> Result<crate::sessions::SessionFile, String> {
    let cwd = app
        .state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or("Open a project first")?;
    tauri::async_runtime::spawn_blocking(move || crate::sessions::inspect(&path, &cwd))
        .await
        .map_err(|e| e.to_string())?
}

/// Exact Pi history check independent of a conversation token, including absence.
#[tauri::command]
pub async fn workspace_session_file_info(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    path: PathBuf,
    session_id: String,
) -> Result<crate::sessions::SessionFile, String> {
    let cwd = app
        .state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or("Open a project first")?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::sessions::reported_file(&path, &cwd, &session_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_workspace_sessions(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
) -> Result<crate::session_catalog::Catalog, String> {
    let cwd = app
        .state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or("Open a project first")?;
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let expand = |value: String| -> PathBuf {
        if value == "~" {
            home.clone()
        } else if let Some(rest) = value
            .strip_prefix("~/")
            .or_else(|| value.strip_prefix("~\\"))
        {
            home.join(rest)
        } else {
            let path = PathBuf::from(value);
            if path.is_absolute() {
                path
            } else {
                cwd.join(path)
            }
        }
    };
    // The child inherits these Pi environment variables. Custom session-dir is a
    // flat directory; default storage is grouped by Pi's encoded cwd.
    let dir = if let Some(custom) = std::env::var("PI_CODING_AGENT_SESSION_DIR")
        .ok()
        .filter(|s| !s.is_empty())
    {
        expand(custom)
    } else {
        let agent = std::env::var("PI_CODING_AGENT_DIR")
            .ok()
            .filter(|s| !s.is_empty())
            .map(expand)
            .unwrap_or_else(|| home.join(".pi/agent"));
        crate::session_catalog::project_dir(&agent.join("sessions"), &cwd)
    };
    tauri::async_runtime::spawn_blocking(move || crate::session_catalog::list(&dir, &cwd))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn projects_keep_recent_order_dedupe_and_use_native_membership() {
        let recent = serde_json::json!(["/b", 42, "/a", "/b"]);
        let open = vec![
            std::path::PathBuf::from("/a"),
            std::path::PathBuf::from("/c"),
        ];
        let entries = super::project_entries(Some(&recent), &open);
        assert_eq!(
            entries
                .iter()
                .map(|p| (p.cwd.as_str(), p.open))
                .collect::<Vec<_>>(),
            vec![("/b", false), ("/a", true), ("/c", true)]
        );
        assert_eq!(super::project_entries(None, &open).len(), 2);
    }
    #[test]
    fn startup_windows_are_created_only_by_explicit_routing() {
        let config: tauri::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(
            config.app.windows.iter().all(|window| !window.create),
            "Automatic windows would create a welcome window before CLI routing"
        );
        assert_eq!(
            config
                .app
                .windows
                .iter()
                .filter(|window| window.label == "main")
                .count(),
            1,
            "Normal app launches need exactly one welcome window configuration"
        );
    }
}
