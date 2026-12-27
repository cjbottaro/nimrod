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
    pub failed: bool,
}
#[derive(Default, Clone, Serialize)]
pub struct WorkingSet {
    pub entries: Vec<Entry>,
    pub selected: Option<String>,
    pub revision: u64,
    pub launch: u64,
    #[serde(skip)]
    pub epoch: Option<String>,
    // Standalone-first suppresses membership in this window, never deletes
    // the corresponding bookmark. Restore the original slot on serialization.
    #[serde(skip)]
    suppressed: Vec<(usize, PathBuf)>,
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
        let mut directories: Vec<_> = self.entries.iter().map(|e| e.cwd.clone()).collect();
        for (position, path) in &self.suppressed {
            directories.insert((*position).min(directories.len()), path.clone());
        }
        Saved {
            directories,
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
            failed: false,
        });
        id
    }
    pub fn restore(
        &mut self,
        snapshot: &crate::preferences::Snapshot,
        standalone: &HashSet<PathBuf>,
    ) {
        if self.initialized {
            return;
        }
        if crate::preferences::jsonc(&snapshot.text)
            .ok()
            .is_none_or(|v| v.get("projects.startup").and_then(|s| s.as_str()) != Some("fresh"))
            && let Some(raw) = snapshot.state.get(KEY)
        {
            match serde_json::from_value(raw.clone()) {
                Ok(saved) => self.restore_entries(saved, standalone),
                Err(_) => {
                    self.invalid_record = true;
                    self.error=Some("Invalid saved project list. Repair the state file before saving project changes.".into());
                }
            }
        }
        self.initialized = true;
    }
    fn restore_entries(&mut self, saved: Saved, standalone: &HashSet<PathBuf>) {
        // These paths were canonical when saved. Do not touch every old mount
        // synchronously on startup. Revalidate before issuing a live owner.
        let mut seen = HashSet::new();
        for (index, path) in saved
            .directories
            .into_iter()
            .filter(|p| p.is_absolute() && seen.insert(p.clone()))
            .enumerate()
        {
            if standalone.contains(&path) {
                self.suppressed.push((index, path));
                continue;
            }
            let preferred = saved.selected.as_ref() == Some(&path);
            let id = self.insert(path, false);
            if self.selected.is_none() || preferred {
                self.selected = Some(id);
            }
        }
    }
    pub fn open(&mut self, path: &Path) -> Result<(), String> {
        if self.shutting_down
            || self
                .entries
                .iter()
                .any(|e| e.cwd == path && (e.closing || e.failed))
        {
            return Err("Project is retiring. Finish closing it before reopening.".into());
        }
        let previous = self
            .suppressed
            .iter()
            .position(|(_, p)| p == path)
            .map(|i| self.suppressed.remove(i).0);
        self.selected = Some(self.insert(path.into(), false));
        if let Some(slot) = previous {
            let entry = self.entries.pop().unwrap();
            self.entries.insert(slot.min(self.entries.len()), entry);
        }
        self.launch += 1;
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
    pub fn changed(&mut self) {
        if self.selected.is_none() && self.welcome.is_none() {
            self.welcome = Some(format!("project-{}", uuid::Uuid::new_v4()));
        } else if self.selected.is_some() {
            self.welcome = None;
        }
        self.revision += 1;
    }
    fn retire_result(&mut self, id: &str, ok: bool, remove: bool) {
        if ok && remove {
            self.remove(id);
            return;
        }
        if let Some(entry) = self.entries.iter_mut().find(|e| e.id == id) {
            entry.closing = false;
            entry.failed = !ok;
            if ok {
                entry.id = format!("project-{}", uuid::Uuid::new_v4());
                if self.selected.as_deref() == Some(id) {
                    self.selected = Some(entry.id.clone());
                }
            }
        }
        if self.welcome.as_deref() == Some(id) {
            self.welcome = None;
        }
    }
}

