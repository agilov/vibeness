#!/usr/bin/env bash
# Installs Vibeness, or brings it up to date:  curl -fsSL https://vibeness.app/install.sh | bash
#
# On a Mac: the application, into the folder of applications. On a server with Linux: the program without a window, into ~/.vibeness/program, as a
# service that desktops connect to. Everything comes from the releases on GitHub, and is compared with its checksum.
#
#   VIBENESS_VERSION   this version, and not the latest one
#   VIBENESS_DIR       Mac: another folder
#   VIBENESS_NAME      Linux: how the server is called in Vibeness. It is remembered
#
# For builds of your own: VIBENESS_FROM is another address to download from, VIBENESS_KEY the public key they are signed for, and
# VIBENESS_BUN_FROM another address for Bun. Its checksums stay the same.
set -eu
# Not every plain shell has it.
if (set -o pipefail) 2>/dev/null; then set -o pipefail; fi

# The public half of the key that releases are signed with. `bun run app --pack` writes it here.
KEY="MCowBQYDK2VwAyEAlhYgWPUsCprmGoODHty7OfYFjNwLeVcdeBI8+ifUBQU="

# What Vibeness runs with on a server, from https://github.com/oven-sh/bun/releases, SHASUMS256.txt. This is the only place that knows them.
BUN="1.3.11"
sum_of_bun() {
  case "$1" in
    linux-x64) echo 8611ba935af886f05a6f38740a15160326c15e5d5d07adef966130b4493607ed ;;
    linux-x64-baseline) echo abe346f63414547cdf6b35b7a649a490c728b93d006226156923918a84c0e59b ;;
    linux-x64-musl) echo b0fce3bc4fab52f26a1e0d8886dc07fd0c0eb2a274cb343b59c83a2d5997b5b1 ;;
    linux-x64-musl-baseline) echo 2fa2b697f14ada86a28df771d3876ca7606d7453b2339454893b1937aa9c0c7e ;;
    linux-aarch64) echo d13944da12a53ecc74bf6a720bd1d04c4555c038dfe422365356a7be47691fdf ;;
    linux-aarch64-musl) echo 0f5bf5dc3f276053196274bb84f90a44e2fa40c9432bd6757e3247a8d9476a3d ;;
  esac
}

# Everything is a function, so that a download of this script which breaks off in the middle runs nothing.
main() {
  local from="https://github.com/agilov/vibeness/releases/latest/download"
  if [ -n "${VIBENESS_VERSION:-}" ]; then from="https://github.com/agilov/vibeness/releases/download/v$VIBENESS_VERSION"; fi
  from="${VIBENESS_FROM:-$from}"
  case "$(uname -s)" in
    Darwin) on_mac "$from" ;;
    Linux) on_linux "$from" ;;
    *) fail "Vibeness runs on macOS, and on servers with Linux. This is $(uname -s)." ;;
  esac
}

fail() {
  echo "$1" >&2
  exit 1
}

# ── Mac ──

