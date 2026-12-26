import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { backGoesBack, pathOf } from '../utils/pageState';
import { historyStepBehind, navStore } from '../utils/navMemory';

/**
 * An in-page "Back to agencies": the page you came from, as you left it.
 *
 * Those buttons used to open the list afresh (`navigate('/agencies')`). On 2026-12-24 they became
 * Back when the step behind was that list. On 2026-12-26 the owner found that an agency opened from
 * the Management Dashboard's records still went to the Agencies list - "take us to the new place" -
 * and asked: "if we click click and then want to go back send us to the back page we been". So now
 * (the rule is `backGoesBack` in utils/pageState.ts):
 *
 *   - this tab has a page of ours behind (the list, a report, a dashboard, a box of records) →
 *     it is Back, exactly as the browser's button, with the search, filters, open box, page and
 *     scroll position as they were;
 *   - it has none (opened from a LINE link, a new tab) or the step behind is a form → the list is
 *     opened, carrying the choices of the last visit to it in this tab, so it still comes up as
 *     it was last left.
 *
 *   const backToAgencies = useBackTo('/agencies');
 *   <IconButton onClick={backToAgencies}>…
 *
 * On a link (`component={RouterLink} to="/agencies" onClick={backToAgencies}`) a Ctrl-, Cmd-,
 * Shift- or middle-click still opens the list in a new tab or window, as a link should; on a plain
 * button it is an ordinary click.
 */
export interface BackClick {
  button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean;
  preventDefault?: () => void;
  currentTarget?: EventTarget | null;
}

export function useBackTo(to: string): (e?: BackClick) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback((e?: BackClick) => {
    // a new tab or window asked for on a link: the link does that itself
    const onLink = typeof HTMLAnchorElement !== 'undefined' && e?.currentTarget instanceof HTMLAnchorElement;
    if (e && onLink && ((e.button ?? 0) !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    e?.preventDefault?.();
    if (backGoesBack(historyStepBehind())) {
      navigate(-1);
      return;
    }
    const from = navStore.latestFor(pathOf(to), location.key);
    navigate(to, from ? { state: { restoreFrom: from } } : undefined);
  }, [navigate, location.key, to]);
}
