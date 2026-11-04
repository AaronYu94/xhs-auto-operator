#!/usr/bin/env bash
set -euo pipefail
prepared=/tmp/xhs-renewal-qr-runtime/source
scratch=$(mktemp -d)
cleanup() {
  rm -f "$scratch/xhs-visible-login" "$scratch/owner-slot/output"
  rmdir "$scratch/owner-slot/.connector-operation.lock" "$scratch/owner-slot" "$scratch"
}
trap cleanup EXIT
mkdir -p "$scratch/owner-slot/.connector-operation.lock"
(cd "$prepared" && env GOOS=darwin GOARCH=arm64 go build -o "$scratch/xhs-visible-login" ./cmd/operator-visible-login)
set +e
(cd "$scratch/owner-slot" && COOKIES_PATH="$scratch/owner-slot/cookies.json" "$scratch/xhs-visible-login" -timeout 1 >output 2>&1)
status=$?
set -e
printf 'helper exit=%s\n' "$status"
cat "$scratch/owner-slot/output"
test "$status" -eq 2
test -d "$scratch/owner-slot/.connector-operation.lock"
printf 'existing lease retained\n'
