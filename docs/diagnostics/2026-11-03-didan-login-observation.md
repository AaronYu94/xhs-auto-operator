# 地蛋儿 Rednote login observation — 2026-11-03

User authorized a read-only stability test with their existing account 186700960 and confirmed selecting **添加 Rednote 测试账号**. The bound account is on the Rednote-only instance, not mainland Xiaohongshu. No credentials were transferred between sites. No outbound messages or posts were invoked. This is not a mainland inbox/delivery acceptance test.

## Observation

Account binding completed at 2026-11-03T22:23:26.265Z. A bounded monitor ran six fresh own-identity reads at five-minute intervals, starting at approximately 22:25:20Z and ending at 22:50:36.310Z. The observation lasted 25.26 minutes; the final successful probe was approximately 27 minutes 10 seconds after binding. Each probe opens a new operation browser under existing account ownership and uses the saved, verified Rednote session. This is not continuous network recording.

| Minutes after monitor start | Completed UTC | Identity result | Duration ms |
| --- | --- | --- | --- |
| 0.14 | 2026-11-03T22:25:28.939Z | AVAILABLE | 8447 |
| 5.23 | 2026-11-03T22:30:34.066Z | AVAILABLE | 13574 |
| 10.22 | 2026-11-03T22:35:33.703Z | AVAILABLE | 13211 |
| 15.21 | 2026-11-03T22:40:33.049Z | AVAILABLE | 12558 |
| 20.23 | 2026-11-03T22:45:34.305Z | AVAILABLE | 13815 |
| 25.26 | 2026-11-03T22:50:36.310Z | AVAILABLE | 15780 |

Two additional full own-profile reads completed at 22:26:50.933Z and 22:46:21.139Z. Both verified the correct identity and returned seven notes. Their contents were not logged or exported. No test changed account configuration.

Six of six sampled identity reads and two of two profile reads succeeded. All 13 browser launches observed in the service log during the measurement window used the saved account seed. No service restart occurred. Auxiliary cookies loadts, sec_poison_id and websectiga changed and were persisted on successful verification. No change in the primary web_session/id_token values was observed by the snapshot comparisons; this is not proof that primary-token renewal was exercised. No raw credentials, values, seed values, or credential hashes are included in the evidence.

## One transient renewal failure, not hidden by the successful probes

At 22:46:20.992Z, closing the second full-profile read logged `connector session refresh: same-account publication did not complete`. The fresh verification page was still interactive, with zero own-profile links across 40 reads and no visible login, challenge or error surface. The verifier could not establish identity and correctly did not replace the stored session. The profile request itself returned AVAILABLE; its saved snapshot comparison showed no changes.

The later fresh identity read at 22:50:36.310Z succeeded and saved a verified snapshot without another scan. The account remained authenticated. This demonstrates a transient fresh-page verification failure with subsequent recovery, not a confirmed platform logout. It does not establish why the verification page failed to finish loading, nor that losing a renewal opportunity could never invalidate a different session. No raw HTTP authentication response codes were captured in this test, so no platform revocation policy is inferred.

## Computer Use and limits

Reloaded production accounts page after the final probe and opened 地蛋儿. It displayed **Rednote · 资料读取测试** and **已登录**, matching direct provider evidence. Screenshot: `/tmp/xhs-didan-login-evidence/accounts.png`.

The test did not reproduce the reported approximately twenty-minute logout in this Rednote session. It is a short low-frequency read test with periodic reopening and two profile reads. It does not prove indefinite login stability, high-frequency discovery reliability, mainland Xiaohongshu authentication, or messaging capabilities. No long-running monitor remains after the bounded process completed.

Raw sanitized observations: [JSONL](../superpowers/verification/2026-11-03-didan-login-observation.jsonl).
