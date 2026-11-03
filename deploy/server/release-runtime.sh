#!/usr/bin/env bash
# Loaded by release.sh after staging. Type=simple may return from "start"
# before systemd's child has exec'd the unit's program.
verify_running_mcp() {
  local unit="$1" expected_hash="$2"
  local snapshot state pid key value actual_hash attempt
  local deadline=$((SECONDS + 10))
  for ((attempt=0; attempt<40 && SECONDS<deadline; attempt++)); do
    if snapshot="$(timeout -k 1s 2s systemctl show --property=ActiveState --property=MainPID "$unit")"; then
      state= pid=
      while IFS='=' read -r key value; do
        case "$key" in
          ActiveState) state="$value" ;;
          MainPID) pid="$value" ;;
        esac
      done <<< "$snapshot"

      if [[ "$state" == failed ]]; then
        echo "release: MCP unit failed during startup: $unit" >&2
        return 1
      fi
      if [[ "$state" == active && "$pid" =~ ^[1-9][0-9]*$ ]] &&
        actual_hash="$(timeout -k 1s 2s sha256sum "/proc/$pid/exe" 2>/dev/null)" &&
        [[ "${actual_hash%% *}" == "$expected_hash" ]] &&
        snapshot="$(timeout -k 1s 2s systemctl show --property=ActiveState --property=MainPID "$unit")"; then
        # Confirm the PID still belongs to the active service after reading its binary.
        if [[ $'\n'"$snapshot"$'\n' == *$'\nActiveState=failed\n'* ]]; then
          echo "release: MCP unit failed during startup: $unit" >&2
          return 1
        fi
        if [[ $'\n'"$snapshot"$'\n' == *$'\nActiveState=active\n'* &&
          $'\n'"$snapshot"$'\n' == *$'\nMainPID='"$pid"$'\n'* ]]; then
          return 0
        fi
      fi
    fi
    sleep 0.25
  done
  echo "release: timed out waiting for active MCP unit with matching executable: $unit" >&2
  return 1
}
