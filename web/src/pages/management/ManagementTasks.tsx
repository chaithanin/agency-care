import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, Grid, InputAdornment, Paper, Stack, TextField, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import MgmtNav from './MgmtNav';
import AssignTaskWizard from './AssignTaskWizard';
import { BIG, dueText, shownStatus } from './mgmt';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { usePagination } from '../../hooks/usePagination';
import TablePager from '../../components/TablePager';
import { PrivateTaskChip } from '../../components/task/TaskVisibility';
import StaffTasks from './StaffTasks';

const NO_TASKS: Task[] = [];

interface Task {
  id: string; title: string; status: string; assignee?: string | null; assigneeCount?: number;
  assigneePosition?: string | null; assignedBy?: string | null; assignedByPosition?: string | null;
  dueDate?: string | null; overdueDays: number; unitNo?: string | null;
  projectName?: string | null; customerName?: string | null;
  agencyName?: string | null;
  /** Part of a request about an agency sent to staff. */
  teamRequest?: boolean;
  visibility?: string;
}

const FILTERS = [
  { k: 'all', l: 'All tasks' },
  // every task of each seller, whichever page made it, by period (owner, 2026-12-08) - StaffTasks.tsx
  { k: 'sellers', l: "Sellers' tasks" },
  { k: 'today', l: 'Today' }, { k: 'overdue', l: 'Overdue' },
  { k: 'waiting', l: 'Waiting for information' }, { k: 'open', l: 'Still open' },
  { k: 'awaiting', l: 'Waiting for approval' }, { k: 'done', l: 'Completed' },
  { k: 'requests', l: 'Agency requests' },
];

export default function ManagementTasks() {
  const [sp, setSp] = useSearchParams();
  const filter = sp.get('filter') ?? 'all';
  // one person's tasks, from a number on the Team page (employee id + the name to show)
  const employee = sp.get('employee') ?? '';
  const who = sp.get('who') ?? '';
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<Task[] | null>(null);
  const [open, setOpen] = useState(false);
  const [assigned, setAssigned] = useState(0);
  const nav = useNavigate();
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    if (filter === 'sellers') return; // that view reads its own
    setRows(null); setLoadError('');
    api.get<Task[]>('/management/tasks', { params: { filter, search, ...(employee ? { employeeId: employee } : {}) } })
      .then((r) => setRows(r.data)).catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  }, [filter, search, employee]);
  const pg = usePagination(rows ?? NO_TASKS, 'management.tasks');
  useEffect(() => { const t = setTimeout(load, search ? 350 : 0); return () => clearTimeout(t); }, [load, search]);

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} mb={2}>
        <Typography sx={{ fontSize: BIG.title, fontWeight: 800 }}>All tasks</Typography>
        <Button variant="contained" onClick={() => setOpen(true)} sx={{ ...bigBtn, px: 4, fontSize: 20 }}>+ Assign a new task</Button>
      </Stack>

      <MgmtNav />

      {/* ปุ่มกรองขนาดใหญ่ */}
      <Grid container spacing={1.5} mb={2}>
        {FILTERS.map((f) => (
          <Grid item xs={6} sm="auto" key={f.k}>
            <Button fullWidth variant={filter === f.k ? 'contained' : 'outlined'}
              onClick={() => { const n = new URLSearchParams(sp); n.set('filter', f.k); setSp(n, { replace: true }); }}
              sx={{ ...bigBtn, px: 3, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>{f.l}</Button>
          </Grid>
        ))}
      </Grid>

      {filter === 'sellers' ? <StaffTasks key={assigned} /> : (<>
      {employee && (
        <Chip color="primary" sx={{ mb: 2, fontSize: 17, height: 40, px: 1 }}
          label={`Tasks of ${who || 'one person'}`}
          onDelete={() => { const n = new URLSearchParams(sp); n.delete('employee'); n.delete('who'); setSp(n, { replace: true }); }} />
      )}

      <TextField
        fullWidth value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by agency, customer, unit, project or person"
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }}
        sx={{ mb: 3, '& input': { fontSize: BIG.body, py: 2 } }}
      />

      {loadError ? <LoadError what="tasks" error={loadError} onRetry={load} />
        : !rows ? <Paper><ListSkeleton rows={5} /></Paper> : (
        <Stack spacing={1.5}>
          {rows.length === 0 && (
            <Paper>
              {search || filter !== 'all' || employee
                ? <EmptyState title="No matching tasks" message="Nothing matches this filter or search. Choose All tasks or clear the search." />
                : <EmptyState title="No tasks yet" message="Assign a task to someone on your team to get started." createLabel="Assign a new task" onCreate={() => setOpen(true)} />}
            </Paper>
          )}
          {pg.pageRows.map((t) => {
            const st = shownStatus(t);
            return (
              <Paper key={t.id} onClick={() => nav(`/management/tasks/${t.id}`)}
                sx={{ p: 2.5, borderLeft: `8px solid ${st.bg}`, borderRadius: 2, cursor: 'pointer', '&:hover': { boxShadow: 5 } }}>
                <Grid container spacing={1.5} alignItems="center">
                  <Grid item xs={12} md={5}>
                    <Typography sx={{ fontSize: BIG.body, fontWeight: 800 }}>{t.title}</Typography>
                    <Typography sx={{ fontSize: 16 }} color="text.secondary">
                      {[t.teamRequest ? 'Agency request' : '', t.agencyName, t.projectName, t.unitNo, t.customerName].filter(Boolean).join(' · ') || '—'}
                    </Typography>
                    <PrivateTaskChip visibility={t.visibility} />
                  </Grid>
                  <Grid item xs={6} md={2}>
                    <Typography sx={{ fontSize: 15 }} color="text.secondary">Responsible</Typography>
                    <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{t.assignee ?? '—'}{(t.assigneeCount ?? 1) > 1 ? ` +${(t.assigneeCount ?? 1) - 1}` : ''}</Typography>
                    {t.assigneePosition && <Typography sx={{ fontSize: 13 }} color="text.secondary">{t.assigneePosition}</Typography>}
                    {t.assignedBy && (
                      <Typography sx={{ fontSize: 13, mt: 0.3 }} color="text.secondary">
                        Assigned by {t.assignedBy}{t.assignedByPosition ? ` · ${t.assignedByPosition}` : ''}
                      </Typography>
                    )}
                  </Grid>
                  <Grid item xs={6} md={2}>
                    <Typography sx={{ fontSize: 15 }} color="text.secondary">Due</Typography>
                    <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{dueText(t.dueDate, t.overdueDays)}</Typography>
                  </Grid>
                  <Grid item xs={12} md={3}>
                    <Stack direction="row" spacing={1.5} alignItems="center" justifyContent={{ md: 'flex-end' }}>
                      <Box sx={{ px: 1.5, py: 0.6, borderRadius: 1.5, bgcolor: st.bg, color: st.color }}>
                        <Typography sx={{ fontSize: 15, fontWeight: 800 }}>{st.label}</Typography>
                      </Box>
                      <Button variant="outlined" sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>Open</Button>
                    </Stack>
                  </Grid>
                </Grid>
              </Paper>
            );
          })}
          <TablePager {...pg.pager} />
        </Stack>
      )}
      </>)}

      <AssignTaskWizard open={open} onClose={() => setOpen(false)} onDone={() => { load(); setAssigned((n) => n + 1); }} />
    </Box>
  );
}