on_mac() {
  local from="$1"
  local name="Vibeness-macos-arm64.tar.gz"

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

# ── Linux ──

NEEDS_KB=400000

on_linux() {
  local from="$1" key="${VIBENESS_KEY:-$KEY}" cpu asset kind missing tool free name version before
  case "$(uname -m)" in
    x86_64 | amd64) cpu=x64 asset=x64 ;;
    aarch64 | arm64) cpu=aarch64 asset=arm64 ;;
    *) fail "Vibeness runs on servers with Linux on x64 or arm64. This is $(uname -m)." ;;
  esac
  [ -n "$key" ] || fail "This installer does not know yet who signs the releases of Vibeness, so it installs none."
  missing=""
  for tool in curl tar gzip sha256sum od awk tail head mktemp; do command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"; done
  [ -z "$missing" ] || fail "These programs are missing here, install them first:$missing"
  kind="linux-$cpu"
  if ls /lib/ld-musl-* >/dev/null 2>&1; then
    kind="$kind-musl"
    for tool in libstdc++.so.6 libgcc_s.so.1; do
      [ -e "/usr/lib/$tool" ] || [ -e "/lib/$tool" ] || fail "Vibeness needs two packages here, install them first: apk add libstdc++ libgcc"
    done
  fi
  # Older processors, and many a virtual one.
  if [ "$cpu" = x64 ] && ! grep -q avx2 /proc/cpuinfo 2>/dev/null; then kind="$kind-baseline"; fi

  base="$HOME/.vibeness"
  program="$base/program"
  swapped=""
  locked=""
  work=""
  mkdir -p "$base" || fail "There is no way to write into $HOME."
  chmod 700 "$base"
  trap finish EXIT
  trap 'exit 1' HUP INT TERM
  lock
  find_service
  mend
  if ! runs && [ -n "$(processes)" ]; then
    # Perhaps it has just been started.
    sleep 5
    runs || fail "Vibeness is here and its program runs, but it does not answer. It is not replaced, because agents may be at work. Look at its log ($log_of_service), stop it, and run this again."
  fi
  free="$(df -Pk "$base" | awk 'NR==2 {print $4}')"
  [ "$free" -ge "$NEEDS_KB" ] || fail "There is too little room in $HOME: $((free / 1024)) MB, and it needs $((NEEDS_KB / 1000))."

  # In the same place as the program, so that it only has to be moved.
  work="$(mktemp -d "$base/.install-XXXXXX")"
  mkdir "$work/archive" "$work/empty"
  name="Vibeness-linux-$asset.tar.gz"
  echo "Downloading Vibeness"
  download "$from/$name.sha256" "$work/$name.sha256"
  download "$from/$name" "$work/$name"
  is_sum "$work/$name" "$(awk 'NR==1 {print $1}' "$work/$name.sha256")" || fail "The download of Vibeness is damaged: its checksum is another one. Try it again."
  tar -xzof "$work/$name" -C "$work/archive" || fail "The archive of Vibeness cannot be unpacked."

  if [ "$("$program/bun" --version 2>/dev/null </dev/null || true)" = "$BUN" ]; then cp "$program/bun" "$work/bun"
  else get_bun "$kind"; fi
  chmod 755 "$work/bun"
  [ "$(cd "$work/empty" && "$work/bun" --version </dev/null 2>"$work/why" || true)" = "$BUN" ] || fail "Bun, with which Vibeness runs, does not start here: $(cat "$work/why")"

  write_check > "$work/check.js"
  version="$(cd "$work/empty" && "$work/bun" "$work/check.js" "$work/archive" "$key" "${VIBENESS_VERSION:-}" </dev/null)" || fail "This release is not installed."

  write_settings
  before=""
  if [ -f "$program/release/release.json" ]; then before="$(cd "$work/empty" && "$work/bun" -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version' "$program/release/release.json" </dev/null 2>/dev/null || true)"; fi
  write_start "$key" > "$work/archive/start"
  if [ "$before" = "$version" ] && cmp -s "$work/service.conf" "$base/service.conf" && cmp -s "$work/archive/start" "$program/start" && runs; then
    echo "Vibeness $version is here already, and runs."
    return
  fi
  mv "$work/bun" "$work/archive/bun"
  chmod 755 "$work/archive/start" "$work/archive/vibeness"

  if runs; then echo "Stopping the one before ($before). Agents that are at work in it end"; else echo "Starting Vibeness $version"; fi
  swapped=yes
  stop_service
  if [ -f "$base/service.conf" ]; then cp "$base/service.conf" "$work/service.before"; fi
  if [ -d "$program" ]; then mv "$program" "$program.old"; fi
  mv "$work/archive" "$program"
  mv "$work/service.conf" "$base/service.conf"
  link
  if ! start_service || ! answers; then
    echo "Vibeness $version does not start here:" >&2
    show_log >&2
    exit 1
  fi
  swapped=""
  rm -rf "$program.old"

  echo "Vibeness $version runs, as ${says_service}."
  if [ "$service" = user ] && [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null || true)" != yes ]; then
    echo "It ends when you sign out, unless somebody with root runs once: loginctl enable-linger $(id -un)"
  fi
  echo "To reach it from your desktop, run: $(call_it) login"
}

# Whatever has happened, what was there before is there again, and runs.
finish() {
  local code=$?
  trap - EXIT
  trap '' HUP INT TERM
  set +e
  if [ -n "$swapped" ]; then
    stop_service
    if [ -d "$program.old" ]; then
      rm -rf "$program"
      mv "$program.old" "$program"
      if [ -f "$work/service.before" ]; then mv "$work/service.before" "$base/service.conf"; fi
      if start_service && answers; then echo "The version before is back, and runs." >&2; else echo "The version before is back, and does not answer. Look at its log: $log_of_service" >&2; fi
    elif [ ! -d "$work/archive" ]; then
      # It was the first one.
      remove_service
      rm -rf "$program" "$base/service.conf"
    elif [ -d "$program" ]; then
      start_service
    fi
  fi
  if [ -n "$work" ]; then rm -rf "$work"; fi
  if [ -n "$locked" ]; then rm -rf "$base/.installing"; fi
  exit "$code"
}

