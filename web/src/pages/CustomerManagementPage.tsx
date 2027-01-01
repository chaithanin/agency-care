import { useEffect, useState, Fragment, type ReactNode } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Box, Typography, Paper, Stack, Tabs, Tab, Chip, TextField, InputAdornment, ToggleButtonGroup,
  ToggleButton, Table, TableHead, TableRow, TableCell, TableBody, IconButton, Tooltip,
  Button, Select, MenuItem, FormControl, InputLabel, TableSortLabel, Badge, CircularProgress, Menu, Fab, Slider, Collapse,
  Dialog, DialogTitle, DialogContent, DialogActions, Alert, useMediaQuery, Checkbox, ListItemText, Divider,
} from '@mui/material';
import ViewColumnIcon from '@mui/icons-material/ViewColumn';
import CancelIcon from '@mui/icons-material/Cancel';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import TuneIcon from '@mui/icons-material/Tune';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import AddIcon from '@mui/icons-material/Add';
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import EventAvailableIcon from '@mui/icons-material/EventAvailableRounded';
import CustomerFormDialog from '../components/CustomerFormDialog';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import TagChip from '../components/TagChip';
import TruncatedNotice from '../components/TruncatedNotice';
import { useTagVocabulary } from '../hooks/useTags';
import { useAuth } from '../auth/AuthContext';
import SearchIcon from '@mui/icons-material/Search';
import CloudSyncIcon from '@mui/icons-material/CloudSync';
import PeopleAltIcon from '@mui/icons-material/PeopleAlt';
import { api, errMsg } from '../api/client';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { leadRegistration } from '../utils/leadRegistration';
import { businessMonth } from '../utils/today';
import MonthCalendar from '../components/MonthCalendar';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { usePref } from '../hooks/usePref';
import { usePageState } from '../hooks/usePageState';
import { statusColor, statusLabel } from '../utils/status';
import { formatDateTime } from '../utils/format';
import ResponsiveFilters from '../components/ResponsiveFilters';
import StaffName from '../components/StaffName';
import { ORIGINS, ORIGIN_LABEL, arrivalOf } from '../utils/origin';
import { assignedChip, talksText, type LeadBrief } from '../utils/leadBrief';
import { countryHintText, fallbacksFor, officeVisitPrefillOf, type ContactFallback, type CountryHint, type VisitPrefill } from '../utils/leadDetails';
import { leadSourceOf, leadSourceText } from '../utils/leadSource';
import LeadContactCell from '../components/LeadContactCell';
import { phonesText, type CustomerPhone } from '../utils/customerPhones';
import LeadNationality from '../components/LeadNationality';
import LeadSourceCell from '../components/LeadSourceCell';
import { LeadAppointments, LeadDiscussed, LeadNext, LeadPipeline } from '../components/LeadBriefView';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { ExportOnly } from '../auth/exportAccess';

interface Row {
  id: string; name: string; companyType?: string; languageTag?: string; primaryType: string; status: string;
  ownerIds: string[]; ownerName?: string; dealStages: string[]; interestedIn?: string; tags: string[];
  phone?: string; mobile?: string; email?: string; satisfactionScore?: number;
  nationalId?: string; leadType?: string; source?: string;
  nextFollowUpAt?: string; lastContactedAt?: string; createdAt: string; updatedAt: string;
  ongoingAppointments: number; ongoingDealsClosed: number; conversationsThisYear: number; appointmentsThisYear: number;
  quotationStatus: string; salesOrderStatus: string; dealValue?: number; agencyName?: string; agencyId?: string;
  /** Photo Evidence on this customer — shown so Sales can see at a glance whether photos were uploaded */
  photoCount?: number;
  /** When the source (Zoho, Lead Ads, WhatsApp) says the lead arrived; the Created Date shows it (2026-12-12). */
  originalCreatedAt?: string | null; dataSource?: string | null; onlineChannel?: string | null;
  /** How the seller was given (lead-brief.ts assignedOf); absent when it could not be read. */
  assignedHow?: LeadBrief['assigned']['how']; assignedByName?: string | null; assignedAt?: string | null; assignedRule?: string | null;
  nationality?: string | null;
  /** The phone / email found elsewhere and the country somebody knows (2026-12-15); null = not read, absent on an agency row. */
  contactFallbacks?: ContactFallback[] | null; countryHint?: CountryHint | null;
  /** The customer's further numbers beside Telephone and Mobile (#11, 2026-12-15); null = not read. */
  phones?: CustomerPhone[] | null;
  /** The seller's reports, the deal and its stage, the next step, yesterday's and today's appointments; null = not read. */
  brief?: LeadBrief | null;
}
interface ListResp {
  total: number; page: number; limit: number; counts: Record<string, number>; items: Row[];
  /** The list reads at most `cap` leads. True = there are more, so `total` is not the whole set. */
  truncated?: boolean; cap?: number;
}

const PRIMARY = [{ k: 'all', l: 'All' }, { k: 'lead', l: 'Lead' }, { k: 'prospect', l: 'Prospect' }, { k: 'customer', l: 'Customer' }, { k: 'agency', l: 'Agency' }];
const SEGMENTS = [
  { k: 'all', l: 'All' }, { k: 'unassigned', l: 'Unassigned' }, { k: 'open_deals', l: 'Open Deals' }, { k: 'upcoming_followup', l: 'Upcoming Follow-up' },
  { k: 'pending_update', l: 'Pending Update' }, { k: 'ongoing', l: 'Ongoing' },
  { k: 'not_recently_contacted', l: 'Not Recently Contacted' }, { k: 'incomplete_qso', l: 'Incomplete Q/SO' },
];
const FOLLOWUP_OPTS = [
  { k: '', l: 'All' }, { k: '3', l: '> 3 days' }, { k: '7', l: '> 7 days' }, { k: '14', l: '> 14 days' },
  { k: '30', l: '> 30 days' }, { k: '90', l: '> 90 days' }, { k: 'none', l: 'No Follow-up' },
];
const RECENT_OPTS = [
  { k: '', l: 'All' }, { k: 'created', l: 'Recently Created' }, { k: 'recently_conversation', l: 'Recently Noted' },
  { k: 'recently_task', l: 'Recently Planned' }, { k: 'recently_deal', l: 'Recently Deal' },
  { k: 'recently_quotation', l: 'Recently Quotation' }, { k: 'recently_sales_order', l: 'Recently Sales Order' },
  { k: 'modified', l: 'Recently Modified' }, { k: 'never_visited', l: 'Never Visited' },
];
const AGE_SHORTCUTS = [
  { l: '< 1 month', min: '0', max: '1' }, { l: '1-6 months', min: '1', max: '6' },
  { l: '6-12 months', min: '6', max: '12' }, { l: '1-2 years', min: '12', max: '24' },
  { l: '2-5 years', min: '24', max: '60' }, { l: '> 5 years', min: '60', max: '' },
];
/** Where the lead came from (utils/leadSource.ts): the list keeps Zoho's Lead_Source in `source`. */
const sourceOf = (r: Row) => leadSourceOf({ leadType: r.leadType, onlineChannel: r.onlineChannel, dataSource: r.dataSource, leadSource: r.source });
/** A row's own brief, or nothing for an agency row and when it could not be read. */
const briefOf = (r: Row) => (r.id.startsWith('ag:') ? null : r.brief ?? null);
/** The cell for a part of the brief; a quiet dash when the brief is missing. */
const briefCell = (r: Row, part: (b: LeadBrief) => ReactNode) => {
  const b = briefOf(r);
  return b ? part(b) : <Typography variant="caption" color="text.disabled">—</Typography>;
};
/**
 * Auto, Manual or Registered beside the seller, a Manual or Registered one naming who entered it
 * ("Manual · Nina", owner 2026-12-15) from the customer's History; nothing without a seller or an entry.
 */
