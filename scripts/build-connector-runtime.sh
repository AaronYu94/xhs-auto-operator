#!/usr/bin/env bash
# Build reproducible overlay sources and artifacts. Never install/start/login/send.
set -euo pipefail
src="${1:?usage: build-connector-runtime.sh <upstream-source> <output-directory>}"
out="${2:?output-directory required}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$(cd "$src" && pwd)"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
[[ ! -e "$out/source" ]] || { echo 'Output source already exists; choose a fresh directory' >&2; exit 1; }
mkdir "$out/source"
cp -R "$src/." "$out/source/"
python3 "$root/scripts/prepare-connector-runtime.py" "$out/source"

(
 cd "$out/source"
 gofmt -w accountlock browser/owned.go browser/session.go browser/browser.go cookies/cookies.go cookies/verified.go service.go identity.go sessionidentity cmd/login/main.go
 env -u GOOS -u GOARCH go test . ./accountlock ./cookies ./browser ./configs ./sessionidentity ./cmd/login ./xiaohongshu
 go build -o "$out/xiaohongshu-mcp" .
)
bash "$root/scripts/build-dm-helpers.sh" "$out/source" "$out"
mkdir -p "$out/source/cmd/operator-visible-login"
cp "$root/tools/xhs-visible-login/"*.go "$out/source/cmd/operator-visible-login/"
(
 cd "$out/source"
 env -u GOOS -u GOARCH go test ./cmd/operator-visible-login
 go build -o "$out/xhs-visible-login" ./cmd/operator-visible-login
)
# Source provenance includes original snapshot, applied overlay, and dependency locks.
python3 - "$src" "$out/source" "$out/source-manifest.json" "$root" "$out" <<'PY'
import hashlib,json,pathlib,sys
out={}
for label,d in zip(['upstream','prepared'],sys.argv[1:3]):
 p=pathlib.Path(d);out[label]={str(f.relative_to(p)):hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(p.rglob('*')) if f.is_file() and (f.suffix in ['.go','.mod','.sum'] or f.name in ['go.mod','go.sum'])}
root=pathlib.Path(sys.argv[4]);out['overlay']={str(f.relative_to(root)):hashlib.sha256(f.read_bytes()).hexdigest() for d in ['tools/connector-runtime','tools/rednote-compat','tools/xhs-dm-common','tools/xhs-dm-read','tools/xhs-dm-send','tools/xhs-visible-login'] for f in sorted((root/d).rglob('*')) if f.is_file()}
for name in ['scripts/prepare-connector-runtime.py','scripts/build-connector-runtime.sh','scripts/build-dm-helpers.sh']:
 out['overlay'][name]=hashlib.sha256((root/name).read_bytes()).hexdigest()
out['artifacts']={name:hashlib.sha256((pathlib.Path(sys.argv[5])/name).read_bytes()).hexdigest() for name in ['xiaohongshu-mcp','xhs-dm-read','xhs-dm-send','xhs-visible-login']}
pathlib.Path(sys.argv[3]).write_text(json.dumps(out,indent=2)+'\n')
PY
echo "Built connector, DM and login helpers with shared operation ownership in $out"
