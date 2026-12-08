import { useEffect, useState } from 'react';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { BIG, dueText, shownStatus } from './mgmt';
import { formatDate } from '../../utils/format';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';

interface Task {
  id: string; title: string; status: string; dueDate?: string | null; overdueDays: number;
  projectName?: string | null; unitNo?: string | null; customerName?: string | null;
  agencyName?: string | null; teamRequest?: boolean;
}

/** ปุ่มดำเนินการหลัก "ปุ่มเดียว" ตามสถานะ */
function mainAction(status: string) {
  if (status === 'pending') return 'Start working';
  if (status === 'in_progress' || status === 'waiting') return 'Open and continue';
  if (status === 'submitted') return 'See the task';
  return 'See the task';
}

export default function MyTasksPage() {
  const [rows, setRows] = useState<Task[] | null>(null);
  const nav = useNavigate();
  const [loadError, setLoadError] = useState('');
  const load = () => {
    setRows(null); setLoadError('');
    api.get<Task[]>('/management/my-tasks').then((r) => setRows(r.data)).catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  };
  useEffect(() => { load(); }, []);

  const bigBtn = { minHeight: 54, fontSize: 18, fontWeight: 800, textTransform: 'none' as const, borderRadius: 2 };
  const today = formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 900, mx: 'auto' }}>
      <Typography sx={{ fontSize: BIG.title, fontWeight: 800 }}>My tasks</Typography>
      <Typography sx={{ fontSize: BIG.body, mb: 3 }} color="text.secondary">{today}</Typography>

      {loadError ? <LoadError what="your tasks" error={loadError} onRetry={load} />
        : !rows ? <Paper><ListSkeleton rows={4} /></Paper> : (
        <Stack spacing={2}>
          {rows.length === 0 && (
            <Paper sx={{ p: 4, textAlign: 'center' }}>
              <Typography sx={{ fontSize: 44 }}>🎉</Typography>
              <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mt: 1 }}>You have no tasks left.</Typography>
            </Paper>
          )}
          {rows.map((t) => {
            const st = shownStatus(t);
            return (
              <Paper key={t.id} sx={{ p: 3, borderLeft: `10px solid ${st.bg}`, borderRadius: 2 }}>
                <Typography sx={{ fontSize: 21, fontWeight: 800 }}>{t.title}</Typography>
                <Typography sx={{ fontSize: 17, mt: 0.5 }} color="text.secondary">
                  {[t.teamRequest ? 'Agency request' : '', t.agencyName, t.projectName, t.unitNo, t.customerName].filter(Boolean).join(' · ') || '—'}
                </Typography>
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
                  <Box sx={{ px: 1.5, py: 0.6, borderRadius: 1.5, bgcolor: st.bg, color: st.color }}>
                    <Typography sx={{ fontSize: 16, fontWeight: 800 }}>{st.label}</Typography>
                  </Box>
                  <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{dueText(t.dueDate, t.overdueDays)}</Typography>
                </Stack>
                <Button fullWidth variant="contained" sx={{ ...bigBtn, mt: 2 }} onClick={() => nav(`/management/tasks/${t.id}`)}>
                  {mainAction(t.status)}
                </Button>
              </Paper>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
