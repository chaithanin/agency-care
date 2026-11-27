import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControlLabel, FormGroup, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import KeyIcon from '@mui/icons-material/Key';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { toast } from './toast';

/**
 * The one staff dialog (owner, 2026-11-27: "edit everything in one place, no switching back and
 * forth"). Profile, work and the login account in one save — PATCH /people/employees/:id, which
 * hands each part to the writer that owns its rules (api/src/people/people.service.ts).
 *
 * Position is ONE field, from the master list (owner, same day); the old position the rules read
 * (Online Sale, Closer, Agency Support…) is set from it on the server.
 *
 * The Login section is for managers and administrators only — the same people as the old Users &
 * Permissions page; the server refuses it for anyone else.
 */
interface Opt { id: string; name: string; code?: string; departmentId?: string | null }
interface FormOptions { departments: Opt[]; positions: Opt[]; zones: Opt[]; teams: Opt[]; managers: Opt[] }
export interface StaffRow {
  id: string;
  code: string;
  name: string;
  nickname?: string | null;
  phone?: string | null;
  zone?: string | null;
  lineUserId?: string | null;
  photoUrl?: string | null;
  teamId?: string | null;
  departmentId?: string | null;
  positionId?: string | null;
  zoneId?: string | null;
  reportsToId?: string | null;
  inTraining?: boolean;
  isActive: boolean;
  user?: { id?: string; email: string; role: string; additionalRoles?: string[]; isActive?: boolean; photoUrl?: string | null } | null;
}
export interface UnlinkedAccount { id: string; name: string; email: string }

/** Every login role there is, newest set first; the old ones stay choosable for accounts that hold them. */
export const SYSTEM_ROLES: { value: string; label: string; hint: string }[] = [
  { value: 'super_admin', label: 'Super Admin', hint: 'Everything, including system settings' },
  { value: 'admin', label: 'Admin', hint: 'Run the organisation' },
  { value: 'manager', label: 'Manager', hint: 'See all work and approve it' },
  { value: 'staff', label: 'Staff', hint: 'Own work only' },
  { value: 'read_only', label: 'Read Only', hint: 'Can look, cannot change anything' },
  { value: 'agency_user', label: 'Agency User', hint: 'Outside the company (agency side)' },
  { value: 'closer', label: 'Closer (old)', hint: 'Team lead — own team' },
  { value: 'sales', label: 'Sales (old)', hint: 'Own work' },
  { value: 'hr', label: 'HR (old)', hint: 'Announcements and policy' },
  { value: 'marketing', label: 'Marketing (old)', hint: 'Promotions and campaigns' },
];
// the PERMANENT role, as the server checks it (api/src/people/login-editors.ts) — an extra role is not enough
const LOGIN_EDITORS = ['manager', 'super_admin', 'admin'];
const IMPERSONATORS = ['admin', 'super_admin']; // what auth.service.impersonate accepts

function formOf(e: StaffRow) {
  return {
    code: e.code ?? '', name: e.name ?? '', nickname: e.nickname ?? '', phone: e.phone ?? '',
    lineUserId: e.lineUserId ?? '', photoUrl: e.user?.photoUrl || e.photoUrl || '',
    departmentId: e.departmentId ?? '', positionId: e.positionId ?? '', teamId: e.teamId ?? '',
    zoneId: e.zoneId ?? '', zone: e.zone ?? '', reportsToId: e.reportsToId ?? '',
    inTraining: !!e.inTraining, isActive: e.isActive,
    email: e.user?.email ?? '', systemRole: e.user?.role ?? '', additionalRoles: e.user?.additionalRoles ?? [],
    existingUserId: '',
  };
}

