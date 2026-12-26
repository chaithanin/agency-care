import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, MenuItem,
  Paper, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import StaffName from '../components/StaffName';
import { TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { usePageState } from '../hooks/usePageState';
import { formatDate } from '../utils/format';
import {
  STEP_STATE, agencyCustomersLink, journeyQuery, monthSoFar, nextStep, onTimeRate, stepTitle,
  type AgencyReport, type Journey, type JourneyList, type JourneyStep, type SellerReport,
} from '../utils/viewingJourney';

/**
 * Sales › Pipelines & Journeys (owner, 2026-12-15, #32 Pipelines).
 *
 *   Journeys            every customer who viewed a project, followed up 1 hour, 1 day, 2 days and
 *                       1 week after the viewing and then monthly. Each step is a follow-up task on My
 *                       Day and rings at its time (the follow-up ring); here the seller writes what came
 *                       of it, or ends the journey. Only the customers this person may see.
 *   By seller           each seller's deals by stage (the Leads report, by seller) beside their
 *                       journey: viewings, steps due, done on time or late, missed, overdue now.
 *   Customers by agency the customers each agency registered and how far they got.
 *
 * Nothing starts while the "After-Viewing Journey" switch is Off (Notification Center); it starts Off.
 */

const TABS = ['journeys', 'sellers', 'agencies'] as const;
type TabKey = (typeof TABS)[number];
const dayText = (ymd: string) => formatDate(`${ymd}T00:00:00`);

export default function ViewingJourneysPage() {
  const [sp, setSp] = useSearchParams();
  const tab: TabKey = (TABS as readonly string[]).includes(sp.get('tab') ?? '') ? (sp.get('tab') as TabKey) : 'journeys';
  const setTab = (t: TabKey) => setSp(t === 'journeys' ? {} : { tab: t }, { replace: true });

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Leads', to: '/deals' }, { label: 'Pipelines & Journeys' }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
        <TimelineRoundedIcon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Pipelines &amp; Journeys</Typography>
          <Typography variant="body2" color="text.secondary">
            The follow-up after every viewing, each seller&apos;s pipeline, and the customers of each agency.
          </Typography>
        </Box>
      </Stack>
      <Tabs value={tab} onChange={(_, t) => setTab(t)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab value="journeys" label="Journeys" />
        <Tab value="sellers" label="By seller" />
        <Tab value="agencies" label="Customers by agency" />
      </Tabs>
      {tab === 'journeys' && <JourneysTab />}
      {tab === 'sellers' && <SellersTab />}
      {tab === 'agencies' && <AgenciesTab />}
    </Box>
  );
}

// ── Journeys ─────────────────────────────────────────────────────────────────────────────

function JourneysTab() {
  const [status, setStatus] = usePageState('journeys.status', 'open');
  const [seller, setSeller] = usePageState('journeys.seller', '');
  const [attention, setAttention] = usePageState('journeys.attention', false);
  const [data, setData] = useState<JourneyList | null>(null);
  const [err, setErr] = useState('');
  const [writing, setWriting] = useState<{ journey: Journey; step: JourneyStep } | null>(null);
  const [ending, setEnding] = useState<Journey | null>(null);

  const load = useCallback(() => {
    setErr('');
    api.get<JourneyList>('/viewing-journeys', { params: journeyQuery({ status, seller, attention }) })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setErr(errMsg(e)); });
  }, [status, seller, attention]);
  useEffect(load, [load]);

  // the sellers on the journeys shown, to narrow the list to one
  const sellers = useMemo(() => {
    const m = new Map<string, string>();
    for (const j of data?.journeys ?? []) if (j.sellerId) m.set(j.sellerId, j.sellerName ?? '—');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);

  return (
    <>
      {data && !data.switchOn && (
        <Alert severity="info" sx={{ mb: 2 }}>
          The <b>After-Viewing Journey</b> is switched off: no new journeys start and no steps ring. An administrator can
          switch it on in <Link component={RouterLink} to="/notification-center">Notification Center</Link> (Sales &amp; Leads),
          with Follow-up Ringing, which rings the steps.
        </Alert>
      )}
      <Stack direction="row" spacing={1} mb={2} alignItems="center" flexWrap="wrap" useFlexGap>
        {[['open', 'Open'], ['ended', 'Ended'], ['all', 'All']].map(([k, label]) => (
          <Chip key={k} label={label} color={status === k ? 'primary' : 'default'} variant={status === k ? 'filled' : 'outlined'} onClick={() => setStatus(k)} />
        ))}
        <TextField select size="small" label="Seller" value={seller} onChange={(e) => setSeller(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">Everyone</MenuItem>
          {sellers.map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
        </TextField>
        <FormControlLabel control={<Switch checked={attention} onChange={(e) => setAttention(e.target.checked)} />} label="Overdue or due today only" />
        <Box flexGrow={1} />
        <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      {err ? <LoadError what="journeys" error={err} onRetry={load} />
        : !data ? <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={4} cols={6} /></TableBody></Table></Paper>
          : data.journeys.length === 0 ? (
            <Paper sx={{ borderRadius: 3 }}>
              <EmptyState title="No journeys here" message="A journey starts when a customer views a project: an office visit recorded as a project visit or a site visit." />
            </Paper>
          ) : (
            <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
              {data.truncated && <Alert severity="warning" sx={{ m: 1 }}>Showing the newest {data.cap}. Choose a seller to see the rest.</Alert>}
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {['Customer', 'Viewed', 'Seller', 'Steps', ''].map((h) => <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.journeys.map((j) => {
                    const next = nextStep(j);
                    return (
                      <TableRow key={j.id} hover>
                        <TableCell>
                          <Link component={RouterLink} to={`/customers/${j.leadId}`} sx={{ fontWeight: 700 }}>{j.customerName}</Link>
                          {j.agencyName && <Typography variant="caption" display="block" color="text.secondary">{j.agencyName}</Typography>}
                          {j.status === 'ended' && <Chip size="small" label={`Ended: ${j.outcomeLabel}`} sx={{ mt: 0.5 }} />}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayText(j.viewedDate)}, {j.viewedTime}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{j.sellerName ? <StaffName name={j.sellerName} userId={j.sellerId} /> : <Typography variant="caption" color="error">Nobody</Typography>}</TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                            {j.steps.map((s) => {
                              const look = STEP_STATE[s.state];
                              return (
                                <Tooltip key={s.id} title={stepTitle(s, dayText)}>
                                  <Chip
                                    size="small" label={s.label} color={look.color} variant={look.filled ? 'filled' : 'outlined'}
                                    onClick={s.mayWrite ? () => setWriting({ journey: j, step: s }) : undefined}
                                    sx={s.state === 'cancelled' || s.state === 'missed' ? { textDecoration: 'line-through' } : undefined}
                                  />
                                </Tooltip>
                              );
                            })}
                          </Stack>
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {next && <Button size="small" variant="contained" onClick={() => setWriting({ journey: j, step: next })}>Write {next.label}</Button>}
                          {j.status === 'open' && <Button size="small" sx={{ ml: 1 }} onClick={() => setEnding(j)}>End</Button>}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Paper>
          )}

      {writing && data && (
        <OutcomeDialog
          title={`${writing.step.label} after the viewing — ${writing.journey.customerName}`}
          hint={`Due ${dayText(writing.step.date)}, ${writing.step.time}. Its task closes and it stops ringing.`}
          outcomes={data.outcomes.step}
          action="Save"
          url={`/viewing-journeys/steps/${writing.step.id}/outcome`}
          onClose={(saved) => { setWriting(null); if (saved) load(); }}
        />
      )}
      {ending && data && (
        <OutcomeDialog
          title={`End the journey — ${ending.customerName}`}
          hint="No more steps: its open steps are closed, with their tasks, and nothing rings for it again."
          outcomes={data.outcomes.end}
          action="End the journey"
          url={`/viewing-journeys/${ending.id}/end`}
          onClose={(saved) => { setEnding(null); if (saved) load(); }}
        />
      )}
    </>
  );
}

function OutcomeDialog({ title, hint, outcomes, action, url, onClose }: {
  title: string; hint: string; outcomes: Record<string, string>; action: string; url: string; onClose: (saved: boolean) => void;
}) {
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(url, { outcome, note });
      toast.success('Saved');
      onClose(true);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={() => onClose(false)} fullWidth maxWidth="sm">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" mb={2}>{hint}</Typography>
        <TextField select fullWidth label="What came of it" value={outcome} onChange={(e) => setOutcome(e.target.value)} sx={{ mb: 2 }}>
          {Object.entries(outcomes).map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
        </TextField>
        <TextField
          fullWidth multiline minRows={2} label={outcome === 'other' ? 'Note (required)' : 'Note'} value={note}
          onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 1000 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose(false)}>Cancel</Button>
        <Button variant="contained" disabled={!outcome || (outcome === 'other' && !note.trim()) || busy} onClick={save}>{action}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── By seller ────────────────────────────────────────────────────────────────────────────

function SellersTab() {
  const [range, setRange] = usePageState('journeySellers.range', () => monthSoFar());
  const [data, setData] = useState<SellerReport | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.get<SellerReport>('/viewing-journeys/by-seller', { params: range })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setErr(errMsg(e)); });
  }, [range]);
  useEffect(load, [load]);

  const COLS: [keyof SellerReport['rows'][number], string, string][] = [
    ['customers', 'Customers', 'Customers with a deal on the Leads board'],
    ['open', 'Open', 'Deals still open: New Lead and the follow-up stages'],
    ['holding', 'Holding', 'Deals holding a unit'],
    ['reservation', 'Reserved', 'Deals with a reservation'],
    ['closedDeals', 'Sold', 'Sold deals'],
    ['viewings', 'Viewings', 'Viewings in the dates chosen'],
    ['openJourneys', 'In a journey', 'Customers in an open after-viewing journey now'],
    ['stepsDue', 'Steps due', 'Journey steps due in the dates chosen'],
    ['doneOnTime', 'On time', 'Done by the end of the day they were due'],
    ['doneLate', 'Late', 'Done after the day they were due'],
    ['missed', 'Missed', 'Their time passed before they could be set'],
    ['overdueNow', 'Overdue now', 'Steps past their time and not done, now'],
  ];

  return (
    <>
      <Stack direction="row" spacing={1} mb={2} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField type="date" size="small" label="From" InputLabelProps={{ shrink: true }} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        <TextField type="date" size="small" label="To" InputLabelProps={{ shrink: true }} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        <Typography variant="caption" color="text.secondary">The dates count viewings and steps; the deal columns are the Leads board as it is now.</Typography>
      </Stack>
      {err ? <LoadError what="the seller report" error={err} onRetry={load} />
        : !data ? <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={4} cols={8} /></TableBody></Table></Paper>
          : data.rows.length === 0 ? <Paper sx={{ borderRadius: 3 }}><EmptyState title="Nothing to count yet" /></Paper>
            : (
              <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
                {data.dealsTruncated && <Alert severity="warning" sx={{ m: 1 }}>The deal columns count the first deals only; the Leads report says how many.</Alert>}
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Seller</TableCell>
                      {COLS.map(([k, label, why]) => (
                        <TableCell key={k} align="right" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}><Tooltip title={why}><span>{label}</span></Tooltip></TableCell>
                      ))}
                      <TableCell align="right" sx={{ fontWeight: 700 }}>On time</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.rows.map((r) => (
                      <TableRow key={r.sellerId ?? '-'} hover>
                        <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{r.sellerId ? <StaffName bold name={r.name} userId={r.sellerId} /> : r.name}</TableCell>
                        {COLS.map(([k]) => (
                          <TableCell key={k} align="right" sx={k === 'overdueNow' && r.overdueNow ? { color: 'error.main', fontWeight: 700 } : undefined}>{r[k]}</TableCell>
                        ))}
                        <TableCell align="right">{onTimeRate(r)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell sx={{ fontWeight: 800 }}>Total</TableCell>
                      {COLS.map(([k]) => <TableCell key={k} align="right" sx={{ fontWeight: 800 }}>{data.totals[k] ?? 0}</TableCell>)}
                      <TableCell align="right" sx={{ fontWeight: 800 }}>{onTimeRate({ stepsDue: data.totals.stepsDue ?? 0, doneOnTime: data.totals.doneOnTime ?? 0 })}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Paper>
            )}
    </>
  );
}

// ── Customers by agency ──────────────────────────────────────────────────────────────────

function AgenciesTab() {
  const [data, setData] = useState<AgencyReport | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.get<AgencyReport>('/viewing-journeys/by-agency')
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setErr(errMsg(e)); });
  }, []);
  useEffect(load, [load]);

  const COLS: [keyof AgencyReport['rows'][number], string, string][] = [
    ['customers', 'Customers', 'Customers registered under the agency'],
    ['active', 'Active', 'Not closed, ended or lost'],
    ['viewed', 'Viewed', 'Viewed a project (have had a journey)'],
    ['inJourney', 'In a journey', 'In an open after-viewing journey now'],
    ['inPipeline', 'In the pipeline', 'With a deal still being worked'],
    ['sold', 'Sold', 'With a sold deal'],
  ];

  if (err) return <LoadError what="customers by agency" error={err} onRetry={load} />;
  if (!data) return <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={4} cols={7} /></TableBody></Table></Paper>;
  if (!data.rows.length) return <Paper sx={{ borderRadius: 3 }}><EmptyState title="No customers to count" /></Paper>;
  return (
    <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
      {data.truncated && <Alert severity="warning" sx={{ m: 1 }}>Counted the first {data.cap.toLocaleString()} customers only.</Alert>}
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 700 }}>Agency</TableCell>
            {COLS.map(([k, label, why]) => (
              <TableCell key={k} align="right" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}><Tooltip title={why}><span>{label}</span></Tooltip></TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {data.rows.map((r) => (
            <TableRow key={r.agencyId ?? '-'} hover>
              <TableCell sx={{ fontWeight: 700 }}>
                {r.agencyId ? <Link component={RouterLink} to={agencyCustomersLink(r.agencyId)}>{r.agencyName}</Link> : r.agencyName}
              </TableCell>
              {COLS.map(([k]) => <TableCell key={k} align="right">{r[k]}</TableCell>)}
            </TableRow>
          ))}
          <TableRow>
            <TableCell sx={{ fontWeight: 800 }}>Total</TableCell>
            {COLS.map(([k]) => <TableCell key={k} align="right" sx={{ fontWeight: 800 }}>{data.totals[k] ?? 0}</TableCell>)}
          </TableRow>
        </TableBody>
      </Table>
    </Paper>
  );
}
