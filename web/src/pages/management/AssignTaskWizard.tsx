import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, Stack, TextField, Typography, CircularProgress,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { BIG, PRIORITY, WORKLOAD } from './mgmt';
import { formatDate } from '../../utils/format';
import { businessToday, shiftYmd } from '../../utils/today';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import StaffName from '../../components/StaffName';
import PendingAttachments, { uploadPending } from '../../components/PendingAttachments';
import { useAuth } from '../../auth/AuthContext';
import { TaskVisibilityField, type TaskVisibility } from '../../components/task/TaskVisibility';
import DepartmentSelect from '../../components/DepartmentSelect';

interface Category { key: string; label: string; checklist: string[] }
interface Member {
  employeeId: string; name: string; position: string;
  active: number; today: number; overdue: number; workload: string;
}

// Topic, description and files come right after the type (owner, 2026-11-30), and several people
// can share one task: the first one picked leads it.
const STEPS = ['Choose the type of work', 'Topic, description and files', 'Choose who is responsible', 'Set the due date and priority', 'Check and confirm'];
const LAST = STEPS.length - 1;

export default function AssignTaskWizard({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [cats, setCats] = useState<Category[]>([]);
  const [team, setTeam] = useState<Member[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [okId, setOkId] = useState<string | null>(null);

  const [category, setCategory] = useState<Category | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  /** Everyone on the task, in the order picked. The first one is the lead. */
  const [people, setPeople] = useState<Member[]>([]);
  const assignee = people[0] ?? null;
  const togglePerson = (m: Member) => setPeople((cur) => (cur.some((x) => x.employeeId === m.employeeId)
    ? cur.filter((x) => x.employeeId !== m.employeeId)
    : [...cur, m]));
  const makeLead = (m: Member) => setPeople((cur) => [m, ...cur.filter((x) => x.employeeId !== m.employeeId)]);
  const [due, setDue] = useState<{ kind: string; date: string }>({ kind: '', date: '' });
  const [priority, setPriority] = useState('medium');
  // its department (#30): empty = the lead person's, decided on the server
  const [departmentId, setDepartmentId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [unitNo, setUnitNo] = useState('');
  const [customerName, setCustomerName] = useState('');
  // Repeats and a time (owner, 2026-12-05): one task per day it falls on; its people are rung at the time
  const [repeat, setRepeat] = useState<'' | 'daily' | 'weekly' | 'days'>('');
  const [repeatDays, setRepeatDays] = useState<number[]>([]);
  const [repeatUntil, setRepeatUntil] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [visibility, setVisibility] = useState<TaskVisibility>('managers');
  // Guard closing mid-wizard once something has been picked or typed (not on the success screen).
  const guard = useUnsavedGuard(open && !okId && !saving && !!(category || people.length || due.kind || projectName || unitNo || customerName || description || files.length));

  useEffect(() => {
    if (!open) return;
    setStep(0); setErr(''); setOkId(null);
    setCategory(null); setTitle(''); setPeople([]); setDescription(''); setFiles([]); setDue({ kind: '', date: '' });
    setPriority('medium'); setDepartmentId(''); setProjectName(''); setUnitNo(''); setCustomerName('');
    setRepeat(''); setRepeatDays([]); setRepeatUntil(''); setDueTime(''); setVisibility('managers');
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
  // a repeat needs a first day (the due date), a last day after it, and for "Choose days" a day
  const repeatWhy = !repeat ? ''
    : !finalDue ? 'Choose the due date first: it is the first day'
      : !repeatUntil ? 'Choose until when it repeats'
        : repeatUntil < finalDue ? 'The last day is before the first'
          : repeat === 'days' && !repeatDays.length ? 'Choose at least one day' : '';

  /**
   * "Only myself" (owner, 2026-11-30: "need to be able to add few people with this task or only
   * myself"). The people list is the Management team, and a manager who is not on it could not pick
   * themself. The person signed in is always offered first - from the team row when they are on it,
   * otherwise from their own employee record. Someone with no employee record cannot hold a task.
   */
  const meId = user?.employee?.id ?? null;
  const me: Member | null = meId
    ? (team.find((m) => m.employeeId === meId)
      ?? { employeeId: meId, name: user?.name ?? 'Me', position: user?.employee?.position ?? '', active: 0, today: 0, overdue: 0, workload: 'normal' })
    : null;
  const roster: Member[] = me ? [me, ...team.filter((m) => m.employeeId !== me.employeeId)] : team;
  const onlyMe = !!me && people.length === 1 && people[0].employeeId === me.employeeId;

  // แนะนำคนที่งานน้อยที่สุด (ไม่ลา) — แต่ผู้ใช้ตัดสินใจเอง
  const suggested = [...team].filter((m) => m.workload !== 'on_leave').sort((a, b) => a.active - b.active)[0];

  const submit = async () => {
    if (!assignee || saving) return;
    setSaving(true); setErr('');
    try {
      const { data } = await api.post('/management/tasks', {
        category: category?.key, title: title.trim() || category?.label,
        description: description.trim() || undefined,
        assignedToId: assignee.employeeId, assigneeIds: people.slice(1).map((m) => m.employeeId),
        dueDate: finalDue || undefined,
        priority, projectName: projectName || undefined, unitNo: unitNo || undefined,
        customerName: customerName || undefined, departmentId: departmentId || undefined,
        dueTime: dueTime || undefined, visibility,
        repeat: repeat ? { freq: repeat, until: repeatUntil, ...(repeat === 'days' ? { days: repeatDays } : {}) } : undefined,
      });
      // Files go up once the task exists; a failed file is reported and the task still stands.
      if (files.length && data?.id) await uploadPending('task', data.id, files);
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
            Task assigned to {people.map((m, i) => (
              <span key={m.employeeId}>{i > 0 && (i === people.length - 1 ? ' and ' : ', ')}<StaffName name={m.name} employeeId={m.employeeId} inline variant="inherit" size={32} /></span>
            ))}
          </Typography>
          <Stack spacing={1.5} sx={{ mt: 4 }}>
            <Button variant="contained" sx={bigBtn} href={`/management/tasks/${okId}`}>See the task</Button>
            <Button variant="outlined" sx={bigBtn} onClick={() => { setOkId(null); setStep(0); setCategory(null); setPeople([]); setDescription(''); setFiles([]); }}>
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
        Step {step + 1} of {STEPS.length} — {STEPS[step]}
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

        {/* ── 2. Topic, description, files ── */}
        {step === 1 && (
          <Stack spacing={2.5}>
            <TextField label="Topic" required fullWidth value={title} onChange={(e) => setTitle(e.target.value)}
              inputProps={{ maxLength: 200 }} sx={{ '& input': { fontSize: BIG.body, py: 1.8 } }}
              helperText="A short name for the task - what everyone will see in the list" />
            <TextField label="Description" fullWidth multiline minRows={5} value={description}
              onChange={(e) => setDescription(e.target.value)} inputProps={{ maxLength: 8000 }}
              sx={{ '& textarea': { fontSize: BIG.body } }}
              helperText="What has to be done, and anything the people on it need to know" />
            <PendingAttachments files={files} onChange={setFiles} label="Files for this task" />
            {/* Who and when, right here (owner, 2026-11-30). The next two steps still show the whole
                team and the quick dates; these only save a trip there. */}
            <Box>
              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1 }}>Who will do it?</Typography>
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
                {me && (
                  <Button variant={onlyMe ? 'contained' : 'outlined'} onClick={() => setPeople([me])}
                    sx={{ textTransform: 'none', fontSize: BIG.body, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
                    Only me
                  </Button>
                )}
                <Button variant={!onlyMe && people.length ? 'contained' : 'outlined'} onClick={() => setStep(2)}
                  sx={{ textTransform: 'none', fontSize: BIG.body, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
                  {people.length && !onlyMe ? `${people.length} ${people.length === 1 ? 'person' : 'people'} chosen - change` : 'Choose one or more people'}
                </Button>
              </Stack>
              {!!people.length && (
                <Stack direction="row" spacing={0.75} sx={{ mt: 1, flexWrap: 'wrap', gap: 0.75 }}>
                  {people.map((m, i) => (
                    <Chip key={m.employeeId} label={`${m.employeeId === meId ? 'Me' : m.name}${i === 0 ? ' (lead)' : ''}`}
                      onDelete={() => togglePerson(m)} color={i === 0 ? 'primary' : 'default'} />
                  ))}
                </Stack>
              )}
            </Box>
            <TextField type="date" label="Finish by (due date)" value={finalDue}
              onChange={(e) => setDue(e.target.value ? { kind: 'custom', date: e.target.value } : { kind: '', date: '' })}
              InputLabelProps={{ shrink: true }} sx={{ maxWidth: 320, '& input': { fontSize: BIG.body, py: 1.5 } }}
              helperText="Optional here - you can also pick Today / Tomorrow / Within 3 days in step 4" />
          </Stack>
        )}

        {/* ── 3. ผู้รับผิดชอบ (one or more) ── */}
        {step === 2 && (
          <>
            <Alert severity="info" icon={false} sx={{ mb: 2, fontSize: BIG.body }}>
              Pick one person or several - or only yourself. Everyone picked sees the task and is told; the first one leads it.
            </Alert>
            {suggested && (
              <Alert severity="info" sx={{ mb: 2, fontSize: BIG.body }}>
                Suggested: <StaffName name={suggested.name} employeeId={suggested.employeeId} inline variant="inherit" bold size={22} /> — has the fewest tasks right now ({suggested.active}). You can still choose anyone.
              </Alert>
            )}
            <Grid container spacing={2}>
              {roster.map((m) => {
                const w = WORKLOAD[m.workload] ?? WORKLOAD.normal;
                const at = people.findIndex((x) => x.employeeId === m.employeeId);
                const picked = at >= 0;
                return (
                  <Grid item xs={12} sm={6} key={m.employeeId}>
                    <Box
                      role="button"
                      tabIndex={0}
                      aria-pressed={picked}
                      aria-label={`${picked ? 'Remove' : 'Add'} ${m.name}`}
                      onClick={() => togglePerson(m)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePerson(m); } }}
                      sx={{
                        p: 2, borderRadius: 2, cursor: 'pointer', display: 'flex', gap: 2, alignItems: 'center',
                        border: '3px solid', borderColor: picked ? 'primary.main' : 'divider',
                        bgcolor: picked ? 'action.selected' : 'background.paper',
                      }}
                    >
                      <Avatar src={(m as { photoUrl?: string }).photoUrl || undefined} sx={{ width: 56, height: 56, fontSize: 20 }}>{m.name.slice(0, 2).toUpperCase()}</Avatar>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: BIG.body, fontWeight: 800 }}>{m.name}{m.employeeId === meId ? ' (me)' : ''}</Typography>
                        <Typography sx={{ fontSize: 15 }} color="text.secondary">{m.position || '—'}</Typography>
                        <Typography sx={{ fontSize: 15 }}>{m.active} task(s) in hand{m.overdue > 0 ? ` · ${m.overdue} overdue` : ''}</Typography>
                        <Typography sx={{ fontSize: 15, fontWeight: 700, color: w.color }}>{w.label}</Typography>
                        {at === 0 && <Chip size="small" color="primary" label="Lead" sx={{ mt: 0.5 }} />}
                        {at > 0 && (
                          <Button size="small" sx={{ mt: 0.5, textTransform: 'none' }}
                            onClick={(e) => { e.stopPropagation(); makeLead(m); }}>Make lead</Button>
                        )}
                      </Box>
                    </Box>
                  </Grid>
                );
              })}
            </Grid>
            {people.filter((m) => m.workload === 'on_leave').map((m) => (
              <Alert key={m.employeeId} severity="warning" sx={{ mt: 2, fontSize: BIG.body }}>
                <StaffName name={m.name} employeeId={m.employeeId} inline variant="inherit" size={22} /> is on leave today. Please confirm before assigning.
              </Alert>
            ))}
          </>
        )}

        {/* ── 4. วันครบกำหนด + ความสำคัญ ── */}
        {step === 3 && (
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
              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1.5 }}>Does it repeat? At what time?</Typography>
              <Grid container spacing={1.5}>
                {([['', 'Once'], ['daily', 'Every day'], ['weekly', 'Every week'], ['days', 'Choose days']] as const).map(([k, l]) => (
                  <Grid item xs={6} sm={3} key={k || 'once'}>
                    <Button fullWidth variant={repeat === k ? 'contained' : 'outlined'} onClick={() => setRepeat(k)}
                      sx={{ ...bigBtn, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>{l}</Button>
                  </Grid>
                ))}
              </Grid>
              {repeat === 'days' && (
                <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => {
                    const on = repeatDays.includes(i);
                    return <Chip key={d} label={d} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                      onClick={() => setRepeatDays((cur) => (on ? cur.filter((x) => x !== i) : [...cur, i]))} sx={{ fontSize: 16, height: 40, px: 1 }} />;
                  })}
                </Stack>
              )}
              <Grid container spacing={2} sx={{ mt: 0.5 }}>
                {repeat && (
                  <Grid item xs={12} sm={6}>
                    <TextField type="date" label="Repeat until" value={repeatUntil} onChange={(e) => setRepeatUntil(e.target.value)}
                      fullWidth InputLabelProps={{ shrink: true }} sx={{ '& input': { fontSize: BIG.body, py: 1.8 } }}
                      error={!!repeatWhy} helperText={repeatWhy || 'One task for each day it falls on, starting on the due date'} />
                  </Grid>
                )}
                <Grid item xs={12} sm={6}>
                  <TextField type="time" label="Time (optional)" value={dueTime} onChange={(e) => setDueTime(e.target.value)}
                    fullWidth InputLabelProps={{ shrink: true }} sx={{ '& input': { fontSize: BIG.body, py: 1.8 } }}
                    helperText="At this time everybody on the task is rung" />
                </Grid>
              </Grid>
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
              <Typography sx={{ fontSize: BIG.body, fontWeight: 800, mb: 1.5 }}>Which department is it for?</Typography>
              <DepartmentSelect value={departmentId} onChange={setDepartmentId} size="medium" minWidth={280} label="Department (optional)"
                emptyLabel="The department of the person responsible" helperText="Used by the department filter of All tasks" />
            </Box>
            <TaskVisibilityField value={visibility} onChange={setVisibility} fontSize={BIG.body} />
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

        {/* ── 5. สรุปก่อนยืนยัน ── */}
        {step === LAST && (
          <Box sx={{ p: 1 }}>
            <TextField label="Topic" fullWidth value={title} onChange={(e) => setTitle(e.target.value)}
              sx={{ mb: 3, '& input': { fontSize: BIG.body, py: 1.8 } }} />
            <Stack spacing={2}>
              {([
                ['Task', title || category?.label || '—'],
                ['Description', description.trim() ? <Box component="span" sx={{ whiteSpace: 'pre-wrap', fontWeight: 400 }}>{description.trim()}</Box> : '—'],
                ['Files', files.length ? `${files.length} file(s)` : '—'],
                ['Project', projectName || '—'],
                ['Customer', customerName || '—'],
                ['Unit / Room', unitNo || '—'],
                // /management/team rows carry `employeeId` - an EMPLOYEE id.
                ['Responsible', people.length ? (
                  <Stack component="span" direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    {people.map((m, i) => (
                      <span key={m.employeeId}><StaffName name={m.name} employeeId={m.employeeId} inline variant="inherit" bold size={28} />{i === 0 && people.length > 1 ? ' (lead)' : ''}</span>
                    ))}
                  </Stack>
                ) : '—'],
                ['Due', `${finalDue ? formatDate(finalDue, { day: 'numeric', month: 'long', year: 'numeric' }) : 'No due date'}${dueTime ? ` at ${dueTime}` : ''}`],
                ['Repeats', repeat ? `${repeat === 'daily' ? 'Every day' : repeat === 'weekly' ? 'Every week' : `Every ${repeatDays.slice().sort().map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')}`} until ${repeatUntil ? formatDate(repeatUntil, { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}` : 'No'],
                ['Priority', PRIORITY[priority]?.label ?? '—'],
                ['Who can see it', visibility === 'private' ? 'Only me, the manager above me and the people on it' : 'All managers'],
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
        {step < LAST && (
          <Button variant="contained" sx={bigBtn}
            disabled={(step === 0 && !category) || (step === 1 && !title.trim()) || (step === 2 && !people.length) || (step === 3 && !!repeatWhy)}
            onClick={() => setStep(step + 1)}>Next</Button>
        )}
        {step === LAST && (
          <Button variant="contained" sx={bigBtn} disabled={saving || !assignee || !title.trim()}
            startIcon={saving ? <CircularProgress size={18} /> : undefined} onClick={submit}>
            Confirm and assign
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
