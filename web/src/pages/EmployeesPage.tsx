import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRegisterExport } from '../context/ExportContext';
import {
  Box,
  Button,
  Typography,
  Paper,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Stack,
  Chip,
  Alert,
  MenuItem,
  FormControl,
  FormControlLabel,
  InputLabel,
  Select,
  Checkbox,
  Divider,
  IconButton,
  Tooltip,
  ToggleButton,
  ToggleButtonGroup,
  LinearProgress,
  Avatar,
  Card,
  CardContent,
  Grid,
  useMediaQuery,
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import GroupsIcon from '@mui/icons-material/Groups';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DeleteIcon from '@mui/icons-material/Delete';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SettingsBackupRestoreIcon from '@mui/icons-material/SettingsBackupRestore';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import LinkIcon from '@mui/icons-material/Link';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import VisibilityIcon from '@mui/icons-material/Visibility';
import PhoneIcon from '@mui/icons-material/Phone';
import EmailIcon from '@mui/icons-material/Email';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import CakeIcon from '@mui/icons-material/Cake';
import BadgeIcon from '@mui/icons-material/Badge';
import WarningIcon from '@mui/icons-material/Warning';
import TimerIcon from '@mui/icons-material/Timer';
import AssignmentLateIcon from '@mui/icons-material/AssignmentLate';
import ThumbUpIcon from '@mui/icons-material/ThumbUp';
import { api, errMsg } from '../api/client';
import { toast } from '../components/toast';
import { useT } from '../i18n';
import AddEmployeeDialog from '../components/AddEmployeeDialog';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { statusColor } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';

interface UserOption {
  id: string;
  email: string;
  name: string;
  role: string;
  employee: { id: string; code: string; name: string } | null;
}

interface Employee {
  id: string;
  code: string;
  name: string;
  phone?: string;
  zone?: string;
  position?: string;
  teamId?: string | null;
  inTraining?: boolean;
  isActive: boolean;
  lineUserId?: string;
  telegramChatId?: string;
  whatsappNumber?: string;
  wecomUserId?: string;
  user?: { email: string; role: string } | null;
  team?: { id: string; name: string } | null;
  _count: { assignments: number };
}

// Messaging channels — connected = filled colour dot, not connected = grey outline
const CHANNELS: { key: keyof Employee; label: string; short: string; color: string }[] = [
  { key: 'lineUserId', label: 'LINE', short: 'L', color: '#06C755' },
  { key: 'telegramChatId', label: 'Telegram', short: 'T', color: '#229ED9' },
  { key: 'whatsappNumber', label: 'WhatsApp', short: 'W', color: '#25D366' },
  { key: 'wecomUserId', label: 'WeChat Work', short: 'C', color: '#07C160' },
];

function ChannelDots({ emp }: { emp: Employee }) {
  return (
    <Stack direction="row" spacing={0.5} className="notranslate" translate="no">
      {CHANNELS.map((c) => {
        const on = !!emp[c.key];
        return (
          <Tooltip key={c.key} title={`${c.label}: ${on ? 'Connected' : 'Not connected'}`}>
            <Box
              role="img"
              aria-label={`${c.label}: ${on ? 'Connected' : 'Not connected'}`}
              sx={{
                width: 18, height: 18, borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 10, fontWeight: 700, lineHeight: 1,
                bgcolor: on ? c.color : 'transparent',
                color: on ? '#fff' : 'text.disabled',
                border: on ? 'none' : '1.5px dashed',
                borderColor: on ? 'transparent' : 'divider',
              }}
            >
              {c.short}
            </Box>
          </Tooltip>
        );
      })}
    </Stack>
  );
}
interface Team { id: string; name: string; leaderId?: string | null; members?: { id: string; name: string }[] }
interface ReleasedAgency {
  agencyId: string;
  agencyName: string | null;
  agencyCode: string | null;
  releasedAt: string | null;
  conflict: boolean;
  conflictWith: { id: string; name: string } | null;
  suggested: boolean; // reconstructed from assign/unassign audit history = part of the real book
}

interface EmployeeInventory {
  id: string;
  employeeId: string;
  type: 'uniform' | 'tablet' | 'phone' | 'other';
  name: string;
  quantity: number;
  deviceSerial?: string;
  deviceModel?: string;
  deviceStatus?: 'active' | 'lost' | 'damaged' | 'returned';
  value: number;
  dateAssigned: string;
  dateReturned?: string | null;
}

interface EmployeeBehavior {
  warningCount: number;
  lateArrivalCount: number;
  absenceCount: number;
  commendationCount: number;
}

interface EmployeeDetails extends Employee {
  photoUrl?: string;
  personalPhone?: string;
  workingPhone?: string;
  workingEmail?: string;
  lineId?: string;
  age?: number;
  homeAddress?: string;
  joinDate?: string;
  inventory?: EmployeeInventory[];
  behavior?: EmployeeBehavior;
}

type LinkMode = 'none' | 'existing' | 'new';
const emptyCreate = {
  code: '', name: '', phone: '', zone: '', lineUserId: '', position: 'sales',
  email: '', password: '',
  linkMode: 'none' as LinkMode,
  userId: '',
};
const thisYM = () => new Date().toISOString().slice(0, 7);

// Job positions (highest → lowest): Agency Support Manager > Agency Support > Closer > Online Sale > Sales
const POSITIONS: { value: string; label: string; color: 'warning' | 'info' | 'secondary' | 'primary' | 'success' }[] = [
  { value: 'agency_support_manager', label: 'Agency Support Manager', color: 'warning' },
  // Businessman = สิทธิ์เท่า Agency Support Manager แต่ไม่ต้องมีแผนงาน
  { value: 'businessman', label: 'Businessman', color: 'warning' },
  { value: 'agency_support', label: 'Agency Support', color: 'info' },
  { value: 'closer', label: 'Closer', color: 'secondary' },
  // Online Sale (owner, 2026-10-27): sells online rather than in the field, and may hand a customer
  // or an agency to another salesperson. What the position means to the rest of the system is
  // decided in api/src/common/positions.ts — SELLING_POSITIONS yes, FIELD_VISIT_POSITIONS no — not
  // here. This entry only puts it on the form.
  { value: 'online_sale', label: 'Online Sale', color: 'success' },
  { value: 'sales', label: 'Sales', color: 'primary' },
];
const posLabel = (p?: string) => POSITIONS.find((x) => x.value === p)?.label ?? 'Sales';
const posColor = (p?: string) => POSITIONS.find((x) => x.value === p)?.color ?? 'primary';

// English-only app: same values as DOW_EN, matching the DOW_TH table in AgencyMatrixPage.
const DOW_TH = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const DOW_EN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export default function EmployeesPage() {
  const { t, lang } = useT();
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<Employee[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [addEmployeeOpen, setAddEmployeeOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyCreate });
  const [edit, setEdit] = useState<Employee | null>(null);
  const [editEmail, setEditEmail] = useState('');
  const [editLinkUserId, setEditLinkUserId] = useState('');
  const [error, setError] = useState('');
  const [notifyMsg, setNotifyMsg] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [deleteFor, setDeleteFor] = useState<Employee | null>(null);
  // Snapshot of the employee when the edit dialog opened — the unsaved-changes guard compares against it.
  const [editInitial, setEditInitial] = useState<string>('');
  const editSnapshot = edit ? JSON.stringify({ edit, editEmail, editLinkUserId }) : '';
  useEffect(() => {
    if (edit && !editInitial) setEditInitial(editSnapshot);
    if (!edit && editInitial) setEditInitial('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit]);
  const guardEdit = useUnsavedGuard(!!edit && !!editInitial && editSnapshot !== editInitial);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

  // ── Leave management ──────────────────────────────────────────────────────
  const [leaveEmp, setLeaveEmp] = useState<Employee | null>(null);
  const [leaveMonth, setLeaveMonth] = useState(thisYM());
  const [leaveDates, setLeaveDates] = useState<Set<string>>(new Set());
  const [leaveLoading, setLeaveLoading] = useState(false);

  // ── Employee Details Modal ────────────────────────────────────────────────
  const [detailEmp, setDetailEmp] = useState<EmployeeDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadLeaves = useCallback(async (emp: Employee, ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    setLeaveLoading(true);
    try {
      const r = await api.get('/scheduling/holidays', { params: { employeeId: emp.id, year: y, month: m } });
      setLeaveDates(new Set(r.data as string[]));
    } finally { setLeaveLoading(false); }
  }, []);

  useEffect(() => {
    if (leaveEmp) loadLeaves(leaveEmp, leaveMonth);
  }, [leaveEmp, leaveMonth, loadLeaves]);

  const toggleLeave = async (ds: string) => {
    if (!leaveEmp) return;
    try { await api.post('/scheduling/holidays/toggle', { employeeId: leaveEmp.id, date: ds }); }
    catch (e) { toast.error(errMsg(e)); }
    loadLeaves(leaveEmp, leaveMonth);
  };

  const openLeave = (emp: Employee) => {
    setLeaveMonth(thisYM());
    setLeaveEmp(emp);
  };

  const openDetail = async (emp: Employee) => {
    setDetailLoading(true);
    try {
      const r = await api.get(`/employees/${emp.id}/details`).catch(() => null);
      setDetailEmp(r?.data ? { ...emp, ...r.data } : emp as EmployeeDetails);
    } catch {
      setDetailEmp(emp as EmployeeDetails);
    } finally {
      setDetailLoading(false);
    }
  };

  // build calendar cells for the leave dialog
  const leaveCells = useMemo(() => {
    const [y, m] = leaveMonth.split('-').map(Number);
    const dim = new Date(y, m, 0).getDate();
    const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const cells: (string | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= dim; d++) {
      cells.push(`${leaveMonth}-${String(d).padStart(2, '0')}`);
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [leaveMonth]);

  const prevMonth = () => {
    const [y, m] = leaveMonth.split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    setLeaveMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const nextMonth = () => {
    const [y, m] = leaveMonth.split('-').map(Number);
    const d = new Date(y, m, 1);
    setLeaveMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  // ──────────────────────────────────────────────────────────────────────────

  const load = () => {
    setLoading(true); setLoadError('');
    return api.get('/employees')
      .then((r) => setRows(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  };
  const mobilePg = usePagination(rows, 'employees.mobile');
  const deskPg = usePagination(rows, 'employees.desktop');

  // Export the WHOLE list, not just the page on screen (the top-bar Export button reads this).
  useRegisterExport({
    title: 'Employees',
    columns: ['Code', 'Name', 'Position', 'Team', 'Zone', 'Login account', 'Agencies managed', 'Active'],
    rows: rows.map((e) => [
      e.code, e.name, posLabel(e.position),
      teams.find((tm) => tm.id === e.teamId)?.name ?? '',
      e.zone ?? '', e.user?.email ?? '', e._count.assignments, e.isActive ? 'Yes' : 'No',
    ]),
  }, [rows, teams]);
  const loadUsers = () => api.get('/users').then((r) => setUsers(r.data)).catch(() => {});
  useEffect(() => {
    load();
    loadUsers();
    api.get('/scheduling/teams').then((r) => setTeams(r.data)).catch(() => {});
  }, []);

  const runNotify = async () => {
    setNotifying(true);
    setNotifyMsg('');
    try {
      const { data } = await api.post('/notifications/run', {});
      const sent = data.results.filter((r: { sent: boolean }) => r.sent).length;
      setNotifyMsg(`${t('emp.notifyOk')} ${sent}/${data.totalEmployees} ${t('emp.notifyPeopleSuffix')} ${data.date})`);
    } catch (e) {
      setNotifyMsg(errMsg(e));
    } finally {
      setNotifying(false);
    }
  };

  const create = async () => {
    setError('');
    try {
      await api.post('/employees', {
        code: form.code,
        name: form.name,
        phone: form.phone || undefined,
        zone: form.zone || undefined,
        lineUserId: form.lineUserId || undefined,
        position: form.position || undefined,
        ...(form.linkMode === 'existing' && form.userId
          ? { userId: form.userId }
          : form.linkMode === 'new'
          ? { email: form.email || undefined, password: form.password || undefined }
          : {}),
      });
      setCreateOpen(false);
      setForm({ ...emptyCreate });
      load();
      loadUsers();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const saveEdit = async () => {
    if (!edit || saving) return;
    setError('');
    setSaving(true);
    try {
      await api.patch(`/employees/${edit.id}`, {
        code: edit.code?.trim() || undefined,
        name: edit.name,
        phone: edit.phone || undefined,
        zone: edit.zone || undefined,
        lineUserId: edit.lineUserId || undefined,
        position: edit.position,
        teamId: edit.teamId ?? '',
        inTraining: edit.inTraining,
        isActive: edit.isActive,
        ...(edit.user && editEmail ? { email: editEmail } : {}),
        ...(!edit.user && editLinkUserId ? { userId: editLinkUserId } : {}),
      });
      setEdit(null);
      load();
      loadUsers();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  // ── Team management: edit team inline in the table + create/delete teams ──
  const [teamDlgOpen, setTeamDlgOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamZone, setNewTeamZone] = useState('');
  const reloadTeams = () => api.get('/scheduling/teams').then((r) => setTeams(r.data)).catch(() => {});
  const changeTeam = async (empId: string, teamId: string) => {
    setRows((rs) => rs.map((r) => r.id === empId ? { ...r, teamId: teamId || null, team: teams.find((t) => t.id === teamId) ?? null } : r));
    try { await api.patch(`/employees/${empId}`, { teamId }); } catch (e) { toast.error(errMsg(e)); load(); }
  };
  const createTeam = async () => {
    if (!newTeamName.trim()) return;
    try {
      await api.post('/scheduling/teams', { name: newTeamName.trim(), zone: newTeamZone.trim() || undefined });
      setNewTeamName(''); setNewTeamZone(''); reloadTeams();
    } catch (e) { setError(errMsg(e)); }
  };
  const deleteTeam = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this team?', message: 'Its members will be left with no team.', confirmLabel: 'Delete', destructive: true }))) return;
    setError('');
    try { await api.delete(`/scheduling/teams/${id}`); reloadTeams(); load(); } catch (e) { setError(errMsg(e)); }
  };
  const setLeader = async (teamId: string, leaderId: string) => {
    setTeams((ts) => ts.map((t) => t.id === teamId ? { ...t, leaderId: leaderId || null } : t));
    try { await api.put(`/scheduling/teams/${teamId}`, { leaderId }); } catch (e) { setError(errMsg(e)); reloadTeams(); }
  };

  const deleteEmployee = async () => {
    if (!deleteFor || saving) return;
    setError('');
    setSaving(true);
    try {
      await api.delete(`/employees/${deleteFor.id}`);
      setNotifyMsg(`${deleteFor.name} (${deleteFor.code}) deleted`);
      setDeleteFor(null);
      load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const resetAgencies = async (e: Employee) => {
    if (!(await confirmAction({
      title: `Return all agencies of ${e.name} (${e.code}) to the pool?`,
      message: 'The sales rep stays active but will have no agencies to manage until reassigned.',
      confirmLabel: 'Return to pool',
      destructive: true,
    }))) return;
    try {
      const { data } = await api.post(`/employees/${e.id}/release-agencies`);
      setNotifyMsg(`${e.name} (${e.code}) — returned ${data?.returnedAgencies ?? 0} agencies to the pool`);
      load();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  const toggleActive = async (e: Employee) => {
    try {
      await api.patch(`/employees/${e.id}/active`, { isActive: !e.isActive });
      // Disabling is account-only now — agencies are kept (use Reset to return them to the pool).
      setNotifyMsg(
        e.isActive
          ? `${e.name} (${e.code}) disabled — account off, agencies kept`
          : `${e.name} (${e.code}) enabled`,
      );
      load();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  // ── Restore released agencies (recovery view) ──
  const [restoreFor, setRestoreFor] = useState<Employee | null>(null);
  const [released, setReleased] = useState<ReleasedAgency[]>([]);
  const [restoreSel, setRestoreSel] = useState<Set<string>>(new Set());
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreSuggestedOnly, setRestoreSuggestedOnly] = useState(true);
  const [restoreSearch, setRestoreSearch] = useState('');

  const openRestore = async (e: Employee) => {
    setError('');
    setRestoreFor(e);
    setReleased([]);
    setRestoreSel(new Set());
    setRestoreSearch('');
    setRestoreLoading(true);
    try {
      const { data } = await api.get<ReleasedAgency[]>(`/employees/${e.id}/released-agencies`);
      const list = data ?? [];
      setReleased(list);
      // Default to the reconstructed real book (suggested + restorable). If history reconstructed
      // nothing (e.g. all auto-assigned), show the full list so the admin can pick manually.
      const suggested = list.filter((r) => r.suggested && !r.conflict);
      setRestoreSuggestedOnly(suggested.length > 0);
      setRestoreSel(new Set(suggested.map((r) => r.agencyId)));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setRestoreLoading(false);
    }
  };

  const suggestedCount = released.filter((r) => r.suggested && !r.conflict).length;
  const restoreVisible = released.filter((r) => {
    if (restoreSuggestedOnly && !r.suggested) return false;
    const q = restoreSearch.trim().toLowerCase();
    if (!q) return true;
    return `${r.agencyName ?? ''} ${r.agencyCode ?? ''}`.toLowerCase().includes(q);
  });

  const doRestore = async () => {
    if (!restoreFor) return;
    const agencyIds = Array.from(restoreSel);
    if (!agencyIds.length) return;
    setRestoreBusy(true);
    setError('');
    try {
      const { data } = await api.post(`/employees/${restoreFor.id}/restore-agencies`, { agencyIds });
      setNotifyMsg(`${restoreFor.name} (${restoreFor.code}) — restored ${data?.restored ?? 0} agencies`);
      setRestoreFor(null);
      load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setRestoreBusy(false);
    }
  };

  const DOW = lang === 'en' ? DOW_EN : DOW_TH;

  return (
    <Box>
      {/* ปุ่ม 4 ตัวเรียงแถวเดียวกว้าง 395px ล้นจอ 375px — ให้ตัดบรรทัดได้ */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}
        flexWrap="wrap" useFlexGap gap={1}>
        <Typography variant="h5" fontWeight={700}>{t('page.employees')}</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <ExportPdfButton tableId="employees-table" filename="employees" title="Employees" size="small" variant="outlined" />
          <Button variant="outlined" startIcon={<GroupsIcon />} onClick={() => setTeamDlgOpen(true)}>Manage Teams</Button>
          <Button variant="outlined" onClick={runNotify} disabled={notifying}>
            {notifying ? t('emp.notifying') : t('emp.notify')}
          </Button>
          {/* หน้าเดียวจบ — สร้าง user + staff + permission พร้อมกัน */}
          <Button variant="contained" onClick={() => setAddEmployeeOpen(true)}>
            + Add Employee
          </Button>
        </Stack>
      </Stack>

      {notifyMsg && (
        <Alert severity="info" sx={{ mb: 2 }} onClose={() => setNotifyMsg('')}>{notifyMsg}</Alert>
      )}

      {/* App connection summary — how many staff have linked each messaging channel */}
      {rows.length > 0 && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2} alignItems="center">
          <Typography variant="caption" color="text.secondary" className="notranslate" translate="no">App connections:</Typography>
          {CHANNELS.map((c) => {
            const n = rows.filter((e) => !!e[c.key]).length;
            return (
              <Chip key={c.key} size="small" variant={n > 0 ? 'filled' : 'outlined'}
                className="notranslate" translate="no"
                label={`${c.label} ${n}/${rows.length}`}
                sx={n > 0 ? { bgcolor: c.color, color: '#fff', fontWeight: 700 } : undefined} />
            );
          })}
        </Stack>
      )}

      {loadError ? (
        <LoadError what="employees" error={loadError} onRetry={load} />
      ) : !loading && rows.length === 0 ? (
        <Paper>
          <EmptyState title="No employees yet" message="Add an employee to create their login and staff profile."
            createLabel="Add Employee" onCreate={() => setAddEmployeeOpen(true)} />
        </Paper>
      ) : isMobile ? (
        <Stack spacing={1}>
          {loading && rows.length === 0 && <Paper variant="outlined"><ListSkeleton rows={5} /></Paper>}
          {mobilePg.pageRows.map((e) => (
            <Paper key={e.id} variant="outlined" sx={{ p: 1.5, opacity: e.isActive ? 1 : 0.5, cursor: 'pointer' }} onClick={() => openDetail(e)}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                  <Avatar src={(e as any).user?.photoUrl || undefined} sx={{ width: 38, height: 38, fontSize: 14 }}>
                    {e.name?.slice(0, 2).toUpperCase()}
                  </Avatar>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={700}><span className="notranslate" translate="no">{e.name}</span>{e.inTraining ? ' 🎓' : ''}</Typography>
                    <Typography variant="caption" color="text.secondary"><span className="notranslate" translate="no">{e.code}</span></Typography>
                  </Box>
                </Stack>
                <Chip size="small" label={posLabel(e.position)} color={posColor(e.position)} variant="outlined" />
              </Stack>
              <Stack spacing={0.5} mt={1}>
                <Stack direction="row" alignItems="center" spacing={1} onClick={(ev) => ev.stopPropagation()}>
                  <Typography variant="caption" color="text.secondary">{t('c.team')}:</Typography>
                  <Select size="small" variant="standard" value={e.teamId ?? ''} displayEmpty
                    onChange={(ev) => changeTeam(e.id, ev.target.value)} inputProps={{ 'aria-label': `Team for ${e.name}` }} sx={{ minWidth: 90, fontSize: 13 }}>
                    <MenuItem value=""><em>{t('emp.noTeam')}</em></MenuItem>
                    {teams.map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
                  </Select>
                </Stack>
                <Typography variant="caption" color="text.secondary">{t('c.zone')}: {e.zone || '-'}</Typography>
                <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                  <Typography variant="caption" color="text.secondary">{t('emp.loginAcct')}:</Typography>
                  {e.user ? <Chip size="small" color="success" label={e.user.email} /> : <Chip size="small" label={t('c.none')} />}
                </Stack>
                <Typography variant="caption" color="text.secondary">Agency Managed: {e._count.assignments}</Typography>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Typography variant="caption" color="text.secondary"><span className="notranslate" translate="no">Apps</span>:</Typography>
                  <ChannelDots emp={e} />
                </Stack>
              </Stack>
              <Stack direction="row" spacing={0.5} mt={1} justifyContent="flex-end">
                <Tooltip title={t('emp.manageLeave')}>
                  <IconButton size="small" color="error" aria-label={t('emp.manageLeave')} onClick={(ev) => { ev.stopPropagation(); openLeave(e); }}>
                    <EventBusyIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title="View Details">
                  <IconButton size="small" aria-label="View details" onClick={(ev) => { ev.stopPropagation(); openDetail(e); }}>
                    <VisibilityIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Edit employee"><IconButton size="small" aria-label="Edit employee" onClick={(ev) => { ev.stopPropagation(); setError(''); setEditEmail(e.user?.email ?? ''); setEditLinkUserId(''); setEdit({ ...e }); }}><EditIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title="Restore released agencies">
                  <IconButton size="small" color="secondary" aria-label="Restore released agencies" onClick={(ev) => { ev.stopPropagation(); openRestore(e); }}>
                    <SettingsBackupRestoreIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Reset agencies (return to pool)">
                  <IconButton size="small" color="info" aria-label="Reset agencies (return to pool)" onClick={(ev) => { ev.stopPropagation(); resetAgencies(e); }}>
                    <RestartAltIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title={e.isActive ? 'Disable' : 'Enable'}>
                  <IconButton size="small" color={e.isActive ? 'warning' : 'success'} aria-label={e.isActive ? 'Disable employee' : 'Enable employee'} onClick={(ev) => { ev.stopPropagation(); toggleActive(e); }}>
                    {e.isActive ? <BlockIcon fontSize="small" /> : <CheckCircleIcon fontSize="small" />}
                  </IconButton>
                </Tooltip>
                <Tooltip title="Delete employee"><IconButton size="small" color="error" aria-label="Delete employee" onClick={(ev) => { ev.stopPropagation(); setError(''); setDeleteFor(e); }}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
              </Stack>
            </Paper>
          ))}
          <TablePager {...mobilePg.pager} />
        </Stack>
      ) : (
      <Paper sx={{ overflowX: 'auto' }}>
        <Table id="employees-table" size="small">
          <TableHead>
            <TableRow>
              <TableCell>{t('c.code')}</TableCell>
              <TableCell>{t('c.name')}</TableCell>
              <TableCell>{t('c.position')}</TableCell>
              <TableCell>{t('c.team')}</TableCell>
              <TableCell>{t('c.zone')}</TableCell>
              <TableCell>{t('emp.loginAcct')}</TableCell>
              <TableCell align="center"><span className="notranslate" translate="no">Apps</span></TableCell>
              <TableCell align="right">Agency Managed</TableCell>
              <TableCell align="center">{t('emp.dayOff')}</TableCell>
              <TableCell align="center">{t('common.edit')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && rows.length === 0 && <TableSkeleton cols={10} />}
            {deskPg.pageRows.map((e) => (
              <TableRow key={e.id} sx={{ opacity: e.isActive ? 1 : 0.5, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }} onClick={() => openDetail(e)}>
                <TableCell><span className="notranslate" translate="no">{e.code}</span></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Avatar src={(e as any).user?.photoUrl || undefined} sx={{ width: 28, height: 28, fontSize: 12 }}>
                      {e.name?.slice(0, 2).toUpperCase()}
                    </Avatar>
                    <span className="notranslate" translate="no">{e.name}</span>{e.inTraining ? ' 🎓' : ''}
                  </Stack>
                </TableCell>
                <TableCell>
                  <Chip size="small" label={posLabel(e.position)} color={posColor(e.position)} variant="outlined" />
                </TableCell>
                <TableCell onClick={(ev) => ev.stopPropagation()}>
                  <Select size="small" variant="standard" value={e.teamId ?? ''} displayEmpty
                    onChange={(ev) => changeTeam(e.id, ev.target.value)} inputProps={{ 'aria-label': `Team for ${e.name}` }} sx={{ minWidth: 90, fontSize: 13 }}>
                    <MenuItem value=""><em>{t('emp.noTeam')}</em></MenuItem>
                    {teams.map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
                  </Select>
                </TableCell>
                <TableCell>{e.zone || '-'}</TableCell>
                <TableCell>
                  {e.user ? <Chip size="small" color="success" label={e.user.email} /> : <Chip size="small" label={t('c.none')} />}
                </TableCell>
                <TableCell align="center"><ChannelDots emp={e} /></TableCell>
                <TableCell align="right">{e._count.assignments}</TableCell>
                <TableCell align="center">
                  <Tooltip title={t('emp.manageLeave')}>
                    <IconButton size="small" color="error" aria-label={t('emp.manageLeave')} onClick={(ev) => { ev.stopPropagation(); openLeave(e); }}>
                      <EventBusyIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </TableCell>
                <TableCell align="center">
                  <Stack direction="row" spacing={0.5} justifyContent="center">
                    <Tooltip title="View Details">
                      <IconButton size="small" aria-label="View details" onClick={(ev) => { ev.stopPropagation(); openDetail(e); }}>
                        <VisibilityIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Edit employee"><IconButton size="small" aria-label="Edit employee" onClick={(ev) => { ev.stopPropagation(); setError(''); setEditEmail(e.user?.email ?? ''); setEditLinkUserId(''); setEdit({ ...e }); }}><EditIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="Restore released agencies">
                      <IconButton size="small" color="secondary" aria-label="Restore released agencies" onClick={(ev) => { ev.stopPropagation(); openRestore(e); }}>
                        <SettingsBackupRestoreIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Reset agencies (return to pool)">
                      <IconButton size="small" color="info" aria-label="Reset agencies (return to pool)" onClick={(ev) => { ev.stopPropagation(); resetAgencies(e); }}>
                        <RestartAltIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={e.isActive ? 'Disable' : 'Enable'}>
                      <IconButton size="small" color={e.isActive ? 'warning' : 'success'} aria-label={e.isActive ? 'Disable employee' : 'Enable employee'} onClick={(ev) => { ev.stopPropagation(); toggleActive(e); }}>
                        {e.isActive ? <BlockIcon fontSize="small" /> : <CheckCircleIcon fontSize="small" />}
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete employee"><IconButton size="small" color="error" aria-label="Delete employee" onClick={(ev) => { ev.stopPropagation(); setError(''); setDeleteFor(e); }}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...deskPg.pager} />
      </Paper>
      )}

      {/* ---- Employee leave ---- */}
      <Dialog open={!!leaveEmp} onClose={() => setLeaveEmp(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          {t('emp.manageLeave')} — {leaveEmp?.name}
        </DialogTitle>
        <DialogContent>
          {leaveLoading && <LinearProgress sx={{ mb: 1 }} />}
          <Stack direction="row" alignItems="center" justifyContent="center" spacing={1} mb={1.5}>
            <Tooltip title="Previous month"><IconButton size="small" aria-label="Previous month" onClick={prevMonth}><ChevronLeftIcon /></IconButton></Tooltip>
            <Typography fontWeight={600}>{leaveMonth}</Typography>
            <Tooltip title="Next month"><IconButton size="small" aria-label="Next month" onClick={nextMonth}><ChevronRightIcon /></IconButton></Tooltip>
          </Stack>

          {/* Day headers */}
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5, mb: 0.5 }}>
            {DOW.map((d) => (
              <Typography key={d} variant="caption" fontWeight={700} textAlign="center" color="text.secondary">{d}</Typography>
            ))}
          </Box>

          {/* Calendar cells */}
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5 }}>
            {leaveCells.map((ds, i) => ds ? (
              <Box
                key={ds}
                role="button"
                tabIndex={0}
                aria-pressed={leaveDates.has(ds)}
                aria-label={`${ds}${leaveDates.has(ds) ? ' — day off' : ''}`}
                onClick={() => toggleLeave(ds)}
                onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleLeave(ds); } }}
                sx={{
                  height: 44, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center', borderRadius: 1,
                  border: 1, borderColor: leaveDates.has(ds) ? 'error.main' : 'divider',
                  bgcolor: leaveDates.has(ds) ? 'error.50' : 'background.paper',
                  cursor: 'pointer',
                  '&:hover': { bgcolor: leaveDates.has(ds) ? 'error.100' : 'action.hover' },
                }}
              >
                <Typography variant="body2" fontWeight={leaveDates.has(ds) ? 700 : 400}>
                  {Number(ds.slice(8))}
                </Typography>
                {leaveDates.has(ds) && (
                  <Typography variant="caption" sx={{ fontSize: 9, color: 'error.main', lineHeight: 1 }}>
                    {t('cal.holiday')}
                  </Typography>
                )}
              </Box>
            ) : <Box key={i} />)}
          </Box>

          <Typography variant="caption" color="text.secondary" sx={{ mt: 1.5, display: 'block' }}>
            {t('emp.leaveHint')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLeaveEmp(null)}>{t('common.close')}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Add employee ---- */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t('emp.addTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {error && <Alert severity="error">{error}</Alert>}
            <Stack direction="row" spacing={2}>
              <TextField label={t('emp.empCode')} placeholder="SALE-001" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required sx={{ flex: 1 }} />
              <TextField label={t('c.zone')} value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })} sx={{ flex: 1 }} />
            </Stack>
            <TextField label={t('d.fullName')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <Stack direction="row" spacing={2}>
              <TextField label={t('c.phone')} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} sx={{ flex: 1 }} />
              <TextField select label={t('c.position')} value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} sx={{ flex: 1 }}>
                {POSITIONS.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
            </Stack>
            <TextField label="LINE User ID" value={form.lineUserId} onChange={(e) => setForm({ ...form, lineUserId: e.target.value })} placeholder="Uxxxxxxxx..." />

            <Divider />
            <Typography variant="subtitle2" fontWeight={700}>Login Account</Typography>
            <ToggleButtonGroup
              value={form.linkMode}
              exclusive
              size="small"
              onChange={(_, v) => { if (v) setForm({ ...form, linkMode: v as LinkMode, userId: '', email: '', password: '' }); }}
              fullWidth
            >
              <ToggleButton value="none">No Account</ToggleButton>
              <ToggleButton value="existing">
                <LinkIcon fontSize="small" sx={{ mr: 0.5 }} />
                Link Existing User
              </ToggleButton>
              <ToggleButton value="new">Create New Account</ToggleButton>
            </ToggleButtonGroup>

            {form.linkMode === 'existing' && (
              <FormControl size="small" fullWidth>
                <InputLabel>User (No Staff Profile)</InputLabel>
                <Select
                  value={form.userId}
                  label="User (No Staff Profile)"
                  onChange={(e) => setForm({ ...form, userId: e.target.value })}
                >
                  <MenuItem value=""><em>— Select User —</em></MenuItem>
                  {users.filter((u) => !u.employee).map((u) => (
                    <MenuItem key={u.id} value={u.id}>
                      <span className="notranslate" translate="no">{u.name} &lt;{u.email}&gt;</span> [{u.role}]
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}

            {form.linkMode === 'new' && (
              <>
                <TextField label={t('usr.email')} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} size="small" />
                <TextField label={t('d.password')} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} size="small" helperText={t('d.minChars')} />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={create}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Employee Details Modal ---- */}
      <Dialog open={!!detailEmp} onClose={() => setDetailEmp(null)} fullWidth maxWidth="md">
        <DialogTitle>
          <Stack direction="row" alignItems="center" spacing={2}>
            <Avatar src={(detailEmp as any)?.user?.photoUrl || undefined} sx={{ width: 56, height: 56, bgcolor: 'primary.main' }}>
              {detailEmp?.name?.charAt(0)?.toUpperCase() ?? '?'}
            </Avatar>
            <Stack>
              <Typography variant="h6">{detailEmp?.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {detailEmp?.code} • {posLabel(detailEmp?.position)}
              </Typography>
            </Stack>
          </Stack>
        </DialogTitle>

        <DialogContent dividers>
          {detailLoading && <LinearProgress sx={{ mb: 2 }} />}

          {detailEmp && (
            <Stack spacing={3}>
              {/* ─── PERSONAL INFO ─── */}
              <Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <BadgeIcon fontSize="small" />
                  Personal Information
                </Typography>
                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>Personal Phone</Typography>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <PhoneIcon fontSize="small" color="action" />
                        <Typography>{detailEmp.personalPhone || detailEmp.phone || 'Not provided'}</Typography>
                      </Stack>
                    </Stack>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>Working Phone</Typography>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <PhoneIcon fontSize="small" color="action" />
                        <Typography>{detailEmp.workingPhone || '-'}</Typography>
                      </Stack>
                    </Stack>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>Working Email</Typography>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <EmailIcon fontSize="small" color="action" />
                        <Typography>{detailEmp.workingEmail || detailEmp.user?.email || '-'}</Typography>
                      </Stack>
                    </Stack>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>LINE ID</Typography>
                      <Typography>{detailEmp.lineId || detailEmp.lineUserId || '-'}</Typography>
                    </Stack>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>Age</Typography>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <CakeIcon fontSize="small" color="action" />
                        <Typography>{detailEmp.age ? `${detailEmp.age} years old` : '-'}</Typography>
                      </Stack>
                    </Stack>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>Join Date</Typography>
                      <Typography>{detailEmp.joinDate ? formatDate(detailEmp.joinDate) : '-'}</Typography>
                    </Stack>
                  </Grid>
                  <Grid item xs={12}>
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" fontWeight={600}>Home Address</Typography>
                      <Stack direction="row" alignItems="flex-start" spacing={1}>
                        <LocationOnIcon fontSize="small" color="action" sx={{ mt: 0.5 }} />
                        <Typography>{detailEmp.homeAddress || '-'}</Typography>
                      </Stack>
                    </Stack>
                  </Grid>
                </Grid>
              </Box>

              <Divider />

              {/* ─── INVENTORY ─── */}
              <Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <BadgeIcon fontSize="small" />
                  Company Equipment & Inventory
                </Typography>

                {detailEmp.inventory && detailEmp.inventory.length > 0 ? (
                  <Stack spacing={1.5}>
                    {detailEmp.inventory.map((item) => (
                      <Card key={item.id} variant="outlined">
                        <CardContent sx={{ pb: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
                            <Stack>
                              <Typography fontWeight={600}>{item.name}</Typography>
                              <Chip
                                size="small"
                                label={item.type.charAt(0).toUpperCase() + item.type.slice(1)}
                                variant="outlined"
                                sx={{ width: 'fit-content', mt: 0.5 }}
                              />
                            </Stack>
                            {item.deviceStatus && (
                              <Chip
                                size="small"
                                label={item.deviceStatus.charAt(0).toUpperCase() + item.deviceStatus.slice(1)}
                                color={item.deviceStatus === 'damaged' ? 'error' /* 'damaged' is not in status.ts yet */ : statusColor(item.deviceStatus)}
                                variant={item.deviceStatus === 'active' ? 'filled' : 'outlined'}
                              />
                            )}
                          </Stack>
                          <Grid container spacing={1}>
                            <Grid item xs={6}>
                              <Typography variant="caption" color="text.secondary">Quantity</Typography>
                              <Typography variant="body2">{item.quantity}</Typography>
                            </Grid>
                            <Grid item xs={6}>
                              <Typography variant="caption" color="text.secondary">Value</Typography>
                              <Typography variant="body2">{formatMoney(item.value)}</Typography>
                            </Grid>
                            {item.deviceSerial && (
                              <Grid item xs={6}>
                                <Typography variant="caption" color="text.secondary">Serial</Typography>
                                <Typography variant="body2">{item.deviceSerial}</Typography>
                              </Grid>
                            )}
                            {item.deviceModel && (
                              <Grid item xs={6}>
                                <Typography variant="caption" color="text.secondary">Model</Typography>
                                <Typography variant="body2">{item.deviceModel}</Typography>
                              </Grid>
                            )}
                            <Grid item xs={12}>
                              <Typography variant="caption" color="text.secondary">Assigned</Typography>
                              <Typography variant="body2">{formatDate(item.dateAssigned)}</Typography>
                            </Grid>
                          </Grid>
                        </CardContent>
                      </Card>
                    ))}

                    <Card variant="outlined" sx={{ bgcolor: 'info.50' }}>
                      <CardContent>
                        <Stack direction="row" justifyContent="space-between">
                          <Typography fontWeight={600}>Total Inventory Value</Typography>
                          <Typography fontWeight={700} color="primary">
                            {formatMoney(detailEmp.inventory.reduce((sum, i) => sum + i.value, 0))}
                          </Typography>
                        </Stack>
                      </CardContent>
                    </Card>
                  </Stack>
                ) : (
                  <Typography color="text.secondary" sx={{ fontStyle: 'italic' }}>No inventory assigned</Typography>
                )}
              </Box>

              <Divider />

              {/* ─── BEHAVIOR METRICS ─── */}
              <Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <BadgeIcon fontSize="small" />
                  Behavior & Performance
                </Typography>

                {detailEmp.behavior ? (
                  <Grid container spacing={2}>
                    <Grid item xs={6} sm={3}>
                      <Card variant="outlined">
                        <CardContent sx={{ textAlign: 'center', pb: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack alignItems="center" spacing={0.5}>
                            <WarningIcon sx={{ color: 'warning.main', fontSize: 24 }} />
                            <Typography variant="h5" fontWeight={700}>{detailEmp.behavior.warningCount}</Typography>
                            <Typography variant="caption" color="text.secondary">Warnings</Typography>
                          </Stack>
                        </CardContent>
                      </Card>
                    </Grid>
                    <Grid item xs={6} sm={3}>
                      <Card variant="outlined">
                        <CardContent sx={{ textAlign: 'center', pb: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack alignItems="center" spacing={0.5}>
                            <TimerIcon sx={{ color: 'error.main', fontSize: 24 }} />
                            <Typography variant="h5" fontWeight={700}>{detailEmp.behavior.lateArrivalCount}</Typography>
                            <Typography variant="caption" color="text.secondary">Late Arrivals</Typography>
                          </Stack>
                        </CardContent>
                      </Card>
                    </Grid>
                    <Grid item xs={6} sm={3}>
                      <Card variant="outlined">
                        <CardContent sx={{ textAlign: 'center', pb: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack alignItems="center" spacing={0.5}>
                            <AssignmentLateIcon sx={{ color: 'error.main', fontSize: 24 }} />
                            <Typography variant="h5" fontWeight={700}>{detailEmp.behavior.absenceCount}</Typography>
                            <Typography variant="caption" color="text.secondary">Absences</Typography>
                          </Stack>
                        </CardContent>
                      </Card>
                    </Grid>
                    <Grid item xs={6} sm={3}>
                      <Card variant="outlined">
                        <CardContent sx={{ textAlign: 'center', pb: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack alignItems="center" spacing={0.5}>
                            <ThumbUpIcon sx={{ color: 'success.main', fontSize: 24 }} />
                            <Typography variant="h5" fontWeight={700}>{detailEmp.behavior.commendationCount}</Typography>
                            <Typography variant="caption" color="text.secondary">Commendations</Typography>
                          </Stack>
                        </CardContent>
                      </Card>
                    </Grid>
                  </Grid>
                ) : (
                  <Typography color="text.secondary" sx={{ fontStyle: 'italic' }}>No behavior data available</Typography>
                )}
              </Box>
            </Stack>
          )}
        </DialogContent>

        <DialogActions>
          <Button onClick={() => setDetailEmp(null)}>{t('common.close')}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Edit employee ---- */}
      <Dialog open={!!edit} onClose={guardEdit(() => setEdit(null))} fullWidth maxWidth="sm">
        <DialogTitle>{t('emp.editTitle')}: {edit?.code}</DialogTitle>
        <DialogContent>
          {edit && (
            <Stack spacing={2} mt={1}>
              {error && <Alert severity="error">{error}</Alert>}
              <Stack direction="row" spacing={2}>
                <TextField label={t('emp.empCode')} placeholder="SALE-001" value={edit.code ?? ''} onChange={(e) => setEdit({ ...edit, code: e.target.value })} sx={{ flex: 1 }} />
                <TextField label={t('d.fullName')} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} sx={{ flex: 2 }} />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField label={t('c.phone')} value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} sx={{ flex: 1 }} />
                <TextField label={t('c.zone')} value={edit.zone ?? ''} onChange={(e) => setEdit({ ...edit, zone: e.target.value })} sx={{ flex: 1 }} />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField select label={t('c.position')} value={edit.position ?? 'sales'} onChange={(e) => setEdit({ ...edit, position: e.target.value })} sx={{ flex: 1 }}>
                  {POSITIONS.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
                </TextField>
                <TextField select label={t('c.team')} value={edit.teamId ?? ''} onChange={(e) => setEdit({ ...edit, teamId: e.target.value })} sx={{ flex: 1 }}>
                  <MenuItem value="">{t('emp.noTeam')}</MenuItem>
                  {teams.map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField label="LINE User ID" value={edit.lineUserId ?? ''} onChange={(e) => setEdit({ ...edit, lineUserId: e.target.value })} placeholder="Uxxxxxxxx..." />
              {edit.user ? (
                <TextField
                  label={t('emp.emailEdit')}
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                />
              ) : (
                <Box sx={{ p: 1.5, border: '1px dashed', borderColor: 'divider', borderRadius: 1 }}>
                  <Stack direction="row" alignItems="center" gap={1} mb={1}>
                    <LinkIcon fontSize="small" color="action" />
                    <Typography variant="subtitle2">Link to Existing User</Typography>
                  </Stack>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Select User (No Staff Profile)</InputLabel>
                    <Select
                      value={editLinkUserId}
                      label="Select User (No Staff Profile)"
                      onChange={(e) => setEditLinkUserId(e.target.value)}
                    >
                      <MenuItem value=""><em>— No Link —</em></MenuItem>
                      {users.filter((u) => !u.employee).map((u) => (
                        <MenuItem key={u.id} value={u.id}>
                          {u.name} &lt;{u.email}&gt; [{u.role}]
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Box>
              )}
              <Stack direction="row" spacing={2}>
                <FormControlLabel control={<Checkbox checked={!!edit.inTraining} onChange={(e) => setEdit({ ...edit, inTraining: e.target.checked })} />} label={t('emp.training2')} />
                <FormControlLabel control={<Checkbox checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />} label={t('emp.activeUse')} />
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={guardEdit(() => setEdit(null))}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveEdit} disabled={saving}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Manage teams (create/delete) ---- */}
      <Dialog open={teamDlgOpen} onClose={() => setTeamDlgOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Manage Teams</DialogTitle>
        <DialogContent dividers>
          {error && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError('')}>{error}</Alert>}
          <Typography variant="caption" color="text.secondary">Create new team</Typography>
          <Stack direction="row" spacing={1} mt={0.5} mb={2}>
            <TextField size="small" label="Team name" value={newTeamName} onChange={(e) => setNewTeamName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createTeam()} sx={{ flex: 1 }} />
            <TextField size="small" label="Zone (optional)" value={newTeamZone} onChange={(e) => setNewTeamZone(e.target.value)} sx={{ width: 110 }} />
            <Button variant="contained" onClick={createTeam} disabled={!newTeamName.trim()}>Add</Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">Existing teams ({teams.length})</Typography>
          <Stack mt={0.5} spacing={0.5}>
            {teams.length === 0 && <Typography variant="body2" color="text.disabled">No teams yet</Typography>}
            {teams.map((tm) => (
              <Stack key={tm.id} direction="row" alignItems="center" spacing={1} sx={{ p: 0.5, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                <Typography variant="body2" sx={{ minWidth: 70 }}>{tm.name}</Typography>
                <Select size="small" variant="standard" displayEmpty value={tm.leaderId ?? ''} inputProps={{ 'aria-label': `Leader of ${tm.name}` }} sx={{ flex: 1, fontSize: 12 }}
                  onChange={(e) => setLeader(tm.id, e.target.value)}>
                  <MenuItem value=""><em>— No leader —</em></MenuItem>
                  {rows.filter((r) => ['closer', 'manager', 'agency_support_manager', 'businessman'].includes(r.position ?? '') || r.teamId === tm.id).map((r) => (
                    <MenuItem key={r.id} value={r.id}>{r.name}{r.position === 'closer' ? ' (closer)' : ''}</MenuItem>
                  ))}
                </Select>
                <Tooltip title={`Delete team ${tm.name}`}>
                  <IconButton size="small" color="error" aria-label={`Delete team ${tm.name}`} onClick={() => deleteTeam(tm.id)}><DeleteOutlineIcon fontSize="small" /></IconButton>
                </Tooltip>
              </Stack>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" mt={1} display="block">
            * Change each person's team directly in the table (Team column) · Deleting a team leaves its members with no team
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTeamDlgOpen(false)}>{t('common.close')}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Delete Confirmation ---- */}
      <Dialog open={!!deleteFor} onClose={() => setDeleteFor(null)} maxWidth="xs">
        <DialogTitle color="error">Delete Employee</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
          <Typography>
            Delete <strong>{deleteFor?.name}</strong> ({deleteFor?.code})?
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            Permanently deletes the employee along with related work data — cannot be undone. To keep the history, use the Disable button instead.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" color="error" onClick={deleteEmployee} disabled={saving}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
      <AddEmployeeDialog
        open={addEmployeeOpen}
        onClose={() => setAddEmployeeOpen(false)}
        onSaved={() => { setAddEmployeeOpen(false); load(); }}
      />

      {/* ---- Restore released agencies ---- */}
      <Dialog open={!!restoreFor} onClose={() => (restoreBusy ? null : setRestoreFor(null))} fullWidth maxWidth="sm">
        <DialogTitle>
          Restore agencies — <span className="notranslate" translate="no">{restoreFor?.name}</span> ({restoreFor?.code})
        </DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          {restoreLoading && <LinearProgress sx={{ mb: 2 }} />}
          {!restoreLoading && !error && released.length === 0 && (
            <Typography color="text.secondary" sx={{ py: 2 }}>
              No released agencies to restore.
            </Typography>
          )}
          {!restoreLoading && released.length > 0 && (
            <>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
                {suggestedCount > 0
                  ? `${suggestedCount} agenc${suggestedCount === 1 ? 'y' : 'ies'} reconstructed from assign history as this person's real book (pre-selected). "${released.length}" total released rows exist — most are stale historical records, so toggle "All" only if you know what you're looking for.`
                  : `No book could be reconstructed from assign history (agencies may have been auto-assigned). ${released.length} released rows exist — search and pick the correct ones manually.`}
                {' '}Agencies now assigned to someone else are locked to avoid a double-assignment.
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
                <ToggleButtonGroup size="small" exclusive value={restoreSuggestedOnly ? 'suggested' : 'all'}
                  onChange={(_, v) => { if (v) setRestoreSuggestedOnly(v === 'suggested'); }}>
                  <ToggleButton value="suggested" disabled={suggestedCount === 0}>Suggested ({suggestedCount})</ToggleButton>
                  <ToggleButton value="all">All ({released.length})</ToggleButton>
                </ToggleButtonGroup>
                <TextField size="small" placeholder="Search agency…" value={restoreSearch}
                  onChange={(ev) => setRestoreSearch(ev.target.value)} sx={{ flex: 1, minWidth: 140 }} />
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
                Showing {restoreVisible.length} · Selected {restoreSel.size}
              </Typography>
              <Stack divider={<Divider flexItem />} sx={{ maxHeight: 360, overflowY: 'auto' }}>
                {restoreVisible.map((r) => (
                  <FormControlLabel
                    key={r.agencyId}
                    sx={{ py: 0.25, m: 0 }}
                    control={
                      <Checkbox
                        size="small"
                        disabled={r.conflict}
                        checked={restoreSel.has(r.agencyId)}
                        onChange={(ev) => {
                          setRestoreSel((prev) => {
                            const next = new Set(prev);
                            if (ev.target.checked) next.add(r.agencyId); else next.delete(r.agencyId);
                            return next;
                          });
                        }}
                      />
                    }
                    label={
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                        <span className="notranslate" translate="no">
                          {r.agencyName ?? r.agencyId}{r.agencyCode ? ` (${r.agencyCode})` : ''}
                        </span>
                        {r.conflict && (
                          <Chip size="small" color="warning" variant="outlined"
                            label={`Assigned to ${r.conflictWith?.name ?? 'someone else'}`} />
                        )}
                      </Stack>
                    }
                  />
                ))}
              </Stack>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRestoreFor(null)} disabled={restoreBusy}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={doRestore} disabled={restoreBusy || restoreSel.size === 0}>
            Restore {restoreSel.size > 0 ? `(${restoreSel.size})` : ''}
          </Button>
        </DialogActions>
      </Dialog>

    </Box>
  );
}
