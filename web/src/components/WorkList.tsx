import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Button, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import { useDebounced } from '../hooks/useDebounced';
import { usePageState } from '../hooks/usePageState';
import { formatDate, formatMoney } from '../utils/format';
import { phoneCards } from '../utils/phoneCards';
import IncompleteNotice from './IncompleteNotice';
import LoadError from './LoadError';
import PersonChip from './PersonChip';
import ReportMark, { type ReportState } from './ReportMark';
import { RowNoCell, RowNoHead } from './RowNo';
import SearchField, { NoMatchRow } from './SearchField';
import WrittenReport from './WrittenReport';

/** One piece of the sales team's work: api/src/work-ledger/work-ledger.service.ts `describe`. */
export interface WorkRow {
  id: string;
  source: 'plan' | 'appointment' | 'matrix' | 'office_visit' | 'phone' | 'deal' | 'booking' | 'mango';
  what: string[];
  date: string;
  time: string | null;
  sellers: { id: string; name: string; photoUrl: string | null }[];
  /** The seller as the record spells it, when it is nobody in our staff list. */
  sellerText: string | null;
  agencyId: string | null;
  agency: string | null;
  agencyCode: string | null;
  customer: string | null;
  leadId: string | null;
  project: string | null;
  room: string | null;
  size: number | null;
  value: number | null;
  written: string | null;
  reportState: ReportState | null;
  recordId: string;
  bookingId: string | null;
  url: string | null;
}

/**
 * Which records a number counted. `kind` is one or more kinds of work, joined with commas. `team: 'agency'`:
 * the records of anybody on the agency sales team (the Manager Report's Agency sales team tab).
 */
export interface WorkFilter {
  from: string; to: string; kind?: string; employeeId?: string; teamId?: string; agencyId?: string; agenciesOnly?: 'true'; report?: ReportState;
  team?: 'agency';
}

/** Where one record opens. A room in Booking opens in Booking itself. */
export function workLink(r: Pick<WorkRow, 'source' | 'recordId' | 'bookingId' | 'leadId' | 'agencyId' | 'url'>): { to?: string; href?: string } {
  if (r.source === 'plan') return { to: `/visits/${r.recordId}` };
  if (r.source === 'appointment') return { to: `/appointments?appointment=${r.recordId}` };
  // a Matrix tick has no page of its own; the grid opens on today, so the agency is where it shows
  if (r.source === 'matrix') return r.agencyId ? { to: `/agencies/${r.agencyId}` } : { to: '/agency-matrix' };
  if (r.source === 'office_visit') return { to: `/office-visits?open=${r.recordId}` };
  if (r.source === 'phone') return { to: r.leadId ? `/customers/${r.leadId}` : r.agencyId ? `/agencies/${r.agencyId}` : '/calls' };
  if (r.bookingId) return { to: `/deals?open=${r.bookingId}` };
  if (r.source === 'booking') return r.url ? { href: r.url } : {};
  return { to: '/bookings/sold' };
}

/** "58.2 sq.m. · ฿4,250,000" */
export const roomFacts = (r: { size?: number | null; value?: number | null }) =>
  [r.size ? `${r.size.toLocaleString('en-US')} sq.m.` : null, r.value ? formatMoney(r.value) : null].filter(Boolean).join(' · ');

interface Answer { total: number; all: number; soldValue: number; incomplete: boolean; missing: string[]; rows: WorkRow[] }

/**
 * The records behind one number, with what the seller wrote on each and a search over everything on the
 * row (2026-12-08: "if we click in the data it will be open the data, so we can see report of seller, we
 * can search also and find"). One list for KPI, Agency Performance, the Seller Report and the Manager
 * Report: all of them count the same records, so a number and its list cannot disagree.
 *
 * The search runs on the server, over all the records and not only the page that is loaded.
 */
