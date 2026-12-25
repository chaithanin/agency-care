import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  type NoticeStatus, type Store,
  dayMayHaveTurned, decide, noticeKey, openAtOnce, readMemory, recheckDelay, remember,
} from '../../../web/src/utils/dataNotice';

/**
 * The browser's side of the daily data-property warning (owner, 2026-12-10).
 *
 * The server keeps the record and decides the day (test/data-notice/data-notice.spec.ts). The
 * browser decides only what to do with the answer, and these are the ways that can go wrong: a
 * memory that outlives its day, one account's memory opening the app for another, a fault that
 * locks everybody out, and a fault that skips the warning.
 */

function memStore(seed: Record<string, string> = {}): Store & { data: Record<string, string>; writes: number } {
  const s = {
    data: { ...seed },
    writes: 0,
    get: (k: string) => (k in s.data ? s.data[k] : null),
    set: (k: string, v: string) => { s.writes += 1; s.data[k] = v; },
  };
  return s;
}
const hostile: Store = { get: () => { throw new Error('denied'); }, set: () => { throw new Error('denied'); } };

const status = (over: Partial<NoticeStatus> = {}): NoticeStatus => ({
  date: '2026-12-10', accepted: false, acceptedAt: null, msUntilNextDay: 3_600_000, ...over,
});

const MORNING_DEC10 = new Date('2026-12-10T02:00:00Z'); // 09:00 Bangkok
const EARLY_DEC11 = new Date('2026-12-10T18:00:00Z'); // 01:00 Bangkok on the 11th, still the 10th in UTC

describe('the server decides when it can be asked', () => {
  it('accepted today: open', () => {
    expect(decide(status({ accepted: true }), null)).toBe('open');
  });

  it('not accepted: ask, whatever this browser remembers from an earlier day', () => {
    expect(decide(status(), null)).toBe('ask');
    expect(decide(status(), { date: '2026-12-09', synced: true })).toBe('ask');
    expect(decide(status(), { date: '2026-12-09', synced: false })).toBe('ask');
  });

  it('not accepted, but a memory that claims today was SENT: ask — the server is the record', () => {
    // An edited localStorage, or a record removed on the server, must not skip the warning.
    expect(decide(status(), { date: '2026-12-10', synced: true })).toBe('ask');
  });

  it('pressed today but the record failed then: send it again, do not ask a second time', () => {
    expect(decide(status(), { date: '2026-12-10', synced: false })).toBe('sync');
  });
});

describe('when the server cannot be asked, nobody is locked out and nobody skips it', () => {
  it('no memory of today: ask (the press itself never needs the server)', () => {
    expect(decide(null, null, MORNING_DEC10)).toBe('ask');
    expect(decide(null, { date: '2026-12-09', synced: true }, MORNING_DEC10)).toBe('ask');
  });

  it('accepted earlier today in this browser: open', () => {
    expect(decide(null, { date: '2026-12-10', synced: true }, MORNING_DEC10)).toBe('open');
    expect(decide(null, { date: '2026-12-10', synced: false }, MORNING_DEC10)).toBe('open');
  });

  it('"today" without the server is Bangkok\'s, not UTC\'s', () => {
    expect(decide(null, { date: '2026-12-10', synced: true }, EARLY_DEC11)).toBe('ask');
    expect(decide(null, { date: '2026-12-11', synced: true }, EARLY_DEC11)).toBe('open');
  });
});

describe('the browser\'s memory', () => {
  it('is per account: one person\'s acceptance never opens the app for another', () => {
    const store = memStore();
    remember('u-alice', { date: '2026-12-10', synced: true }, store);
    expect(openAtOnce('u-alice', MORNING_DEC10, store)).toBe(true);
    expect(openAtOnce('u-bob', MORNING_DEC10, store)).toBe(false);
    expect(noticeKey('u-alice')).not.toBe(noticeKey('u-bob'));
  });

  it('opens at once only on the same business day', () => {
    const store = memStore();
    remember('u-alice', { date: '2026-12-10', synced: true }, store);
    expect(openAtOnce('u-alice', EARLY_DEC11, store)).toBe(false);
  });

  it('reads nothing from a value it did not write', () => {
    for (const junk of ['not json', '{"date":"yesterday"}', '{"synced":true}', '42', 'null']) {
      expect(readMemory('u', memStore({ [noticeKey('u')]: junk }))).toBeNull();
    }
  });

  it('a private window that refuses storage: no memory, no crash — the server is asked every load', () => {
    expect(readMemory('u', hostile)).toBeNull();
    expect(openAtOnce('u', MORNING_DEC10, hostile)).toBe(false);
    expect(() => remember('u', { date: '2026-12-10', synced: true }, {
      get: () => null, set: () => { /* swallowed, as browserStore does */ },
    })).not.toThrow();
  });

  it('writes only a change, so tabs listening to the key cannot set each other off', () => {
    const store = memStore();
    remember('u', { date: '2026-12-10', synced: true }, store);
    remember('u', { date: '2026-12-10', synced: true }, store);
    expect(store.writes).toBe(1);
    remember('u', { date: '2026-12-11', synced: true }, store);
    expect(store.writes).toBe(2);
  });
});

