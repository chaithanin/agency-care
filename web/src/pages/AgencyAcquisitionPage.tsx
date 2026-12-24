import { useEffect, useState, useCallback } from 'react';
import {
  Box, Typography, Button, Tab, Tabs, Chip, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Grid, Card, CardContent, Stack, IconButton,
  Drawer, Stepper, Step, StepButton, FormControlLabel, Checkbox,
  Slider, Alert, Paper, Snackbar, Tooltip,
} from '@mui/material';
import { DragDropContext, Droppable, Draggable, DropResult } from 'react-beautiful-dnd';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import GroupsIcon from '@mui/icons-material/Groups';
import HandshakeIcon from '@mui/icons-material/Handshake';
import StorefrontIcon from '@mui/icons-material/Storefront';
import { api, errMsg } from '../api/client';
import { RowNoText } from '../components/RowNo';
import EmptyState from '../components/EmptyState';
import { ExportPdfButton } from '../components/ExportPdfButton';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { CardSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { useDraft } from '../hooks/useDraft';
import { usePageState } from '../hooks/usePageState';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { formatDate, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import { businessToday } from '../utils/today';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as ReTip,
  FunnelChart, Funnel, LabelList, ResponsiveContainer,
} from 'recharts';
import { activeDot, AreaGradient, CROSSHAIR, motionProps } from '../components/ui/chartMotion';

// ── Types ────────────────────────────────────────────────────
interface Lead {
  id: string;
  agencyName: string;
  contactPerson: string;
  phone: string;
  email?: string;
  province?: string;
  facebook?: string;
  website?: string;
  source: string;
  notes?: string;
  status: string;
  assignedToId?: string;
  assignedTo?: { id: string; name: string; code: string };
  recordedBy?: { id: string; name: string };
  qualResult?: string;
  evalTotalScore?: number;
  approvalDecision?: string;
  agreementSigned?: boolean;
  agreementUrl?: string;
  trainingCertified?: boolean;
  firstSaleDate?: string;
  isDuplicate?: boolean;
  createdAt: string;
  contacts?: ContactEntry[];
  appointments?: ApptEntry[];
  siteVisits?: SiteVisitEntry[];
  /** List rows only: the newest contact note or site visit report (2026-12-08). */
  latestReport?: { kind: string; text: string; at: string } | null;
  marketingItems?: MarketingEntry[];
  onboardingChecklist?: Record<string, boolean>;
  qualHasOffice?: boolean;
  qualAgentCount?: number;
  qualPropertyType?: string;
  qualDoesMarketing?: boolean;
  qualHasPotential?: boolean;
  qualServiceArea?: string;
  qualNotes?: string;
  evalRelationship?: number;
  evalBusinessPotential?: number;
  evalMarketing?: number;
  evalLocation?: number;
  evalSalesTeam?: number;
  evalFinancial?: number;
  evalCompetition?: number;
  evalNotes?: string;
  approvalNotes?: string;
  rejectReason?: string;
  agreementNo?: string;
  agreementStart?: string;
  agreementEnd?: string;
  trainingDate?: string;
  trainingTopics?: string;
  trainingTrainer?: string;
  trainingScore?: number;
  firstSaleProject?: string;
  firstSaleUnits?: number;
  firstSaleValue?: number;
}
interface ContactEntry { id: string; contactDate: string; result: string; contactedBy?: string; notes?: string; }
interface ApptEntry { id: string; type: string; apptDate: string; location?: string; attendees?: string; notes?: string; }
interface SiteVisitEntry { id: string; visitedAt?: string; report?: string; }
interface MarketingEntry { id: string; type: string; quantity?: number; notes?: string; deliveredAt?: string; }
interface Employee { id: string; name: string; code: string; }
interface DashData {
  total: number; active: number; convRate: number;
  byStatus: Record<string, number>;
  monthly: Record<string, number>;
}

// ── Constants ────────────────────────────────────────────────
const STEPS = [
  { key: 'new_lead', label: 'New Lead', stepIdx: 0 },
  { key: 'assigned', label: 'Assign Sale', stepIdx: 1 },
  { key: 'qualification', label: 'Qualification', stepIdx: 2 },
  { key: 'contacted', label: 'First Contact', stepIdx: 3 },
  { key: 'appointment', label: 'Appointment', stepIdx: 4 },
  { key: 'site_visit', label: 'Site Visit', stepIdx: 5 },
  { key: 'evaluation', label: 'Evaluation', stepIdx: 6 },
  { key: 'approval', label: 'Approval', stepIdx: 7 },
  { key: 'agreement', label: 'Agreement', stepIdx: 8 },
  { key: 'onboarding', label: 'Onboarding', stepIdx: 9 },
  { key: 'training', label: 'Training', stepIdx: 10 },
  { key: 'marketing_support', label: 'Marketing', stepIdx: 11 },
  { key: 'first_sale', label: 'First Sale', stepIdx: 12 },
  { key: 'active_agency', label: 'Active!', stepIdx: 13 },
];
const TERMINAL = ['not_qualified', 'rejected'];

/** Every pipeline status, in order. Colors and labels come from statusColor / statusLabel (UX-009). */
const ALL_STATUSES = [...STEPS.map((s) => s.key), ...TERMINAL];
/** The History view sits past the last real step, so it can never be mistaken for one. */
const HISTORY_STEP = 99;

const SOURCES = ['Walk-in', 'Referral', 'Facebook', 'Event', 'Website', 'LINE', 'Other'];
const CONTACT_RESULTS = [
  { value: 'interested', label: 'Interested' },
  { value: 'not_interested', label: 'Not Interested' },
  { value: 'no_answer', label: 'No Answer' },
  { value: 'call_later', label: 'Call Back Later' },
];
const APPT_TYPES = [
  { value: 'visit_agency', label: 'Visit Agency Office' },
  { value: 'visit_showroom', label: 'Visit Showroom' },
  { value: 'online_meeting', label: 'Online Meeting' },
];
const MARKETING_TYPES = ['Brochure', 'Standee', 'Banner', 'Facebook Ads', 'Project Info', 'Gift'];
const ONBOARDING_ITEMS = [
  { key: 'addedToSystem', label: 'Added to System' },
  { key: 'sentPriceList', label: 'Sent Price List' },
  { key: 'sentBrochure', label: 'Sent Brochure' },
  { key: 'sentPromotion', label: 'Sent Promotion' },
  { key: 'sentBanner', label: 'Sent Banner' },
  { key: 'sentMediaKit', label: 'Sent Media Kit' },
  { key: 'addedLineOA', label: 'Added LINE OA' },
  { key: 'addedLineGroup', label: 'Added to LINE Group' },
  { key: 'addedEmail', label: 'Added Email' },
];
const EVAL_FIELDS = [
  { key: 'relationship', label: 'Relationship' },
  { key: 'businessPotential', label: 'Business Potential' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'location', label: 'Location' },
  { key: 'salesTeam', label: 'Sales Team' },
  { key: 'financial', label: 'Financial' },
  { key: 'competition', label: 'Competition' },
];

function stepIdxOf(status: string) {
  return STEPS.find(s => s.key === status)?.stepIdx ?? 0;
}

const fmtDate = (d?: string) => formatDate(d);

// ── Pipeline Columns ─────────────────────────────────────────
const PIPELINE_COLS = [
  { id: 'col-new-lead', label: 'New Lead', statuses: ['new_lead'], color: '#607d8b' },
  { id: 'col-in-progress', label: 'In Progress', statuses: ['assigned', 'qualification', 'contacted', 'appointment'], color: '#1565c0' },
  { id: 'col-visit-eval', label: 'Visit & Eval', statuses: ['site_visit', 'evaluation'], color: '#6a1b9a' },
  { id: 'col-closing', label: 'Closing', statuses: ['approval', 'agreement'], color: '#e65100' },
  { id: 'col-onboarding', label: 'Onboarding', statuses: ['onboarding', 'training', 'marketing_support'], color: '#00695c' },
  { id: 'col-active', label: 'Active', statuses: ['first_sale', 'active_agency'], color: '#2e7d32' },
  { id: 'col-closed', label: 'Closed', statuses: ['not_qualified', 'rejected'], color: '#b71c1c' },
];

// ── Main Page ─────────────────────────────────────────────────
export default function AgencyAcquisitionPage() {
  const [tab, setTab] = usePageState('acquisition.tab', 0);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dash, setDash] = useState<DashData | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [search, setSearch] = usePageState('acquisition.q', '');
  // Date range over when the lead was recorded (owner, 2026-10-02).
  const [from, setFrom] = usePageState('acquisition.from', '');
  const [to, setTo] = usePageState('acquisition.to', '');
  const [filterStatus, setFilterStatus] = usePageState('acquisition.status', 'all');
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<Lead | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeStep, setActiveStep] = useState(0);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      const [leadsRes, dashRes, empRes] = await Promise.all([
        api.get('/acquisition/leads'),
        api.get('/acquisition/leads/dashboard'),
        api.get('/acquisition/leads/employees'),
      ]);
      setLeads(leadsRes.data);
      setDash(dashRes.data);
      setEmployees(empRes.data);
    } catch (e) { setLoadError(errMsg(e)); }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const openLead = async (lead: Lead) => {
    try {
      const res = await api.get(`/acquisition/leads/${lead.id}`);
      setSelected(res.data);
      setActiveStep(stepIdxOf(res.data.status));
      setDrawerOpen(true);
    } catch (e) { toast.error(errMsg(e)); }
  };

  const searchWords = search.toLowerCase().split(/\s+/).filter(Boolean);
  const fromAt = /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(`${from}T00:00:00.000Z`) : null;
  const toAt = /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86400000) : null;
  const filteredLeads = leads.filter(l => {
    const matchStatus = filterStatus === 'all' || l.status === filterStatus;
    /*
     * Search inside the workflow, not only over the lead (owner, 2026-10-05).
     *
     * The box used to look at the name, the contact, the phone and the top-level notes. Everything
     * people actually write as they work a lead — what was said on a call, what the site visit
     * found, why it was approved or rejected, what the training covered — lives in the fourteen
     * steps and was unsearchable, so a lead could only be found by something typed on day one.
     *
     * Every word still has to match somewhere, as before.
     */
    const hay = [
      l.agencyName, l.contactPerson, l.phone, l.email, l.province, l.facebook, l.website,
      l.source, l.notes, l.status, l.assignedTo?.name, l.recordedBy?.name,
      // Step 2-3 · qualifying
      l.qualResult, l.qualPropertyType, l.qualServiceArea, l.qualNotes,
      // Step 6-7 · evaluation and approval
      l.evalNotes, l.approvalDecision, l.approvalNotes, l.rejectReason,
      // Step 8-9 · agreement
      l.agreementNo,
      // Step 11 · training
      l.trainingTopics, l.trainingTrainer,
      // Step 14 · first sale
      l.firstSaleProject,
      // The repeating entries under each step
      ...(l.contacts ?? []).flatMap((c) => [c.result, c.contactedBy, c.notes]),
      ...(l.appointments ?? []).flatMap((a) => [a.type, a.location, a.attendees, a.notes]),
      ...(l.siteVisits ?? []).map((v) => v.report),
      ...(l.marketingItems ?? []).flatMap((m) => [m.type, m.notes]),
    ].filter(Boolean).join(' ').toLowerCase();
    const matchSearch = !searchWords.length || searchWords.every(w => hay.includes(w));
    // Recorded between these dates; the last day counts in full.
    const at = l.createdAt ? new Date(l.createdAt) : null;
    const matchDate = (!fromAt && !toAt) || (!!at && (!fromAt || at >= fromAt) && (!toAt || at < toAt));
    return matchStatus && matchSearch && matchDate;
  });

  const anyFilter = !!search.trim() || filterStatus !== 'all' || !!fromAt || !!toAt;
  const clearFilters = () => { setSearch(''); setFilterStatus('all'); setFrom(''); setTo(''); };

  /**
   * The Dashboard's figures (owner, 2026-10-02). With no filter they are the server's, exactly as
   * before. With a filter they are recomputed from the leads on screen, so the three tabs always
   * agree — a dashboard that ignored the filter next to a list that honoured it is how people end up
   * quoting two different numbers for the same question.
   */
  const shownDash: DashData | null = !anyFilter ? dash : (() => {
    const byStatus: Record<string, number> = {};
    const monthly: Record<string, number> = {};
    for (const l of filteredLeads) {
      byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
      const m = (l.createdAt ?? '').slice(0, 7);
      if (m) monthly[m] = (monthly[m] ?? 0) + 1;
    }
    const active = filteredLeads.filter((l) => l.status === 'active_agency').length;
    return {
      total: filteredLeads.length,
      active,
      convRate: filteredLeads.length ? Math.round((active / filteredLeads.length) * 100) : 0,
      byStatus,
      monthly,
    };
  })();

  return (
    <Box sx={{ p: 3 }}>
      {/* Header */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Agency Acquisition Workflow</Typography>
          <Typography variant="body2" color="text.secondary">Track new leads from initial contact through to Active Agency</Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>
          + New Lead
        </Button>
      </Stack>

      {/* One filter bar for every tab (owner, 2026-10-02 — search used to work on the List only). */}
      <Stack direction="row" spacing={1.5} mb={2} flexWrap="wrap" alignItems="center" useFlexGap>
        <TextField
          size="small" placeholder="Search agency, contact, phone — or anything written in the steps"
          value={search} onChange={e => setSearch(e.target.value)}
          sx={{ width: 260 }}
        />
        <TextField select size="small" value={filterStatus} onChange={e => setFilterStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="all">All Statuses</MenuItem>
          {ALL_STATUSES.map((k) => (
            <MenuItem key={k} value={k}>{statusLabel(k)}</MenuItem>
          ))}
        </TextField>
        <TextField size="small" type="date" label="Recorded from" value={from}
          onChange={e => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 165 }} />
        <TextField size="small" type="date" label="to" value={to}
          onChange={e => setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150 }} />
        {anyFilter && <Button size="small" onClick={clearFilters}>Clear</Button>}
        <Box sx={{ flexGrow: 1 }} />
        <Typography variant="body2" color="text.secondary">
          {anyFilter ? `${filteredLeads.length} of ${leads.length} leads` : `${leads.length} leads`}
        </Typography>
      </Stack>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="📊 Dashboard" />
        <Tab label="📋 Pipeline" />
        <Tab label="📝 List" />
      </Tabs>

      {loading ? (
        <CardSkeleton count={4} />
      ) : loadError ? (
        <LoadError what="acquisition leads" error={loadError} onRetry={load} />
      ) : (
        <>
          {/* ── Dashboard Tab ── */}
          <Box hidden={tab !== 0}>
            <DashboardView dash={shownDash} />
          </Box>

          {/* ── Pipeline Tab ── */}
          <Box hidden={tab !== 1}>
            <PipelineView leads={filteredLeads} onSelect={openLead} onRefresh={load} />
          </Box>

          {/* ── List Tab ── */}
          <Box hidden={tab !== 2}>
            <Stack direction="row" spacing={1.5} mb={2} flexWrap="wrap" alignItems="center">
              <ExportPdfButton
                tableId="acquisition-table"
                filename="agency-acquisition"
                title="Agency Acquisition"
                size="small"
                variant="outlined"
              />
              <Typography variant="body2" sx={{ alignSelf: 'center', color: 'text.secondary' }}>
                {filteredLeads.length} records
              </Typography>
            </Stack>
            <ListView leads={filteredLeads} onSelect={openLead}
              filtered={leads.length > 0} onClear={clearFilters}
              onCreate={() => setCreateOpen(true)} />
          </Box>
        </>
      )}

      {/* Create Dialog */}
      <CreateLeadDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={load} employees={employees} />

      {/* Detail Drawer */}
      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        PaperProps={{ sx: { width: { xs: '100vw', md: 720 }, display: 'flex', flexDirection: 'column' } }}
      >
        {selected && (
          <LeadDetailDrawer
            lead={selected}
            employees={employees}
            activeStep={activeStep}
            setActiveStep={setActiveStep}
            onClose={() => setDrawerOpen(false)}
            onRefresh={async () => {
              const res = await api.get(`/acquisition/leads/${selected.id}`);
              setSelected(res.data);
              setActiveStep(stepIdxOf(res.data.status));
              load();
            }}
          />
        )}
      </Drawer>
    </Box>
  );
}

