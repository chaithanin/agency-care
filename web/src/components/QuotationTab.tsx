import { useEffect, useState } from 'react';
import {
  Box, Button, Stack, Typography, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, IconButton, Chip, Paper, Table, TableHead, TableRow, TableCell, TableBody,
  Select, MenuItem, FormControl, InputLabel, FormControlLabel, Checkbox, Divider, Alert, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import { api, errMsg } from '../api/client';
import { formatMoney } from '../utils/format';
import { ListSkeleton } from './Skeletons';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import { confirmAction } from './confirm';
import { toast } from './toast';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';

interface LineItem { code: string; productName: string; quantity: number; unit: string; unitPrice: number; discount: number; vat: number }
interface QData {
  subject: string; quotationDate: string; validUntil: string; currency: string;
  paymentTerm: string; remark: string; referenceNo: string; salesperson: string;
  priceExcludeVat: boolean; lineItems: LineItem[];
  subtotal: number; discountTotal: number; vatTotal: number; grandTotal: number;
}
interface Rec { id: string; data: QData; status?: string; createdAt: string }

const money = (n: number) => formatMoney(Number(n || 0), 2);
const emptyItem = (): LineItem => ({ code: '', productName: '', quantity: 1, unit: 'unit', unitPrice: 0, discount: 0, vat: 7 });
const emptyData = (): QData => ({
  subject: '', quotationDate: '', validUntil: '', currency: 'THB', paymentTerm: 'None', remark: '',
  referenceNo: '', salesperson: '', priceExcludeVat: true, lineItems: [emptyItem()],
  subtotal: 0, discountTotal: 0, vatTotal: 0, grandTotal: 0,
});

function computeTotals(items: LineItem[]) {
  let subtotal = 0, discountTotal = 0, vatTotal = 0;
  for (const it of items) {
    const gross = (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
    const disc = Number(it.discount) || 0;
    const net = gross - disc;
    const vat = net * ((Number(it.vat) || 0) / 100);
    subtotal += gross; discountTotal += disc; vatTotal += vat;
  }
  const grandTotal = subtotal - discountTotal + vatTotal;
  return { subtotal, discountTotal, vatTotal, grandTotal };
}
const rowTotal = (it: LineItem) => {
  const net = (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0) - (Number(it.discount) || 0);
  return net + net * ((Number(it.vat) || 0) / 100);
};

/** kind = 'quotation' or 'sales_order' (same form) */
export default function QuotationTab({ customerId, kind }: { customerId: string; kind: string }) {
  const label = kind === 'sales_order' ? 'Sales Order' : 'Quotation';
  const [rows, setRows] = useState<Rec[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [d, setD] = useState<QData>(emptyData());
  const [baseD, setBaseD] = useState<QData>(emptyData());
  const dirty = open && JSON.stringify(d) !== JSON.stringify(baseD);
  const guard = useUnsavedGuard(dirty);
  // Auto-save draft for a NEW quotation / sales order only
  const draft = useDraft<QData>(open && !editId ? `${kind}-${customerId}` : null, d, open && !editId);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !editId && !draftHandled && !!draft.saved;
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    setLoadErr(null);
    api.get<Rec[]>(`/customer-leads/${customerId}/records`, { params: { kind } })
      .then((r) => setRows(r.data ?? [])).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [customerId, kind]);

  const openNew = () => { setEditId(null); setD(emptyData()); setBaseD(emptyData()); setErr(''); setDraftHandled(false); setOpen(true); };
  const openEdit = (r: Rec) => {
    const next = { ...emptyData(), ...r.data, lineItems: r.data.lineItems?.length ? r.data.lineItems : [emptyItem()] };
    setEditId(r.id); setD(next); setBaseD(next); setErr(''); setOpen(true);
  };
  const closeForm = () => { if (dirty && !editId) draft.clear(); setOpen(false); };

  const setItem = (i: number, patch: Partial<LineItem>) => {
    const items = d.lineItems.map((it, j) => (j === i ? { ...it, ...patch } : it));
    setD({ ...d, lineItems: items, ...computeTotals(items) });
  };
  const addItem = () => { const items = [...d.lineItems, emptyItem()]; setD({ ...d, lineItems: items, ...computeTotals(items) }); };
  const delItem = (i: number) => { const items = d.lineItems.filter((_, j) => j !== i); setD({ ...d, lineItems: items, ...computeTotals(items) }); };

  const save = async (status: 'Draft' | 'Created') => {
    if (saving) return;
    const bad = d.lineItems.find((it) => (Number(it.quantity) || 0) < 0 || (Number(it.unitPrice) || 0) < 0 || (Number(it.discount) || 0) < 0 || (Number(it.vat) || 0) < 0 || (Number(it.vat) || 0) > 100);
    if (bad) { setErr('Line items need a quantity, price and discount of 0 or more, and VAT between 0 and 100%'); return; }
    const totals = computeTotals(d.lineItems);
    const data = { ...d, ...totals };
    setSaving(true); setErr('');
    try {
      if (editId) await api.patch(`/customer-leads/records/${editId}`, { data, status });
      else await api.post(`/customer-leads/${customerId}/records`, { kind, data, status });
      if (!editId) draft.clear();
      setOpen(false); load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };
  const del = async (id: string) => {
    if (!(await confirmAction({ title: `Delete this ${label.toLowerCase()}?`, message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/customer-leads/records/${id}`); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Typography variant="subtitle2" fontWeight={700}>{label} ({rows.length})</Typography>
        <Button size="small" startIcon={<AddIcon />} variant="contained" onClick={openNew}>New {label}</Button>
      </Stack>
      {loading ? <ListSkeleton rows={3} />
        : loadErr ? <LoadError compact what={`${label.toLowerCase()}s`} error={loadErr} onRetry={load} />
        : rows.length === 0 ? <EmptyState title={`No ${label.toLowerCase()}s yet`} message={`Create a ${label.toLowerCase()} for this customer.`} onCreate={openNew} createLabel={`New ${label}`} />
        : (
          <Stack spacing={1}>
            {rows.map((r) => (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Box>
                    <Typography variant="body2" fontWeight={600}>{r.data?.subject || '(no subject)'}</Typography>
                    <Typography variant="caption" color="text.secondary">{(r.data?.lineItems ?? []).length} items · Total {money(r.data?.grandTotal ?? 0)}</Typography>
                  </Box>
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Chip size="small" label={r.status ?? 'Draft'} color={r.status === 'Created' ? 'success' : 'default'} />
                    <Tooltip title={`Edit ${label.toLowerCase()}`}><IconButton size="small" aria-label={`Edit ${label.toLowerCase()}`} onClick={() => openEdit(r)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title={`Delete ${label.toLowerCase()}`}><IconButton size="small" aria-label={`Delete ${label.toLowerCase()}`} color="error" onClick={() => del(r.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </Stack>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}

      <Dialog open={open} onClose={guard(closeForm)} maxWidth="md" fullWidth>
        <DialogTitle>{editId ? `Edit ${label}` : `New ${label}`}</DialogTitle>
        <DialogContent>
          {showRestore && (
            <Alert severity="info" sx={{ mt: 1 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) setD(draft.saved); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft from before.
            </Alert>
          )}
          {err && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setErr('')}>{err}</Alert>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField size="small" label="Subject" required value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} fullWidth />
              <TextField size="small" label="Reference No" value={d.referenceNo} onChange={(e) => setD({ ...d, referenceNo: e.target.value })} sx={{ minWidth: 140 }} />
            </Stack>
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="date" label="Date" value={d.quotationDate} onChange={(e) => setD({ ...d, quotationDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField size="small" type="date" label="Valid Until" value={d.validUntil} onChange={(e) => setD({ ...d, validUntil: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField size="small" label="Currency" value={d.currency} onChange={(e) => setD({ ...d, currency: e.target.value })} sx={{ width: 100 }} />
            </Stack>
            <FormControlLabel control={<Checkbox checked={d.priceExcludeVat} onChange={(e) => setD({ ...d, priceExcludeVat: e.target.checked })} />} label="Prices exclude VAT" />

            <Divider>Line Items</Divider>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow sx={{ '& th': { fontSize: 11, fontWeight: 700, px: 0.5 } }}>
                    <TableCell>Code</TableCell><TableCell>Product</TableCell><TableCell align="right">Qty</TableCell>
                    <TableCell>Unit</TableCell><TableCell align="right">Price</TableCell><TableCell align="right">Disc</TableCell>
                    <TableCell align="right">VAT%</TableCell><TableCell align="right">Total</TableCell><TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.lineItems.map((it, i) => (
                    <TableRow key={i}>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" value={it.code} onChange={(e) => setItem(i, { code: e.target.value })} sx={{ width: 60 }} /></TableCell>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" value={it.productName} onChange={(e) => setItem(i, { productName: e.target.value })} sx={{ width: 130 }} /></TableCell>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" type="number" inputProps={{ min: 0 }} value={it.quantity} onChange={(e) => setItem(i, { quantity: Number(e.target.value) })} sx={{ width: 50 }} /></TableCell>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" value={it.unit} onChange={(e) => setItem(i, { unit: e.target.value })} sx={{ width: 50 }} /></TableCell>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" type="number" inputProps={{ min: 0 }} value={it.unitPrice} onChange={(e) => setItem(i, { unitPrice: Number(e.target.value) })} sx={{ width: 70 }} /></TableCell>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" type="number" inputProps={{ min: 0 }} value={it.discount} onChange={(e) => setItem(i, { discount: Number(e.target.value) })} sx={{ width: 60 }} /></TableCell>
                      <TableCell sx={{ px: 0.5 }}><TextField variant="standard" type="number" inputProps={{ min: 0, max: 100 }} value={it.vat} onChange={(e) => setItem(i, { vat: Number(e.target.value) })} sx={{ width: 45 }} /></TableCell>
                      <TableCell align="right" sx={{ px: 0.5, fontSize: 12, whiteSpace: 'nowrap' }}>{money(rowTotal(it))}</TableCell>
                      <TableCell sx={{ px: 0 }}><Tooltip title="Remove line item"><IconButton size="small" aria-label={`Remove line item ${i + 1}`} onClick={() => delItem(i)}><DeleteIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
            <Button size="small" startIcon={<AddIcon />} onClick={addItem}>Add Item</Button>

            {/* totals — auto-computed */}
            <Stack spacing={0.5} sx={{ alignSelf: 'flex-end', minWidth: 240 }}>
              <Stack direction="row" justifyContent="space-between"><Typography variant="caption">Subtotal</Typography><Typography variant="caption">{money(d.subtotal)}</Typography></Stack>
              <Stack direction="row" justifyContent="space-between"><Typography variant="caption">Discount</Typography><Typography variant="caption">-{money(d.discountTotal)}</Typography></Stack>
              <Stack direction="row" justifyContent="space-between"><Typography variant="caption">VAT</Typography><Typography variant="caption">{money(d.vatTotal)}</Typography></Stack>
              <Divider />
              <Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={800}>Grand Total</Typography><Typography variant="body2" fontWeight={800}>{money(d.grandTotal)}</Typography></Stack>
            </Stack>

            <Stack direction="row" spacing={1}>
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <InputLabel>Payment Term</InputLabel>
                <Select label="Payment Term" value={d.paymentTerm} onChange={(e) => setD({ ...d, paymentTerm: e.target.value })}>
                  <MenuItem value="None">None</MenuItem><MenuItem value="Other">Other</MenuItem>
                </Select>
              </FormControl>
              <TextField size="small" label="Salesperson" value={d.salesperson} onChange={(e) => setD({ ...d, salesperson: e.target.value })} fullWidth />
            </Stack>
            <TextField size="small" label="Remark" value={d.remark} onChange={(e) => setD({ ...d, remark: e.target.value })} fullWidth multiline minRows={2} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(closeForm)}>Cancel</Button>
          <Button onClick={() => save('Draft')} disabled={saving}>Save Draft</Button>
          <Button variant="contained" onClick={() => save('Created')} disabled={saving || !d.subject.trim()}>Create {label}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
