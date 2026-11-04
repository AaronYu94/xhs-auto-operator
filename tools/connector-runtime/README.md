# Account operation ownership overlay

Build without operating a browser or installing anything:

```sh
python3 tools/rednote-compat/apply.py /absolute/clean-upstream-copy --dual
bash scripts/build-connector-runtime.sh /absolute/clean-upstream-copy /absolute/fresh-output
```

Outputs: `xiaohongshu-mcp`, `xhs-dm-send`, `xhs-dm-read`, `xhs-visible-login`, a prepared
`source/` and `source-manifest.json` containing upstream/prepared/overlay/artifact SHA256 values.
`GOOS`/`GOARCH` cross-compile the binaries while unit tests run on the build host. The source must first receive the tracked identity and dual-site patch. This overlay preserves them and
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
{"version":2,"lease_id":"128-bit random hex","pid":123,"host":"host","acquired_at":"UTC RFC3339Nano","cgroup":"/system.slice/xhs-dm-agent.service","boot_id":"boot UUID"}
```

There are no cookie values, message bodies, browser URLs or credentials in this metadata.
Normal release compares the original lease_id before removal, preventing an old owner from
removing a replacement owner's lock.

## Verified recovery on the systemd host

Run `sudo python3 scripts/recover-connector-lease.py <instance> <lease-id>` using the exact
`lease_id` from the private account `owner.json`. The command stops the console first, then the selected
MCP unit and both shared agents. It checks each unit uses an undelegated control group, then checks the kernel's
recursive cgroup v2 `populated` bit or verified removal of the groups, including the recorded owner's group.
It compares the original metadata again and atomically moves only that lease out of the account's live path.
Previously active services are restored even if verification fails. Stopping shared producers can interrupt other
accounts' login/DM work. The command reports and retires any remaining leases owned by the exact shared cgroups it
verified empty. Leases owned by other accounts' running MCP units stay held. Account session files and the records
for unknown outbound deliveries stay in place for ordinary audited reconciliation.

Before starting Chromium the runtime prepares its binary outside the account lease. The constructor then
bounds startup and CDP setup. A failure before launch can release the lease without checking processes. For a
completed post-launch failure only the dedicated systemd MCP instance can release it automatically: the unit
explicitly opts in, is loaded and active with `Delegate=no` and `KillMode=control-group`, and its exact kernel
cgroup matches its configured slot and main PID. That group must contain only the server itself with no child
groups. This assumes the root-owned deployment keeps all Chromium descendants in the undelegated cgroup.
Shared agents, abandoned constructor calls and any unverified process state keep the lease for the recovery
command above.

Use this command only for the documented systemd layout, with every producer contained in the selected MCP
unit, console or the two shared agents. A version 1, missing, malformed or unmanaged owner record cannot prove
that boundary. Keep its lease held and investigate the entire host or external runtime before attempting recovery.
Never remove a lease based on PID absence, client cancellation, process group alone or elapsed time.

## Session snapshots

The active cookie file contains the verified UID and site in the same atomic write as the verified cookie jar.
Older files use the existing site sidecar until verified adoption. Normal browser operations can refresh a bound
snapshot only after a changed jar passes a fresh own-identity probe for that same UID and site. Logout replaces a
bound snapshot with an empty jar retaining only site policy and fingerprint seed. No browser profile or other site
cookie domains are shared. Build and deploy the same four binaries to every connector slot and agent.

Refresh gives a changed jar the same 35-second evidence window as the dedicated identity probe, including
fallback navigation. Renewal and direct identity reads with an already verified binding can verify a second
fresh tab inside that window only after the first tab closes and only when it was still loading on the expected
site's home/feed route, all own-link reads were empty, and there was no visible login, challenge or error.
A bound read rejects a conflicting requested UID or site before verification and can use the saved UID when
the caller omits one. Unbound identity, legacy adoption and visible login verification use one attempt.
Other evidence failures are terminal. No cookies are saved until an attempt independently verifies the bound
UID and site. Retry logs distinguish direct identity reads from close-time refresh and record recovery only
after successful publication. DM helpers reserve 51 seconds for the changed-jar read, renewal, and all browser and
page cleanup. A helper exits before ownership if its remaining deadline leaves less than five seconds for
work. Keep the default 120-second watchdog for normal workloads. A late transport or launcher result cannot
publish credentials or release a lease after its deadline.

If rolling back to a version that reads site only from `cookies.json.site`, stop all connector producers
first. Restore that marker from the validated `verified_site` metadata for any account that changed sites
on the new runtime, using an atomic write in the account's private directory. Leave cookie values in place.
Restore the matching old MCP and helper set together. A site mismatch during rollback must remain held.

The build is verified from upstream prefix `3935492`, archive SHA256
`1aa2d950493adbbd3f5ca6c2aea3a78e78289af0d38ae0efc7b575e94bd2c3e2`, plus the tracked dual-site patch
and runtime overlay. Offline tests use temporary files, process children and loopback HTTP; they do not launch
a browser by default or touch real accounts. Set `XHS_SESSION_TEST_CHROME_BIN` to a local Chromium executable
to include the isolated renewal and identity regressions. They use fresh profiles and locally fulfill synthetic requests.
