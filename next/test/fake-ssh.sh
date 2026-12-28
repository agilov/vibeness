#!/bin/sh
# `ssh` for tests: writes down how it was called, asks for the password as the real one does, and runs the command here.
[ -n "$FAKE_SSH_FAILS" ] && { printf '%s\n' "$FAKE_SSH_FAILS" >&2; exit 255; }
printf '%s\n' "$*" >> "$FAKE_SSH_LOG"
if [ -n "$SSH_ASKPASS" ]; then "$SSH_ASKPASS" >> "$FAKE_SSH_LOG.password"; fi
for command; do :; done
unset VIBENESS_SSH_PASSWORD SSH_ASKPASS
HOME="$FAKE_SSH_HOME" exec sh -c "$command"
