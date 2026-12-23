fn main() {
    // The icon is built into the program, but Cargo does not know that by itself.
    println!("cargo:rerun-if-changed=icons");
    println!(
        "cargo:rustc-env=VIBENESS_ICON={:?}",
        std::fs::metadata("icons/icon.png").and_then(|m| m.modified()).ok()
    );
    tauri_build::build()
}
