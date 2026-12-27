//! Transport identity is a physical window; project authority is one directory
//! incarnation. No command resolves its owner from the currently selected row.
use tauri::{
    Manager,
    ipc::{CommandArg, CommandItem, InvokeBody, InvokeError},
};

#[derive(Clone)]
pub struct ProjectWindow {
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
        if id.is_some() {
            let registry = window.state::<crate::WorkspaceWindows>();
            let mounted = registry.directories.lock().unwrap().contains_key(&owner);
            if physical(&owner) != window.label()
                || (!mounted && registry.working.lock().unwrap().welcome.as_ref() != Some(&owner))
            {
                return Err("Project is closed or belongs to another window".into());
            }
        }
        Ok(Self { window, owner })
    }
}
