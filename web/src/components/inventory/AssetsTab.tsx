import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  InputAdornment, MenuItem, Paper, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { errMsg } from '../../api/client';
import {
  ASSET_CONDITIONS, ASSET_STATUSES, conditionLabel, materials, statusLabel,
  type AssetList, type AssetRow, type CatalogueItem, type MaterialsCaps, type Qr,
} from '../../api/materialsInventory';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { TableSkeleton } from '../Skeletons';
import TablePager from '../TablePager';
import { toast } from '../toast';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import { formatDate, formatDateTime, formatMoney } from '../../utils/format';
import { printQrLabels } from '../../utils/qrLabels';
import { saveAuthedFile } from '../../utils/download';
import HistoryList from './HistoryList';
import ImportDialog from './ImportDialog';
import PhotoGallery from './PhotoGallery';
import { ExportOnly } from '../../auth/exportAccess';

const NONE: AssetRow[] = [];
const CONDITION_TONE: Record<string, 'success' | 'default' | 'warning' | 'error'> = { new: 'success', good: 'success', fair: 'default', damaged: 'warning', broken: 'error' };

/**
 * The asset register (#34): each display, stand or device that lasts, with its own tag and QR
 * label, where it is (location and room / area), its state, damage, supplier and cost, photos
 * and history. Consumables stay counted on the Stock tab; only items of kind Asset are here.
 */
export default function AssetsTab({ openAsset }: { openAsset?: string | null }) {
  const [data, setData] = useState<AssetList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = usePageState('assets.q', '');
  const [projectId, setProjectId] = usePageState('assets.project', '');
  const [locationId, setLocationId] = usePageState('assets.location', '');
  const [status, setStatus] = usePageState('assets.status', '');
  const [condition, setCondition] = usePageState('assets.condition', '');
  const [disposed, setDisposed] = usePageState('assets.disposed', false);
  const [picked, setPicked] = useState<string[]>([]);
  const [detail, setDetail] = useState<string | null>(openAsset ?? null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => { if (openAsset) setDetail(openAsset); }, [openAsset]);

  const load = useCallback(() => {
    setLoading(true); setError('');
    materials.assets({
      q: q || undefined, projectId: projectId || undefined, locationId: locationId || undefined,
      status: status || undefined, condition: condition || undefined, disposed: disposed ? 1 : undefined,
    }).then(setData).catch((e) => { setData(null); setError(errMsg(e)); }).finally(() => setLoading(false));
  }, [q, projectId, locationId, status, condition, disposed]);
  useEffect(load, [load]);
  const rows = data?.assets ?? NONE;
  const pg = usePagination(rows, 'inventory.assets');
  const can = data?.can;

  const labels = async () => {
    const ids = picked.length ? picked : rows.map((r) => r.id);
    if (!ids.length) return;
    if (ids.length > 300) { toast.error('Choose at most 300 assets to print'); return; }
    try {
      const got = await materials.labels({ assetIds: ids });
      if (!printQrLabels(got.map((l) => ({ title: l.title, sub: l.sub, dataUrl: l.dataUrl })), 'Asset QR labels')) toast.error('Allow pop-ups to print');
    } catch (e) { toast.error(errMsg(e)); }
  };
  const exportAs = (format: 'xlsx' | 'csv') => saveAuthedFile('/inventory/export', `inventory-assets.${format}`, { what: 'assets', format })
    .catch((e) => toast.error(errMsg(e)));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          <TextField size="small" placeholder="Search tag, serial, item, room" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 200 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">All projects</MenuItem><MenuItem value="none">No project</MenuItem>
            {(data?.projects ?? []).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">All locations</MenuItem><MenuItem value="none">No location</MenuItem>
            {(data?.locations ?? []).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">Any status</MenuItem>
            {ASSET_STATUSES.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Condition" value={condition} onChange={(e) => setCondition(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">Any condition</MenuItem>
            {ASSET_CONDITIONS.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
          </TextField>
          <FormControlLabel control={<Switch size="small" checked={disposed} onChange={(e) => setDisposed(e.target.checked)} />} label="Show disposed" />
        </Stack>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {can?.keepAssets && <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>Register asset</Button>}
          <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<QrCode2Icon />} onClick={labels} disabled={!rows.length}>{picked.length ? `QR labels (${picked.length})` : 'QR labels'}</Button>
          {can?.seeCosts && <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportAs('xlsx')}>Excel</Button>}
          {can?.seeCosts && <Button size="small" variant="outlined" onClick={() => exportAs('csv')}>CSV</Button>}
          </ExportOnly>
          {can?.keepAssets && <Button size="small" variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>Import</Button>}
        </Stack>
      </Paper>

      {error ? <LoadError what="assets" error={error} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell padding="checkbox" />
              <TableCell>Tag</TableCell><TableCell>Item</TableCell><TableCell>Project</TableCell><TableCell>Location · room</TableCell>
              <TableCell>Status</TableCell><TableCell>Condition</TableCell>
              {can?.seeCosts && <TableCell align="right">Cost (THB)</TableCell>}
            </TableRow></TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={8} />}
              {!loading && pg.pageRows.map((a) => (
                <TableRow key={a.id} hover sx={{ cursor: 'pointer', opacity: a.status === 'disposed' ? 0.5 : 1 }} onClick={() => setDetail(a.id)}>
                  <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                    <Checkbox size="small" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} inputProps={{ 'aria-label': `Choose ${a.tag}` }} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{a.tag}{a.photos > 0 && <Typography component="span" variant="caption" color="text.secondary"> · {a.photos} photo{a.photos === 1 ? '' : 's'}</Typography>}</TableCell>
                  <TableCell>{a.itemName}<Typography variant="caption" color="text.secondary" display="block">{a.itemCode}{a.serialNo ? ` · S/N ${a.serialNo}` : ''}</Typography></TableCell>
                  <TableCell>{a.project ?? '-'}</TableCell>
                  <TableCell>{[a.location, a.room].filter(Boolean).join(' · ') || '-'}</TableCell>
                  <TableCell>{statusLabel(a.status)}</TableCell>
                  <TableCell><Chip size="small" label={conditionLabel(a.condition)} color={CONDITION_TONE[a.condition] ?? 'default'} variant="outlined" /></TableCell>
                  {can?.seeCosts && <TableCell align="right">{a.purchaseCost == null ? '-' : formatMoney(a.purchaseCost, 2)}</TableCell>}
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow><TableCell colSpan={8} sx={{ p: 0 }}>
                  <EmptyState title="No assets" message="Set an item's Kind to Asset on the Catalogue tab, then register each piece here with its own tag." />
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
        </Paper>
      )}

      {detail && data && <AssetDetailDialog assetKey={detail} list={data} onClose={() => setDetail(null)} onChanged={load} />}
      {adding && data && <AssetFormDialog list={data} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); load(); setDetail(id); }} />}
      {importing && <ImportDialog what="assets" onClose={() => setImporting(false)} onDone={load} />}
    </Box>
  );
}

