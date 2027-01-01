import { ReactNode, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, ButtonBase, IconButton, Typography } from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import AddAnything from './AddAnything';
import { useInBar } from './inBar';
import { PageScopeProvider, ScopeLine } from './PageScope';

export { BAR_BELOW, useInBar } from './inBar';

/**
 * The bar of every page on a phone (owner, 2026-12-29, a phone screenshot of the Management
 * Dashboard's tab bar: "Please make this menu search in every page in the system for mobile version
 * ... searches topics related to each page section easily to find data correct when searching"; and
 * "Add an option to add any activity or task or request from the bar easily"). Below `md`: a phone, a
 * folding phone open, a small tablet held upright. On a computer every page keeps its own layout and
 * there is no bar.
 *
 * At the BOTTOM of the screen (owner, 2026-12-30, a phone screenshot of Home with the bar boxed and an
 * arrow down to the bottom: "Please move the bar down is more good and user friendly"), where a thumb
 * reaches it, above the phone's own buttons (`env(safe-area-inset-bottom)`), and always on screen. The
 * page's tabs stay at the TOP, in a strip that stays there while the page scrolls: they say which part
 * of the page this is, as a page's tabs do everywhere else.
 *
 * In the bar: the menu (☰, owner 2026-12-29, a phone screenshot of the top bar's ☰ circled: "Please add
 * this to the ... new menu version we added to our mobile version" - it scrolled away with the top bar),
 * Back (←, owner 2026-12-30, the top bar's Back circled: "Please add this small button to the menu bar"
 * - the same Back, to the page you came from), what the page puts there with `InPageBar` (its search,
 * its dates and filters), and + Add. A page with no search of its own there has the search of the whole
 * system (the top bar's Search, Ctrl+K) in its place, so every page can be searched from the bar.
 * Over them, while a choice is on, the Dates and Seller every page shows (`ScopeLine`, PageScope.tsx):
 * chosen in the + Add sheet's header, cleared with their x.
 *
 * Heights, 0px on a computer: `--page-bar-h` is the tabs strip at the top (anything else a page keeps
 * at the top while it scrolls sits under it, `top: 'var(--page-bar-h, 0px)'`), `--page-bar-bottom-h`
 * the bar at the bottom (the page ends above it, and whatever else sits at the bottom of the screen -
 * a selection bar, a button, a snackbar, the chat windows - sits on it, `bottom: calc(… + var(--page-bar-bottom-h, 0px))`).
 */
interface Slot {
  /** in the bar at the bottom, beside + Add: a search, a dates-and-filters button */
  row: HTMLElement | null;
  /** the strip at the top, the whole width: tabs */
  below: HTMLElement | null;
  setRow: (el: HTMLElement | null) => void;
  setBelow: (el: HTMLElement | null) => void;
  /** how many searches of its own the page has put there */
  searches: number;
  claim: (search: boolean) => () => void;
}
const SlotContext = createContext<Slot | null>(null);

/** Around the page (Layout): where the bar is, and whether the page has put a search of its own in it. */
export function PageBarProvider({ children }: { children: ReactNode }) {
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [below, setBelow] = useState<HTMLElement | null>(null);
  const [searches, setSearches] = useState(0);
  const claim = useCallback((search: boolean) => {
    if (!search) return () => undefined;
    setSearches((n) => n + 1);
    return () => setSearches((n) => n - 1);
  }, []);
  const value = useMemo(() => ({ row, below, setRow, setBelow, searches, claim }), [row, below, searches, claim]);
  return <SlotContext.Provider value={value}><PageScopeProvider>{children}</PageScopeProvider></SlotContext.Provider>;
}

/** Keeps `name` on the page at the height of `el` while it is there, and 0px when it is not. */
function useHeightVar(el: HTMLElement | null, name: string, on: boolean) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!on || !el) { root.style.setProperty(name, '0px'); return undefined; }
    const put = () => root.style.setProperty(name, `${Math.round(el.getBoundingClientRect().height)}px`);
    put();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(put);
    watch?.observe(el);
    return () => { watch?.disconnect(); root.style.setProperty(name, '0px'); };
  }, [el, name, on]);
}

/**
 * The bar itself, first in the page (Layout): the tabs strip where it stands, the bar fixed at the
 * bottom. `onBack` is the top bar's Back (`backAvailable` says whether there is a page of ours behind).
 */