// ── Dashboard View ────────────────────────────────────────────
function DashboardView({ dash }: { dash: DashData | null }) {
  if (!dash) return null;
  const funnelData = [
    { name: 'Total Leads', value: dash.total, fill: '#607d8b' },
    { name: 'Qualified', value: (dash.byStatus['qualification'] ?? 0) + (dash.byStatus['contacted'] ?? 0) + (dash.byStatus['appointment'] ?? 0) + (dash.byStatus['site_visit'] ?? 0) + (dash.byStatus['evaluation'] ?? 0) + (dash.byStatus['approval'] ?? 0) + (dash.byStatus['agreement'] ?? 0) + (dash.byStatus['onboarding'] ?? 0) + (dash.byStatus['training'] ?? 0) + (dash.byStatus['marketing_support'] ?? 0) + (dash.byStatus['first_sale'] ?? 0) + (dash.byStatus['active_agency'] ?? 0), fill: '#1565c0' },
    { name: 'Site Visit', value: (dash.byStatus['site_visit'] ?? 0) + (dash.byStatus['evaluation'] ?? 0) + (dash.byStatus['approval'] ?? 0) + (dash.byStatus['agreement'] ?? 0) + (dash.byStatus['onboarding'] ?? 0) + (dash.byStatus['training'] ?? 0) + (dash.byStatus['marketing_support'] ?? 0) + (dash.byStatus['first_sale'] ?? 0) + (dash.byStatus['active_agency'] ?? 0), fill: '#6a1b9a' },
    { name: 'Agreement', value: (dash.byStatus['agreement'] ?? 0) + (dash.byStatus['onboarding'] ?? 0) + (dash.byStatus['training'] ?? 0) + (dash.byStatus['marketing_support'] ?? 0) + (dash.byStatus['first_sale'] ?? 0) + (dash.byStatus['active_agency'] ?? 0), fill: '#e65100' },
    { name: 'Active Agency', value: dash.byStatus['active_agency'] ?? 0, fill: '#2e7d32' },
  ].filter(d => d.value > 0);

  const monthlyArr = Object.entries(dash.monthly).sort().map(([k, v]) => ({
    month: k.slice(5), count: v,
  }));

  return (
    <Box>
      <Grid container spacing={2} mb={3}>
        {[
          { label: 'Total Leads', value: dash.total, icon: <GroupsIcon />, color: '#1565c0' },
          { label: 'Active Agency', value: dash.active, icon: <StorefrontIcon />, color: '#2e7d32' },
          { label: 'Conversion Rate', value: `${dash.convRate}%`, icon: <TrendingUpIcon />, color: '#e65100' },
          { label: 'In Pipeline', value: dash.total - (dash.byStatus['active_agency'] ?? 0) - (dash.byStatus['not_qualified'] ?? 0) - (dash.byStatus['rejected'] ?? 0), icon: <HandshakeIcon />, color: '#6a1b9a' },
        ].map(k => (
          <Grid item xs={6} md={3} key={k.label}>
            <Card variant="outlined">
              <CardContent sx={{ textAlign: 'center', py: 2 }}>
                <Box sx={{ color: k.color, mb: 0.5 }}>{k.icon}</Box>
                <Typography variant="h4" fontWeight={800} sx={{ color: k.color }}>{k.value}</Typography>
                <Typography variant="body2" color="text.secondary">{k.label}</Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <Card variant="outlined">
            <CardContent>
              <Typography fontWeight={700} mb={1}>Conversion Funnel</Typography>
              {funnelData.length > 0 ? (
                <ResponsiveContainer width="100%" height={260}>
                  <FunnelChart>
                    <ReTip />
                    <Funnel dataKey="value" data={funnelData} isAnimationActive>
                      <LabelList position="right" fill="#000" stroke="none" dataKey="name" />
                    </Funnel>
                  </FunnelChart>
                </ResponsiveContainer>
              ) : (
                <Typography color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>No data available</Typography>
              )}
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={4}>
          <Card variant="outlined">
            <CardContent>
              <Typography fontWeight={700} mb={1}>New Leads per Month</Typography>
              <ResponsiveContainer width="100%" height={260}>
                {/* Months are continuous, so this is an area. The funnel below is not. */}
                <AreaChart data={monthlyArr} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <AreaGradient id="acq-monthly" color="#1565c0" />
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <ReTip cursor={CROSSHAIR} />
                  <Area
                    {...motionProps(0)}
                    type="monotone"
                    dataKey="count"
                    name="Lead"
                    stroke="#1565c0"
                    strokeWidth={2}
                    fill="url(#acq-monthly)"
                    activeDot={activeDot('#1565c0')}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card variant="outlined">
            <CardContent>
              <Typography fontWeight={700} mb={1.5}>Current Status</Typography>
              <Stack spacing={0.75}>
                {Object.entries(dash.byStatus).filter(([, v]) => v > 0).map(([k, v]) => (
                  <Stack key={k} direction="row" justifyContent="space-between" alignItems="center">
                    <Chip label={statusLabel(k)} size="small" color={statusColor(k)} sx={{ fontSize: 11 }} />
                    <Typography fontWeight={700}>{v}</Typography>
                  </Stack>
                ))}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}

// ── Pipeline View ─────────────────────────────────────────────
function PipelineView({ leads, onSelect, onRefresh }: { leads: Lead[]; onSelect: (l: Lead) => void; onRefresh: () => void }) {
  const [dragging, setDragging] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  const onDragEnd = async (result: DropResult) => {
    const { source, destination, draggableId } = result;
    if (!destination || (source.droppableId === destination.droppableId && source.index === destination.index)) {
      return;
    }

    const lead = leads.find(l => l.id === draggableId);
    if (!lead) return;

    const targetCol = PIPELINE_COLS.find(c => c.id === destination.droppableId);
    if (!targetCol) return;

    const newStatus = targetCol.statuses[0];
    setDragging(true);

    try {
      await api.patch(`/acquisition/leads/${lead.id}/status`, { newStatus });
      setToastMsg(`Moved "${lead.agencyName}" to ${targetCol.label}`);
      onRefresh();
    } catch (err) {
      setToastMsg(`Failed to update status: ${errMsg(err)}`);
    } finally {
      setDragging(false);
    }
  };

  return (
    <>
      <DragDropContext onDragEnd={onDragEnd}>
        <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1 }}>
          {PIPELINE_COLS.map(col => {
            const colLeads = leads.filter(l => col.statuses.includes(l.status));
            return (
              <Droppable key={col.id} droppableId={col.id}>
                {(provided, snapshot) => (
                  <Box
                    ref={provided.innerRef}
                    {...provided.droppableProps}
                    sx={{
                      width: 290,
                      flexShrink: 0,
                      bgcolor: snapshot.isDraggingOver ? 'action.hover' : 'transparent',
                      borderRadius: '8px',
                      transition: 'background-color 0.2s',
                    }}
                  >
                    <Box sx={{ bgcolor: col.color, color: '#fff', px: 1.5, py: 0.75, borderRadius: '8px 8px 0 0' }}>
                      <Typography fontWeight={700} fontSize={13}>{col.label}</Typography>
                      <Typography fontSize={12} sx={{ opacity: 0.85 }}>{colLeads.length} records</Typography>
                    </Box>
                    <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderTop: 'none', borderColor: 'divider', borderRadius: '0 0 8px 8px', minHeight: 80, maxHeight: 600, overflowY: 'auto', p: 0.75 }}>
                      {colLeads.map((lead, idx) => (
                        <Draggable key={lead.id} draggableId={lead.id} index={idx}>
                          {(provided, snapshot) => (
                            <Card
                              ref={provided.innerRef}
                              {...provided.draggableProps}
                              {...provided.dragHandleProps}
                              variant="outlined"
                              onClick={() => onSelect(lead)}
                              sx={{
                                mb: 0.75,
                                cursor: dragging ? 'grabbing' : 'grab',
                                opacity: snapshot.isDragging ? 0.5 : 1,
                                transform: snapshot.isDragging ? 'rotate(2deg)' : 'rotate(0deg)',
                                boxShadow: snapshot.isDragging ? 3 : 0,
                                '&:hover': { boxShadow: 2, borderColor: col.color },
                                transition: 'all 0.2s',
                              }}
                            >
                              <CardContent sx={{ py: '8px !important', px: 1.5 }}>
                                <Typography fontWeight={700} fontSize={13} noWrap>{lead.agencyName}</Typography>
                                <Typography fontSize={12} color="text.secondary" noWrap>{lead.contactPerson} · {lead.phone}</Typography>
                                {lead.province && <Typography fontSize={11} color="text.secondary">{lead.province}</Typography>}
                                <Stack direction="row" spacing={0.5} mt={0.5} alignItems="center">
                                  <Chip label={statusLabel(lead.status)} size="small" color={statusColor(lead.status)} sx={{ fontSize: 10, height: 18 }} />
                                </Stack>
                                {/* Whose agency it is, by face, and the last thing they wrote (2026-12-08). */}
                                <Box sx={{ mt: 0.75, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                                  {/* AgencyLead.assignedTo is an Employee relation - an EMPLOYEE id. */}
                                  {lead.assignedTo
                                    ? <StaffName name={lead.assignedTo.name} employeeId={lead.assignedTo.id} size={48} />
                                    : <Typography fontSize={12} color="text.secondary">No seller assigned</Typography>}
                                  <Typography fontSize={12} fontWeight={800} sx={{ mt: 0.75 }}>Seller report</Typography>
                                  {lead.latestReport ? (
                                    <>
                                      <Typography fontSize={12.5} title={lead.latestReport.text} sx={{ lineHeight: 1.4, wordBreak: 'break-word', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{lead.latestReport.text}</Typography>
                                      <Typography fontSize={11} color="text.secondary">{lead.latestReport.kind === 'visit' ? 'Site visit' : 'Contact'} · {fmtDate(lead.latestReport.at)}</Typography>
                                    </>
                                  ) : <Typography fontSize={12} color="text.secondary">No report yet</Typography>}
                                </Box>
                                <Typography fontSize={11} color="text.disabled" mt={0.25}>{fmtDate(lead.createdAt)}</Typography>
                              </CardContent>
                            </Card>
                          )}
                        </Draggable>
                      ))}
                      {colLeads.length === 0 && (
                        <Typography fontSize={12} color="text.disabled" sx={{ textAlign: 'center', py: 2 }}>Empty</Typography>
                      )}
                      {provided.placeholder}
                    </Box>
                  </Box>
                )}
              </Droppable>
            );
          })}
        </Box>
      </DragDropContext>
      <Snackbar
        open={!!toastMsg}
        autoHideDuration={3000}
        onClose={() => setToastMsg('')}
        message={toastMsg}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      />
    </>
  );
}

// ── List View ─────────────────────────────────────────────────
function ListView({ leads, onSelect, filtered, onClear, onCreate }: {
  leads: Lead[]; onSelect: (l: Lead) => void;
  /** true when there are leads but the search/status filter hides them all */
  filtered: boolean; onClear: () => void; onCreate: () => void;
}) {
  return (
    <Box id="acquisition-table">
      {leads.length === 0 && (filtered ? (
        <EmptyState title="No matching leads" message="Try other search words or clear the status filter.">
          <Button size="small" onClick={onClear}>Clear filters</Button>
        </EmptyState>
      ) : (
        <EmptyState title="No acquisition leads yet" message="Record a new agency lead to start tracking it through the pipeline."
          onCreate={onCreate} createLabel="New Lead" />
      ))}
      <Stack spacing={1}>
        {leads.map((lead, i) => (
          <Card
            key={lead.id}
            variant="outlined"
            onClick={() => onSelect(lead)}
            sx={{ cursor: 'pointer', '&:hover': { boxShadow: 2 } }}
          >
            <CardContent sx={{ py: '10px !important' }}>
              <Grid container alignItems="center" spacing={1}>
                <Grid item xs={12} sm={4}>
                  <Stack direction="row" spacing={1}>
                    <RowNoText n={i + 1} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography fontWeight={700}>{lead.agencyName}</Typography>
                      <Typography variant="body2" color="text.secondary">{lead.contactPerson} · {lead.phone}</Typography>
                    </Box>
                  </Stack>
                </Grid>
                <Grid item xs={6} sm={2}>
                  <Typography variant="caption" color="text.secondary">Province</Typography>
                  <Typography variant="body2">{lead.province || '-'}</Typography>
                </Grid>
                <Grid item xs={6} sm={2}>
                  <Typography variant="caption" color="text.secondary">Source</Typography>
                  <Typography variant="body2">{lead.source}</Typography>
                </Grid>
                <Grid item xs={6} sm={2}>
                  <Chip label={statusLabel(lead.status)} size="small" color={statusColor(lead.status)} />
                </Grid>
                <Grid item xs={6} sm={2}>
                  <Typography variant="caption" color="text.secondary">Sale</Typography>
                  {lead.assignedTo?.name
                    ? <StaffName name={lead.assignedTo.name} employeeId={lead.assignedTo.id} />
                    : <Typography variant="body2">-</Typography>}
                </Grid>
              </Grid>
            </CardContent>
          </Card>
        ))}
      </Stack>
    </Box>
  );
}

// ── Create Lead Dialog ────────────────────────────────────────
function CreateLeadDialog({ open, onClose, onCreated, employees = [] }: { open: boolean; onClose: () => void; onCreated: () => void; employees?: Employee[] }) {
  const init = { agencyName: '', contactPerson: '', phone: '', email: '', province: '', facebook: '', website: '', source: 'Walk-in', notes: '', assignedToId: '' };
  const [form, setForm] = useState(init);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // UX-017 — unsaved guard + auto-saved draft for the new-lead form
  const dirty = open && JSON.stringify(form) !== JSON.stringify(init);
  const guard = useUnsavedGuard(dirty);
  const draft = useDraft<typeof init>(open ? 'new-acquisition-lead' : null, form, dirty);
  const [draftHandled, setDraftHandled] = useState(false);
  useEffect(() => { if (open) setDraftHandled(false); }, [open]);
  const showRestore = open && !draftHandled && !!draft.saved;
  const discardAndClose = () => { if (dirty) { draft.clear(); setForm(init); } onClose(); };

  const set = (k: string) => (e: any) => setForm(f => ({ ...f, [k]: e.target.value }));

  const submit = async () => {
    if (!form.agencyName.trim()) { setError("Enter the agency's name"); return; }
    if (!form.contactPerson.trim()) { setError('Enter the contact person'); return; }
    if (!form.phone.trim()) { setError("Enter the agency's phone number"); return; }
    setSaving(true); setError('');
    try {
      await api.post('/acquisition/leads', form);
      draft.clear();
      onCreated();
      onClose();
      setForm(init);
    } catch (e) {
      setError(errMsg(e));
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={guard(discardAndClose)} maxWidth="sm" fullWidth>
      <DialogTitle>+ New Lead</DialogTitle>
      <DialogContent>
        {showRestore && (
          <Alert severity="info" sx={{ mt: 1 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) setForm({ ...init, ...draft.saved }); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved lead draft from before.
          </Alert>
        )}
        {error && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setError('')}>{error}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          <Grid item xs={12}><TextField label="Agency Name" required fullWidth size="small" value={form.agencyName} onChange={set('agencyName')} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Contact Person" required fullWidth size="small" value={form.contactPerson} onChange={set('contactPerson')} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Phone" required fullWidth size="small" value={form.phone} onChange={set('phone')} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Email" fullWidth size="small" value={form.email} onChange={set('email')} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Province" fullWidth size="small" value={form.province} onChange={set('province')} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Facebook" fullWidth size="small" value={form.facebook} onChange={set('facebook')} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Website" fullWidth size="small" value={form.website} onChange={set('website')} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select label="Source" fullWidth size="small" value={form.source} onChange={set('source')}>
              {SOURCES.map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select label="Assign to (Optional)" fullWidth size="small" value={form.assignedToId} onChange={set('assignedToId')}>
              <MenuItem value="">— None —</MenuItem>
              {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}><TextField label="Notes" fullWidth size="small" multiline rows={2} value={form.notes} onChange={set('notes')} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(discardAndClose)}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Lead Detail Drawer ────────────────────────────────────────
function LeadDetailDrawer({ lead, employees, activeStep, setActiveStep, onClose, onRefresh }: {
  lead: Lead; employees: Employee[]; activeStep: number; setActiveStep: (n: number) => void;
  onClose: () => void; onRefresh: () => void;
}) {
  const currentStepIdx = stepIdxOf(lead.status);
  const isTerminal = TERMINAL.includes(lead.status);

  return (
    <>
      {/* Header */}
      <Box sx={{ px: 2.5, py: 2, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box>
            <Typography variant="h6" fontWeight={700}>{lead.agencyName}</Typography>
            <Stack direction="row" spacing={1} alignItems="center" mt={0.5}>
              <Chip label={statusLabel(lead.status)} size="small" color={statusColor(lead.status)} />
              {lead.isDuplicate && <Chip label="⚠️ Duplicate" size="small" color="warning" />}
              <Typography variant="caption" color="text.secondary">{lead.contactPerson} · {lead.phone}</Typography>
            </Stack>
          </Box>
          <Tooltip title="Close">
            <IconButton onClick={onClose} aria-label="Close"><CloseIcon /></IconButton>
          </Tooltip>
        </Stack>
      </Box>

      {/* Stepper */}
      <Box sx={{ px: 1, py: 1.5, borderBottom: '1px solid', borderColor: 'divider', overflowX: 'auto', flexShrink: 0 }}>
        <Stepper activeStep={currentStepIdx} alternativeLabel nonLinear sx={{ minWidth: 900 }}>
          {STEPS.map((s, i) => (
            <Step key={s.key} completed={i < currentStepIdx}>
              <StepButton onClick={() => setActiveStep(i)}>
                <Typography fontSize={10} noWrap>{s.label}</Typography>
              </StepButton>
            </Step>
          ))}
          {/* Not a step of the workflow — a way to read all fourteen at once (owner, 2026-10-05). */}
          <Step key="history" completed={false}>
            <StepButton onClick={() => setActiveStep(HISTORY_STEP)}>
              <Typography fontSize={10} noWrap fontWeight={activeStep === HISTORY_STEP ? 700 : 400}>History</Typography>
            </StepButton>
          </Step>
        </Stepper>
      </Box>

      {/* Step Content */}
      <Box sx={{ flex: 1, overflowY: 'auto', p: 2.5 }}>
        {isTerminal && (
          <Alert severity={lead.status === 'not_qualified' ? 'warning' : 'error'} sx={{ mb: 2 }}>
            {lead.status === 'not_qualified' ? 'This lead did not pass Qualification' : `This lead was Rejected — ${lead.rejectReason || ''}`}
          </Alert>
        )}

        {activeStep === 0 && <StepLeadInfo lead={lead} onRefresh={onRefresh} />}
        {activeStep === 1 && <StepAssign lead={lead} employees={employees} onRefresh={onRefresh} />}
        {activeStep === 2 && <StepQualification lead={lead} onRefresh={onRefresh} />}
        {activeStep === 3 && <StepContact lead={lead} onRefresh={onRefresh} />}
        {activeStep === 4 && <StepAppointment lead={lead} onRefresh={onRefresh} />}
        {activeStep === 5 && <StepSiteVisit lead={lead} onRefresh={onRefresh} />}
        {activeStep === 6 && <StepEvaluation lead={lead} onRefresh={onRefresh} />}
        {activeStep === 7 && <StepApproval lead={lead} onRefresh={onRefresh} />}
        {activeStep === 8 && <StepAgreement lead={lead} onRefresh={onRefresh} />}
        {activeStep === 9 && <StepOnboarding lead={lead} onRefresh={onRefresh} />}
        {activeStep === 10 && <StepTraining lead={lead} onRefresh={onRefresh} />}
        {activeStep === 11 && <StepMarketing lead={lead} onRefresh={onRefresh} />}
        {activeStep === 12 && <StepFirstSale lead={lead} onRefresh={onRefresh} />}
        {activeStep === 13 && <StepActiveAgency lead={lead} />}
        {activeStep === HISTORY_STEP && <LeadHistory lead={lead} />}
      </Box>
    </>
  );
}

/**
 * Everything that happened to this lead, in one dated list (owner, 2026-10-05).
 *
 * Until now the record of a lead was spread across fourteen step tabs: the calls under Contact, the
 * meetings under Appointment, the visit report under Site Visit, the hand-outs under Marketing, and
 * the milestones scattered among the rest. Answering "what has actually happened with this one" meant
 * opening every tab in turn and holding the dates in your head.
 *
 * Nothing new is recorded for this. It reads what the steps already hold and puts it in order, so a
 * line here and the step it came from can never disagree.
 */
function LeadHistory({ lead }: { lead: Lead }) {
  type Row = { at: string | null; step: string; what: string; detail?: string | null };
  const rows: Row[] = [];
  const push = (at: string | null | undefined, step: string, what: string, detail?: string | null) => {
    if (!at && !detail && !what) return;
    rows.push({ at: at ?? null, step, what, detail: detail ?? null });
  };

  push(lead.createdAt, 'Lead', `Recorded${lead.source ? ` from ${lead.source}` : ''}`, lead.notes);
  if (lead.assignedTo) push(null, 'Assign', `Assigned to ${lead.assignedTo.name}`);
  if (lead.qualResult) push(null, 'Qualification', `Result: ${lead.qualResult}`, lead.qualNotes);
  for (const c of lead.contacts ?? []) push(c.contactDate, 'Contact', c.result || 'Contacted', [c.contactedBy, c.notes].filter(Boolean).join(' · '));
  for (const a of lead.appointments ?? []) push(a.apptDate, 'Appointment', a.type || 'Meeting', [a.location, a.attendees, a.notes].filter(Boolean).join(' · '));
  for (const v of lead.siteVisits ?? []) push(v.visitedAt ?? null, 'Site visit', 'Visited', v.report);
  if (lead.evalTotalScore != null) push(null, 'Evaluation', `Scored ${lead.evalTotalScore}`, lead.evalNotes);
  if (lead.approvalDecision) push(null, 'Approval', lead.approvalDecision, lead.approvalNotes || lead.rejectReason);
  if (lead.agreementSigned || lead.agreementStart) push(lead.agreementStart ?? null, 'Agreement', `Signed${lead.agreementNo ? ` · ${lead.agreementNo}` : ''}`, lead.agreementEnd ? `Ends ${formatDate(lead.agreementEnd)}` : null);
  if (lead.trainingDate || lead.trainingCertified) push(lead.trainingDate ?? null, 'Training', lead.trainingCertified ? 'Certified' : 'Training held', [lead.trainingTopics, lead.trainingTrainer].filter(Boolean).join(' · '));
  for (const m of lead.marketingItems ?? []) push(m.deliveredAt ?? null, 'Marketing', `${m.type}${m.quantity ? ` × ${m.quantity}` : ''}`, m.notes);
  if (lead.firstSaleDate) push(lead.firstSaleDate, 'First sale', [lead.firstSaleProject, lead.firstSaleUnits ? `${lead.firstSaleUnits} units` : null].filter(Boolean).join(' · '), lead.firstSaleValue ? formatMoney(lead.firstSaleValue) : null);

  // Newest first. Entries the steps never dated sit at the end rather than pretending to a day.
  const dated = rows.filter((r) => r.at).sort((a, b) => (a.at! < b.at! ? 1 : -1));
  const undated = rows.filter((r) => !r.at);
  const all = [...dated, ...undated];

  if (!all.length) return <Typography variant="body2" color="text.secondary">Nothing has been recorded on this lead yet.</Typography>;

  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={700} mb={0.5}>History</Typography>
      <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
        Everything recorded in the steps, newest first. {undated.length > 0 && 'Entries the steps keep no date for are listed at the end.'}
      </Typography>
      <Stack spacing={1}>
        {all.map((r, i) => (
          <Paper key={i} variant="outlined" sx={{ p: 1.25 }}>
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap">
              <Chip size="small" label={r.step} variant="outlined" />
              <Typography variant="body2" fontWeight={600}>{r.what}</Typography>
              <Box sx={{ flexGrow: 1 }} />
              <Typography variant="caption" color={r.at ? 'text.secondary' : 'text.disabled'}>
                {r.at ? formatDate(r.at) : 'no date recorded'}
              </Typography>
            </Stack>
            {r.detail && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{r.detail}</Typography>}
          </Paper>
        ))}
      </Stack>
    </Box>
  );
}

// ── Step Components ───────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box mb={2.5}>
      <Typography variant="subtitle2" fontWeight={700} color="primary" mb={1}>{title}</Typography>
      {children}
    </Box>
  );
}

function SaveBtn({ onClick, saving }: { onClick: () => void; saving: boolean }) {
  return (
    <Button variant="contained" onClick={onClick} disabled={saving} sx={{ mt: 1.5 }}>
      {saving ? 'Saving...' : 'Save & Continue →'}
    </Button>
  );
}

// Step 1
function StepLeadInfo({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({
    agencyName: lead.agencyName, contactPerson: lead.contactPerson, phone: lead.phone,
    email: lead.email ?? '', province: lead.province ?? '', facebook: lead.facebook ?? '',
    website: lead.website ?? '', source: lead.source, notes: lead.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: any) => setForm(f => ({ ...f, [k]: e.target.value }));
  const save = async () => {
    setSaving(true);
    try { await api.patch(`/acquisition/leads/${lead.id}`, form); onRefresh(); setEdit(false); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };

  if (!edit) return (
    <Box>
      <Section title="Lead Information">
        <Grid container spacing={1.5}>
          {([['Agency Name', lead.agencyName], ['Contact Person', lead.contactPerson], ['Phone', lead.phone],
            ['Email', lead.email], ['Province', lead.province], ['Facebook', lead.facebook],
            ['Website', lead.website], ['Source', lead.source], ['Notes', lead.notes],
            // AgencyLead.recordedBy is a User relation - a USER id.
            ['Recorded By', lead.recordedBy?.name ? <StaffName name={lead.recordedBy.name} userId={lead.recordedBy.id} /> : null], ['Date Recorded', fmtDate(lead.createdAt)],
          ] as [string, any][]).map(([label, val]) => (
            <Grid item xs={12} sm={6} key={label}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="body2" component="div">{val || '-'}</Typography>
            </Grid>
          ))}
        </Grid>
        <Button size="small" sx={{ mt: 1 }} onClick={() => setEdit(true)}>Edit</Button>
      </Section>
    </Box>
  );

  return (
    <Box>
      <Section title="Edit Lead Information">
        <Grid container spacing={1.5}>
          <Grid item xs={12}><TextField label="Agency Name" fullWidth size="small" value={form.agencyName} onChange={set('agencyName')} /></Grid>
          <Grid item xs={6}><TextField label="Contact Person" fullWidth size="small" value={form.contactPerson} onChange={set('contactPerson')} /></Grid>
          <Grid item xs={6}><TextField label="Phone" fullWidth size="small" value={form.phone} onChange={set('phone')} /></Grid>
          <Grid item xs={6}><TextField label="Email" fullWidth size="small" value={form.email} onChange={set('email')} /></Grid>
          <Grid item xs={6}><TextField label="Province" fullWidth size="small" value={form.province} onChange={set('province')} /></Grid>
          <Grid item xs={6}><TextField label="Facebook" fullWidth size="small" value={form.facebook} onChange={set('facebook')} /></Grid>
          <Grid item xs={6}><TextField label="Website" fullWidth size="small" value={form.website} onChange={set('website')} /></Grid>
          <Grid item xs={6}>
            <TextField select label="Source" fullWidth size="small" value={form.source} onChange={set('source')}>
              {SOURCES.map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}><TextField label="Notes" fullWidth size="small" multiline rows={2} value={form.notes} onChange={set('notes')} /></Grid>
        </Grid>
        <Stack direction="row" spacing={1} mt={1.5}>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
          <Button onClick={() => setEdit(false)}>Cancel</Button>
        </Stack>
      </Section>
    </Box>
  );
}

// Step 2
function StepAssign({ lead, employees, onRefresh }: { lead: Lead; employees: Employee[]; onRefresh: () => void }) {
  const [empId, setEmpId] = useState(lead.assignedToId ?? '');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/assign`, { employeeId: empId }); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title="Assign Sale">
      {lead.assignedTo && (
        <Alert severity="info" sx={{ mb: 1.5 }}>Current: <StaffName name={lead.assignedTo.name} employeeId={lead.assignedTo.id} inline variant="inherit" size={18} /> ({lead.assignedTo.code})</Alert>
      )}
      <TextField select fullWidth size="small" label="Select Sale" value={empId} onChange={e => setEmpId(e.target.value)}>
        <MenuItem value="">— Unassigned —</MenuItem>
        {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
      </TextField>
      <SaveBtn onClick={save} saving={saving} />
    </Section>
  );
}

// Step 3
function StepQualification({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({
    result: lead.qualResult ?? '',
    hasOffice: lead.qualHasOffice ?? false,
    agentCount: lead.qualAgentCount?.toString() ?? '',
    propertyType: lead.qualPropertyType ?? '',
    doesMarketing: lead.qualDoesMarketing ?? false,
    hasPotential: lead.qualHasPotential ?? false,
    serviceArea: lead.qualServiceArea ?? '',
    notes: lead.qualNotes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form.result) { toast.error('Choose the assessment result'); return; }
    if (form.agentCount !== '' && Number(form.agentCount) < 0) { toast.error('Number of Agents cannot be negative'); return; }
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/qualify`, form); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title="Qualification Assessment">
      <Stack spacing={1.5}>
        <Grid container spacing={1}>
          {[
            { key: 'hasOffice', label: 'Has Office' },
            { key: 'doesMarketing', label: 'Does Marketing' },
            { key: 'hasPotential', label: 'Has Potential' },
          ].map(f => (
            <Grid item xs={12} sm={4} key={f.key}>
              <FormControlLabel
                control={<Checkbox checked={(form as any)[f.key]} onChange={e => setForm(p => ({ ...p, [f.key]: e.target.checked }))} />}
                label={f.label}
              />
            </Grid>
          ))}
        </Grid>
        <Grid container spacing={1.5}>
          <Grid item xs={6}><TextField label="Number of Agents" size="small" fullWidth type="number" inputProps={{ min: 0 }} value={form.agentCount} onChange={e => setForm(p => ({ ...p, agentCount: e.target.value }))} /></Grid>
          <Grid item xs={6}><TextField label="Property Type" size="small" fullWidth value={form.propertyType} onChange={e => setForm(p => ({ ...p, propertyType: e.target.value }))} /></Grid>
          <Grid item xs={12}><TextField label="Service Area" size="small" fullWidth value={form.serviceArea} onChange={e => setForm(p => ({ ...p, serviceArea: e.target.value }))} /></Grid>
          <Grid item xs={12}><TextField label="Notes" size="small" fullWidth multiline rows={2} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} /></Grid>
        </Grid>
        <TextField select fullWidth size="small" label="Assessment Result" required value={form.result} onChange={e => setForm(p => ({ ...p, result: e.target.value }))}>
          <MenuItem value="qualified">✅ Qualified</MenuItem>
          <MenuItem value="not_qualified">❌ Not Qualified</MenuItem>
          <MenuItem value="need_info">❓ Need More Information</MenuItem>
        </TextField>
        <SaveBtn onClick={save} saving={saving} />
      </Stack>
    </Section>
  );
}

// Step 4
function StepContact({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({ contactDate: businessToday(), result: '', contactedBy: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form.result) { toast.error('Choose the call result'); return; }
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/contacts`, form); onRefresh(); setForm(f => ({ ...f, result: '', notes: '' })); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Box>
      {lead.contacts && lead.contacts.length > 0 && (
        <Section title="Call History">
          <Stack spacing={0.75} mb={2}>
            {lead.contacts.map(c => (
              <Paper key={c.id} variant="outlined" sx={{ p: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography fontSize={12}>{fmtDate(c.contactDate)}</Typography>
                  <Chip label={CONTACT_RESULTS.find(r => r.value === c.result)?.label ?? c.result} size="small" />
                  {c.contactedBy && <Typography fontSize={12} color="text.secondary">Answered by: {c.contactedBy}</Typography>}
                </Stack>
                {c.notes && <Typography fontSize={12} color="text.secondary">{c.notes}</Typography>}
              </Paper>
            ))}
          </Stack>
        </Section>
      )}
      <Section title="Log a Call">
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={6}><TextField label="Date" size="small" fullWidth type="date" value={form.contactDate} onChange={e => setForm(f => ({ ...f, contactDate: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Call Result" required value={form.result} onChange={e => setForm(f => ({ ...f, result: e.target.value }))}>
              {CONTACT_RESULTS.map(r => <MenuItem key={r.value} value={r.value}>{r.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField label="Answered By" size="small" fullWidth value={form.contactedBy} onChange={e => setForm(f => ({ ...f, contactedBy: e.target.value }))} /></Grid>
          <Grid item xs={12}><TextField label="Notes" size="small" fullWidth multiline rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></Grid>
        </Grid>
        <SaveBtn onClick={save} saving={saving} />
      </Section>
    </Box>
  );
}

// Step 5
function StepAppointment({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({ type: '', apptDate: new Date().toISOString().slice(0, 16), location: '', attendees: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form.type) { toast.error('Choose the appointment type'); return; }
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/appointments`, form); onRefresh(); setForm(f => ({ ...f, type: '', location: '', notes: '' })); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Box>
      {lead.appointments && lead.appointments.length > 0 && (
        <Section title="Past Appointments">
          <Stack spacing={0.75} mb={2}>
            {lead.appointments.map(a => (
              <Paper key={a.id} variant="outlined" sx={{ p: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip label={APPT_TYPES.find(t => t.value === a.type)?.label ?? a.type} size="small" color="primary" />
                  <Typography fontSize={12}>{fmtDate(a.apptDate)}</Typography>
                  {a.location && <Typography fontSize={12} color="text.secondary">{a.location}</Typography>}
                </Stack>
                {a.notes && <Typography fontSize={12} color="text.secondary">{a.notes}</Typography>}
              </Paper>
            ))}
          </Stack>
        </Section>
      )}
      <Section title="Create Appointment">
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Appointment Type" required value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
              {APPT_TYPES.map(t => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField label="Date / Time" size="small" fullWidth type="datetime-local" value={form.apptDate} onChange={e => setForm(f => ({ ...f, apptDate: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Location" size="small" fullWidth value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Attendees" size="small" fullWidth value={form.attendees} onChange={e => setForm(f => ({ ...f, attendees: e.target.value }))} /></Grid>
          <Grid item xs={12}><TextField label="Notes" size="small" fullWidth multiline rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></Grid>
        </Grid>
        <SaveBtn onClick={save} saving={saving} />
      </Section>
    </Box>
  );
}

// Step 6
function StepSiteVisit({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({ visitedAt: new Date().toISOString().slice(0, 16), latitude: '', longitude: '', report: '' });
  const [saving, setSaving] = useState(false);
  const getGps = () => {
    navigator.geolocation?.getCurrentPosition(p => setForm(f => ({ ...f, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })));
  };
  const save = async () => {
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/site-visits`, form); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Box>
      {lead.siteVisits && lead.siteVisits.length > 0 && (
        <Section title="Past Site Visits">
          {lead.siteVisits.map(v => (
            <Paper key={v.id} variant="outlined" sx={{ p: 1, mb: 0.75 }}>
              <Typography fontSize={12}>{fmtDate(v.visitedAt)}</Typography>
              {v.report && <Typography fontSize={12} color="text.secondary">{v.report}</Typography>}
            </Paper>
          ))}
        </Section>
      )}
      <Section title="Log Site Visit">
        <Grid container spacing={1.5}>
          <Grid item xs={12}><TextField label="Date / Time" size="small" fullWidth type="datetime-local" value={form.visitedAt} onChange={e => setForm(f => ({ ...f, visitedAt: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={5}><TextField label="Latitude" size="small" fullWidth value={form.latitude} onChange={e => setForm(f => ({ ...f, latitude: e.target.value }))} /></Grid>
          <Grid item xs={5}><TextField label="Longitude" size="small" fullWidth value={form.longitude} onChange={e => setForm(f => ({ ...f, longitude: e.target.value }))} /></Grid>
          <Grid item xs={2}><Button fullWidth variant="outlined" size="small" onClick={getGps} sx={{ height: 40 }}>GPS</Button></Grid>
          <Grid item xs={12}><TextField label="Meeting Report" size="small" fullWidth multiline rows={4} value={form.report} onChange={e => setForm(f => ({ ...f, report: e.target.value }))} /></Grid>
        </Grid>
        <SaveBtn onClick={save} saving={saving} />
      </Section>
    </Box>
  );
}

// Step 7
function StepEvaluation({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const init: Record<string, number> = {};
  for (const f of EVAL_FIELDS) init[f.key] = (lead as any)[`eval${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}`] ?? 5;
  const [scores, setScores] = useState(init);
  const [notes, setNotes] = useState(lead.evalNotes ?? '');
  const [saving, setSaving] = useState(false);
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const save = async () => {
    setSaving(true);
    try { await api.patch(`/acquisition/leads/${lead.id}/evaluation`, { ...scores, notes }); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title="Agency Evaluation">
      {lead.evalTotalScore !== undefined && lead.evalTotalScore !== null && (
        <Alert severity="info" sx={{ mb: 1.5 }}>Current Score: {lead.evalTotalScore}/70</Alert>
      )}
      <Stack spacing={1.5}>
        {EVAL_FIELDS.map(f => (
          <Box key={f.key}>
            <Stack direction="row" justifyContent="space-between">
              <Typography fontSize={13}>{f.label}</Typography>
              <Typography fontSize={13} fontWeight={700}>{scores[f.key]}/10</Typography>
            </Stack>
            <Slider value={scores[f.key]} min={1} max={10} step={1} onChange={(_, v) => setScores(s => ({ ...s, [f.key]: v as number }))} />
          </Box>
        ))}
        <Box sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1, textAlign: 'center' }}>
          <Typography fontWeight={700}>Total Score: {total}/70</Typography>
        </Box>
        <TextField label="Notes" size="small" fullWidth multiline rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
        <SaveBtn onClick={save} saving={saving} />
      </Stack>
    </Section>
  );
}

// Step 8
function StepApproval({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({ decision: lead.approvalDecision ?? '', notes: lead.approvalNotes ?? '', rejectReason: lead.rejectReason ?? '' });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form.decision) { toast.error('Choose a decision'); return; }
    setSaving(true);
    try { await api.patch(`/acquisition/leads/${lead.id}/approval`, form); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title="Approve / Reject">
      {lead.evalTotalScore !== undefined && <Alert severity="info" sx={{ mb: 1.5 }}>Evaluation Score: {lead.evalTotalScore}/70</Alert>}
      <Stack spacing={1.5}>
        <TextField select fullWidth size="small" label="Decision" required value={form.decision} onChange={e => setForm(f => ({ ...f, decision: e.target.value }))}>
          <MenuItem value="approved">✅ Approved (Active Prospect)</MenuItem>
          <MenuItem value="rejected">❌ Rejected</MenuItem>
        </TextField>
        {form.decision === 'rejected' && (
          <TextField label="Rejection Reason" size="small" fullWidth multiline rows={2} value={form.rejectReason} onChange={e => setForm(f => ({ ...f, rejectReason: e.target.value }))} />
        )}
        <TextField label="Notes" size="small" fullWidth multiline rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        <SaveBtn onClick={save} saving={saving} />
      </Stack>
    </Section>
  );
}

// Step 9
function StepAgreement({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({
    agreementNo: lead.agreementNo ?? '',
    startDate: lead.agreementStart?.slice(0, 10) ?? '',
    endDate: lead.agreementEnd?.slice(0, 10) ?? '',
    contractUrl: lead.agreementUrl ?? '',
    signed: lead.agreementSigned ?? false,
  });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try { await api.patch(`/acquisition/leads/${lead.id}/agreement`, form); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title="Agreement">
      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={6}><TextField label="Agreement No." size="small" fullWidth value={form.agreementNo} onChange={e => setForm(f => ({ ...f, agreementNo: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={3}><TextField label="Start Date" size="small" fullWidth type="date" value={form.startDate} onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={12} sm={3}><TextField label="End Date" size="small" fullWidth type="date" value={form.endDate} onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={12}><TextField label="Contract Link / URL" size="small" fullWidth value={form.contractUrl} onChange={e => setForm(f => ({ ...f, contractUrl: e.target.value }))} /></Grid>
        <Grid item xs={12}><FormControlLabel control={<Checkbox checked={form.signed} onChange={e => setForm(f => ({ ...f, signed: e.target.checked }))} />} label="Signed" /></Grid>
      </Grid>
      <SaveBtn onClick={save} saving={saving} />
    </Section>
  );
}

// Step 10
function StepOnboarding({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const init = ONBOARDING_ITEMS.reduce((a, item) => ({ ...a, [item.key]: (lead.onboardingChecklist as any)?.[item.key] ?? false }), {} as Record<string, boolean>);
  const [checklist, setChecklist] = useState(init);
  const [saving, setSaving] = useState(false);
  const doneCount = Object.values(checklist).filter(Boolean).length;
  const pct = Math.round((doneCount / ONBOARDING_ITEMS.length) * 100);
  const save = async () => {
    setSaving(true);
    try { await api.patch(`/acquisition/leads/${lead.id}/onboarding`, { checklist }); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title={`Onboarding Checklist — ${pct}% (${doneCount}/${ONBOARDING_ITEMS.length})`}>
      <Stack spacing={0.5} mb={1.5}>
        {ONBOARDING_ITEMS.map(item => (
          <FormControlLabel
            key={item.key}
            control={<Checkbox checked={checklist[item.key]} onChange={e => setChecklist(c => ({ ...c, [item.key]: e.target.checked }))} />}
            label={item.label}
          />
        ))}
      </Stack>
      <SaveBtn onClick={save} saving={saving} />
    </Section>
  );
}

// Step 11
function StepTraining({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({
    date: lead.trainingDate?.slice(0, 10) ?? '',
    topics: lead.trainingTopics ?? '',
    trainer: lead.trainingTrainer ?? '',
    score: lead.trainingScore?.toString() ?? '',
    certified: lead.trainingCertified ?? false,
  });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (form.score !== '' && (Number(form.score) < 0 || Number(form.score) > 100)) { toast.error('Post-Training Score must be between 0 and 100'); return; }
    setSaving(true);
    try { await api.patch(`/acquisition/leads/${lead.id}/training`, form); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Section title="Training">
      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={6}><TextField label="Training Date" size="small" fullWidth type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={12} sm={6}><TextField label="Trainer" size="small" fullWidth value={form.trainer} onChange={e => setForm(f => ({ ...f, trainer: e.target.value }))} /></Grid>
        <Grid item xs={12}><TextField label="Training Topics" size="small" fullWidth multiline rows={2} value={form.topics} onChange={e => setForm(f => ({ ...f, topics: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={6}><TextField label="Post-Training Score (0-100)" size="small" fullWidth type="number" inputProps={{ min: 0, max: 100 }} value={form.score} onChange={e => setForm(f => ({ ...f, score: e.target.value }))} /></Grid>
        <Grid item xs={12}><FormControlLabel control={<Checkbox checked={form.certified} onChange={e => setForm(f => ({ ...f, certified: e.target.checked }))} />} label="Certificate Issued" /></Grid>
      </Grid>
      <SaveBtn onClick={save} saving={saving} />
    </Section>
  );
}

// Step 12
function StepMarketing({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({ type: '', quantity: '', notes: '', deliveredAt: businessToday() });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form.type) { toast.error('Choose the marketing support type'); return; }
    if (form.quantity !== '' && Number(form.quantity) < 0) { toast.error('Quantity cannot be negative'); return; }
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/marketing`, form); onRefresh(); setForm(f => ({ ...f, type: '', quantity: '', notes: '' })); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  return (
    <Box>
      {lead.marketingItems && lead.marketingItems.length > 0 && (
        <Section title="Materials Delivered">
          <Stack spacing={0.5} mb={1.5}>
            {lead.marketingItems.map(m => (
              <Paper key={m.id} variant="outlined" sx={{ p: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip label={m.type} size="small" />
                  {m.quantity && <Typography fontSize={12}>x{m.quantity}</Typography>}
                  {m.deliveredAt && <Typography fontSize={12} color="text.secondary">{fmtDate(m.deliveredAt)}</Typography>}
                </Stack>
                {m.notes && <Typography fontSize={12} color="text.secondary">{m.notes}</Typography>}
              </Paper>
            ))}
          </Stack>
        </Section>
      )}
      <Section title="Add Marketing Support">
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={5}>
            <TextField select fullWidth size="small" label="Type" required value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
              {MARKETING_TYPES.map(t => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField label="Quantity" size="small" fullWidth type="number" inputProps={{ min: 0 }} value={form.quantity} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={4}><TextField label="Delivery Date" size="small" fullWidth type="date" value={form.deliveredAt} onChange={e => setForm(f => ({ ...f, deliveredAt: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12}><TextField label="Notes" size="small" fullWidth value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></Grid>
        </Grid>
        <SaveBtn onClick={save} saving={saving} />
      </Section>
    </Box>
  );
}

// Step 13
function StepFirstSale({ lead, onRefresh }: { lead: Lead; onRefresh: () => void }) {
  const [form, setForm] = useState({
    date: businessToday(),
    project: '', units: '', value: '',
  });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (form.units !== '' && Number(form.units) < 0) { toast.error('Number of Units cannot be negative'); return; }
    if (form.value !== '' && Number(form.value) < 0) { toast.error('Value cannot be negative'); return; }
    setSaving(true);
    try { await api.post(`/acquisition/leads/${lead.id}/first-sale`, form); onRefresh(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  if (lead.firstSaleDate) {
    return (
      <Section title="🎉 First Sale">
        <Alert severity="success">
          First sale recorded — {fmtDate(lead.firstSaleDate)}
          {lead.firstSaleProject && ` · ${lead.firstSaleProject}`}
          {lead.firstSaleUnits && ` · ${lead.firstSaleUnits} units`}
          {lead.firstSaleValue && ` · ${formatMoney(lead.firstSaleValue)}`}
        </Alert>
      </Section>
    );
  }
  return (
    <Section title="Log First Sale">
      <Typography variant="body2" color="text.secondary" mb={1.5}>
        Once the Agency records their first sale, the status will automatically change to Active Agency.
      </Typography>
      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={6}><TextField label="Sale Date" size="small" fullWidth type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={12} sm={6}><TextField label="Project" size="small" fullWidth value={form.project} onChange={e => setForm(f => ({ ...f, project: e.target.value }))} /></Grid>
        <Grid item xs={6}><TextField label="Number of Units" size="small" fullWidth type="number" inputProps={{ min: 0 }} value={form.units} onChange={e => setForm(f => ({ ...f, units: e.target.value }))} /></Grid>
        <Grid item xs={6}><TextField label="Value (THB)" size="small" fullWidth type="number" inputProps={{ min: 0 }} value={form.value} onChange={e => setForm(f => ({ ...f, value: e.target.value }))} /></Grid>
      </Grid>
      <SaveBtn onClick={save} saving={saving} />
    </Section>
  );
}

// Step 14 (final)
function StepActiveAgency({ lead }: { lead: Lead }) {
  return (
    <Section title="🌟 Active Agency">
      <Alert severity="success" sx={{ mb: 2 }}>
        <Typography fontWeight={700}>{lead.agencyName} is now an Active Agency!</Typography>
        {lead.firstSaleDate && <Typography variant="body2">First Sale: {fmtDate(lead.firstSaleDate)}</Typography>}
      </Alert>
      <Grid container spacing={1.5}>
        {[
          ['Agreement No.', lead.agreementNo],
          ['Agreement Start', fmtDate(lead.agreementStart)],
          ['Agreement End', fmtDate(lead.agreementEnd)],
          ['Training', lead.trainingCertified ? '✅ Certified' : '-'],
          ['First Sale', fmtDate(lead.firstSaleDate)],
          ['Project', lead.firstSaleProject],
        ].map(([label, val]) => (
          <Grid item xs={6} key={label as string}>
            <Typography variant="caption" color="text.secondary">{label}</Typography>
            <Typography variant="body2" fontWeight={500}>{val || '-'}</Typography>
          </Grid>
        ))}
      </Grid>
    </Section>
  );
}