type Form = Record<'itemId' | 'tag' | 'serialNo' | 'projectId' | 'locationId' | 'room' | 'status' | 'condition' | 'supplierId' | 'purchaseCost' | 'purchasedAt' | 'warrantyUntil' | 'note', string>;
const formOf = (a?: AssetRow): Form => ({
  itemId: a?.itemId ?? '', tag: a?.tag ?? '', serialNo: a?.serialNo ?? '', projectId: a?.projectId ?? '', locationId: a?.locationId ?? '',
  room: a?.room ?? '', status: a?.status ?? 'in_store', condition: a?.condition ?? 'good', supplierId: a?.supplierId ?? '',
  purchaseCost: a?.purchaseCost == null ? '' : String(a.purchaseCost), purchasedAt: a?.purchasedAt ?? '', warrantyUntil: a?.warrantyUntil ?? '', note: a?.note ?? '',
});
/** Blank text means "none"; the server reads null as clearing the field. */
const bodyOf = (f: Form, can: MaterialsCaps, isNew: boolean) => {
  const b: Record<string, unknown> = {
    serialNo: f.serialNo || null, projectId: f.projectId || null, locationId: f.locationId || null, room: f.room || null,
    status: f.status, condition: f.condition, purchasedAt: f.purchasedAt || null, warrantyUntil: f.warrantyUntil || null, note: f.note || null,
  };
  if (isNew) { b.itemId = f.itemId; if (f.tag.trim()) b.tag = f.tag.trim(); } else b.tag = f.tag.trim();
  if (can.seeCosts) { b.supplierId = f.supplierId || null; b.purchaseCost = f.purchaseCost.trim() || null; }
  return b;
};

