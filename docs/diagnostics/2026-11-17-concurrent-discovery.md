# Concurrent discovery interruption

## Evidence

- Nov 17: all ten managed app/connector/DM/login units active. Server recently rebooted; ~6.7 GiB available RAM, disk23% used. No kernel entries in the incident window; this does not establish historical resource use.
- Nov 5 09:27–09:30 Asia/Shanghai: three concurrent goal runs each read ten notes. Their next queries stopped when no search-capable account was available.
- Slot2 get_feed_detail remained active until09:45:56, total10m2s; stack identifies MustWaitDOMStable. Node MCP timeout120s. Subsequent identity/login calls failed after5s trying to acquire the same account lease. This establishes a timeout/ownership mismatch causing collateral failures, not an absence of serialization.
- At09:57 slot2 identity diagnostic explicitly reported loginVisible=true, ownLinks=0. Cannot establish why the platform session expired from this evidence.
- Nov17 fresh automatic checks: 小贺不开快车 and 小鹏汽车-77 require authentication; 地蛋儿 verifies identity but uses the Rednote profile-only test transport. No usable mainland search/DM session is available.
- Workflow SUCCEEDED describes steps finishing; existing business summary correctly reports partial discovery from `blocked`. Generic replay semantics were intentionally preserved.

## Fix

GetFeedDetailWithConfig creates a60s parent work context before browser startup and uses contextual page creation. The action runs inside existing RunWithin to bound even a CDP write that fails to observe cancellation. Independent page cleanup1s and session/browser cleanup42s retain ownership until browser shutdown is acknowledged. Failed cleanup still poisons ownership; no lock deletion, credential reset, or uncertain-send replay.

## Verification

- Application typecheck and2025tests passed (zero failures/skips).
- All four Linux connector/helper artifacts rebuilt from the pinned3935492 base with matching source manifest. Go suites passed during build.
- Regression tests cover deadline inheritance, cleanup budget and three competing reads after cleanup.
- Independent code review: no blocking findings after adding bounded action wait.
- Isolated Chromium DOM-stall test passed as xhsmcp using production browser /opt/xhs-mcp/cache/xiaohongshu-mcp/browser/148.0.7778.215/chrome: earlier deadline wins over10m page timeout, ownership retained until actual browser close, next lease acquired. First attempts incorrectly used an obsolete cache executable that segfaulted; these were failed harness starts, not passing tests.
- Runtime manifest: eba7e7f32f2656ef3f07ab59518323b774ad820aede3b83f8ead0c254482c8b6; verified against current tracked overlay.
- Computer Use: public home and login form load. Console requires login; no authenticated console acceptance claimed.
- Deployed source790c65a on Nov17 at05:53UTC. Initial rsync stalled before activation; retry seeded only807 unchanged files whose SHA256 matched the committed archive, uploaded differences, and verified814 deployable source files with zero mismatches before invoking the unchanged server release workflow.
- Server build: typecheck, frontend build and1852unit tests passed. All10units active; public /healthz=ok; /readyz=ready,31migrations,LLM available. Default research search available, DM receive/send unavailable (this is not per-account proof).
- Backup: /var/lib/xhs-operator/backups/xhs-operator-20261117-135319.db. Rollback: /opt/xhs-operator/rollback.xQpDa4HA. Production overlay script checksum matches local committed source.
- Post-deploy Computer Use: login form loads. Authenticated task/message UI cannot be accepted without console login; mainland message/search acceptance remains blocked by expired platform sessions. User confirmed unable to scan now.

No claim of live authenticated search or private-message delivery until a mainland account is reauthenticated.
