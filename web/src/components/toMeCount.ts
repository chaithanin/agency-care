import { useSyncExternalStore } from 'react';

/**
 * The To me red count, shared by the bell's To me tab and every To me button (owner, 2027-01-02:
 * "Both", with the same red count).
 *
 * Nothing here asks the server. The bell already asks for its unread count every 60 seconds and on
 * each live notice, and that answer carries the To me count too (`toMe`), so a page with two To me
 * buttons still makes no request of its own — the poller tests count exactly two pollers, and the
 * refused-poll history in poller-credentials.spec.ts is why a third is not added. Opening the list
 * puts in the fresh count it read.
 */
let count = 0;
let waiting = 0;
const listeners = new Set<() => void>();

const tell = () => listeners.forEach((l) => l());

export function setToMeCount(next: { toMe?: number | null; waiting?: number | null }) {
  const c = Math.max(0, next.toMe ?? count);
  const w = Math.max(0, next.waiting ?? waiting);
  if (c === count && w === waiting) return;
  count = c;
  waiting = w;
  tell();
}

/** One note opened: one less red, at once, before the next count comes in. */
export function oneLessToMe() {
  if (count > 0) { count -= 1; tell(); }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Everything red in To me: what waits for you and the notes not opened yet. */
export function useToMeCount(): number {
  return useSyncExternalStore(subscribe, () => count);
}

/** Approvals and requests waiting for you now: red in the bell until they are decided or answered. */
export function useWaitingCount(): number {
  return useSyncExternalStore(subscribe, () => waiting);
}