export default function WorkList({ filter, path = '/work-ledger/items' }: { filter: WorkFilter; path?: string }) {
  const nav = useNavigate();
  const key = JSON.stringify(filter);
  // Kept for Back from a record opened out of the list (owner, 2026-12-26: "if we click click and then
  // want to go back send us to the back page we been"); the list of other records starts unsearched.
  const [query, setQuery] = usePageState('workList.q', '');
  const [forKey, setForKey] = usePageState('workList.for', '');
  useEffect(() => {
    if (forKey === key) return;
    setQuery(''); setForKey(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const search = useDebounced(query.trim());
  const [data, setData] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // the answer to an older question can arrive after a newer one
  const asked = useRef(0);

  const load = useCallback((skip: number) => {
    const mine = ++asked.current;
    setBusy(true); setError('');
    api.get<Answer>(path, { params: { ...JSON.parse(key), ...(search ? { search } : {}), ...(skip ? { skip } : {}) } })
      .then(({ data: d }) => {
        if (mine !== asked.current) return;
        setData((old) => {
          if (!skip || !old) return d;
          const had = new Set(old.rows.map((r) => r.id));
          return { ...d, rows: [...old.rows, ...d.rows.filter((r) => !had.has(r.id))] };
        });
      })
      .catch((e) => { if (mine === asked.current) setError(errMsg(e)); })
      .finally(() => { if (mine === asked.current) setBusy(false); });
  }, [path, key, search]);
  useEffect(() => { load(0); return () => { asked.current += 1; }; }, [load]);

  const open = (r: WorkRow) => {
    const { to, href } = workLink(r);
    if (to) nav(to);
    else if (href) window.open(href, '_blank', 'noopener');
  };

  const rows = data?.rows ?? [];
  const rooms = rows.some((r) => r.room || r.value);
  const cols = rooms ? 7 : 6;
  return (
    <>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1.5 }}>
        <SearchField value={query} onChange={setQuery} placeholder="Search agency, customer, seller, room or report" width="min(380px, 100%)" />
        {data && (
          <Typography variant="body2" color="text.secondary" role="status">
            {search ? `${data.total.toLocaleString('en-US')} of ${data.all.toLocaleString('en-US')}` : `${data.total.toLocaleString('en-US')} ${data.total === 1 ? 'record' : 'records'}`}
            {data.soldValue > 0 && ` · sold ${formatMoney(data.soldValue)}`}
          </Typography>
        )}
      </Stack>
      {data?.incomplete && <IncompleteNotice missing={data.missing} onReload={() => load(0)} />}
      <Box sx={{ height: 4, mb: 0.5 }}>{busy && <LinearProgress />}</Box>
      {error && <LoadError what="these records" error={error} compact onRetry={() => load(0)} />}
      {data && (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={(t) => ({ minWidth: 860, '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: phoneCards(3, cols) })}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <RowNoHead />
                <TableCell>Date</TableCell>
                <TableCell>What</TableCell>
                <TableCell>Seller</TableCell>
                <TableCell>Agency / customer</TableCell>
                {rooms && <TableCell>Project and room</TableCell>}
                <TableCell sx={{ width: '36%' }}>What the seller wrote</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r, i) => {
                const { to, href } = workLink(r);
                const label = r.what.join(' · ');
                const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
                return (
                  <TableRow key={r.id} hover={!!(to || href)} onClick={() => open(r)} sx={to || href ? { cursor: 'pointer' } : undefined}>
                    <RowNoCell n={i + 1} />
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {formatDate(r.date)}
                      {r.time && <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'inline', sm: 'block' }, ml: { xs: 0.5, sm: 0 } }}>{r.time}</Typography>}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>
                      {to ? <Link component={RouterLink} to={to} onClick={stop} underline="hover">{label}</Link>
                        : href ? <Link href={href} target="_blank" rel="noopener" onClick={stop} underline="hover">{label}</Link> : label}
                    </TableCell>
                    <TableCell>
                      <Stack gap={0.5}>
                        {r.sellers.map((s) => <PersonChip key={s.id} name={s.name} photoUrl={s.photoUrl} />)}
                        {!r.sellers.length && <Typography variant="body2" color="text.secondary">{r.sellerText || '—'}</Typography>}
                      </Stack>
                    </TableCell>
                    <TableCell>
                      {r.agencyId ? <Link component={RouterLink} to={`/agencies/${r.agencyId}`} onClick={stop} underline="hover">{r.agency || 'Agency'}</Link> : (r.agency || (r.customer ? '' : '—'))}
                      {r.customer && (
                        <Typography variant="body2" color="text.secondary">
                          {r.leadId ? <Link component={RouterLink} to={`/customers/${r.leadId}`} onClick={stop} underline="hover" color="inherit">{r.customer}</Link> : r.customer}
                        </Typography>
                      )}
                    </TableCell>
                    {rooms && (
                      <TableCell>
                        {[r.project, r.room].filter(Boolean).join(' · ') || '—'}
                        {roomFacts(r) && <Typography variant="body2" color="text.secondary">{roomFacts(r)}</Typography>}
                      </TableCell>
                    )}
                    <TableCell>
                      {r.reportState && <Box sx={{ mb: r.written ? 0.5 : 0 }}><ReportMark reportState={r.reportState} /></Box>}
                      {(r.written || !r.reportState) && <WrittenReport text={r.written} query={search} empty="—" />}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!rows.length && (search
                ? <NoMatchRow query={search} cols={cols} what="record" onClear={() => setQuery('')} />
                : <TableRow><TableCell colSpan={cols} align="center" sx={{ color: 'text.secondary', py: 3 }}>Nothing in these dates.</TableCell></TableRow>)}
            </TableBody>
          </Table>
        </Box>
      )}
      {data && rows.length < data.total && (
        <Button size="small" disabled={busy} onClick={() => load(rows.length)} sx={{ mt: 1 }}>
          {busy ? 'Loading…' : `Load more (${rows.length.toLocaleString('en-US')} of ${data.total.toLocaleString('en-US')})`}
        </Button>
      )}
    </>
  );
}

export interface WorkListOpen { title: string; hint?: string; filter: WorkFilter }

export function WorkListDialog({ open, path, onClose }: { open: WorkListOpen; path?: string; onClose: () => void }) {
  const { from, to } = open.filter;
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 7 }}>
        {open.title}
        <Typography variant="body2" color="text.secondary">
          {from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`}{open.hint ? ` · ${open.hint}` : ''}
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers><WorkList filter={open.filter} path={path} /></DialogContent>
    </Dialog>
  );
}
