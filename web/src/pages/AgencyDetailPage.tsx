import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box, Typography, Paper, Stack, Chip, Button, Tabs, Tab, Divider, IconButton, Grid, TableContainer,
  CircularProgress, Tooltip, Link, Table, TableBody, TableCell, TableRow, TableHead, Alert,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditIcon from '@mui/icons-material/Edit';
import PhoneIcon from '@mui/icons-material/Phone';
import EmailIcon from '@mui/icons-material/Email';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import ChatBubbleIcon from '@mui/icons-material/ChatBubbleOutline';
import StorefrontIcon from '@mui/icons-material/Storefront';
import GridViewIcon from '@mui/icons-material/GridView';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg, refusalMsg } from '../api/client';
import AgencyTimeline from '../components/AgencyTimeline';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import StaffName from '../components/StaffName';
import AgencyPromotionsTab from '../components/promotion/AgencyPromotionsTab';
import AgencyVisitsTab from '../components/AgencyVisitsTab';
import AgencyLastVisitCard from '../components/AgencyLastVisitCard';
import AgencyAssessmentsTab from '../components/agency/AgencyAssessmentsTab';
import AgencyContactsCard from '../components/agency/AgencyContactsCard';
import AgencyDocumentsTab from '../components/agency/AgencyDocumentsTab';
import AgencyExpensesTab from '../components/agency/AgencyExpensesTab';
import AgencyTasksTab from '../components/agency/AgencyTasksTab';
import AgencyRateCard from '../components/AgencyRateCard';
import { formatDate as fmtDate, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';

const OFFICE_LABEL: Record<string, string> = {
  physical_office: 'Physical Office', booth: 'Booth', non_physical: 'Non-Physical',
};
const yn = (v?: boolean | null) => (v === true ? 'Yes' : v === false ? 'No' : '—');

interface Relationship {
  unitsSold: number; salesValue: number; projects: string[]; dealsWon: number;
  customersBrought: number; visitsWeMade: number; theyVisitedUs: number; calls: number;
  commissionTotal: number; agreementStart?: string | null; agreementExpiry?: string | null;
}

/**
 * What this agency has done with us, totalled (owner, 2026-10-02). Every figure here existed
 * somewhere in the system as a list; none of it was ever added up, so "how many units have they
 * sold" could only be answered by counting rows by hand.
 */
function RelationshipCard({ agencyId }: { agencyId: string }) {
  const [r, setR] = useState<Relationship | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setR(null); setErr('');
    api.get<Relationship>(`/agencies/${agencyId}/relationship`)
      .then((res) => setR(res.data)).catch((e) => setErr(errMsg(e)));
  }, [agencyId]);

  if (err) return <Typography variant="caption" color="text.secondary">History unavailable: {err}</Typography>;
  if (!r) return <Typography variant="caption" color="text.disabled">Counting…</Typography>;

  const money = (n: number) => `฿${Math.round(n).toLocaleString()}`;
  const figures: { label: string; value: string; hint?: string }[] = [
    { label: 'Units sold', value: String(r.unitsSold), hint: 'Won deals only' },
    { label: 'Sales value', value: money(r.salesValue), hint: 'Selling price less discount' },
    { label: 'Customers brought', value: String(r.customersBrought) },
    { label: 'We visited them', value: String(r.visitsWeMade), hint: 'Completed visits' },
    { label: 'They visited us', value: String(r.theyVisitedUs) },
    { label: 'Chats opened', value: String(r.calls), hint: 'LINE and WhatsApp — phone calls are not recorded' },
    { label: 'Commission', value: money(r.commissionTotal) },
  ];

  return (
    <Box>
      <Grid container spacing={1.5}>
        {figures.map((f) => (
          <Grid item xs={6} sm={4} md={3} key={f.label}>
            <Paper variant="outlined" sx={{ p: 1.25 }}>
              <Typography variant="h6" fontWeight={800} lineHeight={1.2}>{f.value}</Typography>
              <Typography variant="caption" color="text.secondary" display="block">{f.label}</Typography>
              {f.hint && <Typography variant="caption" color="text.disabled" display="block" sx={{ fontSize: 10 }}>{f.hint}</Typography>}
            </Paper>
          </Grid>
        ))}
      </Grid>
      {r.projects.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Projects sold: {r.projects.join(', ')}
        </Typography>
      )}
    </Box>
  );
}

