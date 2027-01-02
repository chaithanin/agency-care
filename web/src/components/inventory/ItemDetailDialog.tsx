import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, MenuItem,
  Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import { errMsg } from '../../api/client';
import {
  ITEM_KINDS, conditionLabel, kindLabel, materials, statusLabel, type ItemDetail, type LocationOption, type Named, type SupplierOption,
} from '../../api/materialsInventory';
import LoadError from '../LoadError';
import { toast } from '../toast';
import { formatMoney } from '../../utils/format';
import { printQrLabels } from '../../utils/qrLabels';
import PhotoGallery from './PhotoGallery';
import HistoryList from './HistoryList';
import { ExportOnly } from '../../auth/exportAccess';

/**
 * One item of the media list (#34): its kind, project, supplier and cost; its photos; where its
 * stock is and a damage write-off; its assets; its QR code; its history. `itemKey` is the item's id
 * or its code (what a scanned QR label opens).
 */
export default function ItemDetailDialog({ itemKey, projects, suppliers, locations, onClose, onChanged, onOpenAsset }: {
  itemKey: string; projects: Named[]; suppliers: SupplierOption[]; locations: LocationOption[];
  onClose: () => void; onChanged?: () => void; onOpenAsset?: (id: string) => void;
}) {
  const [d, setD] = useState<ItemDetail | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState('details');
  const load = useCallback(() => {
    setErr('');
    materials.item(itemKey).then(setD).catch((e) => setErr(errMsg(e)));
  }, [itemKey]);
  useEffect(load, [load]);
  const changed = () => { load(); onChanged?.(); };

  const it = d?.item;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {it ? <>{it.name} <Typography component="span" color="text.secondary">{it.code}</Typography></> : 'Item'}
        {it && <Chip size="small" sx={{ ml: 1 }} label={kindLabel(it.itemKind)} color={it.itemKind === 'asset' ? 'secondary' : 'default'} />}
      </DialogTitle>
      <DialogContent dividers sx={{ minHeight: 360 }}>
        {err ? <LoadError compact what="the item" error={err} onRetry={load} /> : !d || !it ? <CircularProgress size={22} /> : (
          <>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>
              <Tab value="details" label="Details" />
              <Tab value="photos" label="Photos" />
              <Tab value="stock" label={`Stock (${d.onHand})`} />
              {it.itemKind === 'asset' && <Tab value="assets" label={`Assets (${d.assets.filter((a) => a.status !== 'disposed').length})`} />}
              <Tab value="qr" label="QR code" />
              {d.can.seeCosts && <Tab value="history" label="History" />}
            </Tabs>
            {tab === 'details' && <DetailsForm d={d} projects={projects} suppliers={suppliers} onSaved={changed} />}
            {tab === 'photos' && <PhotoGallery entity="posm_item" id={it.id} readOnly={!d.can.editCatalogue} onChanged={onChanged} />}
            {tab === 'stock' && <StockPanel d={d} locations={locations} onDone={changed} />}
            {tab === 'assets' && (
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Tag</TableCell><TableCell>Where</TableCell><TableCell>Status</TableCell><TableCell>Condition</TableCell></TableRow></TableHead>
                <TableBody>
                  {d.assets.map((a) => (
                    <TableRow key={a.id} hover sx={{ cursor: onOpenAsset ? 'pointer' : undefined, opacity: a.status === 'disposed' ? 0.5 : 1 }} onClick={() => onOpenAsset?.(a.id)}>
                      <TableCell sx={{ fontWeight: 700 }}>{a.tag}</TableCell>
                      <TableCell>{[a.location, a.room].filter(Boolean).join(' · ') || '-'}</TableCell>
                      <TableCell>{statusLabel(a.status)}</TableCell>
                      <TableCell>{conditionLabel(a.condition)}</TableCell>
                    </TableRow>
                  ))}
                  {!d.assets.length && <TableRow><TableCell colSpan={4}><Typography variant="body2" color="text.secondary">No asset registered yet. Register them on the Assets tab.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
            )}
            {tab === 'qr' && (
              <Stack alignItems="center" spacing={1}>
                {d.qr.dataUrl ? <Box component="img" src={d.qr.dataUrl} alt={`QR code of ${it.code}`} sx={{ width: 220, height: 220 }} /> : <Typography color="text.secondary">The QR code could not be drawn.</Typography>}
                <Typography variant="h6" fontWeight={800}>{it.code}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all' }}>{d.qr.target}</Typography>
                <ExportOnly><Button variant="outlined" onClick={() => { if (!printQrLabels([{ title: it.code, sub: it.name, dataUrl: d.qr.dataUrl }], `QR label - ${it.code}`)) toast.error('Allow pop-ups to print'); }}>Print label</Button></ExportOnly>
              </Stack>
            )}
            {tab === 'history' && <HistoryList load={() => materials.itemHistory(it.id)} />}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function DetailsForm({ d, projects, suppliers, onSaved }: { d: ItemDetail; projects: Named[]; suppliers: SupplierOption[]; onSaved: () => void }) {
  const it = d.item;
  const [form, setForm] = useState({
    itemKind: it.itemKind, projectId: it.projectId ?? '', supplierId: it.supplierId ?? '', unitCost: it.unitCost == null ? '' : String(it.unitCost),
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const can = d.can;
  const save = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      await materials.updateItem(it.id, {
        itemKind: form.itemKind, projectId: form.projectId || null, supplierId: form.supplierId || null,
        unitCost: form.unitCost.trim() === '' ? null : form.unitCost.trim(),
      });
      toast.success('Saved');
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const ro = !can.editCatalogue;
  // a supplier that is no longer active stays selectable for the item that already names it
  const supplierOptions = it.supplierId && !suppliers.some((s) => s.id === it.supplierId)
    ? [...suppliers, { id: it.supplierId, name: it.supplier ?? 'Inactive supplier', code: null, isActive: false }] : suppliers;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {it.category} · {it.unit}{it.description ? ` · ${it.description}` : ''}. The name, code and reorder point are edited on the Media list page.
      </Typography>
      {err && <Alert severity="error">{err}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select size="small" label="Kind" value={form.itemKind} disabled={ro} onChange={(e) => setForm({ ...form, itemKind: e.target.value })} sx={{ minWidth: 160 }}
          helperText={form.itemKind === 'asset' ? 'Each piece is registered with its own tag' : 'Used up; counted by quantity'}>
          {ITEM_KINDS.map((k) => <MenuItem key={k.key} value={k.key}>{k.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Project" value={form.projectId} disabled={ro} onChange={(e) => setForm({ ...form, projectId: e.target.value })} sx={{ flex: 1 }}>
          <MenuItem value="">Any project</MenuItem>
          {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
      </Stack>
      {can.seeCosts && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField select size="small" label="Usual supplier" value={form.supplierId} disabled={ro} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} sx={{ flex: 1 }}>
            <MenuItem value="">No supplier</MenuItem>
            {supplierOptions.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}{s.code ? ` (${s.code})` : ''}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Unit cost" value={form.unitCost} disabled={ro} onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
            InputProps={{ endAdornment: <InputAdornment position="end">THB</InputAdornment> }} inputProps={{ inputMode: 'decimal' }}
            helperText="What one unit costs to buy" sx={{ minWidth: 180 }} />
        </Stack>
      )}
      {can.seeCosts && it.unitCost != null && (
        <Typography variant="body2">Stock value: <b>{formatMoney(d.onHand * it.unitCost, 2)} THB</b> ({d.onHand} x {formatMoney(it.unitCost, 2)})</Typography>
      )}
      {!ro && <Box><Button variant="contained" onClick={save} disabled={busy}>Save</Button></Box>}
    </Stack>
  );
}

function StockPanel({ d, locations, onDone }: { d: ItemDetail; locations: LocationOption[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const withStock = d.byLocation.filter((b) => b.qty > 0);
  return (
    <Box>
      <Table size="small">
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Location</TableCell><TableCell align="right">On hand</TableCell></TableRow></TableHead>
        <TableBody>
          {d.byLocation.map((b) => <TableRow key={b.locationId}><TableCell>{b.location}</TableCell><TableCell align="right">{b.qty}</TableCell></TableRow>)}
          <TableRow><TableCell sx={{ fontWeight: 800 }}>Total</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{d.onHand} {d.item.unit}</TableCell></TableRow>
        </TableBody>
      </Table>
      {d.can.keepAssets && withStock.length > 0 && (
        <Button color="warning" variant="outlined" sx={{ mt: 2 }} onClick={() => setOpen(true)}>Write off damaged stock</Button>
      )}
      {open && <WriteOffDialog d={d} locations={locations.filter((l) => withStock.some((b) => b.locationId === l.id))} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </Box>
  );
}

function WriteOffDialog({ d, locations, onClose, onDone }: { d: ItemDetail; locations: LocationOption[]; onClose: () => void; onDone: () => void }) {
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [txnId, setTxnId] = useState('');
  const n = Number(qty);
  const max = d.byLocation.find((b) => b.locationId === locationId)?.qty ?? 0;
  const qtyErr = qty === '' ? '' : !Number.isInteger(n) || n <= 0 ? 'A whole number above zero' : n > max ? `Only ${max} here` : '';
  const submit = async () => {
    if (busy || qtyErr) return;
    setBusy(true); setErr('');
    try { const r = await materials.writeOff(d.item.id, { locationId, qty: n, reason: reason.trim() }); setTxnId(r.transactionId); toast.success('Written off'); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={txnId ? onDone : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Write off damaged stock</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        {txnId ? (
          <Stack spacing={1}>
            <Alert severity="success">{n} {d.item.unit} written off. Add photos of the damage if you have them.</Alert>
            <PhotoGallery entity="inventory_damage" id={txnId} label="Damage photos" />
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField select size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
            </TextField>
            <TextField size="small" type="number" label="Quantity damaged" value={qty} onChange={(e) => setQty(e.target.value)} error={!!qtyErr} helperText={qtyErr || `${max} on hand here`} inputProps={{ min: 1, step: 1 }} />
            <TextField size="small" label="What happened" required value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 300 }} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {txnId ? <Button variant="contained" onClick={onDone}>Done</Button> : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="contained" color="warning" disabled={busy || !qty || !!qtyErr || !reason.trim() || !locationId} onClick={submit}>Write off</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
