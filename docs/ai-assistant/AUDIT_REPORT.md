# Audit Report — Internal AI Knowledge & Website Assistant

**Phase 1 deliverable.** Design and findings only. No running code is added by this document set.

| | |
|---|---|
| Date | 2026-10-26 |
| Repository | `chaithanin/agency-care`, production branch `feat/all-appointments-clean-on-118a2e2` |
| Live service | `agency-care`, Cloud Run `asia-east2`, project `gtg-crm-499607` |
| Audit mode | Read-only. No files changed outside `docs/ai-assistant/`, no packages installed, no migrations, no IAM or cloud resource changes, no production records read, no secret values printed |

## Document set

| File | What it answers |
|---|---|
| `AUDIT_REPORT.md` | What exists today, measured |
| `ARCHITECTURE_PROPOSAL.md` | What to build, and what was rejected |
| `FEATURE_INVENTORY.md` | What the assistant must know about, and how much of it is documented |
| `KNOWLEDGE_SOURCE_INVENTORY.md` | What it would read, how fresh it is, how it stays fresh |
| `SECURITY_GAP_ANALYSIS.md` | What can leak, and why Stage A cannot |
| `IMPLEMENTATION_PLAN.md` | The order of work and the gate on each step |
| `ACCEPTANCE_CRITERIA.md` | What "done" means, as numbers |
| `OPEN_QUESTIONS.md` | What is decided, what is not, and the cost of guessing |
| `DECISIONS.md` | **Added 2026-10-27.** The owner's five decisions and the conditions on each. Where it conflicts with an earlier document, it wins |
| `CHANGE_SURFACE.md` | **Added 2026-10-27.** Every file that would be touched, with line numbers, and what is deliberately not touched |
| `TEST_PLAN.md` | **Added 2026-10-27.** What is tested, how each test can fail, who runs it, and which guards must be verified by breaking them |
| `RISK_REGISTER.md` | **Added 2026-10-27.** Twenty-two risks; eleven have already happened in this project |

## Evidence labels

Used throughout this set, and they mean exactly this:

- **verified-source** — read in this repository, at the path named.
- **verified-run** — a command was run on this machine and its output is reproduced.
- **verified-live** — read from the live Google Cloud project, read-only.
- **reported** — from a named external source, not independently confirmed.
- **unverified** — stated but not checked. Marked so it is not mistaken for a fact.

## 1. Corrections to the verbal audit of 2026-10-26

Two things stated in the spoken audit were wrong. They are corrected here first, because both were load-bearing for the design.

**1.1 The database instance is `db-g1-small`, not `f1-micro`.**

```
tier=db-g1-small  disk=10GB  POSTGRES_16  region=asia-east2  availability=ZONAL  databaseFlags=(none)
```
**verified-live.** The earlier `f1-micro` claim came from a memory note, not from the instance. The practical consequence is unchanged — Prisma is still pinned to `connection_limit=1&pool_timeout=15` (`api/src/prisma/prisma.service.ts:15`, **verified-source**), which is what a slot-starved instance looks like from the application side — but the starting point for any resize conversation is one tier higher than previously stated, and it is **ZONAL**, meaning no high availability: a resize restarts the only instance there is.

**1.2 Production does not call Vertex AI. It calls the Gemini Developer API with an API key.**

The code supports both modes (`api/src/analytics/analytics.service.ts:161`): Vertex when `GEMINI_VERTEX === 'true'`, otherwise an API key. `deploy.ps1` wires `GEMINI_API_KEY` from the secret `agency-gemini-key` (line 81) and **does not set `GEMINI_VERTEX`, `GCP_PROJECT`, or `VERTEX_LOCATION`** — **verified-source**. So the `asia-southeast1` Vertex default in the code is dead configuration in production; today's calls go to the Developer API endpoint, whose serving region we do not pin.

This matters for the residency statement. The approval recorded on 2026-10-26 was "data may leave Thailand", which covers this. But the earlier description of the current state — "Vertex, Singapore" — was not accurate, and anyone reading it would have drawn a more specific conclusion about where data goes than the configuration supports.

## 2. Stack and surface, measured

| Item | Value | Evidence |
|---|---|---|
| Monorepo | pnpm workspace `api` / `web` / `shared`, Node ≥20, pnpm 11.7.0 | verified-source `package.json` |
| Backend | NestJS 10 + Express, Prisma 5.20, PostgreSQL 16 | verified-source `api/package.json` |
| Frontend | React + Vite + MUI, react-router | verified-source `web/` |
| Controllers | **103 files** | verified-run |
| Route decorators | **990** (`@Get/@Post/@Put/@Patch/@Delete`), **987** distinct method+path | verified-run |
| Pages / web routes | 139 pages, 156 routes | verified-source |
| Prisma models | 205 | verified-source |
| Roles | 10 (`manager`, `super_admin`, `admin`, `closer`, `sales`, `hr`, `marketing`, `staff`, `read_only`, `agency_user`) | verified-source `api/prisma/schema.prisma:16` |
| Tests | **270 spec files, 4,425 tests**, all passing | verified-run (2026-10-26) |
| CI | GitHub Actions, added 2026-10-26 — install / prisma generate / typecheck api / typecheck web / test / build web, no secrets | verified-source `.github/workflows/ci.yml` |
| Auth | JWT access+refresh, Passport, argon2; `JwtAuthGuard`, `RolesGuard` in `api/src/auth/guards.ts` | verified-source |
| Rate limit | 100 requests per minute per IP | verified-source `app.module.ts:118` |
| Secrets | **19**, all via Secret Manager in `deploy.ps1` (the spoken audit said 11; recounted) | verified-source |
| Monitoring | None. No Sentry, no OpenTelemetry, no Cloud Logging SDK — Nest's `Logger` into Cloud Run logs only | verified-source |

