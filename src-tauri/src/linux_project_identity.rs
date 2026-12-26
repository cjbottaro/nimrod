//! Set the shell identity of one GTK Wayland toplevel, not the GTK application.
use gtk::{glib::translate::from_glib, prelude::*};
use std::{
    cell::RefCell,
    ffi::{CString, c_char},
    rc::Rc,
};

const WINDOW_ID: &str = "nimrod-project-desktop-app-id";

#[link(name = "gdk-3")]
unsafe extern "C" {
    fn gdk_wayland_display_get_type() -> gtk::glib::ffi::GType;
    // GTK 3.24.22+; the C API returns void (gdkwayland-sys 0.18 declares gboolean).
    fn gdk_wayland_window_set_application_id(
        window: *mut gtk::gdk::ffi::GdkWindow,
        application_id: *const c_char,
    );
}

fn supported(window: &gtk::ApplicationWindow) -> bool {
    // SAFETY: GDK's registered Wayland display type; checked against the actual
    // window backend, not the session environment (which can also host XWayland).
    let wayland: gtk::glib::Type = unsafe { from_glib(gdk_wayland_display_get_type()) };
    gtk::prelude::WidgetExt::display(window)
        .type_()
        .is_a(wayland)
}

fn set_id(window: &gtk::ApplicationWindow, id: &CString) {
    if let Some(surface) = window.window() {
        // SAFETY: The caller checked the Wayland backend. The live GdkWindow
        // and the NUL-terminated ID both outlive this main-thread call.
        unsafe { gdk_wayland_window_set_application_id(surface.as_ptr(), id.as_ptr()) };
    }
}

/// Call on GTK's main thread. The marker exists only after a Wayland ID is installed.
pub fn is_separate(window: &gtk::ApplicationWindow) -> bool {
    // SAFETY: This module owns the key and uses this same type in `install`.
    unsafe { window.data::<Rc<RefCell<CString>>>(WINDOW_ID) }.is_some()
}

pub fn install(window: &tauri::WebviewWindow, id: String) -> tauri::Result<()> {
    let target = window.clone();
    window.run_on_main_thread(move || {
        let Ok(native) = target.gtk_window() else {
            return;
        };
        if !supported(&native) {
            return;
        }
        let Ok(id) = CString::new(id) else { return };
        if native.is_mapped() {
            set_id(&native, &id);
        }
        // SAFETY: Only this module uses this object-data key. The GTK object
        // owns the Rc and no code replaces or removes it after installation.
        if let Some(saved) = unsafe { native.data::<Rc<RefCell<CString>>>(WINDOW_ID) } {
            unsafe { saved.as_ref() }.replace(id);
            return;
        }
        let saved = Rc::new(RefCell::new(id));
        unsafe { native.set_data(WINDOW_ID, saved.clone()) };
        // GTK recreates the xdg_toplevel on remap. Its default map handler
        // creates the role and sets the default ID before we replace it.
        native.connect_local("map", true, move |values| {
            if let Ok(window) = values[0].get::<gtk::ApplicationWindow>() {
                set_id(&window, &saved.borrow());
            }
            None
        });
    })
}
