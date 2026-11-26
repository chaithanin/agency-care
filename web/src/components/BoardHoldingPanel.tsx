import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Chip, LinearProgress, Link as MuiLink, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Typography,
} from '@mui/material';
import PauseCircleOutlineRoundedIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import { api, errMsg } from '../api/client';
import LoadError from './LoadError';
import RecordActions from './RecordActions';
import { formatDate, formatMoney } from '../utils/format';
import { businessToday } from '../utils/today';

/**
 * The units on hold now, from the deal board (owner, 2026-11-26: the Holding tab read 0 everywhere —
 * "link it to our system, the agency system and Mango").
 *
 * The tab's own table is the Holding Units register (deposits, refunds, expiry), which nobody fills
 * in, so it said 0 while the board had deals sitting in Holding / Reservation. The owner chose the
 * board's answer for "on hold" on 2026-11-26 (deals/holding-bucket.rules.ts), and this panel reads it
 * through the same route the report strip and CRM 360° use, so the three can never disagree.
 *
 * Each row links to its deal, its agency, and a task. A hold leaves this list when the deal moves
 * on; once Mango records the booking it is a sale, and shows on the Sold Deals tab against Mango.
 */
interface HoldRow {
  id: string; bookingNo: string | null; side: 'holding' | 'reservation' | 'unsorted'; status: string;
  agencyId: string | null; agency: string; agent: string; customer: string; leadId: string | null;
  project: string; room: string; roomType: string; value: number; units: number;
  sale: string; closer: string; since: string | null; link: string;
}

const SIDE_COLOR: Record<HoldRow['side'], 'warning' | 'info' | 'default'> = { holding: 'warning', reservation: 'info', unsorted: 'default' };

export default function BoardHoldingPanel() {
  const [rows, setRows] = useState<HoldRow[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [side, setSide] = useState<HoldRow['side'] | ''>('');

  useEffect(() => {
    let alive = true;
    setRows(null); setError('');
    const today = businessToday();
    api.get<{ holding?: HoldRow[] }>('/reports/period-snapshot/rows', { params: { figure: 'holding', from: today, to: today } })
      .then((r) => { if (alive) setRows(r.data.holding ?? []); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [retry]);

  const count = useMemo(() => {
    const c = { holding: 0, reservation: 0, unsorted: 0, units: 0, value: 0 };
    for (const r of rows ?? []) { c[r.side]++; c.units += r.units; c.value += r.value; }
    return c;
  }, [rows]);
  const shown = (rows ?? []).filter((r) => !side || r.side === side);

  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden', mb: 2 }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <PauseCircleOutlineRoundedIcon color="warning" fontSize="small" />
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>On hold now — from the Deals board</Typography>
          <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.4 }}>
            Deals in the Holding / Reservation column · the same figure as the report strip and CRM 360° · once Mango records the booking it moves to Sold Deals
          </Typography>
        </Box>
        {rows && <Chip size="small" color="warning" label={`${rows.length} deal${rows.length === 1 ? '' : 's'}`} />}
      </Stack>
      {!rows && !error && <LinearProgress />}
      {error && <Box sx={{ p: 2 }}><LoadError what="the deals on hold" error={error} compact onRetry={() => setRetry((n) => n + 1)} /></Box>}
      {rows && (
        <Box sx={{ p: 2 }}>
          <Stack direction="row" gap={0.75} flexWrap="wrap" mb={1.5} alignItems="center">
            <Chip size="small" label={`All · ${rows.length}`} onClick={() => setSide('')} color={!side ? 'primary' : 'default'} variant={!side ? 'filled' : 'outlined'} />
            {(['holding', 'reservation', 'unsorted'] as const).filter((s) => count[s] > 0).map((s) => (
              <Chip key={s} size="small" label={`${s === 'unsorted' ? 'Not sorted' : s[0].toUpperCase() + s.slice(1)} · ${count[s]}`}
                onClick={() => setSide(s)} color={side === s ? 'primary' : 'default'} variant={side === s ? 'filled' : 'outlined'} />
            ))}
            <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              {count.units} unit(s) · {formatMoney(count.value)}
            </Typography>
          </Stack>
          {!shown.length ? (
            <Typography variant="body2" color="text.secondary">No deal is on hold on the board.</Typography>
          ) : (
            <TableContainer sx={{ overflowX: 'auto', maxHeight: 480 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper', whiteSpace: 'nowrap' } }}>
                    <TableCell>Since</TableCell><TableCell>Deal</TableCell><TableCell>Agency / agent</TableCell>
                    <TableCell>Customer</TableCell><TableCell>Project / room</TableCell><TableCell align="right">Value</TableCell>
                    <TableCell>Sale / closer</TableCell><TableCell>Status</TableCell><TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((h) => (
                    <TableRow key={h.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{h.since ? formatDate(h.since) : '—'}</TableCell>
                      <TableCell><MuiLink component={RouterLink} to={h.link} underline="hover">{h.bookingNo ?? 'Open deal'}</MuiLink></TableCell>
                      <TableCell>
                        {h.agencyId
                          ? <MuiLink component={RouterLink} to={`/agencies/${h.agencyId}`} underline="hover">{h.agency}</MuiLink>
                          : h.agency}
                        {h.agent !== '—' && <Typography variant="caption" color="text.secondary" display="block">{h.agent}</Typography>}
                      </TableCell>
                      <TableCell>{h.customer}</TableCell>
                      <TableCell>
                        {h.project}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {[h.room, h.roomType].filter((x) => x && x !== '—').join(' · ') || '—'}{h.units > 1 ? ` · ${h.units} units` : ''}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{h.value ? formatMoney(h.value) : '—'}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {h.sale}
                        {h.closer !== '—' && <Typography variant="caption" color="text.secondary" display="block">Closer: {h.closer}</Typography>}
                      </TableCell>
                      <TableCell><Chip size="small" label={h.status} color={SIDE_COLOR[h.side]} variant="outlined" /></TableCell>
                      <TableCell>
                        <RecordActions r={{ link: h.link, openLabel: 'Open deal', dealId: h.id, agencyId: h.agencyId, agencyName: h.agency, leadId: h.leadId, customerName: h.customer === '—' ? null : h.customer }} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Box>
      )}
    </Paper>
  );
}
