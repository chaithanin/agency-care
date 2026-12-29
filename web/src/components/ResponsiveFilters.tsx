import { ReactNode, useState } from 'react';
import { Badge, Box, Button, Drawer, IconButton, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { InPageBar, useHasPageBar } from './pageBar/PageBar';

/**
 * Filters that survive small screens (UX-012). On md and up the children render in place
 * (wrap your existing sidebar/filter box). Below md they move into a bottom sheet opened by a
 * "Filters" button that shows how many filters are active — so filtering is never lost on mobile.
 *
 * That button is in the page bar (pageBar/PageBar.tsx), which stays at the top while the page scrolls
 * (owner, 2026-12-29: the search and the filters of every page at hand on a phone). `summary` says on
 * it what is chosen, e.g. the dates; `inBar={false}` keeps it in the page, for a second set of filters.
 *
 *   <ResponsiveFilters activeCount={countActive(search, from, to, sellers)}>
 *     …the same filter controls as before…
 *   </ResponsiveFilters>
 */

/**
 * How many of these filters are actually set.
 *
 * Callers were writing `[a, b, c].filter(Boolean).length`, which is right until one of the values
 * is a list. An empty array is TRUTHY in JavaScript, so a multi-select with nothing picked counted
 * as a filter: the Appointments list showed a badge of 1 on a page with no filters applied, and
 * pressing "Clear all" — which sets that state back to `[]` — left the badge at 1. Two call sites
 * in that one file disagreed about it, one guarding with `.length ? 'x' : ''` and one not.
 *
 * So the rule lives here instead of in each caller: empty is empty, whatever shape it arrives in.
 * A `0` counts as not set, which is what every filter in this application means by it — none of
 * them treat zero as a value to filter on.
 */
export function countActive(...values: unknown[]): number {
  return values.filter((v) => {
    if (v == null || v === false || v === '' || v === 0) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (v instanceof Set || v instanceof Map) return v.size > 0;
    return true;
  }).length;
}
export default function ResponsiveFilters({ children, activeCount = 0, onClear, title = 'Filters', summary, inBar = true }: {
  children: ReactNode;
  activeCount?: number;
  /** Optional "Clear all" inside the sheet. */
  onClear?: () => void;
  title?: string;
  /** What the button says in the page bar instead of the title, e.g. the dates chosen. */
  summary?: string;
  /** In the page bar on a phone (the default), or in the page where it is. */
  inBar?: boolean;
}) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const hasBar = useHasPageBar();
  const [open, setOpen] = useState(false);

  if (!mobile) return <>{children}</>;
  const barred = inBar && hasBar;

  return (
    <>
      {barred ? (
        <InPageBar>
          <Button variant="outlined" onClick={() => setOpen(true)} aria-haspopup="dialog"
            aria-label={`${title}${summary ? `: ${summary}` : ''}${activeCount ? `, ${activeCount} on` : ''}`}
            startIcon={<Badge color="primary" badgeContent={activeCount} invisible={!activeCount}><TuneRoundedIcon /></Badge>}
            sx={{ minHeight: 40, minWidth: 0, maxWidth: '100%', borderRadius: 999, textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', bgcolor: 'background.paper' }}>
            {summary || title}
          </Button>
        </InPageBar>
      ) : (
        <Button
          variant="outlined"
          size="small"
          onClick={() => setOpen(true)}
          startIcon={<Badge color="primary" badgeContent={activeCount} invisible={!activeCount}><TuneRoundedIcon /></Badge>}
          aria-haspopup="dialog"
          sx={{ alignSelf: 'flex-start' }}
        >
          {title}
        </Button>
      )}
      <Drawer
        anchor="bottom"
        open={open}
        onClose={() => setOpen(false)}
        PaperProps={{ sx: { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '85vh' } }}
      >
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{title}</Typography>
          {onClear && activeCount > 0 && <Button size="small" onClick={onClear}>Clear all</Button>}
          <IconButton aria-label="Close filters" onClick={() => setOpen(false)}><CloseRoundedIcon /></IconButton>
        </Stack>
        <Box sx={{ p: 2, overflowY: 'auto' }}>{children}</Box>
        <Box sx={{ p: 2, pt: 0 }}>
          <Button fullWidth variant="contained" onClick={() => setOpen(false)}>Show results</Button>
        </Box>
      </Drawer>
    </>
  );
}
