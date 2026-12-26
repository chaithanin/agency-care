import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { api, errMsg } from '../../api/client';
import { distribution, DistributionRow } from '../../api/distribution';
import { inventory, StockLocation, OverviewItem } from '../../api/inventory';
import { formatDate } from '../../utils/format';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import StaffName from '../StaffName';
import { TableSkeleton } from '../Skeletons';
import { usePagination } from '../../hooks/usePagination';
import TablePager from '../TablePager';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { businessToday } from '../../utils/today';

interface Agency { id: string; code: string; name: string }

/**
 * Brochure Distribution (module 4). Every record needs at least one evidence file
 * (enforced on the server too); the form will not submit without one. Records are
 * append-only — there is no edit or delete, and evidence cannot be removed.
 */
export default function DistributionTab() {
  const [rows, setRows] = useState<DistributionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [canPost, setCanPost] = useState(false);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    Promise.all([distribution.list(), inventory.overview()])
      .then(([list, ov]) => { setRows(list); setCanPost(ov.can.postTransaction); })
      .catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  const pg = usePagination(rows, 'inventory.distribution');

  return (
    <Box>
      {canPost && <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2, borderRadius: 999 }} onClick={() => setOpen(true)}>Record Distribution</Button>}
      {loadError ? <LoadError what="distributions" error={loadError} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Item</TableCell>
              <TableCell align="right">Qty</TableCell><TableCell>Received by</TableCell><TableCell>Evidence</TableCell><TableCell>By</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={7} />}
              {!loading && pg.pageRows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.distributedAt)}</TableCell>
                  <TableCell>{r.agencyName}<Typography variant="caption" color="text.secondary" display="block">{r.agencyCode}{r.project ? ` · ${r.project}` : ''}</Typography></TableCell>
                  <TableCell>{r.itemName}<Typography variant="caption" color="text.secondary" display="block">{r.itemCode}</Typography></TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{r.qty}</TableCell>
                  <TableCell>{r.receivedBy || '—'}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {r.files.map((f) => (
                        <Button key={f.id} size="small" startIcon={<VisibilityIcon />} href={distribution.fileUrl(r.id, f.id)} target="_blank" rel="noreferrer" sx={{ minWidth: 0 }}>
                          {f.fileName.length > 14 ? `${f.fileName.slice(0, 12)}…` : f.fileName}
                        </Button>
                      ))}
                    </Stack>
                  </TableCell>
                  {/* who keyed it in: our staff, by name ("Received by" is the agency's person, no face) */}
                  <TableCell><StaffName name={r.by} /></TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} sx={{ p: 0 }}>
                    <EmptyState title="No distributions recorded yet" message="Record a brochure or material hand-over with its evidence file."
                      createLabel="Record Distribution" onCreate={canPost ? () => setOpen(true) : undefined} />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
        </Paper>
      )}
      {open && <RecordDialog onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />}
    </Box>
  );
}

function RecordDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [items, setItems] = useState<OverviewItem[]>([]);
  const [form, setForm] = useState({ agencyId: '', project: '', itemId: '', locationId: '', qty: '', receivedBy: '', deliveredBy: '', note: '', distributedAt: businessToday() });
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [initialForm] = useState(() => JSON.stringify(form));
  const guard = useUnsavedGuard(files.length > 0 || JSON.stringify(form) !== initialForm);

  useEffect(() => {
    // The dropdown renders `name · code`, so the picker's three fields are the whole need; the
    // full `/agencies` reads a 121-column row and a join per agency to answer the same question.
    api.get<{ items: Agency[] }>('/agencies/picker').then((r) => setAgencies(r.data?.items ?? [])).catch(() => {});
    inventory.locations().then(setLocations).catch(() => {});
    inventory.overview().then((o) => setItems(o.items)).catch(() => {});
  }, []);

  const submit = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => { if (v) fd.append(k, v); });
      files.forEach((f) => fd.append('files', f));
      await distribution.create(fd);
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const qtyError = form.qty !== '' && !(Number.isInteger(Number(form.qty)) && Number(form.qty) > 0) ? 'Enter a whole number greater than zero' : '';
  const ready = form.agencyId && form.itemId && form.locationId && Number(form.qty) > 0 && !qtyError && files.length > 0;

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>Record Distribution</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" required label="Agency" value={form.agencyId} onChange={(e) => setForm({ ...form, agencyId: e.target.value })}>
              {agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.code}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Project (optional)" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" required label="Item" value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })}>
              {items.map((i) => <MenuItem key={i.id} value={i.id}>{i.name} ({i.total} on hand)</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" required label="From location" value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })}>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" required label="Quantity" inputProps={{ min: 1, step: 1 }}
            error={!!qtyError} helperText={qtyError || undefined} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={form.distributedAt} onChange={(e) => setForm({ ...form, distributedAt: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Received by (agency)" value={form.receivedBy} onChange={(e) => setForm({ ...form, receivedBy: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Delivered by" value={form.deliveredBy} onChange={(e) => setForm({ ...form, deliveredBy: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Grid>
          <Grid item xs={12}>
            <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} fullWidth>
              Add evidence (required) — photo, receipt or PDF
              <input hidden type="file" multiple accept="image/*,application/pdf" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
            </Button>
            <Stack direction="row" spacing={0.5} mt={1} flexWrap="wrap" useFlexGap>
              {files.map((f, i) => <Chip key={i} size="small" label={f.name} aria-label={`Evidence file ${f.name} (press Delete to remove)`} onDelete={() => setFiles(files.filter((_, j) => j !== i))} />)}
            </Stack>
            {files.length === 0 && <Typography variant="caption" color="warning.main">At least one evidence file is required to save.</Typography>}
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" disabled={!ready || busy} onClick={submit}>{busy ? <CircularProgress size={18} /> : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}
