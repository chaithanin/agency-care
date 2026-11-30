import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import LoadError from '../components/LoadError';

interface RoleRow { value: string; label: string; desc: string; count: number }
interface Summary { roles: RoleRow[]; legacy: { role: string; count: number }[] }
interface PreviewRow {
  userId: string; name: string; email: string; isActive: boolean;
  from: string; to: string | null;
  department: string | null; position: string | null;
  ready: boolean; blockers: string[];
}
interface Preview {
  total: number; toMigrate: number; ready: number; blocked: number; unchanged: number;
  rows: PreviewRow[]; note: string;
}

/**
 * System Role — สิทธิ์เข้าระบบเท่านั้น
 * แผนก/ตำแหน่งอยู่คนละที่ (People → Departments / Positions)
 */
export default function RolesPage() {
  // Applying the migration is for administrators only (owner, 2026-11-30); a manager still sees the preview.
  const { user } = useAuth();
  const mayApply = can(user, ['admin', 'super_admin']);
  const [sum, setSum] = useState<Summary | null>(null);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [err, setErr] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ movedCount: number } | null>(null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoadError('');
    api.get<Summary>('/people/roles').then((r) => setSum(r.data)).catch((e) => setLoadError(errMsg(e)));
    api.get<Preview>('/people/role-migration/preview').then((r) => setPrev(r.data)).catch(() => setPrev(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  const apply = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<{ movedCount: number }>('/people/role-migration/apply', {});
      setDone(data); setConfirmOpen(false); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Typography variant="h5" fontWeight={800}>System Roles</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        A role controls what someone may do in the app — nothing else. Their department and job
        title live under People → Departments and Positions, so one person can be Sales / Closer /
        Manager without any of those meanings colliding.
      </Typography>

      {loadError && <LoadError what="system roles" error={loadError} onRetry={load} />}
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          Moved {done.movedCount} account(s) to the new roles.
        </Alert>
      )}

      <Grid container spacing={2} sx={{ mb: 3 }}>
        {(sum?.roles ?? []).map((r) => (
          <Grid item xs={12} sm={6} md={4} key={r.value}>
            <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <Typography fontWeight={800}>{r.label}</Typography>
                <Chip size="small" label={`${r.count} user${r.count === 1 ? '' : 's'}`}
                  color={r.count ? 'primary' : 'default'} variant={r.count ? 'filled' : 'outlined'} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{r.desc}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      {/* ยังมีคนใช้ role ชุดเดิมอยู่ */}
      {(sum?.legacy ?? []).length > 0 && (
        <Paper variant="outlined" sx={{ p: 2, mb: 3 }}>
          <Typography fontWeight={800} sx={{ mb: 0.5 }}>Still on the old roles</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            These accounts keep working exactly as before. Move them when you are ready — the
            preview below shows what each one becomes and flags anything that needs fixing first.
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {sum!.legacy.map((l) => (
              <Chip key={l.role} label={`${l.role} — ${l.count}`} color="warning" variant="outlined" />
            ))}
          </Stack>
        </Paper>
      )}

      {prev && prev.toMigrate > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between"
            alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1.5 }}>
            <Box>
              <Typography fontWeight={800}>Move to the new roles</Typography>
              <Typography variant="body2" color="text.secondary">
                {prev.ready} ready · {prev.blocked} need attention · {prev.unchanged} stay as they are
              </Typography>
            </Box>
            {mayApply && <Button variant="contained" disabled={!prev.ready} onClick={() => { setErr(''); setConfirmOpen(true); }}>
              Move {prev.ready} ready account{prev.ready === 1 ? '' : 's'}
            </Button>}
          </Stack>

          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell>Name</TableCell>
                  <TableCell>Department</TableCell>
                  <TableCell>Position</TableCell>
                  <TableCell>Change</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {prev.rows.filter((r) => r.to).map((r) => (
                  <TableRow key={r.userId} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.email}</Typography>
                    </TableCell>
                    <TableCell>{r.department ?? <Typography variant="caption" color="warning.main">not set</Typography>}</TableCell>
                    <TableCell>{r.position ?? <Typography variant="caption" color="warning.main">not set</Typography>}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Chip size="small" variant="outlined" label={r.from} />
                        <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
                        <Chip size="small" color="primary" label={r.to} />
                      </Stack>
                    </TableCell>
                    <TableCell>
                      {r.ready
                        ? <Chip size="small" color="success" label="Ready" />
                        : (
                          <Stack spacing={0.3}>
                            {r.blockers.map((b) => (
                              <Typography key={b} variant="caption" color="warning.main">{b}</Typography>
                            ))}
                          </Stack>
                        )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Paper>
      )}

      {!sum && !loadError && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>}

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Move {prev?.ready} account(s)?</DialogTitle>
        <DialogContent>
          {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          <Typography variant="body2">
            Only the accounts marked <b>Ready</b> are moved. The ones needing attention are left
            untouched so nobody loses access by accident. Everyone keeps working either way — this
            only changes which role name they hold.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={apply} disabled={busy}
            startIcon={busy ? <CircularProgress size={16} /> : undefined}>Move them</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
