# Account operation ownership overlay

Build without operating a browser or installing anything:

```sh
bash scripts/build-connector-runtime.sh /absolute/upstream-source /absolute/fresh-output
```

Outputs: `xiaohongshu-mcp`, `xhs-dm-send`, `xhs-dm-read`, `xhs-visible-login`, a prepared
`source/` and `source-manifest.json` containing upstream/prepared/overlay/artifact SHA256 values.
`GOOS`/`GOARCH` cross-compile the binaries while unit tests run on the build host. The source must
already contain the deployment's identity/dual-site patches. This overlay preserves them and
refuses unsupported patch anchors. `build-dm-helpers.sh` now requires prepared ownership sources.
Do not mix these helpers with an old unlocked MCP/login runtime for the same account.

The server browser owns a persistent private directory lock from construction through acknowledged
Close/Cleanup, independent of HTTP/request lifetime. Its receipt-verification sibling shares the
operation reference count. Credential mutation without the exact owner capability waits for the
same lock (five-second bounded wait). Unknown cleanup and process death retain the directory.
No stale-PID timeout removes it, since Chromium can outlive the owner. Contention is unavailable,
not proof of failed authentication. Sender crashes retain unknown-send handling.

Lock path: the canonical parent of `COOKIES_PATH` plus `.connector-operation.lock`.
Directory mode 0700; `owner.json` mode 0600:

```json
{"version":1,"lease_id":"128-bit random hex","pid":123,"host":"host","acquired_at":"UTC RFC3339Nano"}
```

There are no cookie values, message bodies, browser URLs or credentials in this metadata.
Normal release compares the original lease_id before removal, preventing an old owner from
removing a replacement owner's lock.

## Required recovery handoff

No unverified recovery command is supplied. The next delivery stage must implement an explicit
recovery operation that stops the entire account containment boundary (MCP, login agent/helper,
DM agent/helper, and all Chromium descendants), verifies it is empty, compares the originally
observed lease_id, then removes that exact lock and restarts the account. An empty PID lookup or
client HTTP timeout is insufficient. Recovery should return an actionable safe unavailable state
when it cannot prove termination, and must not retry an unknown outbound delivery.

Tests use only temporary directories, process children and loopback HTTP. They cover client abort
while the remote operation continues, exclusion across process boundaries, crash/restart, poisoned
cleanup, sibling reference ownership, canonical account-directory aliases and credential writes.
They do not launch a browser or touch an account.

The P0 build was checked against `/tmp/xhs-identity-route-diagnostic-4bl44hel/source` (exact slot3
identity runtime snapshot). The baseline upstream archive is identified by commit prefix `3935492`
and SHA256 `1aa2d950493adbbd3f5ca6c2aea3a78e78289af0d38ae0efc7b575e94bd2c3e2`.
Reconstructing that snapshot from the archive plus tracked dual-site/identity overlays belongs to
the deployment stage; the build manifest records exact accepted inputs rather than claiming the
snapshot is an unmodified upstream release.