lock() {
  local by
  if ! mkdir "$base/.installing" 2>/dev/null; then
    by="$(cat "$base/.installing/pid" 2>/dev/null || true)"
    if [ -n "$by" ] && kill -0 "$by" 2>/dev/null; then fail "Vibeness is being installed here already (process $by)."; fi
    rm -rf "$base/.installing"
    mkdir "$base/.installing"
  fi
  locked=yes
  echo $$ > "$base/.installing/pid"
  # Of one that was cut off.
  rm -rf "$base"/.install-*
}

# One that was killed in the middle has left both. The new one counts only if it runs.
mend() {
  [ -d "$program.old" ] || return 0
  if [ -d "$program" ] && runs; then
    rm -rf "$program.old"
    return 0
  fi
  echo "Putting back what an installation that was cut off has left"
  stop_service
  rm -rf "$program"
  mv "$program.old" "$program"
  start_service && answers || true
}

# ── Downloads ──

# On a slow line it goes on where it broke off.
download() {
  local from="$1" to="$2" try=1 code status ticks
  while :; do
    status=0
    if [ -t 2 ]; then
      curl -fL --progress-bar --connect-timeout 20 --speed-limit 100 --speed-time 60 -C - -w '%{http_code}' -o "$to" "$from" > "$work/code" || status=$?
    else
      rm -f "$work/status"
      (
        status=0
        curl -fsSL --connect-timeout 20 --speed-limit 100 --speed-time 60 -C - -w '%{http_code}' -o "$to" "$from" > "$work/code" 2>"$work/why" || status=$?
        echo "$status" > "$work/status.part"
        mv "$work/status.part" "$work/status"
      ) &
      ticks=0
      until [ -f "$work/status" ]; do
        sleep 0.2
        ticks=$((ticks + 1))
        if [ $((ticks % 25)) -eq 0 ] && [ -f "$to" ]; then echo "  $(($(wc -c < "$to") / 1000000)) MB so far"; fi
      done
      status="$(cat "$work/status")"
      if [ "$status" != 0 ]; then cat "$work/why" >&2; fi
    fi
    [ "$status" != 0 ] || return 0
    code="$(cat "$work/code")"
    case "$code" in
      # It was all there already.
      416) return 0 ;;
      404) fail "There is nothing at $from" ;;
      4??) fail "The download is refused ($code): $from" ;;
    esac
    # The other side cannot go on in the middle.
    if [ "$status" = 33 ]; then rm -f "$to"; fi
    [ "$try" -lt 5 ] || fail "The download did not work, also not the fifth time: $from"
    sleep "$try"
    try=$((try + 1))
  done
}

is_sum() { [ -n "$2" ] && [ "$(sha256sum "$1" | awk '{print $1}')" = "$2" ]; }

get_bun() {
  local kind="$1" zip="$work/bun.zip"
  echo "Downloading Bun $BUN for $kind"
  download "${VIBENESS_BUN_FROM:-https://github.com/oven-sh/bun/releases/download/bun-v$BUN}/bun-$kind.zip" "$zip"
  is_sum "$zip" "$(sum_of_bun "$kind")" || fail "What was downloaded is not the Bun that we know: its checksum is another one."
  unpack_bun "$zip" "$work/bun" || fail "Bun cannot be unpacked."
  rm -f "$zip"
}

# A piece of a file: <file> <from> <bytes>. What comes after it is read, too, or `tail` would end with an error.
piece() { tail -c "+$(($2 + 1))" "$1" | { head -c "$3"; cat >/dev/null; }; }
number() { piece "$1" "$2" "$3" | od -An -v -tu1 | awk 'BEGIN {m = 1} {for (i = 1; i <= NF; i++) {s += $i * m; m *= 256}} END {printf "%.0f", s}'; }

# Bun comes as a zip, and few servers have `unzip`. What is packed in one is the same as in a gzip, which only has another beginning and end.
unpack_bun() {
  local zip="$1" to="$2" end at left start name size
  end=$(($(wc -c < "$zip") - 22))
  [ "$(number "$zip" "$end" 4)" = 101010256 ] || return 1
  left="$(number "$zip" $((end + 10)) 2)"
  at="$(number "$zip" $((end + 16)) 4)"
  while [ "$left" -gt 0 ]; do
    name="$(number "$zip" $((at + 28)) 2)"
    case "$(piece "$zip" $((at + 46)) "$name")" in
      */bun)
        [ "$(number "$zip" $((at + 10)) 2)" = 8 ] || return 1
        size="$(number "$zip" $((at + 20)) 4)"
        start="$(number "$zip" $((at + 42)) 4)"
        start=$((start + 30 + $(number "$zip" $((start + 26)) 2) + $(number "$zip" $((start + 28)) 2)))
        {
          printf '\037\213\010\000\000\000\000\000\000\003'
          piece "$zip" "$start" "$size"
          piece "$zip" $((at + 16)) 4
          piece "$zip" $((at + 24)) 4
        } | gzip -dc > "$to"
        return
        ;;
    esac
    at=$((at + 46 + name + $(number "$zip" $((at + 30)) 2) + $(number "$zip" $((at + 32)) 2)))
    left=$((left - 1))
  done
  return 1
}

