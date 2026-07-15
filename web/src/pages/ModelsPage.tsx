import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Typography,
  Paper,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Stack,
  Chip,
  MenuItem,
  Alert,
  IconButton,
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import { api, errMsg } from '../api/client';
import { useT } from '../i18n';

interface Model {
  id: string;
  code: string;
  name: string;
  category?: string;
  status: string;
  currentAgency?: { code: string; name: string } | null;
}
interface Opt {
  id: string;
  code: string;
  name: string;
}

const statusColor: Record<string, 'default' | 'success' | 'warning' | 'error'> = {
  in_stock: 'default',
  deployed: 'success',
  repair: 'warning',
  lost: 'error',
};
const empty = { code: '', name: '', category: '' };

export default function ModelsPage() {
  const { t } = useT();
  const [rows, setRows] = useState<Model[]>([]);
  const [agencies, setAgencies] = useState<Opt[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...empty });
  const [error, setError] = useState('');

  // edit dialog
  const [editFor, setEditFor] = useState<Model | null>(null);
  const [editForm, setEditForm] = useState({ name: '', category: '' });
  const [editError, setEditError] = useState('');

  // deploy dialog
  const [deployFor, setDeployFor] = useState<Model | null>(null);
  const [deployAgency, setDeployAgency] = useState('');

  const load = () => api.get('/models').then((r) => setRows(r.data));
  useEffect(() => {
    load();
    api.get('/agencies').then((r) => setAgencies(r.data));
  }, []);

  const save = async () => {
    setError('');
    try {
      await api.post('/models', {
        code: form.code,
        name: form.name,
        category: form.category || undefined,
      });
      setOpen(false);
      setForm({ ...empty });
      load();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const openEdit = (m: Model) => {
    setEditFor(m);
    setEditForm({ name: m.name, category: m.category || '' });
    setEditError('');
  };

  const saveEdit = async () => {
    if (!editFor) return;
    setEditError('');
    try {
      await api.patch('/models/' + editFor.id, {
        name: editForm.name || undefined,
        category: editForm.category || undefined,
      });
      setEditFor(null);
      load();
    } catch (e) {
      setEditError(errMsg(e));
    }
  };

  const doDeploy = async () => {
    if (!deployFor || !deployAgency) return;
    await api.post('/models/deploy', { modelId: deployFor.id, agencyId: deployAgency });
    setDeployFor(null);
    setDeployAgency('');
    load();
  };

  const doReturn = async (m: Model) => {
    await api.post('/models/return', { modelId: m.id });
    load();
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>
          {t('m.title')}
        </Typography>
        <Button variant="contained" onClick={() => setOpen(true)}>
          {t('m.add')}
        </Button>
      </Stack>

      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{t('c.code')}</TableCell>
              <TableCell>{t('c.name')}</TableCell>
              <TableCell>{t('m.type')}</TableCell>
              <TableCell>{t('c.status')}</TableCell>
              <TableCell>{t('m.location')}</TableCell>
              <TableCell align="right">{t('c.manage')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.id}>
                <TableCell>{m.code}</TableCell>
                <TableCell>{m.name}</TableCell>
                <TableCell>{m.category || '-'}</TableCell>
                <TableCell>
                  <Chip size="small" label={t('mst.' + m.status)} color={statusColor[m.status]} />
                </TableCell>
                <TableCell>{m.currentAgency ? m.currentAgency.name : '-'}</TableCell>
                <TableCell align="right">
                  <IconButton size="small" onClick={() => openEdit(m)} sx={{ mr: 1 }}>
                    <EditIcon fontSize="small" />
                  </IconButton>
                  {m.status === 'deployed' ? (
                    <Button size="small" onClick={() => doReturn(m)}>
                      {t('m.return')}
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      onClick={() => {
                        setDeployFor(m);
                        setDeployAgency('');
                      }}
                    >
                      {t('m.deploy')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t('m.addTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              label={t('c.code')}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              required
            />
            <TextField
              label={t('m.itemName')}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
            <TextField
              label={t('m.type')}
              placeholder={t('m.typePh')}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={save}>
            {t('common.save')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!editFor} onClose={() => setEditFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('m.editTitle')} — {editFor?.code}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {editError && <Alert severity="error">{editError}</Alert>}
            <TextField
              label={t('m.itemName')}
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
            <TextField
              label={t('m.type')}
              placeholder={t('m.typePh')}
              value={editForm.category}
              onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveEdit}>
            {t('common.save')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!deployFor} onClose={() => setDeployFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('m.deployTitle')} — {deployFor?.name}</DialogTitle>
        <DialogContent>
          <TextField
            select
            label={t('m.selectShop')}
            value={deployAgency}
            onChange={(e) => setDeployAgency(e.target.value)}
            fullWidth
            sx={{ mt: 1 }}
          >
            {agencies.map((a) => (
              <MenuItem key={a.id} value={a.id}>
                {a.code} — {a.name}
              </MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeployFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={doDeploy} disabled={!deployAgency}>
            {t('m.deploy')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
