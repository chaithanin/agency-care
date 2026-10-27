# Decisions of Record

**The owner's answers to `OPEN_QUESTIONS.md` §A, given 2026-10-27, with the conditions attached to each.** This is the authority the rest of the plan rests on. Nothing here is a proposal; where a decision below conflicts with an earlier document, this file wins and the earlier document is corrected rather than argued with.

Evidence labels used throughout this document set: **verified-source** (read in this repository), **verified-run** (a command was run and its output read), **verified-live** (read from the running system), **reported** (an external source said so), **unverified** (not checked).

---

## A1 — Database and `pgvector`

**Decided.** Enable the `vector` extension on the existing `db-g1-small` instance. Do **not** resize.

Conditions, as given:

1. Verify backup and recovery, and produce a maintenance plan, **before** doing anything — the instance is ZONAL and this project has had a 33-minute outage from a database change.
2. After enabling, test performance, memory, CPU, query latency and stability under real workload.
3. Resize **only** if measurement proves the resources are insufficient.
4. Every change needs a rollback plan and notice to those affected. No production change without approval.

### Condition 1, answered now — what was measured

`gcloud sql instances describe agency-care-db --project gtg-crm-499607`, 2026-10-27 (**verified-live**):

| Setting | Value | What it means here |
|---|---|---|
| `backupConfiguration.enabled` | `true`, start 06:00 | Daily backup exists |
| `retainedBackups` | 7 (count) | One week of restore points |
| `pointInTimeRecoveryEnabled` | `true` | Recovery to any second, not just to a backup |
| `transactionLogRetentionDays` | 7, stored in Cloud Storage | PITR genuinely covers a week |
| `storageAutoResize` | `true`, no limit | Disk will not fill silently |
| `availabilityType` | `ZONAL` | **No standby. A restart is an outage.** |
| `maintenanceWindow` | **not set** | **Google may restart this instance at a time nobody chose** |
| `maintenanceVersion` | `POSTGRES_16_14…`, with `…_16_15…` available | A maintenance restart is already pending |
| `deletionProtectionEnabled` | **`false`** | The instance can be deleted by accident |

**Recovery capability exists and is better than assumed.** Daily backups plus point-in-time recovery over a week is a real safety net.

**But a backup is the wrong rollback for this change, and saying otherwise would be dangerous.** Restoring a backup to undo `CREATE EXTENSION vector` would discard every booking, visit and message written since the restore point. The correct rollback is `DROP EXTENSION vector`, which is local, immediate, and touches nothing else. The backup matters for a *different* risk — an unrelated failure during the window — and that is the only thing it is claimed for here.

**Two findings the owner should see, both outside this project's scope and both cheap to fix:**

- **No maintenance window is configured**, and a newer maintenance version is already available. Google can therefore restart the only instance there is, in working hours, whether or not we touch it. Setting a window is a one-command change that reduces a standing risk permanently — but it *is* a production change, so it waits for an order like everything else.
- **Deletion protection is off** on the instance holding all production data.

### What `CREATE EXTENSION vector` actually costs

**Honest answer: it does not restart the instance.** `CREATE EXTENSION` on Cloud SQL for PostgreSQL loads a shared library into the current session and registers the type and operators in the database catalogue (**reported**, from PostgreSQL and Cloud SQL documentation; **unverified** on this instance until it is run). A restart would be required only to change `shared_preload_libraries`, which `pgvector` does not need.

So the ordering in the earlier documents was more pessimistic than the facts warrant: the *resize* restarts the instance, the *extension* should not. This is stated as **reported** rather than verified, which is exactly why step 4 of the plan still asks for a chosen window — the first time it is run on this instance is not the moment to discover an exception.

---

## A2 — Who may use it

**Decided.** Administrators at first release. Internal employees after testing, by role and permission. **External `agency_user` accounts: not permitted.**

Condition: if external access is ever opened, the corpus, the retrieval scope and the access control must be **separate** — not the internal corpus with results filtered after retrieval.

