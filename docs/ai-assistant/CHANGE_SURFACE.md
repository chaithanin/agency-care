# Change Surface

**What would be touched, file by file, before anything is touched.** Every existing path below was read in this repository on 2026-10-27 (**verified-source**). Line numbers are where the change lands.

The point of this document is that the owner can see the blast radius before approving it. The short version: **13 new files, 6 existing files modified, 1 environment variable, 3 tables.** Nothing in any business module is edited.

---

## 1. Summary

| | Count | Notes |
|---|---:|---|
| New backend files | 9 | All under `api/src/assistant/` |
| New frontend files | 2 | One page, one admin screen |
| New test files | 6 | Counted separately below |
| Existing files modified | 6 | Each change is additive and listed in §3 |
| New tables | 3 | Plus one enum value on an existing list |
| Environment variables | 2 | One flag, one model id (the latter is step 2, independent) |
| Business modules edited | **0** | This is the structural claim, and a test enforces it |

---

## 2. New files

### Backend — `api/src/assistant/`

| File | Responsibility | Why separate |
|---|---|---|
| `assistant.module.ts` | Wiring | — |
| `assistant.controller.ts` | `POST /assistant/ask`, `GET /assistant/documents`, `POST /assistant/documents`, `POST /assistant/documents/:id/submit`, `POST /assistant/documents/:id/approve`, `POST /assistant/documents/:id/archive`, `DELETE /assistant/documents/:id`, `GET /assistant/usage` | HTTP only; no decisions |
| `assistant.service.ts` | Answer orchestration | I/O, no rules |
| `assistant.rules.ts` | Chunking, prompt assembly, refusal decision, citation binding, audience resolution, redaction | Pure. Repository convention: decisions live in `*.rules.ts` and are tested without a database |
| `retrieval.service.ts` | The similarity query — **the only place raw SQL touching `vector` exists** | Prisma 5.20 cannot model a `vector` column, so confine the exception to one file |
| `ingestion.service.ts` | Out-of-band worker: one document, one chunk at a time | 512 MiB is the constraint (`AUDIT_REPORT.md` §3) |
| `embedding.service.ts` | The Gemini embedding call | One call site, so a model change is one edit |
| `corpus.service.ts` | Document lifecycle: the five states, the approval trail, review dates | A4's conditions live here |
| `usage.service.ts` | Per-question record, daily total, ceiling | The owner made cost tracking a go-live condition, so it is its own file |

### Frontend

| File | Responsibility |
|---|---|
| `web/src/pages/AssistantPage.tsx` | The ask-and-answer screen |
| `web/src/pages/AssistantCorpusPage.tsx` | Admin: upload, the five states, approve, re-index, review dates, failures |

### Tests

`assistant.rules.spec.ts`, `retrieval.spec.ts`, `ingestion.spec.ts`, `corpus.spec.ts`, `usage.spec.ts`, and `api/test/web/assistant-isolation.spec.ts` — the last one being the structural guard, which lives with the other repository-shape tests rather than inside the module it polices.

---

## 3. Existing files modified — all six

### 3.1 `api/src/app.module.ts`

Two lines. `AssistantModule` added to `imports` (the list already holds ~60 modules, so this is the established pattern).

The per-user rate limit is **not** a new mechanism: `ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])` at `api/src/app.module.ts:118` already provides the global limit, applied as an `APP_GUARD` at line 234. A `@Throttle` decorator on the assistant controller overrides it for those routes only. Nothing global changes.

### 3.2 `api/src/prisma/prisma.service.ts`

One block appended to the existing `onModuleInit` migration sequence — the repository's actual migration mechanism, with **111** readiness lines already in this one file (**verified-run**, `grep -c`). The new block follows the same shape: `$executeRawUnsafe`, `IF NOT EXISTS` everywhere, one `… ready` log line.

