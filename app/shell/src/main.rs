//! The window of the desktop, and as little else as possible: it starts the program, shows the page the program
//! serves, and ends the program. What the user sees and does is all in the release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::ipc::CapabilityBuilder;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Listener, Manager, Url, WebviewWindow, WebviewWindowBuilder, WindowEvent};

mod links;
mod notifications;
mod program;
mod window_controls;

const WINDOW: &str = "main";

#[tauri::command]
fn failure(app: AppHandle) -> Option<String> {
    program::failure(&app)
}

#[tauri::command]
fn start_again(app: AppHandle) {
    program::start(&app);
}

/// The page of the program. It may move the window by its header and show notifications, and nothing else of the system.
pub fn open(app: &AppHandle, url: Url) {
    let page = CapabilityBuilder::new("page")
        .local(false)
        .remote(url.origin().ascii_serialization())
        .window(WINDOW)
        .permission("core:window:allow-start-dragging")
        .permission("core:window:allow-internal-toggle-maximize")
        .permission("allow-notify");
    if let Err(error) = app.add_capability(page) {
        eprintln!("The window cannot be moved by its header: {error}");
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.navigate(url);
    }
}

/// The page of the shell itself, which says why there is no other.
pub fn open_start(app: &AppHandle) {
    let address = if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" };
    if let (Some(window), Ok(url)) = (app.get_webview_window(WINDOW), Url::parse(address)) {
        let _ = window.navigate(url);
    }
}

fn is_start(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

/// A dev server that the page shows in a frame. The shell hears of frames as of the window itself, and cannot tell which one it is. The window is
/// safe all the same: `links.js` takes the links out of it, and the frame may not move what is around it.
fn is_here(url: &Url) -> bool {
    let name = url.host_str().unwrap_or_default();
    matches!(url.scheme(), "http" | "https") && (name == "localhost" || name.ends_with(".localhost") || name == "[::1]" || name.parse::<std::net::Ipv4Addr>().is_ok_and(|ip| ip.is_loopback()))
}

/// `controls`: as JSON, the place of the window's own buttons or null.
fn show_controls(window: &WebviewWindow, controls: &str) {
    let _ = window.eval(format!("{}({controls})", include_str!("controls.js").trim_end()));
}

/// macOS corrects what is typed into any web view. Here the text stays as typed; these settings are of this
/// application only.
#[cfg(target_os = "macos")]
fn keep_text_as_typed() {
    use objc2_foundation::{NSString, NSUserDefaults};
    let defaults = NSUserDefaults::standardUserDefaults();
    for name in [
        "WebAutomaticSpellingCorrectionEnabled",
        "WebAutomaticTextReplacementEnabled",
        "WebAutomaticQuoteSubstitutionEnabled",
        "WebAutomaticDashSubstitutionEnabled",
        "WebContinuousSpellCheckingEnabled",
        "NSAutomaticSpellingCorrectionEnabled",
        "NSAutomaticTextReplacementEnabled",
        "NSAutomaticQuoteSubstitutionEnabled",
        "NSAutomaticDashSubstitutionEnabled",
        "NSAutomaticPeriodSubstitutionEnabled",
        "NSAutomaticCapitalizationEnabled",
        "NSAutomaticInlinePredictionEnabled",
    ] {
        defaults.setBool_forKey(false, &NSString::from_str(name));
    }
}

fn main() {
    // Before the first web view, which reads them once.
    #[cfg(target_os = "macos")]
    keep_text_as_typed();

    tauri::Builder::default()
        // The window opens at the size and place it was left in.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(program::Program::default())
        .manage(notifications::Clicked::default())
        .manage(window_controls::WindowControlsState::default())
        .setup(|app| {
            let config = app.config().app.windows.first().expect("a window in tauri.conf.json").clone();
            let handle = app.handle().clone();
            // The page of the shell itself.
            app.add_capability(CapabilityBuilder::new("start").window(WINDOW).permission("allow-failure").permission("allow-start-again"))?;
            notifications::follow(app.handle());
            let window = WebviewWindowBuilder::from_config(app.handle(), &config)?
                .initialization_script_for_all_frames(links::SCRIPT)
                .on_new_window(|url, _features| {
                    links::open_outside(&url);
                    NewWindowResponse::Deny
                })
                .on_navigation(move |url| is_start(url) || url.scheme() == "about" || program::is_own(&handle, url) || is_here(url))
                .on_page_load(|window, load| {
                    if load.event() == PageLoadEvent::Finished {
                        notifications::tell(window.app_handle());
                    }
                    let controls = window_controls::window_controls(window.state());
                    show_controls(&window, &serde_json::to_string(&controls).unwrap_or("null".into()));
                })
                .build()?;
            let to_tell = window.clone();
            app.listen_any(window_controls::EVENT, move |event| show_controls(&to_tell, event.payload()));
            window_controls::follow(app.handle(), &window);
            program::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Full screen comes and goes with a resize; another screen may have another scale.
            if matches!(event, WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) {
                if let Some(window) = window.app_handle().get_webview_window(window.label()) {
                    window_controls::update(&window);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![failure, start_again, notifications::notify])
        .build(tauri::generate_context!())
        .expect("the window of Vibeness")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                program::stop(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_show_only_this_computer() {
        let here = |url: &str| is_here(&Url::parse(url).unwrap());
        assert!(here("http://localhost:3000/a") && here("https://shop.localhost/") && here("http://127.0.0.1:5173") && here("http://[::1]:80"));
        assert!(!here("https://example.com") && !here("http://localhost.example.com") && !here("http://10.0.0.1") && !here("file:///etc/passwd"));
    }
}
