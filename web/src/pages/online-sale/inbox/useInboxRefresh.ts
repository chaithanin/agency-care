import { useEffect, useRef } from 'react';
import { useRealtime } from '../../../realtime/realtime';

/** The open page asks again this often: a message can reach another copy of the server than ours. */
export const REFRESH_MS = 30_000;

/** Call `refresh` when something in the Inbox changes, and every 30 seconds while the page is in view. */
export function useInboxRefresh(refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useRealtime('inbox', () => latest.current());
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') latest.current(); }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, []);
}
