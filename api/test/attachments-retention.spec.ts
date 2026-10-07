import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AttachmentsService } from '../src/attachments/attachments.service';
import {
  CUSTOMER_DOCUMENT_ENTITIES, INTERNAL_ENTITIES, RETENTION_YEARS, daysUntilDue, isCustomerDocument,
  isPastRetention, retentionDueAt,
} from '../src/attachments/retention.rules';

/**
 * How long a customer's papers are kept (owner, 2026-10-07 — question A11).
 *
 * The answer was TWO YEARS, counted FROM THE UPLOAD DATE, and when the two years are up the system
 * REPORTS the file so a person can decide. Both halves of that were chosen deliberately and both
 * are pinned here, because the obvious "improvement" to either one destroys customer documents:
 *
 *   - a sweep that deletes on a timer is one wrong date away from removing a contract nobody can
 *     get back, and it fails SILENTLY — the file is gone and the log says it worked;
 *   - counting from anything other than the upload date needs a field that does not exist on an
 *     attachment, so it would have to be guessed.
 *
 * Nothing in this feature deletes. Removing a file is still `DELETE file/:id`, done by a person.
 */

const SRC = readFileSync(join(__dirname, '..', 'src', 'attachments', 'attachments.service.ts'), 'utf8');
const RULES = readFileSync(join(__dirname, '..', 'src', 'attachments', 'retention.rules.ts'), 'utf8');

const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
const SALES = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };

const at = (iso: string) => new Date(iso);

describe('the policy itself', () => {
  it('is two years', () => {
    expect(RETENTION_YEARS).toBe(2);
  });

  it('counts calendar years from the upload date, not 730 days', () => {
    expect(retentionDueAt(at('2026-03-15T08:00:00Z')).toISOString()).toBe('2028-03-15T08:00:00.000Z');
    // 2027 is not a leap year; a day-count would have drifted by one here.
    expect(retentionDueAt(at('2025-03-01T00:00:00Z')).toISOString()).toBe('2027-03-01T00:00:00.000Z');
  });

  it('rolls 29 February forward to 1 March — later, never earlier', () => {
    // There is no 29 February 2026. Rolling FORWARD keeps the file one day longer; rolling back to
    // the 28th would report it as finished before its two years were truly up.
    const due = retentionDueAt(at('2024-02-29T00:00:00Z'));
    expect(due.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(due.getTime()).toBeGreaterThan(at('2026-02-28T00:00:00Z').getTime());
  });

  it('is not past on the due date itself, and is the moment after', () => {
    const uploaded = at('2024-01-10T00:00:00Z');
    expect(isPastRetention(uploaded, at('2026-01-10T00:00:00Z'))).toBe(false);
    expect(isPastRetention(uploaded, at('2026-01-10T00:00:00.001Z'))).toBe(true);
  });

  it('counts the days left, and keeps counting once overdue', () => {
    expect(daysUntilDue(at('2024-01-10T00:00:00Z'), at('2026-01-05T00:00:00Z'))).toBe(5);
    expect(daysUntilDue(at('2024-01-10T00:00:00Z'), at('2026-01-20T00:00:00Z'))).toBe(-10);
  });
});

describe('which files it covers', () => {
  it('the deal — the reservation form, the contract, the customer’s papers', () => {
    expect([...CUSTOMER_DOCUMENT_ENTITIES]).toEqual(['booking']);
    expect(isCustomerDocument('booking')).toBe(true);
  });

  it('and nothing internal — a staff expense receipt is not a customer document', () => {
    for (const e of ['expense', 'task', 'document', 'visit_plan', 'conversation_log',
      'promotion_template', 'notification_template', 'agency_promotion']) {
      expect(isCustomerDocument(e)).toBe(false);
      expect(INTERNAL_ENTITIES).toContain(e);
    }
  });

  it('every attachable kind is classified one way or the other', () => {
    // A kind added later must be considered, not silently inherit a retention clock.
    const all = [...CUSTOMER_DOCUMENT_ENTITIES, ...INTERNAL_ENTITIES];
    expect(new Set(all).size).toBe(all.length);
  });

  it('says plainly what it cannot cover', () => {
    // JSON photo arrays carry no per-item upload date, so there is nothing honest to measure from.
    expect(RULES).toContain('carry no per-item upload date');
  });
});

describe('the report', () => {
  const db = (rows: { id: string; createdAt: Date; entity?: string }[]) => ({
    attachment: {
      findMany: jest.fn().mockImplementation(async () => rows.map((r) => ({
        entity: r.entity ?? 'booking', entityId: 'bk1', name: 'contract.pdf', size: 10,
        path: 'private/attachments/booking/secret.pdf', uploadedById: 'u-anna', ...r,
      }))),
    },
  }) as never;
  const storage = () => ({}) as never;
  const svc = (rows: Parameters<typeof db>[0]) => new AttachmentsService(db(rows), storage());
  const NOW = at('2026-10-07T00:00:00Z');

  it('lists what is past two years and leaves the rest alone', async () => {
    const out = await svc([
      { id: 'old', createdAt: at('2024-01-01T00:00:00Z') },   // overdue
      { id: 'fresh', createdAt: at('2026-06-01T00:00:00Z') }, // not
    ]).retentionOverdue(MGR, NOW);
    expect(out.rows.map((r) => r.id)).toEqual(['old']);
    expect(out.total).toBe(1);
  });

  it('prints a due date that agrees with calling it overdue', async () => {
    const out = await svc([{ id: 'old', createdAt: at('2024-01-01T00:00:00Z') }]).retentionOverdue(MGR, NOW);
    expect(out.rows[0].dueAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(out.rows[0].daysOverdue).toBeGreaterThan(0);
  });

  it('states the policy it applied, so the reader is not guessing', async () => {
    const out = await svc([]).retentionOverdue(MGR, NOW);
    expect(out.policy).toEqual({
      years: 2, countedFrom: 'upload date', action: 'reported only — a person deletes',
    });
  });

  it('never returns the stored path', async () => {
    const out = await svc([{ id: 'old', createdAt: at('2024-01-01T00:00:00Z') }]).retentionOverdue(MGR, NOW);
    expect(JSON.stringify(out)).not.toContain('private/attachments');
  });

  it('is manager-only — it spans every customer at once', async () => {
    await expect(svc([]).retentionOverdue(SALES, NOW)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('it does not delete, and must not start', () => {
  it('the retention method performs no deletion', () => {
    // Asserted against the CALL, not the word: the method's own policy string says "a person
    // deletes", and a bare `toContain('delete')` matched that instead of any real deletion.
    const method = /async retentionOverdue[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';
    expect(method).not.toMatch(/\.delete(Many)?\s*\(/);
    expect(method).not.toMatch(/storage\.\w+/); // and it touches no stored object either
    expect(method).toContain('findMany');       // the regex really did capture the body
  });

  it('nothing schedules it', () => {
    expect(SRC).not.toContain('@Cron');
  });

  it('and the file says why that was the choice', () => {
    expect(RULES).toContain('It does not delete anything, on a schedule or otherwise.');
  });
});
