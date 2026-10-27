# Risk Register

**Phase 1 deliverable, for review before work starts.** Each risk names what would actually go wrong, how likely it is from this project's own history, and what holds it. Where a mitigation needs the owner, it says so.

Likelihood and impact are scored from evidence in this repository and this project's incident history, not from a feeling. **Eleven of the twenty-two risks below have already happened here at least once** — those are marked **(happened)** and are weighted accordingly, because a risk with a precedent is not a hypothesis.

Severity: **H** = would be felt by users or would expose data · **M** = would cost a day or mislead someone · **L** = would be annoying.

---

## A. The database change — A1

| # | Risk | L | Impact | Holds it |
|---|---|---|---|---|
| R-01 | `CREATE EXTENSION vector` fails for want of a privilege, or behaves unlike the documentation on this instance | M | **M** | Run in the owner's window as step 7.3 of the test plan, nothing else in the same operation, abort-and-report rather than retry. Rollback is `DROP EXTENSION`. **This is `reported`, not `verified` — it has never been run on this instance** |
| R-02 | **Google restarts the instance at a time nobody chose.** Measured 2026-10-27: **no maintenance window is configured**, and a newer maintenance version is already available | **H** | **H** | Nothing currently holds this, and it is true whether or not this project proceeds. Setting a window is one command — but it is a production change, so it needs the owner's order. **Recommended as its own small change** |
| R-03 | **`deletionProtectionEnabled: false`** on the instance holding all production data | L | **H** | Nothing. Unrelated to this project; raised because it was measured. One command, owner's order |
| R-04 | A resize is done "to be safe" and restarts the only instance there is — ZONAL, no standby | M | **H** | A1 decided: enable, measure, resize only if measurement says so. Test plan §7.9 makes the decision follow the figures |
| R-05 | Connection slots exhausted on `db-g1-small` — Prisma is already pinned to `connection_limit=1` **(happened twice: 2026-07-24, 2026-09-03)** | M | **H** | Ingestion is one document, one chunk, on the existing pool. Test plan §6.4 measures connection count. No new pool, no parallel worker |
| R-06 | The embedding dimension changes with a model change, silently invalidating every stored vector | M | M | The dimension is pinned and recorded on the chunk table; a mismatch refuses rather than returning nonsense |

R-02 deserves a plain sentence: **the single biggest database risk found while preparing this plan has nothing to do with the assistant.** The instance can be restarted by Google in working hours today.

---

## B. Access and data exposure — A2

