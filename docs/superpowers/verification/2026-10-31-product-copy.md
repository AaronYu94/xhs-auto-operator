# Product copy and release review

Scope: live React workspace and server-rendered business pages. Retained layouts, routes, action hooks, database records and approval requirements.

- Removed redundant live-data badges and sidebar implementation assurances.
- Standardized review states and actions: 待审核、审核通过、查看并审核、退回重写.
- Renamed content navigation to 本周计划、待处理、已发布; replaced slogan-like conversation empty states with task descriptions.
- Clarified expired sessions and research-account terminology. Preserved simulation labels, connection failures, manual message registration consequences and uncertain-send safeguards.
- Updated existing copy assertions without removing behavioral checks.

Validation: frontend production build, root build (typecheck, 1,434 unit tests and build diagnostic), six end-to-end tests. Impeccable mechanical detector returned no findings for the inspected targets. Desktop and narrow-screen workspace inspected with computer use.

Release uses the existing SSH deployment pipeline. It backs up the production database and does not upload local data, cookies or environment configuration. Scheduler remains disabled. No publish/send actions are used for verification.

Production verification: https://yuke-ai.com/workspace#attention loads after normal login. The queue shows two content reviews and five outreach reviews; opening content detail preserves the new shell and approval controls. Anonymous workspace API returns 401; readiness/liveness return 200. Production counts remain seven accounts, 15 leads, 38 posts and zero vehicles. Deployment completed with exit code 0. Database backup: `/var/lib/xhs-operator/backups/xhs-operator-20261101-065019.db`; previous code: `/opt/xhs-operator/releases/before-maturity-20261031.tar.gz`.

Release readiness timeout corrected from three seconds to 15 seconds because `/readyz` allows an eight-second provider probe. Local checks bypass proxies. Script syntax validated and the deployed readiness request passed. Existing provider readiness still reports research authentication required and the generation LLM unavailable; deployment does not claim those integrations are operational.
