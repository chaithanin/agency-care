import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePageState } from '../hooks/usePageState';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, Stack, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { api, errMsg } from '../api/client';
import { formatDate, formatMoney } from '../utils/format';
import { businessToday } from '../utils/today';
import { textMatches } from '../utils/textMatch';
import { CONTACT_WORDS, RECORD_LABELS, recordLink, type ActivityTag, type RecordKind, type RecordRow, type RecordsAnswer, type ScoreRow } from '../utils/agencyScores';
import {
  NO_DATES, ROLE_LABELS, dayWithin, entryLink, filterHistory, historyParams, readDates, type FromTo, type RecordHistory, type WorkRole,
} from '../utils/recordHistory';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { HistoryEntryRow } from './deal/DealHistory';
import FromToDates from './FromToDates';
import LoadError from './LoadError';
import { initialsOf } from './PersonChip';
import { CellNumber, RowsTable, num } from './reportBlocks';
import SearchField from './SearchField';
import { StaffNames } from './StaffName';

/**
 * What opens when a number on Agencies → Scores is pressed: the records it counted, for one agency or
 * for all of them; from a record, its own page, where it is updated and commented on; and the history
 * of the customer or the deal behind it, by seller and closer (owner, 2026-12-15).
 */

/** `row` null: a total at the top of the page, so every agency's records. */
export interface RecordsOf { row: ScoreRow | null; kind: RecordKind; label?: string }

