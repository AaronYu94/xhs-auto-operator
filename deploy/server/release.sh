#!/usr/bin/env bash
# Deploy an app and its matching connector runtime together. See docs/DEPLOYMENT.md §3a.
set -euo pipefail

STAGE="${XHS_RELEASE_STAGE:-/opt/xhs-operator/incoming}"
RUNTIME="${XHS_RUNTIME_DIR:?Set XHS_RUNTIME_DIR to a verified Linux artifact directory}"
APP=/opt/xhs-operator/app
BIN=/opt/xhs-mcp/bin
DB=/var/lib/xhs-operator/xhs-operator.db
BACKUPS=/var/lib/xhs-operator/backups
units_dir=/etc/systemd/system
binaries=(xiaohongshu-mcp xhs-visible-login xhs-dm-read xhs-dm-send)
producers=(xhs-operator.service xhs-login-agent.service)
unit_files=(xhs-operator.service xhs-login-agent.service xhs-mcp@.service xhs-dm-agent.service)
die() { echo "release: $*" >&2; exit 1; }
sha() { sha256sum "$1" | cut -d' ' -f1; }

[[ $EUID -eq 0 ]] || die 'run as root'
[[ -f "$STAGE/package.json" ]] || die "nothing staged in $STAGE"
[[ -f /sys/fs/cgroup/cgroup.controllers ]] || die 'unified cgroup v2 is required'
[[ -d "$APP" && ! -L "$APP" && -d "$BIN" && ! -L "$BIN" ]] || die 'expected physical app and binary directories; run initial setup on a new host'
exec 9>/run/lock/xhs-operator-release.lock
flock -n 9 || die 'another release is running'
umask 022

# Copy to root-owned staging before verifying. Never install directly from the upload directory.
runtime_stage="$(mktemp -d /opt/xhs-mcp/release.XXXXXXXX)"
app_stage="$(mktemp -d /opt/xhs-operator/app.XXXXXXXX)"
activated=false
cleanup() {
  local result=$?
  if (( result != 0 )) && "$activated"; then
    systemctl stop xhs-operator.service || true
    systemctl stop "${producers[@]:1}" "${instances[@]}" || true
    echo "release: activation failed; inspect service containment and rollback files at $backup" >&2
  fi
  rm -rf "$runtime_stage" "$app_stage"
}
trap cleanup EXIT
for name in "${binaries[@]}" source-manifest.json; do
  [[ -f "$RUNTIME/$name" && ! -L "$RUNTIME/$name" ]] || die "missing or invalid runtime file: $name"
  install -m 644 "$RUNTIME/$name" "$runtime_stage/$name"
done
rsync -a --safe-links --exclude=.superpowers --exclude=.impeccable --exclude=.git --exclude=/runtime --exclude=node_modules \
  --exclude=/dist --exclude=/frontend/dist --exclude=/data --include='.env.example' --exclude='.env' --exclude='.env.*' \
  --exclude='cookies*.json' --exclude='*.db*' "$STAGE/" "$app_stage/"
chown -R root:root "$app_stage"
chmod -R go-w,a+rX "$app_stage"
manifest_id="$(node "$app_stage/scripts/verify-connector-runtime.mjs" "$runtime_stage")"
[[ "$manifest_id" =~ ^[0-9a-f]{64}$ ]] || die 'invalid verified manifest ID'
for name in "${binaries[@]}"; do chmod 755 "$runtime_stage/$name"; done
chmod 755 "$runtime_stage"

cd "$app_stage"
echo "== build check (node $(node --version))"
npm ci --no-audit --no-fund --registry=https://registry.npmmirror.com
npm ci --prefix frontend --no-audit --no-fund --registry=https://registry.npmmirror.com
npm run build:frontend
npm run build

# Read each instance's *effective* ExecStart, including drop-ins. Keep paths and
# arguments intact, and install the same artifact behind each managed executable.
loaded_instances="$(systemctl list-units --all --no-legend --plain 'xhs-mcp@*.service')"
installed_instances="$(systemctl list-unit-files --no-legend 'xhs-mcp@*.service')"
instances=()
while IFS= read -r unit; do
  [[ "$unit" =~ ^xhs-mcp@[A-Za-z0-9_.-]+\.service$ ]] && instances+=("$unit")
