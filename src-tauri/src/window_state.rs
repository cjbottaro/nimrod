//! Native window geometry is app-managed state, not an application preference.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub(crate) struct Geometry {
    width: f64,
    height: f64,
    x: i32,
    y: i32,
    maximized: bool,
}
pub struct WindowStates {
    cache: Mutex<HashMap<String, Geometry>>,
    wayland: bool,
}

impl WindowStates {
    /// Called from Tauri setup, on the UI thread, with GDK initialized.
    pub fn new() -> Self {
        #[cfg(target_os = "linux")]
        let wayland = {
            use gtk::glib::object::ObjectExt;
            gtk::gdk::Display::default()
                .is_some_and(|display| display.type_().name() == "GdkWaylandDisplay")
        };
        #[cfg(not(target_os = "linux"))]
        let wayland = false;
        Self {
            cache: Mutex::default(),
            wayland,
        }
    }
}

fn key(cwd: Option<&Path>) -> String {
    format!(
        "window:{}",
        cwd.map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| "welcome".into())
    )
}

pub fn capture(window: &tauri::Window) {
    if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
        return;
    }
    match window.is_maximized() {
        Ok(true) => {
            // Retain the last normal bounds, but remember the new window mode.
            if let Some(geometry) = window
                .app_handle()
                .state::<WindowStates>()
                .cache
                .lock()
                .unwrap()
                .get_mut(window.label())
            {
                geometry.maximized = true;
            }
            return;
        }
        Ok(false) => {}
        Err(error) => {
            eprintln!("Nimrod geometry capture: {error}");
            return;
        }
    }
    let state = window.app_handle().state::<WindowStates>();
    if let Some(geometry) = normal_bounds(window, state.wayland) {
        state
            .cache
            .lock()
            .unwrap()
            .insert(window.label().into(), geometry);
    }
}

fn normal_bounds(window: &tauri::Window, wayland: bool) -> Option<Geometry> {
    #[cfg(target_os = "linux")]
    if wayland {
        let (width, height) = wayland_content_size(window)?;
        // Keep the existing on-disk format; these are not desktop coordinates.
        return Some(Geometry {
            width: f64::from(width),
            height: f64::from(height),
            x: 0,
            y: 0,
            maximized: false,
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = wayland;
    let size = window
        .inner_size()
        .ok()?
        .to_logical::<f64>(window.scale_factor().ok()?);
    let position = window.outer_position().ok()?;
    Some(Geometry {
        width: size.width,
        height: size.height,
        x: position.x,
        y: position.y,
        maximized: false,
    })
}

#[cfg(target_os = "linux")]
fn wayland_content_size(window: &tauri::Window) -> Option<(i32, i32)> {
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    // Tao's configure-event size can include CSD. GTK resize accepts a
    // client size; read the matching logical size to avoid adding CSD again.
    // Like Tauri's native window getters, dispatch inline on the UI thread
    // or wait for its reply when capture was requested by a worker.
    let (send, receive) = std::sync::mpsc::channel();
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let size = target.gtk_window().ok().and_then(|native| {
                if !native.is_mapped() {
                    return None;
                }
                let (width, height) = native.size();
                (width > 0 && height > 0).then_some((width, height))
            });
            let _ = send.send(size);
        })
        .ok()?;
    receive.recv().ok().flatten()
}

pub fn save(window: &tauri::Window) {
    capture(window);
    let app = window.app_handle();
    let Some(mut geometry) = app
        .state::<WindowStates>()
        .cache
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
    else {
        return;
    };
    geometry.maximized = window.is_maximized().unwrap_or(false);
    let cwd = app
        .state::<crate::WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.label())
        .cloned();
    let mut entries = serde_json::Map::new();
    entries.insert(key(cwd.as_deref()), serde_json::to_value(geometry).unwrap());
    if let Err(error) = app
        .state::<crate::preferences::Preferences>()
        .update_state(entries)
    {
        eprintln!("Nimrod window state: {error}");
    }
}

fn cached_entries(
    cache: &HashMap<String, Geometry>,
    directories: &HashMap<String, PathBuf>,
) -> serde_json::Map<String, serde_json::Value> {
    cache
        .iter()
        .filter_map(|(label, geometry)| {
            if !valid(geometry) {
                return None;
            }
            let cwd = directories.get(label);
            // A forgotten project must not be reclassified as the welcome window.
            if cwd.is_none() && label != "main" {
                return None;
            }
            Some((
                key(cwd.map(PathBuf::as_path)),
                serde_json::to_value(geometry).unwrap(),
            ))
        })
        .collect()
}