`CREATE EXTENSION IF NOT EXISTS vector` is the first statement, and it is the **only** statement in this project's history that requires a database privilege the application may not hold. If it fails, the block must log plainly and leave the rest of startup alone — a failed extension must not stop the application serving the other 205 models.

### 3.3 `api/src/attachments/attachments.rules.ts`

One entry added to `ATTACHABLE` at line 20 — `'knowledge_document'`, joining the existing eleven. The list is a frozen `as const` with an `isAttachable` type guard at line 38, so an unknown kind is already refused by name.

**And one real gap closed here.** Nothing in this repository checks file *type* on upload — `attachments.rules.ts` checks size, count and filename only. A sniffed-content allow-list is added for the knowledge kind. Whether it is extended to the other eleven kinds is the owner's call and a separate PR: it would change behaviour on eleven existing features, which is not something to slip into a feature launch.

### 3.4 `api/src/common/feature-flags.ts`

One field on `FeatureFlags` and one line in `featureFlags()`. This is the existing switch mechanism, and its own comment explains why env-var-not-database: `WORKFLOW_AUTOMATION_DISABLED`, `APPOINTMENT_ALARM_DISABLED`, `SUREMDM_SYNC_DISABLED` all work this way, and "one more mechanism to remember is worse than one more deploy."

The payload is already sent on `/auth/me` so **the web never has to guess what is switched off** — which is exactly what the flag-off release gate needs.

### 3.5 `web/src/pages/AiHub.tsx`

One entry in the tab array at line 11. The hub already carries five tabs (`center`, `insight`, `risk`, `forecast`, `health`) and `/ai-center` is already routed at `web/src/App.tsx:279`, so **no new route, no new menu entry, no navigation change.** The admin corpus screen is a second tab, visible only to the admitted roles.

### 3.6 `deploy.ps1`

Two entries in `$ENV_VARS`. This is not optional bookkeeping: `--set-env-vars` replaces the whole set, which is how `GCS_PRIVATE_BUCKET` was silently dropped once before. A variable that is not in that array does not exist in production.

---

## 4. Database — three tables

Added by the mechanism in §3.2, not by `prisma migrate`.

### `assistant_documents`

`id`, `title`, `source_tier` (A/B/C), `audience_roles` (text[]), `status` (`draft` / `pending_approval` / `approved` / `published` / `archived`), `version`, `requires_owner_approval` (bool), `created_by`, `approved_by`, `approved_at`, `published_at`, `review_due`, `storage_path`, `content_sha256`, `ingest_state` (`pending` / `ready` / `failed`), `failure_reason`, timestamps.

The five states are A4's condition, and `requires_owner_approval` is set by the rules function that detects commission, pricing and approval-limit content — so the gate is a column, not a habit.

### `assistant_chunks`

`id`, `document_id`, `ordinal`, `text`, `embedding` (`vector(N)`), `token_count`. One index: HNSW or IVFFlat on `embedding`. **N is pinned at ingestion time and recorded**, because changing the embedding model changes the dimension and silently invalidates every stored vector.

### `assistant_questions`

`id`, `user_id`, `asked_at`, `question_text` (nullable — null when storage is switched off), `question_redacted`, `chunk_ids`, `tokens_in`, `tokens_out`, `cost_usd`, `latency_ms`, `refused` (bool), `refusal_reason`.

A3's conditions in schema terms: `asked_at` drives a 90-day sweep; the text column is nullable so it can be switched off entirely; `question_redacted` holds the masked form; and nothing here is joined into any report — which is a property of the queries, so §6 of `TEST_PLAN.md` tests for it rather than asserting it.

**Retention of the audience filter is a `WHERE` clause, not a filter on results.** The retrieval query reads:

```sql
WHERE d.status = 'published' AND $1 = ANY(d.audience_roles)
```

A2's condition — separate retrieval scope, not post-retrieval filtering — is this line plus the test that no code path can reach a chunk whose document is not published.

---

## 5. What is reused rather than built

Found while measuring the change surface, and each one removes work that earlier drafts assumed:

