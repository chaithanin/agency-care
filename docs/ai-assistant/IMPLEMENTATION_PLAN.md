# Implementation Plan

**Phase 1 deliverable.** No step below has been started except steps 0 and 1. Each step names who acts and what gates it.

**Updated 2026-10-27** against the owner's decisions. The decisions themselves, with the conditions attached to each, are in `DECISIONS.md` — that file is the authority and this one is the sequence. Three companion documents were added at the owner's request and are referenced from the steps below: `CHANGE_SURFACE.md` (what would be touched, file by file), `TEST_PLAN.md` (what is tested and how each test can fail), `RISK_REGISTER.md` (twenty-two risks, eleven of which have already happened here).

## How to read this

Steps are ordered by dependency, not by preference. A step marked **owner acts** does not start until the owner says so — and two of them cannot be done by anyone else, because they restart the database or change what production serves.

The unit of work is one pull request per step. The owner merges every pull request; `gh pr merge` is blocked for this account by the auto-mode classifier, so a step is not merged until the owner presses the button.

## Step 0 — Continuous integration ✅ done

**Status: in the production branch as of 2026-10-26.**

`.github/workflows/ci.yml` — install (frozen lockfile, pinned pnpm 11.7.0) → prisma generate → typecheck api → typecheck web → test → build web, on every pull request into the production branch. No secrets, no cloud credentials, no deploy, and four assertions hold it that way.

It has **no effect on the running service.** It starts working on the next pull request.

## Step 1 — These documents, reviewed ✅ done

**Status: the owner answered all five questions on 2026-10-27, each with conditions.** Recorded in `DECISIONS.md`.

The five decisions in one line each: enable `pgvector` on the current tier without resizing, after verifying backup and recovery · administrators first, internal employees by role after testing, external accounts never without a separate corpus · questions kept 90 days, access restricted, deletion designed, personal data reduced · administrators upload, the owner approves anything about commission, pricing or approval limits, and a draft never answers in production · all 33 descriptions drafted from the real UI, checked by a person, with ratchet tests against regression.

Four things the owner's conditions changed in this plan, rather than merely confirming:

- **Step 4 is no longer a resize.** It is enable-then-measure, and the measurement decides. Backup and recovery were verified while writing `DECISIONS.md`: daily backups, 7 retained, point-in-time recovery over a week. Two unrelated findings came out of that check and need their own decision — no maintenance window is configured, and deletion protection is off (`RISK_REGISTER.md` R-02, R-03).
- **Step 5 carries A4's five document states** and the approval columns, not a single `published` boolean.
- **Step 7's audience filter is a `WHERE` clause**, because the owner ruled out post-retrieval filtering by name.
- **Step 11's rollout is three stages, not two**, and external accounts are excluded by construction rather than by configuration.

**Gate:** passed.

## Step 2 — Pin the model id

**Do now, independent of the assistant.** `GEMINI_MODEL` is added to `$ENV_VARS` in `deploy.ps1` with an explicit id read off Google's live model-lifecycle page on the day, replacing reliance on the `|| 'gemini-2.5-flash'` default in three files.

This is worth doing whether or not the assistant is ever built: three existing features resolve their model from a literal that is listed as retired on one of the two supported platforms. One pull request, no new behaviour, and it removes a dated failure from the three features that already use Gemini.

**Gate:** the successor id must come from Google's page, not from this document. The sources disagreed (`AUDIT_REPORT.md` §5) and a model id written into a design document gets copied into code.

## Step 3 — Write the 33 missing screen descriptions

**No assistant code. Pure documentation, and it improves the human manuals too.**

Each of the 33 destinations in `FEATURE_INVENTORY.md` §3 gets a description in `docs/build-module-reference.js`, **drafted by the developer from the real UI and real system behaviour, then checked by an administrator or the responsible owner before publication** (A5). Covering Home, Dashboard, My Day, Visits, Agencies, Approvals, Employees, Settings and the rest.

Then the two coverage ratchets from `FEATURE_INVENTORY.md` §6: the description count can only go up, and API spec coverage can only go up from its measured 56.5%. Note what they deliberately do not do — they never force the count up, only forbid it going down. A ratchet demanding 100% would be switched off within a week.

Why before the assistant and not after: this is the single biggest determinant of whether answers are any good, it is reversible, it has no runtime risk, and if the assistant is never built the work is still worth having.

**It is also scored as the highest-likelihood risk in the whole register** (`RISK_REGISTER.md` R-18), because every other risk there is held by a test or a switch and this one is held only by a decision to do dull work. This project has a named pattern for notes claiming something was not done that turned out to be wrong six times — and the mirror of it is work that is assumed done because a plan listed it.

**Gate:** the ratchet tests pass, verified by adding a destination with no description and watching the test fail; and the generated file is unchanged by running the generator.

## Step 4 — Enable the extension, then measure ⬅ you are here

**Decided (A1): enable `vector` on the existing `db-g1-small`. Do not resize. Owner names the window.**

### Condition 1 is already answered

