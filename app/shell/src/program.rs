//! The program behind the window: it is started, tells its address in its first line, and ends with the window.

use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url};

/// The program itself waits for its core and for agents: about four seconds at most. Then it may put
/// a new application in the place of this one.
const ENDS_WITHIN: Duration = Duration::from_secs(12);

#[derive(Default)]
struct State {
    child: Option<Child>,
    /// Never written to. When it closes, the program ends, also after a crash of this one.
    _stdin: Option<ChildStdin>,
    url: Option<Url>,
    failure: Option<String>,
    quitting: bool,
    /// The program has a new application, which takes the place of this one when the program ends.
    opens_again: bool,
}

#[derive(Default)]
pub struct Program(Mutex<State>);

fn log_file(app: &AppHandle) -> Option<PathBuf> {
    let folder = app.path().app_log_dir().ok()?;
    std::fs::create_dir_all(&folder).ok()?;
    Some(folder.join("program.log"))
}

/// The last it has said.
fn last_words(app: &AppHandle) -> String {
    let read = || -> Option<String> {
        let mut file = File::open(log_file(app)?).ok()?;
        let length = file.metadata().ok()?.len();
        file.seek(SeekFrom::Start(length.saturating_sub(3000))).ok()?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).ok()?;
        Some(String::from_utf8_lossy(&bytes).trim().to_string())
    };
    read().unwrap_or_default()
}

fn spawn(app: &AppHandle) -> Result<Child, String> {
    let beside = std::env::current_exe().map_err(|e| e.to_string())?;
    let program = beside.with_file_name(format!("vibeness{}", std::env::consts::EXE_SUFFIX));
    let release = app.path().resource_dir().map_err(|e| e.to_string())?.join("release");
    let log = log_file(app).and_then(|file| File::create(file).ok());
    Command::new(program)
        .arg("--release")
        .arg(release)
        .arg("--for-window")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log.map_or_else(Stdio::null, Stdio::from))
        .spawn()
        .map_err(|e| e.to_string())
}

/// Unless it runs already.
pub fn start(app: &AppHandle) {
    let program = app.state::<Program>();
    let mut state = program.0.lock().unwrap();
    if state.child.is_some() || state.quitting {
        return;
    }
    state.failure = None;
    let mut child = match spawn(app) {
        Ok(child) => child,
        Err(error) => {
            state.failure = Some(error);
            return;
        }
    };
    let stdout = child.stdout.take().expect("piped");
    state._stdin = child.stdin.take();
    state.child = Some(child);
    drop(state);

    let to_open = app.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            // The rest is read as well: nobody may write into a full pipe.
            let program = to_open.state::<Program>();
            let mut state = program.0.lock().unwrap();
            if state.url.is_some() {
                if line == "restart" {
                    state.opens_again = true;
                    drop(state);
                    to_open.exit(0);
                }
                continue;
            }
            let Some(url) = Url::parse(&line).ok().filter(|url| url.host_str() == Some("127.0.0.1")) else { continue };
            state.url = Some(url.clone());
            drop(state);
            crate::open(&to_open, url);
        }
    });

    let to_watch = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(200));
        let program = to_watch.state::<Program>();
        let mut state = program.0.lock().unwrap();
        if state.quitting {
            return;
        }
        let Some(child) = state.child.as_mut() else { return };
        let Ok(Some(status)) = child.try_wait() else { continue };
        let words = last_words(&to_watch);
        state.failure = Some(if words.is_empty() { status.to_string() } else { words });
        state.child = None;
        state._stdin = None;
        state.url = None;
        drop(state);
        return crate::open_start(&to_watch);
    });
}

pub fn failure(app: &AppHandle) -> Option<String> {
    app.state::<Program>().0.lock().unwrap().failure.clone()
}

/// Whether the window may go there: to its program, and nowhere else.
pub fn is_own(app: &AppHandle, url: &Url) -> bool {
    app.state::<Program>().0.lock().unwrap().url.as_ref().is_some_and(|own| own.origin() == url.origin())
}

/// Lets it end by itself, so that it can end its agents.
pub fn stop(app: &AppHandle) {
    let program = app.state::<Program>();
    let mut state = program.0.lock().unwrap();
    state.quitting = true;
    state._stdin = None;
    let opens_again = state.opens_again;
    let Some(mut child) = state.child.take() else { return };
    drop(state);
    wait_for(&mut child);
    if opens_again {
        open_application();
    }
}

/// Whatever is in the place of this application now. The system starts it, as if the user had.
fn open_application() {
    let Ok(program) = std::env::current_exe() else { return };
    // Vibeness.app/Contents/MacOS/vibeness-window
    let Some(folder) = program.ancestors().nth(3) else { return };
    let _ = Command::new("open").arg("-n").arg(folder).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

fn wait_for(child: &mut Child) {
    let start = Instant::now();
    while matches!(child.try_wait(), Ok(None)) {
        if start.elapsed() > ENDS_WITHIN {
            let _ = child.kill();
            let _ = child.wait();
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}