done < <(
  { printf '%s\n' "$loaded_instances" "$installed_instances" | awk '{print $1}'
    for envfile in /etc/xhs-operator/mcp-*.env; do
      [[ -f "$envfile" ]] || continue
      slot="${envfile##*/mcp-}"
      printf 'xhs-mcp@%s.service\n' "${slot%.env}"
    done; } | sort -u
)
if [[ -f /etc/xhs-dm-agent.env ]] || systemctl is-active --quiet xhs-dm-agent.service || systemctl is-enabled --quiet xhs-dm-agent.service 2>/dev/null; then
  producers+=(xhs-dm-agent.service)
fi
declare -A mcp_path=() restart=() groups=() aliases=()
aliases[xiaohongshu-mcp]=1
group_of() {
  local unit="$1" group
  group="$(systemctl show --property=ControlGroup --value "$unit")"
  if [[ -n "$group" ]]; then
    [[ "$group" =~ ^/system\.slice(/([A-Za-z0-9_.@-]+|\\x[0-9a-f]{2})+)+$ && "${group##*/}" == "$unit" && "$group" != *'/../'* && "$group" != *'/./'* ]] || die "unexpected cgroup for $unit"
    groups["$group"]=1
  fi
}
mcp_exec() {
  local unit="$1" execpath
  execpath="$(systemctl show --property=ExecStart --value "$unit")"
  if [[ "$execpath" =~ ^\{\ path=($BIN/[A-Za-z0-9_.-]+)\ \; && "$execpath" != *'} {'* ]]; then
    printf '%s\n' "${BASH_REMATCH[1]}"
  else
    die "review the unmanaged ExecStart for $unit before releasing"
  fi
}
for unit in "${instances[@]}" "${producers[@]}"; do
  state="$(systemctl show --property=ActiveState --value "$unit")"
  [[ "$state" =~ ^(active|inactive|failed)$ ]] || die "$unit is changing state"
  if [[ "$state" == active ]] || systemctl is-enabled --quiet "$unit" 2>/dev/null; then restart["$unit"]=1; fi
  # A fresh host may have a DM config but no DM unit until this release.
  if [[ "$state" != active && "$unit" == xhs-dm-agent.service && "$(systemctl show --property=LoadState --value "$unit")" == not-found ]]; then continue; fi
  [[ "$(systemctl show --property=KillMode --value "$unit")" == control-group && "$(systemctl show --property=Delegate --value "$unit")" == no ]] || die "unverified process containment for $unit"
  group_of "$unit"
done
for unit in "${instances[@]}"; do
  path="$(mcp_exec "$unit")"
  name="${path##*/}"
  [[ "$name" != xhs-dm-read && "$name" != xhs-dm-send && "$name" != xhs-visible-login && "$name" != . && "$name" != .. ]] || die "invalid MCP executable for $unit"
  mcp_path["$unit"]="$path"
  aliases["$name"]=1
done

runtime_release="/opt/xhs-mcp/releases/$manifest_id"
install -d -m 755 /opt/xhs-mcp/releases
if [[ -e "$runtime_release" ]]; then
  [[ -d "$runtime_release" && ! -L "$runtime_release" ]] || die 'invalid installed runtime directory'
  [[ "$(node "$app_stage/scripts/verify-connector-runtime.mjs" "$runtime_release")" == "$manifest_id" ]] || die 'installed runtime differs from staged manifest'
else
  mv "$runtime_stage" "$runtime_release"
fi

backup="$(mktemp -d /opt/xhs-operator/rollback.XXXXXXXX)"
mkdir "$backup/bin" "$backup/units"
for name in "${!aliases[@]}" xhs-visible-login xhs-dm-read xhs-dm-send; do
  if [[ -e "$BIN/$name" || -L "$BIN/$name" ]]; then cp -a "$BIN/$name" "$backup/bin/"; fi
  printf '%s\n' "$name" >> "$backup/bin-paths"
done
for unit in "${unit_files[@]}"; do
  if [[ -e "$units_dir/$unit" || -L "$units_dir/$unit" ]]; then cp -a "$units_dir/$unit" "$backup/units/"; fi
  printf '%s\n' "$unit" >> "$backup/unit-paths"
done
printf '%s\n' "${!restart[@]}" > "$backup/restart-units"
echo "== rollback files: $backup"

# Producers stop first. Keep everything stopped on an uncertain drain; the
# old app and runtime are untouched up to the activation boundary below.
echo '== stop connector work'
systemctl stop xhs-operator.service
for unit in "${producers[@]:1}"; do
  if [[ "$(systemctl show --property=LoadState --value "$unit")" != not-found ]]; then systemctl stop "$unit"; fi
done
if (( ${#instances[@]} )); then systemctl stop "${instances[@]}"; fi
for unit in "${instances[@]}" "${producers[@]}"; do
  [[ "$(systemctl show --property=ActiveState --value "$unit")" =~ ^(inactive|failed)$ ]] || die "$unit did not stop"
  group_of "$unit"
done
for group in "${!groups[@]}"; do
  folder="/sys/fs/cgroup$group"
  if [[ -d "$folder" ]]; then
    [[ "$(grep '^populated ' "$folder/cgroup.events")" == 'populated 0' ]] || die "service group still populated: $group"
  fi
done
if pgrep -u xhsmcp >/dev/null; then die 'xhsmcp processes still running; inspect containment before proceeding'; fi
# Never infer that a durable lease is abandoned from a missing PID.
for lock in /var/lib/xhs-mcp/*/.connector-operation.lock; do
  [[ ! -e "$lock" && ! -L "$lock" ]] || die 'connector lease still held; verify containment with the documented recovery procedure'
done

# A previously read-only Rednote instance must still be read-only after switching
# its executable alias. Verify site evidence without printing credential contents.
for unit in "${instances[@]}"; do
  if [[ "$unit" == xhs-mcp@rednote*.service || "${mcp_path[$unit]}" == "$BIN/rednote-readonly" ]]; then
    name="${unit#xhs-mcp@}"; name="${name%.service}"
    node --input-type=module - "/var/lib/xhs-mcp/$name/cookies.json" <<'JS'
import { readFileSync } from 'node:fs';
const path = process.argv[2];
let site;
try {
  const jar = JSON.parse(readFileSync(path, 'utf8'));
  if (['rednote', 'mainland'].includes(jar.verified_site) &&
      (/^[a-f0-9]{24}$/.test(jar.verified_uid ?? '') || (!jar.verified_uid && Array.isArray(jar.cookies) && !jar.cookies.length))) site = jar.verified_site;
} catch {}
try { site ??= readFileSync(path + '.site', 'utf8').trim(); } catch {}
if (site !== 'rednote') { console.error('release: Rednote site policy could not be verified'); process.exitCode = 1; }
JS
  fi
done

echo '== database backup'
if [[ -f "$DB" ]]; then
  install -d -m 700 -o xhs -g xhs "$BACKUPS"
  out="$BACKUPS/xhs-operator-$(date +%Y%m%d-%H%M%S).db"
  runuser -u xhs -- sqlite3 "$DB" ".backup '$out'"
  printf '%s\n' "$out" > "$backup/database-backup"
  ls -1t "$BACKUPS"/xhs-operator-*.db | tail -n +15 | xargs -r rm -f
fi

echo "== activate connector set $manifest_id and app"
activated=true
activate() {
  ln -s "$runtime_release/$2" "$BIN/.$1.release.$$"
  mv -Tf "$BIN/.$1.release.$$" "$BIN/$1"
}
for name in "${!aliases[@]}"; do activate "$name" xiaohongshu-mcp; done
for name in xhs-visible-login xhs-dm-read xhs-dm-send; do activate "$name" "$name"; done
mv "$APP" "$backup/app"
mv "$app_stage" "$APP"
for unit in "${unit_files[@]}"; do install -m 644 "$APP/deploy/systemd/$unit" "$units_dir/$unit"; done
systemctl daemon-reload
for unit in "${instances[@]}"; do
  path="$(mcp_exec "$unit")"
  [[ "$path" == "${mcp_path[$unit]}" && "$(readlink -f "$path")" == "$runtime_release/xiaohongshu-mcp" ]] || die "effective MCP executable changed for $unit"
done

echo '== start connector services'
for unit in "${instances[@]}"; do
  [[ -n "${restart[$unit]:-}" ]] || continue
  systemctl start "$unit"
  pid="$(systemctl show --property=MainPID --value "$unit")"
  [[ "$pid" =~ ^[1-9][0-9]*$ && "$(sha "/proc/$pid/exe")" == "$(sha "$runtime_release/xiaohongshu-mcp")" ]] || die "running executable hash mismatch: $unit"
done
for unit in "${producers[@]:1}"; do
  [[ -n "${restart[$unit]:-}" ]] || continue
  systemctl start "$unit"
  systemctl is-active --quiet "$unit" || die "$unit did not start"
done
systemctl start xhs-operator.service
for _ in $(seq 1 30); do
  if curl --noproxy "*" -fsS -m 3 http://127.0.0.1:8080/readyz >/dev/null 2>&1; then break; fi
  sleep 1
done
curl --noproxy "*" -fsS -m 3 http://127.0.0.1:8080/readyz; echo
echo "Release active. Rollback files: $backup"
