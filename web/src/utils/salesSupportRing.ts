/**
 * What the banner of sales support inquiries decides, apart from React and the browser (so it is tested
 * without either): when to ring, and whether the person has the sound on.
 *
 * It rings when an inquiry is NEW to this screen and again each time its `round` grows (the server counts a
 * round every five minutes the inquiry waits). It never rings for one it has already rung for in that
 * round - a refetch every 15 seconds must be silent - and it stops by itself when the inquiry is taken,
 * because the inquiry then leaves the list.
 */
export interface RingItem { requestId: string; round: number }

/** requestId -> the highest round already rung for. */
export type Rung = ReadonlyMap<string, number>;

/**
 * The inquiries to ring for now, and what has been rung for after this answer. Inquiries that left the
 * list (taken, or past 24 hours) are forgotten, so one that comes back rings as new.
 */
export function nextRing(rung: Rung, items: readonly RingItem[]): { ring: RingItem[]; rung: Map<string, number> } {
  const next = new Map<string, number>();
  const ring: RingItem[] = [];
  for (const it of items) {
    const seen = rung.get(it.requestId);
    if (seen === undefined || it.round > seen) ring.push(it);
    next.set(it.requestId, seen === undefined ? it.round : Math.max(seen, it.round));
  }
  return { ring, rung: next };
}

/** Where the person's choice about the sound is remembered on this device. */
export const SOUND_KEY = 'agency_sales_support_sound';

/** A device nobody chose for rings (once the browser lets it); the person can mute it. */
export type SoundChoice = 'on' | 'muted';

export function readSoundChoice(store: Pick<Storage, 'getItem'> | null | undefined): SoundChoice {
  try { return store?.getItem(SOUND_KEY) === 'muted' ? 'muted' : 'on'; } catch { return 'on'; }
}

export function writeSoundChoice(store: Pick<Storage, 'setItem'> | null | undefined, choice: SoundChoice): void {
  try { store?.setItem(SOUND_KEY, choice); } catch { /* private mode: it is remembered until the page closes */ }
}

/** What the sound control says and does, from the person's choice and whether the browser let the page make sound. */
export function soundControl(choice: SoundChoice, browserAllows: boolean): { label: 'Enable sound' | 'Mute' | 'Unmute'; rings: boolean } {
  if (choice === 'muted') return { label: 'Unmute', rings: false };
  if (!browserAllows) return { label: 'Enable sound', rings: false };
  return { label: 'Mute', rings: true };
}

export const waitingText = (minutes: number): string =>
  minutes < 1 ? 'just now' : minutes === 1 ? 'waiting 1 minute' : `waiting ${minutes} minutes`;
