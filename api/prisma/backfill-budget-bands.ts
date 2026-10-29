import { PrismaClient } from '@prisma/client';
import { conversionBand, isBudgetBand } from '../src/common/budget-bands';
import { budgetState, summariseBudgets } from '../src/deals/budget-backfill';

/**
 * Convert free-text budgets to ranges — again (owner, 2026-10-29: "ทำสคริปต์แปลงงบเป็นช่วงเลย").
 *
 * ## What this is NOT
 *
 * It is not a second set of rules. `conversionBand()` in src/common/budget-bands.ts decides what a
 * budget means; it was reviewed value by value with the owner on 2026-09-29 and has not changed.
 * A script that invented its own parsing would be a second opinion applied to data a person has
 * already signed off, and the two would then disagree about `3M up` forever.
 *
 * ## Why it exists at all, when the conversion already ran
 *
 * `PrismaService.convertBudgetsToBands()` ran once, marked itself done in `data_fixups`, and is
 * deliberately guarded so no later deploy touches a budget again. Two groups were left behind:
 *
 *   1. **imported customers** — the run skipped `data_scope = 'legacy'` on purpose;
 *   2. **everything that arrived afterwards** — the guard means the September run never saw it.
 *
 * Neither has been counted. So this is a tool somebody points at a known population, not something
 * that runs on deploy.
 *
 * ## Safety
 *
 *   - **Dry run by default.** It writes nothing without `--apply`, and prints exactly what it would do.
 *   - A value that is already a range is never touched.
 *   - A value the rule cannot read is never guessed — it is listed for a person.
 *   - Every change keeps the original in `customer_lead_budget_conversions`, the same table the
 *     September run used, so the published undo still works:
 *
 *         UPDATE "customer_leads" c SET "qual_budget" = b."original"
 *           FROM "customer_lead_budget_conversions" b
 *          WHERE c."id" = b."lead_id" AND c."qual_budget" = b."band";
 *
 *   - Imported customers are included only with `--include-legacy`, because excluding them was a
 *     decision and reversing it should be one too.
 *   - `qual_budget` is written with raw SQL and no `updated_at` touch, so a customer's "last
 *     updated" date does not change — same as the September run.
 *
 * ## Running it
 *
 *     pnpm --filter ./api exec ts-node prisma/backfill-budget-bands.ts
 *     pnpm --filter ./api exec ts-node prisma/backfill-budget-bands.ts --include-legacy
 *     pnpm --filter ./api exec ts-node prisma/backfill-budget-bands.ts --apply
 *
 * It reads DATABASE_URL like every other script here. Run the dry run first and read it.
 */

const prisma = new PrismaClient();

const APPLY = process.argv.includes('--apply');
const INCLUDE_LEGACY = process.argv.includes('--include-legacy');

async function main() {
  const where = INCLUDE_LEGACY ? {} : { dataScope: { not: 'legacy' } };
  const leads = await prisma.customerLead.findMany({
    where,
    select: { id: true, qualBudget: true, dataScope: true },
  });

  const summary = summariseBudgets(leads);
  const todo = leads.filter((l) => budgetState(l.qualBudget) === 'convertible');

  console.log('');
  console.log(`Customers looked at : ${leads.length}${INCLUDE_LEGACY ? ' (including imported)' : ' (imported customers excluded — pass --include-legacy to include them)'}`);
  console.log(`  already a range   : ${summary.band}`);
  console.log(`  never filled in   : ${summary.empty}   <- a script cannot help; somebody has to ask`);
  console.log(`  convertible       : ${summary.convertible}`);
  console.log(`  cannot be read    : ${summary.unreadable}   <- needs a person, one by one`);
  console.log(`  of those, imported: ${summary.legacyWithText}`);

  if (summary.unreadableValues.length) {
    console.log('');
    console.log('Values a person has to decide on:');
    for (const v of summary.unreadableValues) {
      console.log(`  ${String(v.customers).padStart(4)}x  ${JSON.stringify(v.text)}`);
    }
  }

  if (!todo.length) {
    console.log('');
    console.log('Nothing to convert. No changes would be made even with --apply.');
    return;
  }

  console.log('');
  console.log(`${APPLY ? 'Converting' : 'WOULD convert'} ${todo.length} customer(s):`);
  const sample = todo.slice(0, 20);
  for (const l of sample) {
    console.log(`  ${JSON.stringify((l.qualBudget ?? '').trim())}  ->  ${conversionBand(l.qualBudget)}`);
  }
  if (todo.length > sample.length) console.log(`  … and ${todo.length - sample.length} more`);

  if (!APPLY) {
    console.log('');
    console.log('DRY RUN — nothing was written. Re-run with --apply to make these changes.');
    return;
  }

  let done = 0;
  for (const l of todo) {
    const band = conversionBand(l.qualBudget);
    // re-checked here, not trusted from the loop above: this is the statement that writes
    if (!band || isBudgetBand((l.qualBudget ?? '').trim())) continue;
    await prisma.$transaction([
      prisma.$executeRawUnsafe(
        `INSERT INTO "customer_lead_budget_conversions" ("lead_id", "original", "band") VALUES ($1, $2, $3)
         ON CONFLICT ("lead_id") DO NOTHING`,
        l.id, l.qualBudget, band,
      ),
      // guarded on the old value, so a budget edited between the read and the write is left alone
      prisma.$executeRawUnsafe(
        `UPDATE "customer_leads" SET "qual_budget" = $2 WHERE "id" = $1 AND "qual_budget" = $3`,
        l.id, band, l.qualBudget,
      ),
    ]);
    done += 1;
  }
  console.log('');
  console.log(`Converted ${done} of ${todo.length}. Originals kept in customer_lead_budget_conversions.`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
