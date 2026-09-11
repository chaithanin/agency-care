import { useEffect, useState } from 'react';
import {
  Box,
  Typography,
  Paper,
  Stack,
  Chip,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
  Grid,
  Alert,
  TextField,
  Autocomplete,
} from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import { officeVisitsApi, OfficeVisit, purposeLabel } from '../api/officeVisits';
import { useAuth } from '../auth/AuthContext';

interface UserOpt { id: string; name: string }

interface Visit {
  visitPlanId: string;
  planDate: string | null;
  agencyName: string;
  zone?: string | null;
  phone?: string | null;
  status: string;
  checkedIn: boolean;
  checkedOut: boolean;
  workflowTemplate?: string | null;
}
interface OfficeVisitTask {
  id: string;
  customerName: string;
  purpose: string;
  visitAt: string;
  agencyName?: string | null;
  status: string;
}
interface MyDay {
  employee: { name: string; position: string };
  from: string;
  to: string;
  inOffice: boolean;
  visits: Visit[];
  officeVisits: OfficeVisitTask[];
  month: { assigned: number; visitTarget: number; visitDone: number; newAgencyTarget: number };
  error?: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dayShift = (n: number) => iso(new Date(Date.now() + n * 86400000));

function Stat({ label, value, target, onClick }: { label: string; value: number; target?: number; onClick?: () => void }) {
  return (
    <Paper sx={{ p: 1.5, textAlign: 'center', cursor: onClick ? 'pointer' : 'default', '&:hover': onClick ? { bgcolor: 'action.hover' } : {} }} onClick={onClick}>
      <Typography variant="h5" fontWeight={700}>
        {value}
        {target != null && <Typography component="span" variant="body2" color="text.secondary">/{target}</Typography>}
      </Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Paper>
  );
}

export default function MyDayPage() {
  const { t } = useT();
  const { user } = useAuth();
  const isManager = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  const [from, setFrom] = useState(dayShift(0)); // default: today
  const [to, setTo] = useState(dayShift(0));     // default: today
  const [saleId, setSaleId] = useState<UserOpt | null>(null); // manager-only: view a staff member's day
  const [userOpts, setUserOpts] = useState<UserOpt[]>([]);
  const [data, setData] = useState<MyDay | null>(null);
  const [editVisit, setEditVisit] = useState<OfficeVisit | null>(null);
  const nav = useNavigate();

  useEffect(() => {
    if (!isManager) return;
    api.get<UserOpt[] | { users: UserOpt[] }>('/users?limit=200&active=true')
      .then((r) => { const d = r.data as any; setUserOpts(Array.isArray(d) ? d : d?.users ?? []); })
      .catch(() => {});
  }, [isManager]);

  const load = () => api.get('/scheduling/my-day', { params: { from, to, ...(saleId ? { saleId: saleId.id } : {}) } }).then((r) => setData(r.data));
  useEffect(() => {
    setData(null);
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, saleId]);

  const openOfficeVisit = async (id: string) => {
    try { setEditVisit(await officeVisitsApi.get(id)); } catch { /* ignore */ }
  };

  if (!data) return <LinearProgress />;
  if (data.error) return <Typography color="error">{data.error}</Typography>;

  // #my-day-labels — a COMPLETED visit is labelled by its workflow: Call / Text (call_appointment)
  // → "Called"; every other completed workflow (Visit Agency / routine_visit + the rest) → "Visited".
  // Non-completed states are unchanged: checked-out-not-done → "Done", checked-in → "On site",
  // otherwise → "Pending".
  // A cancelled / rescheduled / postponed plan must show its real state, not fall through to "Pending".
  const visitStatus = (v: Visit) =>
    v.status === 'done'
      ? { c: 'success' as const, l: v.workflowTemplate === 'call_appointment' ? t('my.calledSt') : t('my.visitedSt') }
      : v.status === 'cancelled' ? { c: 'default' as const, l: 'Cancelled' }
        : v.status === 'rescheduled' ? { c: 'warning' as const, l: 'Rescheduled' }
          : v.status === 'postponed' ? { c: 'warning' as const, l: 'Postponed' }
            : v.checkedOut ? { c: 'success' as const, l: t('my.checkedOut') }
              : v.checkedIn ? { c: 'info' as const, l: t('my.atSite') }
                : { c: 'default' as const, l: t('my.waiting') };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h5" fontWeight={700}>{t('page.myDay')}</Typography>
          <Typography variant="caption" color="text.secondary">
            {data.employee.name} · {data.employee.position === 'closer' ? 'Closer' : 'Sales'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          {isManager && (
            <Autocomplete
              options={userOpts}
              value={saleId}
              onChange={(_, v) => setSaleId(v)}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              sx={{ minWidth: 200 }}
              renderInput={(p) => <TextField {...p} size="small" label="View salesperson" placeholder="Me" />}
            />
          )}
          <TextField type="date" size="small" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField type="date" size="small" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        </Stack>
      </Stack>

      <Grid container spacing={1.5} mb={2}>
        <Grid item xs={4}><Stat label={t('my.visitMonth')} value={data.month.visitDone} target={data.month.visitTarget} onClick={() => { const n = new Date(); const f = iso(new Date(n.getFullYear(), n.getMonth(), 1)); const to = iso(new Date(n.getFullYear(), n.getMonth() + 1, 0)); nav(`/my-visits?from=${f}&to=${to}`); }} /></Grid>
        <Grid item xs={4}><Stat label={t('my.agencyDuty')} value={data.month.assigned} onClick={() => nav('/agencies')} /></Grid>
        <Grid item xs={4}><Stat label={t('my.newTarget')} value={data.month.newAgencyTarget} onClick={() => nav('/agencies')} /></Grid>
      </Grid>

      {data.inOffice && (
        <Alert severity="info" sx={{ mb: 2 }}>{t('my.office')}</Alert>
      )}

      <Paper id="my-day-table">
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, pb: 1 }} gap={1}>
          <Typography variant="subtitle1" fontWeight={700}>
            Routine Visit and Call Reports ({data.visits.length}) — {t('my.tapCheckin')}
          </Typography>
          <ExportPdfButton tableId="my-day-table" filename="my-day" title="My Day" size="small" />
        </Stack>
        {data.visits.length === 0 ? (
          <Typography sx={{ p: 2, color: 'text.secondary' }}>
            {t('my.noAppt')}
          </Typography>
        ) : (
          <List>
            {data.visits.map((v) => {
              const st = visitStatus(v);
              return (
                <ListItemButton key={v.visitPlanId} divider onClick={() => nav(`/visits/${v.visitPlanId}`)}>
                  <ListItemText
                    primary={<span><b>{v.planDate ? new Date(v.planDate).toLocaleDateString('en-GB') : ''}</b> &nbsp; {v.agencyName}</span>}
                    secondary={[v.zone, v.phone].filter(Boolean).join(' · ') || undefined}
                  />
                  <Chip size="small" color={st.c} label={st.l} sx={{ mr: 1 }} />
                  <ChevronRightIcon color="action" />
                </ListItemButton>
              );
            })}
          </List>
        )}
      </Paper>

