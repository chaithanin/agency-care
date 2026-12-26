import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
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
import CatalogueTab from '../components/inventory/CatalogueTab';
import AssetsTab from '../components/inventory/AssetsTab';
import SuppliersTab from '../components/inventory/SuppliersTab';
import MaterialsReportTab from '../components/inventory/MaterialsReportTab';
import { materials, type MaterialsCaps, type LocationOption, type Named } from '../api/materialsInventory';
import { formatDateTime } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton, TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { useAuth } from '../auth/AuthContext';

/**
 * AC-02 - the media list, its 30-day usage and the distribution log live on /posm.
 * They are part of the same cupboard, so this page links to them instead of leaving
 * that screen reachable only by typing the URL. The link is shown only to the roles
 * those endpoints accept, so nobody is sent into a refusal.
 */
const MEDIA_LIST_ROLES = ['admin', 'super_admin', 'manager', 'closer'];

/**
 * Multi-Location Inventory. Read the overview grid (item x total, with the
 * per-location split), post receive/issue/adjustment/return at a location, or
 * transfer between locations. Every action goes through the ledger — there is no
 * "edit the number" field anywhere on this page by design.
 */
export default function InventoryPage() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  // A scanned QR label opens here: `?item=CODE` on the Catalogue tab, `?asset=TAG` on the Assets tab.
  const openItem = params.get('item');
  const openAsset = params.get('asset');
  const tab = openItem ? 'catalogue' : openAsset ? 'assets' : (params.get('tab') ?? 'stock');
  const setTab = (t: string) => setParams(t === 'stock' ? {} : { tab: t }, { replace: true });
  // #34: what this person may do with the materials inventory, so only tabs that will work are shown.
  const [can, setCan] = useState<MaterialsCaps | null>(null);
  const [refs, setRefs] = useState<{ projects: Named[]; locations: LocationOption[] }>({ projects: [], locations: [] });
  useEffect(() => { materials.can().then(setCan).catch(() => setCan(null)); }, []);
  useEffect(() => {
    if (tab !== 'reports') return;
    materials.catalogue().then((c) => setRefs({ projects: c.projects, locations: c.locations })).catch(() => undefined);
  }, [tab]);
  const tabs = [
    { key: 'stock', label: 'Stock' },
    { key: 'catalogue', label: 'Catalogue' },
    { key: 'assets', label: 'Assets' },
    { key: 'movements', label: 'Movements' },
    { key: 'locations', label: 'Locations' },
    { key: 'distribution', label: 'Distribution' },
    ...(can?.seeCosts ? [{ key: 'suppliers', label: 'Suppliers' }, { key: 'reports', label: 'Reports' }] : []),
  ];
  const shown = tabs.some((t) => t.key === tab) ? tab : 'stock';
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Inventory2Icon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Marketing Materials</Typography>
          <Typography variant="body2" color="text.secondary">
            Leaflets, gifts and other marketing stock - not property units.
          </Typography>
        </Box>
        <Box flexGrow={1} />
        {MEDIA_LIST_ROLES.includes(user?.role ?? '') && (
          <Button size="small" variant="outlined" component={RouterLink} to="/posm">
            Media list &amp; distribution log
          </Button>
        )}
      </Stack>
      <Tabs value={shown} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {tabs.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
      </Tabs>
      {shown === 'stock' && <StockTab />}
      {shown === 'catalogue' && <CatalogueTab openItem={openItem} onOpenAsset={(id) => setParams({ asset: id }, { replace: true })} />}
      {shown === 'assets' && <AssetsTab openAsset={openAsset} />}
      {shown === 'movements' && <MovementsTab />}
      {shown === 'locations' && <LocationsTab />}
      {shown === 'distribution' && <DistributionTab />}
      {shown === 'suppliers' && can && <SuppliersTab can={can} />}
      {shown === 'reports' && <MaterialsReportTab projects={refs.projects} locations={refs.locations} />}
    </Box>
  );
}

const EMPTY_ITEMS: OverviewItem[] = [];

