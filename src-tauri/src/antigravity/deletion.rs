//! The CLI cleaner is account-wide. Its dry run establishes scope/count, NOT project
//! ownership. Bind both checks to one exact UUID before issuing one fixed command.
#[cfg(test)]
#[path = "deletion_tests.rs"]
mod tests;

use super::antigravity_executable;
use crate::{ExitState, acp::WireObserver, workspace_windows::WorkspaceWindows};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    process::{ExitStatus, Stdio},
    sync::{Arc, Mutex, Weak, atomic::Ordering},
    time::{Duration, Instant},
};
use tauri::Manager;
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    time::timeout,
};
use uuid::Uuid;

fn exact_id(text: &str) -> Option<Uuid> {
    let id = Uuid::parse_str(text).ok()?;
    (id.to_string() == text).then_some(id)
}

#[derive(Default)]
struct Identity {
    pending: HashSet<String>,
    creating: Option<String>,
    created: Option<Uuid>,
    // A load request is potential writer ownership, never evidence of project membership.
    bound: Option<String>,
    lists: HashSet<String>,
    page: HashSet<Uuid>,
}

struct Peer {
    window: String,
    cwd: PathBuf,
    identity: Mutex<Identity>,
    state: AntigravityDeletion,
}

impl WireObserver for Peer {
    fn before_write(&self, packet: &Value) -> Result<(), String> {
        let Some(method) = packet["method"].as_str() else {
            return Ok(());
        };
        let session = packet["params"]["sessionId"].as_str();
        let book = self.state.0.lock().unwrap();
        if !book.deleting.is_empty()
            && session
                .is_some_and(|s| Uuid::parse_str(s).map_or(true, |id| book.deleting.contains(&id)))
        {
            return Err("Antigravity session deletion in progress".into());
        }
        let mut identity = self.identity.lock().unwrap();
        if !matches!(
            method,
            "initialize" | "session/list" | "session/new" | "session/load"
        ) && (session.is_none() || session != identity.bound.as_deref())
        {
            return Err("Antigravity operation targets another conversation".into());
        }
        if let Some(request) = packet.get("id") {
            let request = request.to_string();
            if identity.pending.len() >= 256 || identity.pending.contains(&request) {
                return Err("Too many pending or duplicate Antigravity request IDs".into());
            }
            match method {
                "session/new" | "session/load"
                    if identity.creating.is_some() || identity.bound.is_some() =>
                {
                    return Err("Antigravity connection already owns a conversation".into());
                }
                "session/new" => identity.creating = Some(request.clone()),
                "session/load" => {
                    // Unknown future ID formats are not CLI deletion candidates.
                    identity.bound = session.map(str::to_owned);
                }
                "session/list" => {
                    if identity.lists.len() >= 128 {
                        return Err("Too many pending Antigravity listings".into());
                    }
                    identity.lists.insert(request.clone());
                }
                _ => {}
            }
            identity.pending.insert(request);
        }
        Ok(())
    }

    fn received(&self, packet: &Value) {
        if packet.get("method").is_some() {
            return;
        }
        let Some(request) = packet.get("id") else {
            return;
        };
        let request = request.to_string();
        let mut identity = self.identity.lock().unwrap();
        if !identity.pending.remove(&request) {
            return;
        }
        let result = &packet["result"];
        let valid = packet.get("error").is_none() && result.is_object();
        if identity.creating.as_ref() == Some(&request) {
            identity.creating = None;
            if valid {
                identity.bound = result["sessionId"].as_str().map(str::to_owned);
                identity.created = identity.bound.as_deref().and_then(exact_id);
            }
        }
        if identity.lists.remove(&request) {
            identity.page.clear();
            if valid
                && let (Some(entries), Some(cwd)) =
                    (result["sessions"].as_array(), self.cwd.to_str())
            {
                identity.page.extend(
                    entries
                        .iter()
                        .filter(|e| e["cwd"].as_str() == Some(cwd))
                        .filter_map(|e| e["sessionId"].as_str().and_then(exact_id)),
                );
            }
        }
    }
}

#[derive(Clone)]
struct Ticket {
    key: Uuid,
    requires_catalog: bool,
    id: Uuid,
    cwd: PathBuf,
    exe: PathBuf,
    issued: Instant,
}
#[derive(Default)]
struct Book {
    peers: Vec<Weak<Peer>>,
    reviews: HashMap<String, Ticket>,
    deleting: HashSet<Uuid>,
}

