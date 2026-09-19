import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Avatar, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControlLabel, Grid, MenuItem, Radio, RadioGroup, Stack,
  TextField, Typography,
} from '@mui/material';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import { api, errMsg } from '../api/client';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';

interface Opt { id: string; name: string; code?: string }
interface FormOptions {
  departments: Opt[];
  positions: (Opt & { departmentId?: string | null })[];
  zones: Opt[];
  teams: Opt[];
  managers: Opt[];
  permissionKeys: string[];
  defaultPermissions: Record<string, boolean>;
}

// สิทธิ์เข้าระบบ — คนละเรื่องกับตำแหน่งงาน
const SYSTEM_ROLES: { value: string; label: string; hint: string }[] = [
  { value: 'super_admin', label: 'Super Admin', hint: 'Everything, including system settings' },
  { value: 'admin', label: 'Admin', hint: 'Run the organisation' },
  { value: 'manager', label: 'Manager', hint: 'See all work and approve it' },
  { value: 'staff', label: 'Staff', hint: 'Own work only' },
  { value: 'read_only', label: 'Read Only', hint: 'Can look, cannot change anything' },
  { value: 'agency_user', label: 'Agency User', hint: 'Outside the company (agency side)' },
];

const PERM_LABEL: Record<string, string> = {
  canLogin: 'Can Login', canUseMobileApp: 'Mobile App', canApprove: 'Can Approve',
  canCreateBooking: 'Can Create Booking', canEditPrice: 'Can Edit Price', canDelete: 'Can Delete',
  canExport: 'Can Export', canManageUsers: 'Can Manage Users', canViewDashboard: 'Can View Dashboard',
  canAssignLead: 'Can Assign Lead', canReceiveLead: 'Can Receive Lead',
  canReceiveNotification: 'Can Receive Notification',
};

const EMPTY = {
  existingUserId: '',
  email: '', password: '', systemRole: 'staff',
  photoUrl: '', code: '', name: '', nickname: '', phone: '', lineUserId: '',
  departmentId: '', positionId: '', zoneId: '', teamId: '', reportsToId: '',
  isActive: true,
};

/**
 * Add Employee — จอเดียวจบ
 * บันทึกครั้งเดียวระบบสร้างให้ทั้ง User (บัญชี login) · Staff profile · Permissions · Employee
 */
