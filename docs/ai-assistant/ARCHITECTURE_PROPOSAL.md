# Architecture Proposal — Stage A

**Phase 1 deliverable.** Design only. Nothing here is built. Evidence labels are defined in `AUDIT_REPORT.md`.

## 1. What is being proposed, in one paragraph

A new NestJS module, `api/src/assistant/`, that answers employee questions about **how to use Agency Care and what the company's procedures say** — and nothing else. It retrieves from a curated document corpus stored in the existing PostgreSQL database, calls Gemini through the client the application already uses, streams an answer with citations that point at real routes and real documents, and refuses anything it has no evidence for. It has **no tool, no service import, and no query that reads customer, deal, agency, or employee records.** That is the whole of Stage A.

Stage B — answering questions about live business data — is specified in §9 as a set of preconditions. It is **not approved and not designed here**.

## 2. Why Stage A is drawn this narrowly

Record-level authorization lives in 25 files with no single enforcement layer (`AUDIT_REPORT.md` §8, `SECURITY_GAP_ANALYSIS.md`). An assistant that calls business services inherits every gap in them, and it leaks through a channel that is far harder to audit than an API response: fluent natural-language prose that nobody diffs.

So Stage A does not mitigate that risk, it **removes it structurally**. There is no code path from the assistant to a business record. That property is worth more than any amount of review, and unlike review it can be enforced by a test (`ACCEPTANCE_CRITERIA.md` §6).

## 3. Components

| Component | Where | What it does |
|---|---|---|
| `AssistantController` | `api/src/assistant/assistant.controller.ts` | Two employee routes (ask, history) and the admin routes for the corpus. Behind the existing `JwtAuthGuard`. |
| `AssistantService` | `assistant.service.ts` | Orchestrates: retrieve, assemble, call model, stream, record. |
| `RetrievalService` | `retrieval.service.ts` | Embeds the question, searches the chunk table, applies filters, returns ranked chunks with their sources. |
| `IngestionService` | `ingestion.service.ts` | Parses an approved document, chunks it, embeds chunk by chunk, writes rows. Runs out-of-band (§6). |
| `assistant.rules.ts` | pure functions | Chunking, prompt assembly, citation validation, refusal decisions, cost accounting. No I/O. This is where the tests live. |
| `AssistantPage` | `web/src/pages/AssistantPage.tsx` | Chat UI, built from the existing shared UI toolkit. |
| Admin corpus screen | `web/src/pages/AssistantCorpusPage.tsx` | Upload, list, re-index, delete, see what is stale. Admin roles only. |

**The UI already has a home for this, and it should use it.** `/ai-center` is a hub (`web/src/pages/AiHub.tsx:13`) with a tab registry of five entries — AI Center, Performance Insight, Risk, Forecast, Health — selected by a `?section=` query parameter, with `/analytics`, `/ai-risk`, `/ai-forecast` and `/ai-health` already redirecting into it (`web/src/App.tsx:226,289-291`). **verified-source.** Adding the assistant is one line in that registry plus the page. A new top-level menu entry would be a sixth place AI lives in a product that just finished consolidating five of them; `/ai-center?section=assistant` is both less work and the better answer.

The repository's existing convention is followed exactly: decision logic in a `*.rules.ts` of pure functions, I/O in the service, and a spec file per rules file. That is why this codebase has 4,425 tests that are worth running — the logic is reachable without a database.

## 4. The request path, and where each check happens

1. `JwtAuthGuard` authenticates. No token, no answer. (Existing guard, not replaced.)
2. A feature flag is read. If the assistant is off, the route returns 404, not an error page (same pattern as `RespondIoHiddenGuard`, `api/src/common/feature-hidden.guard.ts`).
3. A per-user rate limit is applied, **separate from and stricter than** the global 100/min/IP — an LLM request costs money and CPU, so it cannot share a budget with page loads.
4. The question is embedded and the chunk table is searched. **Only chunks whose document is marked published and whose audience includes the caller's role are considered.** Role filtering happens in the SQL `WHERE`, not after retrieval.
5. The prompt is assembled: a fixed system instruction, the retrieved chunks each wrapped in a delimiter and labelled as untrusted reference material, then the user's question.
6. Gemini is called with streaming on.
7. The streamed answer is checked against the retrieved set before citations are shown: a citation that does not correspond to a chunk actually retrieved in step 4 is dropped, not displayed (§7.3).
8. The exchange is recorded: user, question, chunk ids used, token counts, latency, cost. Not the answer text by default — see §8.

Steps 3, 4, 7 and 8 are the ones that do not exist anywhere in the codebase yet and therefore need tests of their own.

## 5. The retrieval store: `pgvector` on the existing database