function assignedMark(r: Row) {
  const mark = r.ownerName && r.assignedHow
    ? assignedChip({ how: r.assignedHow, by: r.assignedByName ?? null, at: r.assignedAt ?? null, rule: r.assignedRule ?? undefined })
    : null;
  return mark && (
    <Tooltip title={mark.hint}>
      <Chip size="small" variant="outlined" label={mark.label} color={mark.label === 'Auto' ? 'info' : 'default'}
        sx={{ mt: 0.4, height: 18, fontSize: 10, maxWidth: 170 }} />
    </Tooltip>
  );
}
const langColor = (t?: string): any => ({ Eng: 'info', Tha: 'success', Rus: 'error', Ind: 'warning', Chi: 'secondary' }[t ?? ''] ?? 'default');
const LOST_REASONS = ['Lost Price', 'Lost Competitor', 'No Budget', 'Not Interested', 'Duplicate'];

/**
 * The owners' faces. `ownerName` is the owners' names joined with ", ", built from `ownerIds`
 * (EMPLOYEE ids) by customer-lead.service - which drops an id with no employee row, and keeps a
 * legacy free-text owner when nothing resolves. So a name is paired with the id at its position
 * only when the counts agree (the Leads report's rule); otherwise each face is looked up by name.
 */
function OwnerNames({ names, ids, inline }: { names: string; ids?: string[]; inline?: boolean }) {
  const list = names.split(',').map((n) => n.trim()).filter(Boolean);
  const idAt = (i: number) => (ids && ids.length === list.length ? ids[i] : undefined);
  return inline
    ? <>{list.map((n, i) => <Fragment key={`${n}-${i}`}>{i > 0 && ' '}<StaffName name={n} employeeId={idAt(i)} inline variant="caption" size={18} color="text.secondary" /></Fragment>)}</>
    : <Stack spacing={0.5} sx={{ maxWidth: 180 }}>{list.map((n, i) => <StaffName key={`${n}-${i}`} name={n} employeeId={idAt(i)} variant="caption" />)}</Stack>;
}

function relTime(d?: string): { text: string; overdue: boolean } {
  if (!d) return { text: '-', overdue: false };
  const diff = new Date(d).getTime() - Date.now();
  const days = Math.round(diff / 86400000);
  const overdue = diff < 0;
  const abs = Math.abs(days);
  let text: string;
  if (abs === 0) text = 'Today';
  else if (abs === 1) text = days > 0 ? 'Tomorrow' : 'Yesterday';
  else if (abs < 14) text = days > 0 ? `In ${abs} days` : `${abs} days ago`;
  else if (abs < 60) text = days > 0 ? `In ${Math.round(abs / 7)} weeks` : `${Math.round(abs / 7)} weeks ago`;
  else text = days > 0 ? `In ${Math.round(abs / 30)} months` : `${Math.round(abs / 30)} months ago`;
  return { text, overdue };
}
function ageStr(d: string): string {
  const ms = Date.now() - new Date(d).getTime();
  const days = Math.floor(ms / 86400000);
  const y = Math.floor(days / 365); const mo = Math.floor((days % 365) / 30); const dd = (days % 365) % 30;
  return [y ? `${y}y` : '', mo ? `${mo}mo` : '', `${dd}d`].filter(Boolean).join(' ');
}