| Need | Already exists | Path |
|---|---|---|
| Keep external accounts out of a whole controller | `InternalOnlyGuard` + `@InternalSection` — **one-directional, refuses only, grants nothing**, so adding it cannot widen access | `api/src/common/internal-only.guard.ts` |
| Feature switch the web can read | `featureFlags()`, served on `/auth/me` | `api/src/common/feature-flags.ts` |
| Per-user rate limit | `ThrottlerModule`, already an `APP_GUARD` | `api/src/app.module.ts:118` |
| Approval trail | `AuditService.log()`, whose action list already includes `'approve'` | `api/src/audit/audit.service.ts:14` |
| Upload, storage, signed access | The attachment path and `StorageService.savePrivate` | `api/src/attachments/`, `api/src/storage/` |
| Loading, error and empty states | `LoadError`, `TablePager`, `ResponsiveFilters`, `confirm`, `toast` | `web/src/components/` |
| Cron that cannot fail silently | `@CatchCron` | `api/src/common/catch-cron.ts` |
| List caps that report truncation | `capped-list.ts` | `api/src/common/` |
| Date-range boundaries | `day-range.ts` | `api/src/common/` |

`InternalOnlyGuard`'s own documentation is worth quoting for a reason that matters here: it warns against sweeping it across the other 91 unfenced controllers without being asked. Putting it on a **new** controller is not that sweep, and it is in scope.

---

## 6. What is deliberately not touched

| Not touched | Why |
|---|---|
| Any business module (`deals`, `visit`, `agency`, `commission`, …) | Stage A's entire security claim. A test enforces it, not a promise |
| The other 11 `ATTACHABLE` kinds | Adding type checking to them changes eleven live features — its own PR |
| The 25 files of record-level rules | Needed work; doing it under cover of a feature launch is the riskiest way |
| The three existing Gemini call sites | They work. Step 2 pins their model id and changes nothing else |
| `api/prisma/schema.prisma` | Prisma cannot model `vector`; the tables are created by the §3.2 mechanism, which is how every other migration here works |
| Global throttle, global guards, `main.ts` | A per-route override is enough |
| Cloud SQL tier | A1: enable, measure, resize only if measurement says so |

---

## 7. Operational surface

| Concern | Implementation |
|---|---|
| **Audit** | `AuditService.log()` on every state change: upload, submit, approve, publish, archive, delete. Same table as every other approval in this application |
| **Error handling** | A `failed` ingestion row is shown on the admin screen with its reason. This is explicit because the `dead_letter` table in this project was written to for months and read by nothing |
| **Rollback — code** | Traffic flip to the recorded previous revision, pinned, as in every cutover here |
| **Rollback — flag** | Flag off ⇒ routes 404 and the tab is absent. Needs a deploy, which is the known cost of the env-var mechanism |
| **Rollback — database** | `DROP EXTENSION vector` and drop three tables. Nothing existing is altered, so there is nothing to restore. **A backup restore is explicitly not the rollback path** — see `DECISIONS.md` A1 |
| **Monitoring** | Daily token and cost total; `ERROR` line count scoped by revision; ordinary-request p95 before and after |

---

## 8. Estimate

Offered as a range with its basis, not as a date.

| Step | Scope |
|---|---|
| 2 — pin the model id | Hours. One PR, no new behaviour |
| 3 — 33 descriptions + 2 ratchets | The largest documentation step; drafted by the developer, checked by a person |
| 5 — schema | Small; the mechanism is established |
| 6 — ingestion | Medium; the memory bound is the hard part |
| 7 — retrieval and answers | Medium; the refusal logic is where the care goes |
| 8 — UI | Small, because of §5 |
| 9 — cost tracking | Small |
| 10 — golden set | Medium, and gated on a person reviewing `HelpRequest` extracts |

The honest risk to any schedule is not the code. It is steps 3 and 10, both of which need a person to read and judge, and both of which are the steps most likely to be compressed under time pressure — which is why each has its own gate.
