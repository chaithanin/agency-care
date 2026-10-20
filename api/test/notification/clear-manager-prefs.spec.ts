/**
 * Clearing managers' dormant notification opt-outs (owner, 2026-10-14).
 *
 * Why this exists: until 2026-09-22 a manager could save per-event notification choices; from that
 * date only admins and super admins could, and `applicablePref` stopped applying anybody else's -
 * so managers' saved rows stayed in the table, ignored. On 2026-10-14 the owner asked for managers
 * to control the switches again (PR #132), which revived those rows: a manager who had opted out a
 * month earlier would silently stop receiving that alert. The owner's decision is to clear them so
 * everybody starts from the company default.
 *
 * A data change that decides who receives messages has to be auditable, reversible and run once, so
 * the test effort goes on exactly those three properties rather than on SQL syntax.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');

const fixup = (() => {
  const i = SRC.indexOf('private async clearManagerNotificationPrefs()');
  expect(i).toBeGreaterThan(-1);
  return SRC.slice(i, SRC.indexOf('\n  }', SRC.indexOf('catch (e)', i)));
})();

describe('it only touches managers', () => {
  it('selects and deletes by the user role, not by a guessed list of ids', () => {
    expect(fixup).toContain(`u."role" = 'manager'`);
    expect(fixup.match(/u\."role" = 'manager'/g) ?? []).toHaveLength(2); // once to copy, once to delete
  });

  it('names no other role, so a closer or salesperson keeps their rows', () => {
    for (const r of ['closer', 'sales', 'staff', 'admin', 'super_admin', 'read_only', 'agency_user']) {
      expect(fixup).not.toContain(`'${r}'`);
    }
  });

  it('does not delete the whole table', () => {
    // a DELETE without the users join is the mistake this guards against
    expect(fixup).not.toMatch(/DELETE FROM "notification_user_prefs"\s*`/);
    expect(fixup).toContain('USING "users" u');
  });
});

describe('it is reversible', () => {
  it('copies every row before deleting it', () => {
    expect(fixup).toContain('INSERT INTO "notification_user_pref_clears"');
    const copyAt = fixup.indexOf('INSERT INTO "notification_user_pref_clears"');
    const deleteAt = fixup.indexOf('DELETE FROM "notification_user_prefs"');
    expect(copyAt).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(copyAt);
  });

  it('copies and deletes in one transaction, so a crash between them cannot lose a row', () => {
    const i = fixup.indexOf('this.$transaction([');
    expect(i).toBeGreaterThan(-1);
    const tx = fixup.slice(i, fixup.indexOf(']);', i));
    expect(tx).toContain('INSERT INTO "notification_user_pref_clears"');
    expect(tx).toContain('DELETE FROM "notification_user_prefs"');
  });

  it('keeps every column needed to put a row back', () => {
    for (const col of ['"id"', '"user_id"', '"event_key"', '"system"', '"line"', '"email"']) {
      expect(fixup).toContain(col);
    }
  });

  it('writes the undo statement down where whoever needs it will look', () => {
    // anchored on a phrase with no apostrophe in it: the source uses a straight quote and an
    // earlier version of this test searched for a curly one, so the slice came back empty
    const start = SRC.indexOf('dormant notification opt-outs');
    expect(start).toBeGreaterThan(-1);
    const doc = SRC.slice(start, SRC.indexOf('private async clearManagerNotificationPrefs()'));
    expect(doc).toContain('To undo');
    expect(doc).toContain('INSERT INTO "notification_user_prefs"');
  });
});

describe('it runs once', () => {
  it('checks data_fixups before doing anything', () => {
    const check = fixup.indexOf('FROM "data_fixups" WHERE "key" = $1');
    const copy = fixup.indexOf('INSERT INTO "notification_user_pref_clears"');
    expect(check).toBeGreaterThan(-1);
    expect(copy).toBeGreaterThan(check);
    expect(fixup).toContain('if (done.length)');
  });

  it('marks itself done only after the work, so a failure retries instead of being skipped', () => {
    const work = fixup.indexOf('DELETE FROM "notification_user_prefs"');
    const mark = fixup.indexOf('INSERT INTO "data_fixups"');
    expect(mark).toBeGreaterThan(work);
    // the mark is inside the try, after the transaction - never in the catch
    const catchAt = fixup.indexOf('catch (e)');
    expect(mark).toBeLessThan(catchAt);
  });

  it('never fails the boot over it', () => {
    expect(fixup).toContain('this.logger.warn(`manager notification prefs:');
  });

  it('is wired into the boot sequence', () => {
    expect(SRC).toContain('await this.clearManagerNotificationPrefs();');
  });

  it('logs a line that says how many rows it touched', () => {
    expect(fixup).toContain('Manager notification prefs ready');
    expect(fixup).toContain('cleared ${String(kept[0]?.n ?? 0)} manager rows');
  });
});
