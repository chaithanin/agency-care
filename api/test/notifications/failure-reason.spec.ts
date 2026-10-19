/**
 * A failed notification records WHY (owner, 2026-10-19: "แก้ errorMsg ให้บันทึกเหตุผล").
 *
 * Found while checking whether LINE actually sends: of the last 1,000 notification log rows, 130
 * read `status: 'failed'` with `errorMsg: null` — every one of them. The log said something broke
 * and nothing about what, and the reason was already known inside LineService, written only to the
 * container log where nobody reading the notification history can see it.
 *
 * The reason is kept PER RECIPIENT rather than in one "last error" field, because channel fan-out
 * runs pushes in parallel: a shared field would hand one recipient's reason to another's row, and a
 * wrong reason is worse than none at all. It is read once and cleared, so a stale reason cannot
 * attach itself to a later success.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const LINE = SRC('notification', 'line.service.ts');
const SMART = SRC('notification', 'smart-notification.service.ts');

describe('LineService remembers why a push failed', () => {
  it('keyed by recipient, not one shared field', () => {
    expect(LINE).toContain('private lastError = new Map<string, string>()');
    expect(LINE).toContain('takeLastError(lineUserId: string): string | undefined');
  });

  it('and says why that matters, so nobody simplifies it back to one field', () => {
    expect(LINE).toContain('channel fan-out runs');
    expect(LINE).toContain('wrong reason is worse than none');
  });

  it('reading it clears it, so a stale reason cannot follow a later success', () => {
    expect(LINE).toContain('if (e !== undefined) this.lastError.delete(lineUserId)');
  });

  it('a success clears it too', () => {
    expect(LINE).toContain('this.lastError.delete(lineUserId);\n      return true;');
  });
});

describe('every way a push can fail records its own reason', () => {
  it('HTTP failure keeps the status, the body and the quota hint', () => {
    expect(LINE).toContain('this.lastError.set(lineUserId, `HTTP ${res.status} ${body.slice(0, 200)}${hint}`');
    // the 429 hint is what tells somebody the monthly quota ran out rather than the token being wrong
    expect(LINE).toContain('monthly push quota is likely exhausted');
  });

  it('a thrown error records its message', () => {
    expect(LINE).toContain('this.lastError.set(lineUserId, msg.slice(0, 500))');
  });

  it('the channel being switched off is recorded as that, not as a LINE failure', () => {
    expect(LINE).toContain("'The LINE channel is switched off in Notification Center'");
  });

  it('and a missing token says so instead of failing silently', () => {
    expect(LINE).toContain("'LINE_CHANNEL_ACCESS_TOKEN is not configured'");
  });

  it('reasons are capped, so one long body cannot fill the column', () => {
    expect(LINE).toContain('.slice(0, 500)');
  });
});

describe('the log rows carry it', () => {
  const lineRows = SMART.split('\n').filter((l) => l.includes('await this.log({') && l.includes("channel: 'line'"));

  it('there are LINE rows to check', () => {
    expect(lineRows.length).toBeGreaterThanOrEqual(13);
  });

  it('EVERY LINE row records the reason when it failed', () => {
    const missing = lineRows.filter((l) => !l.includes('takeLastError'));
    expect(missing).toEqual([]);
  });

  it('and records nothing when it succeeded', () => {
    for (const l of lineRows) expect(l).toContain('errorMsg: ok ? undefined : this.line.takeLastError(');
  });

  it('the reason is taken for the recipient the push used, not a bare call', () => {
    // takeLastError() with no argument would be the shared-field bug in a new shape
    expect(SMART).not.toContain('takeLastError()');
  });

  it('the other channels are left alone rather than given an invented reason', () => {
    // telegram, whatsapp and wecom do not report one yet; an empty field is honest, a borrowed
    // LINE reason would not be
    for (const ch of ['telegram', 'whatsapp', 'wecom']) {
      const rows = SMART.split('\n').filter((l) => l.includes('await this.log({') && l.includes(`channel: '${ch}'`));
      for (const r of rows) expect(r).not.toContain('takeLastError');
    }
  });
});
