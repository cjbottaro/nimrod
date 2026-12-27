//! Window-scoped, single-use reads authorized only by native file-drop events.
use std::{collections::HashMap, path::PathBuf, sync::Mutex, time::Instant};
use tauri::{DragDropEvent, Emitter, EventTarget, Manager};

const MAX_FILES: usize = 8;
const EVENT: &str = "nimrod-image-drop";

#[derive(Default)]
pub struct ImageDrops(Mutex<HashMap<String, Grant>>);

struct Grant {
    token: uuid::Uuid,
    files: Vec<Option<PathBuf>>,
    created: Instant,
}

impl ImageDrops {
    pub fn forget(&self, label: &str) {
        self.0.lock().unwrap().remove(label);
    }

    fn take(&self, label: &str, token: uuid::Uuid, index: usize) -> Option<PathBuf> {
        let mut grants = self.0.lock().unwrap();
        let grant = grants.get_mut(label)?;
        if grant.created.elapsed().as_secs() >= 60 || grant.token != token {
            return None;
        }
        let path = grant.files.get_mut(index)?.take()?;
        if grant.files.iter().all(Option::is_none) {
            grants.remove(label);
        }
        Some(path)
    }
}

pub fn on_drag(window: &tauri::Window, event: &DragDropEvent) {
    let owner = crate::working_set::focused(window.app_handle(), window.label());
    if !window
        .state::<crate::workspace_windows::WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .contains_key(&owner)
    {
        return;
    }
    // GTK and AppKit's Wry handlers report native logical coordinates even
    // though Tauri wraps them as PhysicalPosition. Windows reports pixels.
    let scale = if cfg!(target_os = "windows") {
        window.scale_factor().unwrap_or(1.0)
    } else {
        1.0
    };
    let point = |position: &tauri::PhysicalPosition<f64>| serde_json::json!({ "x": position.x / scale, "y": position.y / scale });
    let payload = match event {
        DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } => {
            serde_json::json!({ "position": point(position) })
        }
        DragDropEvent::Drop { paths, position } => {
            let token = uuid::Uuid::new_v4();
            let names: Vec<String> = paths
                .iter()
                .take(MAX_FILES)
                .map(|path| {
                    path.file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_else(|| "Dropped image".into())
                })
                .collect();
            window.state::<ImageDrops>().0.lock().unwrap().insert(
                owner.clone(),
                Grant {
                    token,
                    files: paths.iter().take(MAX_FILES).cloned().map(Some).collect(),
                    created: Instant::now(),
                },
            );
            serde_json::json!({ "position": point(position), "batch": {
                "token": token.to_string(), "names": names, "truncated": paths.len() > MAX_FILES
            } })
        }
        DragDropEvent::Leave => serde_json::json!({}),
        _ => return,
    };
    let _ = window.emit_to(
        EventTarget::webview_window(window.label()),
        EVENT,
        crate::project_owner::payload(&owner, payload),
    );
}

#[tauri::command]
pub async fn read_dropped_image(
    window: crate::project_owner::ProjectWindow,
    drops: tauri::State<'_, ImageDrops>,
    token: String,
    index: usize,
) -> Result<tauri::ipc::Response, &'static str> {
    let token = uuid::Uuid::parse_str(&token).map_err(|_| "Image drop is no longer available.")?;
    let path = drops
        .take(window.owner(), token, index)
        .ok_or("Image drop is no longer available.")?;
    let _permit = crate::tool_image_preview::READS
        .acquire()
        .await
        .map_err(|_| "Image drop is unavailable.")?;
    tauri::async_runtime::spawn_blocking(move || crate::tool_image_preview::read_image(&path))
        .await
        .ok()
        .flatten()
        .map(tauri::ipc::Response::new)
        .ok_or("Could not read this file as a PNG, JPEG, WebP or GIF image (32 MiB input limit).")
}
