import { useCallback, useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Chip, TextField, LinearProgress, CircularProgress,
  Table, TableHead, TableRow, TableCell, TableBody, Tabs, Tab, useMediaQuery, Divider, Tooltip,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { useRealtime } from '../realtime/realtime';
import { statusColor } from '../utils/status';
import { businessDaysAgo, businessToday } from '../utils/today';
import { usePageState } from '../hooks/usePageState';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton, ListSkeleton } from '../components/Skeletons';

interface Row {
  planId: string; agency: string; sales: string; salesId?: string;
  percent: number; currentStep: string; currentLabel: string;
  outcome: string | null; status: string;
}
interface Summary { sales: string; visits: number; avgPercent: number; completed: number; currentStep: string }
interface Board { date: string; rows: Row[]; summary: Summary[] }

interface Kpi {
  plannedVisits: number; checkedIn: number; onTimeCheckinPct: number;
  conversationsComplete: number; conversationCompletePct: number;
  followUpsDone: number; followUpOnTimePct: number;
  visitToOpportunityPct: number; opportunityToBookingPct: number;
  opportunities: number; bookings: number; helpRequests: number; escalated: number;
}

const OUTCOME_LABEL: Record<string, string> = {
  success: '🟢 Success', follow_up: '🟡 Follow-up', no_interest: '🔴 No Interest',
  cannot_contact: '⚫ Cannot Contact', need_manager: '🟣 Need Manager',
};

const today = () => businessToday();
const daysAgo = (n: number) => businessDaysAgo(n);

function barColor(pct: number) {
  if (pct >= 100) return 'success';
  if (pct >= 50) return 'primary';
  return 'warning';
}