#[derive(Clone, Default)]
pub(crate) struct AntigravityDeletion(Arc<Mutex<Book>>);

impl AntigravityDeletion {
    pub(super) fn observe(&self, window: &str, cwd: &Path) -> Arc<dyn WireObserver> {
        let mut book = self.0.lock().unwrap();
        book.peers.retain(|p| p.strong_count() > 0);
        let peer = Arc::new(Peer {
            window: window.into(),
            cwd: cwd.into(),
            identity: Mutex::default(),
            state: self.clone(),
        });
        book.peers.push(Arc::downgrade(&peer));
        peer
    }
    pub(crate) fn forget(&self, window: &str) {
        self.0.lock().unwrap().reviews.remove(window);
    }

    fn prepare(
        &self,
        window: &str,
        cwd: PathBuf,
        id: Uuid,
        exe: PathBuf,
        listed: bool,
    ) -> Result<Ticket, String> {
        let mut book = self.0.lock().unwrap();
        let mut created = false;
        let mut on_page = false;
        for peer in book
            .peers
            .iter()
            .filter_map(Weak::upgrade)
            .filter(|p| p.window == window && p.cwd == cwd)
        {
            let identity = peer.identity.lock().unwrap();
            created |= identity.created == Some(id);
            on_page |= identity.page.contains(&id);
        }
        if !(created || listed && on_page) {
            return Err("Cannot confirm this exact Antigravity conversation in this project. Nothing was deleted.".into());
        }
        let ticket = Ticket {
            key: Uuid::new_v4(),
            requires_catalog: !created,
            id,
            cwd,
            exe,
            issued: Instant::now(),
        };
        book.reviews.insert(window.into(), ticket.clone());
        Ok(ticket)
    }
    fn release(&self, window: &str, key: &str) {
        let mut book = self.0.lock().unwrap();
        if book
            .reviews
            .get(window)
            .is_some_and(|t| t.key.to_string() == key)
        {
            book.reviews.remove(window);
        }
    }
    fn reviewed(&self, window: &str, cwd: &Path, key: &str) -> Result<Ticket, String> {
        self.0
            .lock()
            .unwrap()
            .reviews
            .get(window)
            .filter(|t| {
                t.cwd == cwd
                    && t.key.to_string() == key
                    && t.issued.elapsed() < Duration::from_secs(600)
            })
            .cloned()
            .ok_or_else(|| "Antigravity deletion review expired. Review the session again.".into())
    }
    fn claim(&self, window: &str, ticket: &Ticket) -> Result<Fence, String> {
        let mut book = self.0.lock().unwrap();
        if !book
            .reviews
            .get(window)
            .is_some_and(|t| t.key == ticket.key && t.issued.elapsed() < Duration::from_secs(600))
        {
            return Err("Antigravity deletion review is no longer current".into());
        }
        book.reviews.remove(window);
        if ticket.requires_catalog
            && !book
                .peers
                .iter()
                .filter_map(Weak::upgrade)
                .filter(|peer| peer.window == window && peer.cwd == ticket.cwd)
                .any(|peer| peer.identity.lock().unwrap().page.contains(&ticket.id))
        {
            return Err(
                "Antigravity catalog proof is no longer current. Nothing was deleted.".into(),
            );
        }
        let owned = book.peers.iter().filter_map(Weak::upgrade).any(|p| {
            let identity = p.identity.lock().unwrap();
            identity.creating.is_some()
                || identity
                    .bound
                    .as_deref()
                    .is_some_and(|s| Uuid::parse_str(s).map_or(true, |id| id == ticket.id))
        });
        if owned || !book.deleting.insert(ticket.id) {
            return Err("A Nimrod-owned Antigravity writer or deletion is still active; nothing was deleted.".into());
        }
        Ok(Fence(self.clone(), ticket.id))
    }
}
struct Fence(AntigravityDeletion, Uuid);
impl Drop for Fence {
    fn drop(&mut self) {
        self.0.0.lock().unwrap().deleting.remove(&self.1);
    }
}

fn project(app: &tauri::AppHandle, window: &tauri::Window) -> Result<PathBuf, String> {
    if app.state::<ExitState>().closing.load(Ordering::SeqCst) {
        return Err("Nimrod is shutting down".into());
    }
    app.state::<WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(|| "Antigravity deletion requires an owned project window".into())
}

