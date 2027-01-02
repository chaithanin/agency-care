import { useEffect, useMemo, useState } from 'react';
import { usePageState } from '../hooks/usePageState';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import {
  Autocomplete, Box, Button, Chip, Divider, Drawer, IconButton, LinearProgress, Link as MuiLink, Stack, Tab, Tabs, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import { ToMeButton } from './ToMe';
import LoadError from './LoadError';
import StaffName from './StaffName';
import FeedDetailDialog from './FeedDetailDialog';
import {
  QUICK_RANGES, addDays, agoText, bangkokDateTime, bangkokTime, bangkokToday, dayText, historyParams, linkOf, orderedDays,
  pageEntityOf, pageKeyOf, pageNameOf, quickOf, quickRange, rangeText, timesText, visitMatches, type QuickRange, type VisitRow,
} from '../utils/activityHistory';

/**
 * Activities from any page.
 *
 * Owner, 2026-11-26: "in this page and every page in the program add activities history records".
 * Owner, 2026-11-30, on the Online Pipeline toolbar: "Please add here and in every page in the
 * system - history activities logs - the running list of all our staff activities/updates, what
 * activity they did last ... who edited information or added new information". The first version
 * was a bare clock icon in the top bar that he did not find, and on most pages it opened on "All
 * activity" because only ten paths were mapped.
 *
 * Owner, 2027-01-02, on the Content Planner: "Each page can see his activities, which user enters it
 * and which activities he did, so we can see our teams' activities and productivity, how often, times,
 * dates they enter it ... search box with keywords ... from dates to dates or some date ... if we click
 * on an activity it can open the activity and we can update it". So the window has two lists:
 *   - What they did - the audit log the server already keeps, with the sentence it writes for each
 *     entry (`describeAudit`); an entry opens with its details, comments and its record;
 *   - Who opened it - page visits (GET /page-visits): each person, how many times, on how many days,
 *     first and last time; a person opens on their days and times, and on what they did here.
 * Both by dates (a quick choice, or from and to - one day alone is that day), person and words.
 *
 * Two ways in, one window:
 *   - `PageHistoryButton` - a labelled "Activities" button in a page's own toolbar (icon only on a
 *     phone), on the main working pages;
 *   - `ActivityHistoryButton` - the top-bar button, on every page.
 * Both open on what the page is about (utils/activityHistory.ts maps every route), and on a
 * record's own page on that record alone.
 *
 * The audit log is for managers and administrators (`GET /audit-logs` is guarded to them, and it
 * carries IP addresses), and so are the visits; both buttons are shown to the same roles and
 * nobody's access widens.
 */
const AUDIT_ROLES = ['manager', 'super_admin', 'admin'] as const;
const PAGE_SIZE = 30;

type Scope = 'record' | 'page' | 'all';
type Tab = 'actions' | 'visits';

interface LogRow {
  id: string; action: string; entity: string; entityId: string | null; description: string;
  actor: { id: string; name: string } | null; createdAt: string;
  /** For a deal: the board it is on, so "Open the record" goes there (GET /audit-logs). */
  pipeline?: 'online' | 'sales';
}
interface Person { id: string; name: string; former?: boolean }
interface Account { id: string; name: string; isActive?: boolean }
interface VisitList { from: string; to: string; scope: 'page' | 'all'; totals: { visits: number; people: number }; cut?: boolean; rows: VisitRow[] }
interface VisitDay { day: string; page?: string; visits: number; firstAt: string; lastAt: string }

/**
 * The window itself. Mounted by either button; reads the page it is opened on.
 *
 * Opening it is a step of the history, and so is an entry opened in it (owner, 2026-12-26: "if we
 * click click and then want to go back send us to the back page we been"): Back closes the top one,
 * and Back from a record opened out of it finds it open, searched as it was. `memo` keeps the two
 * buttons' windows apart; `onLeave` closes it where it is, for a link that is leaving anyway (stepping
 * back in the same click would undo the link).
 */
export function ActivityHistoryDrawer({ open, onClose, onLeave, memo = 'historyBar' }: {
  open: boolean; onClose: () => void; onLeave?: () => void; memo?: string;
}) {
  const leave = onLeave ?? onClose;
  const loc = useLocation();
  const page = pageEntityOf(loc.pathname);
  const pageKey = pageKeyOf(loc.pathname);
  const startScope: Scope = page?.record ? 'record' : page ? 'page' : 'all';
  const [tab, setTab] = usePageState<Tab>(`${memo}.tab`, 'actions');
  const [scope, setScope] = useState<Scope>(startScope);
  const [visitScope, setVisitScope] = useState<'page' | 'all'>('page');
  const [person, setPerson] = usePageState<Person | null>(`${memo}.person`, null);
  const [people, setPeople] = useState<Person[]>([]);
  const [text, setText] = usePageState(`${memo}.text`, '');
  const [search, setSearch] = useState(() => text.trim());
  // the days: both empty = any time; one alone = that day (owner: "from dates to dates or some date")
  const [fromDay, setFromDay] = usePageState(`${memo}.from`, '');
  const [toDay, setToDay] = usePageState(`${memo}.to`, '');
  const days = orderedDays(fromDay, toDay);
  const quick = quickOf(days.from, days.to);
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [total, setTotal] = useState(0);
  // the server could not carry every online deal and customer in one query: the oldest are left out
  const [scopeCut, setScopeCut] = useState(false);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [retry, setRetry] = useState(0);
  // the entry opened: what changed, its record, and a conversation with whoever did it
  const [opened, setOpened] = usePageState<LogRow | null>(`${memo}.opened`, null, { step: true });
  // page visits: the list, and one person's days when a row is opened
  const [visits, setVisits] = useState<VisitList | null>(null);
  const [visitErr, setVisitErr] = useState('');
  const [visitSort, setVisitSort] = usePageState<'latest' | 'most'>(`${memo}.visitSort`, 'latest');
  const [visitOf, setVisitOf] = usePageState<VisitRow | null>(`${memo}.visitOf`, null, { step: true });
  const [visitDays, setVisitDays] = useState<VisitDay[] | null>(null);

  // A new page opens on that page's own scope.
  useEffect(() => { setScope(startScope); setVisitScope('page'); }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // Typing settles before it asks the server.
  useEffect(() => {
    const t = setTimeout(() => setSearch(text.trim()), 400);
    return () => clearTimeout(t);
  }, [text]);
  /**
   * Names for the person filter - every account, those who have left included and marked so
   * (owner, 2026-12-08: a former colleague's work could not be picked). `/users/options` lists the
   * active only; `GET /users` lists all, and is open to the same roles as this window.
   */
  useEffect(() => {
    if (!open || people.length) return;
    api.get<Account[]>('/users')
      .then((r) => setPeople(peopleOf(Array.isArray(r.data) ? r.data : [])))
      .catch(() => {});
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const paramsAt = (offset: number) => historyParams({
    scope, page, limit: PAGE_SIZE, offset, userId: person?.id, search, from: days.from, to: days.to,
  });

  useEffect(() => {
    if (!open || tab !== 'actions') return;
    let alive = true;
    setRows(null); setError('');
    api.get<{ logs: LogRow[]; total: number; scopeCut?: boolean }>('/audit-logs', { params: paramsAt(0) })
      .then((r) => { if (alive) { setRows(r.data.logs ?? []); setTotal(r.data.total ?? 0); setScopeCut(!!r.data.scopeCut); } })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [open, tab, scope, loc.pathname, person?.id, search, days.from, days.to, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The next page, appended. Paged by offset, so a long history is never cut off silently. */
  const loadMore = () => {
    if (!rows) return;
    setLoadingMore(true);
    api.get<{ logs: LogRow[]; total: number }>('/audit-logs', { params: paramsAt(rows.length) })
      .then((r) => {
        const seen = new Set(rows.map((x) => x.id));
        setRows([...rows, ...(r.data.logs ?? []).filter((x) => !seen.has(x.id))]);
        setTotal(r.data.total ?? 0);
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoadingMore(false));
  };

  // "Any time" for visits is the year the server keeps a list for
  const visitFrom = days.from || addDays(bangkokToday(), -364);
  const visitTo = days.to || bangkokToday();
  const visitParams = (extra: Record<string, string> = {}) => ({
    scope: visitScope, page: pageKey, from: visitFrom, to: visitTo, ...(person?.id ? { userId: person.id } : {}), ...extra,
  });

  useEffect(() => {
    if (!open || tab !== 'visits') return;
    let alive = true;
    setVisits(null); setVisitErr('');
    api.get<VisitList>('/page-visits', { params: visitParams() })
      .then((r) => { if (alive) setVisits(r.data); })
      .catch((e) => { if (alive) setVisitErr(errMsg(e)); });
    return () => { alive = false; };
  }, [open, tab, visitScope, pageKey, person?.id, visitFrom, visitTo, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  // one person's days on this page (or, opened from All pages, on that page)
  useEffect(() => {
    if (!open || !visitOf) { setVisitDays(null); return; }
    let alive = true;
    setVisitDays(null);
    const onPage = visitOf.page ?? (visitScope === 'page' ? pageKey : undefined);
    api.get<{ days: VisitDay[] }>('/page-visits/days', {
      params: { ...visitParams({ userId: visitOf.person.id }), scope: onPage ? 'page' : 'all', ...(onPage ? { page: onPage } : {}) },
    })
      .then((r) => { if (alive) setVisitDays(r.data.days ?? []); })
      .catch((e) => { if (alive) { setVisitDays([]); setVisitErr(errMsg(e)); } });
    return () => { alive = false; };
  }, [open, visitOf?.person.id, visitOf?.page, visitFrom, visitTo]); // eslint-disable-line react-hooks/exhaustive-deps

  const shownVisits = useMemo(() => {
    const list = visitMatches(visits?.rows ?? [], text);
    return visitSort === 'most' ? [...list].sort((a, b) => b.visits - a.visits || (b.lastAt ?? '').localeCompare(a.lastAt ?? '')) : list;
  }, [visits, text, visitSort]);

  const chip = (key: Scope, label: string) => (
    <Chip key={key} size="small" label={label} onClick={() => setScope(key)}
      color={scope === key ? 'primary' : 'default'} variant={scope === key ? 'filled' : 'outlined'} />
  );
  const visitChip = (key: 'page' | 'all', label: string) => (
    <Chip key={key} size="small" label={label} onClick={() => setVisitScope(key)}
      color={visitScope === key ? 'primary' : 'default'} variant={visitScope === key ? 'filled' : 'outlined'} />
  );
  const pickQuick = (k: QuickRange) => { const r = quickRange(k); setFromDay(r.from); setToDay(r.to); };
  /** "What they did": the actions of this person, on this page's records (all of them from All pages). */
  const actionsOf = (r: VisitRow) => {
    setPerson({ id: r.person.id, name: r.person.name, ...(r.person.former ? { former: true } : {}) });
    setScope(visitScope === 'all' || r.page ? 'all' : startScope);
    setVisitOf(null);
    setTab('actions');
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 500 } } }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, pt: 1.5, pb: 0.5 }} gap={1}>
        <HistoryRoundedIcon color="primary" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={800} lineHeight={1.2}>Activities</Typography>
          <Typography variant="caption" color="text.secondary" noWrap component="p">
            {pageNameOf(pageKey)} · {rangeText(days.from, days.to)} · times in Bangkok
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton>
      </Stack>
      <Tabs value={tab} onChange={(_, v: Tab) => { setTab(v); setVisitOf(null); }} variant="fullWidth" aria-label="Activities lists"
        sx={{ minHeight: 40, px: 1, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 700 } }}>
        <Tab value="actions" label="What they did" icon={<EditNoteRoundedIcon fontSize="small" />} iconPosition="start" />
        <Tab value="visits" label="Who opened it" icon={<VisibilityRoundedIcon fontSize="small" />} iconPosition="start" />
      </Tabs>
      <Divider />
      <Stack direction="row" gap={0.75} sx={{ px: 2, pt: 1.25, pb: 1 }} flexWrap="wrap" alignItems="center">
        {tab === 'actions' ? (
          <>
            {page?.record && chip('record', 'This record')}
            {page && chip('page', page.label)}
            {chip('all', 'All activity')}
          </>
        ) : (
          <>
            {visitChip('page', 'This page')}
            {visitChip('all', 'All pages')}
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Button size="small" component={RouterLink} to="/audit" onClick={leave}>Full audit log</Button>
      </Stack>
      {/* the days: a quick choice, or from and to */}
      <Stack direction="row" gap={0.5} sx={{ px: 2, pb: 1 }} flexWrap="wrap" aria-label="Dates">
        {QUICK_RANGES.map((r) => (
          <Chip key={r.key} size="small" label={r.label} onClick={() => pickQuick(r.key)}
            color={quick === r.key ? 'primary' : 'default'} variant={quick === r.key ? 'filled' : 'outlined'} />
        ))}
      </Stack>
      <Stack direction="row" gap={1} sx={{ px: 2, pb: 1 }}>
        <TextField size="small" type="date" label="From" value={fromDay} onChange={(e) => setFromDay(e.target.value)}
          InputLabelProps={{ shrink: true }} inputProps={{ max: toDay || undefined }} sx={{ flex: 1, minWidth: 0 }} />
        <TextField size="small" type="date" label="To" value={toDay} onChange={(e) => setToDay(e.target.value)}
          InputLabelProps={{ shrink: true }} inputProps={{ min: fromDay || undefined }} sx={{ flex: 1, minWidth: 0 }} />
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} sx={{ px: 2, pb: 1.5 }}>
        <Autocomplete
          size="small" sx={{ flex: 1, minWidth: 0 }}
          options={people} value={person} onChange={(_, v) => setPerson(v)}
          getOptionLabel={(o) => (o.former ? `${o.name} (former)` : o.name)} isOptionEqualToValue={(a, b) => a.id === b.id}
          renderInput={(p) => <TextField {...p} label="Person" placeholder="Everyone" />}
        />
        <TextField
          size="small" sx={{ flex: 1, minWidth: 0 }} label="Search" value={text} onChange={(e) => setText(e.target.value)}
          placeholder={tab === 'actions' ? 'Customer, deal no., title or person' : 'Person or page'}
          InputProps={{ startAdornment: <SearchRoundedIcon fontSize="small" sx={{ mr: 0.5, color: 'text.secondary' }} /> }}
        />
      </Stack>
      <Divider />

      {tab === 'actions' && (
        <>
          {!rows && !error && <LinearProgress />}
          {error && <Box sx={{ p: 2 }}><LoadError what="the activities" error={error} compact onRetry={() => setRetry((n) => n + 1)} /></Box>}
          {rows && (
            <Box sx={{ overflowY: 'auto', px: 2, py: 1 }}>
              <Typography variant="caption" color="text.secondary">
                {rows.length ? `Newest first · showing ${rows.length.toLocaleString()} of ${total.toLocaleString()} · times in Bangkok` : ''}
              </Typography>
              {scopeCut && scope === 'page' && (
                <Typography variant="caption" color="warning.main" component="p">
                  Covers the most recently active online deals and customers; the oldest are not included here. Search by name to find one.
                </Typography>
              )}
              {!rows.length && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                  {days.from ? `Nothing recorded for ${rangeText(days.from, days.to)}.` : 'Nothing recorded yet.'}
                </Typography>
              )}
              {rows.map((r) => {
                const to = linkOf(r.entity, r.entityId, r.pipeline);
                // Owner, 2026-12-05: "if we can click and open the activities ... the activity open and
                // we can communicate with the persons about this activity". The whole entry opens it.
                return (
                  <Box key={r.id} role="button" tabIndex={0} aria-label={`Open: ${r.description}`}
                    onClick={() => setOpened(r)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpened(r); } }}
                    sx={{
                      py: 1.1, px: 1, mx: -1, borderBottom: '1px solid', borderColor: 'divider', cursor: 'pointer', borderRadius: 1,
                      '&:hover, &:focus-visible': { bgcolor: 'action.hover', outline: 'none' },
                    }}>
                    <Stack direction="row" alignItems="center" gap={1} mb={0.25}>
                      {r.actor ? <StaffName name={r.actor.name} userId={r.actor.id} bold /> : <Typography variant="body2" fontWeight={700}>System</Typography>}
                      <Box sx={{ flex: 1 }} />
                      <Tooltip title={bangkokDateTime(r.createdAt)}>
                        <Typography variant="caption" color="text.secondary" noWrap>{agoText(r.createdAt)}</Typography>
                      </Tooltip>
                    </Stack>
                    <Typography variant="body2">{r.description}</Typography>
                    <Stack direction="row" gap={0.75} alignItems="center" mt={0.25} flexWrap="wrap">
                      <Chip size="small" variant="outlined" label={r.entity.replace(/_/g, ' ')} sx={{ height: 18, fontSize: 10.5 }} />
                      <Typography variant="caption" color="text.secondary">{bangkokDateTime(r.createdAt)}</Typography>
                      {to && (
                        <MuiLink component={RouterLink} to={to} onClick={(e) => { e.stopPropagation(); leave(); }}
                          variant="caption" underline="hover">Open the record</MuiLink>
                      )}
                      <Typography variant="caption" color="primary.main" sx={{ ml: 'auto' }}>Details &amp; comments ›</Typography>
                    </Stack>
                  </Box>
                );
              })}
              {rows.length < total && (
                <Box sx={{ textAlign: 'center', py: 1.5 }}>
                  <Button size="small" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? 'Loading…' : `Load more (${(total - rows.length).toLocaleString()} older)`}
                  </Button>
                </Box>
              )}
            </Box>
          )}
        </>
      )}

      {tab === 'visits' && !visitOf && (
        <>
          {!visits && !visitErr && <LinearProgress />}
          {visitErr && <Box sx={{ p: 2 }}><LoadError what="who opened this page" error={visitErr} compact onRetry={() => setRetry((n) => n + 1)} /></Box>}
          {visits && (
            <Box sx={{ overflowY: 'auto', px: 2, py: 1 }}>
              <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                  {`${visits.totals.people.toLocaleString()} ${visits.totals.people === 1 ? 'person' : 'people'} · opened ${timesText(visits.totals.visits)} · ${rangeText(visitFrom, visitTo)}`}
                </Typography>
                <ToggleButtonGroup size="small" exclusive value={visitSort} onChange={(_, v) => v && setVisitSort(v)} aria-label="Order">
                  <ToggleButton value="latest" sx={{ py: 0.25, px: 1, textTransform: 'none', fontSize: 12 }}>Latest</ToggleButton>
                  <ToggleButton value="most" sx={{ py: 0.25, px: 1, textTransform: 'none', fontSize: 12 }}>Most visits</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
              {visits.cut && (
                <Typography variant="caption" color="warning.main" component="p">
                  The 500 most recent are shown; choose fewer days or a person to see the rest.
                </Typography>
              )}
              {!shownVisits.length && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                  {visits.rows.length ? 'Nobody matches the search.' : `Nobody opened ${visitScope === 'page' ? 'this page' : 'a page'} in ${rangeText(visitFrom, visitTo)}. Visits are counted from 2 January 2027.`}
                </Typography>
              )}
              {shownVisits.map((r) => (
                <Box key={`${r.person.id}|${r.page ?? ''}`} role="button" tabIndex={0} aria-label={`Open the visits of ${r.person.name}`}
                  onClick={() => setVisitOf(r)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setVisitOf(r); } }}
                  sx={{
                    py: 1.1, px: 1, mx: -1, borderBottom: '1px solid', borderColor: 'divider', cursor: 'pointer', borderRadius: 1,
                    '&:hover, &:focus-visible': { bgcolor: 'action.hover', outline: 'none' },
                  }}>
                  <Stack direction="row" alignItems="center" gap={1}>
                    <StaffName name={r.person.former ? `${r.person.name} (former)` : r.person.name} userId={r.person.id} photoUrl={r.person.photoUrl} size={32} bold />
                    <Box sx={{ flex: 1 }} />
                    <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                      <Typography fontWeight={800} lineHeight={1.1}>{r.visits.toLocaleString()}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.visits === 1 ? 'visit' : 'visits'}</Typography>
                    </Box>
                  </Stack>
                  {r.page && <Chip size="small" variant="outlined" label={pageNameOf(r.page)} sx={{ mt: 0.5, height: 20, fontSize: 11 }} />}
                  <Stack direction="row" gap={0.75} alignItems="center" mt={0.5} flexWrap="wrap">
                    <Typography variant="caption" color="text.secondary">
                      {`On ${r.days} ${r.days === 1 ? 'day' : 'days'}`}
                      {r.lastAt ? ` · last ${bangkokDateTime(r.lastAt)}` : ''}
                      {r.firstAt && r.days > 1 ? ` · first ${bangkokDateTime(r.firstAt)}` : ''}
                    </Typography>
                    {r.lastAt && <Chip size="small" label={agoText(r.lastAt)} sx={{ height: 18, fontSize: 10.5 }} />}
                    <Typography variant="caption" color="primary.main" sx={{ ml: 'auto' }}>Days &amp; times ›</Typography>
                  </Stack>
                </Box>
              ))}
            </Box>
          )}
        </>
      )}

      {tab === 'visits' && visitOf && (
        <Box sx={{ overflowY: 'auto', px: 2, py: 1 }}>
          <Button size="small" startIcon={<ArrowBackRoundedIcon />} onClick={() => setVisitOf(null)} sx={{ textTransform: 'none', mb: 1 }}>
            Who opened it
          </Button>
          <StaffName name={visitOf.person.name} userId={visitOf.person.id} photoUrl={visitOf.person.photoUrl} size={44} bold
            sub={`${visitOf.page ? pageNameOf(visitOf.page) : visitScope === 'page' ? pageNameOf(pageKey) : 'All pages'} · ${rangeText(visitFrom, visitTo)}`} />
          <Typography variant="body2" sx={{ mt: 1 }}>
            {`Opened ${timesText(visitOf.visits)} on ${visitOf.days} ${visitOf.days === 1 ? 'day' : 'days'}.`}
          </Typography>
          <Button variant="outlined" size="small" startIcon={<EditNoteRoundedIcon />} onClick={() => actionsOf(visitOf)}
            sx={{ textTransform: 'none', fontWeight: 700, my: 1.25 }}>
            What {visitOf.person.name.split(' ')[0]} did
          </Button>
          <Divider />
          {!visitDays && <LinearProgress sx={{ mt: 1 }} />}
          {visitDays && !visitDays.length && <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>No visits in these days.</Typography>}
          {visitDays?.map((d) => (
            <Stack key={`${d.day}|${d.page ?? ''}`} direction="row" alignItems="center" gap={1} sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Box sx={{ minWidth: 92 }}>
                <Typography variant="body2" fontWeight={700}>{dayText(d.day)}</Typography>
                {d.page && <Typography variant="caption" color="text.secondary" noWrap component="p">{pageNameOf(d.page)}</Typography>}
              </Box>
              <Typography variant="body2" sx={{ flex: 1 }}>
                {d.visits === 1 ? `at ${bangkokTime(d.firstAt)}` : `${bangkokTime(d.firstAt)} – ${bangkokTime(d.lastAt)}`}
              </Typography>
              <Chip size="small" label={timesText(d.visits)} color={d.visits >= 5 ? 'primary' : 'default'} variant={d.visits >= 5 ? 'filled' : 'outlined'} />
            </Stack>
          ))}
        </Box>
      )}

      {/* above the window; closing it leaves the window where it was */}
      <FeedDetailDialog
        feedId={opened ? `au-${opened.id}` : null}
        fallbackLink={opened ? linkOf(opened.entity, opened.entityId, opened.pipeline) : null}
        onClose={() => setOpened(null)}
      />
    </Drawer>
  );
}

