import { ReactNode, useEffect, useMemo, useState } from 'react';
import {
  Avatar, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, InputAdornment, LinearProgress, MenuItem,
  Stack, Table, TableBody, TableCell, TableHead, TableRow, TableSortLabel, TextField, Tooltip, Typography,
} from '@mui/material';
import { Close, Search } from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import { formatDate, formatDateTime, formatMoney } from '../../utils/format';

/* ───────────────────────── shared bits ───────────────────────── */

export interface SellerCard { id: string; name: string; photoUrl: string | null }
export interface NewLeadRow {
  id: string; name: string; type: string; phone: string; email: string; nationality: string; agency: string; agencyId: string | null;
  sales: string; sellers: SellerCard[]; status: string; followUpPlan: string; followUpDate: string | null;
  reportText: string; reportAt: string | null; reportBy: string; origin: 'manual' | 'imported'; interestedProject: string; registered: string;
}
export interface HoldingRow {
  id: string; bookingNo: string; customer: string; phone: string; email: string; nationality: string; leadId: string | null;
  agency: string; agencyId: string | null; project: string; unit: string; value: number | null; bookingFee: number | null; quota: string;
  bookingDate: string; sales: string; saleEmployeeId: string | null; salePhoto: string | null; closer: string;
  stage: string; stageLabel: string; subStatus: string; reportStatus: string; followUpPlan: string; followUpDate: string | null; followUpOverdue: boolean;
  reportText: string; reportAt: string | null; reportBy: string; paymentDeadline: string | null; deadlineSource: 'payment' | 'expected_close' | null;
  overdue: boolean; origin: 'manual' | 'imported';
}
interface DealStage { key: string; label: string; isWon?: boolean; isLost?: boolean }

const MERGED_STAGE = 'holding_reservation';
const fmtShort = (s: string) => formatDate(s, { day: '2-digit', month: 'short' });
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const toInputDate = (d: Date) => d.toISOString().slice(0, 10);
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** "2d 4h left" / "Overdue 3h 10m" from a deadline. */
export function remaining(deadline: string | null, now: number): { label: string; overdue: boolean; soon: boolean } | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - now;
  const abs = Math.abs(ms);
  const d = Math.floor(abs / 86400000), h = Math.floor((abs % 86400000) / 3600000), m = Math.floor((abs % 3600000) / 60000);
  const txt = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  return ms < 0 ? { label: `Overdue ${txt}`, overdue: true, soon: false } : { label: `${txt} left`, overdue: false, soon: ms < 3 * 86400000 };
}

function SellerCell({ name, photo, to }: { name: string; photo?: string | null; to?: string | null }) {
  if (!name || name === '—') return <Typography variant="caption" color="text.disabled">—</Typography>;
  const body = (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <Avatar src={photo || undefined} sx={{ width: 24, height: 24, fontSize: 10, bgcolor: 'primary.main' }}>{initials(name)}</Avatar>
      <Typography variant="caption" sx={{ lineHeight: 1.2 }}>{name}</Typography>
    </Stack>
  );
  return to ? <Box component={Link} to={to} onClick={(e) => e.stopPropagation()} sx={{ color: 'inherit', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{body}</Box> : body;
}

function SellerList({ sellers, fallback }: { sellers: SellerCard[]; fallback: string }) {
  if (!sellers.length) return <SellerCell name={fallback} />;
  return (
    <Stack spacing={0.5}>
      {sellers.map((s) => <SellerCell key={s.id} name={s.name} photo={s.photoUrl} to={`/employees/${s.id}/file`} />)}
    </Stack>
  );
}

const OriginChip = ({ origin }: { origin: 'manual' | 'imported' }) => (
  <Chip size="small" variant="outlined" color={origin === 'imported' ? 'info' : 'default'} label={origin === 'imported' ? 'Auto-imported' : 'Manual'} sx={{ height: 18, fontSize: 10 }} />
);

function Contact({ phone, email }: { phone: string; email: string }) {
  if (!phone && !email) return <Typography variant="caption" color="text.disabled">—</Typography>;
  return (
    <Stack>
      {phone && <Typography variant="caption">{phone}</Typography>}
      {email && <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all' }}>{email}</Typography>}
    </Stack>
  );
}

const ReportText = ({ text, by, at }: { text: string; by?: string; at?: string | null }) => (
  text ? (
    <Tooltip title={<Box sx={{ whiteSpace: 'pre-wrap' }}>{text}{by || at ? `\n— ${[by, at ? formatDate(at) : ''].filter(Boolean).join(' · ')}` : ''}</Box>}>
      <Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', maxWidth: 240 }}>{text}</Typography>
    </Tooltip>
  ) : <Typography variant="caption" color="text.disabled">—</Typography>
);

function DateRange({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return (
    <>
      <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
      <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
    </>
  );
}

const searchField = (q: string, setQ: (v: string) => void, placeholder: string) => (
  <TextField size="small" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 220 }}
    InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
);

const matchAll = (q: string, hay: string) => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); const h = hay.toLowerCase(); return w.every((x) => h.includes(x)); };

