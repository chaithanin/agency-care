import { useEffect, useState } from 'react';
import { useRegisterExport } from '../context/ExportContext';
import { usePagination } from '../hooks/usePagination';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import TablePager from '../components/TablePager';
import {
  Box, Button, Typography, Paper, Table, TableHead, TableRow, TableCell, TableBody,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Stack, Chip, Alert,
  MenuItem, FormControlLabel, Checkbox, IconButton, Tooltip,
  FormGroup, Avatar, Badge, Input, CircularProgress,
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import KeyIcon from '@mui/icons-material/Key';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import LockIcon from '@mui/icons-material/Lock';
import DeleteIcon from '@mui/icons-material/Delete';
import { api, errMsg } from '../api/client';
import { useT } from '../i18n';
import { useAuth, type Role } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  /** What the account is currently being read as — see the warning chip in the Role column. */
  activeRole?: string | null;
  additionalRoles: string[];
  isActive: boolean;
  employee?: { id: string; code: string; name: string } | null;
  photoUrl?: string;
  hasLimitedAccess?: boolean;
  assignedAgencies?: string[];
}

const ROLES: Role[] = ['manager', 'super_admin', 'admin', 'closer', 'sales', 'hr', 'marketing', 'agency_user'];
const roleColor = (r: string) =>
  r === 'manager' ? 'success' : r === 'super_admin' ? 'secondary' : r === 'admin' ? 'error'
    : r === 'closer' ? 'warning' : r === 'hr' ? 'info' : r === 'marketing' ? 'secondary' : 'primary';

const roleLabel: Record<string, string> = {
  manager: 'Manager', super_admin: 'IT / Super Admin', admin: 'Admin', closer: 'Closer', sales: 'Sales',
  hr: 'HR', marketing: 'Marketing', agency_user: 'Agency',
};

const emptyCreate = { email: '', name: '', password: '', role: 'sales', photoUrl: '' };

interface PhotoReport {
  checked: number; lineChecked: number; lineEnabled: boolean;
  problems: { userId: string; name: string; email: string; photo: string; problem: string; fix: string }[];
}

/**
 * Login accounts. Since 2026-11-27 this is the "Accounts only" tab of the Employees page
 * (`embedded`), narrowed to accounts with NO staff profile — a person who has one is edited in
 * the one staff dialog there, so nothing is edited in two places.
 */
