import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Avatar, AvatarGroup, Box, Button, Chip, LinearProgress, Link as MuiLink, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Tooltip, Typography,
} from '@mui/material';
import PauseCircleOutlineRoundedIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import { api, errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import LoadError from './LoadError';
import { RowNoCell, RowNoHead } from './RowNo';
import RecordActions from './RecordActions';
import StaffName from './StaffName';
import { formatDate, formatMoney } from '../utils/format';
import { businessToday } from '../utils/today';
import HoldFollowUpDialog, { DEADLINE_COLOR, deadlineText, type HoldDealInfo, type HoldSummary } from './holding/HoldFollowUpDialog';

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
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

interface Released {
  days: number; sold: number; cancelled: number;
  rows: { dealId: string; bookingNo: string; outcome: 'sold' | 'cancelled'; stage: string; reason: string | null; at: string; by: string | null;
    customer: string | null; project: string | null; room: string | null; agencyId: string | null; agency: string | null;
    sale: { id: string; name: string; photoUrl: string | null } | null }[];
}

export default function BoardHoldingPanel() {
  const [rows, setRows] = useState<HoldRow[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [side, setSide] = useState<HoldRow['side'] | ''>('');
  // the follow-up side of each row (owner, 2026-12-05): faces, deadline, why, follow-ups
  const [follow, setFollow] = useState<Map<string, HoldSummary>>(new Map());
  // the hold opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [opened, setOpened] = usePageState<HoldDealInfo | null>('boardHold.opened', null, { step: true });
  const [released, setReleased] = useState<Released | null>(null);
  const [showReleased, setShowReleased] = usePageState('boardHold.showReleased', false);

  useEffect(() => {
    let alive = true;
    setRows(null); setError('');
    const today = businessToday();
    api.get<{ holding?: HoldRow[] }>('/reports/period-snapshot/rows', { params: { figure: 'holding', from: today, to: today } })
      .then((r) => { if (alive) setRows(r.data.holding ?? []); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [retry]);

  useEffect(() => {
    if (!rows?.length) { setFollow(new Map()); return; }
    let alive = true;
    api.get<{ rows: HoldSummary[] }>('/holds/summary', { params: { ids: rows.slice(0, 300).map((r) => r.id).join(',') } })
      .then((r) => { if (alive) setFollow(new Map((r.data.rows ?? []).map((x) => [x.dealId, x]))); })
      .catch(() => { if (alive) setFollow(new Map()); });
    api.get<Released>('/holds/released', { params: { days: 30 } }).then((r) => { if (alive) setReleased(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [rows]);
  const openHold = (h: HoldRow) => setOpened({ id: h.id, bookingNo: h.bookingNo, customer: h.customer, project: h.project, room: h.room, agency: h.agency });
  // past the deadline first, then the nearest deadline, then the rest as the report sorted them
  const urgency = (id: string) => {
    const f = follow.get(id);
    if (!f || f.state === 'none' || f.days === null) return 9999;
    return f.days;
  };

  const count = useMemo(() => {
    const c = { holding: 0, reservation: 0, unsorted: 0, units: 0, value: 0 };
    for (const r of rows ?? []) { c[r.side]++; c.units += r.units; c.value += r.value; }
    return c;
  }, [rows]);
  const shown = (rows ?? []).filter((r) => !side || r.side === side)
    .map((r, i) => ({ r, i })).sort((a, b) => urgency(a.r.id) - urgency(b.r.id) || a.i - b.i).map((x) => x.r);
  const overdue = (rows ?? []).filter((r) => follow.get(r.id)?.state === 'overdue').length;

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
        {overdue > 0 && <Chip size="small" color="error" label={`${overdue} past the deadline`} />}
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
                    <RowNoHead /><TableCell>Since</TableCell><TableCell>Deadline</TableCell><TableCell>Deal</TableCell><TableCell>Agency / agent</TableCell>
                    <TableCell>Customer</TableCell><TableCell>Project / room</TableCell><TableCell align="right">Value</TableCell>
                    <TableCell>Sale / closer</TableCell><TableCell>Why on hold</TableCell><TableCell>Follow-ups</TableCell>
                    <TableCell>Status</TableCell><TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((h, i) => { const f = follow.get(h.id); return (
                    <TableRow key={h.id} hover>
                      <RowNoCell n={i + 1} />
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{h.since ? formatDate(h.since) : '—'}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {f ? (
                          <Tooltip title={f.deadline ? `Deadline ${formatDate(f.deadline)}` : 'Set the deadline in Follow up'}>
                            <Chip size="small" clickable onClick={() => openHold(h)} color={DEADLINE_COLOR[f.state]}
                              variant={f.state === 'none' ? 'outlined' : 'filled'} label={deadlineText(f)} />
                          </Tooltip>
                        ) : '—'}
                      </TableCell>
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
                        <Stack direction="row" spacing={1} alignItems="center">
                          <AvatarGroup max={2} sx={{ '& .MuiAvatar-root': { width: 40, height: 40, fontSize: 14 } }}>
                            {[f?.sale, f?.closer].filter((p): p is NonNullable<typeof p> => !!p).map((p) => (
                              <Avatar key={p.id} src={p.photoUrl ?? undefined} alt={p.name}>{initials(p.name)}</Avatar>
                            ))}
                          </AvatarGroup>
                          <Box>
                            {h.sale}
                            {h.closer !== '—' && <Typography variant="caption" color="text.secondary" display="block">Closer: {h.closer}</Typography>}
                          </Box>
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 220 }}>
                        {f?.holdNote
                          ? <Typography variant="body2" sx={{ cursor: 'pointer', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                              onClick={() => openHold(h)}>{f.holdNote}</Typography>
                          : <Button size="small" color={f?.state === 'overdue' ? 'error' : 'primary'} onClick={() => openHold(h)}>Say why</Button>}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Button size="small" variant="outlined" onClick={() => openHold(h)}>
                          {f ? `Customer ${f.followUps.customer} · Agency ${f.followUps.agency}${f.comments ? ` · 💬 ${f.comments}` : ''}` : 'Follow up'}
                        </Button>
                      </TableCell>
                      <TableCell><Chip size="small" label={h.status} color={SIDE_COLOR[h.side]} variant="outlined" /></TableCell>
                      <TableCell>
                        <RecordActions r={{ link: h.link, openLabel: 'Open deal', dealId: h.id, agencyId: h.agencyId, agencyName: h.agency, leadId: h.leadId, customerName: h.customer === '—' ? null : h.customer }} />
                      </TableCell>
                    </TableRow>
                  ); })}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {/* Sold or cancelled out of the hold lately, and why (owner: "show why in the reports") */}
          {released && (released.sold + released.cancelled > 0) && (
            <Box sx={{ mt: 2 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Left the hold in the last {released.days} days</Typography>
                <Chip size="small" color="success" label={`Sold ${released.sold}`} />
                <Chip size="small" color="error" label={`Cancelled ${released.cancelled}`} />
                <Button size="small" onClick={() => setShowReleased((v) => !v)}>{showReleased ? 'Hide' : 'Show with reasons'}</Button>
              </Stack>
              {showReleased && (
                <Table size="small" sx={{ mt: 1 }}>
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                      <TableCell>When</TableCell><TableCell>Deal</TableCell><TableCell>Customer / room</TableCell><TableCell>Agency</TableCell>
                      <TableCell>Seller</TableCell><TableCell>Outcome</TableCell><TableCell>Why</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {released.rows.map((x) => (
                      <TableRow key={x.dealId} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(x.at)}{x.by ? <Typography variant="caption" display="block" color="text.secondary">by {x.by}</Typography> : null}</TableCell>
                        <TableCell><MuiLink component={RouterLink} to={`/deals?open=${x.dealId}`} underline="hover">{x.bookingNo}</MuiLink></TableCell>
                        <TableCell>{x.customer ?? '—'}<Typography variant="caption" display="block" color="text.secondary">{[x.project, x.room].filter(Boolean).join(' · ')}</Typography></TableCell>
                        <TableCell>{x.agencyId ? <MuiLink component={RouterLink} to={`/agencies/${x.agencyId}`} underline="hover">{x.agency ?? 'Agency'}</MuiLink> : '—'}</TableCell>
                        <TableCell>{x.sale ? <StaffName name={x.sale.name} userId={x.sale.id} photoUrl={x.sale.photoUrl} /> : '—'}</TableCell>
                        <TableCell><Chip size="small" color={x.outcome === 'sold' ? 'success' : 'error'} label={x.stage} /></TableCell>
                        <TableCell sx={{ maxWidth: 280 }}>{x.reason ?? (x.outcome === 'cancelled' ? 'No reason given' : '—')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Box>
          )}
        </Box>
      )}
      <HoldFollowUpDialog deal={opened} onClose={() => setOpened(null)} onChanged={() => setRetry((n) => n + 1)} />
    </Paper>
  );
}