/// The publisher serializes persistence, but no directory or working-set lock
/// is held across I/O or native presentation. Re-read after acquiring the writer.
pub fn publish(app: &tauri::AppHandle) -> WorkingSet {
    let registry = app.state::<WorkspaceWindows>();
    let _writer = registry.publisher.lock().unwrap();
    let mut next = registry.working.lock().unwrap().clone();
    if !next.invalid_record {
        next.error = app
            .state::<Preferences>()
            .update_state(
                [(KEY.into(), serde_json::json!(next.saved()))]
                    .into_iter()
                    .collect(),
            )
            .err();
        let mut set = registry.working.lock().unwrap();
        if set.revision == next.revision {
            set.error.clone_from(&next.error);
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&next.title());
    }
    let _ = app.emit_to(
        tauri::EventTarget::webview_window("main"),
        "nimrod-working-set",
        &next,
    );
    next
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
    Ack {
        id: String,
        done: bool,
    },
    Select {
        id: String,
        launch: u64,
    },
    Move {
        id: String,
        before: Option<String>,
    },
    Mount {
        id: String,
    },
    Retry {
        id: String,
    },
    Close {
        ids: Vec<String>,
        revision: u64,
    },
    Finish {
        revision: u64,
        quit: bool,
        intent: Option<String>,
        discard: bool,
    },
}

fn check_epoch(set: &WorkingSet, epoch: &str) -> Result<(), String> {
    if set.epoch.as_deref() != Some(epoch) || set.shutting_down {
        Err("Window was replaced or is closing".into())
    } else {
        Ok(())
    }
}
async fn mount(app: &tauri::AppHandle, id: &str, epoch: &str) -> Result<WorkingSet, String> {
    let registry = app.state::<WorkspaceWindows>();
    let cwd = {
        let set = registry.working.lock().unwrap();
        check_epoch(&set, epoch)?;
        if set.welcome.as_deref() == Some(id) {
            registry.admissions.mount(id);
            return Ok(set.clone());
        }
        set.entries
            .iter()
            .find(|e| e.id == id && !e.failed && !e.closing)
            .ok_or("Project is unavailable")?
            .cwd
            .clone()
    };
    let path = cwd.clone();
    let valid = tauri::async_runtime::spawn_blocking(move || {
        path.is_dir() && path.canonicalize().is_ok_and(|p| p == path)
    })
    .await
    .map_err(|e| e.to_string())?;
    let mut set = registry.working.lock().unwrap();
    check_epoch(&set, epoch)?;
    let entry = set
        .entries
        .iter_mut()
        .find(|e| e.id == id && !e.failed && !e.closing)
        .ok_or("Project is unavailable")?;
    if !valid {
        entry.unavailable = true;
        set.changed();
        let _ = app.emit_to(
            tauri::EventTarget::webview_window("main"),
            "nimrod-working-set",
            &*set,
        );
        return Err(
            "Project directory is missing or has changed. Retry or close the project.".into(),
        );
    }
    entry.unavailable = false;
    registry.directories.lock().unwrap().insert(id.into(), cwd);
    registry.admissions.mount(id);
    Ok(set.clone())
}

