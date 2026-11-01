# New scan supersedes old scan

User request: remove the “another site is scanning” obstruction; a newly initiated scan should produce a new QR automatically.

Implemented and deployed to yuke-ai.com: actor/store-scoped serialized replacement, acknowledged login-agent cancellation, process-group termination, cleanup sharing, late-close isolation, explicit site labels, one active dialog and a “更换二维码” control. Unmanaged orphaned helpers are quarantined rather than falsely acknowledged as stopped. Production explicitly guarantees old invocation cleanup with systemd KillMode=control-group. Completed accounts and other operators' attempts remain intact.

Validation: full npm build passed 1,409 tests plus typecheck/doctor; final stable-button adjustment passed all 7 UI tests. Independent review confirmed cleanup race and orphan-ack findings were resolved. Tests cover actual process-group cancellation, cross-site replacement, concurrent starts, delayed close, failed cancellation, externally pending cleanup and unmanaged restarts.

Production computer-use evidence:
- Opened mainland QR `bind_0mvvyy3sgea354f7aea`, then refreshed the page without cancelling.
- Opened Rednote entry: new attempt `bind_0mvvyysio89974b485a` on port 18066; previous attempt became cancelled, endpoint released, with detail “已被新的扫码替换”. Only Rednote helper remained running. No cross-site obstruction.
- Clicked “更换二维码”: new attempt `bind_0mvvz0ake04d92b71e8`; prior Rednote attempt cancelled and endpoint released. QR image SHA256 changed from ccd3b672… to 5f7a4cfc… . New QR visibly appeared.
- Closed test dialog, installed stable refresh button fix (polling no longer recreates it), restarted app after cancellation/cleanup completed, reopened Rednote for user.
- All account rows (6), posts (38), leads (14) matched pre-deployment backup. No sends or publications performed.

Backups: /var/lib/xhs-operator/backups/replace-login-20261031. Real phone authentication and Rednote identity/binding are still pending; this verification establishes cancellation/replacement, not completed login.