/** The person picker's list: by name, those still here first, then those who have left. */
function peopleOf(accounts: Account[]): Person[] {
  return accounts
    .filter((a) => a.id && a.name)
    .map((a) => ({ id: a.id, name: a.name, former: a.isActive === false }))
    .sort((a, b) => Number(!!a.former) - Number(!!b.former) || a.name.localeCompare(b.name));
}

/**
 * The page bar's buttons: To me, then the labelled "Activities" button (icon only on a phone). It
 * knows the page's record type from the route, so a page adds `<PageHistoryButton />` and nothing
 * else. To me is for everybody (owner, 2027-01-02: "a button beside the Activities clock"); Activities
 * stays with the roles that read the audit log.
 */
export function PageHistoryButton() {
  // one item in the page's row, whatever holds it, with a little room between the two
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
      <ToMeButton inBar />
      <PageActivitiesButton />
    </Box>
  );
}

function PageActivitiesButton() {
  const { user } = useAuth();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [open, setOpen, setOpenHere] = usePageState('historyPage.open', false, { step: true });
  if (!can(user, AUDIT_ROLES)) return null;
  return (
    <>
      {narrow ? (
        <Tooltip title="Activities - who opened this page and what they did">
          <IconButton aria-label="Activities" onClick={() => setOpen(true)}
            sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, flexShrink: 0 }}>
            <HistoryRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      ) : (
        <Tooltip title="Who opened this page and what they did, newest first">
          <Button variant="outlined" size="small" startIcon={<HistoryRoundedIcon />} onClick={() => setOpen(true)}
            sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
            Activities
          </Button>
        </Tooltip>
      )}
      <ActivityHistoryDrawer memo="historyPage" open={open} onClose={() => setOpen(false)} onLeave={() => setOpenHere(false)} />
    </>
  );
}

/** The top-bar button: the same window, on every page; labelled where there is room. */
export default function ActivityHistoryButton() {
  const { user } = useAuth();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('lg'));
  const [open, setOpen, setOpenHere] = usePageState('historyBar.open', false, { step: true });
  if (!can(user, AUDIT_ROLES)) return null;
  return (
    <>
      <Tooltip title="Activities - who opened this page and what they did">
        {wide ? (
          <Button aria-label="Activities" onClick={() => setOpen(true)} startIcon={<HistoryRoundedIcon fontSize="small" />}
            sx={{ color: 'text.secondary', border: '1px solid', borderColor: 'divider', borderRadius: 2.5, px: 1.25, textTransform: 'none', fontWeight: 700 }}>
            Activities
          </Button>
        ) : (
          <IconButton aria-label="Activities" onClick={() => setOpen(true)}
            sx={{ color: 'text.secondary', border: '1px solid', borderColor: 'divider', borderRadius: 2.5, px: 1 }}>
            <HistoryRoundedIcon fontSize="small" />
          </IconButton>
        )}
      </Tooltip>
      <ActivityHistoryDrawer memo="historyBar" open={open} onClose={() => setOpen(false)} onLeave={() => setOpenHere(false)} />
    </>
  );
}
