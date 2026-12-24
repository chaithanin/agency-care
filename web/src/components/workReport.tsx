import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Box, Button, Collapse, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import DateRangeFilter, { presetRange, type DateRange } from './DateRangeFilter';
import IncompleteNotice from './IncompleteNotice';
import { num } from './reportBlocks';
import { usePageState } from '../hooks/usePageState';

/**
 * What the reports on the shared record of work have in common (api/src/work-ledger): the Seller Report
 * and Agency Performance, 2026-12-08. The dates, seller and team are sent to the server, so a total, its
 * rows and the list a number opens are always about the same records.
 */

export interface WorkSums { counts: Record<string, number>; soldValue: number; reportsMissing: number; lastDate: string | null }
export interface WorkHead {
  range: { from: string; to: string; today: string };
  incomplete: boolean; missing: string[];
  sources: { booking: { connected: boolean; error: string | null; readAt: string | null }; mango: { connected: boolean; syncedAt: string | null } };
  kinds: { key: string; label: string; counts: string }[];
  totals: WorkSums;
  choices: { employeeId: string; name: string; teamId: string | null; team: string | null }[];
  sees: 'company' | 'team' | 'self';
}

export function useWorkReport<T extends WorkHead>(path: string) {
  // named by the report, so the Seller Report and Agency Performance keep their own choices
  const [range, setRange] = usePageState<DateRange>(`work:${path}.range`, () => presetRange('this_month'));
  const [employeeId, setEmployeeId] = usePageState(`work:${path}.seller`, '');
  const [teamId, setTeamId] = usePageState(`work:${path}.team`, '');
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const asked = useRef(0);
  const { from, to } = range;
  const load = useCallback(() => {
    if (!from || !to || from > to) return; // a date half typed: wait for a real range
    const mine = ++asked.current;
    setLoading(true); setError('');
    api.get<T>(path, { params: { from, to, ...(employeeId ? { employeeId } : {}), ...(teamId ? { teamId } : {}) } })
      .then((r) => { if (mine === asked.current) setData(r.data); })
      .catch((e) => { if (mine === asked.current) { setData(null); setError(errMsg(e)); } })
      .finally(() => { if (mine === asked.current) setLoading(false); });
  }, [path, from, to, employeeId, teamId]);
  useEffect(() => { load(); return () => { asked.current += 1; }; }, [load]);
  /** The records a number counted are those of the same dates, seller and team. */
  const filter = useMemo(() => ({ from, to, ...(employeeId ? { employeeId } : {}), ...(teamId ? { teamId } : {}) }), [from, to, employeeId, teamId]);
  // the choices stay while another period loads
  const [choices, setChoices] = useState<WorkHead['choices']>([]);
  useEffect(() => { if (data) setChoices(data.choices); }, [data]);
  return { range, setRange, employeeId, setEmployeeId, teamId, setTeamId, data, loading, error, load, filter, choices };
}

type FilterState = Pick<ReturnType<typeof useWorkReport>, 'range' | 'setRange' | 'employeeId' | 'setEmployeeId' | 'teamId' | 'setTeamId' | 'choices'>;

export function WorkFilters({ report, children }: { report: FilterState; children?: ReactNode }) {
  const { range, setRange, employeeId, setEmployeeId, teamId, setTeamId, choices } = report;
  const teams = [...new Map(choices.filter((c) => c.teamId).map((c) => [c.teamId as string, c.team ?? 'Team'])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const sellers = choices.filter((c) => !teamId || c.teamId === teamId);
  return (
    <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 2 }}>
      <DateRangeFilter value={range} onChange={setRange} />
      {(children || choices.length > 1) && (
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" sx={{ mt: 1.5 }}>
          {children}
          {choices.length > 1 && (
            <TextField select size="small" label="Seller" value={sellers.some((s) => s.employeeId === employeeId) ? employeeId : ''} onChange={(e) => setEmployeeId(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">All sellers</MenuItem>
              {sellers.map((c) => <MenuItem key={c.employeeId} value={c.employeeId}>{c.name}</MenuItem>)}
            </TextField>
          )}
          {teams.length > 1 && (
            <TextField select size="small" label="Team" value={teamId} onChange={(e) => { setTeamId(e.target.value); setEmployeeId(''); }} sx={{ minWidth: 150 }}>
              <MenuItem value="">All teams</MenuItem>
              {teams.map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
            </TextField>
          )}
        </Stack>
      )}
    </Paper>
  );
}

/** Where the figures come from and how fresh they are. A source that failed is said, never shown as zero. */
export function WorkNotes({ data, onReload }: { data: WorkHead; onReload: () => void }) {
  const [open, setOpen] = useState(false);
  const { booking, mango } = data.sources;
  return (
    <>
      {data.incomplete && <IncompleteNotice missing={data.missing} onReload={onReload} />}
      {booking.error && <Alert severity="warning" sx={{ mb: 2 }}>Booking could not be read, so rooms held or given up there are missing from Holding and Cancel Holding.</Alert>}
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          From the sellers&apos; reports, office visits, the phone log and the deal board.{' '}
          {mango.connected ? `Sales from Mango${mango.syncedAt ? `, read ${formatDateTime(mango.syncedAt)}` : ''}.` : 'Mango is not connected: sales come from the deal board.'}
          {booking.connected && !booking.error && booking.readAt ? ` Rooms from Booking, read ${formatDateTime(booking.readAt)}.` : ''}
          {data.sees === 'self' ? ' You see your own work.' : data.sees === 'team' ? ' You see the work of your team.' : ''}
        </Typography>
        <Button size="small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Hide' : 'What each number counts'}</Button>
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Box component="dl" sx={{ m: 0, mb: 2, p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1.5, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '180px 1fr' }, columnGap: 2, rowGap: { xs: 0.25, sm: 0.75 } }}>
          {[...data.kinds, {
            key: 'messages', label: 'Messages',
            counts: 'Text Agency and Agency Texted Us count what the sellers report. Stored chats belong to a customer, not to an agency, so they cannot be counted here.',
          }].map((k) => [
            <Typography key={`${k.key}-t`} component="dt" sx={{ fontWeight: 700, fontSize: 14, mt: { xs: 1, sm: 0 } }}>{k.label}</Typography>,
            <Typography key={`${k.key}-d`} component="dd" sx={{ m: 0, fontSize: 14, color: 'text.secondary' }}>{k.counts}</Typography>,
          ])}
        </Box>
      </Collapse>
    </>
  );
}

export type Sort = { key: string; desc: boolean };
/** Numbers start at the largest, words at A. A second press turns the order around. */
export const nextSort = (s: Sort, key: string, words = false): Sort => (s.key === key ? { key, desc: !s.desc } : { key, desc: !words });
export const compare = (a: string | number | null | undefined, b: string | number | null | undefined) =>
  (typeof a === 'number' || typeof b === 'number' ? Number(a ?? 0) - Number(b ?? 0) : String(a ?? '').localeCompare(String(b ?? '')));

/** The value of a column: a kind of work, the sales in baht, the reports missing or the last day. */
export const sumValue = (s: WorkSums, key: string): number | string | null =>
  (key === 'soldValue' ? s.soldValue : key === 'reportsMissing' ? s.reportsMissing : key === 'lastDate' ? s.lastDate : s.counts[key] ?? 0);
export const anyWork = (s: WorkSums) => Object.values(s.counts).some((n) => n > 0);
export const times = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
