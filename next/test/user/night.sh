#!/bin/sh
# Several people, some at a time: night.sh <how many at once> <person>[:<model>]…
cd "$(dirname "$0")/../.." || exit 1
n=$1; shift
printf '%s\n' "$@" | xargs -P "$n" -I{} sh -c 'p=${1%%:*}; m=${1#*:}; [ "$m" = "$1" ] && m=gemini-4-neon-medium; bun test/user/run.ts "$p" --model "$m" > "$HOME/.vibeness-user/$p.log" 2>&1; echo "$p $m: $(tail -1 "$HOME/.vibeness-user/$p.log" | cut -c1-200)"' _ {}
agy usage
