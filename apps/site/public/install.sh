#!/usr/bin/env bash
# Installs Vibeness, or brings it up to date:  curl -fsSL https://vibeness.app/install.sh | bash
#
# It downloads the application from its releases on GitHub, compares it with the checksum there, and puts it into the folder of applications.
# VIBENESS_DIR names another folder, and VIBENESS_FROM another address to download from.
set -euo pipefail

# As a function, so that a download which breaks off in the middle runs nothing.
main() {
  local from="${VIBENESS_FROM:-https://github.com/agilov/vibeness/releases/latest/download}"
  local name="Vibeness-macos-arm64.tar.gz"

  [ "$(uname -s)" = Darwin ] || fail "There is only a Vibeness for macOS so far. On Linux it runs from source: https://github.com/agilov/vibeness"
  # Also in a terminal that pretends to be an Intel one.
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] || fail "This Mac has an Intel processor, and Vibeness needs Apple silicon."
  local system major minor
  system="$(sw_vers -productVersion)"
  major="${system%%.*}"
  minor="${system#*.}"
  minor="${minor%%.*}"
  { [ "$major" -gt 14 ] || { [ "$major" -eq 14 ] && [ "$minor" -ge 5 ]; }; } || fail "Vibeness needs macOS 14.5 or later. This is $system."

  local folder="${VIBENESS_DIR:-/Applications}"
  if [ -z "${VIBENESS_DIR:-}" ] && [ ! -w "$folder" ]; then folder="$HOME/Applications"; fi
  local app="$folder/Vibeness.app"
  # It reads its own files while it runs.
  if pgrep -f "^$app/Contents/MacOS/" >/dev/null 2>&1; then fail "Vibeness is open. Quit it, and run this again."; fi

  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  echo "Downloading Vibeness"
  curl -fL --progress-bar "$from/$name" -o "$work/$name" || fail "The download did not work: $from/$name"
  curl -fsSL "$from/$name.sha256" -o "$work/$name.sha256" || fail "The checksum could not be downloaded."
  (cd "$work" && shasum -a 256 -c "$name.sha256" >/dev/null 2>&1) || fail "The download is damaged. Try it again."
  tar -xzf "$work/$name" -C "$work"
  codesign --verify --deep --strict "$work/Vibeness.app" 2>/dev/null || fail "The application in the download is damaged."

  mkdir -p "$folder"
  # The one before stays until the new one is in its place.
  if [ -e "$app" ]; then mv "$app" "$work/before.app"; fi
  if ! mv "$work/Vibeness.app" "$app"; then
    if [ -e "$work/before.app" ]; then mv "$work/before.app" "$app"; fi
    fail "It could not be put into $folder."
  fi
  echo "Vibeness is in $folder"
  [ -n "${VIBENESS_DIR:-}" ] || open "$app"
}

fail() {
  echo "$1" >&2
  exit 1
}

main "$@"