const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export function RecordsDialog({ open, params, periodText, onClose }: {
  open: RecordsOf | null; params: Record<string, string>; periodText: string; onClose: () => void;
}) {
  const nav = useNavigate();
  const [answer, setAnswer] = useState<RecordsAnswer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Kept for Back and Forward (owner, 2026-12-26: "if we click click and then want to go back send us to
  // the back page we been"): a record opened from here and Back finds the list searched as it was; a
  // record's history is a step of its own, so Back returns from it to the list.
  const [query, setQuery] = usePageState('scoreRecords.q', '');
  const [dates, setDates] = usePageState<FromTo>('scoreRecords.dates', NO_DATES);
  const [history, setHistory, setHistoryHere] = usePageState<RecordRow | null>('scoreRecords.history', null, { step: true });
  // another number was pressed: its list starts unsearched. `forKey` is the list the search belongs to, so a
  // list that comes back with Back or Forward keeps its own.
  const openKey = open ? JSON.stringify([open.row?.id ?? null, open.kind, open.label ?? null]) : '';
  const [forKey, setForKey] = usePageState('scoreRecords.for', '');
  useEffect(() => {
    if (!openKey || openKey === forKey) return;
    setQuery(''); setDates(NO_DATES); setHistoryHere(null); setForKey(openKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  const range = readDates(dates, businessToday());
  // the dates chosen here are asked of the server, so they also reach records the list was too long to carry
  const paramsKey = JSON.stringify(range && range !== 'backwards' ? range : params);
  const ask = useCallback(() => {
    if (!open) return () => {};
    let alive = true;
    setAnswer(null); setError(''); setLoading(true);
    api.get<RecordsAnswer>('/agency-scores/records', { params: { agencyId: open.row?.id ?? 'all', kind: open.kind, ...JSON.parse(paramsKey) } })
      .then((r) => { if (alive) setAnswer(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, paramsKey]);
  useEffect(() => ask(), [ask]);

  const no = useMemo(() => new Map((answer?.rows ?? []).map((r, i) => [r, i + 1])), [answer]);
  const kind = open?.kind;
  const every = !open?.row;
  const basis = kind && answer ? answer.basis[kind] : '';
  const rows = answer?.rows ?? [];
  const sum = (k: 'units' | 'value') => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  const hasHistory = rows.some((r) => historyParams(r));
  const fields = (r: RecordRow) => [r.agency?.name, r.type, r.title, r.detail, r.outcome, r.date, ...r.who.map((p) => p.name)];
  const found = query.trim() ? rows.filter((r) => textMatches(fields(r), query)).length : rows.length;
  const days = range && range !== 'backwards' ? `${dates.from ? formatDate(range.from) : 'The first record'} – ${formatDate(range.to)}` : periodText;

  return (
    <Dialog open={!!open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {history ? (
          <>
            <Button size="small" startIcon={<ArrowBackRoundedIcon />} onClick={() => setHistory(null)} sx={{ ml: -0.75, mb: 0.5 }}>Back to the records</Button>
            <Box>History: {history.title}</Box>
          </>
        ) : (
          <>
            {open ? `${open.row?.name ?? 'All agencies'}: ${open.label ?? RECORD_LABELS[open.kind]}` : ''}
            <Typography variant="body2" color="text.secondary">
              {days}
              {answer ? ` · ${answer.truncated ? 'the newest ' : ''}${plural(rows.length, 'record')}${kind === 'units' ? `, ${plural(sum('units'), 'unit')}, ${formatMoney(sum('value'))} sales value` : ''}` : ''}
            </Typography>
          </>
        )}
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {history && <HistoryView key={history.id} of={history} />}
        {!history && (
          <>
            {basis && <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>What is counted: {basis}</Typography>}
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5, mb: 1.25 }}>
              <SearchField value={query} onChange={setQuery} placeholder="Search these records" width="min(320px, 100%)" />
              <FromToDates value={dates} onChange={setDates} backwards={range === 'backwards'} />
              {!!query.trim() && answer && <Typography variant="body2" color="text.secondary" role="status">{num(found)} of {num(rows.length)}</Typography>}
            </Stack>
            {loading && <LinearProgress />}
            {error && <LoadError what="the records" error={error} compact onRetry={() => ask()} />}
            {answer?.truncated && <Alert severity="info" sx={{ mb: 1 }}>Only the newest {num(rows.length)} are listed. Choose a From and a To to see the rest.</Alert>}
            {answer && (
              <RowsTable
                rows={rows}
                max={100}
                empty={range ? 'No records on these dates.' : 'No records behind this figure in the period.'}
                search={{ placeholder: 'Search these records', fields, query, onQuery: setQuery }}
                onRow={(r) => { const to = recordLink(r, open?.row?.id); if (to) nav(to); }}
                cards={every ? [6, 2] : [5, 3]}
                cols={[
                  { label: 'No.', w: '1px', align: 'right', render: (r) => <Typography variant="body2" color="text.secondary">{no.get(r)}</Typography> },
                  ...(every ? [{
                    label: 'Agency', render: (r: RecordRow) => (r.agency
                      ? <Link component={RouterLink} to={`/agencies/${r.agency.id}`} underline="hover" fontWeight={600} onClick={(e) => e.stopPropagation()}>{r.agency.name}</Link>
                      : '—'),
                  }] : []),
                  { label: 'Date', render: (r) => <Box sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.date)}{r.time && <Typography variant="caption" color="text.secondary" component="div">{r.time}</Typography>}</Box> },
                  { label: 'Who', render: (r) => <StaffNames people={r.who} /> },
                  { label: 'Type', render: (r) => r.type },
                  {
                    label: 'What', render: (r) => (
                      <Box sx={{ maxWidth: 420 }}>
                        <Typography variant="body2" fontWeight={600}>{r.title}</Typography>
                        {r.detail && <Typography variant="caption" color="text.secondary" component="div">{r.detail}</Typography>}
                      </Box>
                    ),
                  },
                  { label: 'Outcome', render: (r) => r.outcome ?? '—' },
                  ...(kind === 'units' ? [
                    { label: 'Units', align: 'right' as const, render: (r: RecordRow) => num(r.units ?? 1) },
                    { label: 'Sales value', align: 'right' as const, render: (r: RecordRow) => (r.value ? formatMoney(r.value) : '—') },
                  ] : []),
                  ...(hasHistory ? [{
                    label: 'History', render: (r: RecordRow) => (historyParams(r)
                      ? <Button size="small" startIcon={<HistoryRoundedIcon />} aria-label={`History of ${r.title}`} onClick={(e) => { e.stopPropagation(); setHistory(r); }} sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}>History</Button>
                      : '—'),
                  }] : []),
                ]}
              />
            )}
            {answer && rows.length > 0 && (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
                Press a row to open it, to update it or comment on it.{hasHistory ? ' History shows everything done with that customer or deal, by seller and closer.' : ''}
              </Typography>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── The history behind one record ───────────────────────────────────────────

const FEW = 30;

function HistoryView({ of }: { of: RecordRow }) {
  const photos = useStaffPhotos();
  const [data, setData] = useState<RecordHistory | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<WorkRole | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [dates, setDates] = useState<FromTo>(NO_DATES);
  const [all, setAll] = useState(false);
  const askKey = JSON.stringify(historyParams(of) ?? {});
  const ask = useCallback(() => {
    let alive = true;
    setData(null); setError('');
    api.get<RecordHistory>('/agency-scores/history', { params: JSON.parse(askKey) })
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [askKey]);
  useEffect(() => ask(), [ask]);

  if (error) return <LoadError what="the history" error={error} compact onRetry={() => ask()} />;
  if (!data) return <LinearProgress />;

  const range = readDates(dates, businessToday());
  const found = filterHistory(data.entries, { query, role, person, dates: range });
  const filtered = !!query.trim() || !!role || !!person || !!range;
  const shown = all ? found : found.slice(0, FEW);
  const clear = () => { setQuery(''); setRole(null); setPerson(null); setDates(NO_DATES); };
  const dealName = new Map(data.deals.map((d) => [d.id, d.title]));

  return (
    <Box>
      <Stack direction="row" gap={1} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mb: 1.5 }}>
        {data.customer && <Chip component={RouterLink} to={`/customers/${data.customer.id}`} clickable variant="outlined" label={<>Customer: <b>{data.customer.name}</b></>} />}
        {data.deals.map((d) => (
          <Chip key={d.id} component={RouterLink} to={`/deals?open=${encodeURIComponent(d.id)}`} clickable variant="outlined" label={<>Deal: <b>{d.title}</b> · {d.stage}</>} />
        ))}
        {!data.deals.length && <Typography variant="body2" color="text.secondary">No deal for this customer yet.</Typography>}
      </Stack>

      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.75 }}>Who worked on it</Typography>
      <Stack direction="row" gap={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }} role="group" aria-label="Show one person's work">
        {data.people.map((p) => {
          const on = person === p.key;
          return (
            <Chip key={p.key} clickable aria-pressed={on} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} onClick={() => setPerson(on ? null : p.key)}
              avatar={<Avatar alt="" src={p.photoUrl || staffPhotoFor(photos, { userId: p.userId, name: p.name }) || undefined}>{initialsOf(p.name)}</Avatar>}
              label={<><b>{p.name}</b>{p.roles.length ? ` · ${p.roles.map((r) => ROLE_LABELS[r]).join(' and ')}` : ''} · {p.count ? `${num(p.count)}, last ${formatDate(p.last)}` : 'nothing recorded'}</>} />
          );
        })}
        {!data.people.length && <Typography variant="body2" color="text.secondary">No seller or closer is set, and nobody has recorded anything.</Typography>}
      </Stack>

      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <SearchField value={query} onChange={setQuery} placeholder="Search the history" width="min(260px, 100%)" />
        <FromToDates value={dates} onChange={setDates} backwards={range === 'backwards'} />
        <ToggleButtonGroup exclusive size="small" value={role ?? 'all'} aria-label="Whose work" onChange={(_, v) => v && setRole(v === 'all' ? null : v)} sx={{ '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5 } }}>
          <ToggleButton value="all">Everyone</ToggleButton>
          <ToggleButton value="seller">Sellers</ToggleButton>
          <ToggleButton value="closer">Closers</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary" role="status">{filtered ? `${num(found.length)} of ${num(data.entries.length)}` : plural(data.entries.length, 'activity', 'activities')}</Typography>
        {filtered && <Button size="small" onClick={clear}>Clear</Button>}
      </Stack>

      {data.missing.length > 0 && <Alert severity="warning" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={() => ask()}>Retry</Button>}>Some of the history could not be read: {data.missing.join(', ')}.</Alert>}
      {data.cut && <Alert severity="info" sx={{ mb: 1.5 }}>This is a long history. The oldest entries are not shown here.</Alert>}

      <Stack spacing={1.25}>
        {shown.map((e) => {
          const to = entryLink(e, data.customer?.id);
          return (
            <Box key={e.id}>
              <HistoryEntryRow e={e} query={query} above={false} />
              <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pl: 8.5, mt: 0.25 }}>
                {e.roles.map((r) => <Chip key={r} size="small" label={ROLE_LABELS[r]} color={r === 'seller' ? 'primary' : 'secondary'} variant="outlined" />)}
                {data.deals.length > 1 && e.dealId && <Typography variant="caption" color="text.secondary">{dealName.get(e.dealId)}</Typography>}
                {to && <Link component={RouterLink} to={to} variant="body2" underline="hover">Open to update or comment</Link>}
              </Stack>
            </Box>
          );
        })}
        {!data.entries.length && <Typography variant="body1" color="text.secondary">Nothing has been recorded {data.customer ? 'with this customer' : 'on this deal'} yet.</Typography>}
        {data.entries.length > 0 && !found.length && <Typography variant="body1" color="text.secondary">Nothing here matches. <Button size="small" onClick={clear}>Show everything</Button></Typography>}
        {found.length > FEW && <Button variant="outlined" onClick={() => setAll((v) => !v)} sx={{ alignSelf: 'flex-start', textTransform: 'none' }}>{all ? 'Show fewer' : `Show all ${num(found.length)}`}</Button>}
      </Stack>
    </Box>
  );
}

// ── The agencies behind a total ─────────────────────────────────────────────

/** The agencies the "Agencies" and "Did something" totals count, with when each was last in contact. */
export function AgenciesDialog({ open, tagLabels, periodText, onRecords, onClose }: {
  open: { title: string; rows: ScoreRow[] } | null; tagLabels: Record<ActivityTag, string>; periodText: string;
  onRecords: (row: ScoreRow, kind: RecordKind) => void; onClose: () => void;
}) {
  const nav = useNavigate();
  // kept for Back from an agency opened out of the list, as the records' (above)
  const [query, setQuery] = usePageState('scoreAgencies.q', '');
  const [dates, setDates] = usePageState<FromTo>('scoreAgencies.dates', NO_DATES);
  const openKey = open ? JSON.stringify([open.title, open.rows.length]) : '';
  const [forKey, setForKey] = usePageState('scoreAgencies.for', '');
  useEffect(() => {
    if (!openKey || openKey === forKey) return;
    setQuery(''); setDates(NO_DATES); setForKey(openKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);
  const range = readDates(dates, businessToday());
  const fields = (r: ScoreRow) => [r.name, r.code, r.province, r.zone, ...r.sellers.map((s) => s.name), ...r.tags.map((t) => tagLabels[t])];
  // the latest contact first; the ones never in contact last
  const rows = useMemo(() => [...(open?.rows ?? [])].sort((a, b) => (b.lastContact?.date ?? '').localeCompare(a.lastContact?.date ?? '') || a.name.localeCompare(b.name)), [open]);
  const within = range ? rows.filter((r) => dayWithin(r.lastContact?.date, range)) : rows;
  const found = query.trim() ? within.filter((r) => textMatches(fields(r), query)).length : within.length;
  const no = useMemo(() => new Map(rows.map((r, i) => [r.id, i + 1])), [rows]);
  const figure = (label: string, kind: RecordKind, n: (r: ScoreRow) => number) => ({
    label, align: 'right' as const, render: (r: ScoreRow) => (
      <>
        <CellNumber n={n(r)} label={`${label.toLowerCase()} of ${r.name}`} onClick={() => onRecords(r, kind)} />
        {/* a phone has no column headings: each figure says what it is */}
        <Typography component="span" variant="caption" color="text.secondary" sx={{ display: { xs: 'inline', sm: 'none' }, ml: 0.5 }}>{label.toLowerCase()}</Typography>
      </>
    ),
  });
  return (
    <Dialog open={!!open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {open?.title}
        <Typography variant="body2" color="text.secondary">{periodText} · {plural(rows.length, 'agency', 'agencies')}</Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5, mb: 1.25 }}>
          <SearchField value={query} onChange={setQuery} placeholder="Search agency, seller, area" width="min(320px, 100%)" />
          <FromToDates value={dates} onChange={setDates} backwards={range === 'backwards'} what="Last contact" />
          {(!!query.trim() || !!range) && <Typography variant="body2" color="text.secondary" role="status">{num(found)} of {num(rows.length)}</Typography>}
        </Stack>
        <RowsTable
          rows={within}
          max={100}
          empty={range ? 'No agency was last in contact on these dates.' : 'No agencies in this period.'}
          search={{ placeholder: 'Search agency, seller, area', fields, query, onQuery: setQuery }}
          onRow={(r) => nav(`/agencies/${r.id}`)}
          cards={[2, 4]}
          cols={[
            { label: 'No.', w: '1px', align: 'right', render: (r) => <Typography variant="body2" color="text.secondary">{num(no.get(r.id))}</Typography> },
            {
              label: 'Agency', render: (r) => (
                <Box sx={{ maxWidth: 260 }}>
                  <Link component={RouterLink} to={`/agencies/${r.id}`} underline="hover" fontWeight={600} onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                  <Typography variant="caption" color="text.secondary" component="div">{[r.code, r.province || r.zone].filter(Boolean).join(' · ')}</Typography>
                </Box>
              ),
            },
            { label: 'Seller', render: (r) => <StaffNames people={r.sellers} /> },
            {
              label: 'Last contact', render: (r) => (r.lastContact
                ? <Box>{formatDate(r.lastContact.date)}<Typography variant="caption" color="text.secondary" component="div">{CONTACT_WORDS[r.lastContact.kind]}</Typography></Box>
                : <Typography variant="body2" color="text.disabled">never</Typography>),
            },
            figure('Units sold', 'units', (r) => r.figures.units),
            figure('Customers', 'customers', (r) => r.figures.customers),
            figure('Calls', 'calls', (r) => r.figures.calls),
            figure('Visits', 'visits', (r) => r.figures.visits),
            figure('Visited us', 'visitedUs', (r) => r.figures.visitedUs),
          ]}
        />
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>Press a number to see those records, or a row to open the agency, its activities and notes.</Typography>
      </DialogContent>
    </Dialog>
  );
}