Backup and recovery were verified on 2026-10-27 (**verified-live**, full table in `DECISIONS.md` A1): backups enabled at 06:00, **7 retained**, **point-in-time recovery on**, transaction logs retained 7 days in Cloud Storage, disk auto-resize on. Recovery is in better shape than the earlier documents assumed.

**But the backup is not the rollback for this change, and it would be dangerous to say it was.** Restoring a backup to undo `CREATE EXTENSION vector` would discard every booking, visit and message written since the restore point. The rollback is `DROP EXTENSION vector` — local, immediate, touching nothing else. The backup covers a *different* risk: an unrelated failure inside the window.

### What this step actually costs — corrected

**`CREATE EXTENSION` should not restart the instance.** It loads a shared library into the session and registers the type and operators in the catalogue; a restart would be needed only to change `shared_preload_libraries`, which `pgvector` does not require. That is **reported** from PostgreSQL and Cloud SQL documentation and **unverified on this instance** — which is precisely why the window is still asked for. The first run is not the moment to discover an exception.

So the earlier ordering was more pessimistic than the facts warrant: the *resize* restarts the instance; the *extension* should not. The resize is what A1 removed from this step.

### The maintenance plan, as asked

Run as `TEST_PLAN.md` §7, in order, each result recorded before the next: confirm instance state matches `DECISIONS.md` → confirm the latest backup succeeded → `CREATE EXTENSION IF NOT EXISTS vector` → 401 probe to prove the app still serves → create the three tables and see the readiness line → ingest the corpus recording wall time, peak memory and connection count → measure p50/p95 → re-measure ordinary request latency against the baseline → **only then** decide on a resize.

Abort and report at any failure. Do not retry blind.

### What the owner still has to decide, separately

Both found while verifying the backups, both unrelated to this project, both one command (`RISK_REGISTER.md` R-02, R-03):

- **No maintenance window is configured**, and a newer maintenance version is already available — so Google can restart the only instance there is, in working hours, whether or not this project proceeds. This is the largest database risk found while preparing the plan.
- **Deletion protection is off** on the instance holding all production data.

**Gate:** the owner names the window, and is told before and after, per A1's fourth condition.

## Step 5 — Schema and storage

Branch. One migration-by-`onModuleInit` addition in the repository's existing style (inline SQL in `prisma.service.ts`, each logging `… ready`):

Full column lists in `CHANGE_SURFACE.md` §4. The shape the owner's conditions forced:

- `assistant_documents` — carries **A4's five states** (`draft` / `pending_approval` / `approved` / `published` / `archived`), not a `published` boolean, plus `version`, `created_by`, `approved_by`, `approved_at`, `published_at`, `review_due`, and **`requires_owner_approval`** set by a rules function that detects commission, pricing and approval-limit content. The gate is a column, not a habit.
- `assistant_chunks` — document id, ordinal, text, `vector(N)` embedding, token count. **N is pinned and recorded**, because changing the embedding model changes the dimension and silently invalidates every stored vector.
- `assistant_questions` — `question_text` **nullable**, so A3's switch to stop storing text at all is real rather than cosmetic, plus `question_redacted`, the metrics, and `asked_at` driving the 90-day sweep.
- `knowledge_document` added to `ATTACHABLE` (`api/src/attachments/attachments.rules.ts:20`).

Prisma 5.20 cannot model a `vector` column, so the similarity query is raw SQL confined to `RetrievalService` and nowhere else (`ARCHITECTURE_PROPOSAL.md` §5).

**Gate:** the migration is idempotent (`IF NOT EXISTS`) and logs its readiness line, like the 111 already in that one file. A failed `CREATE EXTENSION` must log plainly and leave the rest of startup alone — it must not stop the application serving the other 205 models.

## Step 6 — Ingestion, out of band

`IngestionService` plus `assistant.rules.ts` chunking functions. Upload reuses the attachment path; the request returns without embedding anything. A worker takes one `pending` document at a time, streams it from storage, and embeds chunk by chunk.

Three things that have bitten this project before and must be built in from the start:

- **A failed document says so on screen.** A `failed` row nobody can see is the `dead_letter` bug again — written to for months, read by nothing.
- **A file-type allow-list by sniffed type**, since nothing checks type today (`SECURITY_GAP_ANALYSIS.md` §6.1).
- **Bounded memory** — one document, one chunk. Not one corpus (`AUDIT_REPORT.md` §3).

**Gate:** rules tests for chunking; an ingestion run on the repository's own 10 employee-facing documents, with peak memory recorded.

## Step 7 — Retrieval and the answer path

`RetrievalService`, `AssistantService`, the prompt assembly and refusal logic in `assistant.rules.ts`, streaming, and the usage record.

