/**
 * The sounds of the app, made with WebAudio so no sound file is needed: the short beep of an ordinary
 * notification and the telephone ring of one that has to be answered.
 *
 * Which sound each of the two is, a person chooses on the Notifications page (owner, 2027-01-02: "How i
 * can choose the ringing sound?"). The choice is kept on the device (localStorage); nothing saved means
 * today's sounds, the classic telephone ring and the beep. It is the sound of the OPEN app only: a closed
 * phone plays its own notification sound, set in the phone's settings.
 *
 * A browser lets a page make sound only after the person has tapped it once. One AudioContext is kept and
 * unlocked at the first tap anywhere, because on an iPhone a context made later, outside a tap, stays
 * silent. Until then a ring shows on the screen without sound, and `soundIsOn` says so.
 */
let shared: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    if (!shared || shared.state === 'closed') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      shared = new Ctx();
    }
    return shared;
  } catch { return null; } // no sound on this device; the cards still show
}

export const soundIsOn = (): boolean => audio()?.state === 'running';

/** Called from a tap. True when the sound is on afterwards. */
export async function turnOnSound(): Promise<boolean> {
  await audio()?.resume().catch(() => {});
  return soundIsOn();
}

/** Any tap or key press unlocks the sound, also after a phone call took it away. Returns the clean-up. */
export function unlockSoundOnTap(): () => void {
  const events = ['pointerup', 'keydown'] as const;
  const tap = () => { if (!soundIsOn()) void turnOnSound(); };
  events.forEach((e) => window.addEventListener(e, tap, true));
  return () => events.forEach((e) => window.removeEventListener(e, tap, true));
}

// ─── the choice ────────────────────────────────────────────────────────────────────────────────

export type RingToneId = 'classic' | 'digital' | 'chime' | 'marimba' | 'soft';
export type BeepToneId = 'beep' | 'ping' | 'drop' | 'double';
export type ToneKind = 'ring' | 'beep';

/** The ring of a notification to answer (a task, a plan, a follow-up, a chat line). The first is today's. */
export const RING_TONES: readonly { id: RingToneId; label: string }[] = [
  { id: 'classic', label: 'Classic phone' },
  { id: 'digital', label: 'Digital' },
  { id: 'chime', label: 'Chime' },
  { id: 'marimba', label: 'Marimba' },
  { id: 'soft', label: 'Soft' },
];
/** The short sound of every other notification. The first is today's. */
export const BEEP_TONES: readonly { id: BeepToneId; label: string }[] = [
  { id: 'beep', label: 'Beep' },
  { id: 'ping', label: 'Ping' },
  { id: 'drop', label: 'Water drop' },
  { id: 'double', label: 'Double tap' },
];
export const TONE_KEYS: Record<ToneKind, string> = { ring: 'agencyCare.ringTone', beep: 'agencyCare.beepTone' };
export const DEFAULT_TONES: { ring: RingToneId; beep: BeepToneId } = { ring: 'classic', beep: 'beep' };

type ToneStore = { getItem(k: string): string | null } | null | undefined;
type ToneWriter = { setItem(k: string, v: string): void } | null | undefined;

const knownTone = (kind: ToneKind, id: unknown): boolean =>
  (kind === 'ring' ? RING_TONES : BEEP_TONES).some((t) => t.id === id);

/** What this device chose; today's sound when nothing (or something unknown) is saved, or storage refuses. */
export function readTone(store: ToneStore, kind: 'ring'): RingToneId;
export function readTone(store: ToneStore, kind: 'beep'): BeepToneId;
export function readTone(store: ToneStore, kind: ToneKind): RingToneId | BeepToneId {
  try {
    const v = store?.getItem(TONE_KEYS[kind]);
    if (v && knownTone(kind, v)) return v as RingToneId | BeepToneId;
  } catch { /* storage refused: the default */ }
  return DEFAULT_TONES[kind];
}

/** Keep the choice on this device. Never throws; an unknown id is not saved. */
export function writeTone(store: ToneWriter, kind: ToneKind, id: string): void {
  if (!knownTone(kind, id)) return;
  try { store?.setItem(TONE_KEYS[kind], id); } catch { /* full or refused: the sound stays as it was */ }
}

const deviceStore = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

// ─── playing ───────────────────────────────────────────────────────────────────────────────────

interface Note { at: number; dur: number; freq: number; toFreq?: number; type?: OscillatorType; gain?: number; attack?: number }

