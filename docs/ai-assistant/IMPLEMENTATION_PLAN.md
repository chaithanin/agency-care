# Implementation Plan

**Phase 1 deliverable.** No step below has been started except step 0. Each step names who acts and what gates it.

## How to read this

Steps are ordered by dependency, not by preference. A step marked **owner acts** does not start until the owner says so — and two of them cannot be done by anyone else, because they restart the database or change what production serves.

The unit of work is one pull request per step. The owner merges every pull request; `gh pr merge` is blocked for this account by the auto-mode classifier, so a step is not merged until the owner presses the button.

## Step 0 — Continuous integration ✅ done

**Status: in the production branch as of 2026-10-26.**

`.github/workflows/ci.yml` — install (frozen lockfile, pinned pnpm 11.7.0) → prisma generate → typecheck api → typecheck web → test → build web, on every pull request into the production branch. No secrets, no cloud credentials, no deploy, and four assertions hold it that way.

It has **no effect on the running service.** It starts working on the next pull request.

## Step 1 — These documents, reviewed ⬅ you are here

**Owner acts.** Read the eight documents and say which findings are accepted and which are wrong. Three in particular change the plan if the owner disagrees:

- The corpus is half unusable and 33 core screens have no description (`FEATURE_INVENTORY.md` §3, `KNOWLEDGE_SOURCE_INVENTORY.md` §2.1).
- The platform is one instance with 512 MiB (`AUDIT_REPORT.md` §3), which is what forces out-of-band ingestion.
- The model the application defaults to is end-of-life on Vertex (`AUDIT_REPORT.md` §5).

**Gate:** nothing after this starts without it.

## Step 2 — Pin the model id

**Do now, independent of the assistant.** `GEMINI_MODEL` is added to `$ENV_VARS` in `deploy.ps1` with an explicit id read off Google's live model-lifecycle page on the day, replacing reliance on the `|| 'gemini-2.5-flash'` default in three files.

This is worth doing whether or not the assistant is ever built: three existing features resolve their model from a literal that is listed as retired on one of the two supported platforms. One pull request, no new behaviour, and it removes a dated failure from the three features that already use Gemini.

**Gate:** the successor id must come from Google's page, not from this document. The sources disagreed (`AUDIT_REPORT.md` §5) and a model id written into a design document gets copied into code.

## Step 3 — Write the 33 missing screen descriptions

**No assistant code. Pure documentation, and it improves the human manuals too.**

Each of the 33 destinations in `FEATURE_INVENTORY.md` §3 gets a description in `docs/build-module-reference.js`, derived from what the page actually states on screen and checked by a person. Then the two coverage ratchets from `FEATURE_INVENTORY.md` §6: the description count can only go up, and API spec coverage can only go up.

Why before the assistant and not after: this is the single biggest determinant of whether answers are any good, it is reversible, it has no runtime risk, and if the assistant is never built the work is still worth having. It is also the step most likely to be skipped as boring, which is exactly why it has a number.

**Gate:** the ratchet tests pass and the generated file is unchanged by running the generator.

## Step 4 — Decide the database capacity question

**Owner acts. This one restarts the database.**

`pgvector` needs `CREATE EXTENSION vector` and index memory on an instance that is `db-g1-small`, 1.7 GB, **ZONAL** — no high availability, so a resize restarts the only instance there is (`AUDIT_REPORT.md` §1.1).

Two things make this a decision rather than a task:

1. **A restart is a visible outage.** This project has had a 33-minute one from a database change (2026-09-19), and Cloud Run reads secrets only at instance start, which is what turned a short restart into a long one. The window must be chosen deliberately.
2. **The resize may not be needed yet.** The corpus is ~106,000 tokens (`AUDIT_REPORT.md` §6). An index over a corpus that small is not what strains a 1.7 GB instance. The honest recommendation is: **enable the extension on the current tier, measure, and resize only if measurement says so.** Resizing first is paying for an outage against a guess.

**Gate:** the owner names the window. Nothing touches the instance before that.

## Step 5 — Schema and storage

Branch. One migration-by-`onModuleInit` addition in the repository's existing style (inline SQL in `prisma.service.ts`, each logging `… ready`):

- `assistant_documents` — title, source tier, audience roles, status (`pending` / `ready` / `failed`), review date, uploader, storage path, failure reason.
- `assistant_chunks` — document id, ordinal, text, `Unsupported("vector(N)")` embedding, token count.
- `assistant_questions` — user, question, chunk ids used, token counts, latency, cost, timestamp.
- `knowledge_document` added to `ATTACHABLE`.

Prisma 5.20 cannot model a `vector` column, so the similarity query is raw SQL confined to `RetrievalService` and nowhere else (`ARCHITECTURE_PROPOSAL.md` §5).

**Gate:** the migration is idempotent (`IF NOT EXISTS`) and logs its readiness line, like every other migration here.

## Step 6 — Ingestion, out of band

`IngestionService` plus `assistant.rules.ts` chunking functions. Upload reuses the attachment path; the request returns without embedding anything. A worker takes one `pending` document at a time, streams it from storage, and embeds chunk by chunk.

Three things that have bitten this project before and must be built in from the start:

- **A failed document says so on screen.** A `failed` row nobody can see is the `dead_letter` bug again — written to for months, read by nothing.
- **A file-type allow-list by sniffed type**, since nothing checks type today (`SECURITY_GAP_ANALYSIS.md` §6.1).
- **Bounded memory** — one document, one chunk. Not one corpus (`AUDIT_REPORT.md` §3).

**Gate:** rules tests for chunking; an ingestion run on the repository's own 10 employee-facing documents, with peak memory recorded.

## Step 7 — Retrieval and the answer path

`RetrievalService`, `AssistantService`, the prompt assembly and refusal logic in `assistant.rules.ts`, streaming, and the usage record. Role and publication filtering in the `WHERE` clause, not after.

**Gate:** tests 1–4 and 9 from `SECURITY_GAP_ANALYSIS.md` §7. Test 1 — the assistant module imports nothing from any business module — is the one that makes Stage A's central claim enforceable instead of aspirational.

## Step 8 — UI

One line in the `/ai-center` tab registry (`web/src/pages/AiHub.tsx:13`) plus `AssistantPage`, built from the shared UI toolkit so it inherits the existing loading, error, and empty states. Admin corpus screen for upload, status, re-index, delete, and what is past its review date. External roles get 404, not a hidden menu item.

**Gate:** the flag off means the tab is absent and the routes 404.

## Step 9 — Cost tracking

**The owner required this before go-live, and it is its own step so it cannot be absorbed into another.**

Per-question token and cost recording, a daily total, a ceiling that refuses with a plain message and alerts, and a per-user rate limit separate from the global 100/min/IP.

**Gate:** the ceiling demonstrably refuses in a test, and a day's figure is visible somewhere a person looks.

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

Then: flag off at first. On for administrators. On for internal employees. External roles never, without a separate decision.

## Not in this plan

- Stage B — live business data. Preconditions in `ARCHITECTURE_PROPOSAL.md` §9, none met, not approved.
- Google Drive ingestion. Not reachable, and the owner chose upload.
- Any refactor of the 25 files of record-level rules. Needed work; doing it under cover of a feature launch is the riskiest way to do it.
- Consolidating the three existing Gemini call sites. They work.