export default function CustomerManagementPage() {
  const { user } = useAuth();
  // Business rule: only the Agency Support team may register new leads — Sales are not authorized.
  // Identify Agency Support the same way CustomerFormDialog does (login role OR employee position),
  // and keep the entry point for management/admins. Gate on the permanent `role`, not activeRole,
  // so the regulation binds to real Sales users regardless of any UI role switching.
  const _role = user?.role ?? '';
  const _pos = user?.employee?.position ?? '';
  const canRegisterLead =
    ['agency_support', 'agency_support_manager'].includes(_role) ||
    ['agency_support', 'agency_support_manager'].includes(_pos) ||
    ['manager', 'super_admin', 'admin'].includes(_role);
  // Owner, 2026-12-10: a seller sees their own customers and agencies, those of the deals they are
  // on, and a team leader their team — the server decides. "My team" / "In Company" mean nothing
  // more for them, so they choose between their own and everything they may see.
  const seesCompany = can(user, ADMIN_ROLES);
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  // Virtual rows sourced from Agencies use an "ag:" id — route them to the agency profile
  const isAgencyRow = (r: Row) => r.id.startsWith('ag:');
  const tabHint = sp.get('tab');
  const openRow = (r: Row) => navigate(isAgencyRow(r)
    ? `/agencies/${r.agencyId ?? r.id.slice(3)}`
    : `/customers/${r.id}${tabHint ? `?tab=${encodeURIComponent(tabHint)}` : ''}`);
  const isMobile = useMediaQuery('(max-width:600px)');
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [newLeadType, setNewLeadType] = useState<string | undefined>(undefined);
  useEffect(() => {
    const n = sp.get('new');
    if (!n) return;
    const q = new URLSearchParams(sp); q.delete('new'); setSp(q, { replace: true });
    // Honor the ?new= deep-link only for authorized registrants (Agency Support / management)
    if (!canRegisterLead) return;
    setNewLeadType(n === 'lead' ? 'online' : undefined); setFormOpen(true);
  }, [sp, setSp, canRegisterLead]);
  // "Customer visited the office" from the row (Nina, 2026-12-12): the customer page's Convert to
  // Office Visit form, prefilled from the customer the same way, without opening the customer first.
  const [visitFor, setVisitFor] = useState<VisitPrefill | null>(null);
  const [visitLoading, setVisitLoading] = useState<string | null>(null);
  const openVisit = async (r: Row) => {
    if (visitLoading) return;
    setVisitLoading(r.id);
    try { const { data } = await api.get(`/customer-leads/${r.id}`); setVisitFor(officeVisitPrefillOf(data)); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setVisitLoading(null); }
  };
  const visitButton = (r: Row, size: number) => (
    <Tooltip title="Customer visited the office">
      <span>
        <IconButton size="small" aria-label={`Customer ${r.name} visited the office`} sx={{ p: 0.2 }} disabled={!!visitLoading}
          onClick={(e) => { e.stopPropagation(); void openVisit(r); }}>
          {visitLoading === r.id ? <CircularProgress size={size - 2} /> : <EventAvailableIcon sx={{ fontSize: size }} color="primary" />}
        </IconButton>
      </span>
    </Tooltip>
  );
  // #5 Close Lead with a reason
  const [closeFor, setCloseFor] = useState<{ id: string; name: string } | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const [closing, setClosing] = useState(false);
  const [closeErr, setCloseErr] = useState('');
  const doCloseLead = async () => {
    if (!closeFor || closing) return;
    if (!closeReason) { setCloseErr('Select the reason for closing this lead'); return; }
    setClosing(true); setCloseErr('');
    try {
      await api.patch(`/customer-leads/${closeFor.id}`, { status: 'closed', lostReason: closeReason });
      setCloseFor(null); setCloseReason(''); load();
    } catch (e) { setCloseErr(errMsg(e)); }
    finally { setClosing(false); }
  };
  const [opts, setOpts] = useState<{ types: string[]; sources: string[]; tags: string[]; groups: string[]; classifications: string[]; interestedIn: string[] }>({ types: [], sources: [], tags: [], groups: [], classifications: [], interestedIn: [] });
  // Tag colours, so the chips in the list read the same as everywhere else
  const { tagColor } = useTagVocabulary('lead');
  const [cols, setColsState] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('cust_cols') || '{}'); } catch { return {}; }
  });
  const setCols = (c: Record<string, boolean>) => { setColsState(c); localStorage.setItem('cust_cols', JSON.stringify(c)); };
  // ซ่อนคอลัมน์รองที่ทำให้ตารางกว้างเกินจอโดยดีฟอลต์ — เปิดเพิ่มได้ที่เมนู Columns
  const DEFAULT_HIDDEN = new Set(['interestedIn', 'ongoing', 'thisYear', 'satisfaction', 'age', 'dealStage']);
  const show = (k: string) => (k in cols ? cols[k] !== false : !DEFAULT_HIDDEN.has(k));
  const [employees, setEmployees] = useState<{ id: string; name: string; code: string }[]>([]);

  // URL-synced state
  const primary = sp.get('primary') ?? 'all';
  const segment = sp.get('segment') ?? 'all';
  const scope = sp.get('scope') ?? 'company';
  const search = sp.get('search') ?? '';
  const fType = sp.get('type') ?? '';
  const fSource = sp.get('source') ?? '';
  // where the customer came FROM: Zoho, Lead Ads, WhatsApp, an import, or created here (2026-11-27)
  const fOrigin = sp.get('origin') ?? '';
  const fStatus = sp.get('status') ?? '';
  const fOwnerTags = sp.get('tags') ?? '';
  const fClassification = sp.get('classification') ?? '';
  const fGroup = sp.get('group') ?? '';
  const fOwner = sp.get('owner') ?? '';
  const fInterested = sp.get('interestedIn') ?? '';
  const fFollowup = sp.get('followup') ?? '';
  const fRecent = sp.get('recent') ?? '';
  const fFrom = sp.get('from') ?? '';
  const fTo = sp.get('to') ?? '';
  const fAgeMin = sp.get('ageMin') ?? '';
  const fAgeMax = sp.get('ageMax') ?? '';
  const sort = sp.get('sort') ?? 'updatedAt';
  const dir = sp.get('dir') ?? 'desc';
  // Server-side paging (UX-016) — rows beyond the first page used to be unreachable
  const page = Math.max(0, (Number(sp.get('page')) || 1) - 1);
  const [pageSize, setPageSize] = usePref<number>('customers.pageSize', 50);
  const [leftOpen, setLeftOpen] = usePageState('customers.leftOpen', !isMobile);
  const [expanded, setExpanded] = usePageState<string | null>('customers.expanded', null);

  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v); else n.delete(k);
    if (k !== 'page') n.delete('page'); // any filter change starts again from the first page
    setSp(n, { replace: true });
  };

  const load = () => {
    setLoading(true); setError('');
    const q: Record<string, string> = { primary, segment, scope, sort, dir, page: String(page + 1), limit: String(pageSize) };
    if (primary !== 'all') q.primaryType = primary;
    if (search) q.search = search;
    if (fType) q.type = fType;
    if (fSource) q.source = fSource;
    if (fOrigin) q.origin = fOrigin;
    if (fStatus) q.status = fStatus;
    if (fOwnerTags) q.tags = fOwnerTags;
    if (fClassification) q.classification = fClassification;
    if (fGroup) q.group = fGroup;
    if (fOwner) q.owner = fOwner;
    if (fInterested) q.interestedIn = fInterested;
    if (fFollowup) q.followup = fFollowup;
    if (fRecent) q.recent = fRecent;
    if (fFrom) q.from = fFrom;
    if (fTo) q.to = fTo;
    if (fAgeMin) q.ageMin = fAgeMin;
    if (fAgeMax) q.ageMax = fAgeMax;
    api.get<ListResp>('/customer-leads', { params: q })
      .then((r) => setData(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  };
  const [exporting, setExporting] = useState(false);
  // #8 — Export CSV: ดึงทุกหน้าตามตัวกรองปัจจุบัน (backend cap 200/หน้า) แล้วรวมเป็นไฟล์เดียว
  const exportCsv = async () => {
    setExporting(true);
    try {
      const q: Record<string, string> = { primary, segment, scope, sort, dir, limit: '200' };
      if (primary !== 'all') q.primaryType = primary;
      if (search) q.search = search;
      if (fType) q.type = fType; if (fSource) q.source = fSource; if (fOrigin) q.origin = fOrigin; if (fStatus) q.status = fStatus;
      if (fOwnerTags) q.tags = fOwnerTags; if (fClassification) q.classification = fClassification;
      if (fGroup) q.group = fGroup; if (fOwner) q.owner = fOwner; if (fInterested) q.interestedIn = fInterested;
      if (fFollowup) q.followup = fFollowup; if (fRecent) q.recent = fRecent;
      if (fFrom) q.from = fFrom; if (fTo) q.to = fTo; if (fAgeMin) q.ageMin = fAgeMin; if (fAgeMax) q.ageMax = fAgeMax;
      const all: Row[] = []; let page = 1; let total = Infinity;
      while (all.length < total && page <= 200) {
        q.page = String(page);
        const r = await api.get<ListResp>('/customer-leads', { params: q });
        const items = r.data.items ?? [];
        total = typeof r.data.total === 'number' ? r.data.total : all.length + items.length;
        all.push(...items);
        if (items.length < 200) break;
        page++;
      }
      const rowsOut = all.filter((l) => !String(l.id).startsWith('ag:'));
      const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const d = (s?: string) => (s ? new Date(s).toLocaleDateString('en-GB') : '');
      const head = ['Name', 'Phone', 'Mobile', 'Other numbers', 'Email', 'Found elsewhere', 'Nationality', 'Lead Type', 'Source', 'Came from', 'Owner', 'National ID', 'Type', 'Status', 'Agency', 'Deal', 'Seller report', 'Photos', 'Created Date', 'Last Updated'];
      const lines = rowsOut.map((l) => [
        l.name, l.phone, l.mobile, phonesText(l.phones), l.email,
        // a phone / email the record does not have, with where it was found (2026-12-15)
        [...fallbacksFor(l, 'phone'), ...fallbacksFor(l, 'email')].map((f) => `${f.value} (from ${f.from})`).join('; '),
        l.nationality || (l.countryHint ? countryHintText(l.countryHint) : ''),
        l.leadType, l.source, leadSourceText(sourceOf(l)), l.ownerName, l.nationalId,
        l.primaryType, l.status, l.agencyName,
        l.brief && !l.brief.restricted && l.brief.deal ? `${l.brief.deal.stage} ${l.brief.deal.bookingNo}` : '',
        l.brief && !l.brief.restricted ? talksText(l.brief) : '',
        l.photoCount ?? 0, d(arrivalOf(l).at), d(l.updatedAt),
      ].map(esc).join(','));
      const csv = '﻿' + [head.join(','), ...lines].join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a'); a.href = url; a.download = 'lead-registration.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { toast.error(errMsg(e)); } finally { setExporting(false); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [sp, pageSize]);
  useEffect(() => { api.get('/customer-leads/filter-options').then((r) => setOpts(r.data)).catch(() => {}); }, []);
  // `/employees` is @Roles('admin','closer'); this page is open to everyone, so a salesperson
  // got a 403 and an empty Owner filter. `options` returns the id/name/code this page uses.
  useEffect(() => { api.get('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => {}); }, []);

  const importVenio = async () => {
    setImporting(true);
    try { const r = await api.post<{ imported: number }>('/customer-leads/import-venio'); load(); toast.success(`Imported ${r.data.imported} records from Venio`); }
    catch (e) { toast.error(errMsg(e)); } finally { setImporting(false); }
  };

  const toggleSort = (col: string) => {
    if (sort === col) setParam('dir', dir === 'asc' ? 'desc' : 'asc');
    else { const n = new URLSearchParams(sp); n.set('sort', col); n.set('dir', 'asc'); n.delete('page'); setSp(n, { replace: true }); }
  };

  const counts = data?.counts ?? {};
  const [regFilter, setRegFilter] = usePageState<'all' | 'incomplete'>('customers.reg', 'all');
  // Calendar view (owner, stage 2) — follow-ups laid out by day, from the same rows as the list.
  const [ccView, setCcView] = usePageState<'list' | 'calendar'>('customers.ccView', 'list');
  const [ccMonth, setCcMonth] = usePageState('customers.ccMonth', () => businessMonth());
  const rows = (data?.items ?? []).filter(
    (r) => regFilter === 'all' || (!isAgencyRow(r) && !leadRegistration(r).complete),
  );
  const filtersActive = !!(search || fType || fSource || fOrigin || fStatus || fOwnerTags || fClassification || fGroup || fOwner || fInterested
    || fFollowup || fRecent || fFrom || fTo || fAgeMin || fAgeMax || primary !== 'all' || segment !== 'all' || regFilter !== 'all');
  const clearFilters = () => {
    const n = new URLSearchParams();
    for (const k of ['scope', 'sort', 'dir', 'tab']) { const v = sp.get(k); if (v) n.set(k, v); }
    setSp(n, { replace: true }); setRegFilter('all');
  };
  const visibleCols = 1 + COLUMNS.filter((c) => show(c.k)).length;
  const barFilterKeys = ['type', 'tags', 'source', 'origin', 'interestedIn', 'classification', 'group', 'owner', 'from', 'to', 'ageMin', 'ageMax', 'status'];
  const barFilterCount = [fType, fOwnerTags, fSource, fOrigin, fInterested, fClassification, fGroup, fOwner, fFrom, fTo, fStatus].filter(Boolean).length + (fAgeMin || fAgeMax ? 1 : 0);
  const clearBarFilters = () => { const n = new URLSearchParams(sp); [...barFilterKeys, 'page'].forEach((k) => n.delete(k)); setSp(n, { replace: true }); };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={2} flexWrap="wrap" useFlexGap>
        <Stack direction="row" alignItems="center" spacing={1}>
          <PeopleAltIcon color="primary" />
          <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.05rem', md: '1.5rem' } }}>Lead Registration</Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          <PageHistoryButton />
          <ExportOnly>
          <Button variant="outlined" onClick={exportCsv} disabled={exporting || !data?.total}>
            {exporting ? <CircularProgress size={16} /> : 'Export CSV'}
          </Button>
          </ExportOnly>
          <Button variant="outlined" startIcon={importing ? <CircularProgress size={16} /> : <CloudSyncIcon />} onClick={importVenio} disabled={importing}>
            Import from Venio
          </Button>
        </Stack>
      </Stack>

      {tabHint && (
        <Alert severity="info" sx={{ mb: 2 }} onClose={() => { sp.delete('tab'); setSp(sp, { replace: true }); }}>
          Select a customer to open their <strong>{tabHint}</strong>.
        </Alert>
      )}

      {/* Search + scope */}
      <Paper sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems="center">
          <TextField size="small" placeholder="Search name / company / email / phone / agency / tag" value={search}
            onChange={(e) => setParam('search', e.target.value)} sx={{ flexGrow: 1, minWidth: 260 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <ToggleButtonGroup size="small" exclusive value={scope} onChange={(_, v) => v && setParam('scope', v)}>
            <ToggleButton value="me">Me</ToggleButton>
            {seesCompany && <ToggleButton value="team">My team</ToggleButton>}
            <ToggleButton value="company">{seesCompany ? 'In Company' : 'Mine and my deals'}</ToggleButton>
          </ToggleButtonGroup>
          {/* กรองเฉพาะ lead ที่ข้อมูลยังไม่ครบ (registration) */}
          <ToggleButtonGroup size="small" exclusive value={regFilter} onChange={(_, v) => v && setRegFilter(v)}>
            <ToggleButton value="all">All</ToggleButton>
            <ToggleButton value="incomplete">Incomplete only</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
      </Paper>

      {/* Primary tabs */}
      <Tabs value={primary} onChange={(_, v) => setParam('primary', v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={{ mb: 1, minHeight: 40, '& .MuiTab-root': { minHeight: 40 } }}>
        {PRIMARY.map((p) => <Tab key={p.k} value={p.k} label={p.l} />)}
      </Tabs>

      {/* Mobile-only "Filters" toggle for the follow-up / recent panel */}
      {isMobile && (
        <Button fullWidth size="small" variant="outlined" startIcon={<TuneIcon />} onClick={() => setLeftOpen((o) => !o)} sx={{ mb: 1 }}>
          {leftOpen ? 'Hide filters' : 'Follow-up & filters'}
        </Button>
      )}

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexDirection: { xs: 'column', md: 'row' } }}>
        {/* Collapsible left filter panel */}
        <Box sx={{ position: 'relative', flexShrink: 0, width: { xs: leftOpen ? '100%' : 0, md: leftOpen ? 220 : 0 }, transition: 'width .2s' }}>
          <IconButton size="small" aria-label={leftOpen ? 'Hide filter panel' : 'Show filter panel'} onClick={() => setLeftOpen((o) => !o)} sx={{ display: { xs: 'none', md: 'inline-flex' }, position: 'absolute', top: 8, right: -14, zIndex: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', width: 24, height: 24 }}>
            {leftOpen ? <ChevronLeftIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
          </IconButton>
          {leftOpen && (
            <Paper sx={{ p: 1.5, width: { xs: '100%', md: 220 } }}>
              {primary === 'customer' && (
                <Box sx={{ mb: 2 }}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary">Location (km)</Typography>
                  <Slider size="small" min={0} max={10} value={10} disabled valueLabelDisplay="auto" />
                  <Typography variant="caption" color="text.disabled" sx={{ fontSize: 9 }}>Requires a GPS reference point</Typography>
                </Box>
              )}
              <Typography variant="caption" fontWeight={700}>{primary === 'all' ? 'Follow-up' : 'Customer Follow-up'}</Typography>
              <Stack sx={{ mb: 2, mt: 0.5 }}>
                {FOLLOWUP_OPTS.map((o) => (
                  <Box key={o.k} onClick={() => setParam('followup', o.k)} sx={{ cursor: 'pointer', py: 0.4, px: 1, borderRadius: 1, bgcolor: fFollowup === o.k ? 'action.selected' : 'transparent', display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="body2">{o.l}</Typography>{fFollowup === o.k && <Typography color="primary">✓</Typography>}
                  </Box>
                ))}
              </Stack>
              <Typography variant="caption" fontWeight={700}>{primary === 'all' ? 'Filter' : 'Customer Filter'}</Typography>
              <Stack sx={{ mt: 0.5 }}>
                {RECENT_OPTS.map((o) => (
                  <Box key={o.k} onClick={() => setParam('recent', o.k)} sx={{ cursor: 'pointer', py: 0.4, px: 1, borderRadius: 1, bgcolor: fRecent === o.k ? 'action.selected' : 'transparent', display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="body2">{o.l}</Typography>{fRecent === o.k && <Typography color="primary">✓</Typography>}
                  </Box>
                ))}
              </Stack>
            </Paper>
          )}
        </Box>

        {/* Main content */}
        <Box sx={{ flex: 1, minWidth: 0 }}>
      {/* Smart segment tabs with count badges */}
      <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        {SEGMENTS.map((s) => (
          <Chip key={s.k} clickable color={segment === s.k ? 'primary' : 'default'} variant={segment === s.k ? 'filled' : 'outlined'}
            onClick={() => setParam('segment', s.k)}
            label={<Stack direction="row" spacing={0.7} alignItems="center"><span>{s.l}</span><Badge badgeContent={counts[s.k] ?? 0} color={segment === s.k ? 'default' : 'primary'} max={999} sx={{ '& .MuiBadge-badge': { position: 'static', transform: 'none' } }} /></Stack>} />
        ))}
      </Stack>

      {/* Filter bar — wraps on desktop; on mobile it moves into a bottom sheet (UX-012) */}
      <Box sx={{ mb: 2 }}>
      <ResponsiveFilters activeCount={barFilterCount} onClear={clearBarFilters}>
      <Paper sx={{ p: 1.5 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center"
          sx={{ '& > *': { flexShrink: 0 } }}>
          <MultiFilterSelect label="Type" value={fType} options={opts.types.length ? opts.types : ['Individual', 'Business']} onChange={(v) => setParam('type', v)} />
          <MultiFilterSelect label="Tags" value={fOwnerTags} options={opts.tags} onChange={(v) => setParam('tags', v)} />
          <MultiFilterSelect label="Source" value={fSource} options={opts.sources} onChange={(v) => setParam('source', v)} />
          <MultiFilterSelect label="Came from" value={fOrigin} options={ORIGINS.map((o) => o.key)} labels={ORIGIN_LABEL} onChange={(v) => setParam('origin', v)} />
          <MultiFilterSelect label="Interested In" value={fInterested} options={opts.interestedIn} onChange={(v) => setParam('interestedIn', v)} />
          <MultiFilterSelect label="Language" value={fClassification} options={opts.classifications.length ? opts.classifications : ['Chi', 'Eng', 'Ind', 'Rus', 'Tha']} onChange={(v) => setParam('classification', v)} />
          <MultiFilterSelect label="Group" value={fGroup} options={opts.groups} onChange={(v) => setParam('group', v)} />
          {primary === 'all' && <FilterSelect label="Owner" value={employees.find((e) => e.id === fOwner)?.name ?? ''} options={employees.map((e) => e.name)} onChange={(name) => setParam('owner', employees.find((e) => e.name === name)?.id ?? '')} />}
          <TextField size="small" type="date" label="From" value={fFrom} InputLabelProps={{ shrink: true }}
            onChange={(e) => setParam('from', e.target.value)} sx={{ width: 150 }} />
          <TextField size="small" type="date" label="To" value={fTo} InputLabelProps={{ shrink: true }}
            onChange={(e) => setParam('to', e.target.value)} sx={{ width: 150 }} />
          <AgeFilter min={fAgeMin} max={fAgeMax} onChange={(mn, mx) => { setParam('ageMin', mn); setParam('ageMax', mx); }} />
          <FormControl size="small" sx={{ minWidth: 120 }}>
            <InputLabel>Status</InputLabel>
            <Select label="Status" value={fStatus} onChange={(e) => setParam('status', e.target.value)}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="active">Active</MenuItem>
              <MenuItem value="ended">Ended</MenuItem>
              <MenuItem value="closed">Closed</MenuItem>
            </Select>
          </FormControl>
          <ColumnChooser cols={cols} setCols={setCols} />
          <Typography variant="caption" color="text.secondary">
            {data?.total ?? 0}{data?.truncated ? '+' : ''} records
          </Typography>
        </Stack>
      </Paper>
      </ResponsiveFilters>
      </Box>

      {/* The list reads at most `cap` leads, and `total` plus the page count are worked out from
          those rows — so a cut list reported a wrong total with nothing on screen to say so. */}
      {data?.truncated && <TruncatedNotice cap={data.cap ?? 3000} what="leads" />}


      {/*
        Calendar view (owner, stage 2 — one of the seven "calendar view" asks). What a customer-care
        calendar is actually for is seeing WHEN the follow-ups fall, so that is what it plots: the
        next follow-up date. Rows with no follow-up set are counted in the header rather than
        dropped, because "40 in this month · 118 with no date" is the real state of the list and
        quietly hiding the 118 would make the calendar disagree with the table below it.
      */}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <ToggleButtonGroup size="small" exclusive value={ccView} onChange={(_, v) => { if (v) setCcView(v); }}>
          <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
          <ToggleButton value="calendar" aria-label="Follow-up calendar"><CalendarMonthIcon fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary">
          {ccView === 'calendar' ? 'Follow-ups due, from the same rows as the list' : `${rows.length} customers`}
        </Typography>
      </Stack>

      {ccView === 'calendar' && (
        <Box sx={{ mb: 2 }}>
          <MonthCalendar
            month={ccMonth}
            onMonthChange={setCcMonth}
            items={rows.map((r) => ({
              id: String(r.id),
              date: r.nextFollowUpAt ?? null,
              label: r.name || r.phone || 'Customer',
              sub: r.status ?? null,
              color: 'primary' as const,
            }))}
            emptyHint="No follow-ups fall in this month. The filters above apply here too."
          />
        </Box>
      )}

      {/* Table — height-limited scroll box: horizontal/vertical scrollbars always reachable + sticky header */}
      <Paper sx={{ overflow: 'auto', maxHeight: { xs: 'none', md: 'calc(100vh - 300px)' } }}>
        {loading ? (
          isMobile ? <ListSkeleton rows={6} /> : <Table size="small"><TableBody><TableSkeleton cols={visibleCols} /></TableBody></Table>
        ) : error ? (
          <Box sx={{ px: 1.5 }}><LoadError what="leads" error={error} onRetry={load} /></Box>
        ) : rows.length === 0 ? (
          filtersActive ? (
            <EmptyState icon={<PeopleAltIcon />} title="No matching leads" message="Nothing matches these filters or this search. Try clearing some of them."
              onCreate={clearFilters} createLabel="Clear filters" />
          ) : (
            <EmptyState icon={<PeopleAltIcon />} title="No leads yet" message="Register a new lead, or import customer data from Venio."
              onCreate={canRegisterLead ? () => setFormOpen(true) : undefined} createLabel="Register lead"
              onImport={importVenio} importLabel="Import from Venio" />
          )
        ) : isMobile ? (
          /* ── Mobile: card view ── */
          <Stack spacing={1} sx={{ p: 1 }}>
            {rows.map((r) => {
              const fu = relTime(r.nextFollowUpAt);
              return (
                <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                    <Box sx={{ minWidth: 0, flex: 1 }} onClick={() => openRow(r)}>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Typography variant="subtitle2" fontWeight={700} noWrap>{r.name}</Typography>
                        {isAgencyRow(r) ? <Chip size="small" label="Agency" color="secondary" sx={{ height: 16, fontSize: 9 }} /> : <Chip size="small" label={r.languageTag || 'N/A'} color={langColor(r.languageTag)} sx={{ height: 16, fontSize: 9 }} />}
                      </Stack>
                      {r.agencyName && <Typography variant="caption" color="text.secondary" display="block" noWrap>{r.agencyName}</Typography>}
                    </Box>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexShrink={0}>
                      <Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status)} sx={{ height: 18, fontSize: 10 }} />
                      {!isAgencyRow(r) && visitButton(r, 16)}
                      {r.status === 'active' && !isAgencyRow(r) && (
                        <Tooltip title="Close / Lost (reason required)">
                          <IconButton size="small" aria-label={`Close lead ${r.name}`} sx={{ p: 0.2 }} onClick={() => { setCloseReason(''); setCloseErr(''); setCloseFor({ id: r.id, name: r.name }); }}>
                            <CancelIcon sx={{ fontSize: 16 }} color="warning" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Stack>
                  </Stack>

                  <Stack direction="row" spacing={0.5} mt={0.5} alignItems="flex-start">
                    {/* the numbers and the email written out, and those found elsewhere (2026-12-15) */}
                    <Box sx={{ minWidth: 0 }}><LeadContactCell c={r} /></Box>
                    <Box flex={1} />
                    {!isAgencyRow(r) && (
                      <IconButton size="small" aria-label={expanded === r.id ? 'Hide company contacts' : 'Show company contacts'} aria-expanded={expanded === r.id} onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                        {expanded === r.id ? <KeyboardArrowUpIcon fontSize="small" /> : <KeyboardArrowDownIcon fontSize="small" />}
                      </IconButton>
                    )}
                  </Stack>

                  {r.dealStages.length > 0 && (
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                      {r.dealStages.map((s) => <Chip key={s} size="small" variant="outlined" label={s} sx={{ height: 18, fontSize: 10 }} />)}
                    </Stack>
                  )}

                  {!isAgencyRow(r) && (
                    <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap mt={0.75} alignItems="center">
                      <Box sx={{ minWidth: 0 }}><LeadSourceCell s={sourceOf(r)} /></Box>
                      {(r.nationality || r.countryHint) && (
                        <Typography variant="caption" color="text.secondary">Nationality: <LeadNationality nationality={r.nationality} countryHint={r.countryHint} /></Typography>
                      )}
                    </Stack>
                  )}
                  {(() => {
                    const b = briefOf(r);
                    return b && !b.restricted && (b.deal || b.discussed.length > 0 || !!b.appointments?.length) && (
                      <Stack spacing={0.5} mt={0.75} onClick={(e) => e.stopPropagation()}>
                        {b.deal && <Box><Typography variant="caption" color="text.secondary">Deal</Typography><LeadPipeline brief={b} /></Box>}
                        {!!b.appointments?.length && <LeadAppointments brief={b} />}
                        {b.discussed.length > 0 && <LeadDiscussed brief={b} lines={3} />}
                      </Stack>
                    );
                  })()}

                  <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap mt={0.75} alignItems="center">
                    {r.ownerName && <Typography variant="caption" color="text.secondary" component="span"><OwnerNames names={r.ownerName} ids={r.ownerIds} inline /></Typography>}
                    {assignedMark(r)}
                    {r.interestedIn && <Typography variant="caption" color="text.secondary">🎯 {r.interestedIn}</Typography>}
                    <Typography variant="caption" color="text.secondary">💬{r.conversationsThisYear} 📅{r.appointmentsThisYear}</Typography>
                    {r.satisfactionScore != null && <Typography variant="caption" color="text.secondary">⭐{r.satisfactionScore}</Typography>}
                  </Stack>
                  {r.nextFollowUpAt && (
                    <Typography variant="caption" fontWeight={700} color={fu.overdue ? 'error.main' : 'text.secondary'} display="block" mt={0.5}>
                      Next follow-up: {fu.text}
                    </Typography>
                  )}

                  <Collapse in={expanded === r.id} unmountOnExit><Box mt={1}><SubContacts customerId={r.id} /></Box></Collapse>
                </Paper>
              );
            })}
          </Stack>
        ) : (
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap' } }}>
                <TableCell><TableSortLabel active={sort === 'name'} direction={sort === 'name' ? (dir as any) : 'asc'} onClick={() => toggleSort('name')}>Name</TableSortLabel></TableCell>
                {show('contact') && <TableCell>Contact</TableCell>}
                {show('nationality') && <TableCell>Nationality</TableCell>}
                {show('source') && <TableCell>Source</TableCell>}
                {show('report') && <TableCell sx={{ minWidth: 220 }}>Seller report</TableCell>}
                {show('deal') && <TableCell>Deal</TableCell>}
                {show('appointments') && <TableCell sx={{ minWidth: 180 }}>Appointments</TableCell>}
                {show('dealStage') && <TableCell>Deal Stage</TableCell>}
                {show('interestedIn') && <TableCell>Interested In</TableCell>}
                {show('owner') && <TableCell>Owner</TableCell>}
                {show('ongoing') && <TableCell align="center">Ongoing</TableCell>}
                {show('thisYear') && <TableCell align="center">This Year</TableCell>}
                {show('nextFollowUp') && <TableCell><TableSortLabel active={sort === 'nextFollowUpAt'} direction={dir as any} onClick={() => toggleSort('nextFollowUpAt')}>Next Follow-up</TableSortLabel></TableCell>}
                {show('satisfaction') && <TableCell align="center">Satisfaction</TableCell>}
                {show('age') && <TableCell><TableSortLabel active={sort === 'createdAt'} direction={dir as any} onClick={() => toggleSort('createdAt')}>Age</TableSortLabel></TableCell>}
                {show('created') && <TableCell><TableSortLabel active={sort === 'createdAt'} direction={sort === 'createdAt' ? (dir as any) : 'asc'} onClick={() => toggleSort('createdAt')}>Created Date</TableSortLabel></TableCell>}
                {show('lastUpdated') && <TableCell><TableSortLabel active={sort === 'updatedAt'} direction={dir as any} onClick={() => toggleSort('updatedAt')}>Last Updated</TableSortLabel></TableCell>}
                {show('photos') && <TableCell align="center">Photos</TableCell>}
                {show('status') && <TableCell>Status</TableCell>}
                {show('registration') && <TableCell>Registration</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => {
                const fu = relTime(r.nextFollowUpAt);
                return (
                  <Fragment key={r.id}>
                  <TableRow hover sx={{ cursor: 'pointer', '& td': { borderBottom: expanded === r.id ? 'none' : undefined } }} onClick={() => openRow(r)}>
                    <TableCell>
                      {/* The tags used to be three anonymous 3px bars: a reader could tell a lead
                          had tags but never which ones. Named chips in each tag's own colour. */}
                      {r.tags.length > 0 && (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.3, mb: 0.4 }}>
                          {r.tags.slice(0, 3).map((tg) => <TagChip key={tg} label={tg} color={tagColor(tg)} />)}
                          {r.tags.length > 3 && (
                            <Tooltip title={r.tags.slice(3).join(', ')}>
                              <Typography variant="caption" color="text.secondary">+{r.tags.length - 3}</Typography>
                            </Tooltip>
                          )}
                        </Box>
                      )}
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        {!isAgencyRow(r) && (
                          <IconButton size="small" aria-label={expanded === r.id ? 'Hide company contacts' : 'Show company contacts'} aria-expanded={expanded === r.id} sx={{ p: 0 }} onClick={(e) => { e.stopPropagation(); setExpanded(expanded === r.id ? null : r.id); }}>
                            {expanded === r.id ? <KeyboardArrowUpIcon fontSize="small" /> : <KeyboardArrowDownIcon fontSize="small" />}
                          </IconButton>
                        )}
                        <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 150 }}>{r.name}</Typography>
                        {isAgencyRow(r) ? <Chip size="small" label="Agency" color="secondary" sx={{ height: 16, fontSize: 9 }} /> : <Chip size="small" label={r.languageTag || 'N/A'} color={langColor(r.languageTag)} sx={{ height: 16, fontSize: 9 }} />}
                      </Stack>
                      {r.agencyName && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', maxWidth: 180 }}>{r.agencyName}</Typography>}
                    </TableCell>
                    {/* the numbers and the email written out, and those found elsewhere (owner, 2026-12-15) */}
                    {show('contact') && <TableCell onClick={(e) => e.stopPropagation()}><LeadContactCell c={r} /></TableCell>}
                    {show('nationality') && <TableCell>
                      <Typography variant="caption">
                        {isAgencyRow(r) ? '—' : (r.nationality || r.countryHint ? <LeadNationality nationality={r.nationality} countryHint={r.countryHint} /> : '—')}
                      </Typography>
                    </TableCell>}
                    {show('source') && <TableCell sx={{ maxWidth: 200 }}>
                      {isAgencyRow(r) ? <Typography variant="caption" color="text.disabled">—</Typography> : <LeadSourceCell s={sourceOf(r)} />}
                    </TableCell>}
                    {/* the newest reports, and a way to correct them: the General Note tab edits a note (owner, 2026-12-15) */}
                    {show('report') && <TableCell sx={{ maxWidth: 300 }}>
                      {briefCell(r, (b) => (
                        <Box>
                          <LeadDiscussed brief={b} lines={3} />
                          {!b.restricted && (
                            <Button size="small" sx={{ p: 0, minWidth: 0, fontSize: 11 }}
                              onClick={(e) => { e.stopPropagation(); navigate(`/customers/${r.id}?tab=${encodeURIComponent('General Note')}`); }}>
                              {b.discussed.length ? 'Open or edit the notes' : 'Write a note'}
                            </Button>
                          )}
                        </Box>
                      ))}
                    </TableCell>}
                    {/* sold, holding or open: the newest deal and its stage (owner, 2026-12-15) */}
                    {show('deal') && <TableCell>{briefCell(r, (b) => <LeadPipeline brief={b} />)}</TableCell>}
                    {/* yesterday's and today's appointments, then the next planned step (owner, 2026-12-15) */}
                    {show('appointments') && <TableCell>{briefCell(r, (b) => (
                      <Stack spacing={0.5}>
                        <LeadAppointments brief={b} />
                        {!b.restricted && <Box><Typography variant="caption" color="text.secondary">Next</Typography><LeadNext brief={b} /></Box>}
                      </Stack>
                    ))}</TableCell>}
                    {show('dealStage') && <TableCell>
                      <Stack direction="row" spacing={0.3} flexWrap="wrap" useFlexGap sx={{ maxWidth: 160 }}>
                        {r.dealStages.length ? r.dealStages.map((s) => <Chip key={s} size="small" variant="outlined" label={s} sx={{ height: 18, fontSize: 10 }} />) : <span>-</span>}
                      </Stack>
                    </TableCell>}
                    {show('interestedIn') && <TableCell><Typography variant="caption">{r.interestedIn || '-'}</Typography></TableCell>}
                    {show('owner') && <TableCell>
                      {r.ownerName
                        ? <OwnerNames names={r.ownerName} ids={r.ownerIds} />
                        : <Chip size="small" label="Unassigned" color="warning" variant="outlined" sx={{ height: 20, fontSize: 10 }} />}
                      {/* Auto / Manual / Registered: how the seller was given (Nina, 2026-12-12), and by whom (2026-12-15) */}
                      {assignedMark(r)}
                    </TableCell>}
                    {show('ongoing') && <TableCell align="center"><Typography variant="caption">{r.ongoingAppointments > 0 ? `📅${r.ongoingAppointments}` : ''} {r.ongoingDealsClosed > 0 ? `🤝${r.ongoingDealsClosed}` : (r.ongoingAppointments === 0 ? '-' : '')}</Typography></TableCell>}
                    {show('thisYear') && <TableCell align="center"><Typography variant="caption">💬{r.conversationsThisYear} 📅{r.appointmentsThisYear}</Typography></TableCell>}
                    {show('nextFollowUp') && <TableCell>
                      {r.nextFollowUpAt ? (
                        <Box>
                          <Typography variant="caption" fontWeight={700} color={fu.overdue ? 'error.main' : 'text.primary'}>{fu.text}</Typography>
                          <Typography variant="caption" color="text.disabled" sx={{ display: 'block', fontSize: 10 }}>{formatDateTime(r.nextFollowUpAt)}</Typography>
                        </Box>
                      ) : '-'}
                    </TableCell>}
                    {show('satisfaction') && <TableCell align="center"><Typography variant="caption">{r.satisfactionScore != null ? `⭐${r.satisfactionScore}` : '-'}</Typography></TableCell>}
                    {show('age') && <TableCell><Typography variant="caption" noWrap>{ageStr(arrivalOf(r).at)}</Typography></TableCell>}
                    {/* when the lead ARRIVED, with the time (Nina, 2026-12-12): the source's own time when an import kept it */}
                    {show('created') && <TableCell>{(() => {
                      const a = arrivalOf(r);
                      const shown = <Typography variant="caption" noWrap>{formatDateTime(a.at)}</Typography>;
                      return a.note ? <Tooltip title={a.note}>{shown}</Tooltip> : shown;
                    })()}</TableCell>}
                    {show('lastUpdated') && <TableCell><Typography variant="caption" noWrap>{relTime(r.updatedAt).text}</Typography></TableCell>}
                    {show('status') && <TableCell onClick={(e) => e.stopPropagation()}>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status)} sx={{ height: 18, fontSize: 10 }} />
                        {!isAgencyRow(r) && visitButton(r, 15)}
                        {r.status === 'active' && !isAgencyRow(r) && (
                          <Tooltip title="Close / Lost (reason required)">
                            <IconButton size="small" aria-label={`Close lead ${r.name}`} sx={{ p: 0.2 }} onClick={() => { setCloseReason(''); setCloseErr(''); setCloseFor({ id: r.id, name: r.name }); }}>
                              <CancelIcon sx={{ fontSize: 15 }} color="warning" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                    </TableCell>}
                    {show('photos') && <TableCell align="center">
                      {isAgencyRow(r) ? <Typography variant="caption" color="text.disabled">—</Typography> : (r.photoCount ?? 0) > 0 ? (
                        <Tooltip title={`${r.photoCount} photo${r.photoCount === 1 ? '' : 's'} — open Photo report`}>
                          <Chip size="small" variant="outlined" icon={<PhotoCameraRoundedIcon sx={{ fontSize: 14 }} />} label={r.photoCount}
                            aria-label={`${r.photoCount} photo${r.photoCount === 1 ? '' : 's'} for ${r.name}, open Photo report`}
                            onClick={(e) => { e.stopPropagation(); navigate(`/customers/${r.id}?tab=${encodeURIComponent('Photo report')}`); }}
                            sx={{ height: 20, fontSize: 11, cursor: 'pointer' }} />
                        </Tooltip>
                      ) : (
                        <Tooltip title="No photos yet — open Photo report to add one">
                          <Typography variant="caption" color="text.disabled" sx={{ cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); navigate(`/customers/${r.id}?tab=${encodeURIComponent('Photo report')}`); }}>—</Typography>
                        </Tooltip>
                      )}
                    </TableCell>}
                    {show('registration') && <TableCell>
                      {isAgencyRow(r) ? <Typography variant="caption" color="text.disabled">—</Typography> : (() => {
                        const reg = leadRegistration(r);
                        return reg.complete
                          ? <Chip size="small" color="success" label="Registered" sx={{ height: 18, fontSize: 10 }} />
                          : <Tooltip title={`Missing: ${reg.missing.join(', ')}`}>
                              <Chip size="small" color="warning" variant="outlined" label={`Incomplete (${reg.missing.length})`} sx={{ height: 18, fontSize: 10 }} />
                            </Tooltip>;
                      })()}
                    </TableCell>}
                  </TableRow>
                  {!isAgencyRow(r) && (
                  <TableRow>
                    <TableCell colSpan={visibleCols} sx={{ py: 0, borderBottom: expanded === r.id ? undefined : 'none' }}>
                      <Collapse in={expanded === r.id} unmountOnExit>
                        <SubContacts customerId={r.id} />
                      </Collapse>
                    </TableCell>
                  </TableRow>
                  )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Paper>
      {data && !loading && !error && (
        <TablePager count={data.total ?? 0} page={page} rowsPerPage={pageSize}
          onPageChange={(_, p) => setParam('page', p > 0 ? String(p + 1) : '')}
          onRowsPerPageChange={(e) => { setPageSize(parseInt(e.target.value, 10)); setParam('page', ''); }} />
      )}
        </Box>
      </Box>

      {/* Floating create button — only Agency Support (and management) may register new leads */}
      {canRegisterLead && (
        <Tooltip title="Register new lead">
          <Fab color="primary" aria-label="Register new lead" onClick={() => setFormOpen(true)} sx={{ position: 'fixed', bottom: 'calc(24px + var(--page-bar-bottom-h, 0px))', right: 24 }}>
            <AddIcon />
          </Fab>
        </Tooltip>
      )}
      {canRegisterLead && formOpen && <CustomerFormDialog presetLeadType={newLeadType} onClose={() => { setFormOpen(false); setNewLeadType(undefined); }} onSaved={load} />}
      <OfficeVisitDialog open={!!visitFor} prefill={visitFor} onClose={() => setVisitFor(null)} onSaved={load} />

      {/* #5 Close Lead with a required reason */}
      <Dialog open={!!closeFor} onClose={() => setCloseFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>Close Lead / Lost</DialogTitle>
        <DialogContent>
          {closeErr && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setCloseErr('')}>{closeErr}</Alert>}
          <Typography variant="body2" color="text.secondary" mb={1.5} noWrap>{closeFor?.name}</Typography>
          <Alert severity="warning" sx={{ mb: 1.5 }}>A reason is required before closing (kept for history)</Alert>
          <FormControl size="small" fullWidth required>
            <InputLabel>Reason (Closed Reason)</InputLabel>
            <Select label="Reason (Closed Reason)" value={closeReason} onChange={(e) => setCloseReason(e.target.value)}>
              {LOST_REASONS.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
            </Select>
          </FormControl>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCloseFor(null)} disabled={closing}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={doCloseLead} disabled={closing || !closeReason}>Confirm Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// Expanded row → sub-contacts of the company (contact records)
function SubContacts({ customerId }: { customerId: string }) {
  const [contacts, setContacts] = useState<{ id: string; data: any }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const isMobile = useMediaQuery('(max-width:600px)');
  useEffect(() => {
    api.get(`/customer-leads/${customerId}/records`, { params: { kind: 'contact' } })
      .then((r) => setContacts(r.data ?? [])).catch(() => {}).finally(() => setLoaded(true));
  }, [customerId]);
  return (
    <Box sx={{ py: 1, pl: { xs: 0, sm: 4 }, bgcolor: 'action.hover' }}>
      <Typography variant="caption" fontWeight={700} color="text.secondary">Company Contacts</Typography>
      {!loaded ? <CircularProgress size={16} sx={{ ml: 1 }} />
        : contacts.length === 0 ? <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>No contacts yet — add them on the detail page, Contact tab</Typography>
        : isMobile ? (
          <Stack spacing={0.5} mt={0.5}>
            {contacts.map((c) => (
              <Box key={c.id} sx={{ borderLeft: '2px solid', borderColor: 'divider', pl: 1 }}>
                <Typography variant="caption" fontWeight={600} display="block">{c.data?.name || '—'}{c.data?.position ? ` · ${c.data.position}` : ''}</Typography>
                <Typography variant="caption" color="text.secondary" display="block">{c.data?.phone || c.data?.email || '—'}{c.data?.birthdate ? ` · 🎂 ${c.data.birthdate}` : ''}</Typography>
              </Box>
            ))}
          </Stack>
        ) : (
          <Table size="small" sx={{ mt: 0.5 }}>
            <TableHead><TableRow sx={{ '& th': { fontSize: 10, fontWeight: 700, py: 0.3 } }}>
              <TableCell>Contact Name</TableCell><TableCell>Position</TableCell><TableCell>Contact</TableCell><TableCell>Birthdate</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {contacts.map((c) => (
                <TableRow key={c.id}>
                  <TableCell sx={{ py: 0.3 }}><Typography variant="caption">{c.data?.name || '—'}</Typography></TableCell>
                  <TableCell sx={{ py: 0.3 }}><Typography variant="caption">{c.data?.position || '—'}</Typography></TableCell>
                  <TableCell sx={{ py: 0.3 }}><Typography variant="caption">{c.data?.phone || c.data?.email || '—'}</Typography></TableCell>
                  <TableCell sx={{ py: 0.3 }}><Typography variant="caption">{c.data?.birthdate || '—'}</Typography></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
    </Box>
  );
}

function AgeFilter({ min, max, onChange }: { min: string; max: string; onChange: (min: string, max: string) => void }) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const active = min || max;
  const label = active ? `Age: ${min || 0}-${max || '∞'}mo` : 'Age';
  const rng: [number, number] = [Number(min) || 0, max ? Number(max) : 120];
  return (
    <>
      <Button size="small" variant={active ? 'contained' : 'outlined'} onClick={(e) => setAnchor(e.currentTarget)}>{label}</Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <Box sx={{ px: 2.5, py: 1, width: 260 }} onClick={(e) => e.stopPropagation()}>
          <Typography variant="caption" color="text.secondary">Age range (months)</Typography>
          <Slider size="small" value={rng} min={0} max={120} step={1} valueLabelDisplay="auto"
            marks={[{ value: 0, label: '0' }, { value: 30, label: '30' }, { value: 90, label: '90' }, { value: 120, label: '120+' }]}
            onChange={(_, v) => { const [a, b] = v as number[]; onChange(a > 0 ? String(a) : '', b < 120 ? String(b) : ''); }} />
        </Box>
        <Divider />
        <MenuItem onClick={() => { onChange('', ''); setAnchor(null); }}><em>All ages</em></MenuItem>
        {AGE_SHORTCUTS.map((s) => (
          <MenuItem key={s.l} selected={min === s.min && max === s.max} onClick={() => { onChange(s.min, s.max); setAnchor(null); }}>{s.l}</MenuItem>
        ))}
      </Menu>
    </>
  );
}

function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  return (
    <>
      <Button size="small" variant={value ? 'contained' : 'outlined'} onClick={(e) => setAnchor(e.currentTarget)}>
        {label}{value ? `: ${value}` : ''}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} PaperProps={{ sx: { maxHeight: 400 } }}>
        <MenuItem onClick={() => { onChange(''); setAnchor(null); }}><em>All</em></MenuItem>
        {options.map((o) => <MenuItem key={o} selected={o === value} onClick={() => { onChange(o); setAnchor(null); }}>{o}</MenuItem>)}
      </Menu>
    </>
  );
}

// multi-select filter with Select All
function MultiFilterSelect({ label, value, options, onChange, labels }: { label: string; value: string; options: string[]; onChange: (v: string) => void; labels?: Record<string, string> }) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const sel = value ? value.split(',').filter(Boolean) : [];
  const allSel = options.length > 0 && sel.length >= options.length;
  const toggle = (o: string) => { const n = sel.includes(o) ? sel.filter((x) => x !== o) : [...sel, o]; onChange(n.join(',')); };
  return (
    <>
      <Button size="small" variant={sel.length ? 'contained' : 'outlined'} onClick={(e) => setAnchor(e.currentTarget)}>
        {label}{sel.length ? ` (${sel.length})` : ''}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} PaperProps={{ sx: { maxHeight: 400 } }}>
        <MenuItem onClick={() => onChange(allSel ? '' : options.join(','))} sx={{ fontWeight: 700 }}>
          <Checkbox size="small" checked={allSel} indeterminate={sel.length > 0 && !allSel} sx={{ p: 0.5, mr: 0.5 }} />Select All
        </MenuItem>
        <Divider />
        {options.map((o) => (
          <MenuItem key={o} onClick={() => toggle(o)} dense>
            <Checkbox size="small" checked={sel.includes(o)} sx={{ p: 0.5, mr: 0.5 }} />
            <ListItemText primary={labels?.[o] ?? o} primaryTypographyProps={{ fontSize: 13 }} />
          </MenuItem>
        ))}
        {!options.length && <MenuItem disabled>No options</MenuItem>}
      </Menu>
    </>
  );
}

const COLUMNS: { k: string; l: string }[] = [
  { k: 'contact', l: 'Contact' }, { k: 'nationality', l: 'Nationality' }, { k: 'source', l: 'Source' },
  { k: 'report', l: 'Seller report' }, { k: 'deal', l: 'Deal' }, { k: 'appointments', l: 'Appointments' },
  { k: 'dealStage', l: 'Deal Stage' }, { k: 'interestedIn', l: 'Interested In' },
  { k: 'owner', l: 'Owner' }, { k: 'ongoing', l: 'Ongoing' }, { k: 'thisYear', l: 'This Year' },
  { k: 'nextFollowUp', l: 'Next Follow-up' }, { k: 'satisfaction', l: 'Satisfaction' }, { k: 'age', l: 'Age' },
  { k: 'created', l: 'Created Date' },
  { k: 'lastUpdated', l: 'Last Updated' }, { k: 'photos', l: 'Photos' }, { k: 'status', l: 'Status' },
  { k: 'registration', l: 'Registration' },
];

function ColumnChooser({ cols, setCols }: { cols: Record<string, boolean>; setCols: (c: Record<string, boolean>) => void }) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const allSel = COLUMNS.every((c) => cols[c.k] !== false);
  return (
    <>
      <Button size="small" variant="outlined" startIcon={<ViewColumnIcon />} onClick={(e) => setAnchor(e.currentTarget)}>Columns</Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} PaperProps={{ sx: { maxHeight: 420 } }}>
        <MenuItem onClick={() => setCols(Object.fromEntries(COLUMNS.map((c) => [c.k, !allSel])))} sx={{ fontWeight: 700 }}>
          <Checkbox size="small" checked={allSel} sx={{ p: 0.5, mr: 0.5 }} />Select All
        </MenuItem>
        <Divider />
        {COLUMNS.map((c) => (
          <MenuItem key={c.k} onClick={() => setCols({ ...cols, [c.k]: cols[c.k] === false })} dense>
            <Checkbox size="small" checked={cols[c.k] !== false} sx={{ p: 0.5, mr: 0.5 }} />
            <ListItemText primary={c.l} primaryTypographyProps={{ fontSize: 13 }} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
