#!/bin/sh
# Several people, some at a time: night.sh <how many at once> "<person> [<options of run.ts>]"… It ends early when little of the limit is left.
cd "$(dirname "$0")/../.." || exit 1
n=$1; shift
printf '%s\n' "$@" | tr '\n' '\0' | xargs -0 -P "$n" -I{} sh -c '
  case "$1" in *claude-*) pool="Claude and GPT";; *) pool=Gemini;; esac
  least=$(agy usage | grep "^$pool" | sed -nE "s/.*(Weekly|Five Hour) Limit Remaining[^0-9]*([0-9]+)%.*/\2/p" | sort -n | head -1)
  [ "${least:-100}" -lt 12 ] && { echo "$1: not begun, only $least% of the limit is left"; exit 0; }
  set -- $1; as=$1; for a in "$@"; do [ "$last" = --as ] && as=$a; last=$a; done
  bun test/user/run.ts "$@" > "$HOME/.vibeness-user/$as.log" 2>&1; echo "$as: $(tail -1 "$HOME/.vibeness-user/$as.log" | cut -c1-200)"' _ {}
agy usage
