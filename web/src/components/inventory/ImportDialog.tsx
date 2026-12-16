import { useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Typography,
} from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { errMsg } from '../../api/client';
import { materials, type ImportResult } from '../../api/materialsInventory';
import { toast } from '../toast';

const MAX_MB = 5;

/**
 * Import items or assets from Excel or CSV (#34: "import/export"). Always two steps: the sheet is
 * read and checked first (nothing is written), and only then imported. Start from an export, so
 * the columns are right. Stock never changes here: stock comes in through Receive on the Stock tab.
 */
export default function ImportDialog({ what, onClose, onDone }: { what: 'items' | 'assets'; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async (f: File) => {
    if (f.size > MAX_MB * 1024 * 1024) { setErr(`The file must be under ${MAX_MB} MB`); return; }
    setFile(f); setPlan(null); setDone(null); setErr(''); setBusy(true);
    try { setPlan(await materials.importFile(what, f, true)); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const run = async () => {
    if (!file || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await materials.importFile(what, file, false);
      setDone(r);
      toast.success(`Imported: ${r.created ?? 0} added, ${r.updated ?? 0} updated`);
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const noun = what === 'items' ? 'items' : 'assets';
  const problems = (plan?.lines ?? []).filter((l) => l.problems.length);
  const shown = done ? (done.lines ?? []) : (plan?.lines ?? []).filter((l) => l.problems.length || l.action !== 'skip').slice(0, 200);

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Import {noun} from Excel or CSV</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {what === 'items'
            ? 'Start from Export items: a row with a known code updates that item, a new code adds one. Empty cells leave the item as it is. Stock is not changed - receive stock on the Stock tab.'
            : 'Start from Export assets: a row with a known asset tag updates it, a row with no tag registers a new asset of the item code given. Empty cells leave the asset as it is.'}
        </Typography>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} disabled={busy}>
          {file ? `Choose another file (${file.name})` : 'Choose file'}
          <input hidden type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void check(f); }} />
        </Button>
        {busy && <Typography variant="body2" sx={{ mt: 1 }}>Reading the file...</Typography>}
        {plan && !done && (
          <Stack direction="row" gap={1} flexWrap="wrap" sx={{ my: 1.5 }}>
            <Chip color="success" label={`${plan.create} to add`} />
            <Chip color="primary" label={`${plan.update} to update`} />
            <Chip label={`${plan.skip} skipped`} />
            {problems.length > 0 && <Chip color="warning" label={`${problems.length} with problems (skipped)`} />}
          </Stack>
        )}
        {done && (
          <Alert severity={done.failed?.length ? 'warning' : 'success'} sx={{ my: 1.5 }}>
            {done.created ?? 0} added, {done.updated ?? 0} updated{done.failed?.length ? `, ${done.failed.length} refused` : ''}.
          </Alert>
        )}
        {done?.failed?.length ? (
          <Table size="small" sx={{ mb: 1 }}>
            <TableHead><TableRow><TableCell>Line</TableCell><TableCell>Key</TableCell><TableCell>Why</TableCell></TableRow></TableHead>
            <TableBody>{done.failed.map((f) => <TableRow key={f.line}><TableCell>{f.line}</TableCell><TableCell>{f.key}</TableCell><TableCell>{f.error}</TableCell></TableRow>)}</TableBody>
          </Table>
        ) : null}
        {shown.length > 0 && (
          <Box sx={{ maxHeight: 360, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <Table size="small" stickyHeader>
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Line</TableCell><TableCell>{what === 'items' ? 'Code' : 'Tag / item'}</TableCell><TableCell>Action</TableCell><TableCell>Problems</TableCell></TableRow></TableHead>
              <TableBody>
                {shown.map((l) => (
                  <TableRow key={l.line}>
                    <TableCell>{l.line}</TableCell>
                    <TableCell>{l.key}</TableCell>
                    <TableCell>{l.problems.length ? <Chip size="small" color="warning" label="skip" /> : <Chip size="small" label={l.action} color={l.action === 'create' ? 'success' : l.action === 'update' ? 'primary' : 'default'} />}</TableCell>
                    <TableCell><Typography variant="caption">{l.problems.join('; ')}</Typography></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{done ? 'Close' : 'Cancel'}</Button>
        {!done && (
          <Button variant="contained" disabled={!plan || busy || plan.create + plan.update === 0} onClick={run}>
            Import {plan ? plan.create + plan.update : ''} {noun}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
