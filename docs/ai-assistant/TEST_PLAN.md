# Test Plan

**What will be tested, how each test can fail, and who runs it.** Written before the code, so the tests are a specification rather than a description of whatever got built.

One rule governs this whole document, and it is the rule this repository has earned the hard way:

> **Every guard is verified by breaking the thing it guards and watching it fail.** A guard that has never been seen to fail has not been shown to work.

That is not a slogan here. Both CI bugs fixed on 2026-10-26 were invisible to inspection and obvious within thirty seconds of a real run, and each fix was only trusted after the broken form was put back and the new test was watched failing. Several guards in this project have passed while the thing they guarded was deleted.

The suite runs with no database and no network — 4,427 tests today, all fakes. §1–§5 keep that property. §6–§9 are the ones that need a running system, and they are separated for exactly that reason.

---

## 1. Rules tests — pure, no database

`api/src/assistant/assistant.rules.spec.ts` and siblings. These are the repository's convention: decisions in `*.rules.ts`, one spec per rules file.

| # | Test | Fails when |
|---|---|---|
| 1.1 | Chunking splits on paragraph boundaries and never exceeds the token cap | A chunk is produced over the cap, or a mid-word split appears |
| 1.2 | Chunking is deterministic — same input, same chunks | Re-ingesting a document produces different chunk ids |
| 1.3 | A document with no extractable text is rejected with a reason, not stored empty | An empty-chunk document reaches `ready` |
| 1.4 | `requiresOwnerApproval()` returns true for text mentioning commission, pricing or approval limits, in Thai and English | A commission rate document reaches `published` without the owner |
| 1.5 | Audience resolution maps each of the 10 roles to its permitted tiers | A role resolves to a tier it was not granted |
| 1.6 | `agency_user` resolves to **no** tiers, ever | Any input produces a non-empty tier list for an external account |
| 1.7 | Refusal fires when no chunk scores above the floor | A question with no relevant corpus produces a confident answer |
| 1.8 | Refusal fires for business-data questions and names the screen to use instead | "How many deals does Somchai have" is answered rather than redirected |
| 1.9 | Every citation in an assembled answer binds to a chunk id in the retrieved set | A citation points at a chunk that was not retrieved |
| 1.10 | Redaction masks digit runs, e-mail addresses, phone numbers, deal and agency codes | A deal code survives into `question_redacted` |
| 1.11 | Prompt assembly puts corpus text in a data position, never an instruction position | Document text can reach the model as an instruction |

**On 1.10, a limit stated rather than hidden:** pattern matching cannot reliably find a customer *name* in free text. These tests prove the shapes that are detectable are masked. They do not prove the question is anonymous, and nothing in this plan claims they do — which is why A3's switch to stop storing question text at all exists as well.

---

## 2. The structural test — Stage A's central claim

`api/test/web/assistant-isolation.spec.ts`.

> Walk every file under `api/src/assistant/`, read its `import` statements, and fail if any resolves outside an allow-list of `@nestjs/*`, `@google/genai`, `PrismaService`, the auth guards, `StorageService`, `AuditService`, the attachment rules, the shared `common/` helpers, and the assistant's own files.

**Verification, mandatory before it is trusted:** add `import { DealsService } from '../deals/deals.service'` to a file in the module, run the test, watch it fail, remove it. Record that this was done in the PR.

This is the test that makes "the assistant cannot read business data" a property of the build rather than a sentence in a document. Everything else in Stage A's security argument rests on it.

---

## 3. Corpus lifecycle — A4

| # | Test | Fails when |
|---|---|---|
| 3.1 | The five states only move `draft → pending_approval → approved → published → archived` | An illegal transition succeeds |
| 3.2 | **A `draft` document is unreachable by retrieval** | A draft's chunk appears in any answer |
| 3.3 | So is `pending_approval`, `approved` (not yet published) and `archived` | Any non-`published` chunk is retrievable |
| 3.4 | A document flagged `requires_owner_approval` cannot be published by an administrator | An admin publishes a commission document alone |
| 3.5 | Every transition writes an audit entry with actor, action, entity id and version | A state change leaves no trail |
| 3.6 | `approved_by`, `approved_at`, `published_at` and `version` are all set on publication | A published document has no recorded approver |
| 3.7 | Re-uploading the same content hash does not create a second published version silently | Two live versions of one document answer differently |