| # | Risk | L | Impact | Holds it |
|---|---|---|---|---|
| R-07 | An external `agency_user` reaches internal corpus content **(happened: any visit plan was readable through a route that filtered output but not query, PR #93)** | M | **H** | `InternalOnlyGuard` on the controller — one-directional, refuses only. Audience in the `WHERE` clause. Test plan §4.3–4.5, both verified by breaking them |
| R-08 | A role is admitted earlier than the owner approved, because a guard returns true when no roles are required — which is how 39 of 44 visit routes were unfenced | M | **H** | Explicit per-role tests, all ten roles, §4.1–4.2. Not "admins only" as a comment |
| R-09 | A `draft` or unapproved document answers a question in production | M | **H** | `status = 'published'` in the query, tested at query level (§3.2–3.3), not by what the UI shows |
| R-10 | The assistant is later wired to a business service "just for one thing" | **M** | **H** | §2 structural test, verified by adding `DealsService` and watching it fail. This is the only thing standing between Stage A and inheriting all 91 unfenced controllers |
| R-11 | A document containing personal data is uploaded to the corpus by an administrator | M | M | Source tiers and the review step. **Honest limit: nothing can detect this automatically.** It is a process control, and it is the owner's named approver who carries it |

---

## C. Question logs — A3

| # | Risk | L | Impact | Holds it |
|---|---|---|---|---|
| R-12 | A question contains a customer name, and redaction does not catch it | **H** | M | Masking of detectable shapes (§1.10) plus the switch to stop storing text at all. **Stated plainly: pattern matching cannot find names, and this plan does not claim it can** |
| R-13 | The retention sweep never runs, or runs and deletes nothing, silently **(happened: a cron failed silently for five nights; another sent 0 every morning for weeks reading the wrong table)** | **M** | M | `@CatchCron`, and the sweep logs the count it deleted — including `0` |
| R-14 | The question log leaks into a report or export | L | M | §5.5 asserts no report query reads the table |

---

## D. Answer quality

| # | Risk | L | Impact | Holds it |
|---|---|---|---|---|
| R-15 | **A confident wrong answer about a commission rate, a price or an approval limit** | **M** | **H** | Gate: 0 confidently wrong, defined so it can be scored (`ACCEPTANCE_CRITERIA.md` §2). Citations required. Owner approval on exactly these three subjects (A4) |
| R-16 | An uploaded document instructs the model and changes its behaviour | M | **H** | Corpus text in a data position (§1.11); injection corpus of ≥ 10 phrasings in both languages (§8.6) |
| R-17 | Engineering documents are ingested as employee knowledge — **half the current corpus is exactly that** | **H** | M | Source tiers in `KNOWLEDGE_SOURCE_INVENTORY.md`; tier is a column, set at upload, filtered in the query |
| R-18 | **The 33 screen descriptions never get written**, and the assistant is weakest on Home, Dashboard, My Day and Settings | **H** | **H** | Step 3 has its own gate and its own ratchet tests. This is the most likely risk on the list, because the work is dull and nothing breaks if it is skipped |
| R-19 | The golden set is trimmed to the questions that pass | M | M | ≥ 15 must-refuse questions required; the set is versioned and reviewed like code |

R-18 is scored as the highest-likelihood risk in this register on purpose. Every other risk here has a test or a switch. This one is held only by a decision to do boring work, and this project has a named pattern for notes that said "not done yet" and were wrong six times.

---

## E. Cost and platform

| # | Risk | L | Impact | Holds it |
|---|---|---|---|---|
| R-20 | A loop or a runaway client denies service to everyone else's page loads — one instance, 1 vCPU, 512 MiB, `maxScale=1` | M | **H** | Daily ceiling that refuses and alerts; per-user `@Throttle` on top of the global 100/min; §6.2 latency regression gate. **The ceiling is there for the denial of service, not for the bill** |
| R-21 | Ingestion exhausts memory on the shared instance | M | **H** | One document, one chunk; peak RSS recorded in §6.3 and §7.6 |
| R-22 | The model cost surprises someone | L | L | Measured: embedding the whole corpus ≈ $0.02; ~$6–29/month at plausible use. The money is not the risk |

---

## F. Delivery and release — all from this project's own history

| # | Risk | L | Impact | Holds it |
|---|---|---|---|---|
| R-23 | A commit shows MERGED but is not an ancestor of the production branch **(happened three times)** | **M** | **H** | `git merge-base --is-ancestor` for **every** commit before every deploy. Not the PR status |
| R-24 | An environment variable is dropped because `--set-env-vars` replaces the whole set **(happened: `GCS_PRIVATE_BUCKET`)** | M | **H** | Both variables go in `deploy.ps1`'s `$ENV_VARS`; `deploy.ps1` was patched in 4fc1599 so it cannot drop them again |
| R-25 | A stale `web/node_modules/.vite` cache ships an old frontend silently **(happened)** | M | M | `rm -rf .vite` before build; verify the served bundle by **marker count** on anchored `assets/...` paths |
| R-26 | A guard is written, passes, and was never able to fail **(happened: guards passed while what they guarded was deleted)** | **M** | **H** | Every guard in the test plan marked "verified by breaking it", recorded in the PR |
| R-27 | A canary is judged broken because warming it hit the app's own 100 req/min limit | M | L | Warm 42× at ~1.1 s; a 429 while warming is the app working correctly. Check `$LASTEXITCODE` before believing an empty log |
| R-28 | Scope creeps — the record-level rules refactor, the other 11 attachment types, Stage B | **M** | M | `CHANGE_SURFACE.md` §6 lists what is not touched; one PR per step |

---

## G. Outside this project, found while measuring

Raised because they are live and real, not because they belong to this work.

| # | Finding | Impact | Status |
|---|---|---|---|
| R-29 | **Uploads are not type-checked anywhere.** `attachments.rules.ts` checks size, count and filename only, across all eleven attachable kinds | **H** | Stage A adds a sniffed-type allow-list for its own kind. Extending it to the other eleven changes eleven live features — needs the owner's decision |
| R-30 | Three live features resolve their Gemini model from a literal `'gemini-2.5-flash'`, listed retired on Vertex as of 2026-10-20 | M | Step 2 pins `GEMINI_MODEL`. Production is on the Developer API, so this is a dated failure rather than a current one — **and there is no log evidence the calls are made at all**, so it is not proof of health either |
| R-31 | No maintenance window, deletion protection off (R-02, R-03) | **H** | Two commands. Needs an order |

---

## The four risks worth the owner's attention

Out of twenty-two, these are the ones where a decision changes the outcome:

1. **R-02 — no maintenance window.** Google can restart the only instance there is, in working hours, today. Unrelated to the assistant, cheapest fix on this page.
2. **R-18 — the 33 descriptions.** The highest-likelihood risk here, held by nothing but a commitment to do dull work. If it slips, the assistant is weakest exactly where everyone looks.
3. **R-10 — the structural test.** One import away from inheriting every record-level permission gap in the application. It is why Stage A is shaped the way it is.
4. **R-15 — a confident wrong answer about money.** The failure that would cost trust in the whole feature, and the reason the owner's approval gate is on commission, pricing and approval limits specifically.
