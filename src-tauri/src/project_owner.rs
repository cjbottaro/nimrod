//! Transport identity is a physical window; project authority is one directory
//! incarnation. No command resolves its owner from the currently selected row.
use tauri::{
    Manager,
    ipc::{CommandArg, CommandItem, InvokeBody, InvokeError},
};

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tokio::sync::{OwnedRwLockReadGuard, RwLock};

/// Commands that passed validation may still be awaiting a file read, SDK
/// setup or callback. Retirement closes admission first, then drains these
/// leases before releasing any host's anti-reuse records.
#[derive(Default)]
pub struct Admissions(Mutex<HashMap<String, Arc<Gate>>>);
#[derive(Default)]
pub struct Gate {
    retired: AtomicBool,
    in_flight: Arc<RwLock<()>>,
}
struct Lease {
    gate: Arc<Gate>,
    _read: OwnedRwLockReadGuard<()>,
}
impl Admissions {
    pub fn mount(&self, id: &str) {
        self.0.lock().unwrap().entry(id.to_owned()).or_default();
    }
    fn admit(&self, id: &str) -> Option<Arc<Lease>> {
        let entries = self.0.lock().unwrap();
        let gate = entries.get(id)?.clone();
        if gate.retired.load(Ordering::Acquire) {
            return None;
        }
        let read = gate.in_flight.clone().try_read_owned().ok()?;
        Some(Arc::new(Lease { gate, _read: read }))
    }
    pub fn retire(&self, id: &str) -> Option<Arc<Gate>> {
        let gate = self.0.lock().unwrap().get(id)?.clone();
        gate.retired.store(true, Ordering::Release);
        Some(gate)
    }
    pub fn owners(&self) -> Vec<String> {
        self.0.lock().unwrap().keys().cloned().collect()
    }
    pub fn release(&self, id: &str) {
        self.0.lock().unwrap().remove(id);
    }
}
impl Gate {
    pub async fn drain(&self) -> Result<(), String> {
        tokio::time::timeout(std::time::Duration::from_secs(35), self.in_flight.write())
            .await
            .map(drop)
            .map_err(|_| "Project operations are still draining. Retry close.".to_owned())
    }
}

#[derive(Clone)]
pub struct ProjectWindow {
    lease: Option<Arc<Lease>>,
    window: tauri::Window,
    owner: String,
}

impl std::ops::Deref for ProjectWindow {
    type Target = tauri::Window;
    fn deref(&self) -> &Self::Target {
        &self.window
    }
}
impl ProjectWindow {
    pub fn live(&self) -> bool {
        self.lease
            .as_ref()
            .is_none_or(|l| !l.gate.retired.load(Ordering::Acquire))
    }
    pub fn owner(&self) -> &str {
        &self.owner
    }
}

pub fn payload(owner: &str, data: impl serde::Serialize) -> serde_json::Value {
    if physical(owner) == owner {
        serde_json::json!(data)
    } else {
        serde_json::json!({ "projectOwner": owner, "projectPayload": data })
    }
}

pub fn physical(owner: &str) -> &str {
    if owner.starts_with("project-") {
        "main"
    } else {
        owner
    }
}

impl<'a> CommandArg<'a, tauri::Wry> for ProjectWindow {
    fn from_command(item: CommandItem<'a, tauri::Wry>) -> Result<Self, InvokeError> {
        let window = item.message.webview().window();
        let id = match item.message.payload() {
            InvokeBody::Json(value) => value.get("projectOwner").and_then(|v| v.as_str()),
            _ => None,
        };
        let owner = id.unwrap_or(window.label()).to_string();
        let lease = if id.is_some() {
            if physical(&owner) != window.label() {
                return Err("Wrong project window".into());
            }
            Some(
                window
                    .state::<crate::WorkspaceWindows>()
                    .admissions
                    .admit(&owner)
                    .ok_or("Project is closed or retiring")?,
            )
        } else {
            None
        };
        Ok(Self {
            window,
            owner,
            lease,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn retirement_fences_late_admission_and_waits_for_already_admitted_operations() {
        let registry = Admissions::default();
        registry.mount("project-a");
        registry.mount("project-b");
        let command = registry.admit("project-a").unwrap();
        let gate = registry.retire("project-a").unwrap();
        assert!(registry.admit("project-a").is_none());
        assert!(gate.in_flight.try_write().is_err());
        assert!(registry.admit("project-b").is_some());
        drop(command);
        gate.drain().await.unwrap();
        registry.release("project-a");
        assert!(registry.admit("project-a").is_none());
        assert_eq!(registry.owners(), ["project-b"]);
    }
}
