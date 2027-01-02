import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Ringing sound (owner, 2027-01-02: "How i can choose the ringing sound?" → "Yes, add the choice"): a few
 * rings and short sounds, each with a Test button, kept on the device. Nothing saved = today's sounds.
 * The open app only: a closed phone plays its own notification sound.
 */
const web = (p: string) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', p), 'utf8').replace(/\r\n/g, '\n');

// ─── a browser without a speaker: records what would be played ───────────────────────────────────

type Played = { type: string; freq: number[]; started: number };
function fakeAudio() {
  const played: Played[] = [];
  const param = () => ({ value: 0, setValueAtTime: jest.fn(), exponentialRampToValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() });
  class FakeContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume = jest.fn(async () => { this.state = 'running'; });
    createGain() { return { gain: param(), connect: jest.fn(), disconnect: jest.fn() }; }
    createOscillator() {
      const p: Played = { type: 'sine', freq: [], started: 0 };
      const frequency = {
        set value(v: number) { p.freq.push(v); },
        get value() { return p.freq[p.freq.length - 1] ?? 0; },
        setValueAtTime: (v: number) => { p.freq.push(v); },
        exponentialRampToValueAtTime: jest.fn(),
      };
      const o = {
        frequency, connect: jest.fn(), disconnect: jest.fn(), stop: jest.fn(), onended: null as null | (() => void),
        set type(t: string) { p.type = t; }, get type() { return p.type; },
        start: () => { p.started++; played.push(p); },
      };
      return o;
    }
  }
  return { played, FakeContext };
}

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}

type RingTone = typeof import('../../../web/src/utils/ringTone');
/** A fresh copy of the module (it keeps one AudioContext), in a page with this speaker and this storage. */
function load(opts: { audio?: boolean; storage?: MemoryStorage | null } = {}) {
  const a = fakeAudio();
  const g = globalThis as Record<string, unknown>;
  g.window = opts.audio === false ? {} : { AudioContext: a.FakeContext, addEventListener: jest.fn(), removeEventListener: jest.fn() };
  if (opts.storage) g.localStorage = opts.storage; else delete g.localStorage;
  let mod!: RingTone;
  jest.isolateModules(() => { mod = require('../../../web/src/utils/ringTone'); });
  return { ...a, mod };
}

afterEach(() => {
  const g = globalThis as Record<string, unknown>;
  delete g.window;
  delete g.localStorage;
  jest.useRealTimers();
});

// ─── the choice ───────────────────────────────────────────────────────────────────────────────────

describe('the choice is kept on this device', () => {
  it('the offer: five rings and four short sounds, English names, today’s sound first', () => {
    const { mod } = load();
    expect(mod.RING_TONES.map((t) => [t.id, t.label])).toEqual([
      ['classic', 'Classic phone'], ['digital', 'Digital'], ['chime', 'Chime'], ['marimba', 'Marimba'], ['soft', 'Soft'],
    ]);
    expect(mod.BEEP_TONES.map((t) => [t.id, t.label])).toEqual([['beep', 'Beep'], ['ping', 'Ping'], ['drop', 'Water drop'], ['double', 'Double tap']]);
    expect(mod.DEFAULT_TONES).toEqual({ ring: mod.RING_TONES[0].id, beep: mod.BEEP_TONES[0].id });
  });

  it('nothing saved is today’s sound: the classic telephone ring and the beep', () => {
    const { mod } = load();
    const empty = new MemoryStorage();
    expect(mod.readTone(empty, 'ring')).toBe('classic');
    expect(mod.readTone(empty, 'beep')).toBe('beep');
    expect(mod.readTone(null, 'ring')).toBe('classic');
    expect(mod.readTone(undefined, 'beep')).toBe('beep');
  });

  it('saved, it is read back; a second device keeps its own', () => {
    const { mod } = load();
    const phone = new MemoryStorage();
    const laptop = new MemoryStorage();
    mod.writeTone(phone, 'ring', 'marimba');
    mod.writeTone(phone, 'beep', 'drop');
    expect(mod.readTone(phone, 'ring')).toBe('marimba');
    expect(mod.readTone(phone, 'beep')).toBe('drop');
    expect(mod.readTone(laptop, 'ring')).toBe('classic');
    expect(phone.getItem('agencyCare.ringTone')).toBe('marimba');
    expect(phone.getItem('agencyCare.beepTone')).toBe('drop');
    mod.writeTone(phone, 'ring', 'classic');
    expect(mod.readTone(phone, 'ring')).toBe('classic');
  });

  it('NEGATIVE - an unknown name is not saved, and one found saved counts as the default', () => {
    const { mod } = load();
    const s = new MemoryStorage();
    mod.writeTone(s, 'ring', 'air-horn');
    mod.writeTone(s, 'beep', 'marimba'); // a ring is not a short sound
    expect(s.getItem('agencyCare.ringTone')).toBeNull();
    expect(s.getItem('agencyCare.beepTone')).toBeNull();
    s.setItem('agencyCare.ringTone', '<old>');
    expect(mod.readTone(s, 'ring')).toBe('classic');
  });

  it('a storage that refuses (private mode, full) never throws', () => {
    const { mod } = load();
    const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(mod.readTone(refusing, 'ring')).toBe('classic');
    expect(() => mod.writeTone(refusing, 'ring', 'chime')).not.toThrow();
  });
});

// ─── playing ──────────────────────────────────────────────────────────────────────────────────────