function AssetFields({ form, set, list, isNew, items }: { form: Form; set: (f: Form) => void; list: AssetList; isNew: boolean; items: CatalogueItem[] }) {
  const f = (k: keyof Form) => ({ value: form[k], onChange: (e: ChangeEvent<HTMLInputElement>) => set({ ...form, [k]: e.target.value }) });
  return (
    <Stack spacing={2} sx={{ mt: 0.5 }}>
      {isNew && (
        <TextField select size="small" label="Item" required {...f('itemId')}
          helperText={items.length ? 'Only items whose Kind is Asset' : 'No item is an asset yet: set an item\'s Kind to Asset on the Catalogue tab'}>
          {items.map((i) => <MenuItem key={i.id} value={i.id}>{i.name} ({i.code})</MenuItem>)}
        </TextField>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField size="small" label="Asset tag" {...f('tag')} sx={{ flex: 1 }} helperText={isNew ? 'Leave empty to number it from the item code' : 'Letters, digits, dot, dash'} />
        <TextField size="small" label="Serial number" {...f('serialNo')} sx={{ flex: 1 }} />
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select size="small" label="Project" {...f('projectId')} sx={{ flex: 1 }} helperText={isNew ? 'Empty: the item\'s project' : undefined}>
          <MenuItem value="">No project</MenuItem>
          {list.projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Location" {...f('locationId')} sx={{ flex: 1 }}>
          <MenuItem value="">No location</MenuItem>
          {list.locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
        </TextField>
        <TextField size="small" label="Room / area" {...f('room')} sx={{ flex: 1 }} placeholder="e.g. Sales gallery, 2nd floor" />
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select size="small" label="Status" {...f('status')} sx={{ flex: 1 }}>
          {ASSET_STATUSES.filter((s) => s.key !== 'disposed').map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Condition" {...f('condition')} sx={{ flex: 1 }}>
          {ASSET_CONDITIONS.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
        </TextField>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select size="small" label="Supplier" {...f('supplierId')} sx={{ flex: 1 }}>
          <MenuItem value="">No supplier</MenuItem>
          {list.suppliers.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
        </TextField>
        <TextField size="small" label="Purchase cost" {...f('purchaseCost')} sx={{ flex: 1 }} inputProps={{ inputMode: 'decimal' }}
          InputProps={{ endAdornment: <InputAdornment position="end">THB</InputAdornment> }} />
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField size="small" type="date" label="Purchase date" {...f('purchasedAt')} sx={{ flex: 1 }} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="Warranty until" {...f('warrantyUntil')} sx={{ flex: 1 }} InputLabelProps={{ shrink: true }} />
      </Stack>
      <TextField size="small" label="Note" {...f('note')} multiline minRows={2} />
    </Stack>
  );
}

function AssetFormDialog({ list, onClose, onSaved }: { list: AssetList; onClose: () => void; onSaved: (id: string) => void }) {
  const [form, setForm] = useState<Form>(formOf());
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { materials.catalogue({ kind: 'asset' }).then((c) => setItems(c.items)).catch((e) => setErr(errMsg(e))); }, []);
  const save = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try { const a = await materials.createAsset(bodyOf(form, list.can, true)); toast.success(`Registered ${a.tag}`); onSaved(a.id); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Register an asset</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <AssetFields form={form} set={setForm} list={list} isNew items={items} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.itemId} onClick={save}>Register</Button>
      </DialogActions>
    </Dialog>
  );
}

function AssetDetailDialog({ assetKey, list, onClose, onChanged }: { assetKey: string; list: AssetList; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<{ asset: AssetRow; qr: Qr; can: MaterialsCaps } | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState('details');
  const [form, setForm] = useState<Form>(formOf());
  const [saveErr, setSaveErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [act, setAct] = useState<'damage' | 'dispose' | null>(null);
  const load = useCallback(() => {
    setErr('');
    materials.asset(assetKey).then((r) => { setD(r); setForm(formOf(r.asset)); }).catch((e) => setErr(errMsg(e)));
  }, [assetKey]);
  useEffect(load, [load]);
  const a = d?.asset;
  const canEdit = !!d?.can.keepAssets && a?.status !== 'disposed';
  const save = async () => {
    if (!a || busy) return;
    setBusy(true); setSaveErr('');
    try { await materials.updateAsset(a.id, bodyOf(form, d!.can, false)); toast.success('Saved'); load(); onChanged(); }
    catch (e) { setSaveErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {a ? <>{a.tag} <Typography component="span" color="text.secondary">{a.itemName}</Typography></> : 'Asset'}
        {a && <Chip size="small" sx={{ ml: 1 }} label={statusLabel(a.status)} />}
        {a && <Chip size="small" sx={{ ml: 0.5 }} label={conditionLabel(a.condition)} color={CONDITION_TONE[a.condition] ?? 'default'} variant="outlined" />}
      </DialogTitle>
      <DialogContent dividers sx={{ minHeight: 360 }}>
        {err ? <LoadError compact what="the asset" error={err} onRetry={load} /> : !d || !a ? <CircularProgress size={22} /> : (
          <>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>
              <Tab value="details" label="Details" /><Tab value="photos" label="Photos" /><Tab value="qr" label="QR code" />
              {d.can.seeCosts && <Tab value="history" label="History" />}
            </Tabs>
            {tab === 'details' && (
              <>
                {a.damageNote && (
                  <Alert severity={a.condition === 'broken' ? 'error' : 'warning'} sx={{ mb: 2 }}>
                    Damage{a.damagedAt ? ` reported ${formatDateTime(a.damagedAt)}` : ''}: {a.damageNote}
                  </Alert>
                )}
                {a.status === 'disposed' && <Alert severity="info" sx={{ mb: 2 }}>Disposed of {a.disposedAt ? formatDate(a.disposedAt) : ''}. Kept as a record; it cannot be changed.</Alert>}
                {saveErr && <Alert severity="error" sx={{ mb: 2 }}>{saveErr}</Alert>}
                <Box sx={{ pointerEvents: canEdit ? undefined : 'none', opacity: canEdit ? 1 : 0.85 }}>
                  <AssetFields form={form} set={setForm} list={list} isNew={false} items={[]} />
                </Box>
                {canEdit && (
                  <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
                    <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
                    <Button color="warning" variant="outlined" onClick={() => setAct('damage')}>Report damage</Button>
                    <Button color="error" variant="outlined" onClick={() => setAct('dispose')}>Dispose</Button>
                  </Stack>
                )}
              </>
            )}
            {tab === 'photos' && <PhotoGallery entity="inventory_asset" id={a.id} readOnly={!canEdit} onChanged={onChanged} />}
            {tab === 'qr' && (
              <Stack alignItems="center" spacing={1}>
                {d.qr.dataUrl ? <Box component="img" src={d.qr.dataUrl} alt={`QR code of ${a.tag}`} sx={{ width: 220, height: 220 }} /> : <Typography color="text.secondary">The QR code could not be drawn.</Typography>}
                <Typography variant="h6" fontWeight={800}>{a.tag}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all' }}>{d.qr.target}</Typography>
                <ExportOnly><Button variant="outlined" onClick={() => {
                  const where = [a.location, a.room].filter(Boolean).join(' · ');
                  if (!printQrLabels([{ title: a.tag, sub: [a.itemName, where].filter(Boolean).join(' - '), dataUrl: d.qr.dataUrl }], `QR label - ${a.tag}`)) toast.error('Allow pop-ups to print');
                }}>Print label</Button></ExportOnly>
              </Stack>
            )}
            {tab === 'history' && <HistoryList load={() => materials.assetHistory(a.id)} />}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
      {act && a && <ActionDialog kind={act} asset={a} onClose={() => setAct(null)} onDone={() => { setAct(null); load(); onChanged(); }} />}
    </Dialog>
  );
}

function ActionDialog({ kind, asset, onClose, onDone }: { kind: 'damage' | 'dispose'; asset: AssetRow; onClose: () => void; onDone: () => void }) {
  const [condition, setCondition] = useState('damaged');
  const [repair, setRepair] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      if (kind === 'damage') await materials.damageAsset(asset.id, { condition, reason: reason.trim(), sendForRepair: repair });
      else await materials.disposeAsset(asset.id, { reason: reason.trim() });
      toast.success(kind === 'damage' ? 'Damage recorded. Add photos on the Photos tab.' : 'Disposed');
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{kind === 'damage' ? `Report damage - ${asset.tag}` : `Dispose of ${asset.tag}`}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {kind === 'damage' && (
            <>
              <TextField select size="small" label="Condition now" value={condition} onChange={(e) => setCondition(e.target.value)}>
                <MenuItem value="damaged">Damaged</MenuItem><MenuItem value="broken">Broken</MenuItem>
              </TextField>
              <FormControlLabel control={<Checkbox checked={repair} onChange={(e) => setRepair(e.target.checked)} />} label="Send it for repair (status Under repair)" />
            </>
          )}
          {kind === 'dispose' && <Typography variant="body2" color="text.secondary">The asset stays on record as disposed, and cannot be changed afterwards.</Typography>}
          <TextField size="small" required label={kind === 'damage' ? 'What happened' : 'Why'} value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 300 }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color={kind === 'damage' ? 'warning' : 'error'} disabled={busy || !reason.trim()} onClick={submit}>{kind === 'damage' ? 'Record damage' : 'Dispose'}</Button>
      </DialogActions>
    </Dialog>
  );
}