const TABS = ['Overview', 'Visits', 'Activity', 'Leads & Deals', 'Staff', 'Tasks', 'Expenses',
  'Assessments', 'Commission', 'Promotions', 'Documents'] as const;
type TabName = typeof TABS[number];

export default function AgencyDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TabName>('Overview');

  const load = () => {
    setLoading(true); setError('');
    api.get(`/agencies/${id}`).then((r) => setA(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(load, [id]);

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Box sx={{ p: 2 }}><LoadError what="this agency" error={error} onRetry={load} /></Box>;
  if (!a) return <Box sx={{ p: 4 }}><Typography color="error">Agency not found</Typography></Box>;

  // `assignments[].employee` is the Employee relation (agency.service `get`), so its id is an EMPLOYEE id.
  const sellers: { id: string; name: string }[] = (a.assignments ?? []).filter((x: any) => x.isActive && x.employee?.name).map((x: any) => x.employee);
  const owners: string = sellers.map((e) => e.name).join(', ') || a.ownerName || '—';

  const Row = ({ label, value }: { label: string; value?: any }) =>
    value === null || value === undefined || value === '' ? null : (
      <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
        <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>{String(value)}</Typography>
      </Stack>
    );

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Agency List', to: '/agencies' }, { label: a.name }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Tooltip title="Back to agencies"><IconButton size="small" aria-label="Back to agencies" onClick={() => navigate('/agencies')}><ArrowBackIcon /></IconButton></Tooltip>
        <StorefrontIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>{a.name}</Typography>
        {a.code && <Chip size="small" variant="outlined" label={a.code} />}
        {a.isFocus && <Chip size="small" color="warning" label="⭐ Focus" />}
        {a.status && <Chip size="small" color={statusColor(a.status)} label={statusLabel(a.status)} />}
        <Box sx={{ flexGrow: 1 }} />
        <Button variant="outlined" startIcon={<GridViewIcon />} onClick={() => navigate('/agency-matrix')}>Matrix</Button>
        <Button variant="contained" startIcon={<EditIcon />} onClick={() => navigate(`/agencies/${id}/form`)}>Edit</Button>
      </Stack>

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
              {TABS.map((t) => <Tab key={t} value={t} label={t} />)}
            </Tabs>
          </Paper>

          <Paper sx={{ p: 2, minHeight: 320 }}>
            {tab === 'Overview' && (
              <Grid container spacing={3}>
                <Grid item xs={12}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>History with us</Typography>
                  <RelationshipCard agencyId={String(id)} />
                  <Divider sx={{ mt: 2 }} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>Status</Typography>
                  <Row label="Pipeline stage" value={a.pipelineStage} />
                  <Row label="Approval" value={a.approvalStatus} />
                  <Row label="Verification" value={a.verificationStatus} />
                  <Row label="Agreement active" value={yn(a.agreementActive)} />
                  <Row label="Agreement expiry" value={a.agreementExpiry ? fmtDate(a.agreementExpiry) : undefined} />
                  <Row label="Agency type" value={a.agencyType === 'company' ? 'Company' : a.agencyType === 'freelance' ? 'Freelance' : undefined} />
                  <Row label="Commission rate" value={a.commissionRatePct != null ? `${a.commissionRatePct}% (contract)` : a.agencyType ? 'Company default' : undefined} />
                  <Row label="Agency score" value={a.agencyScoreNum ?? a.agencyScore} />
                  <Row label="Level" value={a.level} />
                  <Row label="Tier" value={a.tier} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>Profile</Typography>
                  <Row label="Office type" value={a.officeType ? (OFFICE_LABEL[a.officeType] ?? a.officeType) : (a.physicalOffice != null ? yn(a.physicalOffice) + ' (physical)' : undefined)} />
                  <Row label="Sells our projects" value={yn(a.sellsOurProjects)} />
                  <Row label="Advertises us" value={yn(a.advertisesOurProjects)} />
                  <Row label="Paid ads" value={yn(a.paidAds)} />
                  <Row label="Sales agents" value={a.numSalesAgents} />
                  <Row label="Zone" value={a.zone} />
                  <Row label="Province" value={a.province} />
                  <Row label="Address" value={a.address} />
                </Grid>
                {a.note && (
                  <Grid item xs={12}>
                    <Divider sx={{ mb: 1 }} />
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>Note</Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{a.note}</Typography>
                  </Grid>
                )}
              </Grid>
            )}

            {tab === 'Visits' && <AgencyVisitsTab agencyId={String(id)} />}
            {tab === 'Activity' && <AgencyTimeline agencyId={String(id)} />}
            {tab === 'Leads & Deals' && <AgencyLeadsTab agencyId={String(id)} />}
            {tab === 'Staff' && <AgencyStaffTab agencyId={String(id)} />}
            {tab === 'Tasks' && <AgencyTasksTab agencyId={String(id)} />}
            {tab === 'Expenses' && <AgencyExpensesTab agencyId={String(id)} />}
            {tab === 'Assessments' && <AgencyAssessmentsTab agencyId={String(id)} />}
            {tab === 'Commission' && <AgencyCommissionTab agencyId={String(id)} />}
            {tab === 'Promotions' && <AgencyPromotionsTab agencyId={String(id)} />}
            {tab === 'Documents' && <AgencyDocumentsTab agency={a} />}
          </Paper>
        </Grid>

        {/* Right — Last Visit (computed), then the people, then the agency's own details */}
        <Grid item xs={12} md={4}>
          <Box sx={{ mb: 2 }}>
            <AgencyLastVisitCard agencyId={String(id)} />
          </Box>
          <Box sx={{ mb: 2 }}>
            <AgencyContactsCard agencyId={String(id)} onSeeAll={() => setTab('Staff')} />
          </Box>
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Agency Details</Typography>
            <Stack direction="row" spacing={1} sx={{ my: 1 }}>
              <Tooltip title={a.phone || 'no phone'}><span><IconButton size="small" aria-label="Call agency" disabled={!a.phone} component="a" href={a.phone ? `tel:${a.phone}` : undefined}><PhoneIcon fontSize="small" color={a.phone ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
              <Tooltip title={a.email || 'no email'}><span><IconButton size="small" aria-label="Email agency" disabled={!a.email} component="a" href={a.email ? `mailto:${a.email}` : undefined}><EmailIcon fontSize="small" color={a.email ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
              {/* #4 P1 / HR-00046 — Open WhatsApp / LINE chat in one click + log the activity */}
              <Tooltip title={(a as any).whatsapp ? 'Open WhatsApp' : 'no WhatsApp'}><span><IconButton size="small" aria-label="Open WhatsApp" disabled={!(a as any).whatsapp} component="a" target="_blank" rel="noreferrer"
                onClick={() => api.post(`/agencies/${a.id}/log-communication`, { channel: 'whatsapp' }).catch(() => {})}
                href={(a as any).whatsapp ? `https://wa.me/${String((a as any).whatsapp).replace(/\D/g, '')}` : undefined}><WhatsAppIcon fontSize="small" sx={{ color: (a as any).whatsapp ? '#25D366' : undefined }} color={(a as any).whatsapp ? undefined : 'disabled'} /></IconButton></span></Tooltip>
              <Tooltip title={(a as any).lineId ? 'Open LINE' : 'no LINE'}><span><IconButton size="small" aria-label="Open LINE" disabled={!(a as any).lineId} component="a" target="_blank" rel="noreferrer"
                onClick={() => api.post(`/agencies/${a.id}/log-communication`, { channel: 'line' }).catch(() => {})}
                href={(a as any).lineId ? `https://line.me/R/ti/p/~${String((a as any).lineId).replace(/^[@~]/, '')}` : undefined}><ChatBubbleIcon fontSize="small" sx={{ color: (a as any).lineId ? '#06C755' : undefined }} color={(a as any).lineId ? undefined : 'disabled'} /></IconButton></span></Tooltip>
            </Stack>
            <Row label="Contact person" value={a.ownerName ?? a.managerName} />
            {sellers.length ? (
              <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>Responsible (sales)</Typography>
                <Stack spacing={0.5} alignItems="flex-end" sx={{ minWidth: 0 }}>
                  {sellers.map((e) => <StaffName key={e.id} name={e.name} employeeId={e.id} variant="caption" bold size={20} />)}
                </Stack>
              </Stack>
            ) : <Row label="Responsible (sales)" value={owners} />}
            <Row label="Phone" value={a.phone} />
            <Row label="Email" value={a.email} />
            <Row label="Tax ID / National ID" value={a.taxId} />
            {a.website && (
              <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary">Website</Typography>
                <Link href={a.website} target="_blank" rel="noreferrer" variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3 }}>Open <OpenInNewIcon sx={{ fontSize: 12 }} /></Link>
              </Stack>
            )}
            {a.locationLink && (
              <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary">Map</Typography>
                <Link href={a.locationLink} target="_blank" rel="noreferrer" variant="caption">View location</Link>
              </Stack>
            )}
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}

// ── Leads & Deals owned by this agency ──────────────────────────────────────
function AgencyLeadsTab({ agencyId }: { agencyId: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => {
    api.get('/customer-leads', { params: { agencyId, limit: 200 } })
      .then((r) => setRows(Array.isArray(r.data) ? r.data : (r.data?.items ?? []))).catch(() => setRows([]));
  }, [agencyId]);
  if (!rows) return <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>;
  if (!rows.length) return <Typography variant="body2" color="text.secondary">No leads linked to this agency yet.</Typography>;
  return (
    <TableContainer sx={{ overflowX: 'auto' }}>
    <Table size="small">
      <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
        <TableCell>Name</TableCell><TableCell>State</TableCell><TableCell>Stage</TableCell><TableCell>Phone</TableCell>
      </TableRow></TableHead>
      <TableBody>
        {rows.map((l) => (
          <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/customers/${l.id}`)}>
            <TableCell><Typography variant="body2" fontWeight={600}>{l.name}</Typography></TableCell>
            <TableCell><Chip size="small" label={l.primaryType ?? 'lead'} /></TableCell>
            <TableCell>{(l.dealStages ?? []).slice(0, 2).map((s: string) => <Chip key={s} size="small" variant="outlined" label={s} sx={{ mr: 0.3 }} />)}</TableCell>
            <TableCell>{l.phone || l.mobile || '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </TableContainer>
  );
}

// ── Agency office staff ─────────────────────────────────────────────────────
function AgencyStaffTab({ agencyId }: { agencyId: string }) {
  const [rows, setRows] = useState<any[] | null>(null);
  /**
   * A refusal is not an empty list. Swallowing the 403 made this tab state "No staff recorded for
   * this agency", which is not merely unhelpful - it is untrue, and it reads as a fact about the
   * agency rather than about the reader's own access. Say which it is.
   */
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    api.get(`/agencies/${agencyId}/staff`)
      .then((r) => setRows(r.data ?? []))
      .catch((e) => { setRefusal(refusalMsg(e)); setRows([]); });
  }, [agencyId]);
  if (!rows) return <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>;
  if (refusal) return <Alert severity="info" sx={{ mt: 1 }}>{refusal}</Alert>;
  if (!rows.length) return <Typography variant="body2" color="text.secondary">No staff recorded for this agency.</Typography>;
  return (
    <TableContainer sx={{ overflowX: 'auto' }}>
    <Table size="small">
      <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
        <TableCell>Name</TableCell><TableCell>Position</TableCell><TableCell>Phone</TableCell><TableCell>Email</TableCell>
      </TableRow></TableHead>
      <TableBody>
        {rows.map((s) => (
          <TableRow key={s.id} hover>
            <TableCell><Typography variant="body2" fontWeight={600}>{s.name}</Typography></TableCell>
            <TableCell>{s.position || '—'}</TableCell>
            <TableCell>{s.phone || '—'}</TableCell>
            <TableCell>{s.email || '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </TableContainer>
  );
}

// ── Commission / Bonus history ──────────────────────────────────────────────
function AgencyCommissionTab({ agencyId }: { agencyId: string }) {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => {
    api.get(`/agencies/${agencyId}/commissions`).then((r) => setRows(r.data ?? [])).catch(() => setRows([]));
  }, [agencyId]);
  if (!rows) return <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>;
  if (!rows.length) return (
    <>
      <AgencyRateCard agencyId={agencyId} />
      <Typography variant="body2" color="text.secondary">No commission or bonus entries.</Typography>
    </>
  );
  return (
    <>
    <AgencyRateCard agencyId={agencyId} />
    <TableContainer sx={{ overflowX: 'auto' }}>
    <Table size="small">
      <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
        <TableCell>Type</TableCell><TableCell align="right">Amount</TableCell><TableCell>Period</TableCell><TableCell>Remarks</TableCell>
      </TableRow></TableHead>
      <TableBody>
        {rows.map((c) => (
          <TableRow key={c.id} hover>
            <TableCell><Chip size="small" label={c.type} /></TableCell>
            <TableCell align="right">{formatMoney(c.amount)}</TableCell>
            <TableCell>{fmtDate(c.periodDate)}</TableCell>
            <TableCell>{c.description || '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </TableContainer>
    </>
  );
}

// ── Documents (agreement file) ──────────────────────────────────────────────