# Whether the release was signed with our key, and is as it was then. It says the version. The same as in app/src/program/releases.ts, but none of
# the code in the archive may be run before.
write_check() {
  cat <<'END'
const { createHash, createPublicKey, verify } = require('node:crypto');
const { lstatSync, readdirSync, readFileSync } = require('node:fs');
const [, , folder, key, wanted] = process.argv;
const fail = (why) => {
  console.error(why);
  process.exit(1);
};
const hashOf = (file) => createHash('sha256').update(readFileSync(`${folder}/${file}`)).digest('hex');
const filesIn = (at) =>
  readdirSync(`${folder}/${at}`).flatMap((name) => {
    const file = at ? `${at}/${name}` : name;
    const found = lstatSync(`${folder}/${file}`);
    if (found.isDirectory()) return filesIn(file);
    return found.isFile() ? [file] : fail(`${file} in the archive is not a file`);
  });
try {
  const { format, manifest, signature } = JSON.parse(readFileSync(`${folder}/release/signed.json`, 'utf8'));
  const isRight = verify(null, Buffer.from(`vibeness release 1\n${manifest}`), createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' }), Buffer.from(signature, 'base64'));
  if (format !== 1 || !isRight) fail('The release was not signed by Vibeness, or was changed afterwards');
  const { version, files } = JSON.parse(manifest);
  if (wanted && version !== wanted) fail(`This is version ${version}, and not ${wanted}`);
  const known = new Map(files.map(({ path, hash }) => [`release/${path}`, hash]));
  // What starts it is in the release, too, and only lies in the archive a second time.
  for (const name of ['program.js', 'vibeness']) known.set(name, known.get(`release/server/${name}`));
  const there = new Set(filesIn('').filter((file) => file !== 'release/signed.json'));
  for (const [file, hash] of known) if (!there.delete(file) || hashOf(file) !== hash) fail(`${file} in the archive is damaged`);
  if (there.size > 0) fail(`${[...there][0]} does not belong into the archive`);
  console.log(version);
} catch (error) {
  fail(`This is not a release of Vibeness: ${error.message}`);
}
END
}

# ── How it runs ──

quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

# What stays the same when a new version comes. Whatever is given now takes the place of what was known.
write_settings() {
  local name="${VIBENESS_NAME:-}" cloud="${VIBENESS_CLOUD_URL:-}"
  if [ -f "$base/service.conf" ]; then
    name="${name:-$(unset NAME; . "$base/service.conf"; printf '%s' "${NAME:-}")}"
    cloud="${cloud:-$(unset CLOUD; . "$base/service.conf"; printf '%s' "${CLOUD:-}")}"
  fi
  if [ -z "$name" ]; then
    name="$(uname -n)"
    name="${name%%.*}"
    if [ "$name" = localhost ]; then name=""; fi
  fi
  { echo "NAME=$(quote "$name")"; echo "CLOUD=$(quote "$cloud")"; } > "$work/service.conf"
}

# Everything that is run at every start.
write_start() {
  cat <<END
#!/bin/sh
KEY=$(quote "$1")
END
  cat <<'END'
here="$HOME/.vibeness/program"
. "$HOME/.vibeness/service.conf"
if [ -n "$CLOUD" ]; then export VIBENESS_CLOUD_URL="$CLOUD"; fi
# Where agents put themselves. Not every shell looks there.
export PATH="$HOME/.local/bin:$PATH"
folder="$HOME"
if [ -d "$HOME/projects" ]; then folder="$HOME/projects"; fi
cd /
exec "$here/bun" "$here/program.js" --serve --release "$here/release" --folder "$folder" --key "$KEY" ${NAME:+--name "$NAME"}
END
}

links() { if [ "$(id -u)" = 0 ]; then echo /usr/local/bin; else echo "$HOME/.local/bin"; fi; }
link() {
  mkdir -p "$(links)"
  ln -sfn "$program/vibeness" "$(links)/vibeness"
}
call_it() { if [ "$(command -v vibeness 2>/dev/null)" = "$(links)/vibeness" ]; then echo vibeness; else echo "$(links)/vibeness"; fi; }

find_service() {
  service=none
  unit=""
  says_service="a process of its own, because there is no systemd for you here"
  log_of_service="$base/server.log"
  if [ -d /run/systemd/system ]; then
    if [ "$(id -u)" = 0 ]; then
      service=system
      unit=/etc/systemd/system/vibeness.service
      says_service="the service vibeness"
      log_of_service="journalctl -u vibeness"
    else
      export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
      if systemctl --user show-environment >/dev/null 2>&1; then
        service=user
        unit="$HOME/.config/systemd/user/vibeness.service"
        says_service="your service vibeness"
        log_of_service="journalctl --user -u vibeness"
      fi
    fi
  fi
  if [ -n "$unit" ] && [ -f "$unit" ] && ! grep -qF "$program/start" "$unit"; then
    fail "There is a service with the name vibeness that is not from this installer: $unit. Look what it is, and remove it first."
  fi
}

systemd() { if [ "$service" = user ]; then systemctl --user "$@"; else systemctl "$@"; fi; }

write_unit() {
  local target=multi-user.target
  if [ "$service" = user ]; then target=default.target; fi
  cat <<END
[Unit]
Description=Vibeness: agents of this computer, for desktops from outside
After=network-online.target
Wants=network-online.target

[Service]
ExecStart="$program/start"
Environment="HOME=$HOME"
Restart=always
RestartSec=3
TimeoutStopSec=20

[Install]
WantedBy=$target
END
}

start_service() {
  if [ "$service" != none ]; then
    mkdir -p "$(dirname "$unit")" && write_unit > "$unit" && systemd daemon-reload && systemd enable vibeness >/dev/null 2>&1 && systemd restart vibeness || return 1
    if [ "$service" = user ]; then loginctl enable-linger >/dev/null 2>&1 || true; fi
    return 0
  fi
  if command -v setsid >/dev/null 2>&1; then setsid "$program/start" >> "$base/server.log" 2>&1 </dev/null &
  else nohup "$program/start" >> "$base/server.log" 2>&1 </dev/null & fi
  if command -v crontab >/dev/null 2>&1; then
    { crontab -l 2>/dev/null | grep -v vibeness/program/start; echo "@reboot $program/start >> $base/server.log 2>&1"; } | crontab - 2>/dev/null || true
  fi
}

stop_service() {
  local one n=0
  if [ "$service" != none ] && [ -f "$unit" ]; then systemd stop vibeness >/dev/null 2>&1 || true; fi
  for one in $(processes); do kill "$one" 2>/dev/null || true; done
  while [ -n "$(processes)" ]; do
    n=$((n + 1))
    if [ "$n" -gt 40 ]; then
      for one in $(processes); do kill -9 "$one" 2>/dev/null || true; done
      break
    fi
    sleep 0.5
  done
  rm -f "$base/server.json"
}

remove_service() {
  if [ "$service" != none ]; then
    systemd disable vibeness >/dev/null 2>&1 || true
    rm -f "$unit"
    systemd daemon-reload || true
  elif command -v crontab >/dev/null 2>&1; then
    { crontab -l 2>/dev/null | grep -v vibeness/program/start || true; } | crontab - 2>/dev/null || true
  fi
  if [ "$(readlink "$(links)/vibeness" 2>/dev/null)" = "$program/vibeness" ]; then rm -f "$(links)/vibeness"; fi
}

show_log() {
  case "$service" in
    system) journalctl -u vibeness -n 30 --no-pager ;;
    user) journalctl --user -u vibeness -n 30 --no-pager ;;
    none) tail -n 30 "$base/server.log" ;;
  esac
}

# The program, by what it was started with. Not every server has `pgrep`.
processes() {
  local one line
  for one in /proc/[0-9]*; do
    line="$(tr '\0' ' ' < "$one/cmdline" 2>/dev/null)" || continue
    case "$line" in "$program/bun $program/program.js --serve "*) echo "${one#/proc/}" ;; esac
  done
}

runs() {
  [ -f "$base/server.json" ] || return 1
  if command -v timeout >/dev/null 2>&1; then timeout 10 "$program/vibeness" devices >/dev/null 2>&1 </dev/null; else "$program/vibeness" devices >/dev/null 2>&1 </dev/null; fi
}
answers() {
  local n=0
  until runs; do
    n=$((n + 1))
    [ "$n" -le 60 ] || return 1
    # Without systemd, nobody starts one again that has ended.
    if [ "$service" = none ] && [ "$n" -gt 4 ] && [ -z "$(processes)" ]; then return 1; fi
    sleep 0.5
  done
}

main "$@"
