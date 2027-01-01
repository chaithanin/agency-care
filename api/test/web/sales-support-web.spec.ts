import { readFileSync } from 'fs';
import { join } from 'path';
import { SOUND_KEY, nextRing, readSoundChoice, soundControl, waitingText, writeSoundChoice } from '../../../web/src/utils/salesSupportRing';
import { SALES_SUPPORT_TYPE_NAME } from '../../src/sales-support/sales-support.rules';

/**
 * The banner and ring of sales support inquiries (docs/SALES_SUPPORT_REQUESTS.md): when it rings, what the
 * sound control says, and that the pieces are wired. The component itself needs a browser; the decisions don't.
 */
const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8').replace(/\r\n/g, '\n');

describe('when the banner rings', () => {
  const a = (round: number) => ({ requestId: 'a', round });
  const b = (round: number) => ({ requestId: 'b', round });

  it('rings for an inquiry that is new to the screen', () => {
    const r = nextRing(new Map(), [a(0)]);
    expect(r.ring).toEqual([a(0)]);
    expect([...r.rung]).toEqual([['a', 0]]);
  });

  it('is silent for a refetch that shows the same round (the list is asked for every 15 seconds)', () => {
    let rung = nextRing(new Map(), [a(0)]).rung;
    for (let i = 0; i < 20; i++) {
      const r = nextRing(rung, [a(0)]);
      expect(r.ring).toEqual([]);
      rung = r.rung;
    }
  });

  it('rings again each time the round grows - and only then', () => {
    let rung = nextRing(new Map(), [a(0)]).rung;
    const r1 = nextRing(rung, [a(1)]);
    expect(r1.ring).toEqual([a(1)]);
    expect(nextRing(r1.rung, [a(1)]).ring).toEqual([]);
    expect(nextRing(r1.rung, [a(2)]).ring).toEqual([a(2)]);
    // a clock that stepped back never rings a lower round
    expect(nextRing(r1.rung, [a(0)]).ring).toEqual([]);
    expect(nextRing(r1.rung, [a(0)]).rung.get('a')).toBe(1);
  });

  it('rings once for several new inquiries, and only for the ones that changed', () => {
    const first = nextRing(new Map(), [a(0), b(0)]);
    expect(first.ring).toHaveLength(2);
    const next = nextRing(first.rung, [a(0), b(1)]);
    expect(next.ring).toEqual([b(1)]);
  });

  it('forgets an inquiry that was taken: gone from the list, so nothing rings, and one that returns is new', () => {
    const seen = nextRing(new Map(), [a(3)]).rung;
    const gone = nextRing(seen, []);
    expect(gone.ring).toEqual([]);
    expect(gone.rung.size).toBe(0);
    expect(nextRing(gone.rung, [a(3)]).ring).toEqual([a(3)]);
  });
});

describe('the sound control', () => {
  const store = (initial?: string) => {
    const m = new Map<string, string>(initial ? [[SOUND_KEY, initial]] : []);
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
  };

  it('is on until the person mutes it, and remembers that on the device', () => {
    const s = store();
    expect(readSoundChoice(s)).toBe('on');
    writeSoundChoice(s, 'muted');
    expect(s.m.get(SOUND_KEY)).toBe('muted');
    expect(readSoundChoice(s)).toBe('muted');
    writeSoundChoice(s, 'on');
    expect(readSoundChoice(s)).toBe('on');
  });

  it('never throws when storage is missing or refuses', () => {
    expect(readSoundChoice(null)).toBe('on');
    expect(readSoundChoice({ getItem: () => { throw new Error('denied'); } })).toBe('on');
    expect(() => writeSoundChoice({ setItem: () => { throw new Error('full'); } }, 'muted')).not.toThrow();
    expect(() => writeSoundChoice(undefined, 'muted')).not.toThrow();
  });

  it('says Enable sound until the browser has been tapped, Mute once it rings, Unmute when muted', () => {
    expect(soundControl('on', false)).toEqual({ label: 'Enable sound', rings: false });
    expect(soundControl('on', true)).toEqual({ label: 'Mute', rings: true });
    expect(soundControl('muted', true)).toEqual({ label: 'Unmute', rings: false });
    expect(soundControl('muted', false)).toEqual({ label: 'Unmute', rings: false });
  });

  it('waiting text', () => {
    expect(waitingText(0)).toBe('just now');
    expect(waitingText(1)).toBe('waiting 1 minute');
    expect(waitingText(12)).toBe('waiting 12 minutes');
  });
});

describe('wiring', () => {
  const ring = web('components/SalesSupportRing.tsx');

  it('is mounted once in the layout, which every signed-in page shares', () => {
    const layout = web('components/Layout.tsx');
    expect(layout.split('<SalesSupportRing />')).toHaveLength(2);
  });

  it('polls every 15 seconds, on coming back to the tab, and on the realtime resource the server emits', () => {
    expect(ring).toContain('POLL_MS = 15_000');
    expect(ring).toContain("'visibilitychange'");
    expect(ring).toContain("useRealtime(['sales-support']");
  });

  it('takes through the server route, and makes sound only through the shared ringTone (which survives no AudioContext)', () => {
    expect(web('api/salesSupport.ts')).toContain('/sales-support/${encodeURIComponent(requestId)}/take');
    expect(web('api/salesSupport.ts')).toContain("'/sales-support/pending'");
    expect(ring).toContain('ringLikeAPhone');
    expect(ring).not.toMatch(/new (webkit)?AudioContext/);
    const tone = web('utils/ringTone.ts');
    expect(tone).toMatch(/try \{[\s\S]*new Ctx\(\)[\s\S]*\} catch \{ return null; \}/);
  });

  it('the notification card does not ring a second time for the same inquiry', () => {
    const toaster = web('components/NotificationToaster.tsx');
    expect(toaster).toContain("'sales_support_request'");
    expect(toaster).toContain("'sales_support_reminder'");
  });

  it('the Agency Requests page shows the badge the server names, and refreshes on tasks', () => {
    const page = web('pages/AgencyRequestsPage.tsx');
    expect(page).toContain(`const SALES_SUPPORT_TYPE = '${SALES_SUPPORT_TYPE_NAME}'`);
    expect(page).toContain("useRealtime(['help_requests', 'tasks']");
  });
});
