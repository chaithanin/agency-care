import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, InputAdornment, List, ListItemButton, ListItemText, Stack, TextField, Typography,
} from '@mui/material';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useStaffPhotos, type StaffPhotos } from '../../hooks/useStaffPhotos';
import { staffNameKey } from '../../utils/staffPhotos';
import { peopleMatching } from '../../utils/peopleFilter';
import { businessToday } from '../../utils/today';
import { PRESETS, presetRange } from '../dateRangePresets';
import StaffName from '../StaffName';
import { initialsOf } from '../PersonChip';
import { useInBar } from './inBar';
import {
  NO_SCOPE, datesLabel, datesOk, matchPerson, readScope, sameDates, samePerson, scopeKey, scopeOn,
  type PageScope, type ScopeDates, type ScopePerson,
} from './pageScope.rules';

/**
 * The Dates and Seller of the phone page bar (owner, 2026-12-30: two buttons in the + Add sheet's
 * header "to search from date to date that it will control the page you are at and ... search by user
 * seller"; "Same on every page", "Every page, in batches"). The rules are in pageScope.rules.ts.
 *
 * One choice for the whole app, kept on this phone per account. A page that has days or a seller of
 * its own connects them with `usePageScope`: the choice is put into the page's own filters as it opens
 * and whenever it changes, so the page loads its data exactly as if they had been picked on it, and
 * its own filters show them. While a choice is on, changing it on the page changes the choice. The
 * bar (at the bottom of the screen) shows the choice over its search, with an x to clear it. Below `md` only: on a computer there
 * is no bar, `usePageScope` does nothing and every page keeps its own filters, as before.
 */
export type ScopePanel = 'menu' | 'dates' | 'seller';

interface ScopeCtx {
  scope: PageScope;
  setScope: (next: PageScope | ((s: PageScope) => PageScope)) => void;
  /** how many parts of the page on screen take the days / a seller */
  takes: { dates: number; seller: number };
  claim: (what: 'dates' | 'seller') => () => void;
  /** the + Add sheet, and which part of it is open: the line on the bar opens it at its part */
  panel: ScopePanel | null;
  setPanel: (p: ScopePanel | null) => void;
}
const ScopeContext = createContext<ScopeCtx | null>(null);

