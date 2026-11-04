# Rednote account reader

This adapter provides **only** `check_login_status`, `get_my_identity`, `get_my_profile`, and `delete_cookies` (session cleanup required for safe binding/cancellation).
The profile includes the account's own notes. Search, other profiles, messages,
notifications, publishing, comments, likes and favorites are not exposed.
Do not describe this as full platform compatibility.

The patch targets the locally maintained `xiaohongshu-mcp` source used by this
project. Apply it to a **separate source copy**, never the source/binary serving
existing mainland accounts. `apply.py` rejects an already patched checkout.

```sh
python3 tools/rednote-compat/apply.py /absolute/path/to/isolated-source
cd /absolute/path/to/isolated-source
go test ./xiaohongshu -run TestSiteURLIsolation -count=1
go test . -run TestRednoteRestReadOnly -count=1
go build -o /absolute/path/to/rednote-readonly .
```

Build the visible helper through `scripts/xhs-mcp-fleet.sh build-login-helper`.
An account opts in with a sibling file `cookies.json.site` containing `rednote`.
The helper opens Rednote directly and verifies the signed-in own UID on a fresh page before atomically
publishing the cookies, UID and site with mode 0600. The sidecar is only the initial site selection. It does not
guess the session cookie name or translate cookie domains. Mainland sessions
without the sidecar retain their existing behavior.

For restart persistence, set `XHS_MCP_BIN` to the executable
`scripts/xhs-mcp-dispatch.sh`, `XHS_MCP_MAINLAND_BIN` to the original binary,
and `XHS_MCP_REDNOTE_BIN` to the separate reader binary. Preserve the same token,
loopback port and instance directory. Only restart the selected account's
process; existing accounts keep their own processes, cookies and endpoints.

Verification requires a newly started backend browser to read the expected
account ID and actual profile/notes from the saved session. A successful scan,
visible webpage or nonempty cookie file alone is insufficient. Keep automatic
tasks disabled and do not exercise write tools during verification.

For a dedicated systemd pool, install `deploy/systemd/xhs-mcp-rednote.override.conf`
as `/etc/systemd/system/xhs-mcp@rednote1.service.d/override.conf`, configure a new
loopback port in `mcp-rednote1.env`, and set
`XHS_MCP_REDNOTE_POOL=rednote1=http://127.0.0.1:18066/mcp` in the console env.
The existing mainland pool and its units remain unchanged. The account page then
shows a separate Rednote test entry. The application also denies non-whitelisted
MCP operations and its optional DM helper for these endpoints.

## Same-session continuation

`apply.py /isolated/source --dual` keeps mainland tools/routes and checks the
actual verified site on every invocation. It falls back to the sidecar for older snapshots. On Rednote, only status, lightweight own identity, own profile
and cookie cleanup MCP tools are allowed; REST permits only the two read routes.
Existing mainland account processes must not be replaced as part of this rollout.

Only an instance running this dual adapter may opt into cross-site continuation:
create `cookies.json.continuation` containing `enabled`. The helper retains the
same browser across allowlisted HTTPS origins, verifies the selected site on a
fresh page independently of the previous sidecar, then saves the actual site.
The login agent publishes only that non-secret site marker to the console spool.
Original cookies stay in the per-instance directory; their domains are unchanged.
Phone authentication and a fresh backend own-profile read must be verified in an
isolated instance before production rollout.

## Identity-first binding

`get_my_identity` first reads fresh authenticated `user.userInfo` on the explore
page, requiring a non-guest UID matching the signed-in sidebar's own-profile
link on the same allowlisted actual origin. Public feed authors and cached or
cookie IDs cannot supply identity. Guest or conflicting IDs fail closed.
The probe samples the own link up to 80 times at 200 ms intervals. At or after
sample 40, a verified own link gets one current-user check before the bounded
own-profile fallback, with exact URL and fresh sidebar verification. An empty
final sample captures its sanitized failure evidence in the same browser
evaluation. Both identity paths support hydrated plain and Vue ref state
without waiting for note feeds.
The console uses it before ownership confirmation and for
the fresh confirmation check; concurrent identical reads share in-flight work.
`get_my_profile` includes the authenticated root `userId`, including zero-note
accounts. Notes are fetched by a durable, bounded-retry job after binding.
On Rednote, the profile read polls the existing trusted own-link selector at
200 ms intervals for at most 16 seconds, bounded by the caller's context. It
carries that observed href directly to navigation rather than reading it a
second time, even if an unrelated home resource is still loading. A missing
link reports unavailable, not confirmed logout; selector and navigation
errors remain errors. The profile document still uses the existing hydration,
notes tab and identity checks. Mainland, login and standalone explore probes
are unchanged. A genuinely missing profile link can now take about six seconds
longer to classify than the old ten-second profile wait.

Identity regressions: run `node --test test/unit/providers/identity-basic.test.ts`
in this repository and `go test . -run 'TestIdentity|TestDual' -count=1` in an
isolated source copy patched with `--dual`. Tests cover hydration, strict own UID
and origin checks, guest/conflict rejection, bounded fallback, and cancellation.

The offline profile regression requires a local Chromium executable. In the
isolated patched source, run:

```sh
XHS_SESSION_TEST_CHROME_BIN=/absolute/path/to/chromium go test ./xiaohongshu -run '^TestIsolatedChromeRednote' -count=1
```

The fixtures use temporary profiles and locally fulfilled requests to exercise
a held home image, hydrated profiles with and without notes, and rejection of
public, malformed, cross-site and lookalike links. Profile-specific fixtures
also cover late own-link hydration, loss between duplicate reads, parent
cancellation, missing-link timeout, and explicit selector/navigation errors.
The late own-link fixture hydrates the signed-in sidebar after the old 40th
sample and checks that bound identity succeeds on the original evidence page.
Run it with the same Chromium setting using
`go test ./browser -run '^TestIsolatedChromeLateOwnLink$' -count=1` in a source
copy prepared with the connector runtime overlay.
