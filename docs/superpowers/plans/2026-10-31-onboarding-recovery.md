# Account onboarding recovery

Goal: handle transient connectivity, request uncertainty, expired QR and supported-site redirects in software rather than asking users to diagnose them. Phone consent and explicit identity/owner confirmation remain user actions.

Changes: actor-owned idempotent provisional request IDs; bounded automatic creation/read recovery; automatic QR renewal and one-way supported Rednote handoff; bounded automatic GET reconciliation after uncertain confirmation (never automatic binding resubmission); clear terminal/auth/duplicate outcomes; offline/browser fixture validation before production deployment.

Release gates: focused fault-injection tests, full build, independent race review, computer-use fixture scenarios including lost responses and persistent failure. No live phone scan used as a substitute for QA, no sends/publications. Record any live-authentication validation gap explicitly.
