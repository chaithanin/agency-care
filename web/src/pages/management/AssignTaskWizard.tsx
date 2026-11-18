import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert, Avatar, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, Stack, TextField, Typography, CircularProgress,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { BIG, PRIORITY, WORKLOAD } from './mgmt';
import { formatDate } from '../../utils/format';
import { businessToday, shiftYmd } from '../../utils/today';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import StaffName from '../../components/StaffName';

interface Category { key: string; label: string; checklist: string[] }
interface Member {
  employeeId: string; name: string; position: string;
  active: number; today: number; overdue: number; workload: string;
}

const STEPS = ['Choose the type of work', 'Choose who is responsible', 'Set the due date and priority', 'Check and confirm'];

export default function AssignTaskWizard({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [cats, setCats] = useState<Category[]>([]);
  const [team, setTeam] = useState<Member[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [okId, setOkId] = useState<string | null>(null);

  const [category, setCategory] = useState<Category | null>(null);
  const [title, setTitle] = useState('');
  const [assignee, setAssignee] = useState<Member | null>(null);
  const [due, setDue] = useState<{ kind: string; date: string }>({ kind: '', date: '' });
  const [priority, setPriority] = useState('medium');
  const [projectName, setProjectName] = useState('');
  const [unitNo, setUnitNo] = useState('');
  const [customerName, setCustomerName] = useState('');
  // Guard closing mid-wizard once something has been picked or typed (not on the success screen).
  const guard = useUnsavedGuard(open && !okId && !saving && !!(category || assignee || due.kind || projectName || unitNo || customerName));

  useEffect(() => {
    if (!open) return;
    setStep(0); setErr(''); setOkId(null);
    setCategory(null); setTitle(''); setAssignee(null); setDue({ kind: '', date: '' });
    setPriority('medium'); setProjectName(''); setUnitNo(''); setCustomerName('');
    // Without categories or team the wizard can't move past steps 1–2, so say so instead of showing an empty step.
    api.get<Category[]>('/management/categories').then((r) => setCats(r.data)).catch((e) => setErr(errMsg(e)));
    api.get<Member[]>('/management/team').then((r) => setTeam(r.data)).catch((e) => setErr(errMsg(e)));
  }, [open]);

  const dateFor = (kind: string) => {
    if (kind === 'today') return businessToday();
    if (kind === 'tomorrow') return shiftYmd(businessToday(), 1);
    if (kind === '3days') return shiftYmd(businessToday(), 3);
    return '';
  };
  const finalDue = due.kind === 'custom' ? due.date : dateFor(due.kind);

  // แนะนำคนที่งานน้อยที่สุด (ไม่ลา) — แต่ผู้ใช้ตัดสินใจเอง
  const suggested = [...team].filter((m) => m.workload !== 'on_leave').sort((a, b) => a.active - b.active)[0];

  const submit = async () => {
    if (!assignee || saving) return;
    setSaving(true); setErr('');
    try {
      const { data } = await api.post('/management/tasks', {
        category: category?.key, title: title.trim() || category?.label,
        assignedToId: assignee.employeeId, dueDate: finalDue || undefined,
        priority, projectName: projectName || undefined, unitNo: unitNo || undefined,
        customerName: customerName || undefined,
      });
      setOkId(data.id);
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  // ── success screen ──
  if (okId) {
    return (
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogContent sx={{ textAlign: 'center', py: 5 }}>
          <Typography sx={{ fontSize: 52 }}>✅</Typography>
          <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mt: 1 }}>
            Task assigned to {assignee && <StaffName name={assignee.name} employeeId={assignee.employeeId} inline variant="inherit" size={32} />}
          </Typography>
          <Stack spacing={1.5} sx={{ mt: 4 }}>
            <Button variant="contained" sx={bigBtn} href={`/management/tasks/${okId}`}>See the task</Button>
            <Button variant="outlined" sx={bigBtn} onClick={() => { setOkId(null); setStep(0); setCategory(null); setAssignee(null); }}>
              Assign another task
            </Button>
            <Button sx={bigBtn} onClick={onClose}>Close</Button>
          </Stack>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: BIG.sub, fontWeight: 800 }}>
        Step {step + 1} of 4 — {STEPS[step]}
      </DialogTitle>
      <DialogContent dividers sx={{ minHeight: 380 }}>
        {err && <Alert severity="error" sx={{ mb: 2, fontSize: BIG.body }}>{err}</Alert>}

        {/* ── 1. ประเภทงาน ── */}
        {step === 0 && (
          <Grid container spacing={2}>
            {cats.map((c) => (
              <Grid item xs={12} sm={6} key={c.key}>
                <Button
                  fullWidth
                  variant={category?.key === c.key ? 'contained' : 'outlined'}
                  onClick={() => { setCategory(c); setTitle(c.label); setStep(1); }}
                  sx={{ ...bigBtn, minHeight: 68, borderWidth: 2, '&:hover': { borderWidth: 2 }, justifyContent: 'flex-start', px: 2.5 }}
                >
                  {c.label}
                </Button>
              </Grid>
            ))}
          </Grid>
        )}

        {/* ── 2. ผู้รับผิดชอบ ── */}
        {step === 1 && (
          <>
            {suggested && (
              <Alert severity="info" sx={{ mb: 2, fontSize: BIG.body }}>
                Suggested: <StaffName name={suggested.name} employeeId={suggested.employeeId} inline variant="inherit" bold size={22} /> — has the fewest tasks right now ({suggested.active}). You can still choose anyone.
              </Alert>
            )}
            <Grid container spacing={2}>
              {team.map((m) => {
                const w = WORKLOAD[m.workload] ?? WORKLOAD.normal;
                const picked = assignee?.employeeId === m.employeeId;
                return (
                  <Grid item xs={12} sm={6} key={m.employeeId}>
                    <Box
                      role="button"
                      tabIndex={0}
                      aria-pressed={picked}
                      aria-label={`Assign to ${m.name}`}
                      onClick={() => setAssignee(m)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAssignee(m); } }}
                      sx={{
                        p: 2, borderRadius: 2, cursor: 'pointer', display: 'flex', gap: 2, alignItems: 'center',
                        border: '3px solid', borderColor: picked ? 'primary.main' : 'divider',
                        bgcolor: picked ? 'action.selected' : 'background.paper',
                      }}
                    >
                      <Avatar src={(m as { photoUrl?: string }).photoUrl || undefined} sx={{ width: 56, height: 56, fontSize: 20 }}>{m.name.slice(0, 2).toUpperCase()}</Avatar>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: BIG.body, fontWeight: 800 }}>{m.name}</Typography>
                        <Typography sx={{ fontSize: 15 }} color="text.secondary">{m.position || '—'}</Typography>
                        <Typography sx={{ fontSize: 15 }}>{m.active} task(s) in hand{m.overdue > 0 ? ` · ${m.overdue} overdue` : ''}</Typography>
                        <Typography sx={{ fontSize: 15, fontWeight: 700, color: w.color }}>{w.label}</Typography>
                      </Box>
                    </Box>
                  </Grid>
                );
              })}
            </Grid>
            {assignee?.workload === 'on_leave' && (
              <Alert severity="warning" sx={{ mt: 2, fontSize: BIG.body }}>
                <StaffName name={assignee.name} employeeId={assignee.employeeId} inline variant="inherit" size={22} /> is on leave today. Please confirm before assigning.
              </Alert>
            )}
          </>
        )}

        {/* ── 3. วันครบกำหนด + ความสำคัญ ── */}
        {step === 2 && (
          <Stack spacing={3}>
            <Box>
              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1.5 }}>When must it be finished?</Typography>
              <Grid container spacing={1.5}>
                {[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['3days', 'Within 3 days'], ['custom', 'Choose a date']].map(([k, l]) => (
                  <Grid item xs={6} sm={3} key={k}>
                    <Button fullWidth variant={due.kind === k ? 'contained' : 'outlined'}
                      onClick={() => setDue({ kind: k, date: '' })}
                      sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>{l}</Button>
                  </Grid>
                ))}
              </Grid>
              {due.kind === 'custom' && (
                <TextField type="date" value={due.date} onChange={(e) => setDue({ kind: 'custom', date: e.target.value })}
                  sx={{ mt: 2, '& input': { fontSize: BIG.body, py: 1.8 } }} InputLabelProps={{ shrink: true }} label="Due date" fullWidth />
              )}
              {finalDue && new Date(finalDue) < new Date(new Date().toLocaleDateString('en-CA')) && (
                <Alert severity="warning" sx={{ mt: 2, fontSize: BIG.body }}>This date is in the past. Please check it again.</Alert>
              )}
            </Box>
            <Box>
              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1.5 }}>How important is it?</Typography>
              <Grid container spacing={1.5}>
                {Object.entries(PRIORITY).map(([k, p]) => (
                  <Grid item xs={12} sm={4} key={k}>
                    <Button fullWidth variant={priority === k ? 'contained' : 'outlined'} onClick={() => setPriority(k)}
                      sx={{ ...bigBtn, borderWidth: 2,
                        ...(priority === k
                          ? { bgcolor: p.color, '&:hover': { bgcolor: p.color } }
                          : { color: p.color, borderColor: p.color, '&:hover': { borderWidth: 2, borderColor: p.color } }) }}>
                      {p.label}
                    </Button>
                  </Grid>
                ))}
              </Grid>
            </Box>
            <Box>
              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1.5 }}>Extra details (optional)</Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={4}><TextField label="Project" fullWidth value={projectName} onChange={(e) => setProjectName(e.target.value)} sx={{ '& input': { fontSize: BIG.body, py: 1.8 } }} /></Grid>
                <Grid item xs={12} sm={4}><TextField label="Unit / Room" fullWidth value={unitNo} onChange={(e) => setUnitNo(e.target.value)} sx={{ '& input': { fontSize: BIG.body, py: 1.8 } }} /></Grid>
                <Grid item xs={12} sm={4}><TextField label="Customer" fullWidth value={customerName} onChange={(e) => setCustomerName(e.target.value)} sx={{ '& input': { fontSize: BIG.body, py: 1.8 } }} /></Grid>
              </Grid>
            </Box>
          </Stack>
        )}

        {/* ── 4. สรุปก่อนยืนยัน ── */}
        {step === 3 && (
          <Box sx={{ p: 1 }}>
            <TextField label="Task title" fullWidth value={title} onChange={(e) => setTitle(e.target.value)}
              sx={{ mb: 3, '& input': { fontSize: BIG.body, py: 1.8 } }} />
            <Stack spacing={2}>
              {([
                ['Task', title || category?.label || '—'],
                ['Project', projectName || '—'],
                ['Customer', customerName || '—'],
                ['Unit / Room', unitNo || '—'],
                // /management/team rows carry `employeeId` - an EMPLOYEE id.
                ['Responsible', assignee ? <StaffName name={assignee.name} employeeId={assignee.employeeId} inline variant="inherit" bold size={28} /> : '—'],
                ['Due', finalDue ? formatDate(finalDue, { day: 'numeric', month: 'long', year: 'numeric' }) : 'No due date'],
                ['Priority', PRIORITY[priority]?.label ?? '—'],
              ] as [string, ReactNode][]).map(([k, v]) => (
                <Stack key={k} direction="row" spacing={2} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.2 }}>
                  <Typography sx={{ fontSize: BIG.body, width: 170, color: 'text.secondary' }}>{k}</Typography>
                  <Typography sx={{ fontSize: BIG.body, fontWeight: 700 }}>{v}</Typography>
                </Stack>
              ))}
            </Stack>
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 2.5, gap: 1.5 }}>
        <Button onClick={guard(onClose)} sx={{ ...bigBtn }}>Cancel</Button>
        <Box sx={{ flex: 1 }} />
        {step > 0 && <Button variant="outlined" onClick={() => setStep(step - 1)} sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>Go back and edit</Button>}
        {step < 3 && (
          <Button variant="contained" sx={bigBtn}
            disabled={(step === 0 && !category) || (step === 1 && !assignee)}
            onClick={() => setStep(step + 1)}>Next</Button>
        )}
        {step === 3 && (
          <Button variant="contained" sx={bigBtn} disabled={saving || !assignee}
            startIcon={saving ? <CircularProgress size={18} /> : undefined} onClick={submit}>
            Confirm and assign
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