**Audience and publication live in the `WHERE` clause, and this is now a requirement rather than a preference** — the owner ruled out post-retrieval filtering by name (A2), and this project has already had the bug it protects against: an external account could read any visit plan through a route that filtered its output but not its query (PR #93).

```sql
WHERE d.status = 'published' AND $1 = ANY(d.audience_roles)
```

**Gate:** `TEST_PLAN.md` §2, §3.2–3.3 and §4.4–4.5. §2 — the assistant module imports nothing from any business module — is the one that makes Stage A's central claim enforceable instead of aspirational, and it is trusted only after `DealsService` has been imported deliberately and the test watched failing.

## Step 8 — UI

One entry in the `/ai-center` tab registry (`web/src/pages/AiHub.tsx:11`, which already carries five tabs) plus `AssistantPage`, built from the shared UI toolkit so it inherits the existing loading, error and empty states. **No new route and no new menu entry** — `/ai-center` is already routed at `web/src/App.tsx:279`.

A second tab is the admin corpus screen: upload, the five states, approve, re-index, delete, what is past its review date, and **failed ingestions with their reason on screen**. That last one is explicit because this project wrote to a `dead_letter` table for months that nothing read.

Three existing pieces are reused rather than built (`CHANGE_SURFACE.md` §5): `InternalOnlyGuard` for A2's external exclusion — one-directional, refuses only, so adding it cannot widen anyone's access; `featureFlags()` on `/auth/me`, so the web never has to guess what is switched off; and `@Throttle` over the existing global limiter for A3's per-user ceiling.

**Gate:** flag off means the tab is absent and the routes 404 (`TEST_PLAN.md` §4.8).

## Step 9 — Cost tracking and question retention

**Both were made conditions of go-live, so this is its own step and cannot be absorbed into another.**

**Cost:** per-question token and cost recording, a daily total, a ceiling that refuses with a plain message and alerts, and a per-user limit via `@Throttle` over the existing global 100/min/IP. The ceiling exists for the denial of service against everyone else's page loads on this single instance — not for the bill, which is measured at roughly $6–29 a month.

**Retention (A3):** a 90-day sweep, wrapped in `@CatchCron`, using `day-range.ts` for the boundary so the 90th day is not lost or kept by accident, and **logging the count it deleted, including zero.** That last clause is not decoration: a scheduled job here failed silently for five nights, and another sent 0 notifications every morning for weeks while reading the wrong table.

Also: admin-only read access to the log, masking of the detectable shapes (digit runs, e-mail addresses, phone numbers, deal and agency codes), and a switch that stops storing question text altogether while keeping the metrics.

**The limit of the masking, stated rather than buried:** pattern matching cannot reliably find a customer *name* in free text. What is claimed is that detectable shapes are masked, that nothing is joined into a report, that the sweep deletes, and that the text can be switched off entirely. A name-detector is not claimed, because one that worked would be a different kind of product.

**Gate:** the ceiling demonstrably refuses in a test; the sweep's deletion is proven by test (`TEST_PLAN.md` §5); a day's figure is visible somewhere a person actually looks.

## Step 10 — Evaluation

The golden question set — real questions extracted and paraphrased from `HelpRequest` records by a person, with nothing identifying carried over (`KNOWLEDGE_SOURCE_INVENTORY.md` §7) — plus the security corpora. Versioned in the repository, run in CI.

**Gate:** the thresholds in `ACCEPTANCE_CRITERIA.md`.

## Step 11 — Release

The project's deploy discipline, unchanged:

1. Confirm every commit is an ancestor of the production branch — `git merge-base --is-ancestor <sha> origin/feat/all-appointments-clean-on-118a2e2` **for each one**. A pull request showing MERGED is not proof; this has produced orphaned commits three times.
2. Run tsc and the full suite on the **merged** tree, not on the branch.
3. `.\deploy.ps1` from the repository root. Only `"canary is up"` means ready.
4. Warm 42 times at ~1.1 s intervals — the app's own 100/min/IP limit returns 429 if warmed faster, which is the app working correctly, not a broken canary.
5. Count `ready` and `ERROR` lines scoped by `resource.labels.revision_name`.
6. Prove the new route with 404 → 401: absent on production, present and refusing anonymous callers on canary.
7. Verify the bundle by **marker count** on anchored `assets/...` paths, not by a string being present somewhere.
8. **Owner orders the cutover.** Pinned: `--to-revisions REV=100 --remove-tags canary`. Never `--to-latest`.
9. Record the rollback revision before cutting over.

### Rollout, as the owner set it (A2)

| Stage | Who | Condition to move on |
|---|---|---|
| 0 | Nobody — flag off | Routes 404, tab absent, proven by test |
| 1 | `super_admin`, `admin`, `manager` | All twenty gates in `ACCEPTANCE_CRITERIA.md` §1, and real use by administrators |
| 2 | Internal employees by role and permission | Owner widens it explicitly. The seven remaining roles are 403 until then |
| — | **`agency_user` and any external account: not permitted** | Would need a separate decision **and a separate corpus, retrieval scope and access control** — not the internal corpus with results filtered afterwards |

The external row is not a configuration setting. `InternalOnlyGuard` refuses those accounts at the controller, and `TEST_PLAN.md` §4.3 is verified by removing the guard and watching the test fail.

## Not in this plan

- Stage B — live business data. Preconditions in `ARCHITECTURE_PROPOSAL.md` §9, none met, not approved.
- Google Drive ingestion. Not reachable, and the owner chose upload.
- Any refactor of the 25 files of record-level rules. Needed work; doing it under cover of a feature launch is the riskiest way to do it.
- Consolidating the three existing Gemini call sites. They work.