export default function UsersPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useT();
  const { user: me, startImpersonation } = useAuth();
  const [rows, setRows] = useState<User[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyCreate });
  const [edit, setEdit] = useState<User | null>(null);
  const [pwFor, setPwFor] = useState<User | null>(null);
  const [pw, setPw] = useState('');
  const [deleteFor, setDeleteFor] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  // whose picture does not show, and what fixes it (owner, 2026-11-26)
  const [photoReport, setPhotoReport] = useState<PhotoReport | null>(null);
  const [checkingPhotos, setCheckingPhotos] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editInitial, setEditInitial] = useState('');
  const guardEdit = useUnsavedGuard(!!edit && !!editInitial && JSON.stringify(edit) !== editInitial);

  const canImpersonate = me && ['manager', 'super_admin', 'admin'].includes(me.role) && !me.isImpersonated;

  const load = () => {
    setLoading(true); setLoadError('');
    return api.get('/users')
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  };
  // Wraps a dialog save: blocks double submits and keeps the button disabled meanwhile.
  const withSaving = async (fn: () => Promise<void>) => {
    if (saving) return;
    setSaving(true);
    try { await fn(); } finally { setSaving(false); }
  };

  const checkPhotos = async () => {
    setCheckingPhotos(true);
    try {
      const r = await api.get<PhotoReport>('/users/line-photo-problems', { timeout: 120_000 });
      setPhotoReport(r.data);
    } catch (e) { setError(errMsg(e)); }
    finally { setCheckingPhotos(false); }
  };
  const syncLinePhotos = async () => {
    setError(''); setMsg(''); setSyncing(true);
    try {
      const r = await api.post('/users/sync-line-photos');
      const d = r.data as { total: number; updated: number; skipped: number; noProfile: number };
      setMsg(`Fetched photos from LINE — updated ${d.updated} users (with lineID ${d.total} · skipped ${d.skipped} · no photo / not a bot friend ${d.noProfile})`);
      load();
      // then say WHO still has no picture, instead of only how many
      void checkPhotos();
    } catch (e) { setError(errMsg(e)); }
    finally { setSyncing(false); }
  };
  useEffect(() => { load(); }, []);

  const create = () => withSaving(async () => {
    setError('');
    if (!form.email.trim()) { setError("Enter the user's email"); return; }
    if (!form.name.trim()) { setError("Enter the user's full name"); return; }
    if (form.password.length < 6) { setError('Enter a password of at least 6 characters'); return; }
    try {
      await api.post('/users', {
        email: form.email,
        name: form.name,
        password: form.password,
        role: form.role,
        photoUrl: form.photoUrl || undefined,
      });
      setCreateOpen(false); setForm({ ...emptyCreate }); setPhotoPreview(''); load();
    } catch (e) { setError(errMsg(e)); }
  });

  const saveEdit = () => withSaving(async () => {
    if (!edit) return;
    setError('');
    try {
      await api.patch(`/users/${edit.id}`, {
        name: edit.name,
        email: edit.email,
        role: edit.role,
        additionalRoles: edit.additionalRoles,
        isActive: edit.isActive,
        photoUrl: edit.photoUrl || undefined,
      });
      setEdit(null); setPhotoPreview(''); load();
    } catch (e) { setError(errMsg(e)); }
  });

  const resetPw = () => withSaving(async () => {
    if (!pwFor) return;
    setError('');
    try {
      await api.post(`/users/${pwFor.id}/reset-password`, { password: pw });
      setMsg(`${t('usr.resetTitle')} ${pwFor.email} ${t('usr.done')}`); setPwFor(null); setPw('');
    } catch (e) { setError(errMsg(e)); }
  });

  const deleteUser = () => withSaving(async () => {
    if (!deleteFor) return;
    setError('');
    try {
      await api.delete(`/users/${deleteFor.id}`);
      setMsg(`${deleteFor.name} (${deleteFor.email}) deleted`); setDeleteFor(null); load();
    } catch (e) { setError(errMsg(e)); }
  });

  const handleImpersonate = async (u: User) => {
    setError('');
    try {
      const { targetName } = await startImpersonation(u.id);
      setMsg(`${t('usr.viewingAs')} "${targetName}"`);
    } catch (e) { setError(errMsg(e)); }
  };

  const toggleAdditional = (role: Role, checked: boolean) => {
    if (!edit) return;
    const current = edit.additionalRoles ?? [];
    const updated = checked ? [...current, role] : current.filter((r) => r !== role);
    setEdit({ ...edit, additionalRoles: updated });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>, isEdit: boolean = false) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    // Preview immediately
    const reader = new FileReader();
    reader.onload = (event) => setPhotoPreview(event.target?.result as string);
    reader.readAsDataURL(file);
    // Upload to storage (GCS) → save as url
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post('/users/photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (isEdit) setEdit((prev) => (prev ? { ...prev, photoUrl: data.url } : prev));
      else setForm((prev) => ({ ...prev, photoUrl: data.url }));
    } catch (err) { setError(errMsg(err)); }
  };

  const getInitials = (name?: string | null): string => {
    if (!name) return '?';
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  /*
   * Search (owner, stage 2 — "a search box on every page"). The user list grows with the company
   * and had no way to find anybody in it. Paging happens AFTER filtering, so a search looks through
   * every user rather than only the page on screen — the trap with a paginated list is filtering
   * what is already visible and calling it a search.
   */
  const { query, setQuery, filter, active: searching } = useTextFilter<User>(
    (u) => [u.name, u.email, roleLabel[u.role] ?? u.role, u.employee?.name, u.employee?.code], '', 'users.q',
  );
  const base = embedded ? rows.filter((u) => !u.employee) : rows;
  const shown = filter(base);
  const pg = usePagination(shown, 'users');

  /*
   * The Export button exports every row the search matched, not only the page on screen — and not
   * everyone either, now that there is a search. Exporting the whole list after someone has
   * searched would be the screen saying one thing and the file saying another.
   */
  useRegisterExport({
    title: 'User accounts',
    columns: ['Name', 'Email', 'Role', 'Linked employee', 'Active'],
    rows: shown.map((u) => [u.name, u.email, roleLabel[u.role] ?? u.role, u.employee?.name ?? '', u.isActive ? 'Yes' : 'No']),
  }, [shown]);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        {embedded
          ? <Typography variant="body2" color="text.secondary">Login accounts with no staff profile yet. To give one a profile, use + Add Employee → Link existing user.</Typography>
          : <Typography variant="h5" fontWeight={700}>{t('nav.users')}</Typography>}
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" color="success" disabled={syncing}
            startIcon={syncing ? <CircularProgress size={16} /> : undefined}
            onClick={syncLinePhotos}>
            {syncing ? 'Fetching photos...' : 'Fetch photos from LINE'}
          </Button>
          <Button variant="outlined" disabled={checkingPhotos}
            startIcon={checkingPhotos ? <CircularProgress size={16} /> : undefined}
            onClick={checkPhotos}>
            {checkingPhotos ? 'Checking photos...' : 'Photos not showing'}
          </Button>
          <ExportPdfButton tableId="users-table" filename="users" title="Users" size="small" variant="outlined" />
          <Button variant="contained" onClick={() => { setError(''); setCreateOpen(true); }}>{t('usr.add')}</Button>
        </Stack>
      </Stack>

      <Stack direction="row" spacing={1} alignItems="center" mb={1.5} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery}
          placeholder="Search name, email, role or linked employee" width={320} />
        {searching && (
          <Typography variant="caption" color="text.secondary">
            {shown.length} of {base.length}
          </Typography>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}

      {loadError && <LoadError what="users" error={loadError} onRetry={load} />}
      <Paper id="users-table" sx={{ overflowX: 'auto', display: loadError ? 'none' : undefined }}>
        <Table size="small">
          <TableHead className="notranslate" translate="no">
            <TableRow className="notranslate" translate="no">
              <TableCell align="center" className="notranslate" translate="no">Photo</TableCell>
              <TableCell className="notranslate" translate="no">{t('usr.email')}</TableCell>
              <TableCell className="notranslate" translate="no">{t('c.name')}</TableCell>
              <TableCell className="notranslate" translate="no">{t('usr.role')}</TableCell>
              <TableCell className="notranslate" translate="no">{t('usr.additionalRoles')}</TableCell>
              <TableCell className="notranslate" translate="no">{t('usr.staff')}</TableCell>
              <TableCell align="center" className="notranslate" translate="no">{t('c.status')}</TableCell>
              <TableCell align="center" className="notranslate" translate="no">{t('c.manage')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && rows.length === 0 && <TableSkeleton cols={8} />}
            {!loading && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} sx={{ p: 0 }}>
                  <EmptyState title="No users yet" message="Add a user account so someone can sign in." createLabel={t('usr.add')}
                    onCreate={() => { setError(''); setCreateOpen(true); }} />
                </TableCell>
              </TableRow>
            )}
            {!loading && rows.length > 0 && shown.length === 0 && (
              <NoMatchRow query={query} cols={8} what="user" onClear={() => setQuery('')} />
            )}
            {pg.pageRows.map((u) => (
              <TableRow key={u.id} sx={{ opacity: u.isActive ? 1 : 0.5 }}>
                <TableCell align="center">
                  <Badge
                    overlap="circular"
                    anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                    variant="dot"
                    color={u.hasLimitedAccess ? 'warning' : 'success'}
                    invisible={!u.hasLimitedAccess}
                  >
                    <Avatar
                      src={u.photoUrl}
                      sx={{ width: 32, height: 32 }}
                      alt={u.name}
                    >
                      {!u.photoUrl && getInitials(u.name)}
                    </Avatar>
                  </Badge>
                </TableCell>
                <TableCell><span className="notranslate" translate="no">{u.email}</span></TableCell>
                <TableCell><span className="notranslate" translate="no">{u.name}</span></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Chip size="small" color={roleColor(u.role) as any} label={roleLabel[u.role] ?? u.role} />
                    {/* An account can be one role and be READ as another: parts of the system
                        consult the switched role first. Until this chip there was no screen
                        anywhere that showed it, so "I only see my own data" had no explanation. */}
                    {u.activeRole && u.activeRole !== u.role && (
                      <Tooltip title={`Currently being viewed as ${roleLabel[u.activeRole] ?? u.activeRole}. Parts of the system read this before the permanent role, so this account behaves as ${roleLabel[u.activeRole] ?? u.activeRole} in places.`}>
                        <Chip size="small" color="warning" variant="outlined"
                          label={`viewing as ${roleLabel[u.activeRole] ?? u.activeRole}`} />
                      </Tooltip>
                    )}
                    {u.hasLimitedAccess && (
                      <Tooltip title="Seller has limited access to assigned agencies only">
                        <LockIcon fontSize="small" color="warning" titleAccess="Limited access" sx={{ display: 'flex' }} />
                      </Tooltip>
                    )}
                  </Stack>
                </TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap">
                    {(u.additionalRoles ?? []).map((r) => (
                      <Chip key={r} size="small" variant="outlined" label={roleLabel[r] ?? r} />
                    ))}
                    {(!u.additionalRoles || u.additionalRoles.length === 0) && (
                      <Typography variant="caption" color="text.disabled">—</Typography>
                    )}
                  </Stack>
                </TableCell>
                <TableCell>{u.employee ? `${u.employee.name} (${u.employee.code})` : '-'}</TableCell>
                <TableCell align="center">
                  <Chip size="small" label={u.isActive ? t('usr.active') : t('usr.off')} color={u.isActive ? 'success' : 'default'} />
                </TableCell>
                <TableCell align="center">
                  <Tooltip title={t('common.edit')}>
                    <IconButton size="small" aria-label={`${t('common.edit')} ${u.name}`} onClick={() => { setError(''); setEdit({ ...u, additionalRoles: u.additionalRoles ?? [] }); setEditInitial(JSON.stringify({ ...u, additionalRoles: u.additionalRoles ?? [] })); setPhotoPreview(u.photoUrl ?? ''); }}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('usr.resetTitle')}>
                    <IconButton size="small" aria-label={`${t('usr.resetTitle')}: ${u.name}`} onClick={() => { setError(''); setPwFor(u); setPw(''); }}>
                      <KeyIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  {canImpersonate && u.id !== me?.id && (
                    <Tooltip title={t('usr.viewAsUser')}>
                      <IconButton size="small" color="warning" aria-label={`${t('usr.viewAsUser')}: ${u.name}`} onClick={() => handleImpersonate(u)}>
                        <VisibilityRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  <Tooltip title="Delete user">
                    <IconButton size="small" color="error" aria-label={`Delete user ${u.name}`} onClick={() => { setError(''); setDeleteFor(u); }}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </Paper>

      {/* Add user */}
      <Dialog open={!!photoReport} onClose={() => setPhotoReport(null)} fullWidth maxWidth="md">
        <DialogTitle>Photos not showing{photoReport ? ` (${photoReport.problems.length})` : ''}</DialogTitle>
        <DialogContent dividers>
          {photoReport && (
            <>
              <Typography variant="body2" color="text.secondary" mb={1.5}>
                Checked {photoReport.checked} active users. Uploaded photos are not checked; a LINE picture stops working when its owner changes their LINE photo.
                {!photoReport.lineEnabled && ' LINE is not configured on the server, so it could not be asked for current pictures.'}
              </Typography>
              {!photoReport.problems.length && <Alert severity="success">Every active user's picture shows.</Alert>}
              {!!photoReport.problems.length && (
                <Table size="small">
                  <TableHead>
                    <TableRow><TableCell>Name</TableCell><TableCell>Picture</TableCell><TableCell>What fixes it</TableCell></TableRow>
                  </TableHead>
                  <TableBody>
                    {photoReport.problems.map((p) => (
                      <TableRow key={p.userId}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Typography variant="body2" fontWeight={600}>{p.name}</Typography>
                          <Typography variant="caption" color="text.secondary">{p.email}</Typography>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Chip size="small" variant="outlined" color={p.photo === 'line_dead' ? 'error' : 'default'}
                            label={p.photo === 'line_dead' ? 'LINE picture broken' : 'No picture'} />
                        </TableCell>
                        <TableCell sx={{ fontSize: 13 }}>{p.fix}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setPhotoReport(null)}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t('usr.addTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {error && <Alert severity="error">{error}</Alert>}
            <Stack direction="row" spacing={2} alignItems="flex-start">
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                <Avatar
                  src={photoPreview}
                  sx={{ width: 80, height: 80 }}
                  alt={form.name || 'User'}
                >
                  {!photoPreview && getInitials(form.name || 'U')}
                </Avatar>
                <Input
                  type="file"
                  inputProps={{ accept: 'image/*' }}
                  onChange={(e) => handlePhotoUpload(e, false)}
                  startAdornment={<PhotoCameraIcon sx={{ mr: 1, color: 'action.active' }} />}
                  sx={{ display: 'none' }}
                  id="photo-input-create"
                />
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<PhotoCameraIcon />}
                  onClick={() => document.getElementById('photo-input-create')?.click()}
                >
                  Photo
                </Button>
              </Box>
              <Stack spacing={2} flex={1}>
                <TextField label={t('usr.email')} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required fullWidth />
                <TextField label={t('d.fullName')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required fullWidth />
                <TextField select label={t('usr.role')} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} fullWidth>
                  {ROLES.map((r) => <MenuItem key={r} value={r}>{roleLabel[r]}</MenuItem>)}
                </TextField>
                <TextField label={t('d.password')} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required helperText={t('d.minChars')} fullWidth />
              </Stack>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setCreateOpen(false); setPhotoPreview(''); }}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={create} disabled={saving}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* Edit user */}
      <Dialog open={!!edit} onClose={guardEdit(() => { setEdit(null); setPhotoPreview(''); })} fullWidth maxWidth="sm">
        <DialogTitle>{t('common.edit')}: {edit?.email}</DialogTitle>
        <DialogContent>
          {edit && (
            <Stack spacing={2} mt={1}>
              {error && <Alert severity="error">{error}</Alert>}

              {/* Photo and Basic Info */}
              <Stack direction="row" spacing={2} alignItems="flex-start">
                <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                  <Avatar
                    src={photoPreview || edit.photoUrl}
                    sx={{ width: 80, height: 80 }}
                    alt={edit.name}
                  >
                    {!photoPreview && !edit.photoUrl && getInitials(edit.name)}
                  </Avatar>
                  <Input
                    type="file"
                    inputProps={{ accept: 'image/*' }}
                    onChange={(e) => handlePhotoUpload(e, true)}
                    startAdornment={<PhotoCameraIcon sx={{ mr: 1, color: 'action.active' }} />}
                    sx={{ display: 'none' }}
                    id="photo-input-edit"
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<PhotoCameraIcon />}
                    onClick={() => document.getElementById('photo-input-edit')?.click()}
                  >
                    Photo
                  </Button>
                </Box>
                <Stack spacing={2} flex={1}>
                  <TextField label={t('d.fullName')} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} fullWidth />
                  <TextField label="Email / Username" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} fullWidth
                    helperText={edit.employee ? `Linked to employee ${edit.employee.code} — editing the name/email here syncs to the employee automatically` : 'Not linked to an employee yet'} />
                  <TextField select label={t('usr.role')} value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value, additionalRoles: [] })} fullWidth>
                    {ROLES.map((r) => <MenuItem key={r} value={r}>{roleLabel[r]}</MenuItem>)}
                  </TextField>
                </Stack>
              </Stack>

              {/* Role-based Access Control for Sellers */}
              {edit.role === 'sales' && (
                <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
                  <Typography variant="subtitle2" gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 600 }}>
                    <LockIcon fontSize="small" color="warning" />
                    Access Control
                  </Typography>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={edit.hasLimitedAccess ?? false}
                        onChange={(e) => setEdit({ ...edit, hasLimitedAccess: e.target.checked })}
                      />
                    }
                    label="Seller can see only their assigned agencies"
                    sx={{ display: 'block', mb: 1 }}
                  />
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ ml: 4, mt: 1 }}>
                    When enabled, this seller's dashboard, reports, and data will show only:
                    <ul style={{ marginTop: 4, marginBottom: 0, paddingLeft: 20 }}>
                      <li>Their assigned agencies</li>
                      <li>Their own tasks/visits/appointments</li>
                    </ul>
                    Other functions (requests, settings) remain accessible.
                  </Typography>
                </Box>
              )}

              {/* Additional Roles */}
              <Box>
                <Typography variant="caption" color="text.secondary" gutterBottom display="block">
                  {t('usr.additionalRoles')} ({t('usr.switchInSession')})
                </Typography>
                <FormGroup row>
                  {ROLES.filter((r) => r !== edit.role).map((r) => (
                    <FormControlLabel
                      key={r}
                      control={
                        <Checkbox
                          size="small"
                          checked={(edit.additionalRoles ?? []).includes(r)}
                          onChange={(e) => toggleAdditional(r, e.target.checked)}
                        />
                      }
                      label={roleLabel[r]}
                    />
                  ))}
                </FormGroup>
              </Box>

              {/* Status */}
              <FormControlLabel
                control={<Checkbox checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />}
                label={t('usr.enable')}
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={guardEdit(() => { setEdit(null); setPhotoPreview(''); })}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveEdit} disabled={saving}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* Reset password */}
      <Dialog open={!!pwFor} onClose={() => setPwFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('usr.resetTitle')}: {pwFor?.email}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField label={t('usr.newPw')} type="password" value={pw} onChange={(e) => setPw(e.target.value)} helperText={t('d.minChars')} autoFocus />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPwFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" color="warning" onClick={resetPw} disabled={pw.length < 6 || saving}>{t('usr.reset')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!deleteFor} onClose={() => setDeleteFor(null)} fullWidth maxWidth="xs">
        <DialogTitle color="error">Delete User</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {error && <Alert severity="error">{error}</Alert>}
            <Alert severity="warning">
              Delete <strong>{deleteFor?.name}</strong> ({deleteFor?.email})? This cannot be undone.
            </Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" color="error" onClick={deleteUser} disabled={saving}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
