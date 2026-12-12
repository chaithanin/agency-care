import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Paper, Stack, TextField, Typography,
} from '@mui/material';
import LockResetIcon from '@mui/icons-material/LockReset';
import { api, errMsg } from '../../api/client';
import { PASSWORD_MIN, changePasswordFormProblem, newPasswordProblem } from '../../utils/passwordRules';

/**
 * Change password, on the Profile page (owner, 2026-12-11). The person types the current password
 * and the new one twice; the API checks the current one and saves the new one. Nobody else's
 * password can be changed here: an administrator viewing the app as somebody else is told to sign
 * in as themselves.
 */
export default function ChangePasswordCard({ email, impersonating, onChanged }: {
  email?: string;
  impersonating: boolean;
  onChanged: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const reset = () => { setCurrent(''); setNext(''); setRepeat(''); setShow(false); setError(''); };
  const close = () => { if (!saving) { setOpen(false); reset(); } };

  const problem = changePasswordFormProblem(current, next, repeat);
  const nextProblem = next ? newPasswordProblem(current, next) : null;
  const repeatProblem = repeat && repeat !== next ? 'The two new passwords are not the same.' : null;

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (problem || saving) return;
    setSaving(true); setError('');
    try {
      await api.post('/auth/change-password', { currentPassword: current, newPassword: next });
      setOpen(false); reset();
      onChanged('Your password has been changed. Use the new password the next time you sign in.');
    } catch (err) { setError(errMsg(err)); }
    setSaving(false);
  };

  return (
    <Paper sx={{ p: 3, mb: 2, borderRadius: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <LockResetIcon color="action" />
        <Typography variant="subtitle1" fontWeight={700}>Password</Typography>
      </Stack>
      {impersonating ? (
        <Alert severity="info" icon={false}>
          You are viewing the app as somebody else. Sign in as yourself to change your password.
        </Alert>
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" mb={2}>
            Change the password you use to sign in.
          </Typography>
          <Button variant="outlined" startIcon={<LockResetIcon />} onClick={() => setOpen(true)}>
            Change password
          </Button>
        </>
      )}

      <Dialog open={open} onClose={close} fullWidth maxWidth="xs">
        <Box component="form" onSubmit={save} noValidate>
          <DialogTitle>Change password</DialogTitle>
          <DialogContent>
            {/* For password managers: which account this password belongs to. */}
            <input type="email" name="username" autoComplete="username" value={email ?? ''} readOnly hidden />
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            <Stack spacing={2} mt={1}>
              <TextField
                label="Current password" type={show ? 'text' : 'password'} name="current-password"
                autoComplete="current-password" required fullWidth autoFocus
                value={current} onChange={(e) => setCurrent(e.target.value)}
              />
              <TextField
                label="New password" type={show ? 'text' : 'password'} name="new-password"
                autoComplete="new-password" required fullWidth
                value={next} onChange={(e) => setNext(e.target.value)}
                error={!!nextProblem}
                helperText={nextProblem ?? `At least ${PASSWORD_MIN} characters.`}
              />
              <TextField
                label="New password again" type={show ? 'text' : 'password'} name="repeat-password"
                autoComplete="new-password" required fullWidth
                value={repeat} onChange={(e) => setRepeat(e.target.value)}
                error={!!repeatProblem} helperText={repeatProblem ?? ' '}
              />
              <FormControlLabel
                control={<Checkbox checked={show} onChange={(e) => setShow(e.target.checked)} size="small" />}
                label="Show passwords"
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={close} disabled={saving}>Cancel</Button>
            <Button
              type="submit" variant="contained" disabled={!!problem || saving}
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              Save new password
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Paper>
  );
}