export default function StaffEditDialog({ staff, accounts, onClose, onSaved }: {
  staff: StaffRow | null;
  /** login accounts with no staff profile yet, to link one */
  accounts: UnlinkedAccount[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user: me, startImpersonation } = useAuth();
  const loginEditor = !!me && LOGIN_EDITORS.includes(me.role);
  // the same rule UsersPage used: not while already viewing as someone, never yourself
  const canViewAs = !!me && IMPERSONATORS.includes(me.role) && !me.isImpersonated && staff?.user?.id !== me.id;
  const [unlink, setUnlink] = useState(false);
  const [opts, setOpts] = useState<FormOptions | null>(null);
  const [f, setF] = useState(() => (staff ? formOf(staff) : null));
  const [initial, setInitial] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState('');
  const upd = (k: string, v: unknown) => setF((p) => (p ? { ...p, [k]: v } : p));
  const guard = useUnsavedGuard(!!f && !!initial && JSON.stringify(f) !== initial);

  useEffect(() => {
    if (!staff) { setF(null); setInitial(''); return; }
    const start = formOf(staff);
    setF(start); setInitial(JSON.stringify(start)); setErr(''); setUnlink(false);
    api.get<FormOptions>('/people/form-options').then((r) => setOpts(r.data)).catch((x) => setErr(errMsg(x)));
  }, [staff]);

  const positions = useMemo(() => (opts?.positions ?? []).filter(
    (p) => p.id === f?.positionId || !f?.departmentId || !p.departmentId || p.departmentId === f.departmentId,
  ), [opts, f?.departmentId, f?.positionId]);
  if (!staff || !f) return null;
  const hasLogin = !!staff.user;

  const uploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<{ url: string }>('/agencies/photos/upload', fd);
      upd('photoUrl', data.url);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const save = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    const was = JSON.parse(initial) as typeof f;
    // only what changed: an untouched field is never written, so nothing is overwritten by accident
    const body: Record<string, unknown> = {};
    for (const k of Object.keys(f) as (keyof typeof f)[]) {
      if (JSON.stringify(f[k]) !== JSON.stringify(was[k])) body[k] = f[k];
    }
    if (!loginEditor) { delete body.email; delete body.systemRole; delete body.additionalRoles; delete body.existingUserId; }
    if (!f.existingUserId) delete body.existingUserId;
    if (unlink && loginEditor) { body.existingUserId = ''; delete body.email; delete body.systemRole; delete body.additionalRoles; }
    try {
      if (Object.keys(body).length) await api.patch(`/people/employees/${staff.id}`, body);
      toast.success('Saved');
      onSaved(); onClose();
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const resetPassword = async () => {
    if (!staff.user?.id || pw.length < 6) return;
    setBusy(true);
    try {
      await api.post(`/users/${staff.user.id}/reset-password`, { password: pw });
      toast.success('Password changed'); setPwOpen(false); setPw('');
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const viewAs = async () => {
    if (!staff.user?.id) return;
    try { await startImpersonation(staff.user.id); } catch (x) { setErr(errMsg(x)); }
  };

  const section = (label: string) => (
    <Divider sx={{ my: 0.5 }}><Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography></Divider>
  );

  return (
    <Dialog open onClose={guard(onClose)} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 800 }}>Edit — {staff.name}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        <Stack spacing={2}>
          {section('Profile')}
          <Stack direction="row" spacing={2} alignItems="center">
            <Avatar src={f.photoUrl || undefined} alt={`Photo of ${f.name}`} sx={{ width: 64, height: 64 }} />
            <Button size="small" component="label" startIcon={<PhotoCameraIcon />} disabled={busy}>
              {f.photoUrl ? 'Change photo' : 'Add photo'}
              <input type="file" hidden accept="image/*" onChange={uploadPhoto} />
            </Button>
          </Stack>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={7}><TextField size="small" fullWidth label="Full name" value={f.name} onChange={(e) => upd('name', e.target.value)} /></Grid>
            <Grid item xs={12} sm={5}><TextField size="small" fullWidth label="Nickname" value={f.nickname} onChange={(e) => upd('nickname', e.target.value)} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Phone" value={f.phone} onChange={(e) => upd('phone', e.target.value)} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="LINE User ID" placeholder="Uxxxxxxxx..." value={f.lineUserId} onChange={(e) => upd('lineUserId', e.target.value)} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Staff code" placeholder="SALE-001" value={f.code} onChange={(e) => upd('code', e.target.value)} /></Grid>
          </Grid>

          {section('Work')}
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Department" value={f.departmentId} disabled={!loginEditor}
                helperText={loginEditor ? undefined : 'Grants rights (HR, Marketing) — managers and administrators change it'}
                onChange={(e) => { upd('departmentId', e.target.value); }}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.departments ?? []).map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Position" value={f.positionId}
                helperText="Sets what the person can do: Online Sale, Closer, Agency Support…"
                onChange={(e) => upd('positionId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {positions.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Team" value={f.teamId} onChange={(e) => upd('teamId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.teams ?? []).map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Zone" value={f.zoneId} onChange={(e) => upd('zoneId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.zones ?? []).map((z) => <MenuItem key={z.id} value={z.id}>{z.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Area (free text)" value={f.zone} onChange={(e) => upd('zone', e.target.value)} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Reports to" value={f.reportsToId}
                helperText="Approvals, leave and notifications" onChange={(e) => upd('reportsToId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.managers ?? []).filter((m) => m.id !== staff.id).map((m) => (
                  <MenuItem key={m.id} value={m.id}>{m.name}{m.code ? ` (${m.code})` : ''}</MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={12}>
              <FormControlLabel control={<Checkbox checked={f.inTraining} onChange={(e) => upd('inTraining', e.target.checked)} />} label="In training (lighter workload)" />
            </Grid>
          </Grid>

          {section(loginEditor ? 'Login' : 'Login (managers and administrators change this)')}
          {hasLogin ? (
            <Stack spacing={2}>
              <TextField size="small" fullWidth label="Email / username" value={f.email} disabled={!loginEditor}
                onChange={(e) => upd('email', e.target.value)} />
              <TextField select size="small" fullWidth label="System role — access level, not the job title" value={f.systemRole}
                disabled={!loginEditor} onChange={(e) => { upd('systemRole', e.target.value); upd('additionalRoles', []); }}>
                {SYSTEM_ROLES.map((r) => (
                  <MenuItem key={r.value} value={r.value}>
                    {r.label} — <Box component="span" sx={{ color: 'text.secondary', ml: 0.5 }}>{r.hint}</Box>
                  </MenuItem>
                ))}
              </TextField>
              {loginEditor && (
                <Box>
                  <Typography variant="caption" color="text.secondary">Extra roles (switch during a session)</Typography>
                  <FormGroup row>
                    {SYSTEM_ROLES.filter((r) => r.value !== f.systemRole).map((r) => (
                      <FormControlLabel key={r.value} label={r.label}
                        control={<Checkbox size="small" checked={f.additionalRoles.includes(r.value)}
                          onChange={(e) => upd('additionalRoles', e.target.checked
                            ? [...f.additionalRoles, r.value] : f.additionalRoles.filter((x) => x !== r.value))} />} />
                    ))}
                  </FormGroup>
                </Box>
              )}
              {loginEditor && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <Button size="small" variant="outlined" startIcon={<KeyIcon />} onClick={() => { setPw(''); setPwOpen((o) => !o); }}>Reset password</Button>
                  {canViewAs && <Button size="small" variant="outlined" startIcon={<VisibilityRoundedIcon />} onClick={viewAs}>View as this user</Button>}
                  <Button size="small" color="warning" variant={unlink ? 'contained' : 'text'} onClick={() => setUnlink((u) => !u)}>
                    {unlink ? 'Will unlink on Save — undo' : 'Unlink this login'}
                  </Button>
                </Stack>
              )}
              {pwOpen && (
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <TextField size="small" type="password" label="New password" value={pw} onChange={(e) => setPw(e.target.value)}
                    error={pw.length > 0 && pw.length < 6} helperText="At least 6 characters" sx={{ flex: 1 }} />
                  <Button variant="contained" onClick={resetPassword} disabled={busy || pw.length < 6}>Set</Button>
                </Stack>
              )}
            </Stack>
          ) : loginEditor ? (
            <TextField select size="small" fullWidth label="Link a login account" value={f.existingUserId}
              helperText={accounts.length ? 'Accounts that have no staff profile yet' : 'No unlinked account — create one in "Accounts only"'}
              onChange={(e) => upd('existingUserId', e.target.value)}>
              <MenuItem value="">— No login —</MenuItem>
              {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.email}</MenuItem>)}
            </TextField>
          ) : (
            <Typography variant="body2" color="text.secondary">No login account.</Typography>
          )}

          <FormControlLabel control={<Switch checked={f.isActive} onChange={(e) => upd('isActive', e.target.checked)} />}
            label={f.isActive ? 'Active' : 'Inactive — cannot sign in, left out of staff lists'} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !f.name.trim() || !f.code.trim()}
          startIcon={busy ? <CircularProgress size={16} /> : undefined}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
