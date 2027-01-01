import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { pageKeyOf } from '../utils/activityHistory';

/** A page stayed on this long is a visit; a redirect passing through is not. */
export const VISIT_AFTER_MS = 1500;
/** Coming back to the app after this long away counts as opening the page again. */
export const AWAY_AGAIN_MS = 10 * 60_000;

/**
 * Notes the page this person opens (owner, 2027-01-02: "which user enter it ... how often, times,
 * dates they enter it"). One small request per page opened; the server keeps a count per person,
 * page and day, and nothing of what is on the page. Tabs, filters and dialogs inside a page are not
 * visits - only another page is. Someone looking through another person's account is not counted.
 */
export function usePageVisit() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const uid = user?.id;
  const acting = !!user?.isImpersonated;

  useEffect(() => {
    if (!uid || acting) return undefined;
    const page = pageKeyOf(pathname);
    const send = () => { api.post('/page-visits', { page }).catch(() => undefined); };
    const first = window.setTimeout(send, VISIT_AFTER_MS);
    // back to the app after a while on the same page (the phone locked, another app): opened again
    let hiddenAt = 0;
    const onShow = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt >= AWAY_AGAIN_MS) send();
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onShow);
    return () => { window.clearTimeout(first); document.removeEventListener('visibilitychange', onShow); };
  }, [pathname, uid, acting]);
}
