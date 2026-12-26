import { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Stack, Chip, Button, Tabs, Tab, Divider, IconButton, Grid,
  CircularProgress, LinearProgress, Tooltip,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditIcon from '@mui/icons-material/Edit';
import EventAvailableIcon from '@mui/icons-material/EventAvailableRounded';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import CustomerRepeatDialog from '../components/CustomerRepeatDialog';
import AddTaskIcon from '@mui/icons-material/AddTask';
import PhoneIcon from '@mui/icons-material/Phone';
import SmartphoneIcon from '@mui/icons-material/Smartphone';
import EmailIcon from '@mui/icons-material/Email';
import StorefrontIcon from '@mui/icons-material/Storefront';
import HandshakeIcon from '@mui/icons-material/Handshake';
import { api, errMsg } from '../api/client';
import TagChip from '../components/TagChip';
import { useTagVocabulary } from '../hooks/useTags';
import CustomerFormDialog from '../components/CustomerFormDialog';
import CreateWorkflowDialog from '../components/CreateWorkflowDialog';
import AddTaskDialog from '../components/AddTaskDialog';
import CustomerRecords from '../components/CustomerRecords';
import CustomerTasksTab from '../components/CustomerTasksTab';
import MarketingConsentRow from '../components/MarketingConsentRow';
import QuotationTab from '../components/QuotationTab';
import DealTimeline from '../components/DealTimeline';
import LeadPhotosTab from '../components/LeadPhotosTab';
import OfficeVisitReportsTab from '../components/OfficeVisitReportsTab';
import LeadConversationsTab from '../components/LeadConversationsTab';
import ZohoHistoryTab from '../components/ZohoHistoryTab';
import WebPageLink from '../components/WebPageLink';
import CustomerWhatsAppTab from '../components/CustomerWhatsAppTab';
import ContactLogDialog from '../components/ContactLogDialog';
import ContactLogList from '../components/ContactLogList';
import { ORIGIN_LABEL, originOf } from '../utils/origin';
import { useAuth, featureOn } from '../auth/AuthContext';
import { channelLabel } from '../api/officeVisits';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import { toast } from '../components/toast';
import { formatDate, formatMoney } from '../utils/format';
import { fallbacksFor, lastContactedOf, lastContactedText, officeVisitPrefillOf, zohoSentNothing } from '../utils/leadDetails';
import FoundElsewhere from '../components/FoundElsewhere';
import CustomerPhonesSection from '../components/CustomerPhonesSection';
import LeadNationality from '../components/LeadNationality';
import { assignedText, type LeadBrief } from '../utils/leadBrief';
import { LeadAppointments, LeadContacted, LeadDiscussed, LeadNext, LeadPipeline } from '../components/LeadBriefView';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { useBackTo } from '../hooks/useBackTo';
import { usePageState } from '../hooks/usePageState';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

const LEAD_SOURCE_LABEL: Record<string, string> = { agency: 'Agency', online: 'Online', call: 'Call', walk_in: 'Walk-in', other: 'Other' };
// Overview "Source" = the Lead Source (leadType), with the platform for Online; "Other" shows the typed source.
function sourceDisplay(c: any): string {
  const t = c?.leadType as string | undefined;
  if (!t) return c?.source || '—';
  if (t === 'online') return c?.onlineChannel ? `Online · ${channelLabel(c.onlineChannel)}` : 'Online';
  if (t === 'other') return c?.source || 'Other';
  return LEAD_SOURCE_LABEL[t] ?? t;
}

const PIPELINE = ['lead', 'prospect', 'customer'];
const PIPELINE_LABEL: Record<string, string> = { lead: 'Lead', prospect: 'Prospect', customer: 'Customer' };
// tabs implemented now vs planned (kept visible so the structure matches the spec)
interface ProjectShown {
  projectId: string | null; name: string; how: 'visited' | 'presented';
  lastAt: string | null; times: number; lastApptId: string | null;
}

const TABS = ['Home', 'General Note', 'Office Visit Reports', 'Business Information', 'Contact', 'Address', 'Deal', 'Task', 'Photo report', 'Activity', 'Quotation', 'Sales Order', 'Contract'];
const IMPLEMENTED = new Set(['Home', 'Business Information', 'Contact', 'Address', 'Deal', 'Task', 'General Note', 'Photo report', 'Activity', 'Office Visit Reports', 'Conversations', 'Quotation', 'Sales Order', 'Contract', 'Zoho', 'WhatsApp']);
// map tab name → generic record kind (Quotation/Sales Order use the custom QuotationTab)
const TAB_KIND: Record<string, string> = { Contact: 'contact', Address: 'address', Deal: 'deal', 'General Note': 'conversation', Contract: 'contract' };
const QUOTE_KIND: Record<string, string> = { Quotation: 'quotation', 'Sales Order': 'sales_order' };

export default function CustomerDetailPage() {
  const [taskOpen, setTaskOpen] = useState(false);
  const { id } = useParams();
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [tasksSaved, setTasksSaved] = useState(0);
  const navigate = useNavigate();
  const backToCustomers = useBackTo('/customers');
  const [c, setC] = useState<any>(null);
  // Tag colours, so the chips here read the same as the ones in the list
  const { tagColor } = useTagVocabulary('lead');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  // respond.io Conversations tab is manager-only (matches the Communication menu + server @Roles).
  const isManager = ['admin', 'manager', 'super_admin'].includes(user?.role ?? '');
  // The Conversations tab is respond.io, hidden on the owner's instruction (2026-10-26).
  const visibleTabs = isManager && featureOn(user, 'respondIo') ? [...TABS, 'Conversations'] : TABS;
  /**
   * `?tab=` carries the tab's own label, so renaming one would break every link already sent
   * (FR26, 2026-10-12: "Photo Evidence" became "Photo report"). Old names are mapped rather
   * than dropped - a stale link lands on the right tab instead of silently falling back to Home.
   */
  const LEGACY_TAB: Record<string, string> = { 'Photo Evidence': 'Photo report' };
  const askedTab = searchParams.get('tab') || '';
  const resolvedTab = LEGACY_TAB[askedTab] ?? askedTab;
  const initialTab = visibleTabs.includes(resolvedTab) ? resolvedTab : 'Home';
  // Kept with the entry (usePageState): Back from a record opened on a tab comes back to that tab, not Home.
  // A link's `?tab=` still chooses the tab when the page is opened.
  const [tab, setTab] = usePageState('customer.tab', initialTab);
  const [editOpen, setEditOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // Zoho stage 3 (2026-11-27): a customer imported from Zoho, or joined to a Zoho record, has a Zoho tab
  const fromZoho = c?.dataSource === 'zoho_import' || (counts.zoho_link ?? 0) > 0;
  // Online Sale (2026-11-27): a customer who wrote to the company WhatsApp has a WhatsApp tab
  const onWhatsApp = c?.dataSource === 'meta_whatsapp' || (counts.whatsapp ?? 0) > 0;
  const tabsShown = [...visibleTabs, ...(fromZoho ? ['Zoho'] : []), ...(onWhatsApp ? ['WhatsApp'] : [])];
  const [contactOpen, setContactOpen] = useState(false);
  const [contactSaved, setContactSaved] = useState(0);
  // FR09 - which projects this customer was presented or taken to. Derived on the server from
  // their appointments, so it cannot disagree with the appointments themselves.
  const [shown, setShown] = useState<{ appointments: number; projects: ProjectShown[]; emptyText: string } | null>(null);
  const [convertingDeal, setConvertingDeal] = useState(false);

  const load = () => {
    setLoading(true); setError('');
    api.get(`/customer-leads/${id}`).then((r) => setC(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
    api.get(`/customer-leads/${id}/record-counts`).then((r) => setCounts(r.data ?? {})).catch(() => {});
    api.get(`/customer-leads/${id}/projects-shown`).then((r) => setShown(r.data ?? null)).catch(() => setShown(null));
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Box sx={{ p: 4 }}><LoadError what="this customer" error={error} onRetry={load} /></Box>;
  if (!c) return <Box sx={{ p: 4 }}><EmptyState title="Customer not found" message="It may have been removed or merged. Go back to the list to find it." onCreate={backToCustomers} createLabel="Back to Lead Registration" /></Box>;

  const convertToDeal = async () => {
    setConvertingDeal(true);
    try {
      const { data } = await api.post<{ dealId: string }>(`/deals/from-lead/${id}`, {});
      navigate(`/deals?open=${data.dealId}`);
    } catch (e: any) {
      const d = e?.response?.data;
      // มีดีลเปิดอยู่แล้ว → พาไปที่ดีลนั้นเลย
      if (d?.code === 'LEAD_HAS_OPEN_DEAL' && d?.dealId) navigate(`/deals?open=${d.dealId}`);
      else toast.error(errMsg(e));
    } finally { setConvertingDeal(false); }
  };

  const stageIdx = PIPELINE.indexOf(c.primaryType);

  // Values found elsewhere for a blank field, each with where it came from. Nothing found: null, so the row shows the usual "—".
  const foundElsewhere = (kind: 'phone' | 'email') => (fallbacksFor(c, kind).length ? <FoundElsewhere found={fallbacksFor(c, kind)} /> : null);
  const InfoRow = ({ label, value }: { label: string; value?: any }) => (
    <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', maxWidth: 180 }}>{value || '—'}</Typography>
    </Stack>
  );

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Lead Registration', to: '/customers' }, { label: c.name || 'Customer' }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <Tooltip title="Back to customers"><IconButton size="small" aria-label="Back to customers" onClick={backToCustomers}><ArrowBackIcon /></IconButton></Tooltip>
        <StorefrontIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>{c.name}</Typography>
        <Chip size="small" label={c.languageTag || 'N/A'} />
        <Box sx={{ flexGrow: 1 }} />
        <PageHistoryButton />
        {/* workflow ผูก customer ได้อยู่แล้ว (entityType) — ขาดแค่ทางเข้าจากหน้านี้ */}
        <Button variant="outlined" startIcon={<AddTaskIcon />} onClick={() => setTaskOpen(true)}>
          Create Task / Workflow
        </Button>
        {/* FR10 - a plain follow-up task linked back to THIS lead. The button above starts a
            multi-step workflow, which is a different thing and keeps its own entry point. */}
        <Button variant="outlined" startIcon={<AddTaskIcon />} onClick={() => setFollowUpOpen(true)}>
          Follow-up task
        </Button>
        {/* Stage-aware: a Lead/Prospect starts a fresh deal; an existing Customer (has a prior won deal) uses "Customer Repeat" */}
        {(c.primaryType === 'customer' || c.hasWonDeal) ? (
          <Button variant="contained" color="secondary" startIcon={<HandshakeIcon />} onClick={() => setRepeatOpen(true)}>Customer Repeat</Button>
        ) : (
          <Button variant="contained" startIcon={<HandshakeIcon />} disabled={convertingDeal} onClick={convertToDeal}>Create Deal</Button>
        )}
        {/* แปลง Lead → Customer Visit (เปิดฟอร์ม Office Visit พร้อมเติมข้อมูลอัตโนมัติ) */}
        <Button variant="contained" color="primary" startIcon={<EventAvailableIcon />} onClick={() => setConvertOpen(true)}>
          Convert to Office Visit
        </Button>
        <Button variant="outlined" startIcon={<EditIcon />} onClick={() => setEditOpen(true)}>Edit</Button>
      </Stack>

      {/* FR10 - a plain follow-up task linked back to this lead. Its own dialog, outside the
          workflow one: a workflow is a multi-step thing and keeps its own entry point. */}
      <AddTaskDialog
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onCreated={() => setTasksSaved((n) => n + 1)}
        customerLeadId={id}
        originLabel={c.name}
        defaultTitle={`Follow up: ${c.name}`}
      />

      {taskOpen && (
        <CreateWorkflowDialog
          entityType="customer" entityId={c.id} entityName={c.name}
          agencyId={(c as any).agencyId ?? undefined}
          agencyName={(c as any).agency?.name ?? (c as any).agencyName ?? undefined}
          onClose={() => setTaskOpen(false)}
        />
      )}

      <Grid container spacing={2}>
        {/* Main tab area */}
        <Grid item xs={12} md={8}>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
              {tabsShown.map((tname) => (
                <Tab key={tname} value={tname}
                  label={<Stack direction="row" spacing={0.5} alignItems="center"><span>{tname}</span>{!IMPLEMENTED.has(tname) && <Chip label="soon" size="small" sx={{ height: 14, fontSize: 8 }} />}</Stack>} />
              ))}
            </Tabs>
          </Paper>

          <Paper sx={{ p: 2, minHeight: 300 }}>
            {tab === 'Home' && (
              <Box>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>Overview</Typography>
                <Grid container spacing={2}>
                  <Grid item xs={6}><InfoRow label="Pipeline" value={PIPELINE_LABEL[c.primaryType]} /></Grid>
                  <Grid item xs={6}><InfoRow label="Status" value={c.status} /></Grid>
                  <Grid item xs={6}><InfoRow label="Source" value={sourceDisplay(c)} /></Grid>
                  <Grid item xs={6}><InfoRow label="Came from" value={ORIGIN_LABEL[originOf(c.dataSource, c.onlineChannel)]} /></Grid>
                  <Grid item xs={6}><InfoRow label="Interested In" value={(Array.isArray(c.interestedProjects) && c.interestedProjects.length) ? c.interestedProjects.join(', ') : c.interestedIn} /></Grid>
                  <Grid item xs={6}><InfoRow label="Sales" value={c.ownerName} /></Grid>
                  <Grid item xs={6}><InfoRow label="Closer" value={c.closerName} /></Grid>
                  {/* no nationality recorded: the country Zoho or respond.io knows, labelled as a country (2026-12-12) */}
                  <Grid item xs={6}><InfoRow label="Nationality" value={c.nationality || (c.countryHint ? <LeadNationality countryHint={c.countryHint} /> : null)} /></Grid>
                  <Grid item xs={6}><InfoRow label="Agency" value={c.agency?.id
                    ? <Box component="span" onClick={() => navigate(`/agencies/${c.agency.id}`)}
                        sx={{ color: 'primary.main', cursor: 'pointer', textDecoration: 'underline' }}>{c.agency.name}</Box>
                    : c.agencyName} /></Grid>
                  <Grid item xs={6}><InfoRow label="Next Follow-up" value={c.nextFollowUpAt ? formatDate(c.nextFollowUpAt) : '—'} /></Grid>
                  {/* the newest contact of any kind, with its kind - not only the customer's own stamp (2026-12-12) */}
                  <Grid item xs={6}><InfoRow label="Last Contacted" value={lastContactedText(lastContactedOf(c))} /></Grid>
                  <Grid item xs={12}>
                    <Button size="small" variant="outlined" onClick={() => setContactOpen(true)}>Contacted…</Button>
                    <ContactLogList customerId={c.id} reloadKey={contactSaved} />
                  </Grid>
                  <Grid item xs={12}><MarketingConsentRow lead={c} onChanged={load} /></Grid>
                </Grid>
                {c.brief !== undefined && <WhoContacted brief={c.brief} />}
                {(c.qualBudget || c.qualProject || c.qualUnitType || c.qualTimeline || c.qualPurpose) && (
                  <>
                    <Divider sx={{ my: 1.5 }} />
                    <Typography variant="subtitle2" fontWeight={700} gutterBottom>Lead Qualification</Typography>
                    <Grid container spacing={2}>
                      <Grid item xs={6}><InfoRow label="Budget" value={c.qualBudget} /></Grid>
                      <Grid item xs={6}><InfoRow label="Project" value={c.qualProject} /></Grid>
                      <Grid item xs={6}><InfoRow label="Unit Type" value={c.qualUnitType} /></Grid>
                      <Grid item xs={6}><InfoRow label="Timeline" value={c.qualTimeline?.replace(/_/g, ' ')} /></Grid>
                      <Grid item xs={6}><InfoRow label="Purchase Purpose" value={c.qualPurpose?.replace(/_/g, ' ')} /></Grid>
                    </Grid>
                  </>
                )}
                {/* FR09 - "show ... which projects were presented or visited". Taken to a project
                    and shown one at the office are different things, so the chip says which. */}
                <Divider sx={{ my: 1.5 }} />
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>Projects presented or visited</Typography>
                {shown && shown.projects.length > 0 ? (
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    {shown.projects.map((p) => (
                      <Chip key={p.projectId ?? p.name} size="small"
                        color={p.how === 'visited' ? 'success' : 'default'}
                        variant={p.how === 'visited' ? 'filled' : 'outlined'}
                        label={`${p.name} · ${p.how}${p.lastAt ? ` · ${formatDate(p.lastAt)}` : ''}${p.times > 1 ? ` · ×${p.times}` : ''}`} />
                    ))}
                  </Stack>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    {shown?.emptyText ?? '—'}
                  </Typography>
                )}
              </Box>
            )}
            {tab === 'Business Information' && (
              <Box>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>Business Information</Typography>
                <InfoRow label="Business Name" value={c.name} />
                <InfoRow label="Business Name (EN)" value={c.businessNameEn} />
                <InfoRow label="Company Type" value={c.companyType} />
                <InfoRow label="Language" value={c.classification} />
                <InfoRow label="Group" value={c.group} />
                <InfoRow label="Deal Value" value={c.dealValue ? formatMoney(Number(c.dealValue)) : '—'} />
              </Box>
            )}
            {TAB_KIND[tab] && (
              <Box>
                {tab === 'Deal' && (c.dealStages ?? []).length > 0 && (
                  <Box sx={{ mb: 2, p: 1, bgcolor: 'action.hover', borderRadius: 1 }}>
                    <Typography variant="caption" color="text.secondary">From Venio: </Typography>
                    {c.dealStages.map((s: string) => <Chip key={s} size="small" label={s} sx={{ mr: 0.5 }} />)}
                    {c.dealValue ? <Chip size="small" color="success" label={formatMoney(Number(c.dealValue))} /> : null}
                  </Box>
                )}
                <CustomerRecords customerId={c.id} kind={TAB_KIND[tab]} />
              </Box>
            )}
            {tab === 'Task' && <CustomerTasksTab customerId={c.id} olderCount={counts.task ?? 0} reloadKey={tasksSaved} onAdd={() => setFollowUpOpen(true)} />}
            {tab === 'Photo report' && <LeadPhotosTab leadId={c.id} />}
            {tab === 'Office Visit Reports' && <OfficeVisitReportsTab leadId={c.id} />}
            {tab === 'Conversations' && <LeadConversationsTab leadId={c.id} />}
            {tab === 'Zoho' && <ZohoHistoryTab customerId={c.id} />}
            {tab === 'WhatsApp' && <CustomerWhatsAppTab customerId={c.id} customerName={c.name} />}
            {QUOTE_KIND[tab] && <QuotationTab customerId={c.id} kind={QUOTE_KIND[tab]} />}
            {tab === 'Activity' && (
              <Box>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>Activity Overview</Typography>
                {Object.keys(counts).length === 0 ? (
                  <Typography variant="body2" color="text.secondary">No activity yet — add from the tabs (General Note/Task/Deal/…)</Typography>
                ) : (
                  <Grid container spacing={1}>
                    {Object.entries(counts).map(([k, v]) => (
                      <Grid item xs={6} sm={4} key={k}>
                        <Paper variant="outlined" sx={{ p: 1.5, textAlign: 'center' }}>
                          <Typography variant="h5" fontWeight={800} color="primary.main">{v}</Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>{k.replace('_', ' ')}</Typography>
                        </Paper>
                      </Grid>
                    ))}
                  </Grid>
                )}
                {/* Workflow Engine timeline (append-only) */}
                <DealTimeline entity="lead" entityId={c.id} />
              </Box>
            )}
            {!IMPLEMENTED.has(tab) && tab !== 'Activity' && (
              <Box sx={{ textAlign: 'center', py: 6, color: 'text.secondary' }}>
                <Typography variant="body2">The "{tab}" tab is coming in the next phase — the entity structure is already in the plan</Typography>
              </Box>
            )}
          </Paper>
        </Grid>

        {/* Right — Customer Details panel */}
        <Grid item xs={12} md={4}>
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Customer Details</Typography>
            {/* pipeline progress */}
            <Box sx={{ mb: 2 }}>
              <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                {PIPELINE.map((p, i) => (
                  <Typography key={p} variant="caption" fontWeight={i <= stageIdx ? 700 : 400} color={i <= stageIdx ? 'primary.main' : 'text.disabled'}>{PIPELINE_LABEL[p]}</Typography>
                ))}
              </Stack>
              <LinearProgress variant="determinate" value={((stageIdx + 1) / 3) * 100} sx={{ height: 8, borderRadius: 4 }} />
            </Box>
            <Divider sx={{ my: 1 }} />
            <Stack direction="row" spacing={1} sx={{ my: 1 }}>
              <Tooltip title={c.phone || 'no phone'}><span><IconButton size="small" aria-label={c.phone ? `Call ${c.phone}` : 'No phone number'} disabled={!c.phone} onClick={() => c.phone && (window.location.href = `tel:${c.phone}`)}><PhoneIcon fontSize="small" color={c.phone ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
              <Tooltip title={c.mobile || 'no mobile'}><span><IconButton size="small" aria-label={c.mobile ? `Send SMS to ${c.mobile}` : 'No mobile number'} disabled={!c.mobile} onClick={() => c.mobile && (window.location.href = `sms:${c.mobile}`)}><SmartphoneIcon fontSize="small" color={c.mobile ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
              <Tooltip title={c.email || 'no email'}><span><IconButton size="small" aria-label={c.email ? `Email ${c.email}` : 'No email address'} disabled={!c.email} onClick={() => c.email && (window.location.href = `mailto:${c.email}`)}><EmailIcon fontSize="small" color={c.email ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
            </Stack>
            {/* blank here, known elsewhere (the Facebook lead form, respond.io, WhatsApp): shown with where from (2026-12-12) */}
            <InfoRow label="Telephone" value={c.phone || foundElsewhere('phone')} />
            {zohoSentNothing(c) && (
              <Typography variant="caption" color="text.disabled" sx={{ display: 'block', textAlign: 'right', mt: -0.25 }}>Zoho sent no phone or email for this lead</Typography>
            )}
            <InfoRow label="Mobile" value={c.mobile} />
            <InfoRow label="Email" value={c.email || foundElsewhere('email')} />
            {/* further numbers, WhatsApp and the rest (#11, 2026-12-15); Telephone and Mobile above stay the main two */}
            <CustomerPhonesSection customerId={c.id} phones={c.phones} editable={!!c.phonesEditable} />
            <InfoRow label="Source Of Customer" value={c.source} />
            {/* from Zoho (owner, 2026-12-08): shown only when Zoho has them */}
            {c.zohoPlace?.city && <InfoRow label="City" value={c.zohoPlace.city} />}
            {c.zohoPlace?.country && <InfoRow label="Country" value={c.zohoPlace.country} />}
            {c.zohoPlace?.page && <InfoRow label="First web page" value={<WebPageLink url={c.zohoPlace.page} />} />}
            <InfoRow label="Interested In" value={c.interestedIn} />
            <Box sx={{ mt: 1 }}>
              <Typography variant="caption" color="text.secondary">Tags</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                {(c.tags ?? []).length ? c.tags.map((t: string) => <TagChip key={t} label={t} color={tagColor(t)} />) : <Typography variant="caption" color="text.disabled">—</Typography>}
              </Stack>
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {editOpen && <CustomerFormDialog id={c.id} onClose={() => setEditOpen(false)} onSaved={load} />}
      <OfficeVisitDialog open={convertOpen} onClose={() => setConvertOpen(false)} onSaved={() => { setConvertOpen(false); load(); }}
        prefill={officeVisitPrefillOf(c)} />
      {repeatOpen && (
        <CustomerRepeatDialog leadId={c.id}
          customer={{ name: c.name, agencyName: c.agency?.name ?? c.agencyName, phone: c.phone, mobile: c.mobile, interestedProjects: c.interestedProjects }}
          onClose={() => setRepeatOpen(false)}
          onSaved={(dealId) => { setRepeatOpen(false); navigate(`/deals?open=${dealId}`); }}
          onOpenDeal={(dealId) => navigate(`/deals?open=${dealId}`)} />
      )}
      <ContactLogDialog open={contactOpen} leadId={c.id} leadName={c.name} onClose={() => setContactOpen(false)} onSaved={() => { load(); setContactSaved((n) => n + 1); }} />
    </Box>
  );
}

/**
 * "Has anyone contacted this customer?" (Nina, 2026-12-12), from the same brief the Dashboard and
 * Online Leads read (api/src/common/lead-brief.ts): contacted or not, first and last and by whom, how
 * the seller was given, the next step, the deal, and the last five things written about the customer.
 */
function WhoContacted({ brief: b }: { brief: LeadBrief | null }) {
  const part = (label: string, value: React.ReactNode, wide = false) => (
    <Box sx={wide ? { gridColumn: '1 / -1' } : undefined}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ display: 'block' }}>{label}</Typography>
      {typeof value === 'string' ? <Typography variant="body2">{value}</Typography> : value}
    </Box>
  );
  return (
    <Paper variant="outlined" sx={{ p: 1.5, mt: 1.5 }}>
      <Typography variant="subtitle2" fontWeight={700} gutterBottom>Has anyone contacted this customer?</Typography>
      {!b ? (
        <Typography variant="body2" color="text.secondary">The contacts and reports could not be read just now. Reload the page to try again.</Typography>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
          {part('Contacted', <LeadContacted brief={b} />)}
          {part('Seller assigned', assignedText(b.assigned) + (b.assigned.rule ? ` (${b.assigned.rule})` : '') + (b.assigned.at ? ` · ${formatDate(b.assigned.at)}` : ''))}
          {part('Next step', <LeadNext brief={b} />)}
          {part('Deal', <LeadPipeline brief={b} />)}
          {part("Yesterday's and today's appointments", <LeadAppointments brief={b} />, true)}
          {part(`What was discussed${b.discussed.length ? ` (last ${b.discussed.length})` : ''}`, <LeadDiscussed brief={b} lines={12} />, true)}
        </Box>
      )}
    </Paper>
  );
}
