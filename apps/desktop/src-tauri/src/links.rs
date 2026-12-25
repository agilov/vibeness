//! Links open in the system's browser, never in the window of the app.

use std::process::{Command, Stdio};
use tauri::Url;

/// Makes links ask for a new window, in every frame.
pub const SCRIPT: &str = include_str!("links.js");

/// Nothing else is passed on to the system: a page must not start programs with a `file:` or an own scheme.
fn may_open(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto" | "tel")
}

pub fn open_outside(url: &Url) {
    if !may_open(url) {
        return;
    }
    // As one argument and without a shell, so nothing in the address is read as a command.
    #[cfg(target_os = "macos")]
    let mut command = Command::new("open");
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut c = Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut command = Command::new("xdg-open");

    let started = command.arg(url.as_str()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
    if let Ok(mut child) = started {
        std::thread::spawn(move || child.wait());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_addresses_leave_the_app() {
        let may = |url: &str| may_open(&Url::parse(url).unwrap());
        assert!(may("https://example.com/a?b=c") && may("http://localhost:3000") && may("mailto:a@b.c"));
        assert!(!may("file:///etc/passwd") && !may("javascript:alert(1)") && !may("vscode://x") && !may("tauri://localhost"));
    }
}
