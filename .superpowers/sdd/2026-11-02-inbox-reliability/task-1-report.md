# Inbox reliability implementation report

## Behavior

- The dedicated own-identity tool recognizes login and safety challenges only from a typed tool failure with a valid diagnostic from the trusted explore page. Malformed, incomplete or conflicting evidence remains unavailable. The classification uses fixed messages and discards the diagnostic. Legacy probes and the real sender and peer checks still govern transport.
- Migration 26 adds account-scoped inbox health. The first transient failure waits 60 seconds, then subsequent failures wait 120, 240, 480 and at most 900 seconds. Login and security challenges wait 900 seconds. The background workflow and independent inbox timer honor this schedule. Explicit polls can run immediately with the same verification. Polling shares one in-flight result per account and database handle within the process.
- Each inbound message retains its own transaction. Failed reads and partial batches retain the last successful checkpoint and hold automatic delivery for that account. A complete read commits the checkpoint and healthy state before dispatch. Five-minute replay overlap and account-scoped provider IDs preserve existing receipts and deduplicate messages after restart.
- Verified same-account login makes the next tick due while retaining the last successful read, checkpoint and stored full profile. Automatic messages remain held until a complete read confirms recovery. Account logout pauses sales inbox work.
- The results page links the affected account to its existing login controls. Pending work shows a pause when the account is disconnected. Captured contacts, summaries, batch actions and salesperson handover remain available.
- Automatic mode continues past the lifetime AI reply cap. Manual mode retains the cap. Recorded handoffs, ownership, terminal state, opt-out, facts, rate limits, the activation epoch and unknown-delivery suppression still apply.

## Verification

- Before the fix, the three new regression probes reproduced the wrong expired-login category, a background poll that ignored backoff and a stale automatic reply sent after a failed read.
- The focused Node run covered provider auth, runtime bootstrap, account sessions, conversation ingestion and ownership, automatic delivery and server rendering. **188 passed, 0 failed**.
- `npm run typecheck` passed.
- `npm test` passed with **1,930 tests, 0 failures**.
- `npm run build:frontend` passed. `git diff --check` passed.
- A scripted simulation delivered eight grounded answers across a SQLite reopen, captured a voluntarily provided phone and WeChat, and stopped after refusal. Repeated polls left each confirmed send unique. Separate regressions cover partial reads, no resend of unknown delivery, account isolation, retry ceilings, verified re-login, and escaped account-specific recovery messages.

The focused command was

```sh
node --test --test-concurrency=4 test/unit/providers/xhs-mcp-auth.test.ts test/unit/app/bootstrap.test.ts \
  test/unit/account-sessions/account-sessions.test.ts \
  test/unit/conversation/{automatic-messages,inbox-recovery,conversation,inbound-ownership}.test.ts \
  test/unit/server/{contact-results,no-internals,automatic-message-console}.test.ts
```

## Acceptance limits

The production sender session is expired. Live acceptance requires the account holder to reauthenticate, then an explicitly authorized real send and inbound reply from a known customer. Verification of the console changes used server-render tests and the frontend build. The documented five-minute replay overlap still bounds how far back late arrivals can be discovered.

## Review round 1

The review found that a process interruption between per-message commits could leave a saved draft eligible before
the rest of the inbox replayed. Migration 27 records the hold before provider access or ingestion, preserving the
existing checkpoint, failure count, last success and retry schedule. The transaction that commits a complete
batch also releases the hold. Independent automatic dispatch and the console both respect the persisted hold.

The new regression opens a SQLite snapshot taken after the first inbound and draft commit, before the second
message starts. Before the fix, independent dispatch sent the first reply. With the hold, that dispatch sends
nothing. Complete replay then sends only the current reply, and a repeated poll leaves the send count unchanged.

- `node --test --test-name-pattern 'holds a committed reply after interruption' test/unit/conversation/automatic-messages.test.ts` reproduced the stale send before implementation.
- The focused command above passed **189 tests, 0 failures**, including the original exponential backoff schedule after reopening SQLite and the new interruption case.
- `npm run typecheck` and `git diff --check` passed.
- `npm test` passed **1,931 tests, 0 failures**.
