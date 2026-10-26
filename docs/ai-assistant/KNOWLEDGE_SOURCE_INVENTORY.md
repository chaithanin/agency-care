# Knowledge Source Inventory

**Phase 1 deliverable.** Evidence labels are defined in `AUDIT_REPORT.md`.

## 1. Everything in the repository that could be a source

**verified-run** 2026-10-26. Character counts are of extractable text with markup stripped; dates are the last commit that touched the file.

| File | Chars | Last change | Employee knowledge? |
|---|---:|---|---|
| `manual-combined-en.html` | 20,344 | 2026-07-15 | **Yes** |
| `manual-howto-stepbystep.html` | 12,959 | 2026-07-15 | **Yes** |
| `manual-2-admin.html` | 12,892 | 2026-07-15 | **Yes** |
| `user-permission-employee-guide-en.html` | 12,365 | 2026-07-15 | **Yes** |
| `manual-1-system.html` | 12,133 | 2026-07-15 | **Yes** |
| `manual-4-sales.html` | 11,556 | 2026-07-15 | **Yes** |
| `manual-3-manager.html` | 10,606 | 2026-07-15 | **Yes** |
| `manual-5-modules.html` | 10,461 | **2026-10-26** | **Yes** |
| `คู่มือ-user-permission-employee.html` | 10,344 | 2026-07-15 | **Yes** (Thai) |
| `starred-screens.html` | 1,245 | 2026-07-20 | **Yes** |
| `AGENCY_PROMOTIONS.md` | 4,716 | 2026-09-16 | Partly — mixes rules with implementation |
| `BOOKING_INTEGRATION.md` | 6,070 | 2026-09-10 | Partly |
| `INTEGRATION_CHECKLIST.md` | 30,153 | 2026-07-20 | No — engineering |
| `integration-reference.html` | 7,285 | 2026-07-20 | No — engineering |
| `INTERNAL_CHAT_REQUIREMENTS.md` | 10,197 | 2026-10-20 | No — a requirements document |
| `MOBILE_API.md` | 6,906 | 2026-06-22 | No — engineering |
| `social-media/SOCIAL_MEDIA_AUDIT.md` | 11,770 | 2026-08-11 | No |
| `social-media/SOCIAL_MEDIA_IMPLEMENTATION_PLAN.md` | 9,085 | 2026-08-11 | No |
| `social-media/SOCIAL_MEDIA_FINAL_REPORT.md` | 6,986 | 2026-08-11 | No |
| `social-media/SOCIAL_MEDIA_OAUTH.md` | 2,944 | 2026-08-11 | No |
| `ux/UX_FIX_LOG.md` | 9,849 | 2026-09-17 | No |
| `ux/UX_AUDIT_REPORT.md` | 7,201 | 2026-08-11 | No |
| `ux/UX_ACCEPTANCE_REPORT.md` | 3,567 | 2026-09-17 | No |
| `ux/UX_TEST_REPORT.md` | 2,220 | 2026-08-11 | No |

| | |
|---|---|
| Files | **24** |
| Total extractable text | **233,854 characters** |
| Rough token estimate | **~106,000** (at ~2.2 chars/token for Thai-heavy text — an estimate) |
| Of which plausibly employee-facing | **10 files, ~114,900 characters (49%)** |

## 2. Two findings from that table

**2.1 Half of the corpus must not be ingested.**

Fourteen of the 24 files are engineering artefacts: audit reports, implementation plans, fix logs, integration checklists, OAuth notes, a requirements document. If they go in, an employee asking "how do I post to social media?" can be answered out of `SOCIAL_MEDIA_IMPLEMENTATION_PLAN.md` — a document about what was going to be built in August, written for a different reader, partly superseded. The answer will be fluent and the employee has no way to know the source was a plan rather than a manual.

So curation is not optional tidiness. **An explicit allow-list of documents, with the default being excluded**, is a design requirement.

**2.2 Only the generated source is current — and even it is only half-generated.**

Every hand-maintained file is between one and four months old. The one file dated today, `manual-5-modules.html`, is produced by `docs/build-module-reference.js` and guarded by `api/test/web/manual-covers-the-menu.spec.ts`.

But read what the guard actually enforces (**verified-source**): the **destination list** comes from the application menu and the test fails when a menu entry has no row — while the **description text is a hand-written literal inside the generator script** (`docs/build-module-reference.js`, the `GROUPS` array). That is why 33 of the 92 rows carry a `see the role manual` badge instead of a description (`FEATURE_INVENTORY.md` §3).

The lesson is sharper than "generated docs stay fresh". It is: **the part that is enforced stays current and the part that is not, rots — even inside the same file.** Any refresh mechanism designed here must put the enforcement on the thing that must not rot.

## 3. Source tiers

| Tier | Contents | Refresh | Enforced by |
|---|---|---|---|
| **A — generated from the application** | Module Reference destinations, access rules, route list, API operations | Automatic on build | A test that fails when the menu and the document disagree (exists), plus the coverage ratchet proposed in `FEATURE_INVENTORY.md` §6 |
| **B — curated and uploaded** | SOP documents, company procedures, screen descriptions, approved manual sections | A person uploads a new version; the old one is superseded, not silently kept | A review date on each document; the admin screen lists what is past it. A document past its review date is still answerable from but is labelled stale in the citation |
| **C — excluded** | The 14 engineering files above, test reports, fix logs, anything in `api/` or `web/` source | Never ingested | The allow-list: exclusion is the default, so a new engineering document is excluded by doing nothing |

