#!/bin/bash
# Windows + Docker-in-WSL helper (not needed on macOS/Linux or with Docker Desktop: there, just run
# `aws amplifygen3 local run`).
#
# Runs the Amplify local backend inside WSL while the Next.js dev server runs on Windows.
# The backend files (amplify.jsonc, migrations/, .secrets/) are mirrored into a WSL folder whose
# `dev` script is a placeholder, so `local run` trusts http://localhost:<port> and the real dev
# server on Windows uses that same origin.
#
# Usage (from WSL):  scripts/wsl-backend.sh up | apply | stop | status | aws <args...>
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DST="$HOME/chhaanv-backend"
AWS="${AMPLIFY_AWS_CLI:-aws}"
sync() {
  mkdir -p "$DST/migrations" "$DST/.secrets"
  cp "$SRC/amplify.jsonc" "$DST/amplify.jsonc"
  rsync -a --delete "$SRC/migrations/" "$DST/migrations/"
  [ -f "$DST/package.json" ] || printf '%s\n' '{"name":"chhaanv","private":true,"scripts":{"dev":"node -e \"setInterval(()=>{},1e9)\""}}' > "$DST/package.json"
}
cmd="${1:-status}"; shift || true
case "$cmd" in
  up)     sync; cd "$DST"; nohup "$AWS" amplifygen3 local run > "$DST/local-run.log" 2>&1 & sleep 1; echo "started; log: $DST/local-run.log" ;;
  apply)  sync; cd "$DST"; "$AWS" amplifygen3 local migration apply ;;
  stop)   cd "$DST"; "$AWS" amplifygen3 local stop ;;
  status) cd "$DST"; "$AWS" amplifygen3 local status ;;
  aws)    sync; cd "$DST"; "$AWS" amplifygen3 "$@" ;;
  *) echo "unknown command: $cmd" >&2; exit 2 ;;
esac