/* ───────────────────────── New Leads ───────────────────────── */

export function NewLeadsDialog({ open, onClose, initialFrom, initialTo, query }: { open: boolean; onClose: () => void; initialFrom: string; initialTo: string; query: { team?: string; seller?: string } }) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<NewLeadRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<NewLeadRow | null>(null);

  useEffect(() => { if (open) { setFrom(initialFrom); setTo(initialTo); setQ(''); } }, [open]); // eslint-disable-line
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    const p = new URLSearchParams({ from, to });
    if (query.team) p.set('team', query.team);
    if (query.seller) p.set('seller', query.seller);
    api.get<NewLeadRow[]>(`/dashboard/new-leads?${p}`).then((r) => alive && setRows(r.data ?? [])).catch((e) => { if (alive) { setRows([]); toast.error(errMsg(e)); } }).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [open, from, to, query.team, query.seller]);

  const shown = useMemo(() => rows.filter((r) => !q.trim() || matchAll(q, [r.name, r.phone, r.email, r.nationality, r.agency, r.sales, r.type, r.status, r.interestedProject, r.reportText, r.origin].join(' '))), [rows, q]);

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth>
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography fontWeight={700}>New Leads Registered ({shown.length}{shown.length !== rows.length ? ` / ${rows.length}` : ''})
              <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{from === to ? formatDate(from) : `${fmtShort(from)} – ${formatDate(to)}`}</Typography>
            </Typography>
            <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close"><Close /></IconButton></Tooltip>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
            <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />
            {searchField(q, setQ, 'Search name, phone, email, agency, seller, report…')}
          </Stack>
        </DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          {loading && <LinearProgress sx={{ mb: 1 }} />}
          <Table size="small" stickyHeader>
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Name</TableCell><TableCell>Contact</TableCell><TableCell>Type / Agency</TableCell><TableCell>Registered</TableCell>
              <TableCell>Sales</TableCell><TableCell>Status / Follow-up</TableCell><TableCell>Latest report</TableCell><TableCell>Source</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer', verticalAlign: 'top' }} onClick={() => setInfo(r)}>
                  <TableCell sx={{ fontWeight: 600 }}>{r.name}{r.nationality && <Typography variant="caption" color="text.secondary" display="block">{r.nationality}</Typography>}</TableCell>
                  <TableCell><Contact phone={r.phone} email={r.email} /></TableCell>
                  <TableCell><Typography variant="caption" display="block">{r.type}</Typography>{r.agency && <Typography variant="caption" color="text.secondary" display="block">{r.agency}</Typography>}</TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{fmtShort(r.registered)}</Typography></TableCell>
                  <TableCell><SellerList sellers={r.sellers} fallback={r.sales} /></TableCell>
                  <TableCell>
                    <Typography variant="caption" display="block" fontWeight={600}>{r.status || '—'}</Typography>
                    {(r.followUpPlan || r.followUpDate) && <Typography variant="caption" color="text.secondary" display="block">{[r.followUpPlan, r.followUpDate ? formatDate(r.followUpDate) : ''].filter(Boolean).join(' · ')}</Typography>}
                  </TableCell>
                  <TableCell><ReportText text={r.reportText} by={r.reportBy} at={r.reportAt} /></TableCell>
                  <TableCell><OriginChip origin={r.origin} /></TableCell>
                </TableRow>
              ))}
              {!loading && shown.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ color: 'text.secondary', py: 3 }}>No new leads in this range</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>Click a lead to see its details.</Typography>
        </DialogContent>
      </Dialog>

      <Dialog open={!!info} onClose={() => setInfo(null)} maxWidth="xs" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Lead Details</Typography><Tooltip title="Close"><IconButton onClick={() => setInfo(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          {info && (
            <Stack spacing={1.25}>
              <Box>
                <Typography variant="h6" fontWeight={800}>{info.name}</Typography>
                <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}><Chip size="small" label={info.type} variant="outlined" /><OriginChip origin={info.origin} /></Stack>
              </Box>
              {([
                ['Phone', info.phone], ['Email', info.email], ['Nationality', info.nationality], ['Agency', info.agency],
                ['Assigned Sales', info.sales], ['Status', info.status],
                ['Follow-up plan', [info.followUpPlan, info.followUpDate ? formatDate(info.followUpDate) : ''].filter(Boolean).join(' · ')],
                ['Interested Project', info.interestedProject], ['Registered', formatDate(info.registered)],
                ['Latest report', info.reportText ? `${info.reportText}\n— ${[info.reportBy, info.reportAt ? formatDate(info.reportAt) : ''].filter(Boolean).join(' · ')}` : ''],
              ] as [string, string][]).filter(([, v]) => v && v.trim()).map(([lab, v]) => (
                <Box key={lab}><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{lab}</Typography><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{v}</Typography></Box>
              ))}
              <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                <Button component={Link} to={`/customers/${info.id}`} variant="outlined" size="small">→ Open full lead</Button>
                {info.agencyId && <Button component={Link} to={`/agencies/${info.agencyId}`} variant="outlined" size="small">→ Agency profile</Button>}
              </Stack>
            </Stack>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ───────────────────────── Holding Deals ───────────────────────── */

type Quick = 'all' | 'overdue' | 'soon' | 'none';

export function HoldingDialog({ open, onClose, query, titleExtra }: { open: boolean; onClose: () => void; query: { team?: string; seller?: string }; titleExtra?: ReactNode }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState<Quick>('all');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [rows, setRows] = useState<HoldingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<HoldingRow | null>(null);
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => { if (!open) return; const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, [open]);
  useEffect(() => { if (open) { setFrom(''); setTo(''); setQ(''); setQuick('all'); } }, [open]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    const p = new URLSearchParams();
    if (query.team) p.set('team', query.team);
    if (query.seller) p.set('seller', query.seller);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    api.get<HoldingRow[]>(`/dashboard/holding?${p}`).then((r) => alive && setRows(r.data ?? [])).catch((e) => { if (alive) { setRows([]); toast.error(errMsg(e)); } }).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [open, from, to, query.team, query.seller, reload]);

  const shown = useMemo(() => {
    const list = rows.filter((r) => {
      if (q.trim() && !matchAll(q, [r.customer, r.phone, r.email, r.nationality, r.agency, r.project, r.unit, r.sales, r.closer, r.bookingNo, r.stageLabel, r.reportStatus, r.reportText, r.followUpPlan, r.origin].join(' '))) return false;
      const rem = remaining(r.paymentDeadline, now);
      if (quick === 'overdue') return !!rem?.overdue;
      if (quick === 'soon') return !!rem && !rem.overdue && rem.soon;
      if (quick === 'none') return !r.paymentDeadline;
      return true;
    });
    // soonest deadline first (overdue on top); rows without a deadline last
    return list.sort((a, b) => {
      const x = a.paymentDeadline ? new Date(a.paymentDeadline).getTime() : Infinity;
      const y = b.paymentDeadline ? new Date(b.paymentDeadline).getTime() : Infinity;
      if (x === y) return 0;
      if (x === Infinity) return 1;
      if (y === Infinity) return -1;
      return dir === 'asc' ? x - y : y - x;
    });
  }, [rows, q, quick, dir, now]);

  const overdueCount = useMemo(() => rows.filter((r) => remaining(r.paymentDeadline, now)?.overdue).length, [rows, now]);

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth>
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography fontWeight={700}>Holding Deals ({shown.length}{shown.length !== rows.length ? ` / ${rows.length}` : ''}){titleExtra}
              {overdueCount > 0 && <Chip size="small" color="error" label={`${overdueCount} overdue`} sx={{ ml: 1, height: 20 }} />}
            </Typography>
            <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close"><Close /></IconButton></Tooltip>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
            <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />
            <TextField size="small" select label="Deadline" value={quick} onChange={(e) => setQuick(e.target.value as Quick)} sx={{ width: 160 }}>
              <MenuItem value="all">All</MenuItem><MenuItem value="overdue">Overdue</MenuItem><MenuItem value="soon">Due in ≤ 3 days</MenuItem><MenuItem value="none">No deadline set</MenuItem>
            </TextField>
            {searchField(q, setQ, 'Search customer, phone, email, agency, project, seller, report…')}
          </Stack>
          <Typography variant="caption" color="text.disabled">Date range filters the booking date. Leave empty to show every current holding.</Typography>
        </DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          {loading && <LinearProgress sx={{ mb: 1 }} />}
          <Table size="small" stickyHeader>
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Customer</TableCell><TableCell>Agency</TableCell><TableCell>Project</TableCell><TableCell align="right">Value</TableCell>
              <TableCell>Sales</TableCell><TableCell>Status / Follow-up</TableCell>
              <TableCell sortDirection={dir}><TableSortLabel active direction={dir} onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')}>Payment deadline</TableSortLabel></TableCell>
              <TableCell>Latest report</TableCell><TableCell>Source</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {shown.map((r) => {
                const rem = remaining(r.paymentDeadline, now);
                return (
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer', verticalAlign: 'top' }} onClick={() => setInfo(r)}>
                    <TableCell sx={{ fontWeight: 600 }}>
                      {r.customer}
                      {r.nationality && <Typography variant="caption" color="text.secondary" display="block">{r.nationality}</Typography>}
                      <Contact phone={r.phone} email={r.email} />
                    </TableCell>
                    <TableCell>
                      {r.agencyId
                        ? <Typography variant="caption" component={Link} to={`/agencies/${r.agencyId}`} onClick={(e) => e.stopPropagation()} sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{r.agency}</Typography>
                        : <Typography variant="caption">{r.agency || '—'}</Typography>}
                    </TableCell>
                    <TableCell><Typography variant="caption" display="block">{r.project || '—'}</Typography>{r.unit && <Typography variant="caption" color="text.secondary">{r.unit}</Typography>}</TableCell>
                    <TableCell align="right"><Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(r.value)}</Typography></TableCell>
                    <TableCell><SellerCell name={r.sales} photo={r.salePhoto} to={r.saleEmployeeId ? `/employees/${r.saleEmployeeId}/file` : null} /></TableCell>
                    <TableCell>
                      <Chip size="small" label={r.stageLabel + (r.stage === MERGED_STAGE ? ` · ${r.subStatus === 'reservation' ? 'Reservation' : 'Holding'}` : '')} sx={{ height: 20, fontSize: 11 }} />
                      {(r.followUpPlan || r.followUpDate) && (
                        <Typography variant="caption" display="block" color={r.followUpOverdue ? 'error.main' : 'text.secondary'} sx={{ mt: 0.25 }}>
                          {[r.followUpPlan, r.followUpDate ? `${r.followUpOverdue ? 'Overdue · ' : ''}${formatDate(r.followUpDate)}` : ''].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {r.paymentDeadline ? (
                        <>
                          <Typography variant="caption" display="block">{formatDateTime(r.paymentDeadline)}</Typography>
                          <Chip size="small" color={rem?.overdue ? 'error' : rem?.soon ? 'warning' : 'success'} variant={rem?.overdue ? 'filled' : 'outlined'} label={rem?.label} sx={{ height: 20, fontSize: 11, mt: 0.25 }} />
                          {r.deadlineSource === 'expected_close' && <Typography variant="caption" color="text.disabled" display="block" sx={{ fontSize: 10 }}>from expected close date</Typography>}
                        </>
                      ) : <Typography variant="caption" color="text.disabled">Not set</Typography>}
                    </TableCell>
                    <TableCell><ReportText text={r.reportText} by={r.reportBy} at={r.reportAt} /></TableCell>
                    <TableCell><OriginChip origin={r.origin} /></TableCell>
                  </TableRow>
                );
              })}
              {!loading && shown.length === 0 && <TableRow><TableCell colSpan={9} align="center" sx={{ color: 'text.secondary', py: 3 }}>No holding deals</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>Click a deal to see its details and update its status.</Typography>
        </DialogContent>
      </Dialog>
      <HoldingDetail row={info} now={now} onClose={() => setInfo(null)} onSaved={() => { setInfo(null); setReload((n) => n + 1); }} />
    </>
  );
}

function HoldingDetail({ row, now, onClose, onSaved }: { row: HoldingRow | null; now: number; onClose: () => void; onSaved: () => void }) {
  const [stages, setStages] = useState<DealStage[]>([]);
  const [stage, setStage] = useState('');
  const [sub, setSub] = useState('holding');
  const [reason, setReason] = useState('');
  const [deadline, setDeadline] = useState('');
  const [follow, setFollow] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get<DealStage[]>('/deals/stages').then((r) => setStages(r.data ?? [])).catch(() => {}); }, []);
  useEffect(() => {
    if (!row) return;
    setStage(row.stage || MERGED_STAGE); setSub(row.subStatus === 'reservation' ? 'reservation' : 'holding'); setReason('');
    setDeadline(toLocalInput(row.paymentDeadline));
    setFollow(row.followUpDate ? toInputDate(new Date(row.followUpDate)) : '');
  }, [row]);

  if (!row) return <Dialog open={false} onClose={onClose} />;
  const target = stages.find((s) => s.key === stage);
  const needsSub = stage === MERGED_STAGE;
  const stageChanged = stage !== row.stage || (needsSub && sub !== (row.subStatus === 'reservation' ? 'reservation' : 'holding'));
  const rem = remaining(row.paymentDeadline, now);

  const save = async () => {
    if (busy) return;
    if (target?.isLost && !reason.trim()) { toast.error('Please give the reason this deal was lost'); return; }
    setBusy(true);
    try {
      if (stageChanged) await api.patch(`/deals/${row.id}/stage`, { stage, ...(needsSub ? { subStatus: sub } : {}), ...(target?.isLost ? { reason: reason.trim() } : {}) });
      const patch: Record<string, unknown> = {};
      const curDeadline = toLocalInput(row.paymentDeadline);
      if (deadline !== curDeadline) patch.paymentDeadlineAt = deadline ? new Date(deadline).toISOString() : null;
      const curFollow = row.followUpDate ? toInputDate(new Date(row.followUpDate)) : '';
      if (follow !== curFollow) patch.nextFollowUpAt = follow ? new Date(follow).toISOString() : null;
      if (Object.keys(patch).length) await api.patch(`/deals/${row.id}`, patch);
      toast.success('Holding updated');
      onSaved();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Holding Deal · {row.bookingNo}</Typography><Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.25}>
          <Box>
            <Typography variant="h6" fontWeight={800}>{row.customer}</Typography>
            <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}><OriginChip origin={row.origin} />{rem && <Chip size="small" color={rem.overdue ? 'error' : rem.soon ? 'warning' : 'success'} label={`Payment: ${rem.label}`} sx={{ height: 18, fontSize: 10 }} />}</Stack>
          </Box>
          {([
            ['Phone', row.phone], ['Email', row.email], ['Nationality', row.nationality],
            ['Project / Unit', [row.project, row.unit].filter(Boolean).join(' · ')],
            ['Selling Price', row.value != null ? formatMoney(row.value) : ''], ['Booking Fee', row.bookingFee != null ? formatMoney(row.bookingFee) : ''],
            ['Quota', row.quota], ['Booking Date', row.bookingDate ? formatDate(row.bookingDate) : ''],
            ['Follow-up plan', row.followUpPlan],
            ['Latest report', row.reportText ? `${row.reportText}\n— ${[row.reportBy, row.reportAt ? formatDate(row.reportAt) : ''].filter(Boolean).join(' · ')}` : ''],
          ] as [string, string][]).filter(([, v]) => v && v.trim()).map(([lab, v]) => (
            <Box key={lab}><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{lab}</Typography><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{v}</Typography></Box>
          ))}
          <Stack direction="row" spacing={3}>
            <Box><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Agency</Typography>
              {row.agencyId ? <Typography variant="body2" component={Link} to={`/agencies/${row.agencyId}`} sx={{ color: 'primary.main' }}>{row.agency}</Typography> : <Typography variant="body2">{row.agency || '—'}</Typography>}</Box>
            <Box><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Sales{row.closer ? ' / Closer' : ''}</Typography>
              <Stack direction="row" spacing={1} alignItems="center"><SellerCell name={row.sales} photo={row.salePhoto} to={row.saleEmployeeId ? `/employees/${row.saleEmployeeId}/file` : null} />{row.closer && <Typography variant="caption">/ {row.closer}</Typography>}</Stack></Box>
          </Stack>

          <Box sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5 }}>
            <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Update holding status</Typography>
            <Stack spacing={1.25}>
              <TextField select size="small" label="Status" value={stage} onChange={(e) => setStage(e.target.value)} fullWidth>
                {stages.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
                {!stages.some((s) => s.key === stage) && <MenuItem value={stage}>{row.stageLabel}</MenuItem>}
              </TextField>
              {needsSub && (
                <TextField select size="small" label="Holding / Reservation" value={sub} onChange={(e) => setSub(e.target.value)} fullWidth>
                  <MenuItem value="holding">Holding</MenuItem><MenuItem value="reservation">Reservation</MenuItem>
                </TextField>
              )}
              {target?.isLost && <TextField size="small" label="Reason lost *" value={reason} onChange={(e) => setReason(e.target.value)} fullWidth multiline minRows={2} />}
              <TextField size="small" type="datetime-local" label="Payment deadline" value={deadline} onChange={(e) => setDeadline(e.target.value)} InputLabelProps={{ shrink: true }} fullWidth
                helperText={row.deadlineSource === 'expected_close' && !deadline ? '' : row.deadlineSource === 'expected_close' ? 'Currently taken from the Expected Close Date — saving sets an explicit payment deadline.' : 'Date and time the holding runs out. Clear to remove.'} />
              <TextField size="small" type="date" label="Next follow-up date" value={follow} onChange={(e) => setFollow(e.target.value)} InputLabelProps={{ shrink: true }} fullWidth />
              <Stack direction="row" spacing={1} justifyContent="space-between" flexWrap="wrap" rowGap={1}>
                <Stack direction="row" spacing={1}>
                  {row.leadId && <Button component={Link} to={`/customers/${row.leadId}`} variant="outlined" size="small">→ Source customer lead</Button>}
                  <Button component={Link} to={`/deals?q=${encodeURIComponent(row.bookingNo)}`} variant="outlined" size="small">→ Lead Status board</Button>
                </Stack>
                <Button variant="contained" size="small" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
              </Stack>
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