Tier B's review date is the part most likely to be dropped as bureaucracy. It should not be, for one reason: this project's whole documentation problem is that **nothing told anyone the manuals had gone stale.** A date on a citation is the cheapest possible version of that signal.

## 4. What is missing from the corpus and would matter most

Ranked by how often it is likely to be asked about, against how little exists:

1. **Descriptions of the 33 core screens** (`FEATURE_INVENTORY.md` §3) — Home, Dashboard, My Day, Visits, Agencies, Approvals, Employees, Settings. Nothing describes them except manuals from July.
2. **The modules built since August** — Holding Units, Commission, Agency Promotion, Employee Chat, Onboarding, Advertising, Sale Assessment, Training Test. Each has a feature specification somewhere in the commit history and nothing in the manual.
3. **Company procedure** — commission rules, approval thresholds, visit requirements, complaint handling. These exist as decisions in the system's behaviour and in the owner's instructions, and as prose almost nowhere. This is the material the owner's chosen upload path is for.
4. **The permission model as a user sees it** — "why can I not edit this?" is a question the system answers with a 403 and no explanation. There are two permission guides (one English, one Thai), both from July.

## 5. The upload path: reuse, with two gaps to close

The application already has what Tier B needs (**verified-source**):

| Piece | Where |
|---|---|
| Upload with a size cap | `api/src/attachments/attachments.controller.ts:60` — `FileInterceptor` + `memoryStorage()`, 20 MB (`attachments.rules.ts:16`) |
| Private storage | `api/src/storage/storage.service.ts:48` — `savePrivate()` into the private GCS bucket |
| Auth-gated read-back | Files are served through an authenticated proxy, never a public link |
| Filename sanitisation | `safeName()` — strips path separators, control characters and non-ASCII (non-ASCII names have broken the Cloud Run build before) |
| Per-record caps | 20 attachments per record |
| Delete rule | Uploader or manager only |

Two gaps:

**5.1 `knowledge_document` is not an attachable kind.** `ATTACHABLE` (`attachments.rules.ts:20`) is a closed whitelist and anything not named is refused. Adding one entry is a one-line, test-covered change — and the whitelist working as designed is why this is a small change rather than a security question.

**5.2 There is no file-type check at all.** The attachment rules validate size, count and filename. **Nothing validates MIME type or extension** (**verified-source**). For attachments — a photo or a receipt a person will look at — that is tolerable. For a corpus that gets parsed and fed into a model prompt it is not, for two reasons: a parser handed an unexpected format on a 512 MiB instance is a crash risk (`AUDIT_REPORT.md` §3), and a file's content becomes model input, which makes the upload boundary a prompt-injection boundary (`SECURITY_GAP_ANALYSIS.md` §6).

Ingestion therefore needs its own explicit allow-list — PDF, DOCX, TXT, MD — checked by sniffed content type and not by the name the uploader chose.

## 6. Google Drive: not reachable, and what it would cost

**verified-source.** The only Drive-related code in the application is `api/src/construction/drive-link.rules.ts`, which extracts a Drive file ID from a pasted URL so it can be stored and linked. There is **no Drive API call anywhere**, and `googleapis` is not a dependency.

Reading a Drive folder would mean: a new service account, domain-wide or per-folder sharing, a new dependency, a token refresh path, a sync strategy, and a new question about who may read what — because a Drive folder's permissions and Agency Care's roles are two different models, and reconciling them is its own project.

The owner chose upload instead (2026-10-26). That decision also avoids the worst version of the staleness problem: a Drive sync makes whatever is in the folder authoritative, including drafts and superseded versions, with no review step. Upload forces a person to decide that this document is the current one.

## 7. The golden question set, and where real questions already exist

Acceptance needs a versioned question set of real employee questions (`ACCEPTANCE_CRITERIA.md` §3). Inventing questions produces a set the assistant passes and employees fail.

Real ones already exist. **`HelpRequest`** (`api/prisma/schema.prisma:3279`, **verified-source**) is the formal "I need help" channel, with `subject`, `description`, and a `category` enumerating `closing_assistance`, `agency_support`, `customer_issue`, `booking`, `contract`, `document`, `pricing_approval`, `promotion`, `technical_problem`, `payment`, `complaint`, `other`. The `technical_problem`, `document` and `other` categories are where "how do I…" questions land today.

Handling rules, because these are real records written by real people:

- **Read them to extract questions, then paraphrase.** The eval file contains a question, not a copy of someone's help request.
- **Nothing identifying goes into the eval set** — no requester, no customer name, no agency, no deal number. The question "how do I record a deposit for a transferred contract?" is the asset; whose contract it was is not.
- **Do not import the table.** A one-time read, by a person, to write a question set.
- The same applies to Employee Chat messages, which are a richer source and a far more private one. They are **excluded**: a private conversation is not a corpus.

## 8. What must never be ingested

| Excluded | Why |
|---|---|
| Customer, deal, agency, employee records | Stage A has no business data by design (`ARCHITECTURE_PROPOSAL.md` §2) |
| Employee Chat messages | Private conversation |
| `HelpRequest` records as documents | A one-time human read for question extraction only (§7) |
| Any `api/` or `web/` source file | Source is a specification of behaviour, not an explanation of it, and it contains table and field names that would surface in answers |
| `.env` files, `deploy.ps1`, anything naming a secret | Obvious, and worth writing down because an ingestion pipeline that walks a directory will find them |
| The 14 engineering documents in §1 | Wrong reader, often superseded (§2.1) |
