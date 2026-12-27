//! Main-window membership is independent of recent history and hydrated runtimes.
use crate::{WorkspaceWindows, popouts::Popouts, preferences::Preferences};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager};

const KEY: &str = "nimrod.working-set.v1";
#[derive(Clone, Serialize)]
pub struct Entry {
    pub id: String,
    pub cwd: PathBuf,
    pub unavailable: bool,
    pub closing: bool,
}
#[derive(Default, Clone, Serialize)]
pub struct WorkingSet {
    pub entries: Vec<Entry>,
    pub selected: Option<String>,
    pub revision: u64,
    // A welcome form may explicitly create a session while opening its cwd.
    // Its initial harness barriers must belong to that same incarnation.
    pub welcome: Option<String>,
    #[serde(skip)]
    pub initialized: bool,
    #[serde(skip)]
    pub shutting_down: bool,
    #[serde(skip)]
    invalid_record: bool,
    pub error: Option<String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    directories: Vec<PathBuf>,
    selected: Option<PathBuf>,
}

impl WorkingSet {
    pub fn title(&self) -> String {
        self.entries
            .iter()
            .find(|entry| Some(&entry.id) == self.selected.as_ref())
            .map(|entry| format!("Nimrod — {}", entry.cwd.display()))
            .unwrap_or_else(|| "Nimrod".into())
    }
    fn saved(&self) -> Saved {
        Saved {
            directories: self.entries.iter().map(|e| e.cwd.clone()).collect(),
            selected: self
                .entries
                .iter()
                .find(|e| Some(&e.id) == self.selected.as_ref())
                .map(|e| e.cwd.clone()),
        }
    }
    fn insert(&mut self, cwd: PathBuf, unavailable: bool) -> String {
        if let Some(entry) = self.entries.iter_mut().find(|e| e.cwd == cwd) {
            entry.unavailable &= unavailable;
            return entry.id.clone();
        }
        let id = format!("project-{}", uuid::Uuid::new_v4());
        self.entries.push(Entry {
            id: id.clone(),
            cwd,
            unavailable,
            closing: false,
        });
        id
    }
    pub fn restore(
        &mut self,
        app: &tauri::AppHandle,
        standalone: &HashSet<PathBuf>,
    ) -> Result<(), String> {
        if self.initialized {
            return Ok(());
        }
        let snapshot = app.state::<Preferences>().snapshot();
        if crate::preferences::jsonc(&snapshot.text)
            .ok()
            .is_none_or(|v| v.get("projects.startup").and_then(|s| s.as_str()) != Some("fresh"))
            && let Some(raw) = snapshot.state.get(KEY)
        {
            match serde_json::from_value(raw.clone()) {
                Ok(saved) => self.restore_entries(saved, standalone),
                Err(_) => {
                    // A damaged bookmark list must not prevent opening an explicit
                    // directory, nor be overwritten by an empty startup projection.
                    self.invalid_record = true;
                    self.error = Some("Invalid saved project list. Open projects will not be saved until the state file is repaired and Nimrod restarted.".into());
                }
            }
        }
        self.initialized = true;
        Ok(())
    }
    fn restore_entries(&mut self, saved: Saved, standalone: &HashSet<PathBuf>) {
        for path in saved.directories.into_iter().filter(|p| p.is_absolute()) {
            let canonical = path.canonicalize().ok().filter(|p| p.is_dir());
            let missing = canonical.is_none();
            let cwd = canonical.unwrap_or_else(|| path.clone());
            if standalone.contains(&cwd) {
                continue;
            }
            let id = self.insert(cwd, missing);
            if !missing && (self.selected.is_none() || saved.selected.as_ref() == Some(&path)) {
                self.selected = Some(id);
            }
        }
    }
    pub fn open(&mut self, path: &Path) -> Result<(), String> {
        if self.shutting_down || self.entries.iter().any(|e| e.cwd == path && e.closing) {
            return Err("Project is closing".into());
        }
        self.selected = Some(self.insert(path.into(), false));
        Ok(())
    }
    pub fn remove(&mut self, id: &str) {
        if let Some(i) = self.entries.iter().position(|e| e.id == id) {
            self.entries.remove(i);
            if self.selected.as_deref() == Some(id) {
                self.selected = self
                    .entries
                    .iter()
                    .skip(i)
                    .chain(self.entries[..i].iter().rev())
                    .find(|e| !e.closing && !e.unavailable)
                    .map(|e| e.id.clone());
            }
        }
    }
    pub fn publish(&mut self, app: &tauri::AppHandle) {
        if self.selected.is_none() && self.welcome.is_none() {
            self.welcome = Some(format!("project-{}", uuid::Uuid::new_v4()));
        } else if self.selected.is_some() {
            self.welcome = None;
        }
        self.revision += 1;
        if let Some(window) = app.get_webview_window("main") {
            let title = self.title();
            let _ = window.set_title(&title);
        }
        let record = serde_json::json!(self.saved());
        if !self.invalid_record {
            self.error = app
                .state::<Preferences>()
                .update_state([(KEY.into(), record)].into_iter().collect())
                .err();
        }
        let _ = app.emit_to(
            tauri::EventTarget::webview_window("main"),
            "nimrod-working-set",
            &*self,
        );
    }
}

