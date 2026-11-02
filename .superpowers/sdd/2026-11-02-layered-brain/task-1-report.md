# Task 1 implementation report

Implemented library.ts and index exports: saveKnowledgeDocument, publishKnowledgeDocument,
archiveKnowledgeDocument, listKnowledgeDocuments, retrieveKnowledge and KnowledgeDocument,
KnowledgeDocumentInput, KnowledgeQuery, KnowledgeRetrieval. No schema migration or dependencies.
Managed revisions use immutable dealer_knowledge content rows/data.library metadata; only status/reviewer
metadata change on publish/archive. Publication supersedes prior published evidence. Source names and
locators are retained. Actor and optimistic expected_version are required for review/edit respectively.

queries.ts excludes managed documents from legacy getKnowledge entirely, preventing legacy generic
answerFact paths from bypassing clarification/conflicts; isKnowledgeActive additionally enforces managed
publication, scope and authority. verify.ts rejects withdrawn/expired/foreign/forged/conflicting refs and
prevents managed document text from backing extracted structured claims. Managed retrieval rejects live
price/stock/appointment availability requests with missing structured_facts. Official product and store
operational topic classifications are documented in dealer-brain/SKILL.md and ARCHITECTURE.md.

Verification:
- node --test test/unit/brain/knowledge-library.test.ts — 6 passed.
- node --test test/unit/brain/*.test.ts — 84 passed, 0 failed.
- npm run typecheck — passed.

Tests cover brand inheritance, foreign group/store/brand denial, model/year/trim/region clarification,
expiry, revisions/review/publish/archive, optimistic conflict, sources, contradictory same-topic sources,
authority, stale/forged refs and unsupported financial evidence. Initial compilation exposed use of
transaction rather than the repository's tx API; corrected before passing verification.

Boundaries: deterministic lexical/Chinese-bigram retrieval, no semantic search. Different same-topic
content conservatively conflicts even if semantically compatible. Topic authority classification uses
explicit topic identifiers, not inference from arbitrary text. Legacy verifyClaims receives no customer
context: Task 2 must rerun retrieveKnowledge against current memory and compare returned document IDs
before review/send, especially for nonnumeric prose. Source authority is operator-reviewed brand/store
classification; no external source authenticity verification is claimed. No UI, network or outbound actions.

## Review round 1

Fixed topic identity with matchKey normalization on save, read, query matching and conflict grouping,
including preexisting mixed-case metadata. Relevance now selects normalized topics before checking every
applicable active source in each selected topic; a contradiction cannot hide by using different words.
English and Chinese free-text current price, stock and scheduling questions return missing with
structured_facts instead of document answers. Retrieval now returns one ranked verbatim paragraph (or
sentence for long paragraphs) per document as FactRef.claim; complete immutable source content and
source_locator remain on documents. Expanded core interfaces/content record formatting.

Regression sequence:
- node --test test/unit/brain/knowledge-library.test.ts — initial new regressions failed as expected
  for topic normalization, English operational intent and full-document output; after fixes 9 passed.
- node --test test/unit/brain/*.test.ts — tests 87, suites 19, pass 87, fail 0, cancelled 0, skipped 0.
- npm run typecheck — tsc --noEmit -p tsconfig.json, exit 0.

Added regressions cover contradictory Warranty/warranty topics, a contradictory document without the
query term, English and Chinese free-text price/stock/appointment questions, and precise paragraph
selection excluding unrelated long source content. Quote-to-source verifier roundtrip passes. No schema
or architecture changes; existing context safety boundary remains as documented above.

## Review round 2

Narrowed appointment intent guarding: general English book/booking/schedule/appointment procedure
questions can retrieve store appointment_process documents. Named times/days and live vehicle/slot
availability remain structured_facts, as do Chinese dated/time/slot appointment questions. Available
by itself no longer blocks unrelated document questions. Exported retrieval now validates query object,
nonempty string text and optional nonempty string topic with ValidationError.

Paired procedure/live-availability tests cover English and Chinese; malformed runtime query tests cover
null, missing text, numeric text, empty text and numeric topic. Both new tests failed before the changes.
Verification: node --test test/unit/brain/*.test.ts — tests 89, suites 19, pass 89, fail 0,
cancelled 0, skipped 0. npm run typecheck — tsc --noEmit -p tsconfig.json, exit 0.