#[tauri::command]
pub async fn working_set(
    app: tauri::AppHandle,
    window: tauri::Window,
    epoch: String,
    change: Change,
) -> Result<WorkingSet, String> {
    if window.label() != "main" || epoch.is_empty() {
        return Err("Not the main window".into());
    }
    let registry = app.state::<WorkspaceWindows>();
    if let Change::Mount { id } = change {
        return mount(&app, &id, &epoch).await;
    }
    if let Change::Ack { id, done } = change {
        let set = registry.working.lock().unwrap();
        check_epoch(&set, &epoch)?;
        if !registry.close.acknowledge(&id, done) {
            return Err("Close request has expired".into());
        }
        return Ok(set.clone());
    }
    let _operation = registry.lifecycle.lock().await;
    if matches!(change, Change::Snapshot) {
        let replace = {
            let mut set = registry.working.lock().unwrap();
            if set.shutting_down {
                return Err("Window is closing".into());
            }
            if set.epoch.as_deref() == Some(&epoch) {
                return Ok(set.clone());
            }
            let replace = set.epoch.take().is_some() || !registry.admissions.owners().is_empty();
            set.epoch = None;
            replace
        };
        if replace {
            drain_document(&app).await;
        }
        let snapshot = {
            let mut set = registry.working.lock().unwrap();
            set.epoch = Some(epoch);
            set.changed();
            set.clone()
        };
        registry.close.deliver(&app);
        return Ok(snapshot);
    }
    let mut ids = Vec::new();
    let mut finish = None;
    let mut remove = false;
    {
        let mut set = registry.working.lock().unwrap();
        check_epoch(&set, &epoch)?;
        match change {
            Change::Snapshot | Change::Ack { .. } | Change::Mount { .. } => unreachable!(),
            Change::Select { id, launch } => {
                if launch != set.launch {
                    return Ok(set.clone());
                }
                if !set.entries.iter().any(|e| e.id == id && !e.closing) {
                    return Err("Project closed".into());
                }
                set.selected = Some(id);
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

            Change::Retry { id } => {
                let entry = set
                    .entries
                    .iter_mut()
                    .find(|e| e.id == id && !e.closing)
                    .ok_or("Project closed")?;
                entry.closing = true;
                entry.unavailable = false;
                ids.push(id);
            }
            Change::Close {
                ids: targets,
                revision,
            } => {
                if set.revision != revision
                    || targets.is_empty()
                    || targets
                        .iter()
                        .any(|id| !set.entries.iter().any(|e| e.id == *id && !e.closing))
                {
                    return Err("Projects changed. Please review again.".into());
                }
                for entry in &mut set.entries {
                    if targets.contains(&entry.id) {
                        entry.closing = true;
                        ids.push(entry.id.clone());
                    }
                }
                remove = true;
            }
            Change::Finish {
                revision,
                quit,
                intent,
                discard,
            } => {
                if revision != set.revision || set.entries.iter().any(|e| e.closing) {
                    return Err("Projects changed. Please review again.".into());
                }
                if let Some(id) = intent {
                    if !registry.close.accepts(&id, quit) {
                        return Err("Close request expired".into());
                    }
                } else if quit || !set.entries.is_empty() {
                    return Err("Window close requires a native request".into());
                }
                set.shutting_down = true;
                ids = registry.admissions.owners();
                finish = Some((quit, discard));
            }
        }
        set.changed();
    }
    let next = publish(&app);
    if let Some((quit, discard)) = finish {
        if !discard && let Some(error) = next.error {
            registry.working.lock().unwrap().shutting_down = false;
            return Err(format!("Working set was not saved: {error}"));
        }
        // Quit has its own terminal best-effort shutdown, independent of a
        // project supervisor retaining an uncertain reservation.
        if quit {
            for id in &ids {
                registry.admissions.retire(id);
                crate::project_extensions::forget_owner(&app, id);
            }
            crate::commit_exit(&app);
            return Ok(next);
        }
    }
    let mut failures = Vec::new();
    for id in &ids {
        registry.admissions.retire(id);
    }
    for id in &ids {
        let result = stop(&app, id).await;
        registry
            .working
            .lock()
            .unwrap()
            .retire_result(id, result.is_ok(), remove);
        if let Err(error) = result {
            failures.push(error);
        }
    }
    if !ids.is_empty() {
        let mut set = registry.working.lock().unwrap();
        if !failures.is_empty() {
            set.shutting_down = false;
        }
        set.changed();
    }
    let snapshot = if ids.is_empty() { next } else { publish(&app) };
    if !failures.is_empty() {
        return Err(format!(
            "Project retirement failed. Retry close or quit Nimrod. {}",
            failures.join("; ")
        ));
    }
    if finish.is_some() {
        crate::window_state::save(&window);
        if let Err(error) = window.destroy() {
            registry.working.lock().unwrap().shutting_down = false;
            return Err(error.to_string());
        }
    } else if window.is_focused().unwrap_or(false)
        && let Some(id) = &snapshot.selected
    {
        app.state::<Popouts>().on_focus(id, true);
        crate::popouts::reconcile_visibility(&app).await?;
    }
    Ok(snapshot)
}

async fn drain_document(app: &tauri::AppHandle) {
    let registry = app.state::<WorkspaceWindows>();
    let ids = registry.admissions.owners();
    for id in &ids {
        registry.admissions.retire(id);
    }
    for id in ids {
        let result = stop(app, &id).await;
        let mut set = registry.working.lock().unwrap();
        set.retire_result(&id, result.is_ok(), false);
        if let Err(error) = result {
            eprintln!("Retiring project: {error}");
        }
    }
}

pub fn destroyed(app: &tauri::AppHandle) {
    let registry = app.state::<WorkspaceWindows>();
    registry.close.reset();
    {
        let mut set = registry.working.lock().unwrap();
        set.epoch = None;
        set.shutting_down = false;
        // Preserve warm membership and reserve cwd even on unexpected loss.
        for id in registry.admissions.owners() {
            registry.admissions.retire(&id);
            if let Some(entry) = set.entries.iter_mut().find(|e| e.id == id) {
                entry.closing = true;
            }
        }
        set.changed();
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let registry = app.state::<WorkspaceWindows>();
        let _lock = registry.lifecycle.lock().await;
        if registry.working.lock().unwrap().epoch.is_none() {
            drain_document(&app).await;
            registry.working.lock().unwrap().changed();
        }
    });
}

