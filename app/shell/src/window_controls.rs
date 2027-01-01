//! Where the window's own buttons are over the page, so the page can keep clear of them.
//!
//! The page cannot know it: whether the title bar is drawn over the content, where the buttons were put,
//! whether they are hidden in full screen. The window knows, so it measures the buttons and says so. In
//! Chromium the page would read the same from `env(titlebar-area-*)`; WebKit has no such thing.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};

/// The buttons, in CSS pixels from the top left corner of the page.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct WindowControls {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

/// What the page of each window was last told. None: no buttons over the page.
#[derive(Default)]
pub struct WindowControlsState(Mutex<HashMap<String, Option<WindowControls>>>);

/// A page that was loaded knows nothing yet.
pub fn tell(window: &WebviewWindow) {
    let now = window.state::<WindowControlsState>().0.lock().unwrap().get(window.label()).copied().flatten();
    crate::show_controls(window, &serde_json::to_string(&now).unwrap_or("null".into()));
}

pub fn forget(app: &AppHandle, label: &str) {
    app.state::<WindowControlsState>().0.lock().unwrap().remove(label);
}

/// Measures the buttons again and tells the page if they are elsewhere now. On the main thread.
pub fn update(window: &WebviewWindow) {
    let now = measure(window);
    let before = window.state::<WindowControlsState>().0.lock().unwrap().insert(window.label().to_string(), now);
    if before != Some(now) {
        tell(window);
    }
}

/// From now on, each move of the buttons reaches the page. AppKit and Tauri move them without resizing
/// the window: at its first drawing, on leaving full screen.
#[cfg(target_os = "macos")]
pub fn follow(app: &AppHandle, window: &WebviewWindow) {
    use block2::RcBlock;
    use objc2_app_kit::{NSViewFrameDidChangeNotification, NSWindowButton};
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    use std::ptr::NonNull;

    let Some(ns_window) = ns_window(window) else { return };
    // The last of the three that Tauri places.
    let Some(zoom) = ns_window.standardWindowButton(NSWindowButton::ZoomButton) else { return };
    zoom.setPostsFrameChangedNotifications(true);

    let app = app.clone();
    let label = window.label().to_string();
    let block = RcBlock::new(move |_: NonNull<NSNotification>| {
        if let Some(window) = app.get_webview_window(&label) {
            update(&window);
        }
    });
    // The center keeps the observer for as long as the app runs.
    let _observer = unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSViewFrameDidChangeNotification),
            Some(&zoom),
            None,
            &block,
        )
    };
    update(window);
}

#[cfg(not(target_os = "macos"))]
pub fn follow(_app: &AppHandle, _window: &WebviewWindow) {}

#[cfg(target_os = "macos")]
fn ns_window(window: &WebviewWindow) -> Option<&objc2_app_kit::NSWindow> {
    let ptr = window.ns_window().ok()?;
    // Lives as long as the window, which outlives this call.
    unsafe { (ptr as *const objc2_app_kit::NSWindow).as_ref() }
}

#[cfg(target_os = "macos")]
fn measure(window: &WebviewWindow) -> Option<WindowControls> {
    use objc2_app_kit::{NSWindowButton, NSWindowStyleMask};

    let ns_window = ns_window(window)?;
    let mask = ns_window.styleMask();
    // The title bar has a strip of its own, or the buttons are away in full screen.
    if !mask.contains(NSWindowStyleMask::FullSizeContentView) || mask.contains(NSWindowStyleMask::FullScreen) {
        return None;
    }
    let close = ns_window.standardWindowButton(NSWindowButton::CloseButton)?;
    let zoom = ns_window.standardWindowButton(NSWindowButton::ZoomButton)?;
    if close.isHiddenOrHasHiddenAncestor() {
        return None;
    }
    // In the window's coordinates, which start at its bottom left; the page fills the window.
    let first = close.convertRect_toView(close.bounds(), None);
    let last = zoom.convertRect_toView(zoom.bounds(), None);
    let height = ns_window.contentView()?.frame().size.height;
    Some(WindowControls {
        left: first.origin.x,
        top: height - (first.origin.y + first.size.height),
        width: last.origin.x + last.size.width - first.origin.x,
        height: first.size.height,
    })
}

#[cfg(not(target_os = "macos"))]
fn measure(_window: &WebviewWindow) -> Option<WindowControls> {
    None
}
