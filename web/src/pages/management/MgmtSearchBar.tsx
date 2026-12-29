import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import SearchField from '../../components/SearchField';
import { useAuth } from '../../auth/AuthContext';
import { isAboveSales } from '../../auth/roleAccess';
import { useDebounced } from '../../hooks/useDebounced';
import {
  PICK_ROWS, answersPicks, answersSearch, carrySearch, picksOn, readSearch, searchHelp, searchOn, searchPageFrom, withParams,
  type MgmtSearch, type PickCounts,
} from './mgmtSearch';

/** The search that is on, for the page under the nav; and a way to change the address beside it. */
export function useMgmtSearch() {
  const [sp, setSp] = useSearchParams();
  const search = readSearch(sp);
  /** `replace`: a filter is not a step Back should walk through. */
  const set = (change: Record<string, string | null | undefined>) => setSp(withParams(sp, change), { replace: true });
  const searching = searchOn(search);
  return {
    sp, search,
    /** Words or dates: what Home shows the results of. */
    searching,
    /** Anything that narrows the page: words, dates, or a chip picked. */
    on: searching || picksOn(search),
    set, clear: () => set({ q: null, from: null, to: null, topic: null, kind: null }),
  };
}

/**
 * How many tasks each chip would show. The page under the nav has the rows and the bar has the chips,
 * so a page that renders the shared nav puts its counts around it: `<ChipCounts.Provider value={…}>`.
 * None: the chips show no number.
 */
export const ChipCounts = createContext<PickCounts | null>(null);

/**
 * The box and the two dates of every Management page. A page that shows a list is narrowed as you
 * type; the page of one task or meeting has nothing to narrow, so there Enter (or Search) takes the
 * search to Home. `onTyped` keeps the nav buttons carrying what is in the box right now.
 *
 * On the pages that list tasks, the two rows of chips under them (mgmtSearch.ts `PICK_ROWS`). They
 * narrow at once, and with the words and the dates. `counts`: the number beside each chip, when the
 * page renders the bar itself; under the shared nav they come from `ChipCounts`.
 */
export default function MgmtSearchBar({ onTyped, counts }: { onTyped: (s: MgmtSearch) => void; counts?: PickCounts | null }) {
  const loc = useLocation();
  const nav = useNavigate();
  const { user } = useAuth();
  const { sp, search, set, clear } = useMgmtSearch();
  const shared = useContext(ChipCounts);
  const numbers = counts ?? shared;
  const here = answersSearch(loc.pathname);
  const chips = answersPicks(loc.pathname);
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

  // the chips are in the address the moment they are pressed: the nav buttons carry them as they are
  const draft: MgmtSearch = { q: text.trim(), ...dates, ...(search.topic ? { topic: search.topic } : {}), ...(search.kind ? { kind: search.kind } : {}) };
  useEffect(() => { onTyped(draft); }, [draft.q, draft.from, draft.to, draft.topic, draft.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const setDate = (change: Partial<{ from: string; to: string }>) => {
    const next = { ...dates, ...change };
    // a range the wrong way round finds nothing and does not say why: the other end follows
    if (next.from && next.to && next.from > next.to) { if (change.from) next.to = next.from; else next.from = next.to; }
    setDates(next);
    if (here) set(next);
  };
  const on = searchOn(draft);
  const filtered = chips && picksOn(search);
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
        {(on || filtered) && (
          <Button size="small" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => { setText(''); setDates({ from: '', to: '' }); sent.current = ''; if (here) clear(); }}>
            {on && filtered ? 'Clear the search and filters' : on ? 'Clear the search' : 'Clear the filters'}
          </Button>
        )}
        {on && everywhere && (
          <Button size="small" sx={{ textTransform: 'none', fontWeight: 700 }} onClick={() => nav(carrySearch('/management', draft))}>Search all of Management</Button>
        )}
      </Stack>
      {chips && (
        <Stack spacing={1} sx={{ mt: 1.5, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
          {PICK_ROWS.map((row) => (
            <PickRow key={row.param} label={row.label} options={row.options} value={search[row.param] ?? ''} counts={numbers?.[row.param]}
              onPick={(v) => set({ [row.param]: v || null })} />
          ))}
        </Stack>
      )}
    </Paper>
  );
}

/**
 * One row of chips: All, then each option; the one picked is filled, and pressed again it is All. On a
 * phone the row is one line to swipe, as the menu above it is; on a wider screen it wraps.
 */
function PickRow({ label, options, value, counts, onPick }: {
  label: string; options: readonly { key: string; label: string }[]; value: string; counts?: Record<string, number>; onPick: (key: string) => void;
}) {
  const id = `mgmt-pick-${label.toLowerCase()}`;
  // On a phone the row is wider than the screen: the chip picked (by a press, or in the address when
  // the page opens) is slid into view, so it is never off to the side unseen. Only the row moves.
  const row = useRef<HTMLDivElement>(null);
  const counted = counts !== undefined;
  useEffect(() => {
    const box = row.current;
    const chip = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !chip) return;
    const b = box.getBoundingClientRect();
    const c = chip.getBoundingClientRect();
    if (c.right > b.right) box.scrollLeft += c.right - b.right + 16;
    else if (c.left < b.left) box.scrollLeft -= b.left - c.left + 16;
  }, [value, counted]);
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 1.5 }} alignItems={{ sm: 'center' }}>
      <Typography id={id} sx={{ fontSize: 16, fontWeight: 800, minWidth: { sm: 52 } }}>{label}</Typography>
      <Box ref={row} sx={{ flex: 1, minWidth: 0, overflowX: 'auto', pb: 0.5 }}>
        <Stack direction="row" spacing={1} useFlexGap role="group" aria-labelledby={id}
          sx={{ minWidth: { xs: 'max-content', md: 0 }, flexWrap: { xs: 'nowrap', md: 'wrap' } }}>
          {[{ key: '', label: 'All' }, ...options].map((o) => {
            const picked = value === o.key;
            const n = counts?.[o.key || 'all'];
            return (
              <Chip key={o.key || 'all'} clickable aria-pressed={picked} onClick={() => onPick(picked ? '' : o.key)}
                color={picked ? 'primary' : 'default'} variant={picked ? 'filled' : 'outlined'}
                aria-label={n === undefined ? o.label : `${o.label}: ${n} task${n === 1 ? '' : 's'}`}
                label={(
                  <>
                    {o.label}
                    {n !== undefined && <Box component="span" sx={{ ml: 0.75, fontWeight: 900, opacity: picked ? 1 : n ? 0.8 : 0.45 }}>{n}</Box>}
                  </>
                )}
                sx={{ fontSize: 16, fontWeight: 700, height: 40, px: 0.5 }} />
            );
          })}
        </Stack>
      </Box>
    </Stack>
  );
}