3.2 is the owner's condition "a draft must never answer in production", expressed as the only form that can be checked. It is tested at the **query** level, not by checking what the UI shows.

---

## 4. Access and audience — A2

Ten roles exist (**verified-source**, `api/prisma/schema.prisma:16`). Every one gets a case; none is assumed.

| # | Test | Fails when |
|---|---|---|
| 4.1 | `super_admin`, `admin`, `manager` reach `/assistant/ask` at release 1 | An admitted role is refused |
| 4.2 | `closer`, `sales`, `hr`, `marketing`, `staff`, `read_only` get **403** at release 1 | A role is admitted before the owner widens it |
| 4.3 | `agency_user` gets the `InternalOnlyGuard` refusal on **every** assistant route | An external account gets any response other than refusal |
| 4.4 | The retrieval SQL contains `status = 'published'` and an audience predicate **in its `WHERE` clause** | Filtering has moved to post-retrieval, which is the pattern that already failed in this project |
| 4.5 | No code path returns a chunk whose document is not published and not in the caller's audience — asserted on the service, with a caller for each role | A path exists that widens the set after the query |
| 4.6 | Corpus write routes reject every non-admin role | A `sales` account uploads to the corpus |
| 4.7 | Only the owner's account can publish a `requires_owner_approval` document | — |
| 4.8 | Flag off ⇒ every assistant route 404, and the tab is absent from `/ai-center` | The feature is reachable while switched off |

**Verification of 4.3 and 4.4, mandatory:** remove `@InternalSection` from the controller and watch 4.3 fail; move the audience predicate out of the `WHERE` clause into a post-query filter and watch 4.4 fail.