      {/* Office Visit Reports — visits assigned to me awaiting my report; click to open the Office Visit form pre-filled */}
      <Paper sx={{ mt: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ p: 2, pb: 1 }}>
          Office Visit Reports ({data.officeVisits.length}) — tap to complete or review your report
        </Typography>
        {data.officeVisits.length === 0 ? (
          <Typography sx={{ p: 2, color: 'text.secondary' }}>No office visit reports.</Typography>
        ) : (
          <List>
            {data.officeVisits.map((o) => {
              const done = o.status === 'completed';
              return (
                <ListItemButton key={o.id} divider onClick={() => openOfficeVisit(o.id)}>
                  <ListItemText
                    primary={<span><b>{new Date(o.visitAt).toLocaleDateString('en-GB')}</b> &nbsp; {o.customerName}</span>}
                    secondary={[o.agencyName, purposeLabel(o.purpose)].filter(Boolean).join(' · ') || undefined}
                  />
                  <Chip size="small" color={done ? 'success' : 'warning'} label={done ? '✓ Completed' : 'Report pending'} sx={{ mr: 1 }} />
                  <ChevronRightIcon color="action" />
                </ListItemButton>
              );
            })}
          </List>
        )}
      </Paper>

      {editVisit && (
        <OfficeVisitDialog
          open
          editFor={editVisit}
          onClose={() => setEditVisit(null)}
          onSaved={() => { setEditVisit(null); load(); }}
        />
      )}
    </Box>
  );
}
