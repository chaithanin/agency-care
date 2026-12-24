import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { pathOf } from '../utils/pageState';
import { historyStepBehind, navStore } from '../utils/navMemory';

/**
 * An in-page "Back to agencies" that returns to the list as it was left.
 *
 * Those buttons used to open the list afresh (`navigate('/agencies')`): a new step of the history,
 * with every search and filter at its default — not what the browser's Back does, which is to
 * return to the list as it was. Now (owner, 2026-12-24: "internal Back buttons and browser
 * Back/Forward buttons should behave consistently"):
 *
 *   - the step behind is that list → it is Back, exactly as the browser's button, with the
 *     search, filters, page and scroll position as they were;
 *   - it is not (the record was opened from a link, a notification, another page) → the list is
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
    const target = pathOf(to);
    const behind = historyStepBehind();
    if (behind && behind.p === target) {
      navigate(-1);
      return;
    }
    const from = navStore.latestFor(target, location.key);
    navigate(to, from ? { state: { restoreFrom: from } } : undefined);
  }, [navigate, location.key, to]);
}
