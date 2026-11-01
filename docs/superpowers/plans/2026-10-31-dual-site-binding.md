# Dual-site binding implementation plan

**Goal:** Add an explicitly selected Rednote read-only test account alongside existing mainland accounts.

**Architecture:** Keep separate provisioned pools and cookie files. Add optional Rednote pool configuration; reserve only endpoints for the chosen site. Persist the site in verified profile metadata. Run the existing limited Rednote reader in its own new server slot; do not replace mainland readers. Only login, own-profile/notes reading and session logout are enabled for Rednote.

**Constraints:** Preserve all existing accounts and data. No sending, publication, scheduler activation, cookie domain conversion or silent cross-site fallback. Real success requires fresh backend identity, explicit owner confirmation and persisted binding.

- [x] Add pool site selection, API validation, profile provenance and regression tests.
- [x] Add explicit Rednote entry and site labels using current controls/layout.
- [x] Harden/rebuild isolated Rednote reader and helper; test allowed operations and origin isolation.
- [x] Deploy an additional independent slot with backup; verify services and original data.
- [ ] Use computer use for live scan and binding; hand off phone confirmation and report actual results.