/// AppKit termination (for example Dock Quit) can deliver only RunEvent::Exit.
/// Flush the last event-captured geometry there without querying dying windows
/// or relying on a cancellable exit request / an asynchronous task.
pub fn save_cached(app: &tauri::AppHandle) {
    let cache = app.state::<WindowStates>().cache.lock().unwrap().clone();
    let directories = app
        .state::<crate::WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .clone();
    let entries = cached_entries(&cache, &directories);
    if entries.is_empty() {
        return;
    }
    if let Err(error) = app
        .state::<crate::preferences::Preferences>()
        .update_state(entries)
    {
        eprintln!("Nimrod final window state: {error}");
    }
}

pub fn valid_for(geometry: &Geometry, minimum: (f64, f64)) -> bool {
    geometry.width.is_finite()
        && geometry.height.is_finite()
        && (minimum.0..=20_000.0).contains(&geometry.width)
        && (minimum.1..=20_000.0).contains(&geometry.height)
}

fn valid(geometry: &Geometry) -> bool {
    valid_for(geometry, PROJECT_MINIMUM)
}

pub fn cached(app: &tauri::AppHandle, label: &str) -> Option<Geometry> {
    app.state::<WindowStates>()
        .cache
        .lock()
        .unwrap()
        .get(label)
        .cloned()
}

const PROJECT_MINIMUM: (f64, f64) = (560.0, 420.0);

fn fit_wayland_height(height: f64, minimum: f64, work_heights: impl Iterator<Item = f64>) -> f64 {
    const FRAME_ALLOWANCE: f64 = 80.0;
    // Wayland chooses the starting output. Fit even the shortest candidate,
    // and leave room for window chrome and panels GTK may not account for.
    work_heights
        .filter(|height| height.is_finite() && *height > 0.0)
        .reduce(f64::min)
        .map_or(height, |available| {
            height.min((available - FRAME_ALLOWANCE).max(minimum))
        })
}

fn fit_wayland_geometry(app: &tauri::AppHandle, geometry: &mut Geometry, minimum: f64) {
    let monitors = app.available_monitors().unwrap_or_default();
    let heights = monitors.iter().map(|monitor| {
        let physical = monitor.work_area().size.height;
        let physical = if physical == 0 {
            monitor.size().height
        } else {
            physical
        };
        f64::from(physical) / monitor.scale_factor()
    });
    geometry.height = fit_wayland_height(geometry.height, minimum, heights);
}

fn load(app: &tauri::AppHandle, cwd: Option<&Path>) -> Option<Geometry> {
    let snapshot = app.state::<crate::preferences::Preferences>().snapshot();
    let value = snapshot.state.get(&key(cwd))?;
    serde_json::from_value(value.clone()).ok()
}

pub fn restore(window: &tauri::WebviewWindow, cwd: Option<&Path>) {
    if let Some(geometry) = load(window.app_handle(), cwd) {
        restore_geometry(window, geometry, PROJECT_MINIMUM);
    }
}

/// Give GTK the saved logical dimensions before mapping a new Wayland
/// toplevel. An already-mounted welcome window still uses restore on rebind.
pub fn prepare_project<'a>(
    builder: tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>,
    app: &tauri::AppHandle,
    cwd: Option<&Path>,
) -> (
    tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>,
    impl FnOnce(&tauri::WebviewWindow) + use<>,
) {
    let mut geometry = load(app, cwd).filter(valid);
    let wayland = app.state::<WindowStates>().wayland;
    let builder = match &mut geometry {
        Some(size) if wayland => {
            fit_wayland_geometry(app, size, PROJECT_MINIMUM.1);
            builder.inner_size(size.width, size.height)
        }
        _ => builder,
    };
    (builder, move |window| {
        if let Some(geometry) = geometry {
            if wayland {
                // Size was set in the builder. Seed normal bounds before maximizing.
                remember_restored(window, geometry);
            } else {
                restore_geometry(window, geometry, PROJECT_MINIMUM);
            }
        }
    })
}