function StockTab() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = usePageState('invStock.q', '');
  const [locationId, setLocationId] = usePageState('invStock.location', '');
  // The item's stock box is a step of the history (Back closes it, Forward opens it again); only its id and name are kept
  const [detail, setDetail] = usePageState<Pick<OverviewItem, 'id' | 'name'> | null>('invStock.detail', null, { step: true });
  const [txnFor, setTxnFor] = useState<OverviewItem | null>(null);
  const [xferFor, setXferFor] = useState<OverviewItem | null>(null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    inventory.overview({ q: q || undefined, locationId: locationId || undefined })
      .then(setData).catch((e) => { setData(null); setLoadError(errMsg(e)); }).finally(() => setLoading(false));
  }, [q, locationId]);
  useEffect(load, [load]);
  const pg = usePagination(data?.items ?? EMPTY_ITEMS, 'inventory.stock');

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

      {loadError ? <LoadError what="stock" error={loadError} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Item</TableCell><TableCell align="right">{locationId ? 'At location' : 'Total on hand'}</TableCell>
              <TableCell>Unit</TableCell><TableCell align="right">Actions</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={4} />}
              {!loading && pg.pageRows.map((it) => (
                <TableRow key={it.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600} sx={{ cursor: 'pointer' }} onClick={() => setDetail({ id: it.id, name: it.name })}>{it.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{it.code}{it.low && <Chip size="small" color="warning" label="Low" sx={{ ml: 1, height: 16, fontSize: 9 }} />}</Typography>
                  </TableCell>
                  <TableCell align="right"><Typography fontWeight={700}>{locationId ? it.atLocation ?? 0 : it.total}</Typography></TableCell>
                  <TableCell>{it.unit}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      {can?.postTransaction && <Button size="small" startIcon={<AddIcon />} onClick={() => setTxnFor(it)}>Move</Button>}
                      {can?.postTransaction && <Tooltip title="Transfer between locations"><IconButton size="small" aria-label={`Transfer ${it.name} between locations`} onClick={() => setXferFor(it)}><SwapHorizIcon fontSize="small" /></IconButton></Tooltip>}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && (data?.items.length ?? 0) === 0 && (
                <TableRow>
                  <TableCell colSpan={4} sx={{ p: 0 }}>
                    {q || locationId
                      ? <EmptyState title="No matching items" message="Nothing matches this search or location. Clear the filters to see all stock." />
                      : <EmptyState title="No stock items yet" message="Items appear here once stock is received into a location." />}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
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
  const [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); inventory.itemStock(itemId).then(setD).catch((e) => setErr(errMsg(e))); }, [itemId]);
  useEffect(load, [load]);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{name}</DialogTitle>
      <DialogContent dividers>
        {err ? <LoadError compact what="stock by location" error={err} onRetry={load} /> : !d ? <CircularProgress size={22} /> : (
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
  const qtyNum = Number(qty);
  const qtyError = qty === '' ? '' : !Number.isInteger(qtyNum)
    ? 'Enter a whole number'
    : type === 'adjustment' ? (qtyNum === 0 ? 'An adjustment cannot be zero' : '')
    : qtyNum <= 0 ? 'Enter a quantity greater than zero' : '';
  const submit = async () => {
    if (busy || qtyError) return;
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
          <TextField size="small" type="number" required label={type === 'adjustment' ? 'Adjust by (+/-)' : 'Quantity'} value={qty} onChange={(e) => setQty(e.target.value)}
            inputProps={type === 'adjustment' ? { step: 1 } : { min: 1, step: 1 }} error={!!qtyError}
            helperText={qtyError || (type === 'adjustment' ? 'A signed correction, e.g. -3' : 'Whole number greater than zero')} />
          <TextField size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !qty || !!qtyError || !locationId} onClick={submit}>Post</Button>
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
  const qtyError = qty === '' ? '' : !(Number.isInteger(Number(qty)) && Number(qty) > 0) ? 'Enter a whole number greater than zero' : '';
  const submit = async () => {
    if (busy || qtyError) return;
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
          <TextField size="small" type="number" required label="Quantity" value={qty} onChange={(e) => setQty(e.target.value)}
            inputProps={{ min: 1, step: 1 }} error={!!qtyError}
            helperText={qtyError || (sourceLocationId && sourceLocationId === destLocationId ? 'Choose a different destination location' : undefined)} />
          <TextField size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !qty || !!qtyError || sourceLocationId === destLocationId} onClick={submit}>Transfer</Button>
      </DialogActions>
    </Dialog>
  );
}

function MovementsTab() {
  const [rows, setRows] = useState<StockTxnRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [type, setType] = usePageState('invMovements.type', '');
  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    inventory.transactions({ type: type || undefined }).then(setRows).catch((e) => { setRows([]); setLoadError(errMsg(e)); }).finally(() => setLoading(false));
  }, [type]);
  useEffect(load, [load]);
  const pg = usePagination(rows, 'inventory.movements');
  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <TextField select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">All movements</MenuItem>
          {['receive', 'issue', 'transfer', 'adjustment', 'distribution', 'return'].map((t) => <MenuItem key={t} value={t} sx={{ textTransform: 'capitalize' }}>{t}</MenuItem>)}
        </TextField>
      </Paper>
      {loadError ? <LoadError what="stock movements" error={loadError} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>When</TableCell><TableCell>Item</TableCell><TableCell>Location</TableCell>
              <TableCell>Type</TableCell><TableCell align="right">Change</TableCell><TableCell align="right">Balance</TableCell><TableCell>By</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={7} />}
              {!loading && pg.pageRows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.at)}</TableCell>
                  <TableCell>{r.itemName}<Typography variant="caption" color="text.secondary" display="block">{r.itemCode}</Typography></TableCell>
                  <TableCell>{r.locationName}</TableCell>
                  <TableCell><Chip size="small" label={r.type} sx={{ textTransform: 'capitalize' }} /></TableCell>
                  <TableCell align="right" sx={{ color: r.qtyDelta < 0 ? 'error.main' : 'success.main', fontWeight: 700 }}>{r.qtyDelta > 0 ? `+${r.qtyDelta}` : r.qtyDelta}</TableCell>
                  <TableCell align="right">{r.balanceAfter}</TableCell>
                  <TableCell>{r.by || '—'}</TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} sx={{ p: 0 }}>
                    {type
                      ? <EmptyState title="No matching movements" message="No movements of this type. Choose All movements to see everything." />
                      : <EmptyState title="No stock movements yet" message="Receipts, issues, transfers and adjustments will be listed here." />}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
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
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    Promise.all([inventory.locations(true), inventory.overview()])
      .then(([locs, ov]) => { setLocations(locs); setCanManage(ov.can.manageLocations); })
      .catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    if (busy) return;
    setErr(''); setBusy(true);
    try { await inventory.createLocation(form); setOpen(false); setForm({ name: '', type: 'warehouse', project: '', note: '' }); load(); }
    catch (e) { setErr(errMsg(e)); }
    finally { setBusy(false); }
  };
  const typeLabel = useMemo(() => Object.fromEntries(LOCATION_TYPES.map((t) => [t.key, t.label])), []);

  return (
    <Box>
      {canManage && <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2, borderRadius: 999 }} onClick={() => setOpen(true)}>New Location</Button>}
      {loadError ? <LoadError what="locations" error={loadError} onRetry={load} /> : loading ? (
        <Grid container spacing={2}>
          {[0, 1, 2].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><CardSkeleton /></Grid>)}
        </Grid>
      ) : locations.length === 0 ? (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title="No locations yet" message="Add a warehouse or site location to start tracking stock."
            createLabel="New Location" onCreate={canManage ? () => setOpen(true) : undefined} />
        </Paper>
      ) : (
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
            <TextField size="small" label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
            <TextField select size="small" label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {LOCATION_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
            </TextField>
            <TextField size="small" label="Project (optional)" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} />
            <TextField size="small" label="Note (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={!form.name.trim() || busy} onClick={save}>Create</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
