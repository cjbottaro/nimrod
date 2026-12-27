//! Native close intent outlives an individual document. An acknowledgement
//! only means the UI is responding; it is never authorization to stop work.
use crate::{ExitState, WorkspaceWindows};
use std::sync::{Mutex, atomic::Ordering};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[derive(Clone, serde::Serialize)]
pub struct Intent {
    id: String,
    quit: bool,
}
#[derive(Default)]
struct Pending {
    intent: Option<Intent>,
    heartbeat: u64,
    fallback: bool,
}
#[derive(Default)]
pub struct Coordinator(Mutex<Pending>);
impl Coordinator {
    pub fn deliver(&self, app: &tauri::AppHandle) {
        let intent = {
            let pending = self.0.lock().unwrap();
            if pending.fallback {
                return;
            }
            pending.intent.clone()
        };
        if let Some(intent) = intent {
            let _ = app.emit_to(
                tauri::EventTarget::webview_window("main"),
                "nimrod-close-projects",
                intent,
            );
        }
    }
    pub fn acknowledge(&self, id: &str, done: bool) -> bool {
        let mut pending = self.0.lock().unwrap();
        if pending.fallback || pending.intent.as_ref().is_none_or(|i| i.id != id) {
            return false;
        }
        if done {
            *pending = Pending::default();
        } else {
            pending.heartbeat += 1;
        }
        true
    }
    pub fn reset(&self) {
        *self.0.lock().unwrap() = Pending::default();
    }
    pub fn accepts(&self, id: &str, quit: bool) -> bool {
        let pending = self.0.lock().unwrap();
        !pending.fallback
            && pending
                .intent
                .as_ref()
                .is_some_and(|i| i.id == id && i.quit == quit)
    }
}

pub fn request(app: &tauri::AppHandle, quit: bool) {
    let registry = app.state::<WorkspaceWindows>();
    if app.state::<ExitState>().closing.load(Ordering::SeqCst)
        || registry.working.lock().unwrap().shutting_down
    {
        return;
    }
    let id = uuid::Uuid::new_v4().to_string();
    {
        let mut pending = registry.close.0.lock().unwrap();
        if pending.intent.is_some() {
            return;
        }
        pending.intent = Some(Intent {
            id: id.clone(),
            quit,
        });
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = crate::window_presentation::focus(app, &window);
    }
    registry.close.deliver(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut observed = 0;
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(6)).await;
            let registry = app.state::<WorkspaceWindows>();
            // Once native retirement is committed the renderer is expected
            // to stop acknowledging. Do not open a second confirmation.
            if registry.working.lock().unwrap().shutting_down {
                continue;
            }
            let mut pending = registry.close.0.lock().unwrap();
            if pending.intent.as_ref().is_none_or(|i| i.id != id) {
                return;
            }
            if observed != pending.heartbeat {
                observed = pending.heartbeat;
                continue;
            }
            pending.fallback = true;
            break;
        }
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let action = if quit { "Quit Nimrod" } else { "Close window" };
        let host = app.clone();
        app.dialog().message("The main window is not responding. Agents may still be working. Closing may lose edits that have not reached native storage.")
            .parent(&window).title("Nimrod is not responding")
            .buttons(MessageDialogButtons::OkCancelCustom(action.into(),"Cancel".into())).show(move |confirmed|{
                let registry=host.state::<WorkspaceWindows>();
                {
                    let mut pending=registry.close.0.lock().unwrap();
                    if pending.intent.as_ref().is_none_or(|i|i.id!=id){return}
                    *pending=Pending::default();
                }
                if !confirmed || registry.working.lock().unwrap().shutting_down {return}
                if quit {crate::commit_exit(&host);}
                else if let Some(main)=host.get_webview_window("main") {
                    crate::window_state::save(&main.as_ref().window());
                    // Destruction fences every incarnation before the async sweep.
                    let _=main.destroy();
                }
            });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ack_does_not_escalate_close_to_quit_or_commit_a_stale_review() {
        let c = Coordinator::default();
        c.0.lock().unwrap().intent = Some(Intent {
            id: "one".into(),
            quit: false,
        });
        assert!(!c.acknowledge("old", true));
        assert!(c.acknowledge("one", false));
        assert!(!c.accepts("one", true));
        assert!(c.accepts("one", false));
        assert!(c.acknowledge("one", true));
        assert!(!c.accepts("one", false));
    }
}
