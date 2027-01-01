//! The window of the desktop, and as little else as possible: it starts the program, shows the page the program
//! serves, and ends the program. What the user sees and does is all in the release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::ipc::CapabilityBuilder;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

mod links;
mod notifications;
mod program;
mod window_controls;

const WINDOW: &str = "main";
/// Windows of single chats have this before the name of theirs.
const CHAT: &str = "chat-";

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
        .window(format!("{CHAT}*"))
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
    for window in chat_windows(app) {
        let _ = window.destroy();
    }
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

fn chat_windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_values().filter(|window| window.label().starts_with(CHAT)).collect()
}

/// The name of the window for the chat in this address. Only some signs may be in it.
fn label_of(url: &Url) -> Option<String> {
    let (_, chat) = url.query_pairs().find(|(name, _)| name == "chat")?;
    Some(format!("{CHAT}{}", chat.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect::<String>()))
}

/// The page asks for a window of a chat as any page does, with `window.open`. One that is there already comes to the front.
fn open_chat(app: &AppHandle, url: Url) {
    let Some(label) = label_of(&url) else { return };
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    let mut config = app.config().app.windows.first().expect("a window in tauri.conf.json").clone();
    config.label = label;
    config.url = WebviewUrl::External(url);
    (config.width, config.height, config.min_width) = (760.0, 820.0, Some(420.0));
    let count = chat_windows(app).len() as f64;
    let beside = app.get_webview_window(WINDOW).and_then(|main| Some(main.outer_position().ok()?.to_logical::<f64>(main.scale_factor().ok()?)));
    if let Some(at) = beside {
        // Not exactly above each other, or one would hide the other.
        (config.x, config.y) = (Some(at.x + 40.0 * (count + 1.0)), Some(at.y + 40.0 * (count + 1.0)));
    }
    match build(app, &config) {
        Ok(window) => {
            let _ = window.set_focus();
        }
        Err(error) => eprintln!("The window of the chat cannot be opened: {error}"),
    }
}

/// Every window of ours: it shows the page of the program and nothing else, and links leave it.
fn build(app: &AppHandle, config: &WindowConfig) -> tauri::Result<WebviewWindow> {
    let (handle, to_open) = (app.clone(), app.clone());
    let window = WebviewWindowBuilder::from_config(app, config)?
        .initialization_script_for_all_frames(links::SCRIPT)
        .on_new_window(move |url, _features| {
            if program::is_own(&to_open, &url) {
                // Not while the web view waits for the answer.
                let app = to_open.clone();
                std::thread::spawn(move || {
                    let to_open = app.clone();
                    let _ = app.run_on_main_thread(move || open_chat(&to_open, url));
                });
            } else {
                links::open_outside(&url);
            }
            NewWindowResponse::Deny
        })
        .on_navigation(move |url| is_start(url) || url.scheme() == "about" || program::is_own(&handle, url) || is_here(url))
        .on_document_title_changed(|window, title| {
            // The system lists its windows by their names.
            if window.label().starts_with(CHAT) {
                let _ = window.set_title(&title);
            }
        })
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Finished && window.label() == WINDOW {
                notifications::tell(window.app_handle());
            }
            window_controls::tell(&window);
        })
        .build()?;
    window_controls::follow(app, &window);
    Ok(window)
}

/// `controls`: as JSON, the place of the window's own buttons or null.
pub fn show_controls(window: &WebviewWindow, controls: &str) {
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
        // The window opens at the size and place it was left in. Those of chats come and go.
        .plugin(tauri_plugin_window_state::Builder::default().with_filter(|label| label == WINDOW).build())
        .manage(program::Program::default())
        .manage(notifications::Clicked::default())
        .manage(window_controls::WindowControlsState::default())
        .setup(|app| {
            let config = app.config().app.windows.first().expect("a window in tauri.conf.json").clone();
            // The page of the shell itself.
            app.add_capability(CapabilityBuilder::new("start").window(WINDOW).permission("allow-failure").permission("allow-start-again"))?;
            notifications::follow(app.handle());
            build(app.handle(), &config)?;
            program::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                window_controls::forget(window.app_handle(), window.label());
                // As ever, closing the window ends Vibeness, whatever was opened from it.
                if window.label() == WINDOW {
                    window.app_handle().exit(0);
                }
            }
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
    fn a_chat_has_one_window() {
        let label = |url: &str| label_of(&Url::parse(url).unwrap());
        assert_eq!(label("http://127.0.0.1:4100/?chat=box~a-1%2F&profile=default#key").as_deref(), Some("chat-box_a-1_"));
        assert_eq!(label("http://127.0.0.1:4100/#key"), None);
    }

    #[test]
    fn frames_show_only_this_computer() {
        let here = |url: &str| is_here(&Url::parse(url).unwrap());
        assert!(here("http://localhost:3000/a") && here("https://shop.localhost/") && here("http://127.0.0.1:5173") && here("http://[::1]:80"));
        assert!(!here("https://example.com") && !here("http://localhost.example.com") && !here("http://10.0.0.1") && !here("file:///etc/passwd"));
    }
}
