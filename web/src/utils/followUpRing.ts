/** The calls of the ringing overlay (FollowUpRing.tsx). Pure; tested in api/test/web/follow-up-web.spec.ts. */

/** As the server sends it: `seconds` is what is left of the sound. */
export interface RingCall { id: string; label: string; who: string; time: string; date: string; seconds: number; link: string }
/** On the screen: when the sound ends, and when this device last heard of it. */
export interface ShownCall extends RingCall { soundUntil: number; heardAt: number }

/** The server's answer covers the last five minutes (RING.againMinutes), so only that long it can say "no longer". */
const SERVER_REMEMBERS_MS = 4.5 * 60_000;

export const showCall = (c: RingCall, now: number): ShownCall => ({ ...c, soundUntil: now + Math.max(0, c.seconds) * 1000, heardAt: now });

/** One more ring. The same follow-up ringing again takes its own place, it does not stack. */
export const addCall = (shown: ShownCall[], c: RingCall, now: number): ShownCall[] =>
  (shown.some((s) => s.id === c.id) ? shown.map((s) => (s.id === c.id ? showCall(c, now) : s)) : [...shown, showCall(c, now)]);

/**
 * The page woke up and asked what is ringing. New calls are added; one that this device heard a moment ago
 * and the server no longer has was answered on another device. An older one stays: nobody answered it.
 */
export function mergeCalls(shown: ShownCall[], server: RingCall[], now: number): ShownCall[] {
  const kept = shown.filter((s) => server.some((c) => c.id === s.id) || now - s.heardAt >= SERVER_REMEMBERS_MS);
  return server.reduce((list, c) => addCall(list, c, now), kept);
}

/** How long the sound still has to go on, for all the calls together. */
export const soundMsLeft = (shown: ShownCall[], now: number): number => Math.max(0, ...shown.map((s) => s.soundUntil - now));

export const LATER_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 10, label: '10 minutes' }, { minutes: 30, label: '30 minutes' }, { minutes: 60, label: '1 hour' },
];