pub fn focused(app: &tauri::AppHandle, label: &str) -> String {
    if label == "main"
        && let Some(id) = app
            .state::<WorkspaceWindows>()
            .working
            .lock()
            .unwrap()
            .selected
            .clone()
    {
        return id;
    }
    label.to_owned()
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    Snapshot,
    Select { id: String },
    Move { id: String, before: Option<String> },
    Mount { id: String },
    Close { id: String },
    Finish { revision: u64, quit: bool },
}

#[tauri::command]
pub async fn working_set(
    app: tauri::AppHandle,
    window: tauri::Window,
    change: Change,
) -> Result<WorkingSet, String> {
    if window.label() != "main" {
        return Err("Not the main window".into());
    }
    let registry = app.state::<WorkspaceWindows>();
    let mut stopping = Vec::new();
    let mut finish = None;
    {
        let mut set = registry.working.lock().unwrap();
        if matches!(change, Change::Snapshot) {
            return Ok(set.clone());
        }
        if set.shutting_down {
            return Err("Window is closing".into());
        }
        match change {
            Change::Snapshot => unreachable!(),
            Change::Mount { id } => {
                let entry = set
                    .entries
                    .iter()
                    .find(|e| e.id == id && !e.unavailable && !e.closing)
                    .ok_or("Project is unavailable")?;
                registry
                    .directories
                    .lock()
                    .unwrap()
                    .insert(id, entry.cwd.clone());
                return Ok(set.clone());
            }
            Change::Select { id } => {
                let entry = set
                    .entries
                    .iter()
                    .find(|e| e.id == id && !e.closing && !e.unavailable)
                    .ok_or("Project is unavailable")?;
                set.selected = Some(entry.id.clone());
            }
            Change::Move { id, before } => {
                if before.as_ref() == Some(&id) {
                    return Ok(set.clone());
                }
                let from = set
                    .entries
                    .iter()
                    .position(|e| e.id == id)
                    .ok_or("Project is closed")?;
                let to = match before {
                    Some(target) => set
                        .entries
                        .iter()
                        .position(|e| e.id == target)
                        .ok_or("Project is closed")?,
                    None => set.entries.len(),
                };
                let entry = set.entries.remove(from);
                set.entries
                    .insert(if from < to { to - 1 } else { to }, entry);
            }
            Change::Close { id } => {
                let entry = set
                    .entries
                    .iter_mut()
                    .find(|e| e.id == id && !e.closing)
                    .ok_or("Project already closing")?;
                entry.closing = true;
                stopping.push(id);
            }
            Change::Finish { revision, quit } => {
                if revision != set.revision || set.entries.iter().any(|e| e.closing) {
                    return Err("Projects changed while closing. Please try again.".into());
                }
                set.shutting_down = true;
                stopping.extend(set.entries.iter().map(|e| e.id.clone()));
                finish = Some(quit);
            }
        }
        set.publish(&app);
    }
    let mut stopped = Vec::new();
    for id in stopping {
        let result = stop(&app, &id).await;
        let mut set = registry.working.lock().unwrap();
        if let Err(error) = result {
            set.shutting_down = false;
            // A partially completed window teardown cannot reuse retired
            // handles. Restore successful stops as disconnected memberships.
            for retired in &stopped {
                if let Some(entry) = set.entries.iter_mut().find(|e| &e.id == retired) {
                    let next = format!("project-{}", uuid::Uuid::new_v4());
                    entry.id.clone_from(&next);
                    if set.selected.as_ref() == Some(retired) {
                        set.selected = Some(next);
                    }
                }
            }
            if let Some(entry) = set.entries.iter_mut().find(|e| e.id == id) {
                entry.closing = false;
            }
            set.publish(&app);
            return Err(error);
        }
        if finish.is_none() {
            set.remove(&id);
            set.publish(&app);
        } else {
            stopped.push(id);
        }
    }
    let snapshot = registry.working.lock().unwrap().clone();
    if let Some(quit) = finish {
        crate::window_state::save(&window);
        if quit {
            crate::request_exit(&app);
        } else {
            window.destroy().map_err(|e| e.to_string())?;
        }
    } else if window.is_focused().unwrap_or(false)
        && let Some(id) = &snapshot.selected
    {
        app.state::<Popouts>().on_focus(id, true);
        crate::popouts::reconcile_visibility(&app).await?;
    }
    Ok(snapshot)
}

