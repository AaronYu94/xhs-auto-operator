# Dual-site binding verification

Scope: existing mainland account flows plus explicit Rednote account/profile read-only testing. Rednote is not advertised as supporting search, messages, notifications or publication.

## Implementation and checks

- Distinct configured pools with site-filtered reservations; changed-site attempts and normalized endpoint collisions rejected.
- Verified profiles carry site provenance; Rednote own-note links use Rednote. Legacy preparation allocates mainland only.
- Rednote tool whitelist enforced in both the application and isolated reader; optional direct DM helper also refuses Rednote.
- Existing actor, fresh identity, duplicate identity, owner confirmation, idempotence and cleanup protections preserved.
- Full `npm run build`: 1,403 tests passed, 0 failed, typecheck and doctor passed.
- Go site-isolation, read-only REST and helper tests passed. Independent review identified endpoint aliasing and DM-helper bypass; both fixed and re-reviewed with no remaining blockers.

## Production

Deployed on 2026-10-31 around 05:18 UTC. Added only `xhs-mcp@rednote1` on loopback 18066 with independent state, explicit `cookies.json.site=rednote`, isolated binary and systemd override. Existing mainland instance binaries and sessions were not replaced. App/login agent restarted with no active workflow run. Backup: `/var/lib/xhs-operator/backups/dual-site-20261031`.

Production tools/list returned exactly `check_login_status`, `get_my_profile`, `delete_cookies`. App readyz and all relevant services healthy. Compared all rows of xhs_accounts (6), posts (38), leads (14) to pre-deployment backup: unchanged.

Computer use in the user's Chrome tab verified the new “添加 Rednote 测试账号” entry, five-stage preparation, elapsed time, and a real Rednote QR from the independent helper. Phone confirmation was handed to the user. Real account identity/notes read and successful binding are still pending; the QR alone does not prove successful compatibility.

## Wrong-entry follow-up

User screenshot showed the mainland-only redirect error. Computer use confirmed the active dialog was “添加小红书账号”; backend attempt `bind_0mvvyea1w75d4e933cb` used port 18061. The earlier Rednote attempt was cancelled and its helper expired without a confirmed login. After that helper ended, opened the actual Rednote entry: `bind_0mvvyhsfe56e3ca76c7`, port 18066, at 05:24 UTC. This is still awaiting phone confirmation.

Prepared clearer mainland button labels and a persistent selected-site notice locally. Typecheck and 7 onboarding UI tests passed. These two UI files are staged on the server as `/tmp/account-onboarding-js-site-labels.ts` and `/tmp/accounts-site-labels.ts` but deliberately NOT installed/restarted during the active Rednote login. Apply them after this attempt finishes, then reload and verify. Current deployed Rednote entry and title already identify the site.

The previously staged site-label clarification was deployed with the replacement-flow update; see `2026-10-31-replace-login-attempt.md`. No staged UI clarification remains pending.
