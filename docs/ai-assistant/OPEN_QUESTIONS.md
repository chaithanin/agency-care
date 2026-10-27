# Open Questions

**Phase 1 deliverable.** Part 1 is settled and should not be re-asked. Part 2 is what still needs an answer, each with what it costs to guess wrong — because that is what decides whether a question is worth the owner's time or should just be decided by whoever is building.

> **§A was answered on 2026-10-27 — all five, each with conditions.** The decisions and their conditions are in `DECISIONS.md`, which is the authority; §A below is kept as the record of what was asked and why. **Still open: §B (facts to check), §C (engineering choices), and three items listed at the end of `DECISIONS.md`** — corpus-document retention, who the named reviewer is per screen, and the two Cloud SQL findings (no maintenance window, deletion protection off) that came out of verifying the backups.

## Part 1 — Decided 2026-10-26, on the record

| # | Question | Decision | Why it was asked |
|---|---|---|---|
| 1 | Accept a first release that does not touch business data at all? | **Yes — Stage A first** | Record-level rules live in 25 files; 79 of 103 controllers have no record-level assertion in their module; seven real past incidents of the same shape (`SECURITY_GAP_ANALYSIS.md` §3) |
| 2 | Google Drive, or upload into the system? | **Upload** | The application cannot read Drive at all — no API call, no `googleapis` dependency |
| 3 | `pgvector`, or Gemini File Search? | **`pgvector` on the existing database** | Permission filtering in the query, deletion that is really deletion, data stays in Cloud SQL |
| 4 | CI before starting? | **Yes — done, in production as of 2026-10-26.** Cost tracking required before go-live | 4,425 tests that nothing ran automatically |
| 5 | Residency — may data leave Thailand? | **Yes** | Cloud Run is in Hong Kong; the model endpoint is outside Thailand either way |

**On decision 5, the boundary as recorded:** the approval covers **the text of uploaded SOP documents and employees' own questions**. It does **not** cover customer or deal data. Stage A has no access to those anyway, so nothing turns on it today — but if Stage B is ever proposed, residency gets asked again. The approval is not to be read as covering it.

**Also worth noting about decision 3:** the reasoning in the audit emphasised retrieval quality. Measurement since (`AUDIT_REPORT.md` §6) shows the corpus is ~106,000 tokens, small enough that any method retrieves correctly. The decision stands, but its real justification is **control** — filtering, deletion, custody — not accuracy. Recorded here so nobody later defends it on grounds that do not hold.

## Part 2 — Still open

### A. Needs the owner. Guessing wrong is expensive.

**A1. When may the database be touched?**
`CREATE EXTENSION vector` and any resize restart a ZONAL instance with no standby. A 33-minute outage has already happened once from a database change here.
*Recommendation:* enable the extension on the current `db-g1-small` and **measure before resizing**. The corpus is far too small to strain 1.7 GB, and resizing first buys an outage against a guess.
*Cost of guessing:* an unannounced outage during working hours.

**A2. Who may use it at first release?**
*Recommendation:* administrators only, then internal employees, and **never external `agency_user`** without a separate decision and a separate corpus.
*Cost of guessing:* an external agency account reading internal procedure.

**A3. How long are questions kept?**
Employees' questions are the raw material for the golden set and for finding out which screens confuse people — and they are free text that may name a customer in passing.
*Recommendation:* 90 days, never joined into a report, excluded from exports.
*Cost of guessing:* a log of employee questions with no retention rule, which is the kind of thing nobody thinks about until it is asked for.

**A4. Who approves a document into the corpus?**
Upload is an administrator action, and an uploaded document becomes an authoritative answer to anyone who asks.
*Recommendation:* administrators upload; the owner approves anything describing commission, pricing, or approval thresholds.
*Cost of guessing:* a draft procedure answering as if it were policy.

**A5. Will the 33 screen descriptions actually get written, and by whom?**
This is the largest determinant of answer quality (`FEATURE_INVENTORY.md` §5) and the step most likely to be skipped because it is dull.
*Recommendation:* drafted from the screens for a person to check, and the ratchet test added so the gap cannot grow again.
*Cost of guessing:* an assistant that is weakest on Home, Dashboard, My Day and Settings — the screens everyone uses.

### B. Needs a fact, not a decision. Will be resolved by checking.

| # | Question | How it gets answered |
|---|---|---|
| B1 | Which successor model? | Read Google's live lifecycle page at implementation time. Sources disagreed (`AUDIT_REPORT.md` §5), so this document deliberately names none |
| B2 | Is `pgvector` actually available on this instance? | `CREATE EXTENSION vector` — which is step A1, so it cannot be answered earlier |
| B3 | Questions per day? | Unknown. Hence a formula rather than a figure in `ACCEPTANCE_CRITERIA.md` §5 |
| B4 | How good is Thai retrieval? | The golden set, once it exists |
| B5 | Do all three existing Gemini features still work? | No failure line in 30 days of logs, but no evidence they were invoked either. Press each button once and look |
| B6 | Which of the 79 controllers need a record-level gate? | A per-controller reading. Real work, worth doing, independent of this project |
| B7 | How many SOP documents exist outside the repository? | Only the owner knows. It determines whether the corpus doubles or grows tenfold |

### C. Decided by whoever builds it. Listed so they are not mistaken for owner decisions.

Chunk size and overlap · embedding dimension · similarity floor · number of chunks per prompt · system-instruction wording · streaming mechanism · how a stale citation is marked in the UI · worker schedule.

Each of these is measurable against the golden set, which makes it an engineering choice with evidence rather than a matter of taste.

## Part 3 — Two things found during this phase that are not about the assistant

Both are live, both are independent of whether this project proceeds, and neither was known when the audit was given verbally.

**3.1 Three existing features default to a model that is end-of-life on Vertex.**
`analytics`, `conversation-log` and `social-ai` all resolve `GEMINI_MODEL` with a fallback to the literal `'gemini-2.5-flash'`, which Google's Vertex lifecycle page lists as retired on **2026-10-20**. Production currently uses the Developer API path, where it is Legacy with no shutdown date — so nothing is broken today. But the code comment at `analytics.service.ts:155` recommends switching to Vertex to avoid regional blocks from Cloud Run in Hong Kong, which means **the one change most likely to be made under pressure moves these three features onto the platform where the model is already retired.**
*Fix:* pin `GEMINI_MODEL` explicitly in `deploy.ps1`. One pull request, no new behaviour. It is step 2 of the implementation plan precisely because it should not wait for the rest.

**3.2 File uploads are not type-checked anywhere.**
`attachments.rules.ts` validates size, count and filename, and not type (**verified-source**). Today those files are only ever handed back to a person, so the exposure is limited — but it is worth knowing, and it must be closed before any upload becomes model input.
