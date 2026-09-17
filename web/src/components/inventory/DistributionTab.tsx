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

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([distribution.list(), inventory.overview()])
      .then(([list, ov]) => { setRows(list); setCanPost(ov.can.postTransaction); })
      .catch(() => {}).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  return (
    <Box>
      {canPost && <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2, borderRadius: 999 }} onClick={() => setOpen(true)}>Record Distribution</Button>}
      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Item</TableCell>
              <TableCell align="right">Qty</TableCell><TableCell>Received by</TableCell><TableCell>Evidence</TableCell><TableCell>By</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{new Date(r.distributedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</TableCell>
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
                  <TableCell>{r.by || '—'}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>No distributions recorded</TableCell></TableRow>}
            </TableBody>
          </Table>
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
  const [form, setForm] = useState({ agencyId: '', project: '', itemId: '', locationId: '', qty: '', receivedBy: '', deliveredBy: '', note: '', distributedAt: new Date().toISOString().slice(0, 10) });
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Agency[]>('/agencies', { params: { take: 5000 } }).then((r) => setAgencies(r.data ?? [])).catch(() => {});
    inventory.locations().then(setLocations).catch(() => {});
    inventory.overview().then((o) => setItems(o.items)).catch(() => {});
  }, []);

  const submit = async () => {
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => { if (v) fd.append(k, v); });
      files.forEach((f) => fd.append('files', f));
      await distribution.create(fd);
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const ready = form.agencyId && form.itemId && form.locationId && Number(form.qty) > 0 && files.length > 0;

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Record Distribution</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Agency" value={form.agencyId} onChange={(e) => setForm({ ...form, agencyId: e.target.value })}>
              {agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.code}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Project (optional)" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Item" value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })}>
              {items.map((i) => <MenuItem key={i.id} value={i.id}>{i.name} ({i.total} on hand)</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="From location" value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })}>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Quantity" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></Grid>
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
              {files.map((f, i) => <Chip key={i} size="small" label={f.name} onDelete={() => setFiles(files.filter((_, j) => j !== i))} />)}
            </Stack>
            {files.length === 0 && <Typography variant="caption" color="warning.main">At least one evidence file is required to save.</Typography>}
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!ready || busy} onClick={submit}>{busy ? <CircularProgress size={18} /> : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}