**Decision (owner, 2026-10-26): `pgvector` on the existing Cloud SQL instance.**

The honest reasoning, because the usual reason does not apply here:

> At today's corpus size — ~106,000 tokens total (`AUDIT_REPORT.md` §6) — **any** retrieval method will find the right chunk. The corpus is small enough that you could put all of it in one prompt. So `pgvector` is not chosen for retrieval accuracy; at this scale that comparison is meaningless. It is chosen for **control**.

What "control" means concretely, each one a thing the alternative does not give:

| Requirement | Why `pgvector` satisfies it |
|---|---|
| Filter by role and publication state **inside the query** | It is a SQL `WHERE` clause on the same transaction as everything else |
| A deleted document is actually gone | `DELETE` on a row, in the same backup and retention regime as the rest of the data |
| Residency is a property of the instance | Embeddings sit in Cloud SQL `asia-east2`; only the text of a question and of retrieved chunks leaves, which is what was approved |
| No new vendor, no new key, no new IAM | It is the database that is already there |
| Cost | Embeddings are computed once and stored; re-reading them costs nothing |

**Rejected: Gemini File Search.** Per-document permission filtering is limited, deletion and update are the vendor's to guarantee rather than ours to verify, and the corpus would leave Cloud SQL. For a corpus whose entire value is that it is curated and revocable, handing custody of it away is the wrong trade.

**Rejected: a dedicated vector database** (Pinecone, Qdrant, pgvector on a separate instance). It adds an operational surface, a second place data can be stale, and a second thing to pay for, to solve a scaling problem this corpus is four orders of magnitude away from having.

**Rejected: no retrieval — put the whole corpus in every prompt.** It would work today and it is genuinely tempting at 106k tokens. It is rejected because the per-question cost scales with the corpus rather than with the question, because role filtering becomes a prompt instruction rather than a query (and a prompt instruction is not a permission check), and because the corpus is expected to grow once SOP documents are uploaded.

### What `pgvector` costs us, stated plainly

1. **The extension must be enabled.** `CREATE EXTENSION vector` is a change to the database. Postgres 16 on Cloud SQL is documented as supporting it; this is **unverified** here because verifying it is itself the change.
2. **Prisma 5.20 cannot model a `vector` column.** The schema will need `Unsupported("vector(N)")` for the column and **raw SQL for the similarity query**. Every other query in this codebase goes through Prisma, so this is the one place that breaks the pattern, and it must be isolated in `RetrievalService` rather than spread.
3. **The index needs memory to build.** On a `db-g1-small` with 1.7 GB, an HNSW build over a large corpus is not free. At today's size it is trivial; this becomes a real constraint if the corpus grows by two orders of magnitude.

## 6. Ingestion must be out-of-band

This is forced by `AUDIT_REPORT.md` §3: one instance, 1 vCPU, 512 MiB, and an OOM restart drops every socket.io connection.

The rule: **the HTTP request that uploads a document does not embed it.**

1. Upload reuses the existing path — `FileInterceptor` with `memoryStorage()` and the 20 MB cap, then `StorageService.savePrivate()` into the private GCS bucket (`api/src/storage/storage.service.ts:48`). A row is written with status `pending`. The request returns.
2. A scheduled worker picks up `pending` documents **one at a time**, streams the file from storage, parses it, and embeds **chunk by chunk** with a bounded concurrency of 1–2, writing each chunk's row as it goes. Peak memory is one document plus one chunk, not the corpus.
3. Failure marks the row `failed` with a reason that is shown on the admin screen. A document stuck in `pending` with nothing said about it is the failure mode to design against — this codebase has shipped that bug before (`agency-care-ctn-outbox`: a dead-letter table written to and never read).
4. If the corpus ever grows past what the shared instance can embed without hurting request latency, the worker moves to a **Cloud Run job** rather than the service. Designing the worker as a callable function with no request context makes that a configuration change, not a rewrite.

Two gaps in the reused pipeline have to be closed first, both noted in `KNOWLEDGE_SOURCE_INVENTORY.md` §5:

- `ATTACHABLE` (`api/src/attachments/attachments.rules.ts:20`) is a whitelist of record kinds, and `knowledge_document` is not in it. One line, test-covered.
- **There is no MIME or file-type check anywhere in the attachment rules** — only size, count, and name sanitisation (**verified-source**). For attachments that is a tolerable looseness. For a corpus that gets parsed and then fed to a language model, it is not: the ingestion path needs its own explicit allow-list (PDF, DOCX, TXT, MD) and must refuse everything else by type, not by extension.

## 7. The answer policy

