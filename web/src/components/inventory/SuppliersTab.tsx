import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Stack, Switch,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DownloadIcon from '@mui/icons-material/Download';
import { errMsg } from '../../api/client';
import { materials, type MaterialsCaps, type Supplier } from '../../api/materialsInventory';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { TableSkeleton } from '../Skeletons';
import { toast } from '../toast';
import { saveAuthedFile } from '../../utils/download';
import { ExportOnly } from '../../auth/exportAccess';

const FIELDS: { key: keyof Supplier; label: string; wide?: boolean }[] = [
  { key: 'name', label: 'Name' }, { key: 'code', label: 'Code' }, { key: 'contactName', label: 'Contact name' },
  { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'taxId', label: 'Tax ID' },
  { key: 'address', label: 'Address', wide: true }, { key: 'note', label: 'Note', wide: true },
];

/** Suppliers of marketing materials (#34: "supplier and cost"). Kept by the people who keep the media list. */
export default function SuppliersTab({ can }: { can: MaterialsCaps }) {
  const [rows, setRows] = useState<Supplier[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const load = useCallback(() => {
    setError('');
    materials.suppliers().then(setRows).catch((e) => { setRows([]); setError(errMsg(e)); });
  }, []);
  useEffect(load, [load]);
  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        {can.editCatalogue && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>New supplier</Button>}
        <ExportOnly><Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => saveAuthedFile('/inventory/export', 'inventory-suppliers.xlsx', { what: 'suppliers', format: 'xlsx' }).catch((e) => toast.error(errMsg(e)))}>Excel</Button></ExportOnly>
      </Stack>
      {error ? <LoadError what="suppliers" error={error} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Supplier</TableCell><TableCell>Contact</TableCell><TableCell>Phone / email</TableCell>
              <TableCell align="right">Items</TableCell><TableCell align="right">Assets</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {!rows && <TableSkeleton cols={5} />}
              {rows?.map((s) => (
                <TableRow key={s.id} hover sx={{ cursor: can.editCatalogue ? 'pointer' : undefined, opacity: s.isActive ? 1 : 0.55 }}
                  onClick={() => can.editCatalogue && setEditing(s)}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{s.name}{!s.isActive && <Chip size="small" label="Inactive" sx={{ ml: 1, height: 18 }} />}</Typography>
                    {s.code && <Typography variant="caption" color="text.secondary">{s.code}</Typography>}
                  </TableCell>
                  <TableCell>{s.contactName ?? '-'}</TableCell>
                  <TableCell>{[s.phone, s.email].filter(Boolean).join(' · ') || '-'}</TableCell>
                  <TableCell align="right">{s.items}</TableCell>
                  <TableCell align="right">{s.assets}</TableCell>
                </TableRow>
              ))}
              {rows && !rows.length && (
                <TableRow><TableCell colSpan={5} sx={{ p: 0 }}>
                  <EmptyState title="No suppliers yet" message="Add the companies you buy marketing materials from, then name them on each item and asset." />
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </Paper>
      )}
      {editing && <SupplierDialog supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </Box>
  );
}

function SupplierDialog({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((f) => [f.key, String(supplier?.[f.key] ?? '')])));
  const [active, setActive] = useState(supplier?.isActive ?? true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    const body: Record<string, unknown> = Object.fromEntries(FIELDS.map((f) => [f.key, form[f.key].trim() || null]));
    if (supplier) body.isActive = active;
    try {
      if (supplier) await materials.updateSupplier(supplier.id, body as Partial<Supplier>);
      else await materials.createSupplier(body as Partial<Supplier>);
      toast.success('Saved');
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{supplier ? supplier.name : 'New supplier'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mt: 0.5 }}>
          {FIELDS.map((f) => (
            <TextField key={f.key} size="small" label={f.label} required={f.key === 'name'} value={form[f.key]}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} multiline={f.wide} minRows={f.wide ? 2 : undefined}
              sx={f.wide ? { gridColumn: '1 / -1' } : undefined} />
          ))}
        </Box>
        {supplier && <FormControlLabel sx={{ mt: 1 }} control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />} label="Active" />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.name.trim()} onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
