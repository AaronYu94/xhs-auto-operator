#!/usr/bin/env bash
# Deploy to an Ubuntu 24.04 server over SSH; see docs/DEPLOYMENT.md §3a.
set -euo pipefail

CMD="${1:-}"
HOST="${2:-}"
[[ "$CMD" =~ ^(setup|release|tls|domain|login-helper)$ && -n "$HOST" ]] || { echo "usage: $0 setup|release <ssh-host> | tls <ssh-host> <public-ip> | domain <ssh-host> <domain> <email>" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "$CMD" == login-helper ]]; then
  echo 'The login helper must match the MCP and both DM helpers. Build all four with scripts/build-connector-runtime.sh, then run XHS_RUNTIME_DIR=<artifact-directory> scripts/deploy.sh release <ssh-host> (docs/DEPLOYMENT.md §3a).' >&2
  exit 1
fi

# Export the committed source into a fresh directory. Local plans, media, data, envs
# and untracked changes are never considered deployable inputs.
local_stage="$(mktemp -d)"
trap 'rm -rf "$local_stage"' EXIT
git -C "$ROOT" archive HEAD | tar -xf - -C "$local_stage"
rm -rf "$local_stage"/{.impeccable,.superpowers,mock,desktop}
if [[ "$CMD" == release ]]; then
  runtime="${XHS_RUNTIME_DIR:?Set XHS_RUNTIME_DIR to a verified Linux connector artifact directory (docs/DEPLOYMENT.md §3a)}"
  node "$local_stage/scripts/verify-connector-runtime.mjs" "$runtime" >/dev/null
fi
upload_code() {
  stage="$(ssh "$HOST" 'install -d -m 755 /opt/xhs-operator/incoming && mktemp -d /opt/xhs-operator/incoming/release.XXXXXXXX')"
  [[ "$stage" =~ ^/opt/xhs-operator/incoming/release\.[a-zA-Z0-9]+$ ]] || { echo 'Invalid staging path' >&2; exit 1; }
  rsync -az --no-owner --no-group --exclude=.superpowers --exclude=.impeccable --exclude=/.claude --exclude=/.nodi-wiki \
    --exclude=node_modules --exclude=data --exclude=dist --exclude=coverage --exclude=.DS_Store \
    --include='.env.example' --exclude='.env' --exclude='.env.*' --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' \
    --exclude='cookies*.json' --exclude='xhs-login-*.png' "$local_stage/" "$HOST:$stage/"
}

case "$CMD" in
  setup)
    upload_code
    ssh "$HOST" "bash '$stage/deploy/server/setup.sh'"
    ;;
  release)
    upload_code
    ssh "$HOST" "install -d -m 700 '$stage/runtime'"
    rsync -az --no-owner --no-group "$runtime/"{source-manifest.json,xiaohongshu-mcp,xhs-visible-login,xhs-dm-read,xhs-dm-send} "$HOST:$stage/runtime/"
    ssh "$HOST" "XHS_RELEASE_STAGE='$stage' XHS_RUNTIME_DIR='$stage/runtime' bash '$stage/deploy/server/release.sh'"
    ;;
  tls)
    ip="${3:?usage: $0 tls <ssh-host> <public-ip>}"
    [[ "$ip" =~ ^[0-9.]+$ ]] || { echo 'tls: bad IPv4 address' >&2; exit 1; }
    upload_code
    ssh "$HOST" "PUBLIC_IP='$ip' bash '$stage/deploy/server/tls.sh'"
    ;;
  domain)
    domain="${3:?usage: $0 domain <ssh-host> <domain> <email>}"
    email="${4:?usage: $0 domain <ssh-host> <domain> <email>}"
    [[ "$domain" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ && "$email" =~ ^[^[:space:]\'@]+@[^[:space:]\'@]+$ ]] || { echo "domain: bad domain or email" >&2; exit 1; }
    echo "Issuing a certificate accepts the Let's Encrypt subscriber agreement: https://letsencrypt.org/repository/"
    read -r -p "Accept it for $domain? [y/N] " yes
    [[ "$yes" == [yY] ]] || { echo "not accepted; nothing changed"; exit 1; }
    upload_code
    ssh "$HOST" "DOMAIN='$domain' ACME_EMAIL='$email' AGREE_ACME_TOS=1 bash '$stage/deploy/server/domain.sh'"
    ;;
esac
