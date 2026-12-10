import { useEffect, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, IconButton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from '@mui/material';
import PersonAddAlt1RoundedIcon from '@mui/icons-material/PersonAddAlt1Rounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import { api, errMsg, refusalMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { ADMIN_OR_CLOSER_ROLES, can } from '../../auth/roleAccess';
import { initialsOf } from '../PersonChip';
import { staffSalesSummary, type StaffSalesAnswer } from '../../utils/agencyStaffSales';

/**
 * The agency's own office staff (owner, 2026-11-26: "each section ... we can add or update the data
 * there"). The API has had add / edit / leave / delete since the module was written; nothing on any
 * screen called them, so "No staff recorded" had no way out.
 *
 * Who may change them is the server's rule (`POST /agencies/:id/staff` is admin and closer; a manager
 * passes every role check). The buttons appear only for those roles, so nobody is offered a form the
 * server will refuse. Leaving keeps the person (with the date) — the row turns into ex-staff rather
 * than vanishing, which is how the API was written; Delete is for a row entered by mistake.
 *
 * 2026-12-10 (owner: "add also the staff of agency contacts with option to add photos of each person
 * ... and his contact details, see which units him sold with us"): a photo per person, uploaded
 * through the agency photo upload, and a "Sold with us" column from `/agencies/:id/staff-sales`.
 */
interface Staff {
  id: string; name: string; position?: string | null; phone?: string | null; email?: string | null;
  lineId?: string | null; note?: string | null; soldForUs?: boolean; isActive?: boolean; leftAt?: string | null;
  photoUrl?: string | null;
}
const EMPTY = { name: '', position: '', phone: '', email: '', lineId: '', note: '', soldForUs: false, photoUrl: '' };

export default function AgencyStaffTab({ agencyId }: { agencyId: string }) {
  const { user } = useAuth();
  const canEdit = can(user, ADMIN_OR_CLOSER_ROLES);
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [edit, setEdit] = useState<Staff | 'new' | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [sales, setSales] = useState<StaffSalesAnswer | null>(null);

  const load = () => {
    api.get<Staff[]>(`/agencies/${agencyId}/staff`)
      .then((r) => { setRows(r.data ?? []); setRefusal(null); })
      .catch((e) => { setRefusal(refusalMsg(e)); setRows([]); });
    // Apart from the people: a failure here leaves the column empty, not the tab.
    api.get<StaffSalesAnswer>(`/agencies/${agencyId}/staff-sales`)
      .then((r) => setSales(r.data ?? null)).catch(() => setSales(null));
  };

  // The person's photo goes up through the agency photo upload (JPG / PNG / WEBP); only the URL is kept.
  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true); setError('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<{ url: string }>('/agencies/photos/upload', fd);
      setForm((f) => ({ ...f, photoUrl: data.url }));
    } catch (x) { setError(errMsg(x)); } finally { setPhotoBusy(false); }
  };
  useEffect(load, [agencyId]);

  const open = (s: Staff | 'new') => {
    setEdit(s); setError(''); setConfirmDelete(false);
    setForm(s === 'new' ? EMPTY : {
      name: s.name ?? '', position: s.position ?? '', phone: s.phone ?? '', email: s.email ?? '',
      lineId: s.lineId ?? '', note: s.note ?? '', soldForUs: !!s.soldForUs, photoUrl: s.photoUrl ?? '',
    });
  };
  const body = () => {
    const t = (v: string) => (v.trim() ? v.trim() : null);
    return {
      name: form.name.trim(), position: t(form.position), phone: t(form.phone), email: t(form.email), lineId: t(form.lineId),
      note: t(form.note), soldForUs: form.soldForUs, photoUrl: t(form.photoUrl),
    };
  };
  const run = async (fn: () => Promise<unknown>) => {
    setSaving(true); setError('');
    try { await fn(); setEdit(null); load(); } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };
  const save = () => run(() => (edit === 'new'
    ? api.post(`/agencies/${agencyId}/staff`, body())
    : api.patch(`/agencies/staff/${(edit as Staff).id}`, body())));
  const setActive = (active: boolean) => run(() => api.patch(`/agencies/staff/${(edit as Staff).id}`, { isActive: active }));
  const remove = () => run(() => api.delete(`/agencies/staff/${(edit as Staff).id}`));

  if (!rows) return <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>;
  if (refusal) return <Alert severity="info" sx={{ mt: 1 }}>{refusal}</Alert>;

  const current = edit && edit !== 'new' ? edit : null;
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {rows.length ? `${rows.filter((r) => r.isActive !== false).length} working here · ${rows.filter((r) => r.isActive === false).length} left` : 'No staff recorded for this agency.'}
        </Typography>
        {canEdit && <Button size="small" variant="contained" startIcon={<PersonAddAlt1RoundedIcon />} onClick={() => open('new')}>Add staff</Button>}
      </Stack>
      {rows.length > 0 && (
        <TableContainer sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Name</TableCell><TableCell>Position</TableCell><TableCell>Phone</TableCell><TableCell>Email</TableCell><TableCell>LINE</TableCell>
              <TableCell>Sold with us</TableCell>
              {canEdit && <TableCell align="right" />}
            </TableRow></TableHead>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id} hover sx={{ opacity: s.isActive === false ? 0.55 : 1 }}>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Avatar src={s.photoUrl || undefined} alt="" sx={{ width: 32, height: 32, fontSize: 13 }}>{initialsOf(s.name || '?')}</Avatar>
                      <Box>
                        <Typography variant="body2" fontWeight={600}>{s.name}</Typography>
                        <Stack direction="row" spacing={0.5}>
                          {s.isActive === false && <Chip size="small" label="Left" sx={{ height: 18, fontSize: 10 }} />}
                          {s.soldForUs && <Chip size="small" color="success" variant="outlined" label="Sold for us" sx={{ height: 18, fontSize: 10 }} />}
                        </Stack>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>{s.position || '—'}</TableCell>
                  <TableCell>{s.phone || '—'}</TableCell>
                  <TableCell>{s.email || '—'}</TableCell>
                  <TableCell>{s.lineId || '—'}</TableCell>
                  <TableCell sx={{ minWidth: 180 }}>
                    {(() => {
                      const sold = staffSalesSummary(sales, s.id);
                      if (!sold) return '—';
                      return (
                        <Box>
                          <Typography variant="caption" display="block" fontWeight={sold.recorded ? 700 : 400}
                            color={sold.recorded ? undefined : 'text.disabled'} sx={{ fontStyle: sold.recorded ? undefined : 'italic' }}>
                            {sold.text}
                          </Typography>
                          {sold.lines.map((l, i) => (
                            <Typography key={i} variant="caption" color="text.secondary" display="block">{l}</Typography>
                          ))}
                        </Box>
                      );
                    })()}
                  </TableCell>
                  {canEdit && (
                    <TableCell align="right">
                      <Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${s.name}`} onClick={() => open(s)}><EditRoundedIcon fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {/* Deals that name an agent nobody here is recorded as - not put on anyone, shown so they can be added. */}
      {!!sales?.unmatched?.length && (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          Won deals name {sales.unmatched.length === 1 ? 'an agent' : 'agents'} not on this list:{' '}
          {sales.unmatched.map((u) => `${u.name} (${u.units} unit${u.units === 1 ? '' : 's'})`).join(', ')}.
          {canEdit ? ' Add them to see their sales here.' : ''}
        </Alert>
      )}

      {edit && (
        <Dialog open onClose={() => setEdit(null)} fullWidth maxWidth="sm">
          <DialogTitle>{edit === 'new' ? 'Add staff' : `Edit — ${current?.name}`}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {error && <Alert severity="error">{error}</Alert>}
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Avatar src={form.photoUrl || undefined} alt="" sx={{ width: 56, height: 56 }}>{initialsOf(form.name || '?')}</Avatar>
                <Button component="label" size="small" variant="outlined" disabled={photoBusy}
                  startIcon={photoBusy ? <CircularProgress size={14} /> : undefined}>
                  {form.photoUrl ? 'Change photo' : 'Add photo'}
                  <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={pickPhoto} />
                </Button>
                {form.photoUrl && <Button size="small" color="inherit" onClick={() => setForm({ ...form, photoUrl: '' })}>Remove</Button>}
              </Stack>
              <TextField label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
              <TextField label="Position" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} fullWidth />
                <TextField label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} fullWidth />
              </Stack>
              <TextField label="LINE ID" value={form.lineId} onChange={(e) => setForm({ ...form, lineId: e.target.value })} />
              <TextField label="Note" multiline minRows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              <FormControlLabel control={<Checkbox checked={form.soldForUs} onChange={(e) => setForm({ ...form, soldForUs: e.target.checked })} />} label="Has sold for us" />
              {current && confirmDelete && (
                <Alert severity="warning">
                  Delete {current.name} for good? Use “Mark as left” instead if they worked here — that keeps the record.
                </Alert>
              )}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
            {current && !confirmDelete && <Button color="error" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}
            {current && confirmDelete && <Button color="error" variant="contained" onClick={remove} disabled={saving}>Delete for good</Button>}
            {current && (current.isActive === false
              ? <Button onClick={() => setActive(true)} disabled={saving}>Mark as working here</Button>
              : <Button onClick={() => setActive(false)} disabled={saving}>Mark as left</Button>)}
            <Box sx={{ flex: 1 }} />
            <Button onClick={() => setEdit(null)}>Cancel</Button>
            <Button variant="contained" onClick={save} disabled={saving || !form.name.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
