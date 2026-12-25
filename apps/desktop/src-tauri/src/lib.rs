use rand::RngCore;
use serde::Serialize;
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, WebviewWindowBuilder};

mod links;
mod window_controls;

const SHELL_API_VERSION: u32 = 1;

#[derive(Clone, Serialize)]
struct ServerInfo {
    port: u16,
    token: String,
    shell_api_version: u32,
}

struct SidecarState {
    info: ServerInfo,
    child: Mutex<Option<Child>>,
}

fn generate_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn pick_open_port() -> u16 {
    if cfg!(debug_assertions) {
        return 1421;
    }
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(1421)
}

fn spawn_bun_core(port: u16, token: &str) -> Option<Child> {
    if cfg!(debug_assertions) {
        return None;
    }

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));
    let sidecar = exe_dir.join("vibeness-server");

    Command::new(sidecar)
        .env("VIBENESS_PORT", port.to_string())
        .env("VIBENESS_TOKEN", token)
        // Started from Finder, an app has "/" as its folder and almost nothing in PATH.
        .env("VIBENESS_PACKAGED", "1")
        // Never written to. When this process ends in any way, it closes, and the core ends, too.
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit())
        .spawn()
        .ok()
}

#[tauri::command]
fn get_server_info(state: tauri::State<'_, SidecarState>) -> ServerInfo {
    state.info.clone()
}

#[tauri::command]
fn restart_server(state: tauri::State<'_, SidecarState>) -> bool {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut c) = guard.take() {
            let _ = c.kill();
        }
        *guard = spawn_bun_core(state.info.port, &state.info.token);
        return true;
    }
    false
}

#[tauri::command]
fn rollback_safe() -> Result<String, String> {
    let repo = std::env::var("VIBENESS_SOURCE_ROOT").unwrap_or_else(|_| ".".to_string());
    let tags_out = Command::new("git")
        .args(["tag", "-l", "vibeness-safe-*", "--sort=-creatordate"])
        .current_dir(&repo)
        .output()
        .map_err(|e| e.to_string())?;
    let latest_tag = String::from_utf8_lossy(&tags_out.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if latest_tag.is_empty() {
        return Err("No vibeness-safe-* checkpoint tag found".to_string());
    }
    let _ = Command::new("git")
        .args(["reset", "--hard", &latest_tag])
        .current_dir(&repo)
        .status();
    Ok(latest_tag)
}

/// macOS corrects what is typed into any web view: spelling, quotes, dashes, capitals, predictions. Here the
/// text stays as typed. These settings are of this application only, not of the system.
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before the first web view, which reads them once.
    #[cfg(target_os = "macos")]
    keep_text_as_typed();

    let port = pick_open_port();
    let token = generate_token();
    let child = spawn_bun_core(port, &token);

    let state = SidecarState {
        info: ServerInfo {
            port,
            token,
            shell_api_version: SHELL_API_VERSION,
        },
        child: Mutex::new(child),
    };

    tauri::Builder::default()
        // The window opens at the size and place it was left in.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(state)
        .manage(window_controls::WindowControlsState::default())
        .setup(|app| {
            // Not made from the settings alone (`"create": false`): links need a say in it.
            let config = app.config().app.windows.first().expect("a window in tauri.conf.json").clone();
            let window = WebviewWindowBuilder::from_config(app.handle(), &config)?
                .initialization_script_for_all_frames(links::SCRIPT)
                .on_new_window(|url, _features| {
                    links::open_outside(&url);
                    NewWindowResponse::Deny
                })
                .build()?;
            window_controls::follow(app.handle(), &window);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Full screen comes and goes with a resize; another screen may have another scale.
            if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }) {
                if let Some(window) = window.app_handle().get_webview_window(window.label()) {
                    window_controls::update(&window);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_server_info,
            restart_server,
            rollback_safe,
            window_controls::window_controls
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Vibeness Tauri shell")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(st) = app_handle.try_state::<SidecarState>() {
                    if let Ok(mut guard) = st.child.lock() {
                        if let Some(mut c) = guard.take() {
                            let _ = c.kill();
                        }
                    }
                }
            }
        });
}
