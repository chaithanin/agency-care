import * as fs from 'fs';
import * as path from 'path';

/**
 * The one test that makes Stage A's central claim enforceable instead of aspirational.
 *
 * The assistant answers questions about HOW THE APPLICATION WORKS and has no access to business
 * data. That is not a filter applied to results — nothing is ever fetched. The claim is only worth
 * anything if it cannot be quietly undone by one import, so this walks the module and fails on any
 * import outside an allow-list.
 *
 * Verified the way this repository has learned to verify a guard: by adding
 * `import { DealsService } from '../deals/deals.service'` and watching it fail, before trusting it.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const DIR = repo('api', 'src', 'assistant');

/** Everything the assistant is allowed to reach. Nothing here can read a customer or a deal. */
const ALLOWED = [
  /^@nestjs\//,
  /^@google\/genai$/,
  /^class-validator$/,
  /^\.\/[\w.-]+$/,                       // its own files
  /^\.\.\/prisma\/prisma\.(service|module)$/,
  /^\.\.\/auth\/guards$/,
  /^\.\.\/common\/current-user\.decorator$/,
  /^\.\.\/common\/internal-only\.guard$/,
  /^\.\.\/common\/catch-cron$/,
  /^\.\.\/common\/gemini-model$/,
];

function importsOf(file: string): string[] {
  const src = fs.readFileSync(file, 'utf8');
  return [...src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
}

const files = fs.readdirSync(DIR)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
  .map((f) => path.join(DIR, f));

describe('the assistant cannot reach business data', () => {
  it('the module exists and has files to check, so this cannot pass vacuously', () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it('imports nothing outside the allow-list', () => {
    const offenders: string[] = [];
    for (const f of files) {
      for (const spec of importsOf(f)) {
        if (!ALLOWED.some((re) => re.test(spec))) offenders.push(`${path.basename(f)} → ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('names no business table in its SQL', () => {
    // it writes to exactly one table of its own; a join to bookings or customer_leads would be a
    // way round the import rule above
    const sql = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    for (const table of ['bookings', 'customer_leads', 'agencies', 'employees', 'visit_plans', 'office_visits', 'commissions']) {
      expect(sql).not.toContain(`"${table}"`);
    }
    expect(sql).toContain('"assistant_questions"');
  });

  it('the knowledge it answers from contains no business data either', () => {
    // generated from the menu and the screen descriptions - there is nothing in it to leak
    const k = fs.readFileSync(path.join(DIR, 'knowledge.generated.ts'), 'utf8');
    expect(k).toMatch(/what each screen is for/);
    expect(k).not.toMatch(/SELECT |FROM "|prisma/i);
  });
});

describe('who can reach it', () => {
  const ctl = fs.readFileSync(path.join(DIR, 'assistant.controller.ts'), 'utf8');

  it('administrators only at first release, as the owner set it', () => {
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)/);
    for (const r of ['closer', 'sales', 'staff', 'hr', 'marketing', 'read_only']) {
      expect(ctl).not.toMatch(new RegExp(`@Roles\\([^)]*'${r}'`));
    }
  });

  it('external agency accounts are refused whatever their role', () => {
    expect(ctl).toMatch(/@UseGuards\(InternalOnlyGuard\)/);
  });

  it('switched off means the route does not exist, rather than existing and refusing', () => {
    // a 403 tells somebody the feature is there; a 404 does not
    expect(ctl).toMatch(/throw new NotFoundException\(\)/);
    expect(ctl).toMatch(/this\.assertOn\(\)/);
  });

  it('is off unless it is switched on, and needs a key', () => {
    const svc = fs.readFileSync(path.join(DIR, 'assistant.service.ts'), 'utf8');
    expect(svc).toMatch(/ASSISTANT_ENABLED'\) === 'true'/);
    expect(svc).toMatch(/&& !!this\.config\.get\('GEMINI_API_KEY'\)/);
  });
});

describe('where an employee finds it', () => {
  const chat = fs.readFileSync(repo('web', 'src', 'pages', 'ChatPage.tsx'), 'utf8');
  const hub = fs.readFileSync(repo('web', 'src', 'pages', 'AiHub.tsx'), 'utf8');

  it('in Employee Chat, where people already go to ask a colleague', () => {
    // owner, 2026-10-27: "ย้ายไปที่ employee chat และทำช่องไว้ข้างบนด้วย"
    expect(chat).toMatch(/import AssistantPanel from '\.\.\/components\/AssistantPanel'/);
    expect(chat).toMatch(/<AssistantPanel initialQuestion=\{aiAsked\}/);
  });

  it('with the box at the TOP of the page, above both panes', () => {
    const topBar = chat.indexOf('Ask AI about your work');
    const panes = chat.indexOf("flex: 1, minHeight: 0, display: 'flex', gap: 2");
    expect(topBar).toBeGreaterThan(-1);
    expect(panes).toBeGreaterThan(-1);
    expect(topBar).toBeLessThan(panes);
  });

  it('and opening a conversation puts it away', () => {
    // otherwise it sits on top of the person you just chose, and the click looks ignored
    expect(chat).toMatch(/if \(selectedId\) setAiAsked\(null\)/);
  });

  it('it is no longer a tab on AI Center — it moved, it was not copied', () => {
    expect(hub).not.toMatch(/Assistant/);
  });
});

describe('it says what it did, including when it worked', () => {
  const svc = fs.readFileSync(path.join(DIR, 'assistant.service.ts'), 'utf8');

  it('logs successes as well as failures', () => {
    // the three older Gemini features log only on failure, which is exactly why "is the AI
    // working?" could not be answered from thirty days of logs
    expect(svc).toMatch(/this\.logger\.log\(`assistant answered with/);
    expect(svc).toMatch(/this\.logger\.error\(`assistant call failed/);
  });

  it('records the model and the token counts on every question', () => {
    expect(svc).toMatch(/tokensIn: ctx\.tokensIn/);
    expect(svc).toMatch(/model/);
  });

  it('declines anything that is not about work, before paying for a model call', () => {
    // owner, 2026-10-27: ให้พนักงานถามเฉพาะเรื่องงาน. Checked BEFORE the business-data filter,
    // because an off-topic question has no screen to be sent to.
    expect(svc).toMatch(/offTopicFor\(question\) \?\? refusalFor\(question\)/);
  });

  it('has a daily ceiling, for the denial of service rather than the bill', () => {
    expect(svc).toMatch(/dailyCeiling\(\)/);
    expect(svc).toMatch(/daily ceiling/);
  });

  it('sweeps old questions and says how many it deleted, including zero', () => {
    expect(svc).toMatch(/assistant question sweep: deleted/);
  });
});