/** One note of a tone, into `out`, starting `t0` seconds on the context's clock. */
function note(c: AudioContext, out: AudioNode, n: Note, t0: number) {
  const start = t0 + n.at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = n.type ?? 'sine';
  o.frequency.setValueAtTime(n.freq, start);
  if (n.toFreq) o.frequency.exponentialRampToValueAtTime(n.toFreq, start + n.dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(n.gain ?? 0.12, start + (n.attack ?? 0.01));
  g.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
  o.connect(g); g.connect(out);
  o.start(start); o.stop(start + n.dur + 0.02);
  o.onended = () => g.disconnect();
}

/** One 3-second cycle of each ring but the classic one, which is drawn below as it always was. */
const RING_CYCLE: Record<Exclude<RingToneId, 'classic'>, Note[]> = {
  // four quick beeps, twice
  digital: [0, 0.12, 0.24, 0.36, 0.8, 0.92, 1.04, 1.16].map((at) => ({ at, dur: 0.08, freq: 1400, type: 'square' as const, gain: 0.05 })),
  // three falling bells
  chime: [[0, 1318.5], [0.35, 1046.5], [0.7, 784]].map(([at, freq]) => ({ at, dur: 1.1, freq, type: 'triangle' as const, gain: 0.14 })),
  // a short wooden tune
  marimba: [[0, 523.25], [0.18, 659.25], [0.36, 783.99], [0.54, 659.25], [0.9, 523.25]].map(([at, freq]) => ({ at, dur: 0.35, freq, gain: 0.16, attack: 0.005 })),
  // two quiet, slow notes
  soft: [{ at: 0, dur: 0.9, freq: 660, gain: 0.07, attack: 0.15 }, { at: 1.0, dur: 0.9, freq: 880, gain: 0.07, attack: 0.15 }],
};

const BEEP: Record<BeepToneId, Note[]> = {
  beep: [{ at: 0, dur: 0.35, freq: 880, gain: 0.12, attack: 0.02 }],
  ping: [{ at: 0, dur: 0.5, freq: 1320, gain: 0.1, attack: 0.005 }],
  drop: [{ at: 0, dur: 0.22, freq: 1200, toFreq: 420, gain: 0.14, attack: 0.005 }],
  double: [{ at: 0, dur: 0.1, freq: 990, gain: 0.12, attack: 0.005 }, { at: 0.16, dur: 0.1, freq: 990, gain: 0.12, attack: 0.005 }],
};

/**
 * The short sound of an ordinary notification, in the tone this device chose. Silent until the sound
 * was unlocked by a tap.
 */
export function beep(tone: BeepToneId = readTone(deviceStore(), 'beep')): void {
  const c = audio();
  if (!c || c.state !== 'running') return;
  if (tone !== 'beep') {
    const out = c.createGain();
    out.gain.value = 1;
    out.connect(c.destination);
    for (const n of BEEP[tone] ?? BEEP.beep) note(c, out, n, c.currentTime);
    setTimeout(() => out.disconnect(), 1000);
    return;
  }
  const o = c.createOscillator();
  const g = c.createGain();
  o.connect(g); g.connect(c.destination);
  o.type = 'sine'; o.frequency.value = 880;
  g.gain.setValueAtTime(0.0001, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.12, c.currentTime + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.35);
  o.start(); o.stop(c.currentTime + 0.36);
  o.onended = () => g.disconnect();
}

/** One ring-ring and its pause. */
export const RING_CYCLE_SECONDS = 3;
/** Rings at most this many times, then stops on its own - the card stays until it is handled. */
const RING_CYCLES = 5;

/**
 * A telephone ring: the two tones a phone rings with (440 Hz and 480 Hz together), twice, then a pause,
 * repeated - or the ring this device chose instead, in the same 3-second cycles. Returns a stop function.
 * Started before the first tap it is silent, and becomes heard if the sound is turned on while it still
 * lasts.
 */
export function ringLikeAPhone(cycles = RING_CYCLES, tone: RingToneId = readTone(deviceStore(), 'ring')): () => void {
  const c = audio();
  if (!c || cycles <= 0) return () => {};
  void c.resume().catch(() => {});
  if (tone !== 'classic') {
    const out = c.createGain();
    out.gain.value = 1;
    out.connect(c.destination);
    const pattern = RING_CYCLE[tone] ?? RING_CYCLE.digital;
    for (let i = 0; i < cycles; i++) for (const n of pattern) note(c, out, n, c.currentTime + i * RING_CYCLE_SECONDS);
    const done = setTimeout(() => out.disconnect(), cycles * RING_CYCLE_SECONDS * 1000 + 300);
    return () => { clearTimeout(done); out.disconnect(); };
  }
  const out = c.createGain();
  out.gain.value = 0.0001;
  out.connect(c.destination);
  for (const f of [440, 480]) {
    const o = c.createOscillator();
    o.type = 'sine'; o.frequency.value = f;
    o.connect(out);
    o.start();
    o.stop(c.currentTime + cycles * RING_CYCLE_SECONDS + 0.1);
  }
  // ring-ring ... pause: 0.4s on, 0.2s off, 0.4s on, 2s off = 3s a cycle
  for (let i = 0; i < cycles; i++) {
    const t0 = c.currentTime + i * RING_CYCLE_SECONDS;
    for (const [on, off] of [[0, 0.4], [0.6, 1.0]]) {
      out.gain.setValueAtTime(0.0001, t0 + on);
      out.gain.exponentialRampToValueAtTime(0.14, t0 + on + 0.02);
      out.gain.setValueAtTime(0.14, t0 + off - 0.02);
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + off);
    }
  }
  // by the clock on the wall: while the sound is locked the context's own clock stands still
  const done = setTimeout(() => out.disconnect(), cycles * RING_CYCLE_SECONDS * 1000 + 300);
  return () => { clearTimeout(done); out.disconnect(); };
}

/** The same rhythm in the hand, on the phones that can (Android). Returns a stop function. */
export function vibrateLikeAPhone(cycles: number): () => void {
  if (typeof navigator === 'undefined' || !navigator.vibrate || cycles <= 0) return () => {};
  navigator.vibrate(Array.from({ length: Math.min(cycles, 20) }, () => [400, 200, 400, 2000]).flat());
  return () => { navigator.vibrate(0); };
}

/**
 * The Test button: one ring cycle, or one short sound, of a tone - whatever is chosen. Called from the
 * tap itself, so it also unlocks the sound of this page. Returns a stop function.
 */
export async function testTone(kind: ToneKind, id: string): Promise<() => void> {
  await turnOnSound();
  if (kind === 'ring') return ringLikeAPhone(1, (knownTone('ring', id) ? id : DEFAULT_TONES.ring) as RingToneId);
  beep((knownTone('beep', id) ? id : DEFAULT_TONES.beep) as BeepToneId);
  return () => {};
}
