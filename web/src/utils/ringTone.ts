/**
 * The sounds of the app, made with WebAudio so no sound file is needed: the short beep of an ordinary
 * notification and the telephone ring of one that has to be answered.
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

export function beep(): void {
  const c = audio();
  if (!c || c.state !== 'running') return;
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
 * repeated. Returns a stop function. Started before the first tap it is silent, and becomes heard if the
 * sound is turned on while it still lasts.
 */
export function ringLikeAPhone(cycles = RING_CYCLES): () => void {
  const c = audio();
  if (!c || cycles <= 0) return () => {};
  void c.resume().catch(() => {});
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
