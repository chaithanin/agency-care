import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, Step, StepLabel, Stepper,
  Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { errMsg } from '../api/client';
import { useBackTo } from '../hooks/useBackTo';
import { portal, type PortalRequest, type PortalRow } from './api';
import { baht, dateOnly, dateTime, FLOW, flowIndex, stageColor } from './format';
import RequestForm from './RequestForm';
import { useM } from './text';

export function PortalNewPage() {
  const nav = useNavigate();
  const { m } = useM();
  return (<><Typography variant="h5" sx={{ mb: 2 }}>{m('portal.catalogue')}</Typography><RequestForm onSaved={(id) => nav(`/agency-portal/requests/${id}`, { replace: true })} /></>);
}

export function PortalEditPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [req, setReq] = useState<PortalRequest | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { portal.get(id).then(setReq).catch((e) => setErr(errMsg(e))); }, [id]);
  if (err) return <Alert severity="error">{err}</Alert>;
  if (!req) return <CircularProgress />;
  return <RequestForm existing={req} onSaved={(rid) => nav(`/agency-portal/requests/${rid}`, { replace: true })} />;
}

export function PortalListPage() {
  const { m } = useM();
  const [rows, setRows] = useState<PortalRow[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { portal.list().then(setRows).catch((e) => setErr(errMsg(e))); }, []);
  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography variant="h5">{m('portal.mine')}</Typography>
        <Button component={RouterLink} to="/agency-portal" variant="contained">{m('portal.catalogue')}</Button>
      </Stack>
      {err && <Alert severity="error">{err}</Alert>}
      {!rows && !err && <CircularProgress />}
      {rows && rows.length === 0 && <Typography color="text.secondary">{m('portal.noRequests')}</Typography>}
      {rows && rows.length > 0 && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow>
              <TableCell>{m('portal.requestNo')}</TableCell><TableCell>{m('portal.project')}</TableCell><TableCell>{m('portal.type')}</TableCell>
              <TableCell>{m('portal.stage')}</TableCell><TableCell align="right">{m('portal.grand')}</TableCell><TableCell>{m('portal.neededBy')}</TableCell><TableCell>{m('portal.created')}</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell><RouterLink to={`/agency-portal/requests/${r.id}`}>{r.requestNo}</RouterLink></TableCell>
                  <TableCell>{r.project?.name ?? '—'}</TableCell>
                  <TableCell>{r.requestType === 'PAID' ? m('portal.paid') : m('portal.free')}</TableCell>
                  <TableCell><Chip size="small" color={stageColor(r.stage)} label={m(r.stageLabel)} /></TableCell>
                  <TableCell align="right">{r.requestType === 'PAID' ? `฿${baht(r.grandTotal)}` : '—'}</TableCell>
                  <TableCell>{dateOnly(r.neededBy)}</TableCell><TableCell>{dateTime(r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Stack>
  );
}

type Confirm = 'cancel' | 'receive' | null;

export function PortalDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { m } = useM();
  const [req, setReq] = useState<PortalRequest | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const backToRequests = useBackTo('/agency-portal/requests');
  const load = useCallback(() => portal.get(id).then(setReq).catch((e) => setErr(errMsg(e))), [id]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, after?: (out: unknown) => void) => {
    setBusy(true); setErr('');
    try { const out = await fn(); after ? after(out) : await load(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); setConfirm(null); }
  };

  if (!req) return err ? <Alert severity="error">{err}</Alert> : <CircularProgress />;
  const can = (a: string) => req.actions.includes(a);
  const at = flowIndex(req.stage);
  const dead = req.stage === 'rejected' || req.stage === 'cancelled';

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="h5">{req.requestNo}</Typography>
        <Chip color={stageColor(req.stage)} label={m(req.stageLabel)} />
        <Chip variant="outlined" label={req.requestType === 'PAID' ? m('portal.paid') : m('portal.free')} />
        <Box sx={{ flex: 1 }} />
        <Button component={RouterLink} to="/agency-portal/requests" onClick={backToRequests}>{m('portal.back')}</Button>
      </Stack>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      {req.returned && <Alert severity="info"><strong>{m('portal.returnedBy')} {m(`portal.level.${req.returned.by === 'Marketing' ? 2 : 1}`)}</strong>{req.returned.note ? ` — ${m('portal.reason')}: ${req.returned.note}` : ''}</Alert>}

      {!dead && (
        <Paper variant="outlined" sx={{ p: 2, overflowX: 'auto' }} aria-label={m('portal.progress')}>
          <Stepper activeStep={Math.max(at, 0)} alternativeLabel sx={{ minWidth: 560 }}>
            {FLOW.map((f) => <Step key={f.key}><StepLabel>{m(f.key === 'draft' ? 'Draft' : f.key === 'pending_l1' ? 'Waiting for agency manager' : f.key === 'pending_l2' ? 'Waiting for marketing' : f.key === 'approved' ? 'Approved' : f.key === 'issued' ? 'Handed over — confirm receipt' : 'Completed')}</StepLabel></Step>)}
          </Stepper>
        </Paper>
      )}

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {can('edit') && <Button variant="outlined" component={RouterLink} to={`/agency-portal/requests/${req.id}/edit`}>{m('portal.edit')}</Button>}
        {can('submit') && <Button variant="contained" disabled={busy} onClick={() => run(() => portal.act(req.id, 'submit'))}>{req.stage === 'revision_requested' ? m('resubmit') : m('portal.submit')}</Button>}
        {can('receive') && <Button variant="contained" color="success" disabled={busy} onClick={() => setConfirm('receive')}>{m('portal.receive')}</Button>}
        {can('copy') && <Button variant="outlined" disabled={busy} onClick={() => run(() => portal.copy(req.id), (o) => nav(`/agency-portal/requests/${(o as PortalRequest).id}`))}>{m('portal.copy')}</Button>}
        {can('cancel') && <Button color="error" disabled={busy} onClick={() => setConfirm('cancel')}>{m('portal.cancel')}</Button>}
      </Stack>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <Typography variant="body2"><b>{m('portal.project')}:</b> {req.project?.name ?? '—'}</Typography>
          <Typography variant="body2"><b>{m('portal.method')}:</b> {req.fulfilmentMethod === 'DELIVERY' ? m('portal.delivery') : m('portal.pickup')}</Typography>
          {req.deliveryAddress && <Typography variant="body2"><b>{m('portal.address')}:</b> {req.deliveryAddress}</Typography>}
          <Typography variant="body2"><b>{m('portal.neededBy')}:</b> {dateOnly(req.neededBy)}</Typography>
          {req.purpose && <Typography variant="body2"><b>{m('portal.purpose')}:</b> {req.purpose}</Typography>}
          {req.note && <Typography variant="body2"><b>{m('portal.note')}:</b> {req.note}</Typography>}
        </Box>
      </Paper>

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small" aria-label={m('portal.lines')}>
          <TableHead><TableRow>
            <TableCell>{m('portal.lines')}</TableCell><TableCell align="right">{m('portal.requested')}</TableCell><TableCell align="right">{m('portal.approvedQty')}</TableCell>
            <TableCell align="right">{m('portal.issuedQty')}</TableCell>{req.money && <><TableCell align="right">{m('portal.price')}</TableCell><TableCell align="right">{m('portal.amount')}</TableCell></>}
          </TableRow></TableHead>
          <TableBody>
            {req.lines.map((l) => (
              <TableRow key={l.materialId}>
                <TableCell>{l.name} <Typography component="span" variant="caption" color="text.secondary">{l.code} · {l.unit}</Typography></TableCell>
                <TableCell align="right">{l.requestedQty}</TableCell><TableCell align="right">{l.approvedQty ?? '—'}</TableCell><TableCell align="right">{l.issuedQty}</TableCell>
                {req.money && <><TableCell align="right">{baht(l.unitPriceExVat)}</TableCell><TableCell align="right">{baht(l.lineExVat)}</TableCell></>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>

      {req.money && (
        <Paper variant="outlined" sx={{ p: 2, maxWidth: 420, alignSelf: 'flex-end', width: '100%' }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>{m('portal.totals')}</Typography>
          {([['portal.subtotal', req.money.subtotalExVat], [`${m('portal.vat')} ${Number(req.money.vatRate)}%`, req.money.vatAmount], ['portal.grand', req.money.grandTotal], ['portal.paidSoFar', req.money.paid], ['portal.balance', req.money.balanceDue]] as const).map(([k, v]) => (
            <Stack key={k} direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={k === 'portal.grand' ? 700 : 400}>{k.startsWith('portal.') ? m(k) : k}</Typography><Typography variant="body2" fontWeight={k === 'portal.grand' ? 700 : 400} sx={{ fontVariantNumeric: 'tabular-nums' }}>฿{baht(v)}</Typography></Stack>
          ))}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{m('portal.payNote')}</Typography>
        </Paper>
      )}

      {req.handovers.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2">{m('portal.handovers')}</Typography>
          {req.handovers.map((h, i) => <Typography key={i} variant="body2">{dateTime(h.at)} — {h.lines.map((x) => `${x.name ?? req.lines.find((l) => l.materialId === x.materialId)?.name ?? x.materialId} × ${x.qty}`).join(', ')}</Typography>)}
        </Paper>
      )}

      {req.history.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2">{m('portal.history')}</Typography>
          {req.history.map((h, i) => <Typography key={i} variant="body2">{dateTime(h.at)} — {m(h.by)}: {m(h.action)}{h.note ? ` (${h.note})` : ''}</Typography>)}
        </Paper>
      )}

      <Dialog open={confirm !== null} onClose={() => setConfirm(null)}>
        <DialogTitle>{confirm === 'cancel' ? m('portal.cancel') : m('portal.receive')}</DialogTitle>
        <DialogContent><Typography>{confirm === 'cancel' ? m('portal.confirmCancel') : m('portal.confirmReceive')}</Typography></DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>{m('portal.back')}</Button>
          <Button variant="contained" color={confirm === 'cancel' ? 'error' : 'success'} disabled={busy} onClick={() => run(() => portal.act(req.id, confirm === 'cancel' ? 'cancel' : 'receive'))}>{m('portal.yes')}</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