export function PageScopeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const key = scopeKey(user?.id);
  const [scope, setScopeState] = useState<PageScope>(() => readScope(key ? safeRead(key) : null));
  // another account signs in on this phone: its own choice, or none
  const keyWas = useRef(key);
  useEffect(() => {
    if (keyWas.current === key) return;
    keyWas.current = key;
    setScopeState(readScope(key ? safeRead(key) : null));
  }, [key]);
  const setScope = useCallback((next: PageScope | ((s: PageScope) => PageScope)) => {
    setScopeState((s) => {
      const v = typeof next === 'function' ? next(s) : next;
      if (key) safeWrite(key, scopeOn(v) ? JSON.stringify(v) : null);
      return v;
    });
  }, [key]);
  const [takes, setTakes] = useState({ dates: 0, seller: 0 });
  const claim = useCallback((what: 'dates' | 'seller') => {
    setTakes((t) => ({ ...t, [what]: t[what] + 1 }));
    return () => setTakes((t) => ({ ...t, [what]: t[what] - 1 }));
  }, []);
  const [panel, setPanel] = useState<ScopePanel | null>(null);
  const value = useMemo(() => ({ scope, setScope, takes, claim, panel, setPanel }), [scope, setScope, takes, claim, panel]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

function safeRead(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function safeWrite(key: string, v: string | null) {
  try { if (v === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, v); } catch { /* a private window: the choice lasts this visit */ }
}

export function usePageScopeContext(): ScopeCtx | null {
  return useContext(ScopeContext);
}

/** The page's own people filter, as `usePageScope` needs it. */
export interface ScopeSellerPart {
  /** who the page's filter can pick: the chosen seller is found among them by id, else by name */
  people?: readonly { id: string; name: string }[];
  /** the page's pick now: one id, several, or none (everyone) */
  current: string | readonly string[] | null;
  /** put a seller in the page's filter: the page's own id for them (or the chosen one's, when the
   * page has nobody of that name), or `null` for everyone */
  set: (id: string | null, who: ScopePerson | null) => void;
}

/**
 * Connects a page's own days and seller to the bar's choice (see the top of this file).
 *
 *   usePageScope({
 *     dates: { value: { from, to }, set: (d) => { setFrom(d.from); setTo(d.to); } },
 *     seller: { people: sellerOpts, current: seller || null, set: (id) => setSeller(id ?? '') },
 *   });
 *
 * Give only what the page has. Its days are always a range here; a page that keeps them apart sets
 * both in `set`.
 */
export function usePageScope(page: { dates?: { value: ScopeDates; set: (d: ScopeDates) => void }; seller?: ScopeSellerPart }) {
  const ctx = useContext(ScopeContext);
  const inBar = useInBar();
  const on = !!ctx && inBar;
  const latest = useRef(page);
  latest.current = page;
  const hasDates = !!page.dates;
  const hasSeller = !!page.seller;
  const claim = ctx?.claim;
  useEffect(() => (on && hasDates && claim ? claim('dates') : undefined), [on, hasDates, claim]);
  useEffect(() => (on && hasSeller && claim ? claim('seller') : undefined), [on, hasSeller, claim]);

  const sd = ctx?.scope.dates ?? null;
  const ss = ctx?.scope.seller ?? null;

  // the choice -> the page: as the page opens, and whenever the choice changes
  useEffect(() => {
    const d = latest.current.dates;
    if (!on || !d || !sd) return;
    if (!sameDates(d.value, sd)) d.set({ from: sd.from, to: sd.to });
  }, [on, sd?.from, sd?.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const peopleKey = (page.seller?.people ?? []).map((p) => p.id).join('|');
  const hadSeller = useRef(false);
  useEffect(() => {
    const s = latest.current.seller;
    if (!on || !s) return;
    if (!ss) {
      // "All sellers" was chosen: the page shows everyone again. Not as the page opens with no choice.
      if (hadSeller.current && idsOf(s.current).length) s.set(null, null);
      hadSeller.current = false;
      return;
    }
    hadSeller.current = true;
    const mine = matchPerson(s.people, ss);
    const target = mine?.id ?? ss.id;
    const now = idsOf(s.current);
    if (now.length === 1 && (now[0] === target || samePerson(personOf(s, now[0]), ss))) return;
    s.set(target, mine ? { id: mine.id, name: mine.name } : ss);
  }, [on, ss?.id, ss?.name, peopleKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // the page -> the choice: while days are chosen, days changed on the page are the new choice
  const dv = page.dates?.value;
  const dWas = useRef(dv ? `${dv.from}|${dv.to}` : '');
  useEffect(() => {
    const now = dv ? `${dv.from}|${dv.to}` : '';
    if (dWas.current === now) return;
    dWas.current = now;
    if (!on || !ctx || !dv || !ctx.scope.dates || !datesOk(dv) || sameDates(dv, ctx.scope.dates)) return;
    ctx.setScope((s) => ({ ...s, dates: { from: dv.from, to: dv.to } }));
  }, [dv?.from, dv?.to]); // eslint-disable-line react-hooks/exhaustive-deps

  // ... and a seller picked on the page (one, or everyone) is the new seller
  const cur = page.seller ? idsOf(page.seller.current).join('|') : '';
  const sWas = useRef(cur);
  useEffect(() => {
    if (sWas.current === cur) return;
    sWas.current = cur;
    const s = latest.current.seller;
    if (!on || !ctx || !s || !ctx.scope.seller) return;
    const ids = idsOf(s.current);
    if (ids.length > 1) return; // several people: the page's own pick, the choice stays
    if (!ids.length) { hadSeller.current = false; ctx.setScope((x) => ({ ...x, seller: null })); return; }
    const who = personOf(s, ids[0]);
    if (who && !samePerson(who, ctx.scope.seller)) ctx.setScope((x) => ({ ...x, seller: who }));
  }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps
}

const idsOf = (v: string | readonly string[] | null): string[] =>
  (v == null ? [] : typeof v === 'string' ? [v] : [...v]).filter(Boolean);

function personOf(s: ScopeSellerPart, id: string): ScopePerson | null {
  const p = s.people?.find((x) => x.id === id);
  return p ? { id: p.id, name: p.name } : null;
}

/** The face for the chosen seller: the id may be a login's or an employee's, the name says the rest. */
function faceOf(photos: StaffPhotos, who: ScopePerson): string | undefined {
  return photos.byUser[who.id] || photos.byEmployee[who.id] || photos.byName[staffNameKey(who.name)] || undefined;
}

/** Over the bar's search (the bar is at the bottom of the screen) while a choice is on: what it is, a press opens it, x clears it. */
export function ScopeLine() {
  const ctx = useContext(ScopeContext);
  const photos = useStaffPhotos();
  if (!ctx || !scopeOn(ctx.scope)) return null;
  const { scope, setScope, setPanel } = ctx;
  return (
    <Stack direction="row" gap={0.75} alignItems="center" aria-label="Shown on every page"
      sx={{ minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
      {scope.dates && (
        <Chip size="small" color="primary" variant="outlined" icon={<CalendarMonthRoundedIcon />}
          label={datesLabel(scope.dates, businessToday())} onClick={() => setPanel('dates')}
          onDelete={() => setScope((s) => ({ ...s, dates: null }))} sx={{ fontWeight: 700, flexShrink: 0 }}
          aria-label={`Dates on every page: ${datesLabel(scope.dates, businessToday())}. Press to change.`} />
      )}
      {scope.seller && (
        <Chip size="small" color="primary" variant="outlined"
          avatar={<Avatar src={faceOf(photos, scope.seller)}>{initialsOf(scope.seller.name)}</Avatar>}
          label={scope.seller.name} onClick={() => setPanel('seller')}
          onDelete={() => setScope((s) => ({ ...s, seller: null }))} sx={{ fontWeight: 700, flexShrink: 0, maxWidth: 220 }}
          aria-label={`Seller on every page: ${scope.seller.name}. Press to change.`} />
      )}
    </Stack>
  );
}

/** The two buttons in the + Add sheet's header. */
export function ScopeButtons() {
  const ctx = useContext(ScopeContext);
  if (!ctx) return null;
  const { scope, setPanel } = ctx;
  const btn = { minHeight: 36, borderRadius: 999, px: 1.25, textTransform: 'none', fontWeight: 700, fontSize: 14, maxWidth: 150, flexShrink: 1, minWidth: 0 } as const;
  return (
    <Stack direction="row" gap={0.75} sx={{ minWidth: 0 }}>
      <Button size="small" variant={scope.dates ? 'contained' : 'outlined'} startIcon={<CalendarMonthRoundedIcon />}
        onClick={() => setPanel('dates')} sx={btn} aria-label="Dates for every page">
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {scope.dates ? datesLabel(scope.dates, businessToday()) : 'Dates'}
        </Box>
      </Button>
      <Button size="small" variant={scope.seller ? 'contained' : 'outlined'} startIcon={<GroupsRoundedIcon />}
        onClick={() => setPanel('seller')} sx={btn} aria-label="Seller for every page">
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {scope.seller ? scope.seller.name : 'Seller'}
        </Box>
      </Button>
    </Stack>
  );
}

const NOTE = { fontSize: 14 } as const;

/** Dates, in the sheet: a preset is one press; From and To, then Show. */
export function ScopeDatesPanel({ onDone }: { onDone: () => void }) {
  const ctx = useContext(ScopeContext);
  const [d, setD] = useState<ScopeDates>(() => ctx?.scope.dates ?? presetRange('this_month'));
  if (!ctx) return null;
  const { scope, setScope, takes } = ctx;
  const pick = (v: ScopeDates) => { setScope((s) => ({ ...s, dates: v })); onDone(); };
  const backwards = !!d.from && !!d.to && d.from > d.to;
  return (
    <Stack gap={1.5} sx={{ p: 2, pt: 1.5 }}>
      <Typography color="text.secondary" sx={NOTE}>Every page with dates shows these days, until you clear them.</Typography>
      {!takes.dates && (
        <Alert severity="info" variant="outlined" sx={{ py: 0 }}>This page has no dates of its own. The pages that do will show these days.</Alert>
      )}
      <Stack direction="row" flexWrap="wrap" gap={0.75} role="group" aria-label="Quick dates">
        {PRESETS.map((p) => {
          const r = presetRange(p.key);
          const lit = sameDates(scope.dates, r);
          return (
            <Chip key={p.key} label={p.label} onClick={() => pick(r)} color={lit ? 'primary' : 'default'} variant={lit ? 'filled' : 'outlined'}
              sx={{ fontWeight: 700, minHeight: 36, borderRadius: 999 }} />
          );
        })}
      </Stack>
      <Stack direction="row" gap={1} alignItems="center">
        <TextField size="small" type="date" label="From" value={d.from} onChange={(e) => setD((x) => ({ ...x, from: e.target.value }))}
          InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'From date', max: d.to || undefined }} error={backwards} sx={{ flex: 1, minWidth: 0 }} />
        <TextField size="small" type="date" label="To" value={d.to} onChange={(e) => setD((x) => ({ ...x, to: e.target.value }))}
          InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'To date', min: d.from || undefined }} error={backwards} sx={{ flex: 1, minWidth: 0 }} />
      </Stack>
      {backwards && <Typography color="error" role="alert" sx={NOTE}>From is after To.</Typography>}
      <Stack direction="row" gap={1} justifyContent="flex-end">
        {scope.dates && (
          <Button onClick={() => { setScope((s) => ({ ...s, dates: null })); onDone(); }} sx={{ textTransform: 'none', fontWeight: 700 }}>
            Clear dates
          </Button>
        )}
        <Button variant="contained" disabled={!datesOk(d)} onClick={() => pick({ from: d.from, to: d.to })}
          sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 999, px: 2.5 }}>
          Show
        </Button>
      </Stack>
    </Stack>
  );
}

/** Seller, in the sheet: the sellers and closers this person may see, with their faces; one press. */
export function ScopeSellerPanel({ onDone }: { onDone: () => void }) {
  const ctx = useContext(ScopeContext);
  const [people, setPeople] = useState<ScopePerson[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    let live = true;
    api.get<ScopePerson[]>('/users/options', { params: { role: 'sales,closer', viewable: 'true' } })
      .then((r) => { if (live) setPeople(r.data ?? []); })
      .catch(() => { if (live) { setPeople([]); setError('The sellers could not be loaded. Try again in a moment.'); } });
    return () => { live = false; };
  }, []);
  const shown = useMemo(() => peopleMatching(people ?? [], q), [people, q]);
  if (!ctx) return null;
  const { scope, setScope, takes } = ctx;
  const pick = (who: ScopePerson | null) => { setScope((s) => ({ ...s, seller: who })); onDone(); };
  const row = { minHeight: 52, borderRadius: 2 };
  return (
    <Stack gap={1} sx={{ p: 2, pt: 1.5 }}>
      <Typography color="text.secondary" sx={NOTE}>Every page with a seller filter shows this seller, until you choose All sellers.</Typography>
      {!takes.seller && (
        <Alert severity="info" variant="outlined" sx={{ py: 0 }}>This page has no seller filter. The pages that do will show this seller.</Alert>
      )}
      <TextField size="small" placeholder="Search sellers" value={q} onChange={(e) => setQ(e.target.value)}
        inputProps={{ 'aria-label': 'Search sellers' }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
      {error && <Alert severity="warning">{error}</Alert>}
      <List disablePadding aria-label="Sellers">
        <ListItemButton sx={row} selected={!scope.seller} onClick={() => pick(null)}>
          <ListItemText primary="All sellers" primaryTypographyProps={{ fontWeight: 700 }} />
        </ListItemButton>
        {people === null && <Typography color="text.secondary" sx={{ ...NOTE, p: 1.5 }}>Loading the sellers…</Typography>}
        {people !== null && !shown.length && !error && (
          <Typography color="text.secondary" sx={{ ...NOTE, p: 1.5 }}>{q ? 'No seller has that name.' : 'No sellers to choose from.'}</Typography>
        )}
        {shown.map((p) => (
          <ListItemButton key={p.id} sx={row} selected={samePerson(scope.seller, p)} onClick={() => pick({ id: p.id, name: p.name })}>
            <StaffName name={p.name} userId={p.id} size={28} />
          </ListItemButton>
        ))}
      </List>
    </Stack>
  );
}

export { NO_SCOPE };
