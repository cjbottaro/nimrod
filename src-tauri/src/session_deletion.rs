//! App-wide, Pi-specific file deletion with owner-scoped confirmation and writer barriers.
use crate::{
    preferences::Preferences,
    session_files::{self, DeleteResult, ReviewSession},
    workspace_windows::WorkspaceWindows,
    workspaces::WorkspaceHost,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{Emitter, Manager};
use tokio::sync::{Mutex as AsyncMutex, Notify};

const EVENT: &str = "nimrod-session-deletion";
const QUARANTINE: &str = "nimrod.deletion.quarantine.v1";
const DELETED: &str = "nimrod.deletion.deleted.v1";
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletionEvent {
    pub id: String,
    pub phase: String,
    pub files: Vec<PathBuf>,
    pub results: Vec<DeleteResult>,
    pub message: Option<String>,
    pub pending: bool,
    pub tree: Option<Vec<ReviewSession>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_count: Option<usize>,
}
#[derive(Clone, Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionReport {
    pub file: PathBuf,
    pub token: Option<String>,
    pub title: String,
    pub busy: bool,
    pub has_draft: bool,
}
#[derive(Default)]
struct Round {
    id: String,
    participants: HashSet<String>,
    reports: HashMap<String, Vec<SessionReport>>,
}
struct ReviewRound {
    id: String,
    owner: String,
    answer: Option<bool>,
}
#[derive(Default)]
pub struct SessionDeletion {
    running: AtomicBool,
    transition: Mutex<()>,
    completed: tokio::sync::Notify,
    closing: AtomicBool,
    cancelled: AtomicBool,
    owner: Mutex<String>,
    state_invalid: AtomicBool,
    files: Mutex<Vec<PathBuf>>,
    quarantine: Mutex<HashSet<PathBuf>>,
    round: AsyncMutex<Round>,
    review: Mutex<Option<ReviewRound>>,
    deleted: Mutex<HashSet<PathBuf>>,
    notified: Notify,
}
#[derive(Serialize)]
pub struct DeletionSnapshot {
    pub pending: bool,
    pub quarantine: Vec<PathBuf>,
    pub files: Vec<PathBuf>,
    pub error: Option<String>,
    pub deleted: Vec<PathBuf>,
}
impl SessionDeletion {
    pub fn new(preferences: &Preferences) -> Self {
        let snapshot = preferences.snapshot();
        let parsed: Result<Vec<PathBuf>, _> =
            serde_json::from_value(snapshot.state.get(QUARANTINE).cloned().unwrap_or(json!([])));
        let invalid =
            snapshot.error.as_ref().is_some_and(|error| {
                error.starts_with(&format!("{}:", snapshot.state_path.display()))
            }) || !parsed
                .as_ref()
                .is_ok_and(|files| files.iter().all(|file| file.is_absolute()));
        let deleted: Result<Vec<PathBuf>, _> =
            serde_json::from_value(snapshot.state.get(DELETED).cloned().unwrap_or(json!([])));
        let invalid = invalid
            || !deleted
                .as_ref()
                .is_ok_and(|files| files.iter().all(|file| file.is_absolute()));
        Self {
            deleted: Mutex::new(deleted.unwrap_or_default().into_iter().collect()),
            quarantine: Mutex::new(parsed.unwrap_or_default().into_iter().collect()),
            running: AtomicBool::new(invalid),
            state_invalid: AtomicBool::new(invalid),
            ..Default::default()
        }
    }
    fn begin(&self) -> Result<(), String> {
        let _transition = self.transition.lock().unwrap();
        if self.closing.load(Ordering::SeqCst) {
            return Err("Nimrod is shutting down".into());
        }
        if self.running.swap(true, Ordering::SeqCst) {
            Err("Another deletion is pending".into())
        } else {
            Ok(())
        }
    }
    fn publish_completion(&self, publish: impl FnOnce()) {
        let _transition = self.transition.lock().unwrap();
        self.running.store(false, Ordering::SeqCst);
        publish();
        self.completed.notify_waiters();
    }
    pub fn blocked(&self, file: &Path) -> bool {
        self.state_invalid.load(Ordering::SeqCst) || self.quarantine.lock().unwrap().contains(file)
    }
    pub fn removed(&self, file: &Path) -> bool {
        self.deleted.lock().unwrap().contains(file)
    }
    pub fn notes_blocked(&self, file: &Path) -> bool {
        self.removed(file)
            || self.blocked(file)
            || self.running.load(Ordering::SeqCst)
                && self.files.lock().unwrap().iter().any(|path| path == file)
    }
    pub fn snapshot(&self) -> DeletionSnapshot {
        // Do not hold quarantine while taking files: recovery checks the active
        // file set before updating quarantine and uses the opposite order.
        let files = self.files.lock().unwrap().clone();
        DeletionSnapshot {
            pending: self.running.load(Ordering::SeqCst) && !self.state_invalid.load(Ordering::SeqCst),
            quarantine: self.quarantine.lock().unwrap().iter().cloned().collect(),
            files,
            deleted: self.deleted.lock().unwrap().iter().cloned().collect(),
            error: self.state_invalid.load(Ordering::SeqCst).then(|| "Deletion state cannot be verified. Saved-session resumes remain blocked; resolve the error and restart Nimrod.".into()),
        }
    }
    fn remember(&self, app: &tauri::AppHandle, files: &[PathBuf]) -> Result<(), String> {
        let mut quarantine = self.quarantine.lock().unwrap();
        let mut updated = quarantine.clone();
        updated.extend(files.iter().cloned());
        app.state::<Preferences>()
            .update_state([(QUARANTINE.into(), json!(updated))].into_iter().collect())?;
        *quarantine = updated;
        Ok(())
    }
    pub async fn shutdown(&self) {
        // Cancellation stops a review, not an irreversible file removal.
        // Keep the app alive through draft/reference/bookkeeping reconciliation.
        let wait = self.completed.notified();
        tokio::pin!(wait);
        wait.as_mut().enable();
        {
            let _transition = self.transition.lock().unwrap();
            self.closing.store(true, Ordering::SeqCst);
            if !self.running.load(Ordering::SeqCst) || self.state_invalid.load(Ordering::SeqCst) {
                return;
            }
        }
        self.notified.notify_one();
        wait.await;
    }
    pub fn cancel_owner(&self, window: &str) {
        if *self.owner.lock().unwrap() == window {
            self.cancelled.store(true, Ordering::SeqCst);
            self.notified.notify_one();
        }
    }
    async fn reports(
        &self,
        app: &tauri::AppHandle,
        phase: &str,
        files: &[PathBuf],
        projects: &HashSet<PathBuf>,
    ) -> Result<HashMap<String, Vec<SessionReport>>, String> {
        let membership = files.iter().cloned().collect();
        let owners = app
            .state::<WorkspaceHost>()
            .deletion_owners(&membership)
            .await;
        let participants = affected_windows(
            &app.state::<WorkspaceWindows>().directories.lock().unwrap(),
            projects,
            &owners,
            &self.owner.lock().unwrap(),
        );
        let id = uuid::Uuid::new_v4().to_string();
        *self.round.lock().await = Round {
            id: id.clone(),
            participants: participants.clone(),
            reports: HashMap::new(),
        };
        let event = DeletionEvent {
            id,
            phase: phase.into(),
            files: files.to_vec(),
            results: vec![],
            message: None,
            pending: true,
            tree: None,
            note_count: None,
        };
        for window in &participants {
            app.emit_to(
                crate::project_owner::physical(window),
                EVENT,
                crate::project_owner::payload(window, &event),
            )
            .map_err(|e| e.to_string())?;
        }
        tokio::time::timeout(Duration::from_secs(25), async {
            loop {
                let notified = self.notified.notified();
                let round = self.round.lock().await;
                if self.closing.load(Ordering::SeqCst) || self.cancelled.load(Ordering::SeqCst) {
                    return Err("Nimrod is shutting down; deletion cancelled".into());
                }
                if round.reports.len() == round.participants.len() {
                    return Ok(round.reports.clone());
                }
                drop(round);
                notified.await;
            }
        })
        .await
        .map_err(|_| {
            "A project window did not acknowledge its deletion lock; nothing deleted".to_string()
        })?
    }
}
#[tauri::command]
pub fn deletion_snapshot(state: tauri::State<'_, SessionDeletion>) -> DeletionSnapshot {
    state.snapshot()
}
#[tauri::command]
pub async fn acknowledge_deletion(
    window: crate::project_owner::ProjectWindow,
    state: tauri::State<'_, SessionDeletion>,
    id: String,
    sessions: Vec<SessionReport>,
) -> Result<(), String> {
    if sessions.len() > 10000 {
        return Err("Invalid deletion report".into());
    }
    let mut round = state.round.lock().await;
    if round.id != id || !round.participants.contains(window.owner()) {
        return Err("Stale deletion acknowledgement".into());
    }
    if sessions
        .iter()
        .any(|s| !s.file.is_absolute() || s.title.len() > 10000)
    {
        return Err("Invalid deletion report".into());
    }
    round.reports.insert(window.owner().into(), sessions);
    drop(round);
    state.notified.notify_one();
    Ok(())
}
#[tauri::command]
pub async fn recover_deletion_session(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    path: PathBuf,
    session_id: String,
) -> Result<(), String> {
    let state = app.state::<SessionDeletion>();
    if state.state_invalid.load(Ordering::SeqCst) {
        return Err("Deletion state is invalid; saved-session recovery is blocked".into());
    }
    let cwd = project(&app, window.owner())?;
    let file = crate::sessions::inspect(&path, &cwd)?;
    if file.session_id != session_id {
        return Err("Saved session identity changed".into());
    }
    let files = state.files.lock().unwrap();
    if files.contains(&file.path) {
        return Err("This session is locked for deletion; recovery is blocked".into());
    }
    let mut quarantine = state.quarantine.lock().unwrap();
    let mut updated = quarantine.clone();
    updated.remove(&file.path);
    let mut deleted = state.deleted.lock().unwrap();
    let mut restored = deleted.clone();
    restored.remove(&file.path);
    app.state::<Preferences>().update_state(
        [
            (QUARANTINE.into(), json!(updated)),
            (DELETED.into(), json!(restored)),
        ]
        .into_iter()
        .collect(),
    )?;
    *quarantine = updated;
    *deleted = restored;
    Ok(())
}
fn project(app: &tauri::AppHandle, window: &str) -> Result<PathBuf, String> {
    app.state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window)
        .cloned()
        .ok_or("Open a project first".into())
}
fn expand(value: &str, home: &Path, cwd: &Path) -> PathBuf {
    if value == "~" {
        home.into()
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
}
fn store_location(home: &Path, cwd: &Path) -> Result<PathBuf, String> {
    let agent = std::env::var("PI_CODING_AGENT_DIR")
        .ok()
        .filter(|s| !s.is_empty())
        .map(|s| expand(&s, home, cwd))
        .unwrap_or_else(|| home.join(".pi/agent"));
    let store = std::env::var("PI_CODING_AGENT_SESSION_DIR")
        .ok()
        .filter(|s| !s.is_empty())
        .map(|s| expand(&s, home, cwd))
        .unwrap_or_else(|| agent.join("sessions"))
        .canonicalize()
        .map_err(|e| format!("Pi session store unavailable: {e}"))?;
    Ok(store)
}
fn affected_windows(
    directories: &HashMap<String, PathBuf>,
    projects: &HashSet<PathBuf>,
    owners: &[(String, String, PathBuf)],
    initiator: &str,
) -> HashSet<String> {
    directories
        .iter()
        .filter(|(window, cwd)| {
            window.as_str() == initiator
                || projects.contains(*cwd)
                || owners.iter().any(|(owner, _, _)| owner == *window)
        })
        .map(|(window, _)| window.clone())
        .collect()
}
fn validate_owners(
    reports: &HashMap<String, Vec<SessionReport>>,
    owners: &[(String, String, PathBuf)],
) -> Result<(), String> {
    for (window, token, file) in owners {
        if !reports.get(window).is_some_and(|sessions| {
            sessions
                .iter()
                .any(|s| &s.file == file && s.token.as_ref() == Some(token))
        }) {
            return Err(
                "Open session ownership changed or a writer was not acknowledged; nothing deleted"
                    .into(),
            );
        }
    }
    Ok(())
}
fn accept_review(
    review: &mut Option<ReviewRound>,
    owner: &str,
    id: &str,
    confirmed: bool,
) -> Result<(), String> {
    let round = review
        .as_mut()
        .filter(|round| round.id == id && round.owner == owner && round.answer.is_none())
        .ok_or("Stale deletion confirmation")?;
    round.answer = Some(confirmed);
    Ok(())
}
#[tauri::command]
pub fn confirm_session_deletion(
    window: crate::project_owner::ProjectWindow,
    state: tauri::State<'_, SessionDeletion>,
    id: String,
    confirmed: bool,
) -> Result<(), String> {
    accept_review(
        &mut state.review.lock().unwrap(),
        window.owner(),
        &id,
        confirmed,
    )?;
    state.notified.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn delete_session_tree(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
    root: PathBuf,
    session_id: String,
) -> Result<Vec<DeleteResult>, String> {
    let state = app.state::<SessionDeletion>();
    if state.closing.load(Ordering::SeqCst)
        || app
            .state::<crate::ExitState>()
            .closing
            .load(Ordering::SeqCst)
    {
        return Err("Nimrod is shutting down".into());
    }
    {
        // Publish owner and cancellation together, before the first await.
        // Retirement closes admission before taking this same lock.
        let mut owner = state.owner.lock().unwrap();
        if !window.live() {
            return Err("Project is retiring".into());
        }
        state.begin()?;
        state.cancelled.store(false, Ordering::SeqCst);
        *owner = window.owner().into();
    }
    let host = app.state::<WorkspaceHost>();
    if let Err(error) = host.begin_deletion().await {
        state.publish_completion(|| {});
        return Err(error);
    }

    let mut stopping = false;
    let mut results = Vec::new();
    let operation: Result<(), String> = async {
        app.emit(
            EVENT,
            DeletionEvent {
                id: String::new(),
                phase: "begin".into(),
                files: vec![],
                results: vec![],
                message: None,
                pending: true,
                tree: None,
                note_count: None,
            },
        )
        .map_err(|e| e.to_string())?;
        let cwd = project(&app, window.owner())?;
        // Validate the header through discovery, not a full live transcript read:
        // an active Pi may be partway through appending a JSONL record.
        let root = root
            .canonicalize()
            .map_err(|e| format!("Selected session unavailable: {e}"))?;
        if state.blocked(&root) {
            return Err(
                "Recover this quarantined session explicitly before reviewing another deletion"
                    .into(),
            );
        }
        let store = store_location(&app.path().home_dir().map_err(|e| e.to_string())?, &cwd)?;
        let mut discovery = tauri::async_runtime::spawn_blocking(move || {
            session_files::discover(&store, &root, &cwd, &session_id)
        })
        .await
        .map_err(|e| e.to_string())??;
        let files = discovery.files();
        let mut tree = discovery.tree();
        let projects = tree.iter().map(|session| session.cwd.clone()).collect();
        *state.files.lock().unwrap() = files.clone();
        let mut membership: HashSet<_> = files.iter().cloned().collect();
        host.freeze_deletion(membership.clone()).await;
        let reports = state.reports(&app, "lock", &files, &projects).await?;
        validate_owners(&reports, &host.deletion_owners(&membership).await)?;
        for session in &mut tree {
            if let Some(report) = reports
                .values()
                .flatten()
                .find(|report| report.file == session.file)
            {
                session.title = report.title.clone();
            }
        }
        if state.closing.load(Ordering::SeqCst)
            || state.cancelled.load(Ordering::SeqCst)
            || !window.live()
            || app.get_webview_window(window.label()).is_none()
        {
            return Err("Deletion cancelled before confirmation".into());
        }
        let review_id = uuid::Uuid::new_v4().to_string();
        *state.review.lock().unwrap() = Some(ReviewRound {
            id: review_id.clone(),
            owner: window.owner().into(),
            answer: None,
        });
        app.emit_to(
            window.label(),
            EVENT,
            crate::project_owner::payload(
                window.owner(),
                DeletionEvent {
                    id: review_id,
                    phase: "review".into(),
                    files: files.clone(),
                    results: vec![],
                    message: None,
                    pending: true,
                    tree: Some(tree),
                    note_count: Some(
                        crate::popout_store::SnapshotStore(&app.state::<Preferences>())
                            .session_ids(&membership)
                            .len(),
                    ),
                },
            ),
        )
        .map_err(|e| e.to_string())?;
        let answer = loop {
            let notified = state.notified.notified();
            if !window.live()
                || state.closing.load(Ordering::SeqCst)
                || state.cancelled.load(Ordering::SeqCst)
            {
                return Err("Deletion cancelled".into());
            }
            if let Some(answer) = state
                .review
                .lock()
                .unwrap()
                .as_ref()
                .and_then(|round| round.answer)
            {
                break answer;
            }
            notified.await;
        };
        *state.review.lock().unwrap() = None;
        if !answer {
            return Ok(());
        }
        if state.closing.load(Ordering::SeqCst)
            || state.cancelled.load(Ordering::SeqCst)
            || !window.live()
            || app.get_webview_window(window.label()).is_none()
        {
            return Err("Deletion cancelled before shutdown".into());
        }
        // Confirmation authorizes the root's current tree, not the preview's
        // fingerprint. Keep the gate monotonically growing while we stop writers
        // and discover descendants created during review/shutdown. No re-review.
        let plan = loop {
            if state.closing.load(Ordering::SeqCst) || state.cancelled.load(Ordering::SeqCst) {
                return Err("Deletion cancelled before removal".into());
            }
            let mut files: Vec<_> = membership.iter().cloned().collect();
            files.sort();
            *state.files.lock().unwrap() = files.clone();
            host.freeze_deletion(membership.clone()).await;
            let projects = discovery
                .tree()
                .iter()
                .map(|session| session.cwd.clone())
                .collect();
            let reports = state.reports(&app, "check", &files, &projects).await?;
            let owners = host.deletion_owners(&membership).await;
            validate_owners(&reports, &owners)?;
            // Persist quarantine BEFORE stopping this pass's writers.
            state.remember(&app, &files)?;
            stopping = true;
            app.emit(
                EVENT,
                DeletionEvent {
                    id: String::new(),
                    phase: "quarantine".into(),
                    files: files.clone(),
                    results: vec![],
                    message: None,
                    pending: true,
                    tree: None,
                    note_count: None,
                },
            )
            .map_err(|e| e.to_string())?;
            for (owner, token, _) in owners {
                host.stop_window(&owner, Some(&token)).await?;
            }
            if !host.deletion_owners(&membership).await.is_empty() {
                return Err("An affected writer did not exit; nothing deleted".into());
            }
            let current = discovery.clone();
            discovery = tauri::async_runtime::spawn_blocking(move || current.refresh())
                .await
                .map_err(|e| e.to_string())??;
            let discovered = discovery.files();
            if discovered.iter().any(|file| !membership.contains(file)) {
                membership.extend(discovered);
                if membership.len() > 10_000 {
                    return Err("Deletion affected set exceeds 10,000 files".into());
                }
                continue;
            }
            let current = discovery.clone();
            let plan = tauri::async_runtime::spawn_blocking(move || current.plan())
                .await
                .map_err(|e| e.to_string())??;
            if plan.files().iter().any(|file| !membership.contains(file)) {
                membership.extend(plan.files());
                if membership.len() > 10_000 {
                    return Err("Deletion affected set exceeds 10,000 files".into());
                }
                continue;
            }
            break plan;
        };
        if state.closing.load(Ordering::SeqCst)
            || state.cancelled.load(Ordering::SeqCst)
            || !window.live()
            || app.get_webview_window(window.label()).is_none()
        {
            return Err("Deletion cancelled before removal".into());
        }
        app.emit(
            EVENT,
            DeletionEvent {
                id: String::new(),
                phase: "removing".into(),
                files: plan.files(),
                results: vec![],
                message: None,
                pending: true,
                tree: Some(plan.tree()),
                note_count: None,
            },
        )
        .map_err(|e| e.to_string())?;
        let execution_app = app.clone();
        results = tauri::async_runtime::spawn_blocking(move || {
            session_files::execute(&plan, || {
                let state = execution_app.state::<SessionDeletion>();
                state.closing.load(Ordering::SeqCst) || state.cancelled.load(Ordering::SeqCst)
            })
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(())
    }
    .await;
    // The blocking execute task is awaited, even on partial failure. No external
    // worker can continue deleting after the transaction releases its barrier.
    let mut error = operation.err();
    if error.is_none() && results.iter().any(|result| !result.deleted) {
        error = Some(format!(
            "Deleted {} of {} sessions. Some sessions could not be deleted.",
            results.iter().filter(|result| result.deleted).count(),
            results.len()
        ));
    }
    state.review.lock().unwrap().take();
    let successful: HashSet<_> = results
        .iter()
        .filter(|result| result.deleted)
        .map(|result| result.file.clone())
        .collect();
    state
        .deleted
        .lock()
        .unwrap()
        .extend(successful.iter().cloned());
    let draft_store = app.state::<crate::drafts::Drafts>().inner().clone();
    let draft_files = successful.clone();
    if let Err(e) =
        tauri::async_runtime::spawn_blocking(move || draft_store.delete_files(&draft_files))
            .await
            .unwrap_or_else(|e| Err(e.to_string()))
    {
        error = Some(format!(
            "{}Draft cleanup failed: {e}",
            error.map(|e| format!("{e}; ")).unwrap_or_default()
        ));
    }
    if let Err(e) = crate::popouts::delete_sessions(&app, &successful).await {
        error = Some(format!(
            "{}Reference cleanup failed: {e}",
            error.map(|e| format!("{e}; ")).unwrap_or_default()
        ));
    }
    let updates = deleted_state_updates(&app.state::<Preferences>().snapshot().state, &results);
    if !updates.is_empty() {
        if let Err(e) = app.state::<Preferences>().update_state(updates) {
            error = Some(format!(
                "{}Bookkeeping cleanup failed: {e}",
                error.map(|e| format!("{e}; ")).unwrap_or_default()
            ));
        }
    }
    let files = state.files.lock().unwrap().clone();
    let event = DeletionEvent {
        id: String::new(),
        phase: if stopping { "complete" } else { "release" }.into(),
        files,
        results: results.clone(),
        message: error.clone(),
        pending: false,
        tree: None,
        note_count: None,
    };
    host.end_deletion().await;
    state.files.lock().unwrap().clear();
    *state.round.lock().await = Round::default();
    state.owner.lock().unwrap().clear();
    // Publish completion atomically with release of the transaction reservation.
    state.publish_completion(|| {
        let _ = app.emit(EVENT, event);
    });
    if let Some(error) = error {
        Err(error)
    } else {
        Ok(results)
    }
}

fn deleted_state_updates(
    state: &serde_json::Map<String, serde_json::Value>,
    results: &[DeleteResult],
) -> serde_json::Map<String, serde_json::Value> {
    let files: HashSet<_> = results
        .iter()
        .filter(|r| r.deleted)
        .filter_map(|r| r.file.to_str())
        .collect();
    let mut updates = serde_json::Map::new();
    if !files.is_empty() {
        let mut deleted: HashSet<String> =
            serde_json::from_value(state.get(DELETED).cloned().unwrap_or(json!([])))
                .unwrap_or_default();
        deleted.extend(files.iter().map(|file| (*file).to_owned()));
        updates.insert(DELETED.into(), json!(deleted));
    }
    for (key, value) in state {
        if key.starts_with("nimrod.tabs.v1:") {
            let mut updated = value.clone();
            if let Some(layout) = updated.as_object_mut() {
                if let Some(tabs) = layout
                    .get_mut("tabs")
                    .and_then(serde_json::Value::as_array_mut)
                {
                    tabs.retain(|tab| {
                        !tab["path"]
                            .as_str()
                            .is_some_and(|path| files.contains(path))
                    });
                }
                if layout
                    .get("active")
                    .and_then(serde_json::Value::as_str)
                    .is_some_and(|path| files.contains(path))
                {
                    layout.insert("active".into(), serde_json::Value::Null);
                }
            }
            if &updated != value {
                updates.insert(key.clone(), updated);
            }
        } else if key.starts_with("nimrod.recency.v1:") {
            let mut updated = value.clone();
            if let Some(entries) = updated.as_object_mut() {
                entries.retain(|path, _| !files.contains(path.as_str()));
            }
            if &updated != value {
                updates.insert(key.clone(), updated);
            }
        } else if key == "nimrod.last-session.v1"
            && value["path"]
                .as_str()
                .is_some_and(|path| files.contains(path))
        {
            updates.insert(key.clone(), serde_json::Value::Null);
        }
    }
    updates
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn application_exit_waits_for_irreversible_cleanup_but_not_invalid_state() {
        let state = SessionDeletion::default();
        state.begin().unwrap();
        let exit = state.shutdown();
        tokio::pin!(exit);
        tokio::select! {biased; _=&mut exit=>panic!("cleanup not finished"), _=tokio::task::yield_now()=>{} }
        state.publish_completion(|| {});
        exit.await;
        assert!(state.begin().is_err());
        let damaged = SessionDeletion::default();
        damaged.state_invalid.store(true, Ordering::SeqCst);
        damaged.running.store(true, Ordering::SeqCst);
        assert!(!damaged.snapshot().pending);
        assert!(damaged.blocked(Path::new("/a")));
        damaged.shutdown().await;
    }

    #[test]
    fn completion_publication_is_serialized_with_next_transaction_start() {
        let state = SessionDeletion::default();
        state.begin().unwrap();
        assert!(state.begin().is_err());
        state.publish_completion(|| {
            assert!(!state.snapshot().pending);
            assert!(state.transition.try_lock().is_err());
        });
        state.begin().unwrap();
        assert!(state.snapshot().pending);
    }
    #[test]
    fn only_affected_projects_and_native_owners_participate_not_unrelated_windows() {
        let directories = [
            ("initiator".into(), PathBuf::from("/one")),
            ("descendant".into(), PathBuf::from("/two")),
            ("native-owner".into(), PathBuf::from("/legacy")),
            ("unrelated".into(), PathBuf::from("/other")),
        ]
        .into_iter()
        .collect();
        let projects = [PathBuf::from("/one"), PathBuf::from("/two")]
            .into_iter()
            .collect();
        let owners = vec![(
            "native-owner".into(),
            "token".into(),
            PathBuf::from("/store/child"),
        )];
        let participants = affected_windows(&directories, &projects, &owners, "initiator");
        assert_eq!(
            participants,
            ["initiator", "descendant", "native-owner"]
                .into_iter()
                .map(String::from)
                .collect()
        );
    }
    #[test]
    fn busy_descendants_are_allowed_but_unreported_owned_writers_block_deletion() {
        let file = PathBuf::from("/store/child.jsonl");
        let owners = vec![("other-window".into(), "owned".into(), file.clone())];
        let mut reports = HashMap::new();
        assert!(validate_owners(&reports, &owners).is_err());
        reports.insert(
            "other-window".into(),
            vec![SessionReport {
                file,
                token: Some("owned".into()),
                title: "Child".into(),
                busy: true,
                has_draft: true,
            }],
        );
        assert!(validate_owners(&reports, &owners).is_ok());
        reports.get_mut("other-window").unwrap()[0].token = Some("new-token".into());
        assert!(validate_owners(&reports, &owners).is_err());
    }
    #[test]
    fn review_answers_are_owner_scoped_correlated_and_single_use() {
        let mut review = Some(ReviewRound {
            id: "current".into(),
            owner: "project-a".into(),
            answer: None,
        });
        assert!(accept_review(&mut review, "project-b", "current", true).is_err());
        assert!(accept_review(&mut review, "project-a", "old", true).is_err());
        accept_review(&mut review, "project-a", "current", false).unwrap();
        assert_eq!(review.as_ref().unwrap().answer, Some(false));
        assert!(accept_review(&mut review, "project-a", "current", true).is_err());
    }
    #[test]
    fn only_successful_files_are_removed_from_remembered_layouts_and_last_session() {
        let state: serde_json::Map<String, serde_json::Value> = serde_json::from_value(json!({"nimrod.tabs.v1:/one":{"tabs":[{"path":"/store/a"},{"path":"/store/b"}],"active":"/store/a"}, "nimrod.last-session.v1":{"path":"/store/a"},"nimrod.tabs.v1:/malformed":42,"unrelated":true})).unwrap();
        let results = vec![
            DeleteResult {
                file: "/store/a".into(),
                deleted: true,
                error: None,
            },
            DeleteResult {
                file: "/store/b".into(),
                deleted: false,
                error: Some("failure".into()),
            },
        ];
        let mut state = state;
        state.insert("nimrod.recency.v1:/closed-project".into(), json!({"/store/a":{"sessionId":"a", "lastUsed":100}, "/store/b":{"sessionId":"b", "lastUsed":200}}));
        state.insert("nimrod.recency.v1:/malformed".into(), json!(42));
        let copilot = json!({"kind":"copilot-sdk","sessionId":"saved-id","name":"Retain Copilot","lastUsed":100});
        state.insert(
            "nimrod.tabs.v1:/mixed".into(),
            json!({"tabs":[{"path":"/store/a"},copilot.clone()],"active":"copilot-sdk:\"saved-id\""}),
        );
        let updated = deleted_state_updates(&state, &results);
        assert_eq!(updated["nimrod.tabs.v1:/mixed"]["tabs"], json!([copilot]));
        assert_eq!(
            updated["nimrod.tabs.v1:/mixed"]["active"],
            "copilot-sdk:\"saved-id\""
        );
        assert_eq!(
            updated["nimrod.tabs.v1:/one"]["tabs"],
            json!([{"path":"/store/b"}])
        );
        assert_eq!(updated["nimrod.last-session.v1"], serde_json::Value::Null);
        assert_eq!(
            updated["nimrod.recency.v1:/closed-project"],
            json!({"/store/b":{"sessionId":"b", "lastUsed":200}})
        );
        assert!(!updated.contains_key("nimrod.recency.v1:/malformed"));
        assert!(!updated.contains_key("unrelated"));
    }
    #[test]
    fn quarantine_survives_host_recreation_and_corrupt_guards_fail_closed() {
        let temp = tempfile::tempdir().unwrap();
        let preferences = Preferences::isolated(temp.path());
        preferences
            .update_state(
                [(QUARANTINE.into(), json!(["/store/failed.jsonl"]))]
                    .into_iter()
                    .collect(),
            )
            .unwrap();
        assert!(SessionDeletion::new(&preferences).blocked(Path::new("/store/failed.jsonl")));
        preferences
            .update_state(
                [(QUARANTINE.into(), json!("corrupt"))]
                    .into_iter()
                    .collect(),
            )
            .unwrap();
        let restored = SessionDeletion::new(&preferences);
        assert!(!restored.snapshot().pending);
        assert!(restored.snapshot().error.is_some());
    }
    #[test]
    fn path_expansion_is_portable_and_project_relative() {
        assert_eq!(
            expand("~/config", Path::new("/home/dev"), Path::new("/project")),
            PathBuf::from("/home/dev/config")
        );
        assert_eq!(
            expand("store", Path::new("/home/dev"), Path::new("/project")),
            PathBuf::from("/project/store")
        );
    }
}
