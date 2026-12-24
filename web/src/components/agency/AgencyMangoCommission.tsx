import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { usePageState } from '../../hooks/usePageState';
import { TableSkeletonBlock } from '../Skeletons';
import { formatDate, formatMoney } from '../../utils/format';

/**
 * This agency's commission as Mango reports it (owner, 2026-12-05: "in all agency need to show the
 * commission amount, connected to the Mango report, the data history, day by day").
 *
 * Read from the commission reports imported on Agencies → Mango Commission; credited to this agency
 * through the same Mango agent link as Agency Sales, which is listed so a reader can see what was
 * matched. Managers and admins only, like the server.
 */

interface Row { id: string; date: string; project: string | null; unit: string | null; customer: string | null; ref: string | null; note: string | null; agent: string | null; amount: number }
interface Data {
  definition: string; from: string; to: string; importedAt: string | null; importedTo: string | null;
  agents: { agentCode: string | null; name: string | null; manual: boolean }[];
  total: number; lines: number; capped?: boolean;
  days: { date: string; total: number; lines: number }[];
  months: { month: string; total: number }[];
  rows: Row[];
}

const money = (v: number) => formatMoney(v, 2);
const monthName = (ym: string) => formatDate(`${ym}-01`, { month: 'short', year: 'numeric' });

export default function AgencyMangoCommission({ agencyId }: { agencyId: string }) {
  const [from, setFrom] = usePageState('agencyMangoComm.from', '');
  const [to, setTo] = usePageState('agencyMangoComm.to', '');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [pickedDay, setPickedDay] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setError('');
    api.get<Data>(`/mango-commission/agency/${agencyId}`, { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } })
      .then((r) => { if (!stale) { setData(r.data); setPickedDay(null); } })
      .catch((e) => { if (!stale) setError(errMsg(e)); });
    return () => { stale = true; };
  }, [agencyId, from, to]);

  const shownRows = useMemo(() => (data?.rows ?? []).filter((r) => !pickedDay || r.date === pickedDay), [data, pickedDay]);

  return (
    <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Commission from Mango</Typography>
        {data && <Chip color="success" label={money(data.total)} />}
        {data && <Chip variant="outlined" size="small" label={`${data.lines} ${data.lines === 1 ? 'line' : 'lines'}`} />}
        <Box sx={{ flex: 1 }} />
        <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
        <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
        {(from || to) && <Button size="small" onClick={() => { setFrom(''); setTo(''); }}>All history</Button>}
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!error && !data && <TableSkeletonBlock rows={4} />}
      {data && !data.importedAt && (
        <Alert severity="info">
          No Mango commission report imported yet. Import it on{' '}
          <Link component={RouterLink} to="/agencies?section=commission">Agencies → Mango Commission</Link>.
        </Alert>
      )}
      {data && data.importedAt && !data.agents.length && (
        <Alert severity="info">
          No commission for this agency in the imported Mango reports. If Mango spells this agency differently, link it on{' '}
          <Link component={RouterLink} to="/agencies?section=sales">Agencies → Agency Sales</Link>.
        </Alert>
      )}
      {data && data.agents.length > 0 && (
        <>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
            In Mango as {data.agents.map((a) => `${a.name ?? '—'}${a.agentCode ? ` (${a.agentCode})` : ''}${a.manual ? ', linked by hand' : ''}`).join('; ')}.
            {' '}Imported up to {formatDate(data.importedTo)}. {data.definition}
          </Typography>
          {data.months.length > 0 && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              {data.months.map((m) => <Chip key={m.month} size="small" variant="outlined" label={`${monthName(m.month)}: ${money(m.total)}`} />)}
            </Stack>
          )}
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems="flex-start">
            <Paper variant="outlined" sx={{ minWidth: 260, maxHeight: 420, overflowY: 'auto' }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Day</TableCell><TableCell align="right">Lines</TableCell><TableCell align="right">Commission</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {data.days.map((d) => (
                    <TableRow key={d.date} hover selected={pickedDay === d.date} sx={{ cursor: 'pointer' }}
                      onClick={() => setPickedDay(pickedDay === d.date ? null : d.date)}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(d.date)}</TableCell>
                      <TableCell align="right">{d.lines}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(d.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                <Typography variant="caption" color="text.secondary">
                  {pickedDay ? `Lines on ${formatDate(pickedDay)}` : 'Every line'}{data.capped ? ' (the newest 5,000)' : ''}
                </Typography>
                {pickedDay && <Button size="small" onClick={() => setPickedDay(null)}>Show every day</Button>}
              </Stack>
              <Paper variant="outlined" sx={{ overflowX: 'auto', maxHeight: 420 }}>
                <Table size="small" stickyHeader sx={{ minWidth: 640, '& td': { whiteSpace: 'nowrap' } }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <TableCell>Date</TableCell><TableCell>Project</TableCell><TableCell>Unit</TableCell><TableCell>Customer</TableCell>
                    <TableCell>Document</TableCell><TableCell align="right">Commission</TableCell><TableCell>Note</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {shownRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{formatDate(r.date)}</TableCell>
                        <TableCell>{r.project ?? '—'}</TableCell>
                        <TableCell>{r.unit ?? '—'}</TableCell>
                        <TableCell>{r.customer ?? '—'}</TableCell>
                        <TableCell>{r.ref ?? '—'}</TableCell>
                        <TableCell align="right" sx={{ color: r.amount < 0 ? 'error.main' : undefined }}>{money(r.amount)}</TableCell>
                        <TableCell sx={{ maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.note ?? ''}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Paper>
            </Box>
          </Stack>
        </>
      )}
    </Paper>
  );
}
