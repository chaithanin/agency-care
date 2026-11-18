import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { LEGACY_TASK_TEXT, TASK_TEXT } from '../../src/task/task-texts';
import { TaskService } from '../../src/task/task.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * Tasks the system creates are written in English (2026-11-18).
 *
 * Asked from the agency page's Tasks tab: why is there Thai in it? The visit follow-up task was
 * created with the description "ติดตามผลหลังเข้าเยี่ยม ภายใน 3 วัน" - 251 tasks on production,
 * the oldest from 22 July, the day after the app-wide English sweep. Two more task texts had the
 * same problem and no rows yet.
 */

const THAI = /[฀-๿]/;
const SRC = join(__dirname, '../../src');

describe('the words', () => {
  it('are English', () => {
    expect(TASK_TEXT.visitFollowUp).toBe('Follow up within 3 days of the visit');
    expect(TASK_TEXT.noVisit45Days).toBe('No visit to this agency for more than 45 days. Schedule one this week.');
    expect(TASK_TEXT.workflowStep('Onboarding Baan Dee', 2)).toBe('Workflow: Onboarding Baan Dee - step 2');
    for (const v of [TASK_TEXT.visitFollowUp, TASK_TEXT.noVisit45Days, TASK_TEXT.workflowStep('x', 1)]) expect(v).not.toMatch(THAI);
  });

  it('what they replace is EXACTLY what was written, so the translation matches only those rows', () => {
    expect(LEGACY_TASK_TEXT.visitFollowUp).toBe('ติดตามผลหลังเข้าเยี่ยม ภายใน 3 วัน');
    expect(LEGACY_TASK_TEXT.noVisit45Days).toBe('Agency นี้ไม่ได้ถูกเข้าเยี่ยมมากกว่า 45 วัน แนะนำให้เข้าเยี่ยมภายในสัปดาห์นี้');
    expect(LEGACY_TASK_TEXT.workflowStepSuffix).toBe(' — ขั้นที่ ');
  });
});

describe('the task created after a visit', () => {
  it('carries the English description', async () => {
    const created: Record<string, unknown>[] = [];
    const prisma = { task: { create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return data; } } };
    const svc = Object.create(TaskService.prototype) as TaskService;
    (svc as unknown as { prisma: unknown }).prisma = prisma;
    await svc.autoCreateAfterVisit('plan1', 'emp1', 'ag1');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ title: 'Sales follow-up', description: 'Follow up within 3 days of the visit', type: 'auto', assignedToId: 'emp1', agencyId: 'ag1', visitPlanId: 'plan1' });
  });
});

describe('the tasks already written', () => {
  const run = async () => {
    const calls: { sql: string; args: unknown[] }[] = [];
    const self = {
      logger: { log: () => {}, warn: () => {} },
      $executeRawUnsafe: async (sql: string, ...args: unknown[]) => { calls.push({ sql, args }); return 1; },
    };
    await (PrismaService.prototype as unknown as { ensureEnglishTaskTexts: () => Promise<void> }).ensureEnglishTaskTexts.call(self);
    return calls;
  };

  it('are translated by exact match - nothing somebody typed is touched', async () => {
    const calls = await run();
    expect(calls[0]).toEqual({ sql: 'UPDATE "tasks" SET "description" = $1 WHERE "description" = $2', args: ['Follow up within 3 days of the visit', 'ติดตามผลหลังเข้าเยี่ยม ภายใน 3 วัน'] });
    expect(calls[1].args).toEqual([TASK_TEXT.noVisit45Days, LEGACY_TASK_TEXT.noVisit45Days]);
  });

  it('a workflow step keeps its name and number; only the Thai suffix changes, and only on workflow tasks', async () => {
    const [, , wf] = await run();
    expect(wf.sql).toContain(`replace("description", $1, ' - step ')`);
    expect(wf.sql).toContain(`"description" LIKE 'Workflow: %'`);
    expect(wf.args).toEqual([' — ขั้นที่ ']);
  });

  it('runs at startup, and only updates', () => {
    const p = readFileSync(join(SRC, 'prisma', 'prisma.service.ts'), 'utf8');
    expect(p).toContain('await this.ensureEnglishTaskTexts();');
    const body = p.slice(p.indexOf('private async ensureEnglishTaskTexts()'));
    expect(body.slice(0, body.indexOf('Task texts in English'))).not.toMatch(/DELETE |DROP |ALTER |INSERT /);
  });
});

describe('tripwire: no Thai in the title or description of a task the system creates', () => {
  /**
   * Every file that creates a task, read for a Thai string on a `title:` or `description:` line.
   * A customer's name arrives at run time and is not in the source, so this only catches the
   * system's own words - the way the visit follow-up went wrong.
   */
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
    });
  }

  it('finds the task creators (control), and none of them writes Thai into a title or description', () => {
    const creators = files(SRC).filter((f) => /\btask\s*\.\s*(create|createMany|upsert)\(/.test(readFileSync(f, 'utf8')));
    expect(creators.length).toBeGreaterThan(5);
    const offending: string[] = [];
    for (const f of creators) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        // any string with Thai on a title or description line - `description: x ?? \`...\`` included
        if (/\b(title|description)\s*:.*[`'"][^`'"]*[฀-๿]/.test(line)) offending.push(`${f.slice(SRC.length + 1)}:${i + 1}`);
      });
    }
    expect(offending).toEqual([]);
  });
});
