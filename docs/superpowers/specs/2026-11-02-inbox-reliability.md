# Automatic inbox recovery and continued conversation

The system must receive replies reliably from explicitly known customers, answer legitimate follow-up questions using existing grounded knowledge, and record voluntarily provided WeChat/phone contacts. A disconnected sender must be visibly disconnected rather than apparently following customers. The operator currently cannot reauthenticate; real send/receive acceptance is blocked, but recovery software and simulated end-to-end tests can be completed and deployed.

Preserve verified sender/peer identity, endpoint lanes, no automatic retry of unknown send outcomes, opt-out/terminal/ownership/budget/fact-grounding guards, existing fixed automatic messaging activation epoch, replay deduplication and all historical messages. Never fake production inbound events or borrow other sessions. Do not introduce runtime dependencies.

Persist per-account poll health, bounded retry scheduling and safe failure categories across restarts. Login-required/challenge conditions need actionable account-page guidance and infrequent recovery probes; transient failures need bounded exponential backoff. A failed or partially ingested inbox must not dispatch pending automatic replies against stale context. Recovery resumes from the existing successful checkpoint and does not resend confirmed messages. Successful reauthentication should promptly unblock recovery. Account status remains the existing domain type.

Dedicated own-identity diagnostic evidence can identify login/challenge failure, but malformed or ambiguous diagnostics must remain fail closed. Remove redundant identity checks only if existing read/send security guarantees remain intact.

Automatic mode must not stop a legitimate conversation solely because its lifetime AI reply count reached the legacy cap. Preserve manual-mode cap and substantive handoffs/refusals. Do not repeatedly ask for contact, send unsolicited nudges, or fabricate missing facts. Do not silently clear existing genuine handoffs.