struct Report {
    status: ExitStatus,
    stdout: String,
    stderr: String,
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
async fn clean(exe: &Path, cwd: Option<&Path>, args: &[&str]) -> Result<Report, String> {
    let mut cmd = Command::new(exe);
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd
        .args(["conversations", "clean"])
        .args(args)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Cannot start Antigravity cleaner: {e}"))?;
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
                _ => "Antigravity cleaner timed out".into(),
            })
        }
    }
}

fn exact_preview(output: &str, id: &str) -> bool {
    let lines: Vec<_> = output
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    matches!(lines.as_slice(), [summary, header, row, end]
        if summary.starts_with("Matched 1 conversation(s) to delete (") && summary.ends_with(" on disk):")
        && header.split_whitespace().eq(["ID", "SIZE", "MODIFIED", "ROLE", "TITLE"])
        && row.split_whitespace().next() == Some(id) && *end == "Dry run only; no changes made.")
}

async fn preview(ticket: &Ticket) -> Result<(), String> {
    let id = ticket.id.to_string();
    let report = clean(&ticket.exe, Some(&ticket.cwd), &["--dry-run", "--", &id]).await?;
    if !report.status.success()
        || !report.stderr.trim().is_empty()
        || !exact_preview(&report.stdout, &id)
    {
        return Err("The Antigravity CLI did not preview exactly the requested conversation. Nothing was deleted.".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn antigravity_clean_available(app: tauri::AppHandle) -> bool {
    let Some(exe) = antigravity_executable(&app) else {
        return false;
    };
    clean(&exe, None, &["--help"]).await.is_ok_and(|r| {
        let help = format!("{}{}", r.stdout, r.stderr);
        r.status.success()
            && help.contains("clean [flags] [id...]")
            && help.contains("--dry-run")
            && help.contains("--yes")
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    ticket: String,
    requires_catalog: bool,
}

#[tauri::command]
pub(crate) async fn preview_antigravity_deletion(
    app: tauri::AppHandle,
    window: tauri::Window,
    session_id: String,
    listed: bool,
) -> Result<Preview, String> {
    let id = exact_id(&session_id)
        .ok_or("Antigravity deletion requires a full canonical conversation UUID")?;
    let exe = antigravity_executable(&app).ok_or("Antigravity CLI not found")?;
    let state = app.state::<AntigravityDeletion>();
    let ticket = state.prepare(window.label(), project(&app, &window)?, id, exe, listed)?;
    let key = ticket.key.to_string();
    if let Err(error) = preview(&ticket).await {
        state.release(window.label(), &key);
        return Err(error);
    }
    Ok(Preview {
        ticket: key,
        requires_catalog: ticket.requires_catalog,
    })
}

#[tauri::command]
pub(crate) fn release_antigravity_deletion(
    window: tauri::Window,
    state: tauri::State<'_, AntigravityDeletion>,
    ticket: String,
) {
    state.release(window.label(), &ticket);
}

#[tauri::command]
pub(crate) async fn delete_antigravity_session(
    app: tauri::AppHandle,
    window: tauri::Window,
    ticket: String,
) -> Result<(), String> {
    let state = app.state::<AntigravityDeletion>();
    let target = state.reviewed(window.label(), &project(&app, &window)?, &ticket)?;
    preview(&target).await?;
    if project(&app, &window)? != target.cwd {
        return Err("The project changed. Nothing was deleted.".into());
    }
    let _fence = state.claim(window.label(), &target)?;
    remove_one(&target).await
}

async fn remove_one(target: &Ticket) -> Result<(), String> {
    let id = target.id.to_string();
    // Exactly one destructive invocation. No prefix, age filter, bulk mode or replay.
    let uncertain =
        "Antigravity deletion was not confirmed. Local state was retained; nothing was retried.";
    let report = clean(&target.exe, Some(&target.cwd), &["--yes", "--", &id])
        .await
        .map_err(|_| uncertain)?;
    if !report.status.success() {
        return Err(uncertain.into());
    }
    let post = clean(&target.exe, Some(&target.cwd), &["--dry-run", "--", &id])
        .await
        .map_err(|_| uncertain)?;
    if post.status.code() != Some(1)
        || !post.stdout.trim().is_empty()
        || post.stderr.trim() != format!("Error: conversation \"{id}\" not found")
    {
        return Err(uncertain.into());
    }
    Ok(())
}
