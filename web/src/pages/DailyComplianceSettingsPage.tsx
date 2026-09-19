import { useEffect, useState, useCallback } from 'react';
import {
  Box, Paper, Typography, Stack, TextField, Button, Switch, FormControlLabel,
  Divider, Alert, Chip, CircularProgress, Grid, Table, TableBody, TableCell, TableHead, TableRow,
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';

interface Settings {
  minSales: number; minCloser: number;
  checkTime: string; managerTime: string; escalationTime: string; enabled: boolean;
}
interface PreviewRow { name: string; position: string; planned: number; target: number; status: string }
interface Preview {
  enabled: boolean; killSwitch: boolean;
  totalUsers: number; meetingTarget: number; belowTarget: number;
  wouldNotifyUsers: { name: string; planned: number; target: number }[];
  rows: PreviewRow[];
}

export default function DailyComplianceSettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setLoading(true); setErr('');
    Promise.all([
      api.get<Settings>('/daily-compliance/settings'),
      api.get<Preview>('/daily-compliance/preview'),
    ]).then(([a, b]) => { setS(a.data); setPreview(b.data); })
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!s) return;
    setSaving(true); setErr(''); setSaved(false);
    try {
      await api.patch('/daily-compliance/settings', s);
      setSaved(true);
      const { data } = await api.get<Preview>('/daily-compliance/preview');
      setPreview(data);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  if (!s && !loading && err) return <Box sx={{ p: 2, maxWidth: 880, mx: 'auto' }}><LoadError what="compliance settings" error={err} onRetry={load} /></Box>;
  if (loading || !s) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;

  const num = (v: string) => Math.max(0, parseInt(v || '0', 10) || 0);

  return (
    <Box sx={{ p: 2, maxWidth: 880, mx: 'auto' }}>
      <Typography variant="h5" fontWeight={800} mb={0.5}>Daily Planning Compliance</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Checks every Sales/Closer plan each day — if it is below target the system alerts the user, then the
        manager (LINE + Web), in three levels.
      </Typography>

      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {saved && <Alert severity="success" sx={{ mb: 2 }}>Settings saved.</Alert>}

      <Paper sx={{ p: 2.5, mb: 2 }}>
        <FormControlLabel
          control={<Switch checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />}
          label={<Typography fontWeight={700}>{s.enabled ? 'Enabled — alerts are sent automatically' : 'Disabled — no alerts are sent'}</Typography>}
        />
        {preview?.killSwitch && <Alert severity="warning" sx={{ mt: 1 }}>Turned off by env DAILY_PLANNING_COMPLIANCE=off — nothing is sent until that env is removed.</Alert>}

        <Divider sx={{ my: 2 }} />
        <Typography variant="subtitle2" fontWeight={700} mb={1.5}>Minimum Daily Activities</Typography>
        <Stack direction="row" spacing={2}>
          <TextField label="Sales" type="number" size="small" value={s.minSales}
            onChange={(e) => setS({ ...s, minSales: num(e.target.value) })} inputProps={{ min: 0 }} sx={{ width: 140 }} />
          <TextField label="Closer" type="number" size="small" value={s.minCloser}
            onChange={(e) => setS({ ...s, minCloser: num(e.target.value) })} inputProps={{ min: 0 }} sx={{ width: 140 }} />
        </Stack>

        <Divider sx={{ my: 2 }} />
        <Typography variant="subtitle2" fontWeight={700} mb={1.5}>Escalation Times (Asia/Bangkok)</Typography>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          <TextField label="Level 1 · Notify Sales/Closer" type="time" size="small" value={s.checkTime}
            onChange={(e) => setS({ ...s, checkTime: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ width: 230 }} />
          <TextField label="Level 2 · Notify Manager" type="time" size="small" value={s.managerTime}
            onChange={(e) => setS({ ...s, managerTime: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ width: 210 }} />
          <TextField label="Level 3 · Re-alert if still below" type="time" size="small" value={s.escalationTime}
            onChange={(e) => setS({ ...s, escalationTime: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ width: 230 }} />
        </Stack>

        <Box sx={{ mt: 2.5 }}>
          <Button variant="contained" startIcon={<SaveIcon />} onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save Settings'}
          </Button>
        </Box>
      </Paper>

      {preview && (
        <Paper sx={{ p: 2.5 }}>
          <Typography variant="subtitle2" fontWeight={700} mb={1.5}>Live Preview (today — dry run, nothing is sent)</Typography>
          <Grid container spacing={1.5} mb={2}>
            {([
              ['Total Users', preview.totalUsers, '#6366f1'],
              ['Meeting Target', preview.meetingTarget, '#22c55e'],
              ['Below Target', preview.belowTarget, preview.belowTarget ? '#ef4444' : '#94a3b8'],
            ] as [string, number, string][]).map(([label, val, color]) => (
              <Grid item xs={4} key={label}>
                <Paper variant="outlined" sx={{ p: 1.5, textAlign: 'center', borderTop: `3px solid ${color}` }}>
                  <Typography variant="h5" fontWeight={800} sx={{ color }}>{val}</Typography>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>
          <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>User</TableCell><TableCell align="center">Planned</TableCell>
                <TableCell align="center">Target</TableCell><TableCell align="center">Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {preview.rows.map((r) => (
                <TableRow key={r.name + r.position}>
                  <TableCell>{r.name} <Typography component="span" variant="caption" color="text.secondary">· {r.position}</Typography></TableCell>
                  <TableCell align="center">{r.planned}</TableCell>
                  <TableCell align="center">{r.target}</TableCell>
                  <TableCell align="center">
                    <Chip size="small" label={r.status} color={r.status === 'Compliant' ? 'success' : 'error'} variant={r.status === 'Compliant' ? 'outlined' : 'filled'} />
                  </TableCell>
                </TableRow>
              ))}
              {!preview.rows.length && <TableRow><TableCell colSpan={4}><Typography variant="caption" color="text.secondary">No active Sales/Closer found.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          </Box>
        </Paper>
      )}
    </Box>
  );
}