The CI line is new since the spoken audit: it was the first agreed prerequisite and it is now in the production branch. It has no effect on the running service; it starts working on the next pull request.

## 3. The runtime envelope, and what it forces

This is the finding the spoken audit did not have, and it constrains the design more than anything else in this report.

```
maxScale=1   containerConcurrency=80   cpu=1   memory=512Mi   timeout=300s
```
**verified-live** (`gcloud run services describe agency-care`).

The entire application runs on **one instance with one vCPU and 512 MiB of memory**, serving up to 80 concurrent requests. `maxScale=1` is not an accident — there is no Redis adapter for socket.io, so a second instance would split the realtime rooms.

Four consequences follow, and the architecture has to answer each one:

1. **An assistant answer competes with everybody's page loads.** There is no second instance to absorb it. Answers must stream rather than block, and must not do heavy work in the request.
2. **512 MiB is small enough that batch embedding in-process is an OOM risk**, and an OOM restart drops every socket.io connection on the only instance. Ingestion has to be out-of-band and bounded — one chunk at a time, not one document in memory.
3. **File upload already runs through `memoryStorage()`** with a 20 MB cap (`api/src/attachments/attachments.controller.ts:60`, `attachments.rules.ts:16`, **verified-source**). Three concurrent 20 MB uploads is 60 MB of the 512 MiB before any parsing. Document ingestion adds parsing on top of that.
4. **`timeout=300s` is generous**, so streaming has room; latency is a user-experience question, not a platform limit.

## 4. Gemini is already integrated — this is not a new vendor

**verified-source.** `@google/genai ^0.7.0` is already a dependency and is used in three places:

| File | Use |
|---|---|
| `api/src/analytics/analytics.service.ts:158` | AI insight generation, behind an `ANALYTICS_PROVIDER` switch |
| `api/src/conversation-log/conversation-log.service.ts:165` | Conversation summarisation, dynamic import |
| `api/src/social/social-ai.service.ts:45` | Social post drafting |

All three resolve the model the same way: `GEMINI_MODEL` from config, **falling back to the literal `'gemini-2.5-flash'`**. There is also a second-provider seam: `analytics.service.ts:111` reads `ANALYTICS_PROVIDER` and can call Claude instead (`@anthropic-ai/sdk ^0.40.0` is a dependency). **`ANTHROPIC_API_KEY` is not wired in `deploy.ps1`**, so in production that branch returns "API key for claude is not configured" — the seam exists in shape, with one provider actually connected.

Consequences for the plan: no new API key, no new IAM, no new vendor review, and a call pattern to copy. The provider seam is worth keeping rather than collapsing.

## 5. The model the application defaults to is end-of-life

**reported, and the sources disagree — read as a flag to check, not as a settled fact.**

- Google's Vertex AI model-lifecycle page lists `gemini-2.5-flash` with a **retirement date of 2026-10-20** — six days before this report — and names successors in its replacement table.
- On the **Gemini Developer API** — the path production actually uses (§1.2) — the same model is listed as **Legacy since 2026-09-18 with no shutdown date announced**.
- Third-party trackers report a different date (2026-10-16) and a different successor than Google's own table.

What was checked here: **no `Gemini call failed` line** — the exact string `social-ai.service.ts:51` logs on failure — appears in 30 days of the production service's logs (**verified-run**). That is consistent with the Developer API path still working. It is **not proof**: success is not logged, and nothing in the logs shows these three features were invoked in that window, so the absence of errors may only mean nobody pressed the button.

Two actions follow, and they are worth taking whether or not this assistant is ever built:

1. **Pin `GEMINI_MODEL` explicitly in `deploy.ps1`** instead of relying on the `|| 'gemini-2.5-flash'` default in three files. A default that is a specific retired model id is a silent failure waiting for a date.
2. **Do not set `GEMINI_VERTEX=true` without changing the model id at the same time.** The code comment at `analytics.service.ts:155` recommends Vertex precisely to avoid regional blocks from Cloud Run in Hong Kong — which means the one change most likely to be made under pressure is the one that moves onto the platform where this model is already retired.

This document deliberately does **not** name a successor model id. The sources disagreed, and a wrong model id written into a design document gets copied into code. The id must be read off Google's live lifecycle page at the moment of implementation.

## 6. The knowledge corpus is small, and only one piece of it is current

**verified-run.** Stripping markup from everything in `docs/`:

