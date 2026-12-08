import { useEffect, useRef, useState } from 'react';
import { Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import SearchField from '../../components/SearchField';
import { useAuth } from '../../auth/AuthContext';
import { isAboveSales } from '../../auth/roleAccess';
import { useDebounced } from '../../hooks/useDebounced';
import { answersSearch, carrySearch, readSearch, searchHelp, searchOn, searchPageFrom, withParams, type MgmtSearch } from './mgmtSearch';

/** The search that is on, for the page under the nav; and a way to change the address beside it. */
export function useMgmtSearch() {
  const [sp, setSp] = useSearchParams();
  const search = readSearch(sp);
  /** `replace`: a filter is not a step Back should walk through. */
  const set = (change: Record<string, string | null | undefined>) => setSp(withParams(sp, change), { replace: true });
  return { sp, search, on: searchOn(search), set, clear: () => set({ q: null, from: null, to: null }) };
}

/**
 * The box and the two dates of every Management page. A page that shows a list is narrowed as you
 * type; the page of one task or meeting has nothing to narrow, so there Enter (or Search) takes the
 * search to Home. `onTyped` keeps the nav buttons carrying what is in the box right now.
 */
export default function MgmtSearchBar({ onTyped }: { onTyped: (s: MgmtSearch) => void }) {
  const loc = useLocation();
  const nav = useNavigate();
  const { user } = useAuth();
  const { sp, search, set, clear } = useMgmtSearch();
  const here = answersSearch(loc.pathname);
  const hasHome = isAboveSales(user);
  const help = searchHelp(here ? loc.pathname : searchPageFrom(loc.pathname, hasHome), sp.get('filter') === 'sellers');

  const [text, setText] = useState(search.q);
  // the dates of a page that is not a list wait here until Search is pressed
  const [dates, setDates] = useState({ from: search.from, to: search.to });
  const sent = useRef(search.q);
  useEffect(() => { // the address changed by something else: a Clear button, Back
    if (search.q !== sent.current) { sent.current = search.q; setText(search.q); }
  }, [search.q]);
  useEffect(() => { setDates({ from: search.from, to: search.to }); }, [search.from, search.to]);

  const send = (q: string) => {
    if (q === sent.current) return;
    sent.current = q;
    set({ q });
  };
  const settled = useDebounced(text.trim(), 350);
  useEffect(() => { if (here && settled === text.trim()) send(settled); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft: MgmtSearch = { q: text.trim(), ...dates };
  useEffect(() => { onTyped(draft); }, [draft.q, draft.from, draft.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const setDate = (change: Partial<{ from: string; to: string }>) => {
    const next = { ...dates, ...change };
    // a range the wrong way round finds nothing and does not say why: the other end follows
    if (next.from && next.to && next.from > next.to) { if (change.from) next.to = next.from; else next.from = next.to; }
    setDates(next);
    if (here) set(next);
  };
  const on = searchOn(draft);
  const everywhere = here && hasHome && loc.pathname.replace(/\/+$/, '') !== '/management';

  return (
    <Paper component="form" role="search" aria-label="Search Management" sx={{ p: 2, mb: 2, borderRadius: 2 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (here) send(text.trim());
        else if (on) nav(carrySearch(searchPageFrom(loc.pathname, hasHome), draft));
      }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0, '& .MuiTextField-root': { width: '100%', minWidth: 0 }, '& input': { fontSize: 18 } }}>
          <SearchField value={text} onChange={setText} placeholder={help.box} size="medium" />
        </Box>
        <Stack direction="row" spacing={1}>
          {(['from', 'to'] as const).map((k) => (
            <TextField key={k} type="date" label={k === 'from' ? 'From' : 'To'} value={dates[k]} InputLabelProps={{ shrink: true }}
              inputProps={{ 'aria-label': k === 'from' ? 'From date' : 'To date', ...(k === 'from' ? { max: dates.to || undefined } : { min: dates.from || undefined }) }}
              onChange={(e) => setDate({ [k]: e.target.value })}
              sx={{ flex: 1, minWidth: { xs: 0, md: 165 }, '& input': { fontSize: { xs: 15, sm: 17 } } }} />
          ))}
        </Stack>
        {!here && <Button type="submit" variant="contained" disabled={!on} sx={{ minHeight: 52, px: 3, fontSize: 17, fontWeight: 700, textTransform: 'none' }}>Search</Button>}
      </Stack>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }}>
        <Typography variant="body2" color="text.secondary">{help.dates}</Typography>
        {on && <Button size="small" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => { setText(''); setDates({ from: '', to: '' }); sent.current = ''; if (here) clear(); }}>Clear the search</Button>}
        {on && everywhere && (
          <Button size="small" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => nav(carrySearch('/management', draft))}>Search all of Management</Button>
        )}
      </Stack>
    </Paper>
  );
}
