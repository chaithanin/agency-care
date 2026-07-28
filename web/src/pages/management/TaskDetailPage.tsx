import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MgmtNav from './MgmtNav';
import { BIG, PRIORITY, dueText, shownStatus } from './mgmt';

interface Detail {
  id: string; title: string; status: string; priority: string; assignee?: string | null;
  dueDate?: string | null; overdueDays: number; projectName?: string | null; unitNo?: string | null;
  customerName?: string | null; description?: string | null; rejectReason?: string | null;
  checklist: { text: string; done: boolean }[]; startedAt?: string | null; approvedAt?: string | null;
  createdAt?: string | null; submittedAt?: string | null; assigneePosition?: string | null;
  assignedBy?: string | null; assignedByPosition?: string | null;
}

const REJECT_REASONS = [
  'Documents are incomplete',
  'The information is not correct',
  'Please contact the customer again',
  'Please update the details in the notes',
];

export default function TaskDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const isManager = ['manager', 'super_admin', 'admin'].includes(user?.activeRole ?? user?.role ?? '');
  const [t, setT] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [team, setTeam] = useState<{ employeeId: string; name: string; position?: string }[]>([]);
  const [reassignTo, setReassignTo] = useState('');

  const load = useCallback(() => {
    api.get<Detail>(`/management/tasks/${id}`).then((r) => setT(r.data)).catch((e) => setErr(errMsg(e)));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  // รายชื่อสำหรับมอบหมายต่อ — Management เท่านั้น (backend /management/team กรองให้แล้ว)
  useEffect(() => { if (isManager) api.get<typeof team>('/management/team').then((r) => setTeam(r.data)).catch(() => {}); }, [isManager]);

  const reassign = async () => {
    if (!reassignTo) return;
    setBusy(true); setErr(''); setOk('');
    try {
      await api.patch(`/management/tasks/${id}/reassign`, { assignedToId: reassignTo });
      setOk('Task reassigned.'); setReassignTo(''); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const act = async (path: string, body?: unknown, msg?: string) => {
    setBusy(true); setErr(''); setOk('');
    try { await api.post(`/management/tasks/${id}/${path}`, body ?? {}); if (msg) setOk(msg); load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const toggle = async (index: number) => {
    try { await api.patch(`/management/tasks/${id}/checklist`, { index }); load(); } catch (e) { setErr(errMsg(e)); }
  };

  const bigBtn = { minHeight: 56, fontSize: 19, fontWeight: 800, textTransform: 'none' as const, borderRadius: 2 };

  if (!t) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>;
  const st = shownStatus(t);
  const done = t.checklist.filter((c) => c.done).length;

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 980, mx: 'auto' }}>
      <Button onClick={() => nav('/management/tasks')} sx={{ ...bigBtn, mb: 2 }}>← Back to all tasks</Button>
      <MgmtNav />

      {err && <Alert severity="error" sx={{ mb: 2, fontSize: BIG.body }}>{err}</Alert>}
      {ok && <Alert severity="success" sx={{ mb: 2, fontSize: BIG.body }} onClose={() => setOk('')}>{ok}</Alert>}

      {/* ส่งกลับให้แก้ไข — ต้องเห็นชัดด้านบนสุด */}
      {t.rejectReason && (
        <Alert severity="warning" sx={{ mb: 2, fontSize: BIG.body, fontWeight: 700 }}>
          Sent back for revision: {t.rejectReason}
        </Alert>
      )}

      {/* หัวเรื่อง — ตอบได้ทันทีว่างานอะไร ใคร เมื่อไร */}
      <Paper sx={{ p: 3, borderLeft: `10px solid ${st.bg}`, borderRadius: 2, mb: 3 }}>
        <Typography sx={{ fontSize: BIG.title, fontWeight: 900, mb: 1.5 }}>{t.title}</Typography>
        <Box sx={{ display: 'inline-block', px: 2, py: 0.7, borderRadius: 2, bgcolor: st.bg, color: st.color, mb: 2 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 800 }}>
            {st.label}{t.overdueDays > 0 ? ` — ${t.overdueDays} day${t.overdueDays > 1 ? 's' : ''}` : ''}
          </Typography>
        </Box>
        <Grid container spacing={1.5}>
          {[
            ['Responsible', t.assignee ? `${t.assignee}${t.assigneePosition ? ` (${t.assigneePosition})` : ''}` : '—'],
            ['Assigned by', t.assignedBy ? `${t.assignedBy}${t.assignedByPosition ? ` (${t.assignedByPosition})` : ''}` : '—'],
            ['Due', dueText(t.dueDate, t.overdueDays)],
            ['Priority', PRIORITY[t.priority]?.label ?? 'Normal'],
            ['Project', t.projectName ?? '—'],
            ['Unit / Room', t.unitNo ?? '—'],
            ['Customer', t.customerName ?? '—'],
          ].map(([k, v]) => (
            <Grid item xs={12} sm={6} key={k}>
              <Stack direction="row" spacing={1.5}>
                <Typography sx={{ fontSize: BIG.body, color: 'text.secondary', width: 130 }}>{k}</Typography>
                <Typography sx={{ fontSize: BIG.body, fontWeight: 700 }}>{v}</Typography>
              </Stack>
            </Grid>
          ))}
        </Grid>
      </Paper>

      {/* สิ่งที่ต้องทำ */}
      {t.checklist.length > 0 && (
        <Paper sx={{ p: 3, borderRadius: 2, mb: 3 }}>
          <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1 }}>
            What to do ({done} of {t.checklist.length} finished)
          </Typography>
          <Stack>
            {t.checklist.map((c, i) => (
              <Stack key={i} direction="row" alignItems="center" spacing={1}
                onClick={() => toggle(i)}
                sx={{ py: 1, cursor: 'pointer', borderRadius: 1.5, '&:hover': { bgcolor: 'action.hover' } }}>
                <Checkbox checked={c.done} sx={{ '& .MuiSvgIcon-root': { fontSize: 32 } }} />
                <Typography sx={{ fontSize: BIG.body, textDecoration: c.done ? 'line-through' : 'none', color: c.done ? 'text.disabled' : 'text.primary' }}>
                  {c.text}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      {/* ปุ่มคำสั่งหลัก — ใหญ่ อยู่ด้านล่าง ปุ่มเดียวชัดเจน */}
      <Paper sx={{ p: 3, borderRadius: 2 }}>
        <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 2 }}>What do you want to do?</Typography>
        <Stack spacing={1.5}>
          {t.status === 'pending' && (
            <Button fullWidth variant="contained" sx={bigBtn} disabled={busy}
              onClick={() => act('start', {}, 'Work started. Good luck!')}>Start working</Button>
          )}
          {(t.status === 'in_progress' || t.status === 'waiting') && (
            <>
              <Button fullWidth variant="contained" sx={bigBtn} disabled={busy}
                onClick={() => act('submit', {}, 'Sent to Management for review.')}>Send for review</Button>
              {t.status !== 'waiting' && (
                <Button fullWidth variant="outlined" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }} disabled={busy}
                  onClick={() => act('waiting', {}, 'Marked as waiting for information.')}>I am waiting for information</Button>
              )}
            </>
          )}
          {t.status === 'submitted' && isManager && (
            <>
              <Button fullWidth variant="contained" color="success" sx={bigBtn} disabled={busy}
                onClick={() => act('approve', {}, 'Task approved and closed.')}>Approve and close</Button>
              <Button fullWidth variant="outlined" color="warning" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}
                disabled={busy} onClick={() => { setReason(''); setRejectOpen(true); }}>Send back for revision</Button>
            </>
          )}
          {t.status === 'submitted' && !isManager && (
            <Alert severity="info" sx={{ fontSize: BIG.body }}>This task is waiting for Management to review it.</Alert>
          )}
          {t.status === 'done' && (
            <Alert severity="success" sx={{ fontSize: BIG.body, fontWeight: 700 }}>This task is finished and approved.</Alert>
          )}
        </Stack>
      </Paper>

      {/* มอบหมายต่อ (Reassign) — Management เปลี่ยนผู้รับผิดชอบได้ตอนแก้ไข */}
      {isManager && t.status !== 'done' && t.status !== 'cancelled' && (
        <Paper sx={{ p: 3, borderRadius: 2, mt: 2 }}>
          <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 0.5 }}>Reassign this task</Typography>
          <Typography sx={{ fontSize: 15, mb: 2 }} color="text.secondary">Currently responsible: {t.assignee ?? '—'}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField select fullWidth label="Assign to (Management)" value={reassignTo}
              onChange={(e) => setReassignTo(e.target.value)}>
              {team.length === 0 && <MenuItem value="" disabled>No management members found</MenuItem>}
              {team.map((m) => (
                <MenuItem key={m.employeeId} value={m.employeeId}>
                  {m.name}{m.position ? ` — ${m.position.replace(/_/g, ' ')}` : ''}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="contained" sx={{ ...bigBtn, minWidth: 170 }} disabled={busy || !reassignTo} onClick={reassign}>
              Reassign
            </Button>
          </Stack>
        </Paper>
      )}

      {/* ส่งกลับให้แก้ไข — ต้องมีเหตุผล */}
      <Dialog open={rejectOpen} onClose={() => setRejectOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: BIG.sub, fontWeight: 800 }}>Why are you sending it back?</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5} sx={{ mb: 2 }}>
            {REJECT_REASONS.map((r) => (
              <Button key={r} fullWidth variant={reason === r ? 'contained' : 'outlined'} onClick={() => setReason(r)}
                sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 }, justifyContent: 'flex-start', px: 2.5 }}>{r}</Button>
            ))}
          </Stack>
          <TextField fullWidth multiline minRows={2} label="Or write your own reason" value={reason}
            onChange={(e) => setReason(e.target.value)} sx={{ '& textarea': { fontSize: BIG.body } }} />
        </DialogContent>
        <DialogActions sx={{ p: 2.5, gap: 1.5 }}>
          <Button onClick={() => setRejectOpen(false)} sx={bigBtn}>Cancel</Button>
          <Button variant="contained" color="warning" sx={bigBtn} disabled={!reason.trim() || busy}
            onClick={async () => { await act('reject', { reason }, 'Sent back to the team with your reason.'); setRejectOpen(false); }}>
            Send back
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
