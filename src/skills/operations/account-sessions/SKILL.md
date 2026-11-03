# account-sessions

## Responsibility
Keep every managed Xiaohongshu account bound to its OWN live session (ARCHITECTURE §10.3): probe the real login state of
each account's xiaohongshu-mcp instance, verify the logged-in Xiaohongshu user, persist the result on `xhs_accounts`
(`auth_state`, `auth_checked_at`, `auth_detail`, `platform_user_id`) and in `capability_snapshots`, request login QR codes
for the console, and bind accounts to instance URLs (`xhs_accounts.mcp_endpoint_url`). Nothing is assumed — a logged-out,
unreachable or wrong-account session is surfaced as such.

## Owning agent
`fleet-controller` (account operability is a precondition for lead ownership and outreach).

## Inputs
- `syncAccountAuth(ctx, accountId)` / `syncFleetAuth(ctx, dealerId)` — account or dealer ids.
- `startAccountLogin(ctx, accountId | null, actor)` — null targets the research instance.
- `logoutAccount(ctx, accountId, actor)` — delete that instance's session (cookies) and leave the account `requires_auth`.
- `setAccountEndpoint(ctx, accountId, url | null, actor)` — http(s) URL of the account's own instance, or null to unbind.
- `startAccountInstance(ctx, accountId, actor)` — on a host that runs the instances itself (`XHS_MCP_BIN` + `XHS_MCP_DATA_DIR` + `XHS_MCP_TOKEN`): start this account's own instance and bind it. Elsewhere a `PolicyError` names the fleet-script command for that host.
- `recordCapabilitySnapshots(ctx, report, accountId?)` — a provider `CapabilityReport`.
- `getAccountSessions(ctx, dealerId)`.
- Skill `account-sessions`: `{action: 'sync' | 'sessions', dealer_id?, account_id?}` (sync needs one of them, sessions needs `dealer_id`).

## Outputs
- `AccountAuthSyncResult {account, status, reason, applicable, capabilities}` — `status` AVAILABLE only for a logged-in,
  verified-or-unverifiable-but-not-conflicting session; REQUIRES_AUTH for logged out / wrong user / user bound to another
  managed account; the provider's failure status (UNAVAILABLE / REQUIRES_REVIEW) when the probe failed (`auth_state` unknown).
- `XhsLoginQrcode {already_logged_in, image_data_url, expires_at, detail}` — returned to the caller only, never persisted or logged.
- Updated `XhsAccount` rows, `CapabilitySnapshot[]`, `AccountSessionRow[]` (endpoint source env/db/none without tokens,
  login state, latest snapshot per capability, provider name/mode/login_api).

## Validation & guarantees
- Login state comes only from live probes (`ctx.xhs.capabilities` + `ctx.xhs.auth.status`); providers without a login API
  (simulation, none) are reported as "不适用" and keep their `auth_state` unless a capability says REQUIRES_AUTH.
- A verified `platform_user_id` different from the stored one → `requires_auth` with `登录的小红书账号与该账号记录不一致`;
  a verified user already bound to another managed account → `requires_auth` (one Xiaohongshu user per managed account).
- The first verified user id is stored; it is never silently replaced.
- Endpoint URLs: http(s) only, no embedded username/password (tokens only via env), normalized, unique across accounts
  (also enforced by the `uq_account_mcp_endpoint` index). Changing or removing an endpoint resets `auth_state` to unknown.
- Starting an instance never duplicates a session: a healthy instance is reused (`started: false`), a live but silent
  instance process is reported instead of getting a second process, and env-pinned accounts are refused. The new
  instance is logged out — login stays a separate human step and `auth_state` is `unknown` until a probe runs.
- Audit events: `account.auth_synced` (only when the state or verified id changed), `account.login_qrcode_requested`
  (without the image), `account.endpoint_updated`, `account.instance_started`.
- Provider calls happen before the synchronous DB transaction.

## Runtime entry points
- Operator workflow `refresh_dealer_data` (daily) → `syncFleetAuth` so health and assignment see real session states.
- Console 账号 page → `getAccountSessions`, 「启动本机实例」 → `startAccountInstance`, "扫码登录" → `startAccountLogin`, endpoint form → `setAccountEndpoint`,
  "检测登录" → `syncAccountAuth`, 「退出登录」 → `logoutAccount`.
- Skill registry `account-sessions` for the Automotive Operator.

## Failure modes
- Unknown account / dealer → `NotFoundError`.
- Provider without login API or instance cannot produce a QR code → `PolicyError` (`xhs_login_not_applicable`,
  `xhs_login_unavailable`, …) with the provider's reason.
- Invalid URL → `ValidationError`; URL in use by another account → `PolicyError('endpoint_in_use')`.
- Probe failures never throw: they are persisted as `auth_state: unknown` with the provider's reason.
- `get_my_profile` can be slow or fail; the login is then reported with "用户ID未能校验" instead of failing the sync.

## Tests
`node --test test/unit/account-sessions/account-sessions.test.ts` — fake xiaohongshu-mcp servers over an injected fetch:
logged in / logged out / unreachable / wrong user / user bound elsewhere, capability snapshots, fleet sync skipping disabled
accounts, QR login audit without image data, endpoint validation (scheme, credentials, uniqueness, reset of auth state),
session read model with env/db endpoint sources, simulation provider reported as not applicable, skill input validation.
Live verification: `XHS_LIVE_MCP_URL=… node --test test/live/xhs-live.test.ts`.

## Worker responsibilities and account resources
See `ARCHITECTURE.md` §10.8 and `src/operator/account-duties.ts`. Worker tasks require explicitly assigned responsibilities and an authorized account from the same dealer. Accounts remain shared identity/session resources; their legacy duty fields are compatibility metadata. Ordinary business entry points retain their existing identity, capability and review guards. Workers V1 cannot send messages, reply, like or publish, regardless of assigned responsibility.

## Automatic maintenance
`syncAccountAuth` shares in-flight checks per database/account. `ensureAccountLoginEnvironment` prepares a missing isolated instance once before either login entry point. Background maintenance checks active bound accounts using dedicated own identity where available, defers during visible login, and retries transport failures with backoff. Profile notes load separately. A stale check is system work; only a fresh confirmed authorization failure requires the user's phone.

For an inbox awaiting login or a safety challenge, account sync uses fresh own-identity evidence. A verified
same-account login makes the next inbox poll due while preserving the checkpoint. An explicit logout pauses
automatic inbox work for the affected sales account.

Visible login passes the previously verified platform UID when it is known. The helper only publishes
the new cookie snapshot after the fresh page verifies that UID at the selected site. Failed or interrupted
verification leaves the previous snapshot in place. Only explicit logout or challenge evidence changes an
unknown browser state into a phone action.


Account sync shares one in-flight check per account. On the prepared MCP runtime it uses fresh own-session
identity to project both account status and capabilities, preserving any existing full profile. A successful
visible login helper triggers an independent fresh verification against the assigned account. After verification
the existing bounded inbox scheduler wakes for that account if reading was held for login or challenge.