/** KPI tile */
function Kpi1({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Paper sx={{ p: 2, flex: '1 1 190px', minWidth: 170 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h4" fontWeight={700} color={color ?? 'text.primary'}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
}

export default function WorkflowBoardPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [tab, setTab] = usePageState('workflowBoard.tab', 0);
  const [date, setDate] = usePageState('workflowBoard.date', today());
  const [board, setBoard] = useState<Board | null>(null);
  const [kpi, setKpi] = useState<Kpi | null>(null);
  const [from, setFrom] = usePageState('workflowBoard.from', daysAgo(29));
  const [to, setTo] = usePageState('workflowBoard.to', today());
  const [loading, setLoading] = useState(false);
  const [boardError, setBoardError] = useState('');
  const [kpiError, setKpiError] = useState('');

  const loadBoard = useCallback(() => {
    setLoading(true); setBoardError('');
    api.get<Board>('/visits/workflow-board', { params: { date } })
      .then((r) => setBoard(r.data)).catch((e) => setBoardError(errMsg(e))).finally(() => setLoading(false));
  }, [date]);

  const loadKpi = useCallback(() => {
    setKpiError('');
    api.get<Kpi>('/visits/workflow-kpi', { params: { from, to } })
      .then((r) => setKpi(r.data)).catch((e) => setKpiError(errMsg(e)));
  }, [from, to]);

  useEffect(() => { loadBoard(); }, [loadBoard]);
  useEffect(() => { loadKpi(); }, [loadKpi]);
  useRealtime(['visit-plan', 'visit-checkin', 'conversation-log'], () => { loadBoard(); loadKpi(); });

  return (
    <Box>
      <Typography variant="h5" fontWeight={700} mb={0.5}>Follow-up Board</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Live workflow progress per visit, and the KPIs behind it.
      </Typography>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab label="Manager Board" />
        <Tab label="KPI Dashboard" />
      </Tabs>

      {tab === 0 && (
        <>
          <Stack direction="row" spacing={1} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
            <TextField type="date" size="small" label="Date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
            {board && <Chip size="small" label={`${board.rows.length} visits`} />}
            {loading && <CircularProgress size={18} />}
          </Stack>

          {/* per-sales roll-up */}
          {board?.summary?.length ? (
            <Paper sx={{ p: 2, mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} mb={1.5}>By Sales</Typography>
              <Stack spacing={1.5}>
                {board.summary.map((s) => (
                  <Box key={s.sales}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" mb={0.4}>
                      <Typography variant="body2" fontWeight={600}>{s.sales || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {s.avgPercent}% · {s.completed}/{s.visits} done · {s.currentStep}
                      </Typography>
                    </Stack>
                    <LinearProgress variant="determinate" value={s.avgPercent} color={barColor(s.avgPercent)}
                      aria-label={`${s.sales || 'Sales'} progress ${s.avgPercent}%`}
                      sx={{ height: 7, borderRadius: 4 }} />
                  </Box>
                ))}
              </Stack>
            </Paper>
          ) : null}

          {/* per-visit rows */}
          {boardError ? (
            <LoadError what="the follow-up board" error={boardError} onRetry={loadBoard} />
          ) : !board && loading ? (
            <Paper><ListSkeleton rows={5} /></Paper>
          ) : !board?.rows.length ? (
            <Paper>
              <EmptyState title="No visits planned for this date" message="Pick another date to see its visit workflow progress." />
            </Paper>
          ) : isMobile ? (
            <Stack spacing={1}>
              {board.rows.map((r) => (
                <Paper key={r.planId} sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="body2" fontWeight={600}>{r.agency || '—'}</Typography>
                    <Chip size="small" color={barColor(r.percent)} label={`${r.percent}%`} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">{r.sales} · {r.currentLabel}</Typography>
                  <LinearProgress variant="determinate" value={r.percent} color={barColor(r.percent)} sx={{ height: 5, borderRadius: 3, mt: 0.7 }} />
                  {r.outcome && <Chip size="small" variant="outlined" sx={{ mt: 0.7 }} label={OUTCOME_LABEL[r.outcome] ?? r.outcome} />}
                </Paper>
              ))}
            </Stack>
          ) : (
            <Paper sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Sales</TableCell>
                    <TableCell>Agency</TableCell>
                    <TableCell>Current step</TableCell>
                    <TableCell sx={{ width: 200 }}>Progress</TableCell>
                    <TableCell>Outcome</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {board.rows.map((r) => (
                    <TableRow key={r.planId} hover>
                      <TableCell>{r.sales || '—'}</TableCell>
                      <TableCell>{r.agency || '—'}</TableCell>
                      <TableCell>
                        <Typography variant="body2" color={r.percent === 100 ? 'success.main' : 'text.primary'}>
                          {r.currentLabel}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <LinearProgress variant="determinate" value={r.percent} color={barColor(r.percent)}
                            sx={{ height: 6, borderRadius: 3, flex: 1 }} />
                          <Typography variant="caption" sx={{ minWidth: 32 }}>{r.percent}%</Typography>
                        </Stack>
                      </TableCell>
                      <TableCell>{r.outcome ? <Chip size="small" variant="outlined" label={OUTCOME_LABEL[r.outcome] ?? r.outcome} /> : '—'}</TableCell>
                      <TableCell><Chip size="small" label={r.status} color={statusColor(r.status, 'plan')} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
        </>
      )}

      {tab === 1 && (
        <>
          <Stack direction="row" spacing={1} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
            <TextField type="date" size="small" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField type="date" size="small" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>

          {kpiError ? <LoadError what="workflow KPIs" error={kpiError} onRetry={loadKpi} /> : !kpi ? (
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
              {[0, 1, 2, 3].map((i) => <Box key={i} sx={{ flex: '1 1 190px', minWidth: 170 }}><CardSkeleton /></Box>)}
            </Stack>
          ) : (
            <>
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                <Kpi1 label="Planned visits" value={String(kpi.plannedVisits)} sub={`${kpi.checkedIn} checked in`} />
                <Tooltip title="Checked in on the day the visit was planned">
                  <Box sx={{ flex: '1 1 190px', minWidth: 170, display: 'flex' }}>
                    <Kpi1 label="On-time check-in" value={`${kpi.onTimeCheckinPct}%`} sub={`of ${kpi.plannedVisits} planned`} />
                  </Box>
                </Tooltip>
                <Kpi1 label="Conversation logged" value={`${kpi.conversationCompletePct}%`} sub={`${kpi.conversationsComplete} of ${kpi.checkedIn} check-ins`} />
                <Kpi1 label="Follow-ups done" value={String(kpi.followUpsDone)} sub={`${kpi.followUpOnTimePct}% on time`} />
              </Stack>

              <Divider sx={{ my: 2 }}><Typography variant="caption" color="text.secondary">Conversion</Typography></Divider>

              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                <Kpi1 label="Visit → Opportunity" value={`${kpi.visitToOpportunityPct}%`} sub={`${kpi.opportunities} opportunities`} />
                <Kpi1 label="Opportunity → Booking" value={`${kpi.opportunityToBookingPct}%`} sub={`${kpi.bookings} bookings`} />
                <Kpi1 label="Help requests" value={String(kpi.helpRequests)} sub="raised in this period" />
                <Kpi1 label="Escalated" value={String(kpi.escalated)}
                  color={kpi.escalated > 0 ? 'error.main' : undefined} sub="needed a manager" />
              </Stack>
            </>
          )}
        </>
      )}
    </Box>
  );
}
