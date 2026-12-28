use std::{collections::HashMap, sync::Mutex};
use tauri::{
    Emitter, Manager,
    menu::{ContextMenu, Menu, MenuItem, PredefinedMenuItem},
};

#[derive(Default)]
pub struct LinkMenus(Mutex<HashMap<String, Menu<tauri::Wry>>>);

const PREFIX: &str = "nimrod.transcript-link-menu:";

#[tauri::command]
pub fn popup_transcript_link_menu(
    window: tauri::Window,
    menus: tauri::State<'_, LinkMenus>,
    request: String,
    local: bool,
    x: f64,
    y: f64,
) -> Result<(), String> {
    if !(window.label() == "main" || window.label().starts_with("workspace-"))
        || uuid::Uuid::parse_str(&request).is_err()
        || !x.is_finite()
        || !y.is_finite()
    {
        return Err("Invalid Transcript link menu request".into());
    }
    let build = || -> tauri::Result<Menu<tauri::Wry>> {
        let menu = Menu::new(&window)?;
        for (action, label) in [("open", "Open Link"), ("copy", "Copy Link")] {
            let id = format!(
                "{PREFIX}{}",
                serde_json::json!([window.label(), request, action])
            );
            menu.append(&MenuItem::with_id(&window, id, label, true, None::<&str>)?)?;
        }
        if local {
            menu.append(&PredefinedMenuItem::separator(&window)?)?;
            let id = format!(
                "{PREFIX}{}",
                serde_json::json!([window.label(), request, "location"])
            );
            menu.append(&MenuItem::with_id(
                &window,
                id,
                "Open location",
                true,
                None::<&str>,
            )?)?;
        }
        Ok(menu)
    };
    let menu = build().map_err(|error| error.to_string())?;
    // GTK can return before dismissal; retain only the latest popup per window.
    menus
        .0
        .lock()
        .unwrap()
        .insert(window.label().into(), menu.clone());
    menu.popup_at(window, tauri::PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

pub fn dispatch(app: &tauri::AppHandle, id: &str) {
    let Some(payload) = id.strip_prefix(PREFIX) else {
        return;
    };
    let Ok([window, request, action]) = serde_json::from_str::<[String; 3]>(payload) else {
        return;
    };
    let _ = app.emit_to(
        tauri::EventTarget::webview_window(window),
        "nimrod-transcript-link-menu",
        serde_json::json!({ "request": request, "action": action }),
    );
}

pub fn forget(window: &tauri::Window) {
    window
        .state::<LinkMenus>()
        .0
        .lock()
        .unwrap()
        .remove(window.label());
}