export default function AddEmployeeDialog({ open, onClose, onSaved }:
  { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ ...EMPTY });
  const [perms, setPerms] = useState<Record<string, boolean>>({});
  const [opts, setOpts] = useState<FormOptions | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [users, setUsers] = useState<{ id: string; name: string; email: string; role?: string }[]>([]);
  const upd = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  // No auto-saved draft here on purpose: the form holds a password, which must not sit in localStorage.
  const guard = useUnsavedGuard(open && JSON.stringify(f) !== JSON.stringify(EMPTY));

  useEffect(() => {
    if (!open) return;
    setF({ ...EMPTY }); setErr(''); setMissing([]);
    api.get<FormOptions>('/people/form-options').then((r) => {
      setOpts(r.data);
      setPerms({ ...r.data.defaultPermissions });
    }).catch((e) => setErr(errMsg(e)));
    api.get<any>('/users').then((r) => setUsers(Array.isArray(r.data) ? r.data : (r.data?.users ?? []))).catch(() => {});
  }, [open]);

  const linked = !!f.existingUserId;
  const pickUser = (u: { id: string; name: string; email: string } | null) => {
    if (!u) { setF((p) => ({ ...p, existingUserId: '', email: '', name: '' })); return; }
    setF((p) => ({ ...p, existingUserId: u.id, email: u.email ?? '', name: u.name ?? '' }));
  };

  // เลือกแผนกแล้วให้เหลือเฉพาะตำแหน่งของแผนกนั้น
  const positions = (opts?.positions ?? []).filter(
    (p) => !f.departmentId || !p.departmentId || p.departmentId === f.departmentId,
  );

  const uploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<{ url: string }>('/agencies/photos/upload', fd);
      upd('photoUrl', data.url);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const required = [
    ['email', 'Email'], ['password', 'Password'], ['name', 'Full Name'],
    ['code', 'Staff Code'], ['departmentId', 'Department'], ['positionId', 'Position'],
  ] as const;
  // A linked existing user keeps their password, so the password field is hidden and not required.
  const missingNow = required
    .filter(([k]) => !(linked && k === 'password'))
    .filter(([k]) => !String((f as any)[k]).trim()).map(([, l]) => l);
  const pwTooShort = !linked && f.password.length > 0 && f.password.length < 6;
  const valid = missingNow.length === 0 && (linked || f.password.length >= 6);

  const save = async () => {
    if (busy) return;
    setBusy(true); setErr(''); setMissing([]);
    try {
      await api.post('/people/employees', { ...f, permissions: perms });
      onSaved(); onClose();
    } catch (e: any) {
      const d = e?.response?.data;
      if (Array.isArray(d?.missing)) setMissing(d.missing);
      setErr(errMsg(e));
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ textAlign: 'center', fontWeight: 800 }}>Add Employee</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {missing.length > 0 && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>Still missing: {missing.join(' · ')}</Alert>
        )}

        <Stack spacing={2}>
          {/* รูป */}
          <Stack alignItems="center" spacing={1}>
            <Avatar src={f.photoUrl || undefined} alt={f.name ? `Photo of ${f.name}` : 'Employee photo'} sx={{ width: 84, height: 84 }} />
            <Button size="small" component="label" startIcon={<PhotoCameraIcon />} disabled={busy}>
              {f.photoUrl ? 'Change photo' : 'Add photo'}
              <input type="file" hidden accept="image/*" onChange={uploadPhoto} />
            </Button>
          </Stack>

          {/* บัญชีเข้าระบบ */}
          <Divider><Typography variant="caption" color="text.secondary">User Account (for login)</Typography></Divider>
          {/* ดึงข้อมูลจาก user ที่มีอยู่แล้ว — ไม่ต้องสร้าง user ใหม่ */}
          <Autocomplete
            size="small" options={users}
            getOptionLabel={(u) => `${u.name} · ${u.email}`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            value={users.find((u) => u.id === f.existingUserId) ?? null}
            onChange={(_, v) => pickUser(v)}
            renderInput={(p) => <TextField {...p} label="Link existing user (optional)" placeholder="Pull details from an existing user" />}
          />
          <TextField size="small" fullWidth label="Email *" type="email" value={f.email} disabled={linked}
            error={!!f.email === false && missing.includes('Email')}
            onChange={(e) => upd('email', e.target.value)} />
          {!linked && (
            <TextField size="small" fullWidth label="Password *" type="password" value={f.password}
              error={pwTooShort} helperText={pwTooShort ? 'Password must be at least 6 characters' : 'At least 6 characters'}
              onChange={(e) => upd('password', e.target.value)} />
          )}
          {linked && <Typography variant="caption" color="success.main">✓ Using the existing user account — no new password needed</Typography>}

          {/* โปรไฟล์พนักงาน */}
          <Divider><Typography variant="caption" color="text.secondary">Staff Profile</Typography></Divider>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={7}>
              <TextField size="small" fullWidth label="Full Name *" value={f.name}
                onChange={(e) => upd('name', e.target.value)} />
            </Grid>
            <Grid item xs={12} sm={5}>
              <TextField size="small" fullWidth label="Nickname" value={f.nickname}
                onChange={(e) => upd('nickname', e.target.value)} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Phone" value={f.phone}
                onChange={(e) => upd('phone', e.target.value)} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="LINE User ID" value={f.lineUserId}
                onChange={(e) => upd('lineUserId', e.target.value)} />
            </Grid>
            <Grid item xs={12}>
              <TextField size="small" fullWidth label="Staff Code *" value={f.code}
                placeholder="e.g. SALE-001" onChange={(e) => upd('code', e.target.value)} />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Department *" value={f.departmentId}
                onChange={(e) => { upd('departmentId', e.target.value); upd('positionId', ''); }}>
                {(opts?.departments ?? []).map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Position *" value={f.positionId}
                disabled={!f.departmentId}
                helperText={!f.departmentId ? 'Choose a department first' : undefined}
                onChange={(e) => upd('positionId', e.target.value)}>
                {positions.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField>
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Zone" value={f.zoneId}
                onChange={(e) => upd('zoneId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.zones ?? []).map((z) => <MenuItem key={z.id} value={z.id}>{z.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Team" value={f.teamId}
                onChange={(e) => upd('teamId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.teams ?? []).map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12}>
              <TextField select size="small" fullWidth label="Reports To" value={f.reportsToId}
                helperText="Used for approvals, leave and notifications"
                onChange={(e) => upd('reportsToId', e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {(opts?.managers ?? []).map((m) => (
                  <MenuItem key={m.id} value={m.id}>{m.name}{m.code ? ` (${m.code})` : ''}</MenuItem>
                ))}
              </TextField>
            </Grid>
          </Grid>

          {/* สิทธิ์เข้าระบบ — แยกจากตำแหน่งงานชัดเจน */}
          <Divider><Typography variant="caption" color="text.secondary">System Role — access level, not the job title</Typography></Divider>
          <TextField select size="small" fullWidth label="System Role" value={f.systemRole}
            onChange={(e) => upd('systemRole', e.target.value)}>
            {SYSTEM_ROLES.map((r) => (
              <MenuItem key={r.value} value={r.value}>
                {r.label} — <Box component="span" sx={{ color: 'text.secondary', ml: 0.5 }}>{r.hint}</Box>
              </MenuItem>
            ))}
          </TextField>

          {/* สิทธิ์เฉพาะทาง */}
          <Divider><Typography variant="caption" color="text.secondary">Permissions</Typography></Divider>
          <Grid container>
            {(opts?.permissionKeys ?? []).map((k) => (
              <Grid item xs={12} sm={6} key={k}>
                <FormControlLabel
                  control={<Checkbox size="small" checked={!!perms[k]}
                    onChange={(e) => setPerms((p) => ({ ...p, [k]: e.target.checked }))} />}
                  label={<Typography variant="body2">{PERM_LABEL[k] ?? k}</Typography>} />
              </Grid>
            ))}
          </Grid>

          {/* สถานะ */}
          <Divider><Typography variant="caption" color="text.secondary">Status</Typography></Divider>
          <RadioGroup row value={f.isActive ? 'active' : 'inactive'}
            onChange={(e) => upd('isActive', e.target.value === 'active')}>
            <FormControlLabel value="active" control={<Radio size="small" />} label="Active" />
            <FormControlLabel value="inactive" control={<Radio size="small" />} label="Inactive" />
          </RadioGroup>

          <Alert severity="info" icon={false}>
            Saving creates the <b>user account</b>, <b>staff profile</b>, <b>permissions</b> and
            {' '}<b>employee record</b> together — no second form to fill in.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {!valid && missingNow.length > 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
            Still needed: {missingNow.join(', ')}
          </Typography>
        )}
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!valid || busy}
          startIcon={busy ? <CircularProgress size={16} /> : undefined}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

export { SYSTEM_ROLES, PERM_LABEL };