/// Destruction can bypass CloseRequested on renderer failure. Only sweep
/// owners of this main-window lifetime, never standalone labels.
pub fn destroyed(app: &tauri::AppHandle) {
    let set = std::mem::take(&mut *app.state::<WorkspaceWindows>().working.lock().unwrap());
    if set.shutting_down {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for entry in set.entries {
            if let Err(error) = stop(&app, &entry.id).await {
                eprintln!("Project shutdown: {error}");
            }
        }
    });
}

async fn stop(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    let windows = app.state::<WorkspaceWindows>();
    let Some(cwd) = windows.directories.lock().unwrap().get(id).cloned() else {
        return Ok(());
    };
    app.state::<crate::image_drop::ImageDrops>().forget(id);
    app.state::<crate::cli_actions::CliActions>()
        .forget_window(id);
    app.state::<crate::session_deletion::SessionDeletion>()
        .cancel_owner(id);
    app.state::<crate::antigravity::deletion::AntigravityDeletion>()
        .forget(id);
    app.state::<Popouts>().retire(id);
    crate::project_extensions::forget_owner(app, id);
    let pi = app.state::<crate::WorkspaceHost>();
    let acp = app.state::<crate::acp::AcpHost>();
    let copilot = app.state::<crate::copilot::CopilotHost>();
    let claude = app.state::<crate::claude::ClaudeHost>();
    let codex = app.state::<crate::codex::CodexHost>();
    let (a, b, c, d, e) = tokio::join!(
        pi.close_window(id),
        acp.stop_window(id, None, true),
        copilot.stop_window(id, None, true),
        claude.0.stop_window(id, None, true),
        codex.stop_window(id, None, true)
    );
    a?;
    b?;
    c?;
    d?;
    e?;
    crate::popouts::close_project(app, id).await;
    app.state::<crate::drafts::Drafts>()
        .flush(cwd.to_str(), false)?;
    windows.directories.lock().unwrap().remove(id);
    app.state::<crate::project_preferences::ProjectPreferences>()
        .forget(&cwd);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_never_moves_an_owner_and_reopening_rekeys_it() {
        let mut set = WorkingSet::default();
        for path in ["/a", "/b", "/c", "/b"] {
            set.open(Path::new(path)).unwrap();
        }
        let b = set.selected.clone().unwrap();
        assert_eq!(
            set.saved().directories,
            ["/a", "/b", "/c"].map(PathBuf::from)
        );
        assert_eq!(set.entries[1].id, b);
        set.entries[1].closing = true;
        assert!(set.open(Path::new("/b")).is_err());
        set.remove(&b);
        assert_eq!(set.selected.as_ref(), Some(&set.entries[1].id));
        set.open(Path::new("/b")).unwrap();
        assert_ne!(set.selected, Some(b));
        let record = serde_json::to_string(&set.saved()).unwrap();
        assert!(!record.contains("project-"));
        assert!(!record.contains("closing"));
    }
    #[test]
    fn restore_skips_standalone_and_keeps_unavailable_paths_without_selecting_them() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        let other = dir.join("standalone");
        std::fs::create_dir(&other).unwrap();
        let missing = dir.join("missing");
        let mut set = WorkingSet::default();
        set.restore_entries(
            Saved {
                directories: vec![missing.clone(), other.clone(), dir.clone(), dir.join(".")],
                selected: Some(other.clone()),
            },
            &HashSet::from([other]),
        );
        assert_eq!(set.saved().directories, vec![missing, dir.clone()]);
        assert_eq!(set.saved().selected, Some(dir));
        assert!(set.entries[0].unavailable);
    }
}