async fn stop(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    let windows = app.state::<WorkspaceWindows>();
    let Some(gate) = windows.admissions.retire(id) else {
        return Ok(());
    };
    let cwd = windows.directories.lock().unwrap().get(id).cloned();
    app.state::<crate::image_drop::ImageDrops>().forget(id);
    app.state::<crate::cli_actions::CliActions>()
        .forget_window(id);
    app.state::<crate::session_deletion::SessionDeletion>()
        .cancel_owner(id);
    app.state::<crate::antigravity::deletion::AntigravityDeletion>()
        .forget(id);
    app.state::<Popouts>().retire(id);
    crate::project_extensions::forget_owner(app, id);
    gate.drain().await?;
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
    if let Some(cwd) = cwd {
        app.state::<crate::drafts::Drafts>()
            .flush(cwd.to_str(), false)?;
        windows.directories.lock().unwrap().remove(id);
        app.state::<crate::project_preferences::ProjectPreferences>()
            .forget(&cwd);
    }
    pi.release_owner(id).await;
    acp.release_owner(id).await;
    copilot.release_owner(id).await;
    claude.0.release_owner(id).await;
    codex.release_owner(id).await;
    app.state::<Popouts>().release_owner(id);
    app.state::<crate::cli_actions::CliActions>()
        .release_owner(id);
    windows.admissions.release(id);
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
    fn restore_preserves_suppressed_slots_and_defers_directory_probes() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        let other = dir.join("standalone");
        std::fs::create_dir(&other).unwrap();
        let missing = dir.join("missing");
        let mut set = WorkingSet::default();
        set.restore_entries(
            Saved {
                directories: vec![missing.clone(), other.clone(), dir.clone(), dir.join(".")],
                selected: Some(dir.clone()),
            },
            &HashSet::from([other.clone()]),
        );
        assert_eq!(set.saved().directories, vec![missing, other, dir.clone()]);
        assert_eq!(set.saved().selected, Some(dir));
        assert_eq!(set.entries.len(), 2);
    }

    #[test]
    fn failed_retirement_reserves_cwd_until_success() {
        let mut set = WorkingSet::default();
        let path = Path::new("/a");
        set.open(path).unwrap();
        let id = set.selected.clone().unwrap();
        set.retire_result(&id, false, false);
        assert!(set.open(path).is_err());
        assert!(set.entries[0].failed);
        set.retire_result(&id, true, false);
        assert_ne!(set.selected, Some(id));
        assert!(!set.entries[0].failed);
    }
}
