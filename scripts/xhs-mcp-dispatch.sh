#!/usr/bin/env bash
# Select a binary per account session; no cookie copying or domain rewriting.
set -euo pipefail
site=mainland
if [[ -f "${COOKIES_PATH:?COOKIES_PATH required}.site" ]]; then
  site="$(tr -d '\r\n' < "$COOKIES_PATH.site")"
fi
case "$site" in
  rednote) bin="${XHS_MCP_REDNOTE_BIN:?XHS_MCP_REDNOTE_BIN required}" ;;
  mainland) bin="${XHS_MCP_MAINLAND_BIN:?XHS_MCP_MAINLAND_BIN required}" ;;
  *) echo 'Unknown account site; refusing to start' >&2; exit 1 ;;
esac
exec "$bin" "$@"
