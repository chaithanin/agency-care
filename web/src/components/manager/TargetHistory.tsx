import { useEffect, useState } from 'react';
import { usePageState } from '../../hooks/usePageState';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../../api/client';
import LoadError from '../LoadError';
import IncompleteNotice from '../IncompleteNotice';
import PersonChip from '../PersonChip';
import { CardSkeleton } from '../Skeletons';
import { WorkListDialog, type WorkListOpen } from '../WorkList';
import { businessToday } from '../../utils/today';
import { TARGETS, TargetCell, type TargetFig } from './SellerTargets';

/**
 * One person's targets month by month, against what they made (owner, 2026-12-15, #5: "add or remove
 * anyone, search, and see each person's history and performance"). Six months at a time from
 * `GET /manager-report/target-history`, which counts each month as the Manager Report counts it when
 * that month is shown; every figure opens the records it counted, from the report's own route.
 */

type Record3 = { months: number; met: number; average: number | null };
/** The month's five target figures (owner, 2026-12-27), keyed as TARGETS. */
interface HistoryMonth {
  period: string; from: string; to: string; asOf: string; current: boolean; onList: boolean;
  visits: TargetFig; visitedUs: TargetFig; customers: TargetFig; sales: TargetFig & { units: number }; calls: TargetFig;
}
export interface TargetHistoryData {
  person: { employeeId: string; name: string; code: string | null; position: string | null; team: string | null; photoUrl: string | null };
  range: { from: string; to: string; today: string };
  earlier: string; later: string | null;
  months: HistoryMonth[];
  record: Record<(typeof TARGETS)[number]['key'], Record3>;
  incomplete: boolean; missing: string[];
}

const monthText = (period: string) =>
  new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "Met 3 of 5 months · 92% on average": the finished months that had the target. */
function recordText(r: Record3) {
  if (!r.months) return 'No finished month had this target';
  return `Met ${r.met} of ${r.months} month${r.months === 1 ? '' : 's'}${r.average !== null ? ` · ${r.average}% on average` : ''}`;
}

/**
 * `until`: the month the reader was looking at ('YYYY-MM'); the six months shown end with it. A month
 * still to come (targets set ahead) has no results, so the history then ends with this month.
 */
export default function TargetHistoryDialog({ employeeId, name, until, onClose }: { employeeId: string; name: string; until?: string; onClose: () => void }) {
  const phone = useMediaQuery(useTheme().breakpoints.down('md'));
  const [to, setTo] = useState<string | undefined>(() => (until && /^\d{4}-\d{2}$/.test(until) && until < businessToday().slice(0, 7) ? until : undefined));
  const [data, setData] = useState<TargetHistoryData | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  // the list behind a number is a step of the history (owner, 2026-12-26): Back closes it, Back from a record opened out of it reopens it
  const [work, setWork] = usePageState<WorkListOpen | null>('targetHistory.list', null, { step: true });

  useEffect(() => {
    let live = true;
    setError('');
    setData(null);
    api.get<TargetHistoryData>('/manager-report/target-history', { params: { employeeId, ...(to ? { to } : {}) } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [employeeId, to, reload]);

  const cell = (m: HistoryMonth, x: (typeof TARGETS)[number]) => (
    <TargetCell t={m[x.key]} money={x.money} asOf={m.asOf} label={`${x.label} of ${data?.person.name ?? name} in ${monthText(m.period)}`}
      onClick={() => setWork({
        title: `${x.label} · ${data?.person.name ?? name} · ${monthText(m.period)}`, hint: 'the whole month',
        filter: { from: m.from, to: m.to, kind: x.kind, employeeId },
      })} />
  );
  const monthHead = (m: HistoryMonth) => (
    <Box>
      <Typography sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{monthText(m.period)}</Typography>
      <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
        {m.current && <Chip size="small" color="info" variant="outlined" label="So far" />}
        {!m.onList && <Chip size="small" variant="outlined" label="Not on the target list" />}
      </Stack>
    </Box>
  );

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="lg" fullWidth fullScreen={phone}>
        <DialogTitle sx={{ pr: 7 }}>
          Target history · {data?.person.name ?? name}
          <Typography variant="body2" color="text.secondary">
            {data ? `${monthText(data.range.from)} – ${monthText(data.range.to)}` : 'Six months at a time'} · press a figure to see the records it counts
          </Typography>
          <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseRoundedIcon /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {error ? <LoadError what="the target history" error={error} onRetry={() => setReload((n) => n + 1)} />
            : !data ? <CardSkeleton /> : (
              <>
                <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                  <PersonChip name={data.person.name} photoUrl={data.person.photoUrl} size={40} bold
                    sub={[data.person.code, data.person.team].filter(Boolean).join(' · ') || undefined} />
                  <Box sx={{ flex: 1 }} />
                  <Button size="small" variant="outlined" onClick={() => setTo(data.earlier)}>Earlier months</Button>
                  <Button size="small" variant="outlined" disabled={!data.later} onClick={() => setTo(data.later ?? undefined)}>Later months</Button>
                </Stack>
                {data.incomplete && <IncompleteNotice missing={data.missing} onReload={() => setReload((n) => n + 1)} />}
                {/* how they did over the months shown: the finished months that had each target */}
                <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } }}>
                  {TARGETS.map((x) => (
                    <Paper key={x.key} variant="outlined" sx={{ p: 1.5 }}>
                      <Typography sx={{ fontWeight: 700 }}>{x.label}</Typography>
                      <Typography sx={{ fontSize: 15 }}>{recordText(data.record[x.key])}</Typography>
                    </Paper>
                  ))}
                </Box>
                {!data.months.some((m) => TARGETS.some((x) => m[x.key].target !== null || m[x.key].actual > 0)) && (
                  <Alert severity="info" sx={{ mb: 1.5 }}>No target and no work recorded in these months.</Alert>
                )}
                {phone ? (
                  <Stack spacing={1}>
                    {data.months.map((m) => (
                      <Paper key={m.period} variant="outlined" sx={{ p: 1.5 }}>
                        {monthHead(m)}
                        <Box sx={{ display: 'grid', gap: 1.5, mt: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
                          {TARGETS.map((x) => <Box key={x.key}><Typography variant="body2" color="text.secondary" fontWeight={700}>{x.label}</Typography>{cell(m, x)}</Box>)}
                        </Box>
                      </Paper>
                    ))}
                  </Stack>
                ) : (
                  <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}>
                    <Table size="small" sx={{ '& th': { fontWeight: 700 }, '& td': { verticalAlign: 'top' } }}>
                      <TableHead>
                        <TableRow>
                          <TableCell>Month</TableCell>
                          {TARGETS.map((x) => <TableCell key={x.key}>{x.label} · target</TableCell>)}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.months.map((m) => (
                          <TableRow key={m.period} hover>
                            <TableCell>{monthHead(m)}</TableCell>
                            {TARGETS.map((x) => <TableCell key={x.key}>{cell(m, x)}</TableCell>)}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                  {TARGETS.map((x) => `${x.label}: ${x.means.replace(' this month', '')}`).join('. ')}. A month still running is not judged until it ends.
                </Typography>
              </>
            )}
        </DialogContent>
      </Dialog>
      {work && <WorkListDialog open={work} path="/manager-report/work" onClose={() => setWork(null)} />}
    </>
  );
}
