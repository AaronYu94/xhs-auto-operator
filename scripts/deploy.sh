#!/usr/bin/env bash
# Deploy to an Ubuntu 24.04 server over SSH (bare metal + systemd; see docs/DEPLOYMENT.md §3a).
#
#   scripts/deploy.sh setup   <ssh-host>   first time: upload code, provision the host (pinned downloads happen on the server)
#   scripts/deploy.sh release <ssh-host>   upload code, build check on the server, back up the DB, restart
#   scripts/deploy.sh tls <ssh-host> <ip>  HTTPS on the public IP (nginx + self-signed cert pinned by desktop/)
#   scripts/deploy.sh domain <ssh-host> <domain> <email>
#                                          HTTPS on a domain (Let's Encrypt); needs the A record, and ICP 备案 on a
#                                          mainland-China server. Asks before accepting the Let's Encrypt agreement.
#   XHS_MCP_SRC=<xiaohongshu-mcp checkout> scripts/deploy.sh login-helper <ssh-host>
#                                          build tools/xhs-visible-login here (Go) against the release the server runs,
#                                          install it and start the login agent: stores then log in from the console
#
# Nothing local is uploaded besides source: no data/, databases, .env, cookies, dist/ or node_modules.
set -euo pipefail

CMD="${1:-}"
HOST="${2:-}"
[[ "$CMD" =~ ^(setup|release|tls|domain|login-helper)$ && -n "$HOST" ]] || { echo "usage: $0 setup|release|login-helper <ssh-host> | tls <ssh-host> <public-ip> | domain <ssh-host> <domain> <email>" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

upload_code() {
  ssh "$HOST" 'install -d -m 755 /opt/xhs-operator/incoming'
  rsync -az --delete --no-owner --no-group \
    --exclude=.git --exclude=/mock --exclude=/desktop --exclude=node_modules --exclude=data --exclude=dist --exclude=coverage --exclude=.nodi-wiki --exclude=/.claude \
    --include='.env.example' --exclude='.env' --exclude='.env.*' --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' \
    --exclude='cookies*.json' --exclude='xhs-login-*.png' --exclude=.DS_Store \
    "$ROOT/" "$HOST:/opt/xhs-operator/incoming/"
}

case "$CMD" in
  setup)
    upload_code
    ssh "$HOST" 'bash /opt/xhs-operator/incoming/deploy/server/setup.sh'
    ;;
  release)
    upload_code
    ssh "$HOST" 'bash /opt/xhs-operator/incoming/deploy/server/release.sh'
    ;;
  tls)
    ip="${3:?usage: $0 tls <ssh-host> <public-ip>}"
    upload_code
    ssh "$HOST" "PUBLIC_IP='$ip' bash /opt/xhs-operator/incoming/deploy/server/tls.sh"
    ;;
  domain)
    domain="${3:?usage: $0 domain <ssh-host> <domain> <email>}"
    email="${4:?usage: $0 domain <ssh-host> <domain> <email>}"
    [[ "$domain" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ && "$email" =~ ^[^[:space:]\'@]+@[^[:space:]\'@]+$ ]] || { echo "domain: bad domain or email" >&2; exit 1; }
    echo "Issuing a certificate accepts the Let's Encrypt subscriber agreement: https://letsencrypt.org/repository/"
    read -r -p "Accept it for $domain? [y/N] " yes
    [[ "$yes" == [yY] ]] || { echo "not accepted; nothing changed"; exit 1; }
    upload_code
    ssh "$HOST" "DOMAIN='$domain' ACME_EMAIL='$email' AGREE_ACME_TOS=1 bash /opt/xhs-operator/incoming/deploy/server/domain.sh"
    ;;
  login-helper)
    src="${XHS_MCP_SRC:?set XHS_MCP_SRC to a xiaohongshu-mcp git checkout}"
    command -v go >/dev/null 2>&1 || { echo "login-helper: Go is required" >&2; exit 1; }
    # Built against exactly the release setup.sh installs, so browser and fingerprint handling match the instances.
    version="$(sed -n 's/^MCP_VERSION=//p' "$ROOT/deploy/server/setup.sh")"
    build="$(mktemp -d)"
    trap 'git -C "$src" worktree remove --force "$build/src" >/dev/null 2>&1 || true; rm -rf "$build"' EXIT
    git -C "$src" fetch -q --tags || true
    git -C "$src" worktree add -q --detach "$build/src" "$version"
    mkdir "$build/helper"
    cp "$ROOT/tools/xhs-visible-login/main.go" "$build/helper/"
    { sed 's#^module .*#module xhs-visible-login#' "$build/src/go.mod"
      printf '\nrequire github.com/xpzouying/xiaohongshu-mcp v0.0.0\n\nreplace github.com/xpzouying/xiaohongshu-mcp => %s\n' "$build/src"; } > "$build/helper/go.mod"
    cp "$build/src/go.sum" "$build/helper/go.sum"
    (cd "$build/helper" && GOOS=linux GOARCH=amd64 CGO_ENABLED=0 GOFLAGS=-mod=mod go build -ldflags='-s -w' -o "$build/xhs-visible-login" .)
    gzip -9 "$build/xhs-visible-login"
    scp -q "$build/xhs-visible-login.gz" "$HOST:/tmp/xhs-visible-login.gz"
    ssh "$HOST" 'set -e; gunzip -f /tmp/xhs-visible-login.gz; install -m 755 /tmp/xhs-visible-login /opt/xhs-mcp/bin/xhs-visible-login; rm -f /tmp/xhs-visible-login
      systemctl enable --now xhs-login-agent.service && systemctl restart xhs-login-agent.service; systemctl --no-pager --lines=3 status xhs-login-agent.service | head -8'
    ;;
esac
