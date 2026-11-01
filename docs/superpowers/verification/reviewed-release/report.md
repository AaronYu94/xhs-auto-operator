# Reviewed console release

Deployed to https://yuke-ai.com after server-isolated typecheck and 87 focused tests passed.

Included compact persistent navigation, workspace layout, separate work history, simple lead recommendations with disclosed evidence, Worker progress and reconnect feedback, and mandatory human review of private messages. Preparation and inbound processing cannot auto-send under legacy AUTO policy. Outreach approval does not send; explicit send is separate. Old automatic approvals require human review again.

Preserved production configuration and database. No messaging or publishing exercised. Scheduler remains disabled. Image generation and persona editor are not implemented by this release.

Backup: `/opt/xhs-operator/reviewed-backup-20261101-113356`.
Manifest: `/tmp/steer-release-files.txt` on deployment host. Staged source: `/opt/xhs-operator/release-review`.

Post-deploy: entry HTML initially had mode 0600; corrected to 0644 before browser verification. Readiness passed. Authenticated browser verified actual workspace data, navigation collapse, work history, lead detail approval button (no send button before approval), and Worker current/history views. No live Worker task started for testing.