This is the stronger form of the rule and it is adopted as written. Post-retrieval filtering has already failed in this project: a shared agency record was readable by an external account through a route that filtered its output but not its query (`agency-care-visit-access`). The engineering consequence is recorded in `CHANGE_SURFACE.md` §4 — audience is a column in the `WHERE` clause, and a test proves no code path can widen it.

The ten roles the system actually has (**verified-source**, `api/prisma/schema.prisma:16`): `manager`, `super_admin`, `admin`, `closer`, `sales`, `hr`, `marketing`, `staff`, `read_only`, `agency_user`. Release 1 admits `super_admin`, `admin`, `manager`. The other seven are 403 until the owner widens it; `agency_user` is 404 — it is not told the feature exists.

---

## A3 — Question logging and retention

**Decided.** Keep questions 90 days. Not joined into ordinary reports. Not in exports.

Conditions: access to the log restricted to authorised people; deletion on expiry designed, including copies; and where a question contains a customer name, personal data or confidential material, reduce or mask what is not needed.

The masking condition is the one with real engineering weight, and it is worth being plain about its limit: **a free-text question cannot be reliably stripped of personal data by pattern matching.** What can be done honestly is to (a) refuse to store the question text at all when a configurable switch says so, keeping only the retrieval metrics, (b) mask the shapes that *are* reliably detectable — digit runs, e-mail addresses, phone numbers, deal and agency codes — and (c) make the retention sweep actually delete, proved by a test. Claiming a name-detector would be claiming something that does not work.

---

## A4 — Document approval

**Decided.** Administrators may upload and prepare. Anything about **commission, pricing or approval limits** needs the owner's review and approval before it is published to the live corpus.

Conditions: distinct `draft` / `pending_approval` / `approved` / `published` / `archived` states; recorded author, approver, version and publication time; and **a draft must never answer a question in production.**

The last condition is a retrieval rule, not a UI rule, and it is listed as its own release gate in `ACCEPTANCE_CRITERIA.md`. The approval trail reuses `AuditService.log()` (**verified-source**, `api/src/audit/audit.service.ts:14`), whose action list already includes `'approve'` — so the trail lands in the same audit log as every other approval in this application rather than in a private table nobody looks at.

---

## A5 — Documentation coverage

**Decided.** The developer drafts all 33 descriptions from the real UI and real system behaviour, covering Home, Dashboard, My Day, Visits, Agencies, Approvals, Employees, Settings and the rest. An administrator or responsible owner checks them before publication. Automated coverage-ratchet tests prevent regression. Golden-question testing covers answer accuracy, citations and refusal when nothing reliable is found.

Adopted as written. This matches `FEATURE_INVENTORY.md` §6 and is step 3 of the plan.

---

## The five preconditions for go-live

Given as conditions on the whole programme, and each is mapped to something checkable:

| # | Owner's condition | Where it is enforced |
|---|---|---|
| 1 | Evidence of passing the acceptance criteria | `ACCEPTANCE_CRITERIA.md` — 20 gates, each a test or a readable number |
| 2 | No impact on the live Agency Care system | `TEST_PLAN.md` §6 (latency regression), `RISK_REGISTER.md` R-04 (single instance) |
| 3 | Permissions verified; no cross-audience access | `TEST_PLAN.md` §4, gates 3–7 |
| 4 | Audit log, error handling and rollback plan | `CHANGE_SURFACE.md` §7, `IMPLEMENTATION_PLAN.md` step 11 |
| 5 | No deploy or production change beyond approved scope | One PR per step, owner merges, owner orders every cutover |

---

## What is still not decided

These were not asked and are not assumed:

- **Retention for the corpus documents themselves** (as opposed to the questions). A document's review date is proposed in `CHANGE_SURFACE.md`; how long an archived version is kept is open.
- **Who the "responsible owner" is per screen** for A5's review step. Proposal: the administrator who owns the module, with the owner on anything about money.
- **The maintenance window and deletion protection** findings above. Separate from this project; needs an order either way.
- **Stage B** — any access to live business data. Not approved, preconditions unmet, and the residency approval explicitly does not cover it.