describe('every tone plays', () => {
  it('every ring, one cycle and five, stops without throwing', () => {
    jest.useFakeTimers();
    const { mod, played } = load();
    for (const t of mod.RING_TONES) {
      played.length = 0;
      for (const cycles of [1, 5]) {
        let stop!: () => void;
        expect(() => { stop = mod.ringLikeAPhone(cycles, t.id); }).not.toThrow();
        expect(() => stop()).not.toThrow();
      }
      expect(played.length).toBeGreaterThan(0);
    }
    jest.runAllTimers();
  });

  it('every short sound plays', () => {
    jest.useFakeTimers();
    const { mod, played } = load();
    for (const t of mod.BEEP_TONES) {
      played.length = 0;
      expect(() => mod.beep(t.id)).not.toThrow();
      expect(played.length).toBeGreaterThan(0);
    }
    jest.runAllTimers();
  });

  it('the Test button plays each once, and turns the sound on', async () => {
    jest.useFakeTimers();
    const { mod, played } = load();
    for (const kind of ['ring', 'beep'] as const) {
      for (const t of kind === 'ring' ? mod.RING_TONES : mod.BEEP_TONES) {
        played.length = 0;
        const stop = await mod.testTone(kind, t.id);
        expect(played.length).toBeGreaterThan(0);
        expect(() => stop()).not.toThrow();
      }
    }
    expect(mod.soundIsOn()).toBe(true);
    await expect(mod.testTone('ring', 'nonsense')).resolves.toEqual(expect.any(Function)); // falls back to the default
    jest.runAllTimers();
  });

  it('the classic ring is today’s two phone tones, 440 and 480 Hz; the beep is today’s 880 Hz', () => {
    jest.useFakeTimers();
    const { mod, played } = load();
    mod.ringLikeAPhone(1);
    expect(played.map((p) => p.freq[0])).toEqual([440, 480]);
    played.length = 0;
    mod.beep();
    expect(played.map((p) => p.freq[0])).toEqual([880]);
    jest.runAllTimers();
  });

  it('what this device chose is what rings and beeps, with no tone named by the caller', () => {
    jest.useFakeTimers();
    const store = new MemoryStorage();
    store.setItem('agencyCare.ringTone', 'chime');
    store.setItem('agencyCare.beepTone', 'ping');
    const { mod, played } = load({ storage: store });
    mod.ringLikeAPhone(1);
    expect(played.every((p) => p.type === 'triangle')).toBe(true);
    expect(played.map((p) => p.freq[0])).not.toContain(440);
    played.length = 0;
    mod.beep();
    expect(played.map((p) => p.freq[0])).toEqual([1320]);
    jest.runAllTimers();
  });

  it('a device without sound: nothing throws, and the cards still show', async () => {
    const { mod } = load({ audio: false });
    expect(mod.soundIsOn()).toBe(false);
    for (const t of mod.RING_TONES) expect(() => mod.ringLikeAPhone(2, t.id)()).not.toThrow();
    for (const t of mod.BEEP_TONES) expect(() => mod.beep(t.id)).not.toThrow();
    await expect(mod.testTone('ring', 'digital')).resolves.toEqual(expect.any(Function));
  });
});

// ─── where it is chosen, and who uses it ──────────────────────────────────────────────────────────

describe('the setting', () => {
  const page = web('pages/NotificationsPage.tsx');
  const box = web('components/RingingSoundSettings.tsx');

  it('is on the Notifications page (the bell’s page, open to everyone), beside its mobile push', () => {
    expect(page).toContain("import RingingSoundSettings from '../components/RingingSoundSettings';");
    expect(page).toContain('<RingingSoundSettings />');
    expect(page).toContain('Enable Mobile Push');
  });

  it('a Ring choice and a Short sound choice, each tone with a Test button, and the closed-phone line', () => {
    expect(box).toContain('>Ringing sound<');
    expect(box).toContain("column('ring', 'Ring',");
    expect(box).toContain("column('beep', 'Short sound',");
    expect(box).toMatch(/onClick=\{\(\) => void test\(kind, t\.id\)\}[^>]*>\s*Test\s*</);
    expect(box).toContain('When the app is closed, the phone plays its own notification sound, set in the phone&apos;s settings.');
    expect(box).toContain('(default)');
  });

  it('kept on the device only: no server call, no table', () => {
    expect(box).not.toMatch(/from '\.\.\/api\//);
    expect(box).toContain("writeTone(store(), kind, id)");
    expect(box).toContain("readTone(store(), 'ring')");
    expect(box).toContain("readTone(store(), 'beep')");
  });

  it('the toaster, the follow-up ring and the sales support ring play the chosen tone (no tone of their own)', () => {
    expect(web('components/NotificationToaster.tsx')).toContain('live.set(key, ringLikeAPhone());');
    expect(web('components/NotificationToaster.tsx')).toContain('if (!quiet) beep();');
    expect(web('components/FollowUpRing.tsx')).toContain('ringLikeAPhone(cycles);');
    expect(web('components/SalesSupportRing.tsx')).toContain('ringLikeAPhone(RING_CYCLES);');
    for (const f of ['components/NotificationToaster.tsx', 'components/FollowUpRing.tsx', 'components/SalesSupportRing.tsx']) {
      expect(web(f)).toContain("from '../utils/ringTone'");
      expect(web(f)).not.toMatch(/createOscillator|new Audio\(/);
    }
  });
});
