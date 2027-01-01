import { ReactNode, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, ButtonBase, IconButton, Typography, useMediaQuery, useTheme } from '@mui/material';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import AddAnything from './AddAnything';

/**
 * The bar at the top of every page on a phone (owner, 2026-12-29, a phone screenshot of the Management
 * Dashboard's tab bar: "Please make this menu search in every page in the system for mobile version
 * ... searches topics related to each page section easily to find data correct when searching"; and
 * "Add an option to add any activity or task or request from the bar easily"). It stays at the top
 * while the page scrolls, below `md`: a phone, a folding phone open, a small tablet held upright. On a
 * computer every page keeps its own layout and there is no bar.
 *
 * In it: the menu (☰, owner 2026-12-29, a phone screenshot of the top bar's ☰ circled: "Please add this
 * to the ... new menu version we added to our mobile version" - it scrolled away with the top bar), what
 * the page puts there with `InPageBar` (its search, its dates and filters, its tabs), and + Add. A page with no search of its own there has the search of the whole system (the top bar's
 * Search, Ctrl+K) in its place, so every page can be searched from the bar from the start.
 *
 * Its height is `--page-bar-h` on the page, 0px on a computer: anything else a page keeps at the top
 * while it scrolls sits under the bar, `top: 'var(--page-bar-h, 0px)'`, not behind it.
 */
interface Slot {
  /** beside + Add: a search, a dates-and-filters button */
  row: HTMLElement | null;
  /** under it, the whole width: tabs */
  below: HTMLElement | null;
  setRow: (el: HTMLElement | null) => void;
  setBelow: (el: HTMLElement | null) => void;
  /** how many searches of its own the page has put there */
  searches: number;
  claim: (search: boolean) => () => void;
}
const SlotContext = createContext<Slot | null>(null);

/** Below this the bar is there. The same as ResponsiveFilters' sheet. */
export const BAR_BELOW = 'md' as const;

export function useInBar(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down(BAR_BELOW));
}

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
  return <SlotContext.Provider value={value}>{children}</SlotContext.Provider>;
}

/** The bar itself, first in the page (Layout). */
export function PageBar({ onSearch, onMenu, menuPaths }: { onSearch: () => void; onMenu: () => void; menuPaths: ReadonlySet<string> }) {
  const slot = useContext(SlotContext);
  const inBar = useInBar();
  const box = useRef<HTMLDivElement | null>(null);
  // the bar's height for whatever else stays at the top of a page
  useLayoutEffect(() => {
    const root = document.documentElement;
    const b = box.current;
    if (!inBar || !b) { root.style.setProperty('--page-bar-h', '0px'); return undefined; }
    const put = () => root.style.setProperty('--page-bar-h', `${Math.round(b.getBoundingClientRect().height)}px`);
    put();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(put);
    watch?.observe(b);
    return () => { watch?.disconnect(); root.style.setProperty('--page-bar-h', '0px'); };
  }, [inBar]);
  if (!inBar || !slot) return null;
  const ownSearch = slot.searches > 0;
  return (
    // the whole bar is controls (search, dates, filters, + Add, tabs): out of page translation, see theme/noTranslate.ts
    <Box ref={box} role="toolbar" aria-label="Search, filters and add" translate="no" className="notranslate"
      sx={{
        position: 'sticky', top: 0, zIndex: (t) => t.zIndex.appBar - 1, bgcolor: 'background.default',
        mx: -2, px: 1, py: 0.75, mb: 1.5, borderBottom: 1, borderColor: 'divider',
        display: 'flex', flexDirection: 'column', gap: 0.75,
      }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <IconButton aria-label="Open navigation menu" onClick={onMenu}
          sx={{ flexShrink: 0, width: 40, height: 40, border: 1, borderColor: 'divider', bgcolor: 'background.paper', color: 'text.primary' }}>
          <MenuRoundedIcon />
        </IconButton>
        {!ownSearch && (
          <ButtonBase onClick={onSearch} aria-label="Search the whole system"
            sx={{
              flex: 1, minWidth: 0, minHeight: 40, px: 1.5, gap: 1, justifyContent: 'flex-start', borderRadius: 999,
              border: 1, borderColor: 'divider', bgcolor: 'background.paper', color: 'text.secondary',
            }}>
            <SearchRoundedIcon fontSize="small" />
            <Typography noWrap sx={{ fontSize: 15 }}>Search…</Typography>
          </ButtonBase>
        )}
        <Box ref={slot.setRow} sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: ownSearch ? 1 : '0 1 auto', '&:empty': { display: 'none' } }} />
        <AddAnything menuPaths={menuPaths} />
      </Box>
      <Box ref={slot.setBelow} sx={{ minWidth: 0, '&:empty': { display: 'none' } }} />
    </Box>
  );
}

/**
 * A part of the page that goes in the bar on a phone. Beside + Add by default: the page's search
 * (`search`: the bar's search of the whole system then makes way for it) or its dates-and-filters
 * button; `below`, the whole width under them: its tabs. Nothing on a computer, and nothing outside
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