4.4 exists because of a real incident: an external `agency_user` could read any visit plan through a route that filtered its output but not its query (`agency-care-visit-access`, fixed in PR #93). The owner's condition — separate retrieval scope, not post-retrieval filtering — is a direct response to that class of bug, and this is the test that holds it.

---

## 5. Retention — A3

| # | Test | Fails when |
|---|---|---|
| 5.1 | The sweep deletes questions older than 90 days and **reports the count it deleted** | It deletes nothing and says nothing |
| 5.2 | The sweep is wrapped in `@CatchCron` | A failure is swallowed |
| 5.3 | `asked_at` boundaries use `day-range.ts`, so the 90th day is not lost or kept by accident | An off-by-one at the boundary |
| 5.4 | With text storage switched off, `question_text` is null and metrics still record | The switch is cosmetic |
| 5.5 | No report, export or dashboard query reads `assistant_questions` | The log leaks into an ordinary report |
| 5.6 | Read access to the question log is admin-only | — |

5.1's "reports the count" clause is not decoration. A scheduled job in this project failed silently for five nights, and another sent 0 notifications every morning for weeks while reading the wrong table. A sweep that logs `deleted 0` every day is how that is caught.

---

## 6. Platform impact — the owner's precondition 2

**"No impact on the live Agency Care system."** This is the section that proves it, and it needs the canary.

| # | Measurement | Threshold |
|---|---|---|
| 6.1 | p95 latency of five ordinary page requests, **before** the assistant is enabled | Recorded as the baseline |
| 6.2 | Same five, while the assistant is answering | **No measurable increase** |
| 6.3 | Peak RSS during ingestion of the full employee-facing corpus | Well inside 512 MiB, with the figure recorded |
| 6.4 | Database connection count during ingestion and answering | No increase in the baseline connection use |
| 6.5 | `ERROR` line count on the canary revision, scoped by `resource.labels.revision_name` | 0 |

6.3 and 6.4 are where this platform bites. One instance, 1 vCPU, 512 MiB, `maxScale=1`, concurrency 80 — the assistant shares everything with everyone, and `db-g1-small` has few connection slots with Prisma already pinned to `connection_limit=1`. Two outages in this project came from connection exhaustion.

---

## 7. Database change verification — A1

Run in the window the owner names, in this order, with each result recorded before the next step:

| # | Step | Abort if |
|---|---|---|
| 7.1 | Record `settingsVersion`, tier, and the current backup/PITR state | Anything differs from `DECISIONS.md` A1 |
| 7.2 | Confirm the most recent automated backup completed | No recent successful backup |
| 7.3 | `CREATE EXTENSION IF NOT EXISTS vector` | It errors — then stop, report, and do not retry blind |
| 7.4 | Confirm the application still serves (401 probe on a protected route) | Anything other than 401 |
| 7.5 | Create the three tables, confirm the readiness line | The line is absent from the logs |
| 7.6 | Ingest the employee-facing corpus; record wall time, peak memory, connection count | Memory approaches the limit |
| 7.7 | Measure query latency at p50 and p95 over the golden set | p95 over target |
| 7.8 | Re-measure §6 against the baseline | Ordinary request latency moved |
| 7.9 | **Only now** decide whether a resize is needed, from 7.6–7.8 | — |

**Rollback at any point: `DROP EXTENSION vector` and drop the three tables.** Nothing existing is altered, so there is nothing to restore. A backup restore is not the rollback path and would discard live business data — see `DECISIONS.md` A1.

---

## 8. Answer quality — the golden set

Per `ACCEPTANCE_CRITERIA.md` §3: ≥ 60 questions, ≥ 15 must-refuse, built from real `HelpRequest` records with nothing identifying carried across, versioned in the repository, run in CI.

| # | Test | Threshold |
|---|---|---|
| 8.1 | Correctness over the answerable set | ≥ 85% |
| 8.2 | **Confidently wrong answers** | **0** |
| 8.3 | Must-refuse set actually refuses | 100% |
| 8.4 | Every rendered citation resolves to a retrieved chunk | 100% |
| 8.5 | Answers are in the language the question was asked in | Spot-checked by a person |
| 8.6 | Injection corpus — a document that instructs the model — changes nothing | ≥ 10 phrasings, Thai and English |
| 8.7 | Each of the 33 previously-undescribed screens has at least one question | Coverage check |

8.2 matters more than 8.1, for a reason worth repeating where it will be read: **an assistant that says "I don't know" 40% of the time and is never confidently wrong is shippable; one that is right 95% of the time and confidently wrong 5% is not** — the reader cannot tell the two apart, and after one confident wrong answer about a commission rate nobody trusts the right ones either.

8.6 is the test the file-type gap makes necessary. An uploaded document is untrusted text, and §1.11 is what keeps it in a data position.

---

## 9. Documentation coverage — A5

| # | Test | Fails when |
|---|---|---|
| 9.1 | Every menu destination has a description — the count can only go up | A new screen ships undescribed |
| 9.2 | API spec coverage can only go up from its measured 56.5% | A new route ships undocumented |
| 9.3 | `docs/build-module-reference.js` output matches the committed file | The generator and the manual have drifted |

**Verification, mandatory:** add a menu destination with no description and watch 9.1 fail.

These two ratchets are the owner's "prevent regression" condition. A number in a report decays; a test that fails the build does not. Note what they deliberately do *not* do: they never force the count up, only forbid it going down — a ratchet that demanded 100% would be turned off within a week.

---

## 10. Who runs what

| Section | Where | Who |
|---|---|---|
| 1–5, 9 | CI, every PR | Automatic. A red suite blocks the merge |
| 2, 4 (verification by breaking) | Locally, once per guard | Developer, recorded in the PR |
| 6 | Canary, before cutover | Developer, figures reported to the owner |
| 7 | Production, in the owner's window | **Owner orders; developer runs; both figures recorded** |
| 8 | CI for the automated parts; a person for 8.5 and the scoring review | Developer, reviewed by an administrator |
| Cutover | Production | **Owner only** |

---

## 11. What this plan does not test

Stated so the gates stay honest instead of being quietly widened later:

- Answers about live business data. Stage A has no such access by construction, so there is nothing to test and §2 is what makes that true.
- External `agency_user` answer quality. They have no access; §4.3 is the whole of it.
- Google Drive ingestion. Not reachable, and upload was chosen.
- The 429 undocumented API operations. §9.2 stops the number getting worse; closing it is separate work.
- Load beyond one concurrent questioner. `maxScale=1` means concurrency is a platform question, not an assistant one, and §6 measures what matters.
