import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, IconButton, InputAdornment, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import AddIcon from '@mui/icons-material/Add';
import { errMsg } from '../api/client';
import {
  inventory, LOCATION_TYPES, Overview, OverviewItem, StockLocation, StockTxnRow, TXN_TYPES,
} from '../api/inventory';
import DistributionTab from '../components/inventory/DistributionTab';

/**
 * Multi-Location Inventory. Read the overview grid (item x total, with the
 * per-location split), post receive/issue/adjustment/return at a location, or
 * transfer between locations. Every action goes through the ledger — there is no
 * "edit the number" field anywhere on this page by design.
 */
export default function InventoryPage() {
  const [tab, setTab] = useState(0);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <Inventory2Icon color="primary" />
        <Typography variant="h5" fontWeight={800}>Inventory</Typography>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Stock" />
        <Tab label="Movements" />
        <Tab label="Locations" />
        <Tab label="Distribution" />
      </Tabs>
      {tab === 0 && <StockTab />}
      {tab === 1 && <MovementsTab />}
      {tab === 2 && <LocationsTab />}
      {tab === 3 && <DistributionTab />}
    </Box>
  );
}

function StockTab() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [locationId, setLocationId] = useState('');
  const [detail, setDetail] = useState<OverviewItem | null>(null);
  const [txnFor, setTxnFor] = useState<OverviewItem | null>(null);
  const [xferFor, setXferFor] = useState<OverviewItem | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    inventory.overview({ q: q || undefined, locationId: locationId || undefined })
      .then(setData).catch(() => setData(null)).finally(() => setLoading(false));
  }, [q, locationId]);
  useEffect(load, [load]);

  const can = data?.can;
  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder="Search item / code" value={q} onChange={(e) => setQ(e.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="At location" value={locationId} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 190 }}>
            <MenuItem value="">All locations (total)</MenuItem>
            {(data?.locations ?? []).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </TextField>
        </Stack>
      </Paper>

      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Item</TableCell><TableCell align="right">{locationId ? 'At location' : 'Total on hand'}</TableCell>
              <TableCell>Unit</TableCell><TableCell align="right">Actions</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {(data?.items ?? []).map((it) => (
                <TableRow key={it.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600} sx={{ cursor: 'pointer' }} onClick={() => setDetail(it)}>{it.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{it.code}{it.low && <Chip size="small" color="warning" label="Low" sx={{ ml: 1, height: 16, fontSize: 9 }} />}</Typography>
                  </TableCell>
                  <TableCell align="right"><Typography fontWeight={700}>{locationId ? it.atLocation ?? 0 : it.total}</Typography></TableCell>
                  <TableCell>{it.unit}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      {can?.postTransaction && <Button size="small" startIcon={<AddIcon />} onClick={() => setTxnFor(it)}>Move</Button>}
                      {can?.postTransaction && <Tooltip title="Transfer between locations"><IconButton size="small" onClick={() => setXferFor(it)}><SwapHorizIcon fontSize="small" /></IconButton></Tooltip>}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
              {(data?.items.length ?? 0) === 0 && <TableRow><TableCell colSpan={4} align="center" sx={{ py: 4, color: 'text.secondary' }}>No items</TableCell></TableRow>}
            </TableBody>
          </Table>
        </Paper>
      )}

      {detail && <ItemStockDialog itemId={detail.id} name={detail.name} onClose={() => setDetail(null)} />}
      {txnFor && <PostDialog item={txnFor} locations={data?.locations ?? []} onClose={() => setTxnFor(null)} onDone={() => { setTxnFor(null); load(); }} />}
      {xferFor && <TransferDialog item={xferFor} locations={data?.locations ?? []} onClose={() => setXferFor(null)} onDone={() => { setXferFor(null); load(); }} />}
    </Box>
  );
}

function ItemStockDialog({ itemId, name, onClose }: { itemId: string; name: string; onClose: () => void }) {
  const [d, setD] = useState<Awaited<ReturnType<typeof inventory.itemStock>> | null>(null);
  useEffect(() => { inventory.itemStock(itemId).then(setD).catch(() => {}); }, [itemId]);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{name}</DialogTitle>
      <DialogContent dividers>
        {!d ? <CircularProgress size={22} /> : (
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Location</TableCell><TableCell align="right">Qty</TableCell></TableRow></TableHead>
            <TableBody>
              {d.byLocation.map((b) => (
                <TableRow key={b.locationId}><TableCell>{b.locationName}<Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{b.type}</Typography></TableCell><TableCell align="right">{b.qty}</TableCell></TableRow>
              ))}
              <TableRow><TableCell sx={{ fontWeight: 800 }}>Total</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{d.total}</TableCell></TableRow>
            </TableBody>
          </Table>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function PostDialog({ item, locations, onClose, onDone }: { item: OverviewItem; locations: StockLocation[]; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState('receive');
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setErr('');
    try { await inventory.post({ itemId: item.id, locationId, type, qty: Number(qty), note: note || undefined }); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Stock movement — {item.name}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)}>
            {TXN_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </TextField>
          <TextField size="small" type="number" label={type === 'adjustment' ? 'Adjust by (+/-)' : 'Quantity'} value={qty} onChange={(e) => setQty(e.target.value)}
            helperText={type === 'adjustment' ? 'A signed correction, e.g. -3' : 'Whole number greater than zero'} />
          <TextField size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !qty || !locationId} onClick={submit}>Post</Button>
      </DialogActions>
    </Dialog>
  );
}

function TransferDialog({ item, locations, onClose, onDone }: { item: OverviewItem; locations: StockLocation[]; onClose: () => void; onDone: () => void }) {
  const [sourceLocationId, setSource] = useState(locations[0]?.id ?? '');
  const [destLocationId, setDest] = useState(locations[1]?.id ?? '');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setErr('');
    try { await inventory.transfer({ itemId: item.id, sourceLocationId, destLocationId, qty: Number(qty), note: note || undefined }); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Transfer — {item.name}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField select size="small" label="From" value={sourceLocationId} onChange={(e) => setSource(e.target.value)}>
            {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="To" value={destLocationId} onChange={(e) => setDest(e.target.value)}>
            {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </TextField>
          <TextField size="small" type="number" label="Quantity" value={qty} onChange={(e) => setQty(e.target.value)} />
          <TextField size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !qty || sourceLocationId === destLocationId} onClick={submit}>Transfer</Button>
      </DialogActions>
    </Dialog>
  );
}

function MovementsTab() {
  const [rows, setRows] = useState<StockTxnRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState('');
  useEffect(() => {
    setLoading(true);
    inventory.transactions({ type: type || undefined }).then(setRows).catch(() => setRows([])).finally(() => setLoading(false));
  }, [type]);
  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <TextField select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">All movements</MenuItem>
          {['receive', 'issue', 'transfer', 'adjustment', 'distribution', 'return'].map((t) => <MenuItem key={t} value={t} sx={{ textTransform: 'capitalize' }}>{t}</MenuItem>)}
        </TextField>
      </Paper>
      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>When</TableCell><TableCell>Item</TableCell><TableCell>Location</TableCell>
              <TableCell>Type</TableCell><TableCell align="right">Change</TableCell><TableCell align="right">Balance</TableCell><TableCell>By</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</TableCell>
                  <TableCell>{r.itemName}<Typography variant="caption" color="text.secondary" display="block">{r.itemCode}</Typography></TableCell>
                  <TableCell>{r.locationName}</TableCell>
                  <TableCell><Chip size="small" label={r.type} sx={{ textTransform: 'capitalize' }} /></TableCell>
                  <TableCell align="right" sx={{ color: r.qtyDelta < 0 ? 'error.main' : 'success.main', fontWeight: 700 }}>{r.qtyDelta > 0 ? `+${r.qtyDelta}` : r.qtyDelta}</TableCell>
                  <TableCell align="right">{r.balanceAfter}</TableCell>
                  <TableCell>{r.by || '—'}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>No movements</TableCell></TableRow>}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}

function LocationsTab() {
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', type: 'warehouse', project: '', note: '' });
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([inventory.locations(true), inventory.overview()])
      .then(([locs, ov]) => { setLocations(locs); setCanManage(ov.can.manageLocations); })
      .catch(() => {}).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setErr('');
    try { await inventory.createLocation(form); setOpen(false); setForm({ name: '', type: 'warehouse', project: '', note: '' }); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const typeLabel = useMemo(() => Object.fromEntries(LOCATION_TYPES.map((t) => [t.key, t.label])), []);

  return (
    <Box>
      {canManage && <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2, borderRadius: 999 }} onClick={() => setOpen(true)}>New Location</Button>}
      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Grid container spacing={2}>
          {locations.map((l) => (
            <Grid item xs={12} sm={6} md={4} key={l.id}>
              <Paper sx={{ p: 2, borderRadius: 3, opacity: l.isActive ? 1 : 0.55 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>{l.name}</Typography>
                  {l.isDefault && <Chip size="small" color="primary" label="Default" />}
                  {!l.isActive && <Chip size="small" label="Archived" />}
                </Stack>
                <Typography variant="caption" color="text.secondary">{typeLabel[l.type] ?? l.type}{l.project ? ` · ${l.project}` : ''}</Typography>
                {l.note && <Typography variant="body2" color="text.secondary" mt={1}>{l.note}</Typography>}
              </Paper>
            </Grid>
          ))}
        </Grid>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>New Location</DialogTitle>
        <DialogContent dividers>
          {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
            <TextField select size="small" label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {LOCATION_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
            </TextField>
            <TextField size="small" label="Project (optional)" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} />
            <TextField size="small" label="Note (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={!form.name.trim()} onClick={save}>Create</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