export function PageBar({ onSearch, onMenu, onBack, backAvailable, menuPaths }: {
  onSearch: () => void; onMenu: () => void; onBack: () => void; backAvailable: boolean; menuPaths: ReadonlySet<string>;
}) {
  const slot = useContext(SlotContext);
  const inBar = useInBar();
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  useHeightVar(bar, '--page-bar-bottom-h', inBar);
  useHeightVar(strip, '--page-bar-h', inBar);
  const setBelow = slot?.setBelow;
  const belowRef = useCallback((el: HTMLDivElement | null) => { setStrip(el); setBelow?.(el); }, [setBelow]);
  if (!inBar || !slot) return null;
  const ownSearch = slot.searches > 0;
  const round = { flexShrink: 0, width: 40, height: 40, border: 1, borderColor: 'divider', bgcolor: 'background.paper', color: 'text.primary' } as const;
  return (
    <>
      {/* the page's tabs, at the top while the page scrolls; nothing when it has none */}
      <Box ref={belowRef} translate="no" className="notranslate" aria-label="This page's tabs"
        sx={{
          position: 'sticky', top: 0, zIndex: (t) => t.zIndex.appBar - 1, bgcolor: 'background.default',
          mx: -2, px: 1, py: 0.75, mb: 1.5, borderBottom: 1, borderColor: 'divider', minWidth: 0,
          '&:empty': { display: 'none' },
        }} />
      {/* the whole bar is controls (search, dates, filters, + Add): out of page translation, see theme/noTranslate.ts */}
      <Box ref={setBar} role="toolbar" aria-label="Search, filters and add" translate="no" className="notranslate"
        sx={{
          position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: (t) => t.zIndex.appBar - 1, bgcolor: 'background.default',
          px: 1, pt: 0.75, pb: 'calc(6px + env(safe-area-inset-bottom, 0px))', borderTop: 1, borderColor: 'divider',
          boxShadow: '0 -4px 16px rgba(0, 0, 0, 0.06)',
          display: 'flex', flexDirection: 'column', gap: 0.75,
        }}>
        <ScopeLine />
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          <IconButton aria-label="Open navigation menu" onClick={onMenu} sx={round}>
            <MenuRoundedIcon />
          </IconButton>
          <IconButton aria-label="Back to the previous page" disabled={!backAvailable} onClick={onBack} sx={round}>
            <ArrowBackRoundedIcon />
          </IconButton>
          {!ownSearch && (
            // keeps "Search…" readable on a 360px phone beside ☰, Back and + Add: a page's own Filters
            // button beside it is the one that shortens, with "…"
            <ButtonBase onClick={onSearch} aria-label="Search the whole system"
              sx={{
                flex: 1, minWidth: 96, minHeight: 40, px: 1.5, gap: 1, justifyContent: 'flex-start', borderRadius: 999,
                border: 1, borderColor: 'divider', bgcolor: 'background.paper', color: 'text.secondary',
              }}>
              <SearchRoundedIcon fontSize="small" />
              <Typography noWrap sx={{ fontSize: 15 }}>Search…</Typography>
            </ButtonBase>
          )}
          <Box ref={slot.setRow} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0, flex: ownSearch ? 1 : '0 1 auto', '&:empty': { display: 'none' } }} />
          <AddAnything menuPaths={menuPaths} />
        </Box>
      </Box>
    </>
  );
}

/**
 * A part of the page that goes in the bar on a phone. Beside + Add by default: the page's search
 * (`search`: the bar's search of the whole system then makes way for it) or its dates-and-filters
 * button; `below`, the whole width of the strip at the top: its tabs. Nothing on a computer, and nothing outside
 * Layout: the page draws its own there (`useHasPageBar` says which).
 */
export function InPageBar({ children, below = false, search = false }: { children: ReactNode; below?: boolean; search?: boolean }) {
  const slot = useContext(SlotContext);
  const inBar = useInBar();
  const claim = slot?.claim;
  useEffect(() => (inBar && claim ? claim(search) : undefined), [inBar, claim, search]);
  const el = below ? slot?.below : slot?.row;
  if (!inBar || !el) return null;
  return createPortal(children, el);
}

/** Is there a bar for this page to go in? (below md, inside Layout) */
export function useHasPageBar(): boolean {
  const slot = useContext(SlotContext);
  return useInBar() && !!slot;
}

/**
 * Keeps the chosen tab of a row of tabs in sight. MUI scrolls it into view as it comes, but in the bar
 * its arrows come a moment later and take the room back: the chosen tab ended just past the edge
 * (Sales, on a phone). This puts it back whenever the tab or the row's width changes.
 */
export function useTabInView(value: unknown): (el: HTMLElement | null) => void {
  // the row comes into the bar a moment after the page: its element, not a ref, says when it is there
  const [box, setBox] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const scroller = box?.querySelector<HTMLElement>('.MuiTabs-scroller');
    if (!scroller) return undefined;
    const show = () => {
      const tab = scroller.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!tab) return;
      const s = scroller.getBoundingClientRect(); const t = tab.getBoundingClientRect();
      if (t.right > s.right) scroller.scrollLeft += t.right - s.right + 8;
      else if (t.left < s.left) scroller.scrollLeft -= s.left - t.left + 8;
    };
    show();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(show);
    watch?.observe(scroller);
    return () => watch?.disconnect();
  }, [box, value]);
  return setBox;
}
