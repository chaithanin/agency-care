import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Typography,
  Card,
  CardActionArea,
  CardContent,
  Stack,
  Chip,
  TextField,
  LinearProgress,
  ToggleButton,
  ToggleButtonGroup,
  Paper,
  Alert,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  MenuItem,
  IconButton,
  Grid,
  Divider,
} from '@mui/material';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import { officeVisitsApi, OfficeVisit, purposeEmoji, purposeLabel } from '../api/officeVisits';
import { useAuth } from '../auth/AuthContext';
import { toast } from '../components/toast';

interface Plan {
  id: string;
  status: string;
  agency: { code: string; name: string; zone?: string };
  checkin?: { id: string } | null;
}

const todayStr = () => new Date().toISOString().slice(0, 10);

export default function MyVisitsPage() {
  const { t } = useT();
  const [searchParams, setSearchParams] = useSearchParams();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [date, setDate] = useState(todayStr());
  const [period, setPeriod] = useState<'day' | 'month'>(() => {
    const param = searchParams.get('period');
    return (param === 'month' ? 'month' : 'day') as 'day' | 'month';
  });
  const [holidays, setHolidays] = useState<string[]>([]);
  const nav = useNavigate();

  // Office Visit (Walk-in / Customer Visit Check-in)
  const { user } = useAuth();
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [officeVisits, setOfficeVisits] = useState<OfficeVisit[] | null>(null);
  const [detail, setDetail] = useState<OfficeVisit | null>(null);

  // Sales input the Result / follow-up of an assigned office visit
  const REPORT_STATUS_OPTS = ['', 'holding', 'reservation', 'open', 'first_follow_up', 'second_follow_up', 'third_follow_up', 'fourth_follow_up', 'missed', 'completed', 'cancelled'];
  const [rf, setRf] = useState({ result: '', nextAction: '', nextVisitDate: '', reportStatus: '' });
  const [savingRes, setSavingRes] = useState(false);
  useEffect(() => {
    if (!detail) return;
    setRf({
      result: detail.result ?? '',
      nextAction: detail.nextAction ?? '',
      nextVisitDate: detail.nextVisitDate ? new Date(detail.nextVisitDate).toISOString().slice(0, 16) : '',
      reportStatus: (detail as { reportStatus?: string }).reportStatus ?? '',
    });
  }, [detail]);
  const saveResult = async () => {
    if (!detail) return;
    setSavingRes(true);
    try {
      await officeVisitsApi.update(detail.id, {
        result: rf.result.trim() || undefined,
        nextAction: rf.nextAction.trim() || undefined,
        nextVisitDate: rf.nextVisitDate || undefined,
        reportStatus: rf.reportStatus || undefined,
        status: 'completed',
      } as never);
      toast.success('Result saved — visit completed');
      setDetail(null);
      fetchOfficeVisits();
    } catch { toast.error('Failed to save the result'); } finally { setSavingRes(false); }
  };
  const canEditResult = !!detail && (detail.saleId === user?.id || detail.createdById === user?.id || user?.activeRole !== 'sales');

  const fetchOfficeVisits = useCallback(() => {
    const params: Record<string, string> = period === 'day'
      ? { from: date, to: date }
      : (() => {
          const now = new Date();
          return {
            from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10),
            to: new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10),
          };
        })();
    officeVisitsApi.list(params).then(setOfficeVisits).catch(() => setOfficeVisits([]));
  }, [date, period]);

  useEffect(() => { setOfficeVisits(null); fetchOfficeVisits(); }, [fetchOfficeVisits]);

  // Quota: 3 site visits per day (except holidays)
  const DAILY_QUOTA = 3;
  const isHoliday = holidays.includes(date);
  const completedVisits = plans?.filter(p => p.status === 'done').length ?? 0;
  const quotaMet = completedVisits >= DAILY_QUOTA;
  const quotaPercentage = Math.min(100, (completedVisits / DAILY_QUOTA) * 100);

  useEffect(() => {
    // Load holidays
    api.get('/scheduling/company-holidays').then((r) => {
      setHolidays(r.data.holidays || []);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setPlans(null);
    if (period === 'day') {
      api.get('/visits/plans', { params: { date } }).then((r) => setPlans(r.data));
    } else {
      // Get first and last day of current month
      const now = new Date();
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
      api.get('/visits/plans', { params: { from: firstDay, to: lastDay } }).then((r) => setPlans(r.data));
    }
  }, [date, period]);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>
          Activity Plan
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <ToggleButtonGroup
            size="small"
            value={period}
            onChange={(_, v) => {
              if (v) {
                setPeriod(v);
                setSearchParams({ period: v });
              }
            }}
          >
            <ToggleButton value="day">Day</ToggleButton>
            <ToggleButton value="month">Month</ToggleButton>
          </ToggleButtonGroup>
          {period === 'day' && (
            <TextField
              type="date"
              size="small"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          )}
          <Button
            variant="contained"
            color="secondary"
            size="small"
            startIcon={<AddBusinessRoundedIcon />}
            onClick={() => setWalkInOpen(true)}
          >
            Walk-in
          </Button>
          <ExportPdfButton
            tableId="my-visits-table"
            filename="my-visits"
            title="My Visits"
            size="small"
            variant="outlined"
          />
        </Stack>
      </Stack>

      {/* Daily Quota Card */}
      {period === 'day' && (
        <Paper sx={{ p: 2.5, mb: 2, bgcolor: quotaMet ? 'success.50' : 'info.50', borderLeft: `4px solid ${quotaMet ? '#22C55E' : '#3B82F6'}` }}>
          <Stack spacing={1.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Box>
                <Typography variant="subtitle2" fontWeight={600} color={quotaMet ? 'success.main' : 'info.main'}>
                  {isHoliday ? '🏖️ Holiday - No Quota' : '📊 Daily Site Visit Quota'}
                </Typography>
                {!isHoliday && (
                  <Typography variant="body2" color="text.secondary">
                    Target: {DAILY_QUOTA} site visits per day
                  </Typography>
                )}
              </Box>
              {!isHoliday && (
                <Chip
                  label={`${completedVisits}/${DAILY_QUOTA}`}
                  color={quotaMet ? 'success' : 'default'}
                  variant="outlined"
                  sx={{ fontSize: 14, fontWeight: 600 }}
                />
              )}
            </Stack>
            {!isHoliday && (
              <>
                <LinearProgress
                  variant="determinate"
                  value={quotaPercentage}
                  sx={{
                    height: 8,
                    borderRadius: 4,
                    bgcolor: 'rgba(0,0,0,0.1)',
                    '& .MuiLinearProgress-bar': {
                      borderRadius: 4,
                      bgcolor: quotaMet ? '#22C55E' : '#3B82F6',
                    },
                  }}
                />
                {quotaMet && (
                  <Alert severity="success" sx={{ py: 0.5 }} icon={false}>
                    <Typography variant="body2" fontWeight={600}>
                      ✅ Quota completed! {completedVisits} of {DAILY_QUOTA} site visits done
                    </Typography>
                  </Alert>
                )}
              </>
            )}
          </Stack>
        </Paper>
      )}

      {plans === null && <LinearProgress />}
      {/* ── Activity Plan — รวม Site Visit + Office Visit เป็น list เดียว ── */}
      {(() => {
        const acts = [
          ...(plans ?? []).map((p) => ({ kind: 'site' as const, id: p.id, done: p.status === 'done', plan: p, at: 0 })),
          ...(officeVisits ?? []).map((o) => ({ kind: 'office' as const, id: o.id, done: o.status === 'completed', office: o, at: new Date(o.visitAt).getTime() })),
        ].sort((a, b) => (Number(a.done) - Number(b.done)) || (b.at - a.at));
        const loading = plans === null || officeVisits === null;
        if (loading) return <LinearProgress />;
        if (acts.length === 0) {
          return (
            <Typography color="text.secondary" textAlign="center" mt={4}>
              {isHoliday ? '🏖️ Today is a holiday' : 'No activities — press Walk-in to log a customer, or wait for assigned site visits'}
            </Typography>
          );
        }
        return (
          <Stack id="my-visits-table" spacing={1.5}>
            {acts.map((a) => a.kind === 'site' ? (
              <Card key={`s-${a.id}`} variant="outlined">
                <CardActionArea onClick={() => nav(`/visits/${a.id}`)}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                      <Box>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Chip size="small" label="🚗 Site Visit" color="info" variant="outlined" />
                          <Typography variant="h6" fontWeight={700}>{a.plan.agency.name}</Typography>
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                          {a.plan.agency.code}{a.plan.agency.zone ? ` · ${a.plan.agency.zone}` : ''}
                        </Typography>
                      </Box>
                      {a.done
                        ? <Chip icon={<CheckCircleIcon />} color="success" label={t('c.done')} />
                        : <Chip icon={<LocationOnIcon />} color="warning" label={t('mv.pending')} />}
                    </Stack>
                  </CardContent>
                </CardActionArea>
              </Card>
            ) : (
              <Card key={`o-${a.id}`} variant="outlined">
                <CardActionArea onClick={() => setDetail(a.office)}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                      <Box>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Chip size="small" label="🏢 Office Visit" color="secondary" variant="outlined" />
                          <Typography variant="subtitle1" fontWeight={700}>
                            {purposeEmoji(a.office.purpose)} {a.office.customerName}
                          </Typography>
                          <Chip size="small" label={purposeLabel(a.office.purpose)} variant="outlined" />
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                          {new Date(a.office.visitAt).toLocaleString('th-TH', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          {a.office.agencyName ? ` · ${a.office.agencyName}` : ''}
                          {a.office.saleName ? ` · ${a.office.saleName}` : ''}
                        </Typography>
                        {a.office.note && (
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }} noWrap>{a.office.note}</Typography>
                        )}
                      </Box>
                      <Stack alignItems="flex-end" spacing={0.5}>
                        {(a.office.photoCount ?? a.office.photos?.length ?? 0) > 0 && (
                          <Chip size="small" icon={<PhotoCameraRoundedIcon />} label={a.office.photoCount ?? a.office.photos.length} variant="outlined" />
                        )}
                        <Chip size="small" color={a.done ? 'success' : 'warning'} label={a.done ? 'Completed' : 'Checked In'} />
                      </Stack>
                    </Stack>
                  </CardContent>
                </CardActionArea>
              </Card>
            ))}
          </Stack>
        );
      })()}

      <OfficeVisitDialog open={walkInOpen} onClose={() => setWalkInOpen(false)} onSaved={fetchOfficeVisits} />

      {/* Detail */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="sm" fullWidth>
        {detail && (
          <>
            <DialogTitle sx={{ pr: 6 }}>
              {purposeEmoji(detail.purpose)} {detail.customerName}
              <IconButton onClick={() => setDetail(null)} sx={{ position: 'absolute', right: 8, top: 8 }}>
                <CloseRoundedIcon />
              </IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={1.2}>
                <Row label="Number" value={detail.visitNo} />
                <Row label="Type" value={purposeLabel(detail.purpose)} />
                <Row label="Time" value={new Date(detail.visitAt).toLocaleString('th-TH')} />
                {detail.customerPhone && <Row label="Phone" value={detail.customerPhone} />}
                {detail.agencyName && <Row label="Agency" value={detail.agencyName} />}
                {detail.saleName && <Row label="Sales" value={detail.saleName} />}
                <Row label="Location" value={detail.location} />
                {detail.note && <Row label="Purpose of visit" value={detail.note} />}
                <Row label="Recorded by" value={detail.createdByName ?? '-'} />
                <Row label="Status" value={detail.status === 'completed' ? 'Completed' : 'Checked In'} />

                <Divider textAlign="left"><Typography variant="caption" color="text.secondary">📝 Result / Follow-up</Typography></Divider>
                {canEditResult ? (
                  <Stack spacing={1.5}>
                    <TextField size="small" fullWidth multiline minRows={2} label="Result" value={rf.result}
                      onChange={(e) => setRf((f) => ({ ...f, result: e.target.value }))} placeholder="What was the outcome of this visit?" />
                    <TextField size="small" fullWidth label="Next action" value={rf.nextAction}
                      onChange={(e) => setRf((f) => ({ ...f, nextAction: e.target.value }))} placeholder="e.g. Send quotation, follow up by phone" />
                    <TextField size="small" fullWidth type="datetime-local" label="Next appointment (date & time)"
                      InputLabelProps={{ shrink: true }} value={rf.nextVisitDate}
                      onChange={(e) => setRf((f) => ({ ...f, nextVisitDate: e.target.value }))} />
                    <TextField size="small" select fullWidth label="Follow-up status" value={rf.reportStatus}
                      onChange={(e) => setRf((f) => ({ ...f, reportStatus: e.target.value }))}>
                      {REPORT_STATUS_OPTS.map((s) => <MenuItem key={s} value={s}>{s ? s.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) : '—'}</MenuItem>)}
                    </TextField>
                  </Stack>
                ) : (
                  <>
                    {detail.result && <Row label="Result" value={detail.result} />}
                    {detail.nextAction && <Row label="Next action" value={detail.nextAction} />}
                    {detail.nextVisitDate && <Row label="Next appointment" value={new Date(detail.nextVisitDate).toLocaleString('th-TH')} />}
                    {!detail.result && !detail.nextAction && <Typography variant="body2" color="text.secondary">No result recorded yet.</Typography>}
                  </>
                )}
                {detail.photos?.length > 0 && (
                  <>
                    <Divider />
                    <Typography variant="subtitle2">Photos ({detail.photos.length})</Typography>
                    <Grid container spacing={1}>
                      {detail.photos.map((ph, i) => (
                        <Grid item xs={6} sm={4} key={i}>
                          <Box
                            component="a" href={ph.url} target="_blank" rel="noreferrer"
                            sx={{ display: 'block', position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}
                          >
                            <Box component="img" src={ph.url} alt={ph.name}
                              sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                          </Box>
                        </Grid>
                      ))}
                    </Grid>
                  </>
                )}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDetail(null)}>Close</Button>
              {canEditResult && (
                <Button variant="contained" onClick={saveResult} disabled={savingRes}>
                  {savingRes ? 'Saving…' : 'Save Result'}
                </Button>
              )}
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" spacing={2}>
      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 110 }}>{label}</Typography>
      <Typography variant="body2" fontWeight={500} sx={{ flex: 1 }}>{value}</Typography>
    </Stack>
  );
}