describe('asking again when the server\'s day ends', () => {
  it('waits the server\'s duration plus a few seconds, never less than a second', () => {
    expect(recheckDelay(60_000, 0)).toBe(65_000);
    expect(recheckDelay(0, 0)).toBe(5_000);
    expect(recheckDelay(-5, 0)).toBe(5_000);
    expect(recheckDelay(Number.NaN, 0)).toBe(5_000);
  });

  it('never asks setTimeout for more than it can wait (a larger value would fire at once)', () => {
    expect(recheckDelay(10 * 86_400_000 * 10, 0)).toBe(2_147_483_647);
  });

  it('coming back to a tab: the day may have turned once the time left has passed on this device', () => {
    const last = { atMs: 1_000_000, msUntilNextDay: 60_000 };
    expect(dayMayHaveTurned(last, 1_059_999)).toBe(false);
    expect(dayMayHaveTurned(last, 1_060_000)).toBe(true);
    expect(dayMayHaveTurned(null, 0)).toBe(true);
  });
});

describe('the screen', () => {
  const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
  const gate = readFileSync(repo('web', 'src', 'components', 'DataNoticeGate.tsx'), 'utf8');
  const app = readFileSync(repo('web', 'src', 'App.tsx'), 'utf8');

  it('shows the owner\'s words exactly, and keeps Google Translate off them', () => {
    expect(gate).toContain("'⚠️ คำเตือน: ข้อมูลเป็นทรัพย์สินของบริษัท'");
    expect(gate).toContain("'ข้อมูลทั้งหมดในระบบนี้ถือเป็นทรัพย์สินของบริษัท ห้ามคัดลอก ดาวน์โหลด ส่งออก เผยแพร่ หรือส่งต่อให้บุคคลภายนอกโดยไม่ได้รับอนุญาต หากฝ่าฝืนนโยบาย บริษัทจะดำเนินการทางวินัยและดำเนินคดีตามกฎหมายอย่างถึงที่สุด'");
    expect(gate).toContain("'รับทราบและยอมรับ (Acknowledge & Accept)'");
    // In two languages (owner, 2026-12-11): Thai first, then English, title and text alike.
    expect(gate).toContain("const TITLE_EN = 'Warning: All data is company property';");
    expect(gate).toContain("const BODY_EN = 'All data in this system is the property of the company.");
    expect(gate.indexOf('{TITLE}')).toBeLessThan(gate.indexOf('{TITLE_EN}'));
    expect(gate.indexOf('{BODY}')).toBeLessThan(gate.indexOf('{BODY_EN}'));
    expect(gate).toMatch(/lang="th"/);
    expect(gate).toMatch(/lang="en"/);
    expect(gate).toMatch(/translate="no"/);
    expect(gate).toMatch(/className="notranslate"/);
  });

  it('shows a large ATTENTION sign above the card, outside it (owner, 2026-12-12)', () => {
    expect(gate).toContain("const ATTENTION = 'ATTENTION';");
    expect(gate).toMatch(/PaperComponent=\{AttentionPaper\}/);
    // the sign comes before the card in the wrapper, and the card keeps MUI's props (role="dialog", aria-*)
    expect(gate.indexOf('{ATTENTION}')).toBeLessThan(gate.indexOf('<Paper ref={ref} {...props} />'));
  });

  it('the warning mark in the sign blinks, slowly, and stays still when motion is reduced (owner, 2026-12-25)', () => {
    const icon = gate.slice(gate.indexOf('<WarningAmberRoundedIcon'), gate.indexOf('{ATTENTION}'));
    expect(icon).toContain("animation: 'attention-blink 1.2s ease-in-out infinite'");
    expect(icon).toContain("'@keyframes attention-blink'");
    expect(icon).toContain("'@media (prefers-reduced-motion: reduce)': { animation: 'none' }");
    // one blink every 1.2 s: far below three flashes a second
    const seconds = Number(/attention-blink ([\d.]+)s/.exec(icon)?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(1);
    // only the mark blinks: the word and the card do not
    expect(gate.match(/animation:/g)).toHaveLength(2);
  });

  it('has one button and cannot be closed any other way', () => {
    expect(gate.match(/<Button\b/g)).toHaveLength(1);
    expect(gate).toMatch(/disableEscapeKeyDown/);
    expect(gate).toMatch(/onClose=\{\(\) => undefined\}/);
  });

  it('stands around the whole signed-in app, Layout included, and not around the login page', () => {
    const open = app.indexOf('<DataNoticeGate>');
    const close = app.indexOf('</DataNoticeGate>');
    expect(open).toBeGreaterThan(app.indexOf('if (!user)'));
    expect(open).toBeLessThan(app.indexOf('<Layout>'));
    expect(close).toBeGreaterThan(app.indexOf('</Layout>'));
  });

  it('asks the server, and records with the version of the words it showed', () => {
    expect(gate).toMatch(/api\.get\('\/data-notice\/today'\)/);
    expect(gate).toMatch(/api\.post\('\/data-notice\/accept', \{ version: NOTICE_VERSION \}\)/);
  });
});
