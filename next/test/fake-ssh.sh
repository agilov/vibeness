#!/bin/sh
# `ssh` for tests: writes down how it was called, asks for the password as the real one does, and runs the command here.
[ "$1" = -G ] && { printf 'hostname %s\n' "${FAKE_SSH_HOSTNAME:-real.example}"; exit 0; }
[ -n "$FAKE_SSH_FAILS" ] && { printf '%s\n' "$FAKE_SSH_FAILS" >&2; exit 255; }
printf '%s\n' "$*" >> "$FAKE_SSH_LOG"
if [ -n "$SSH_ASKPASS" ]; then
  : > "$FAKE_SSH_LOG.password"
  asks="$FAKE_SSH_ASKS"
  [ -z "$asks" ] && asks="ann@real.example's password: "
  # A jump host on the way, and then the server itself, by the name that the settings give it.
  "$SSH_ASKPASS" "ann@jump.example's password: " >> "$FAKE_SSH_LOG.password"
  "$SSH_ASKPASS" "Enter passphrase for key '/x': " >> "$FAKE_SSH_LOG.password"
  "$SSH_ASKPASS" "$asks" >> "$FAKE_SSH_LOG.password"
fi
for command; do :; done
said=$VIBENESS_SSH_PASSWORD
unset VIBENESS_SSH_PASSWORD SSH_ASKPASS
[ -n "$FAKE_SSH_TELLS" ] && printf 'the password is %s\n' "$said"
HOME="$FAKE_SSH_HOME" exec sh -c "$command"