| | |
|---|---|
| Files | 24 (11 HTML, 13 Markdown) |
| Extractable text | **233,854 characters** |
| Rough token estimate | **~106,000** (at ~2.2 chars/token for Thai-heavy text — an estimate, not a measurement) |

The whole corpus would fit inside a single large context window with room to spare. Retrieval quality here will be limited by the corpus being thin and stale, not by the retrieval algorithm.

And it is stale almost everywhere (**verified-run**, `git log` per file):

| Source | Last changed | Note |
|---|---|---|
| `manual-5-modules.html` | **2026-10-26** | Generated by `docs/build-module-reference.js`, and a test fails if it falls behind the menu |
| `INTERNAL_CHAT_REQUIREMENTS.md` | 2026-10-20 | |
| `AGENCY_PROMOTIONS.md` | 2026-09-16 | |
| `BOOKING_INTEGRATION.md` | 2026-09-10 | |
| `AgencyCare.openapi.json` | **2026-07-20** | **732 commits ago** |
| `manual-1-system` … `manual-4-sales` | **2026-07-15** | Three months of product change not reflected |
| `MOBILE_API.md` | 2026-06-22 | |

The pattern is the finding: **the only source that is current is the one a test forces to stay current.** Everything maintained by intention is three months behind. Any design that feeds the assistant from hand-written documents inherits that decay, and an assistant that answers confidently from a July manual is worse than no assistant, because the reader cannot tell.

## 7. Route documentation coverage, measured

Previously stated as "462 paths vs 989 decorators — coverage unknown". Now measured by matching method+path between the controllers and `docs/AgencyCare.openapi.json` (**verified-run**; the script is in §Method of `FEATURE_INVENTORY.md`):

| | |
|---|---|
| Distinct real operations | **987** |
| Operations described by the spec | **558** |
| **Coverage** | **56.5%** |
| Real operations absent from the spec | **429** |
| Spec operations with no matching route ("ghost") | **2** |
| Controllers with **zero** coverage | **40**, accounting for **349 routes** |

The two ghosts are `GET /api/expenses/summary/{employeeId}` and `POST /api/deals/{id}/ai-probability`.

The 40 uncovered controllers are not an arbitrary tail. They are, among others, Holding Units, Commission, Agency Promotion, Social, Employee Chat, Agency Onboarding, Advertising, Payments, Gallery Appointments, Training Test, Sale Assessment — that is, **the modules built in the last two months**. The spec describes the application as it stood in July. The parts an employee is most likely to ask about, because they are newest and least familiar, are exactly the parts no document describes.

## 8. Authorization shape

**verified-source.** Record-level access rules live in **25 service and controller files**, plus four shared modules that are the beginning of a common layer:

| Module | Exports |
|---|---|
| `api/src/visit/visit-access.ts` | `planAccess`, `assertPlanRead`, `ownsPlan`, `attendedPlan`, `isExternalRole`, `isVisitManager` |
| `api/src/common/deal-visibility.ts` | `seesEveryDeal`, `assertInternal`, `visibleDealIds`, `assertCanSeeDeal` |
| `api/src/common/role-access.ts` | `can`, `isSalesOnly`, `isAboveSales`, `effectiveRole`, `ADMIN_ROLES` |
| `api/src/common/visit-ownership.ts` | `assertVisitAccess` |

Everything else is an `assertXxx` inside the service that happens to need it. There is no single layer an assistant could call and be safe by construction. This is analysed in `SECURITY_GAP_ANALYSIS.md`, including the evidence that the resulting gaps are real rather than theoretical.

## 9. What could not be verified, and why

| Item | Why not |
|---|---|
| Runtime behaviour of the 139 pages | Requires a signed-in session. I do not sign in as anyone. |
| Whether the three existing Gemini features are actually used | Success is not logged; no invocation evidence either way |
| Which successor model to use | Sources disagree (§5); must be read live at implementation time |
| Whether `pgvector` is enabled on this instance | Requires `CREATE EXTENSION vector`, which is a change. Not attempted. Postgres 16 on Cloud SQL is documented as supporting it — **unverified** here |
| `max_connections` on the instance | No `databaseFlags` are set, so it is the Cloud SQL default for the tier; reading the live value requires a database connection |
| Quality of Thai-language retrieval | Requires a real question set, which does not exist yet |
| Whether the 429 undocumented operations *should* be documented | Needs a per-route reading; that is Phase 3 work |
| Real cost | Depends on questions per day, which is unknown. `ACCEPTANCE_CRITERIA.md` gives the formula instead of a number |
| Number of SOP documents outside the repository | They are in Drive or elsewhere; no read access |

## 10. Summary judgement

The pieces needed for Stage A are mostly present: the model client, the key, the upload pipeline, the storage service, a test culture that is unusually strong (4,425 tests), and now CI to run it. Three things are genuinely in the way, and none of them is the language model:

1. **The platform is one small instance** and this feature wants CPU and memory on it (§3).
2. **The knowledge is stale except where a test holds it current** (§6), and the newest modules are the least documented (§7).
3. **The model the application defaults to is end-of-life** on one of its two supported paths (§5).

The first two shape the architecture. The third is worth fixing this week regardless of this project.