pub fn restore_geometry(
    window: &tauri::WebviewWindow,
    mut geometry: Geometry,
    minimum: (f64, f64),
) {
    let app = window.app_handle();
    if !valid_for(&geometry, minimum) {
        return;
    }
    if app.state::<WindowStates>().wayland {
        // Fit the requested height without attempting placement.
        fit_wayland_geometry(app, &mut geometry, minimum.1);
        let _ = window.set_size(tauri::LogicalSize::new(geometry.width, geometry.height));
        remember_restored(window, geometry);
        return;
    }
    // Placement is physical; dimensions are logical so changing DPI doesn't shrink the UI.
    // If the remembered display disappeared, center on the current display instead.
    let monitors = window.available_monitors().unwrap_or_default();
    let monitor = monitors.iter().find(|monitor| {
        let position = monitor.position();
        let size = monitor.size();
        let x = i64::from(geometry.x);
        let y = i64::from(geometry.y);
        x >= i64::from(position.x)
            && y >= i64::from(position.y)
            && x + 100 <= i64::from(position.x) + i64::from(size.width)
            && y + 100 <= i64::from(position.y) + i64::from(size.height)
    });
    let fallback = window.current_monitor().ok().flatten();
    if let Some(screen) = monitor.or(fallback.as_ref()) {
        let available = screen.size().to_logical::<f64>(screen.scale_factor());
        geometry.width = geometry.width.min((available.width - 40.0).max(minimum.0));
        geometry.height = geometry
            .height
            .min((available.height - 80.0).max(minimum.1));
        if monitor.is_some() {
            geometry.x = geometry.x.min(screen.position().x.saturating_add(
                (f64::from(screen.size().width) - geometry.width * screen.scale_factor()).max(0.0)
                    as i32,
            ));
            geometry.y = geometry.y.min(screen.position().y.saturating_add(
                (f64::from(screen.size().height) - geometry.height * screen.scale_factor()).max(0.0)
                    as i32,
            ));
        }
    }
    let _ = window.set_size(tauri::LogicalSize::new(geometry.width, geometry.height));
    if monitor.is_some() {
        let _ = window.set_position(tauri::PhysicalPosition::new(geometry.x, geometry.y));
    } else {
        let _ = window.center();
    }
    remember_restored(window, geometry);
}

fn remember_restored(window: &tauri::WebviewWindow, geometry: Geometry) {
    let maximized = geometry.maximized;
    window
        .app_handle()
        .state::<WindowStates>()
        .cache
        .lock()
        .unwrap()
        .insert(window.label().into(), geometry);
    if maximized {
        let _ = window.maximize();
    }
}

pub fn forget(window: &tauri::Window) {
    window
        .app_handle()
        .state::<WindowStates>()
        .cache
        .lock()
        .unwrap()
        .remove(window.label());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn final_exit_flush_uses_cached_geometry_and_canonical_project_keys() {
        let cache = HashMap::from([
            (
                "workspace-0".into(),
                Geometry {
                    width: 900.0,
                    height: 640.0,
                    x: 120,
                    y: 80,
                    maximized: false,
                },
            ),
            (
                "workspace-1".into(),
                Geometry {
                    width: 1200.0,
                    height: 900.0,
                    x: -1500,
                    y: 200,
                    maximized: true,
                },
            ),
            (
                "orphan".into(),
                Geometry {
                    width: 1100.0,
                    height: 800.0,
                    x: 0,
                    y: 0,
                    maximized: false,
                },
            ),
        ]);
        let directories = HashMap::from([
            ("workspace-0".into(), PathBuf::from("/project/a")),
            ("workspace-1".into(), PathBuf::from("/project/b")),
        ]);
        let entries = cached_entries(&cache, &directories);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries["window:/project/a"]["width"], 900.0);
        assert_eq!(entries["window:/project/a"]["x"], 120);
        assert_eq!(entries["window:/project/b"]["maximized"], true);
        assert!(!entries.contains_key("window:welcome"));
    }
    #[test]
    fn wayland_restore_height_reserves_chrome_without_guessing_an_output() {
        let fit = |height, heights: &[f64]| {
            fit_wayland_height(height, PROJECT_MINIMUM.1, heights.iter().copied())
        };
        assert_eq!(fit(1080.0, &[1080.0]), 1000.0);
        assert_eq!(fit(1440.0, &[1440.0, 900.0]), 820.0);
        assert_eq!(fit(640.0, &[1440.0, 900.0]), 640.0);
        assert_eq!(fit(640.0, &[460.0]), PROJECT_MINIMUM.1);
        assert_eq!(fit(640.0, &[0.0, f64::NAN]), 640.0);
    }

    #[test]
    fn geometry_is_project_scoped_and_bounded() {
        assert_ne!(key(Some(Path::new("/a"))), key(Some(Path::new("/b"))));
        let mut geometry = Geometry {
            width: 1100.0,
            height: 800.0,
            x: -1000,
            y: 0,
            maximized: false,
        };
        assert!(valid(&geometry));
        geometry.width = f64::NAN;
        assert!(!valid(&geometry));
        geometry.width = 1100.0;
        geometry.height = 0.0;
        assert!(!valid(&geometry));
    }
}
