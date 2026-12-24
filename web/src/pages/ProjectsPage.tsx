import { useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody,
  Button, IconButton, Chip, TextField, InputAdornment, Dialog, Alert,
  DialogTitle, DialogContent, DialogActions, MenuItem, Link, Tooltip, useMediaQuery,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import ApartmentIcon from '@mui/icons-material/Apartment';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg } from '../api/client';
import { statusColor, statusLabel } from '../utils/status';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { usePageState } from '../hooks/usePageState';

interface Project {
  id: string; name: string; nameTh?: string; location?: string; developer?: string; status: string;
  priceRange?: string; marketingLink?: string; photoLink?: string; brochureLink?: string; pitch?: string;
  videoLink?: string; virtualTourLink?: string; floorPlanLink?: string; unitPlanLink?: string;
  mapLink?: string; webpageLink?: string; draftContractLink?: string; bankAccount?: string;
  paymentPlan?: string; facilities?: string;
}
const STATUS = ['active', 'upcoming', 'sold_out', 'inactive'];
const blank: Partial<Project> = { name: '', nameTh: '', location: '', developer: 'GTG', status: 'active', priceRange: '', marketingLink: '', photoLink: '', brochureLink: '', pitch: '' };

export default function ProjectsPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = usePageState('projects.q', '', { url: 'q' });
  const [form, setForm] = useState<Partial<Project> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formErr, setFormErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [formStart, setFormStart] = useState('');
  const guard = useUnsavedGuard(!!form && JSON.stringify(form) !== formStart);
  // Draft only while adding a new project — never while editing an existing one.
  const isNew = !!form && !form.id;
  const draft = useDraft<Partial<Project> | null>(isNew ? 'project-new' : null, form, isNew);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = isNew && !draftHandled && !!draft.saved && JSON.stringify(draft.saved) !== JSON.stringify(blank);

  const load = () => {
    setLoading(true);
    api.get<Project[]>('/projects', { params: { q: search } })
      .then((r) => { setRows(r.data ?? []); setError(null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  };
  const openForm = (p: Partial<Project>) => { setFormErr(''); setFormStart(JSON.stringify(p)); setDraftHandled(false); setForm(p); };
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [search]);

  const save = async () => {
    if (!form) return;
    if (!form.name?.trim()) { setFormErr('Enter the project name.'); return; }
    setSaving(true); setFormErr('');
    try {
      if (form.id) await api.patch(`/projects/${form.id}`, form);
      else { await api.post('/projects', form); draft.clear(); }
      setForm(null); load();
    } catch (e) { setFormErr(errMsg(e)); } finally { setSaving(false); }
  };
  const del = async (p: Project) => {
    if (!(await confirmAction({ title: `Delete ${p.name}?`, message: 'The project and its asset links will be removed. This can\'t be undone.', destructive: true }))) return;
    try { await api.delete(`/projects/${p.id}`); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  const linkCell = (url?: string, label?: string) => url
    ? <Link href={url} target="_blank" rel="noreferrer" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3, fontSize: 12 }}>{label}<OpenInNewIcon sx={{ fontSize: 12 }} /></Link>
    : <Typography variant="caption" color="text.disabled">—</Typography>;

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Stack direction="row" alignItems="center" spacing={1}><ApartmentIcon color="primary" /><Typography variant="h5" fontWeight={800}>Projects & Assets</Typography></Stack>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => openForm({ ...blank })}>Add Project</Button>
      </Stack>
      <Paper sx={{ p: 1.5, mb: 2 }}>
        <TextField size="small" fullWidth placeholder="Search — name/location" value={search} onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        {error ? <LoadError what="projects" error={error} onRetry={load} />
          : loading && rows.length === 0 ? (isMobile ? <ListSkeleton rows={4} /> : <Table size="small"><TableBody><TableSkeleton rows={6} cols={9} /></TableBody></Table>)
          : rows.length === 0 ? (search.trim()
            ? <EmptyState icon={<ApartmentIcon />} title="No matching projects" message="Nothing matches this search. Clear it to see every project." />
            : <EmptyState icon={<ApartmentIcon />} title="No projects yet" message="Add a project to keep its marketing links, brochure and selling points in one place." onCreate={() => openForm({ ...blank })} createLabel="Add Project" />)
          : isMobile ? (
            <Stack spacing={1} sx={{ p: 1 }}>
              {rows.map((p) => (
                <Paper key={p.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={600}>{p.name}</Typography>
                      {p.nameTh && <Typography variant="caption" color="text.secondary">{p.nameTh}</Typography>}
                    </Box>
                    <Chip size="small" color={statusColor(p.status)} label={statusLabel(p.status)} />
                  </Stack>
                  <Stack spacing={0.5} sx={{ mt: 1 }}>
                    <Typography variant="caption"><b>Location:</b> {p.location || '—'}</Typography>
                    <Typography variant="caption"><b>Price:</b> {p.priceRange || '—'}</Typography>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="caption"><b>Marketing:</b></Typography>{linkCell(p.marketingLink, 'link')}
                      <Typography variant="caption"><b>Photos:</b></Typography>{linkCell(p.photoLink, 'photos')}
                      <Typography variant="caption"><b>Brochure:</b></Typography>{linkCell(p.brochureLink, 'file')}
                    </Stack>
                    <Typography variant="caption"><b>Pitch:</b> {p.pitch || '—'}</Typography>
                  </Stack>
                  <Stack direction="row" justifyContent="flex-end" sx={{ mt: 0.5 }}>
                    <Tooltip title="Edit project"><IconButton size="small" aria-label={`Edit ${p.name}`} onClick={() => openForm({ ...p })}><EditIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="Delete project"><IconButton size="small" color="error" aria-label={`Delete ${p.name}`} onClick={() => del(p)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          ) : (
            <Table size="small">
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell>Project</TableCell><TableCell>Location</TableCell><TableCell>Status</TableCell>
                <TableCell>Price</TableCell><TableCell align="center">Marketing</TableCell><TableCell align="center">Photos</TableCell>
                <TableCell align="center">Brochure</TableCell><TableCell>Pitch</TableCell><TableCell align="right">Manage</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id} hover>
                    <TableCell><Typography variant="body2" fontWeight={600}>{p.name}</Typography>
                      {p.nameTh && <Typography variant="caption" color="text.secondary">{p.nameTh}</Typography>}</TableCell>
                    <TableCell><Typography variant="caption">{p.location || '—'}</Typography></TableCell>
                    <TableCell><Chip size="small" color={statusColor(p.status)} label={statusLabel(p.status)} /></TableCell>
                    <TableCell><Typography variant="caption">{p.priceRange || '—'}</Typography></TableCell>
                    <TableCell align="center">{linkCell(p.marketingLink, 'link')}</TableCell>
                    <TableCell align="center">{linkCell(p.photoLink, 'photos')}</TableCell>
                    <TableCell align="center">{linkCell(p.brochureLink, 'file')}</TableCell>
                    <TableCell><Tooltip title={p.pitch || ''}><Typography variant="caption" noWrap sx={{ maxWidth: 200, display: 'block' }}>{p.pitch || '—'}</Typography></Tooltip></TableCell>
                    <TableCell align="right">
                      <Tooltip title="Edit project"><IconButton size="small" aria-label={`Edit ${p.name}`} onClick={() => openForm({ ...p })}><EditIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Delete project"><IconButton size="small" color="error" aria-label={`Delete ${p.name}`} onClick={() => del(p)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
      </Paper>

      <Dialog open={!!form} onClose={guard(() => setForm(null))} maxWidth="sm" fullWidth>
        <DialogTitle>{form?.id ? 'Edit Project' : 'Add Project'}</DialogTitle>
        <DialogContent>
          {formErr && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setFormErr('')}>{formErr}</Alert>}
          {showRestore && (
            <Alert severity="info" sx={{ mt: 1 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) setForm({ ...blank, ...draft.saved, id: undefined }); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft from before.
            </Alert>
          )}
          {form && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="Project Name" required value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} fullWidth />
                <TextField size="small" label="Thai Name" value={form.nameTh ?? ''} onChange={(e) => setForm({ ...form, nameTh: e.target.value })} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="Location" value={form.location ?? ''} onChange={(e) => setForm({ ...form, location: e.target.value })} fullWidth />
                <TextField select size="small" label="Status" value={form.status ?? 'active'} onChange={(e) => setForm({ ...form, status: e.target.value })} sx={{ minWidth: 140 }}>
                  {STATUS.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField size="small" label="Price Range" value={form.priceRange ?? ''} onChange={(e) => setForm({ ...form, priceRange: e.target.value })} fullWidth />
              <TextField size="small" label="Marketing Link (media link/folder)" value={form.marketingLink ?? ''} onChange={(e) => setForm({ ...form, marketingLink: e.target.value })} fullWidth />
              <TextField size="small" label="Photo / Video Link" value={form.photoLink ?? ''} onChange={(e) => setForm({ ...form, photoLink: e.target.value })} fullWidth />
              <TextField size="small" label="Brochure Link" value={form.brochureLink ?? ''} onChange={(e) => setForm({ ...form, brochureLink: e.target.value })} fullWidth />
              <TextField size="small" label="Pitch / Selling Points" value={form.pitch ?? ''} onChange={(e) => setForm({ ...form, pitch: e.target.value })} multiline minRows={2} fullWidth />

              <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ pt: 1 }}>MEDIA & PLANS</Typography>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="Video Link" value={form.videoLink ?? ''} onChange={(e) => setForm({ ...form, videoLink: e.target.value })} fullWidth />
                <TextField size="small" label="Virtual Tour" value={form.virtualTourLink ?? ''} onChange={(e) => setForm({ ...form, virtualTourLink: e.target.value })} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="Floor Plan Link" value={form.floorPlanLink ?? ''} onChange={(e) => setForm({ ...form, floorPlanLink: e.target.value })} fullWidth />
                <TextField size="small" label="Unit Plan Link" value={form.unitPlanLink ?? ''} onChange={(e) => setForm({ ...form, unitPlanLink: e.target.value })} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="Map Location Link" value={form.mapLink ?? ''} onChange={(e) => setForm({ ...form, mapLink: e.target.value })} fullWidth />
                <TextField size="small" label="Webpage Link" value={form.webpageLink ?? ''} onChange={(e) => setForm({ ...form, webpageLink: e.target.value })} fullWidth />
              </Stack>
              <TextField size="small" label="Facilities (project / room)" value={form.facilities ?? ''} onChange={(e) => setForm({ ...form, facilities: e.target.value })} multiline minRows={2} fullWidth />

              <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ pt: 1 }}>SALE DOCUMENTS</Typography>
              <TextField size="small" label="Payment Plan" value={form.paymentPlan ?? ''} onChange={(e) => setForm({ ...form, paymentPlan: e.target.value })} multiline minRows={2} fullWidth />
              <TextField size="small" label="Company Bank Account (for payment)" value={form.bankAccount ?? ''} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} multiline minRows={2} fullWidth />
              <TextField size="small" label="Draft Contract Link" value={form.draftContractLink ?? ''} onChange={(e) => setForm({ ...form, draftContractLink: e.target.value })} fullWidth />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(() => setForm(null))}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!form?.name?.trim() || saving}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
