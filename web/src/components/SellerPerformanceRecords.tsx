import { useEffect, useState } from 'react';
import {
  Box, Chip, Dialog, DialogContent, DialogTitle, IconButton, Link, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import ActivityPlanTable, { type ActivityPlanRow } from './ActivityPlanTable';
import LoadError from './LoadError';
import { TableSkeletonBlock } from './Skeletons';
import { formatDate } from '../utils/format';

/**
 * The records behind a figure of Seller Performance (owner, 2026-12-15, #46 / #47: "clicking a user or
 * an activity should open the reports or records behind it", "clickable figures"). Each list is read
 * with the figure's own rule, in the page's window and agency, so it has as many rows as the figure:
 *
 *   visits, new_agencies, coverage   GET /scheduling/seller-performance/records
 *   agencies                         GET /dashboard/seller-agencies - the Dashboard's own list of the
 *                                    same figure, narrowed here to the agency searched for
 */
export type SellerFigure = 'visits' | 'agencies' | 'new_agencies' | 'coverage';
export type CoverageSlice = 'pass' | 'partial' | 'none';
export interface SellerRecordsOpen {
  employeeId: string; name: string; figure: SellerFigure; bucket?: CoverageSlice;
  /** What was clicked, for the title: "Visits done", "Covered (2+ visits)" ... */
  label: string;
  /** The number clicked, said beside the title. */
  count: number;
}

interface AgencyRow { agencyId: string | null; code: string; name: string; zone?: string | null; province?: string | null; status?: string | null; addedAt?: string; assignedAt?: string; lastVisitAt?: string | null; visits?: number; bucket?: CoverageSlice }
type Answer = { kind: 'plans'; rows: ActivityPlanRow[] } | { kind: 'agencies'; rows: AgencyRow[] };

const SLICE: Record<CoverageSlice, { label: string; color: 'success' | 'warning' | 'default' }> = {
  pass: { label: 'Covered', color: 'success' },
  partial: { label: 'One visit', color: 'warning' },
  none: { label: 'Not visited', color: 'default' },
};

export default function SellerPerformanceRecords({ open, from, to, agencyId, onClose }: {
  open: SellerRecordsOpen;
  /** The window the page counted (`range` of the page's answer). */
  from?: string; to?: string;
  /** The agency every figure is narrowed to, when one is searched for. */
  agencyId?: string;
  onClose: () => void;
}) {
  const nav = useNavigate();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setAnswer(null); setError('');
    const read = open.figure === 'agencies'
      ? api.get<AgencyRow[]>('/dashboard/seller-agencies', { params: { employeeId: open.employeeId } })
        .then((r): Answer => ({ kind: 'agencies', rows: (r.data ?? []).filter((a) => !agencyId || a.agencyId === agencyId) }))
      : api.get<{ rows: (ActivityPlanRow | AgencyRow)[] }>('/scheduling/seller-performance/records', {
        params: {
          employeeId: open.employeeId, figure: open.figure, ...(open.bucket ? { bucket: open.bucket } : {}),
          ...(from ? { from } : {}), ...(to ? { to } : {}), ...(agencyId ? { agencyId } : {}),
        },
      }).then((r): Answer => (open.figure === 'visits'
        ? { kind: 'plans', rows: (r.data.rows ?? []) as ActivityPlanRow[] }
        : { kind: 'agencies', rows: (r.data.rows ?? []) as AgencyRow[] }));
    read.then((a) => { if (live) setAnswer(a); }).catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [open, from, to, agencyId, reload]);

  const period = from && to ? (from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`) : '';
  const agencyCols = open.figure === 'coverage'
    ? ['Visits done', 'Coverage'] : open.figure === 'new_agencies' ? ['Added on', 'Status'] : ['Assigned on', 'Last visit'];

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 7 }}>
        {open.name} · {open.label} ({open.count.toLocaleString('en-US')})
        <Typography variant="body2" color="text.secondary">
          {open.figure === 'agencies' ? 'Assigned today, whatever the dates' : period}
          {open.figure === 'coverage' ? ' · every visit done to their agencies, by anybody' : ''}
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {error ? <LoadError what="these records" error={error} onRetry={() => setReload((n) => n + 1)} />
          : !answer ? <TableSkeletonBlock rows={6} />
          : answer.kind === 'plans' ? (
            // each visit opens the plan, with what the seller reported
            <ActivityPlanTable rows={answer.rows} onOpen={(r) => nav(`/visits/${r.planId ?? r.id}`)} empty="No visit done in this period." />
          ) : (
            <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}>
              <Table size="small" sx={{ '& th': { fontWeight: 700 } }}>
                <TableHead>
                  <TableRow>
                    <TableCell>#</TableCell>
                    <TableCell>Agency</TableCell>
                    <TableCell>Zone</TableCell>
                    {agencyCols.map((c) => <TableCell key={c} align={c === 'Visits done' ? 'right' : 'left'}>{c}</TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {answer.rows.map((a, i) => (
                    <TableRow key={a.agencyId ?? `${a.code}-${i}`} hover>
                      <TableCell sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                      <TableCell>
                        {a.agencyId
                          ? <Link component={RouterLink} to={`/agencies/${a.agencyId}`} underline="hover" sx={{ fontWeight: 600 }}>{a.name}</Link>
                          : a.name}
                        {a.code && <Typography component="span" variant="body2" color="text.secondary"> · {a.code}</Typography>}
                      </TableCell>
                      <TableCell>{[a.zone, a.province].filter(Boolean).join(' · ') || '—'}</TableCell>
                      {open.figure === 'coverage' ? (
                        <>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>{a.visits ?? 0}</TableCell>
                          <TableCell>{a.bucket && <Chip size="small" color={SLICE[a.bucket].color} label={SLICE[a.bucket].label} />}</TableCell>
                        </>
                      ) : open.figure === 'new_agencies' ? (
                        <>
                          <TableCell>{a.addedAt ? formatDate(a.addedAt) : '—'}</TableCell>
                          <TableCell>{a.status ?? '—'}</TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell>{a.assignedAt ? formatDate(a.assignedAt) : '—'}</TableCell>
                          <TableCell>{a.lastVisitAt ? formatDate(a.lastVisitAt) : '—'}</TableCell>
                        </>
                      )}
                    </TableRow>
                  ))}
                  {!answer.rows.length && (
                    <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>No agency to show.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        {answer && answer.rows.length !== open.count && open.figure !== 'agencies' && (
          <Box sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary">
              The list was read just now; the figure when the page loaded. Refresh the page if they differ.
            </Typography>
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}
