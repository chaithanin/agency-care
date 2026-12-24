import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell,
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
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import Attachments from '../components/Attachments';
import PendingAttachments, { uploadPending } from '../components/PendingAttachments';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { effectiveRole } from '../auth/roleAccess';
import PromotionTermsTemplates from '../components/PromotionTermsTemplates';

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
  const role = effectiveRole(user);
  const admin = isPromotionAdmin(role);

  const [rows, setRows] = useState<Template[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);

  // The offer text is searchable because that is how these are actually remembered - "the one with
  // the free aircon" rather than by template name.
  const { query, setQuery, filter, active: searching } = useTextFilter<Template>(
    (t) => [t.name, t.title, t.subtitle, TYPE_LABEL[t.promotionType] ?? t.promotionType,
      ...(t.offers ?? []).map((o) => offerText(o))], '', 'promoTemplates.q',
  );
  const shown = filter(rows);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState('');
  const [touched, setTouched] = useState(false);
  const [editing, setEditing] = useState<Template | null>(null);
  const [form, setForm] = useState(blank());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Files picked on a NEW template, sent once it is saved (owner, 2026-12-15: "Promotion template.
  // Attach files") - the same as a new promotion, rather than "save it first, then reopen it".
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [formStart, setFormStart] = useState(() => JSON.stringify(blank()));
  const guard = useUnsavedGuard(open && JSON.stringify(form) !== formStart);
  // Draft only while creating a new template.
  const draft = useDraft(editing ? null : 'promotion-template-new', form, open && !editing);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !editing && !draftHandled && !!draft.saved && JSON.stringify(draft.saved) !== JSON.stringify(blank());

  const load = useCallback(() => {
    setLoading(true);
    api.get('/agency-promotions/templates')
      .then((r) => { setRows(r.data); setLoadErr(null); })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    api.get('/agency-promotions/meta/projects').then((r) => setProjects(r.data)).catch(() => {});
  }, [load]);

  const openNew = () => { setEditing(null); setForm(blank()); setFormStart(JSON.stringify(blank())); setFormErr(''); setTouched(false); setPendingFiles([]); setOpen(true); };
  const openEdit = (t: Template) => {
    setEditing(t);
    const next = {
      name: t.name, title: t.title, subtitle: t.subtitle ?? '', promotionType: t.promotionType,
      offers: t.offers?.length ? t.offers : blank().offers,
      projectIds: t.projectIds ?? [], terms: t.terms ?? '',
    };
    setForm(next);
    setFormStart(JSON.stringify(next));
    setFormErr(''); setTouched(false);
    setOpen(true);
  };

  const save = async () => {
    setTouched(true);
    if (!form.name.trim()) { setFormErr('Enter a template name.'); return; }
    if (!form.title.trim()) { setFormErr('Enter the promotion title.'); return; }
    for (const o of form.offers) {
      if (o.offerValue != null && Number(o.offerValue) < 0) { setFormErr('Offer values can\'t be negative.'); return; }
      if (o.offerUnit === '%' && o.offerValue != null && Number(o.offerValue) > 100) { setFormErr('A percentage offer must be between 0 and 100.'); return; }
    }
    setBusy(true); setFormErr('');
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
      else {
        const { data } = await api.post<{ id: string }>('/agency-promotions/templates', body);
        draft.clear();
        // The template exists now: the waiting files go on it. A file that fails is named, never fatal.
        if (pendingFiles.length && data?.id) await uploadPending('promotion_template', data.id, pendingFiles);
        setPendingFiles([]);
      }
      setOpen(false); load();
    } catch (e) { setFormErr(errMsg(e)); } finally { setBusy(false); }
  };

  const remove = async (t: Template) => {
    if (!(await confirmAction({ title: `Deactivate the template "${t.name}"?`, message: 'It will no longer be offered when creating a promotion. Promotions already created from it are not affected.', confirmLabel: 'Deactivate', destructive: true }))) return;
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

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery}
          placeholder="Search template, title, type or offer" width={340} />
        {searching && (
          <Typography variant="caption" color="text.secondary">{shown.length} of {rows.length}</Typography>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {loadErr ? <LoadError what="promotion templates" error={loadErr} onRetry={load} /> : loading ? (
        <Paper variant="outlined">
          <Table size="small"><TableBody><TableSkeleton rows={5} cols={5} /></TableBody></Table>
        </Paper>
      ) : rows.length === 0 ? (
        <Paper variant="outlined" sx={{ borderRadius: 2, borderStyle: 'dashed' }}>
          <EmptyState icon={<LibraryBooksRoundedIcon />} title="No templates yet"
            message="Create a template when several agencies receive the same set of offers."
            onCreate={admin ? openNew : undefined} createLabel="New Template" />
        </Paper>
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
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
              {shown.length === 0 && (
                <NoMatchRow query={query} cols={5} what="template" onClear={() => setQuery('')} />
              )}
              {shown.map((t) => (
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
                      {/* The form fills itself from the template, files included, and asks who it
                          goes to: one agency, a list, the online ones, the freelance ones, or all. */}
                      <IconButton size="small" aria-label="Create promotion from this template" onClick={() => navigate(`/agency-care/promotions/create?templateId=${encodeURIComponent(t.id)}`)}>
                        <PlayArrowIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    {admin && (
                      <>
                        <Tooltip title="Edit template"><IconButton size="small" aria-label={`Edit template ${t.name}`} onClick={() => openEdit(t)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                        <Tooltip title="Deactivate template">
                          <IconButton size="small" color="error" aria-label={`Deactivate template ${t.name}`} onClick={() => remove(t)}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Dialog open={open} onClose={guard(() => setOpen(false))} maxWidth="md" fullWidth>
        <DialogTitle>{editing ? 'Edit template' : 'New template'}</DialogTitle>
        <DialogContent>
          {formErr && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setFormErr('')}>{formErr}</Alert>}
          {showRestore && (
            <Alert severity="info" sx={{ mt: 1 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) setForm(draft.saved); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft from before.
            </Alert>
          )}
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12} md={5}>
              <TextField fullWidth size="small" label="Template Name" required value={form.name}
                error={touched && !form.name.trim()} helperText={touched && !form.name.trim() ? 'Enter a template name' : undefined}
                onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Q4 VIP Agency Promotion" />
            </Grid>
            <Grid item xs={12} md={7}>
              <TextField fullWidth size="small" label="Promotion Title" required value={form.title}
                error={touched && !form.title.trim()} helperText={touched && !form.title.trim() ? 'Enter the promotion title' : undefined}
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
                    inputProps={{ min: 0, max: o.offerUnit === '%' ? 100 : undefined }}
                    value={o.offerValue ?? ''} disabled={o.offerUnit === 'text'}
                    onChange={(e) => setOffer(i, { offerValue: e.target.value === '' ? undefined : Number(e.target.value) })} />
                  <TextField select size="small" label="Unit" sx={{ width: 110 }} value={o.offerUnit ?? 'THB'}
                    onChange={(e) => setOffer(i, { offerUnit: e.target.value })}>
                    {OFFER_UNITS.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                  </TextField>
                  <TextField size="small" label="Description" sx={{ flex: 1 }} value={o.description ?? ''}
                    onChange={(e) => setOffer(i, { description: e.target.value })} />
                  <Tooltip title="Remove offer"><span>
                    <IconButton size="small" color="error" aria-label="Remove offer" disabled={form.offers.length === 1}
                      onClick={() => setForm({ ...form, offers: form.offers.filter((_, idx) => idx !== i) })}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </span></Tooltip>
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
            {/*
              Files on the template (owner, 2026-10-02 — stage 2). On a new template they wait here
              and are sent once it is saved (2026-12-15). A promotion created from the template
              can take them along.
            */}
            <Grid item xs={12}>
              {editing ? (
                <Attachments entity="promotion_template" id={editing.id} label="Photos and files" dense />
              ) : (
                <PendingAttachments files={pendingFiles} onChange={setPendingFiles} label="Photos and files" />
              )}
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(() => setOpen(false))}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* The standard terms a promotion starts with. Managed here because both are masters an
          Admin owns, and because the endpoints for it had never been called by anything. */}
      <PromotionTermsTemplates admin={admin} />
    </Box>
  );
}
