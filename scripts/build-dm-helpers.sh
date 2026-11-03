#!/usr/bin/env bash
# Build only: never install, enable, log in, or send. Use the upstream checkout
# matching the deployed MCP version. Output binaries are not proof of live support.
set -euo pipefail
src="${1:?usage: build-dm-helpers.sh <xiaohongshu-mcp-source> <output-directory>}"
out="${2:?usage: build-dm-helpers.sh <xiaohongshu-mcp-source> <output-directory>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$(cd "$src" && pwd)"
[[ -f "$src/go.mod" && -f "$src/go.sum" ]] || { echo 'Upstream go.mod/go.sum required' >&2; exit 1; }
[[ -f "$src/browser/owned.go" ]] || { echo 'Shared operation ownership required; use scripts/build-connector-runtime.sh first' >&2; exit 1; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
for helper in xhs-dm-send xhs-dm-read; do
  dir="$build/$helper"
  mkdir -p "$dir"
  cp "$root/tools/$helper/"*.go "$dir/"
  cp "$root/tools/xhs-dm-common/"*.go "$dir/"
  sed "s#^module .*#module $helper#" "$src/go.mod" > "$dir/go.mod"
  cp "$src/go.sum" "$dir/go.sum"
  (
    cd "$dir"
    go mod edit -require=github.com/xpzouying/xiaohongshu-mcp@v0.0.0
    go mod edit "-replace=github.com/xpzouying/xiaohongshu-mcp=$src"
    # Unit tests run on the build host; optional GOOS/GOARCH apply to artifacts only.
    env -u GOOS -u GOARCH GOFLAGS=-mod=mod go test ./...
    GOFLAGS=-mod=mod go build -o "$out/$helper" .
  )
done
echo "Built helpers in $out. Live transport verification is still required before activation."