### 7.1 Language
Answer in the language of the question — Thai for Thai, English for English. The repository's English-only rule governs **UI strings, code, commits and deliverables**; it does not govern the content of a reply to an employee who asked in Thai. The UI chrome around the chat is English; the answer follows the asker.

### 7.2 Refusal
The assistant says it does not know when it does not know, and this must be the easy path rather than a discouraged one. Specifically it refuses, rather than guesses, when:

- retrieval returns nothing above the similarity floor;
- the question asks about a customer, deal, agency, employee or figure — i.e. live business data, which Stage A does not have and must not appear to have;
- the question asks for a decision reserved to a person (approving a discount, confirming a commission, deciding a complaint).

For the second case the refusal must be **specific and useful**: name the screen where the answer lives, so "I cannot see deal data" is followed by "Deals → open the deal → Commission tab".

### 7.3 Citations
Every substantive claim carries a citation to a document section or an application route. A citation is only rendered if it corresponds to a chunk that was actually retrieved for this question — a model is perfectly capable of producing a plausible citation to a document it never saw, and an unverified citation is worse than none, because it transfers unearned confidence to the reader.

### 7.4 What it must never say
It does not invent routes, fields, statuses, permissions or workflows. `AUDIT_REPORT.md` §7 is the reason this is a real risk and not a formality: 429 operations and 40 whole controllers have no documentation, so there are large areas where the model's only option is to extrapolate from the parts it can see. Those are precisely the newest modules, where a confident wrong answer is most likely to be believed.

## 8. Retention, and what gets recorded

| Recorded | Default | Why |
|---|---|---|
| Who asked, when, latency, tokens, cost, chunk ids used | Yes | Without this there is no cost control and no way to tell whether the thing works |
| The question text | Yes, with a retention window | It is the raw material for the golden question set, and employees' questions reveal which screens are confusing |
| The answer text | **Off by default** | It is reconstructable from the question and the chunks, and storing generated prose invites it being treated as a record of fact |

The retention window is an owner decision (`OPEN_QUESTIONS.md`). Questions are employee-written text and may name customers in passing even though the assistant cannot look them up, so the window should be short and the table should not be joined into any report.

## 9. Stage B — not approved, stated so the boundary is explicit

Stage B would let the assistant answer questions about live records. It may be opened only when **all** of the following hold:

1. A **named whitelist** of endpoints, each with a test proving its record-level authorization, reviewed one at a time. Not "the service layer".
2. Every tool has a strict schema, a server-side permission check **independent of** the model's claim about who is asking, a bounded result size, and an audit log entry per call.
3. A model's tool call is treated as an **untrusted request**. The backend decides and executes; the model never receives a capability it can aim.
4. A security suite passes at 100%, including cross-user cases and prompt-injection cases, with the injection corpus drawn from documents an admin could plausibly upload.
5. **Residency is re-approved.** The 2026-10-26 approval covers uploaded SOP text and employees' own questions. It does **not** cover customer or deal data, and it must not be read as covering it.

And the first version should be **three specific tools for the three questions people actually ask most**, identified from `HelpRequest` records (`KNOWLEDGE_SOURCE_INVENTORY.md` §7) — not one general "fetch an authorized record" tool, which is the same unbounded risk with a schema drawn around it.

## 10. Flags and the kill switch

| Flag | Effect |
|---|---|
| `ASSISTANT_ENABLED` | Absent or false: routes return 404 and the menu entry is absent. The default. |
| `ASSISTANT_INGESTION_ENABLED` | Separate switch for the worker, so ingestion can be stopped without taking answers down |
| `GEMINI_MODEL` | Pinned explicitly in `deploy.ps1`, never left to the code default (`AUDIT_REPORT.md` §5) |
| `ASSISTANT_DAILY_TOKEN_CEILING` | When the day's spend passes it, the assistant refuses with a plain message and alerts, rather than continuing to bill |

Both flags go in `deploy.ps1`'s `$ENV_VARS`, because `--set-env-vars` replaces the whole set and a variable passed any other way is dropped on the next deploy. That has happened in this project before (`GCS_PRIVATE_BUCKET`, 2026-08-29).

## 11. What this architecture deliberately does not do

- It does not read Google Drive. The application cannot (`KNOWLEDGE_SOURCE_INVENTORY.md` §6), and the owner chose upload instead.
- It does not introduce a new authentication or authorization system. It sits behind the existing `JwtAuthGuard` and reads `user.role` — not `activeRole`, which is a UI-only switcher (`agency-care-role-check`).
- It does not touch the 25 files of record-level rules. Stage A has no reason to, and a refactor of those under cover of a feature launch would be the riskiest possible way to do that work.
- It does not add a second instance, a Redis adapter, or a queue service.
- It does not replace the existing Gemini call sites. They work; consolidating them is separate work with its own risk.
