import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import { errMsg } from '../api/client';
import { staff, type StaffAccess, type StaffRequest, type StaffRow } from './api';
import AdminPanel from './AdminPanel';
import ReportsPanel from './ReportsPanel';
import { baht, dateOnly, dateTime, newKey, stageColor } from './format';
import { useM } from './text';

const STAGES = ['pending_l1', 'pending_l2', 'revision_requested', 'approved', 'preparing', 'ready', 'partially_issued', 'issued', 'completed', 'rejected', 'cancelled'];

function RowsTable({ rows }: { rows: StaffRow[] }) {
  const { m } = useM();
  if (rows.length === 0) return <Typography color="text.secondary" sx={{ p: 2 }}>{m('staff.empty')}</Typography>;
  return (
    <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead><TableRow>
          <TableCell>{m('portal.requestNo')}</TableCell><TableCell>{m('staff.agency')}</TableCell><TableCell>{m('portal.project')}</TableCell><TableCell>{m('portal.type')}</TableCell>
          <TableCell>{m('portal.stage')}</TableCell><TableCell align="right">{m('portal.grand')}</TableCell><TableCell>{m('portal.neededBy')}</TableCell><TableCell>{m('portal.created')}</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id} hover>
              <TableCell><RouterLink to={`/marketing-requisitions/${r.id}`}>{r.requestNo}</RouterLink></TableCell>
              <TableCell>{r.agency?.name ?? '—'}</TableCell>
              <TableCell>{r.project?.name ?? r.projectName ?? '—'}</TableCell>
              <TableCell>{r.requestType === 'PAID' ? m('portal.paid') : m('portal.free')}</TableCell>
              <TableCell><Chip size="small" color={stageColor(r.stage)} label={m(r.stageLabel ?? r.stage)} />{r.level ? <Chip size="small" variant="outlined" sx={{ ml: 0.5 }} label={`L${r.level}`} /> : null}</TableCell>
              <TableCell align="right">{r.requestType === 'PAID' ? `฿${baht(r.grandTotal)}` : '—'}</TableCell>
              <TableCell>{dateOnly(r.neededBy)}</TableCell><TableCell>{dateTime(r.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
}

export function StaffListPage() {
  const { m } = useM();
  const [access, setAccess] = useState<StaffAccess | null>(null);
  const [tab, setTab] = useState<'inbox' | 'all' | 'reports' | 'settings'>('inbox');
  const [inbox, setInbox] = useState<StaffRow[] | null>(null);
  const [all, setAll] = useState<StaffRow[] | null>(null);
  const [stage, setStage] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => { staff.access().then(setAccess).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(() => { if (access?.any) staff.inbox().then(setInbox).catch((e) => setErr(errMsg(e))); }, [access]);
  useEffect(() => { if (access?.any && tab === 'all') { setAll(null); staff.list(stage || undefined).then(setAll).catch((e) => setErr(errMsg(e))); } }, [access, tab, stage]);

  if (err) return <Alert severity="error">{err}</Alert>;
  if (!access) return <CircularProgress />;
  if (!access.any) return <Alert severity="info">{m('staff.noAccess')}</Alert>;

  return (
    <Stack spacing={2}>
      <Typography variant="h5">{m('staff.title')}</Typography>
      <Tabs value={tab} onChange={(_, v) => setTab(v)}>
        <Tab value="inbox" label={`${m('staff.inbox')}${inbox ? ` (${inbox.length})` : ''}`} />
        <Tab value="all" label={m('staff.all')} />
        {(access.all || access.finance) && <Tab value="reports" label={m('rep.title')} />}
        {access.all && <Tab value="settings" label={m('staff.settings')} />}
      </Tabs>
      {tab === 'inbox' && (inbox ? <RowsTable rows={inbox} /> : <CircularProgress />)}
      {tab === 'all' && (
        <Stack spacing={1}>
          <TextField id="mrs-stage" select size="small" label={m('staff.filter')} value={stage} onChange={(e) => setStage(e.target.value)} sx={{ maxWidth: 280 }}>
            <MenuItem value="">{m('portal.all')}</MenuItem>
            {STAGES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
          </TextField>
          {all ? <RowsTable rows={all} /> : <CircularProgress />}
        </Stack>
      )}
      {tab === 'reports' && (access.all || access.finance) && <ReportsPanel />}
      {tab === 'settings' && access.all && <AdminPanel />}
    </Stack>
  );
}

const MAX_FILES = 10;
const MAX_MB = 20;
const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,application/pdf';

type Dlg = null | 'approve' | 'return' | 'reject' | 'issue' | 'pay' | 'cancel';

export function StaffDetailPage() {
  const { id = '' } = useParams();
  const { m } = useM();
  const [r, setR] = useState<StaffRequest | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [note, setNote] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [pay, setPay] = useState({ kind: 'payment', amount: '', method: 'transfer', reference: '', paidAt: '' });
  const [key, setKey] = useState(newKey);
  const [files, setFiles] = useState<File[]>([]);

  const load = useCallback(() => staff.get(id).then(setR).catch((e) => setErr(errMsg(e))), [id]);
  useEffect(() => { load(); }, [load]);

  const open = (d: Dlg) => {
    setNote(''); setErr(''); setKey(newKey()); setFiles([]); setDlg(d);
    if (!r) return;
    if (d === 'approve') setQty(Object.fromEntries(r.lines.map((l) => [l.materialId, String(l.requestedQty)])));
    if (d === 'issue') setQty(Object.fromEntries(r.lines.map((l) => [l.materialId, String(Math.max(0, (l.approvedQty ?? 0) - l.issuedQty))])));
  };
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try { await fn(); setDlg(null); await load(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  if (!r) return err ? <Alert severity="error">{err}</Alert> : <CircularProgress />;
  const level = r.can.decideLevel;
  const nameOf: Record<string, string> = Object.fromEntries(r.lines.map((l) => [l.materialId, l.name]));
  const noteNeeded = dlg === 'return' || dlg === 'reject' || dlg === 'cancel';
  const stage = r.stage;
  const canIssue = r.can.fulfil && ['approved', 'preparing', 'ready', 'partially_issued'].includes(stage);

  const submitDialog = () => {
    if (dlg === 'approve') {
      const quantities = level === 2 ? r.lines.map((l) => ({ materialId: l.materialId, qty: Number(qty[l.materialId]) })) : undefined;
      return run(() => staff.approve(r.id, { note: note.trim() || undefined, quantities }));
    }
    if (dlg === 'return') return run(() => staff.sendBack(r.id, note.trim()));
    if (dlg === 'reject') return run(() => staff.reject(r.id, note.trim()));
    if (dlg === 'cancel') return run(() => staff.cancel(r.id, note.trim()));
    if (dlg === 'issue') {
      const lines = r.lines.map((l) => ({ materialId: l.materialId, qty: Number(qty[l.materialId]) })).filter((l) => l.qty > 0);
      return run(() => staff.issue(r.id, lines, key, note.trim() || undefined, files));
    }
    if (dlg === 'pay') {
      return run(() => staff.pay(r.id, { kind: pay.kind, amount: pay.amount.trim(), method: pay.method, reference: pay.reference.trim() || undefined, note: note.trim() || undefined, paidAt: pay.paidAt || undefined }, key));
    }
    return Promise.resolve();
  };
  const disabled = busy || (noteNeeded && !note.trim()) || (dlg === 'pay' && !(Number(pay.amount) > 0)) || (dlg === 'issue' && files.length > MAX_FILES);

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="h5">{r.requestNo}</Typography>
        <Chip color={stageColor(stage)} label={m(r.stageLabel ?? stage)} />
        <Chip variant="outlined" label={r.requestType === 'PAID' ? m('portal.paid') : m('portal.free')} />
        <Typography color="text.secondary">{r.agency?.name}</Typography>
        <Box sx={{ flex: 1 }} />
        <Button component={RouterLink} to="/marketing-requisitions">{m('portal.back')}</Button>
      </Stack>
      {err && !dlg && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      {(r.approvers.level1.count === 0 && stage === 'pending_l1') && <Alert severity="warning">{m('staff.noApprover')} (L1)</Alert>}
      {(r.approvers.level2.count === 0 && stage === 'pending_l2') && <Alert severity="warning">{m('staff.noApprover')} (L2)</Alert>}
      {r.returned && <Alert severity="info">{m(`portal.level.${r.returned.level === 2 ? 2 : 1}`)}: {r.returned.note}</Alert>}

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {r.can.decide && <>
          <Button variant="contained" color="success" onClick={() => open('approve')}>{m('staff.approve')}{level ? ` (L${level})` : ''}</Button>
          <Button variant="outlined" onClick={() => open('return')}>{m('staff.return')}</Button>
          <Button variant="outlined" color="error" onClick={() => open('reject')}>{m('staff.reject')}</Button>
        </>}
        {r.can.fulfil && stage === 'approved' && <Button variant="outlined" disabled={busy} onClick={() => run(() => staff.prepare(r.id))}>{m('staff.prepare')}</Button>}
        {r.can.fulfil && stage === 'preparing' && <Button variant="outlined" disabled={busy} onClick={() => run(() => staff.ready(r.id))}>{m('staff.ready')}</Button>}
        {canIssue && <Button variant="contained" onClick={() => open('issue')}>{m('staff.issue')}</Button>}
        {r.can.recordPayment && <Button variant="contained" color="secondary" onClick={() => open('pay')}>{m('staff.recordPayment')}</Button>}
        {['approved', 'preparing', 'ready'].includes(stage) && <Button color="error" onClick={() => open('cancel')}>{m('staff.cancelApproved')}</Button>}
      </Stack>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <Typography variant="body2"><b>{m('portal.project')}:</b> {r.project?.name ?? r.projectName ?? '—'}</Typography>
          <Typography variant="body2"><b>{m('portal.method')}:</b> {r.fulfilmentMethod === 'DELIVERY' ? m('portal.delivery') : m('portal.pickup')}</Typography>
          {r.deliveryAddress && <Typography variant="body2"><b>{m('portal.address')}:</b> {r.deliveryAddress}</Typography>}
          <Typography variant="body2"><b>{m('portal.neededBy')}:</b> {dateOnly(r.neededBy)}</Typography>
          {r.purpose && <Typography variant="body2"><b>{m('portal.purpose')}:</b> {r.purpose}</Typography>}
          {r.note && <Typography variant="body2"><b>{m('portal.note')}:</b> {r.note}</Typography>}
        </Box>
      </Paper>

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow>
            <TableCell>{m('portal.lines')}</TableCell><TableCell align="right">{m('portal.requested')}</TableCell><TableCell align="right">{m('portal.approvedQty')}</TableCell>
            <TableCell align="right">{m('portal.issuedQty')}</TableCell>{r.money && <><TableCell align="right">{m('portal.price')}</TableCell><TableCell align="right">{m('portal.amount')}</TableCell></>}
          </TableRow></TableHead>
          <TableBody>
            {r.lines.map((l) => (
              <TableRow key={l.materialId}>
                <TableCell>{l.name} <Typography component="span" variant="caption" color="text.secondary">{l.code} · {l.unit}</Typography></TableCell>
                <TableCell align="right">{l.requestedQty}</TableCell><TableCell align="right">{l.approvedQty ?? '—'}</TableCell><TableCell align="right">{l.issuedQty}</TableCell>
                {r.money && <><TableCell align="right">{baht(l.unitPriceExVat)}</TableCell><TableCell align="right">{baht(l.lineExVat)}</TableCell></>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>

      {r.money && (
        <Paper variant="outlined" sx={{ p: 2, maxWidth: 420, alignSelf: 'flex-end', width: '100%' }}>
          {([['portal.subtotal', r.money.subtotalExVat], [`${m('portal.vat')} ${Number(r.money.vatRate)}%`, r.money.vatAmount], ['portal.grand', r.money.grandTotal]] as const).map(([k, v]) => (
            <Stack key={k} direction="row" justifyContent="space-between"><Typography variant="body2">{k.startsWith('portal.') ? m(k) : k}</Typography><Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>฿{baht(v)}</Typography></Stack>
          ))}
          <Chip size="small" sx={{ mt: 1 }} label={r.money.paymentStatus} />
        </Paper>
      )}

      {r.payments.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2">{m('staff.payments')}</Typography>
          {r.payments.map((p) => <Typography key={p.id} variant="body2">{dateTime(p.paidAt)} — {p.kind === 'refund' ? m('staff.refund') : m('staff.payment')} ฿{baht(p.amount)} · {p.method ?? ''} {p.reference ?? ''} · {p.recordedByName}</Typography>)}
        </Paper>
      )}
      {r.handovers.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2">{m('portal.handovers')}</Typography>
          {r.handovers.map((h) => (
            <Box key={h.id} sx={{ mb: 0.5 }}>
              <Typography variant="body2">{dateTime(h.issuedAt)} — {h.lines.map((x) => `${x.name ?? nameOf[x.materialId ?? ''] ?? x.materialId} × ${x.qty}`).join(', ')} · {h.issuedByName}</Typography>
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
                <Typography variant="caption" color="text.secondary">{m('staff.proof')}:</Typography>
                {h.evidence.length === 0 && <Typography variant="caption" color="text.secondary">{m('staff.noProof')}</Typography>}
                {h.evidence.map((e) => (
                  <Button key={e.fileId} size="small" variant="text" sx={{ textTransform: 'none', py: 0 }}
                    onClick={() => staff.downloadEvidence(e).catch((x) => setErr(errMsg(x)))}>{e.name}</Button>
                ))}
              </Stack>
            </Box>
          ))}
        </Paper>
      )}
      {r.history.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2">{m('portal.history')}</Typography>
          {r.history.map((h, i) => <Typography key={i} variant="body2">{dateTime(h.createdAt)} — L{h.level} {m(h.action)} · {h.byName}{h.note ? ` (${h.note})` : ''}</Typography>)}
        </Paper>
      )}

      <Dialog open={dlg !== null} onClose={() => !busy && setDlg(null)} fullWidth maxWidth="sm">
        <DialogTitle>{dlg === 'approve' ? m('staff.approve') : dlg === 'return' ? m('staff.return') : dlg === 'reject' ? m('staff.reject') : dlg === 'issue' ? m('staff.issue') : dlg === 'pay' ? m('staff.recordPayment') : dlg === 'cancel' ? m('staff.cancelApproved') : ''}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {err && <Alert severity="error">{err}</Alert>}
            {((dlg === 'approve' && level === 2) || dlg === 'issue') && (
              <Stack spacing={1}>
                {dlg === 'approve' && <Typography variant="caption">{m('staff.qtyAtL2')}</Typography>}
                {r.lines.map((l) => (
                  <Stack key={l.materialId} direction="row" spacing={1} alignItems="center">
                    <Typography sx={{ flex: 1 }} variant="body2">{l.name}{dlg === 'issue' ? ` — ${m('staff.left')}: ${(l.approvedQty ?? 0) - l.issuedQty}` : ` (${m('portal.requested')} ${l.requestedQty})`}</Typography>
                    <TextField id={`mrs-q-${l.materialId}`} size="small" type="number" sx={{ width: 110 }} value={qty[l.materialId] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [l.materialId]: e.target.value }))} slotProps={{ htmlInput: { min: 0 } }} />
                  </Stack>
                ))}
              </Stack>
            )}
            {dlg === 'issue' && (
              <Stack spacing={0.5}>
                <Button component="label" variant="outlined" size="small" sx={{ alignSelf: 'flex-start' }}>
                  {m('staff.attach')}
                  <input id="mrs-files" hidden type="file" multiple accept={ACCEPT}
                    onChange={(e) => { const picked = Array.from(e.target.files ?? []); e.target.value = ''; setErr(''); setFiles((cur) => [...cur, ...picked]); }} />
                </Button>
                <Typography variant="caption" color="text.secondary">{r.evidenceRequired ? m('staff.proofRequired') : m('staff.proofOptional')} {m('staff.proofLimits')}</Typography>
                {files.map((f, i) => (
                  <Stack key={`${f.name}-${i}`} direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" sx={{ flex: 1, wordBreak: 'break-all' }} color={f.size === 0 || f.size > MAX_MB * 1024 * 1024 ? 'error' : undefined}>{f.name} ({Math.max(1, Math.round(f.size / 1024))} KB)</Typography>
                    <Button size="small" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>{m('staff.remove')}</Button>
                  </Stack>
                ))}
                {files.length > MAX_FILES && <Alert severity="warning">{m('staff.tooManyFiles')}</Alert>}
              </Stack>
            )}
            {dlg === 'pay' && (
              <Stack spacing={1.5}>
                <TextField id="mrs-pk" select size="small" label={m('staff.kind')} value={pay.kind} onChange={(e) => setPay({ ...pay, kind: e.target.value })}>
                  <MenuItem value="payment">{m('staff.payment')}</MenuItem><MenuItem value="refund">{m('staff.refund')}</MenuItem>
                </TextField>
                <TextField id="mrs-pa" size="small" label={m('staff.amount')} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <TextField id="mrs-pm" select size="small" label={m('staff.method')} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                  <MenuItem value="transfer">{m('staff.transfer')}</MenuItem><MenuItem value="cash">{m('staff.cash')}</MenuItem><MenuItem value="other">{m('staff.other')}</MenuItem>
                </TextField>
                <TextField id="mrs-pr" size="small" label={m('staff.reference')} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} slotProps={{ htmlInput: { maxLength: 100 } }} />
                <TextField id="mrs-pd" size="small" type="date" label={m('staff.paidAt')} value={pay.paidAt} onChange={(e) => setPay({ ...pay, paidAt: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
              </Stack>
            )}
            <TextField id="mrs-note" size="small" multiline minRows={2} label={noteNeeded ? `${m('staff.note')} *` : m('staff.note')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDlg(null)} disabled={busy}>{m('portal.back')}</Button>
          <Button variant="contained" disabled={disabled} onClick={submitDialog}>{m('staff.send')}</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
