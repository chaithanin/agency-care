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
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [officeVisits, setOfficeVisits] = useState<OfficeVisit[] | null>(null);
  const [detail, setDetail] = useState<OfficeVisit | null>(null);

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
          {t('mv.title')}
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
      {plans?.length === 0 && (
        <Typography color="text.secondary" textAlign="center" mt={4}>
          {isHoliday ? '🏖️ Today is a holiday' : t('mv.noJobs')}
        </Typography>
      )}

      <Stack id="my-visits-table" spacing={1.5}>
        {plans?.map((p) => (
          <Card key={p.id} variant="outlined">
            <CardActionArea onClick={() => nav(`/visits/${p.id}`)}>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Box>
                    <Typography variant="h6" fontWeight={700}>
                      {p.agency.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {p.agency.code} {p.agency.zone ? `· ${p.agency.zone}` : ''}
                    </Typography>
                  </Box>
                  {p.status === 'done' ? (
                    <Chip icon={<CheckCircleIcon />} color="success" label={t('c.done')} />
                  ) : (
                    <Chip icon={<LocationOnIcon />} color="warning" label={t('mv.pending')} />
                  )}
                </Stack>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
      </Stack>

      {/* ── Customer Visits (customer visits the office) ─────────────────────────── */}
      <Box mt={4}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
          <Typography variant="h6" fontWeight={700}>
            🏢 Customer Office Visits {officeVisits ? `(${officeVisits.length})` : ''}
          </Typography>
        </Stack>

        {officeVisits === null && <LinearProgress />}
        {officeVisits?.length === 0 && (
          <Typography color="text.secondary" textAlign="center" py={3}>
            No records yet — press <b>Walk-in</b> to record a customer who came in
          </Typography>
        )}

        <Stack spacing={1.5}>
          {officeVisits?.map((o) => (
            <Card key={o.id} variant="outlined">
              <CardActionArea onClick={() => setDetail(o)}>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Box>
                      <Typography variant="subtitle1" fontWeight={700}>
                        {purposeEmoji(o.purpose)} {o.customerName}
                        <Chip size="small" label={purposeLabel(o.purpose)} sx={{ ml: 1 }} variant="outlined" />
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {new Date(o.visitAt).toLocaleString('th-TH', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        {o.agencyName ? ` · ${o.agencyName}` : ''}
                        {o.saleName ? ` · ${o.saleName}` : ''}
                      </Typography>
                      {o.note && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }} noWrap>
                          {o.note}
                        </Typography>
                      )}
                    </Box>
                    <Stack alignItems="flex-end" spacing={0.5}>
                      {(o.photoCount ?? o.photos?.length ?? 0) > 0 && (
                        <Chip size="small" icon={<PhotoCameraRoundedIcon />} label={o.photoCount ?? o.photos.length} variant="outlined" />
                      )}
                      <Chip
                        size="small"
                        color={o.status === 'completed' ? 'success' : 'warning'}
                        label={o.status === 'completed' ? 'Completed' : 'Checked In'}
                      />
                    </Stack>
                  </Stack>
                </CardContent>
              </CardActionArea>
            </Card>
          ))}
        </Stack>
      </Box>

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
                {detail.result && <Row label="Result" value={detail.result} />}
                {detail.nextAction && <Row label="Next appointment" value={detail.nextAction} />}
                <Row label="Recorded by" value={detail.createdByName ?? '-'} />
                <Row label="Status" value={detail.status === 'completed' ? 'Completed' : 'Checked In'} />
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
