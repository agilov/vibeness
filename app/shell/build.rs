fn main() {
    // Named here, a command is refused to every page that `main.rs` does not allow it.
    let commands = tauri_build::AppManifest::new().commands(&["failure", "start_again", "notify"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("the build of the window");
}
