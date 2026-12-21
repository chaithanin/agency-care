# Marketing Materials requisition — flow 2

Design: `docs/materials-requisition-design.md` in the Booking repository. Off until its switches are set
(`AGENCY_PORTAL_ENABLED`; the database changes need `MATERIALS_REQUISITION_MIGRATE=1`, see `prisma/materials-requisition/README.md`).

## Layout
| File | What |
|---|---|
| `requisition.pricing.ts` | price, VAT and totals in whole satang (no floats); payment status derived from the money |
| `requisition.rules.ts` | stages, who may do what from which stage, what a request may contain, separation of duties |
| `requisition.repo.ts` | all SQL for the new columns/tables (they are not in the Prisma models on purpose) |
| `portal.service.ts` / `portal.controller.ts` | the agency's API, `/api/agency-portal/v1/*` |
| `flow2.shared.ts` | how the OLD request screens keep their hands off flow-2 requests |
| `pg-fixture.ts`, `*.pg.spec.ts` | PostgreSQL specs, skipped unless `MATERIALS_PG_URL` is set |

## Rules every change here must keep
1. **No query through `this.prisma` inside `$transaction(async (tx) => …)`.** Production runs a one-connection pool: such a query waits forever for the connection the transaction holds. Run the PostgreSQL specs with `?connection_limit=1` and `--runInBand`.
2. **The agency is the account's own agency**, never read from a body or a path. Another agency's request is a 404.
3. **No amount is accepted from a client.** Prices, VAT and totals come from the database.
4. **Stock is shown to agencies as a word**, never a number or a location.
5. **History is append-only** (approvals, payments, issues): the database refuses UPDATE and DELETE.

## Running the PostgreSQL specs
```
createdb agency_x && DATABASE_URL=postgresql://…/agency_x npx prisma db push      # a throwaway database
MATERIALS_PG_URL='postgresql://…/agency_x?connection_limit=1' npx jest --runInBand src/material-requisition src/booking-sync src/prisma
```
They rebuild the P1 tables and delete their own `fx-…` rows. Never point them at a database you care about.

## Reports (phase P8)

`GET /api/marketing-requisitions-reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` — counts by stage, billed / paid /
payment status, the open queue with the oldest waiting time, most requested items and agencies.
`GET /api/marketing-requisitions-reports/export.xlsx?kind=requests|lines|payments|handovers&from=…&to=…` — one sheet.

* Management and Finance only (everyone else: 403). Read-only; nothing is written.
* At most 366 days and 20,000 rows per sheet (the sheet says so when it was cut).
* Sums are taken by the database over exact decimals. Text somebody typed goes through `safeCell`
  (a leading `= + - @` is quoted, control characters dropped), so no cell can run as a formula.
