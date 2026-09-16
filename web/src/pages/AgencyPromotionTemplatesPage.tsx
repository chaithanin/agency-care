import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, IconButton, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import LibraryBooksRoundedIcon from '@mui/icons-material/LibraryBooksRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  type PromotionOffer, OFFER_UNITS, TYPE_LABEL, isPromotionAdmin, offerText,
} from '../utils/promotionDoc';

interface Template {
  id: string;
  name: string;
  title: string;
  subtitle?: string | null;
  promotionType: string;
  offers: PromotionOffer[];
  projectIds: string[];
  terms?: string | null;
  isActive: boolean;
  updatedAt: string;
}
interface ProjectOption { id: string; name: string }

const blank = (): Omit<Template, 'id' | 'updatedAt' | 'isActive'> => ({
  name: '', title: '', subtitle: 'SPECIAL PROMOTION OFFER', promotionType: 'cash_bonus',
  offers: [{ offerType: 'cash_bonus', offerUnit: 'THB', currency: 'THB', description: '' }],
  projectIds: [], terms: '',
});

export default function AgencyPromotionTemplatesPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = user?.activeRole ?? user?.role ?? 'sales';
  const admin = isPromotionAdmin(role);

  const [rows, setRows] = useState<Template[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<Template | null>(null);
  const [form, setForm] = useState(blank());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/agency-promotions/templates')
      .then((r) => setRows(r.data))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    api.get('/agency-promotions/meta/projects').then((r) => setProjects(r.data)).catch(() => {});
  }, [load]);

  const openNew = () => { setEditing(null); setForm(blank()); setOpen(true); };
  const openEdit = (t: Template) => {
    setEditing(t);
    setForm({
      name: t.name, title: t.title, subtitle: t.subtitle ?? '', promotionType: t.promotionType,
      offers: t.offers?.length ? t.offers : blank().offers,
      projectIds: t.projectIds ?? [], terms: t.terms ?? '',
    });
    setOpen(true);
  };

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body = {
        ...form,
        offers: form.offers.map((o) => ({
          offerType: o.offerType,
          offerValue: o.offerValue == null ? undefined : Number(o.offerValue),
          offerUnit: o.offerUnit ?? 'THB',
          currency: o.currency ?? 'THB',
          description: o.description || undefined,
        })),
      };
      if (editing) await api.put(`/agency-promotions/templates/${editing.id}`, body);
      else await api.post('/agency-promotions/templates', body);
      setOpen(false); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const remove = async (t: Template) => {
    if (!window.confirm(`Deactivate the template "${t.name}"?`)) return;
    try { await api.delete(`/agency-promotions/templates/${t.id}`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  const setOffer = (i: number, p: Partial<PromotionOffer>) =>
    setForm((f) => ({ ...f, offers: f.offers.map((o, idx) => (idx === i ? { ...o, ...p } : o)) }));

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1.2} alignItems="center">
          <LibraryBooksRoundedIcon color="primary" />
          <Box>
            <Typography variant="h5" fontWeight={800}>Promotion Templates</Typography>
            <Typography variant="body2" color="text.secondary">
              Reusable sets of offers — pick one while creating a promotion, then add the agency and the date range
            </Typography>
          </Box>
        </Stack>
        {admin && <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>New Template</Button>}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {loading ? <LinearProgress /> : rows.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 6, textAlign: 'center', borderRadius: 2, borderStyle: 'dashed' }}>
          <Typography fontWeight={700} sx={{ mb: 0.5 }}>No templates yet</Typography>
          <Typography variant="body2" color="text.secondary">
            Create a template when several agencies receive the same set of offers
          </Typography>
        </Paper>
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Template</TableCell>
                <TableCell>Promotion Title</TableCell>
                <TableCell>Offers</TableCell>
                <TableCell>Projects</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id} hover>
                  <TableCell sx={{ fontWeight: 700 }}>{t.name}</TableCell>
                  <TableCell>{t.title}</TableCell>
                  <TableCell sx={{ maxWidth: 280 }}>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {(t.offers ?? []).map((o) => offerText(o)).join(' · ') || '—'}
                    </Typography>
                  </TableCell>
                  <TableCell>{t.projectIds?.length ?? 0}</TableCell>
                  <TableCell align="right">
                    <Tooltip title="Create promotion from this template">
                      <IconButton size="small" onClick={() => navigate('/agency-care/promotions/create')}>
                        <PlayArrowIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    {admin && (
                      <>
                        <IconButton size="small" onClick={() => openEdit(t)}><EditIcon fontSize="small" /></IconButton>
                        <IconButton size="small" color="error" onClick={() => remove(t)}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>{editing ? 'Edit template' : 'New template'}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12} md={5}>
              <TextField fullWidth size="small" label="Template Name *" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Q4 VIP Agency Promotion" />
            </Grid>
            <Grid item xs={12} md={7}>
              <TextField fullWidth size="small" label="Promotion Title *" value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </Grid>
            <Grid item xs={12} md={5}>
              <TextField fullWidth size="small" label="Subtitle" value={form.subtitle ?? ''}
                onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
            </Grid>
            <Grid item xs={12} md={7}>
              <TextField select fullWidth size="small" label="Promotion Type" value={form.promotionType}
                onChange={(e) => setForm({ ...form, promotionType: e.target.value })}>
                {Object.entries(TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
              </TextField>
            </Grid>

            <Grid item xs={12}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="body2" fontWeight={700}>Offers</Typography>
                <Button size="small" startIcon={<AddIcon />}
                  onClick={() => setForm({ ...form, offers: [...form.offers, { offerType: 'cash_bonus', offerUnit: 'THB', currency: 'THB' }] })}>
                  Add Offer
                </Button>
              </Stack>
            </Grid>
            {form.offers.map((o, i) => (
              <Grid item xs={12} key={i}>
                <Stack direction="row" spacing={1}>
                  <TextField select size="small" label="Type" value={o.offerType} sx={{ minWidth: 190 }}
                    onChange={(e) => setOffer(i, { offerType: e.target.value })}>
                    {Object.entries(TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                  </TextField>
                  <TextField size="small" type="number" label="Value" sx={{ width: 130 }}
                    value={o.offerValue ?? ''} disabled={o.offerUnit === 'text'}
                    onChange={(e) => setOffer(i, { offerValue: e.target.value === '' ? undefined : Number(e.target.value) })} />
                  <TextField select size="small" label="Unit" sx={{ width: 110 }} value={o.offerUnit ?? 'THB'}
                    onChange={(e) => setOffer(i, { offerUnit: e.target.value })}>
                    {OFFER_UNITS.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                  </TextField>
                  <TextField size="small" label="Description" sx={{ flex: 1 }} value={o.description ?? ''}
                    onChange={(e) => setOffer(i, { description: e.target.value })} />
                  <IconButton size="small" color="error" disabled={form.offers.length === 1}
                    onClick={() => setForm({ ...form, offers: form.offers.filter((_, idx) => idx !== i) })}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Stack>
              </Grid>
            ))}

            <Grid item xs={12}>
              <Autocomplete
                multiple
                options={projects}
                value={projects.filter((p) => form.projectIds.includes(p.id))}
                onChange={(_, v) => setForm({ ...form, projectIds: v.map((p) => p.id) })}
                getOptionLabel={(o) => o.name}
                isOptionEqualToValue={(o, v) => o.id === v.id}
                renderTags={(value, getTagProps) =>
                  value.map((o, i) => <Chip {...getTagProps({ index: i })} key={o.id} label={o.name} size="small" />)}
                renderInput={(p) => <TextField {...p} size="small" label="Default projects" />}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField fullWidth multiline minRows={4} size="small" label="Terms & Conditions"
                value={form.terms ?? ''} onChange={(e) => setForm({ ...form, terms: e.target.value })}
                helperText="Leave empty to use the company standard set" />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !form.name || !form.title} onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
