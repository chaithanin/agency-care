import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { seesOnlineSale } from '../auth/onlineSaleAccess';
import {
  Box, Typography, Card, CardContent, Chip, Stack, TextField, MenuItem,
  CircularProgress, Alert, Snackbar, IconButton, Tooltip, Button, Dialog, DialogTitle,
  DialogContent, DialogActions, FormControlLabel, Checkbox, Divider, InputAdornment, Menu,
  useMediaQuery, useTheme, Link, Avatar, Accordion, AccordionDetails, AccordionSummary,
} from '@mui/material';
import { DragDropContext, Droppable, Draggable, DropResult } from 'react-beautiful-dnd';
import SettingsIcon from '@mui/icons-material/Settings';
import SendIcon from '@mui/icons-material/Send';
import RefreshIcon from '@mui/icons-material/Refresh';
import DeleteIcon from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import CloseIcon from '@mui/icons-material/Close';
import EditIcon from '@mui/icons-material/Edit';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded';
import PercentRoundedIcon from '@mui/icons-material/PercentRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import ProjectMultiSelect from '../components/ProjectMultiSelect';
import { DealAdded, DealFollowUp, DealJourneyChip, DealLastActivity, DealSourceBadge } from '../components/deal/DealCardFacts';
import { DEAL_DATE_OPTIONS, type CardFollowUp, type CardJourney, type CardLastActivity, type CardLeadSource } from '../components/deal/dealCard';
import DealJourney, { type DealJourneyData } from '../components/deal/DealJourney';
import ReasonDialog from '../components/ReasonDialog';
import { uploadLeadPhoto, createLeadPhotoRecord, validatePhoto, PHOTO_ACCEPT } from '../api/leadPhotos';
import { COUNTRIES } from '../utils/countries';
import DealFollowUpReport from '../components/deal/DealFollowUpReport';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import ViewKanbanIcon from '@mui/icons-material/ViewKanban';
import TableRowsIcon from '@mui/icons-material/TableRows';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import PipelineCalendar from '../components/deal/PipelineCalendar';
import NewLeadsColumn from '../components/deal/NewLeadsColumn';
import { newLeadsHeader, newLeadsHiddenText, newLeadsText, type NewLeadsColumnData } from '../components/deal/newLeads';
import { boardViewOf, type BoardView } from '../components/deal/boardCalendar';
import ClearIcon from '@mui/icons-material/Clear';
import AssessmentIcon from '@mui/icons-material/Assessment';
import CloudSyncIcon from '@mui/icons-material/CloudSync';
import CheckIcon from '@mui/icons-material/Check';
import LinearProgress from '@mui/material/LinearProgress';
import { ToggleButton, ToggleButtonGroup, Autocomplete, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, Paper } from '@mui/material';
import { sortReportRows, nextSort, REPORT_COLUMN_ORDER, type ReportSort, type ReportSortKey, type ReportColumnKey } from '../utils/reportSort';
import { useLocation, useSearchParams, useNavigate } from 'react-router-dom';
import TagChip from '../components/TagChip';
import TruncatedNotice from '../components/TruncatedNotice';
import { useTagVocabulary } from '../hooks/useTags';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { api, errMsg, refusalMsg } from '../api/client';
import { exportTableToPdf } from '../utils/exportPdf';
import { exportCsv as downloadCsv } from '../utils/csvExport';
import { buildShortNames, shortName } from '../utils/shortNames';
import { BUDGET_BANDS, isBudgetBand } from '../utils/budgetBands';
import { useAuth } from '../auth/AuthContext';
import { toast } from '../components/toast';
import { useRealtime } from '../realtime/realtime';
import { adoptOldSettings, pageKey } from '../utils/columnLayout';
import { useRowSelection } from '../hooks/useRowSelection';
import { PageColumnsButton, columnStoreOf } from '../components/table/ColumnTable';
import BulkBar from '../components/BulkBar';
import InlineEdit from '../components/InlineEdit';
import StaffName from '../components/StaffName';
import DealHistory from '../components/deal/DealHistory';
import DealKeyFacts from '../components/deal/DealKeyFacts';
import DealChatButton from '../components/deal/DealChatButton';
import type { DealActivityData } from '../components/deal/dealActivity';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import TablePager from '../components/TablePager';
import { CardSkeleton, TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoneyShort } from '../utils/format';
import PhotoStrip from '../components/PhotoStrip';
import VisitPlacePin, { type VisitPlace } from '../components/deal/VisitPlacePin';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import DealPrintSheet, { DEAL_PRINT_STYLE } from '../components/DealPrintSheet';
import SubStatusDialog from '../components/SubStatusDialog';
import DealPaymentsPanel from '../components/DealPaymentsPanel';
import DealCommissionPanel from '../components/DealCommissionPanel';
import ConvertToSoldDialog from '../components/ConvertToSoldDialog';
import AddTaskDialog from '../components/AddTaskDialog';
import DealUnitsPicker from '../components/DealUnitsPicker';
import SendToHoldingDialog from '../components/SendToHoldingDialog';
import {
  MERGED_STAGE, SUB_STATUSES, SUB_STATUS_INITIAL, SUB_STATUS_LABEL, isSubStatus, needsSubStatus,
  type SubStatus,
} from '../utils/dealStage';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import OnlineSummaryButton from './online-sale/OnlineSummaryButton';
import { ChannelChip, ChannelPicker } from '../components/ActivityChannel';
import { isActivityChannel } from '../utils/activityChannel';
import TaskQuickUpdate from '../components/task/TaskQuickUpdate';
import { ExportOnly, useCanExport } from '../auth/exportAccess';
import { usePageScope } from '../components/pageBar/PageScope';

const QUOTA_CATEGORIES = ['Thai Quota', 'Thai Company', 'Sap-Ing-Sith', 'Lease-hold', 'Foreign Quota'];
const LANGS = ['Eng', 'Tha', 'Rus', 'Ind', 'Chi']; // system language dropdown (matches CustomerFormDialog)

type Deal = {
  id: string; bookingNo: string | null; dealName: string | null; stage: string;
  // Phase 1 — which half of the merged "Holding / Reservation" column this deal is.
  // Null/absent for every other stage (and until the board API sends it).
  subStatus?: SubStatus | null;
  customerName: string | null; customerPhone: string | null;
  agencyId: string | null; agencyName: string | null; agentName: string | null;
  // From the linked customer (null when no customer is linked or nothing was entered)
  nationality?: string | null; budget?: string | null;
  projects: string[];
  saleId: string | null; saleName: string | null;
  closerId: string | null; closerName: string | null;
  assignedSales?: { id: string; name: string }[];
  assignedClosers?: { id: string; name: string }[];
  unitCount: number; value: number; labels: string[];
  probability: number | null; nextFollowUpAt: string | null; overdue: boolean;
  updatedAt: string;
  customerKind?: 'new' | 'existing'; isRepeat?: boolean; source?: 'agency' | 'online' | 'walk_in' | 'other';
  // ลูกค้า (Lead) ที่ผูกกับดีลนี้
  leadId?: string | null;
  lead?: { id: string; name: string; status: string; stages: string[]; quotationStatus: string } | null;
  /**
   * Every field still blank on this deal, from the one definition in deal-completeness.ts — the
   * same list the hourly reminder sends and the Missing info filter matches on. Named fields, not
   * a count, so the card can say WHAT to fill in rather than only that something is missing.
   */
  missingFields?: { key: string; label: string; on: 'deal' | 'customer' }[];
  /** When the customer was put on the board (owner, 2026-11-26). */
  createdAt?: string | null;
  /** The latest visit — the deal's own, else the customer's: its photos and report. */
  latestVisit?: { id: string; at: string; photos: string[]; report: string | null; completed: boolean; place?: VisitPlace | null } | null;
  /** The newest thing a seller wrote about this deal or its customer, wherever it was written (2026-12-08). */
  sellerReport?: { kind: SellerReportKind; text: string; at: string; by: string | null } | null;
  /** The earliest open follow-up, wherever it was set, and how late (2026-12-10). */
  followUp?: CardFollowUp | null;
  /** When somebody last worked on it - the order of each column (2026-12-10). */
  lastActivity?: CardLastActivity | null;
  /** Manual, automatic or imported, and the channel (2026-12-10). */
  leadSource?: CardLeadSource | null;
  /** The furthest step of the customer's journey (2026-12-10). */
  journey?: CardJourney | null;
};
type SellerReportKind = 'visit' | 'follow_up' | 'hold' | 'note' | 'conversation';
const REPORT_KIND_LABEL: Record<SellerReportKind, string> = {
  visit: 'Visit report', follow_up: 'Follow-up', hold: 'Why on hold', note: 'Note', conversation: 'Conversation',
};
type StaffOpt = { id: string; name: string; position?: string | null; phone?: string | null };
type Column = {
  id: string; key: string; label: string; color: string; sortOrder: number;
  isWon: boolean; isLost: boolean; isActive: boolean;
  // A2 — `value` is the SALES total; leases are counted beside it, never inside it
  deals: Deal[]; count: number; units: number; value: number; rentalValue: number; rentalDeals: number;
};
type Board = {
  columns: Column[]; orphans: Deal[];
  totals: { count: number; units: number; value: number; rentalValue: number; rentalDeals: number };
  /** The board reads at most `cap` deals. True = there are more, so `totals` is not the whole pipeline. */
  truncated?: boolean;
  cap?: number;
  /** Only while searching: how many deals the same search finds on the OTHER pipeline. */
  elsewhere?: { pipeline: 'sales' | 'online'; count: number };
  /** "Worked on" in the chosen dates named more deals than the server reads: the dates may miss some. */
  dateCut?: boolean;
  /** Online Pipeline only: online leads with no deal yet, the first column (2026-12-12). Not in `totals`. */
  newLeads?: NewLeadsColumnData;
};
type DealsMeta = {
  owners: { id: string; name: string; role?: string }[];
  agencies: { id: string; name: string }[];
  projects: string[];
  labels: string[];
  /** The vocabulary: which tags may be offered on a deal, and in which colour. */
  tags: { label: string; color: string }[];
};
type AgencyOpt = { id: string; name: string; code?: string | null };

const money = (n: number) => formatMoneyShort(n);
/** Some imported customers carry the WORD "null" as their nationality or budget; that is a blank. */
const real = (v?: string | null) => (v && !/^\s*(null|undefined)?\s*$/i.test(v) ? v : null);

/**
 * "Missing info" used to mean two fields on the customer while the label said "missing info".
 * It is now every field a deal needs (owner, 2026-10-26); the old question is still here as
 * "Customer details", because narrowing to those two is a real thing to want.
 */
// Budget range stopped being a required field on 2026-10-30, so filtering for deals that are
// missing it would have matched nothing — a control that can only ever return an empty board.
const MISSING_LABEL: Record<string, string> = {
  any: 'Anything blank',
  deal: 'Deal fields',
  customer: 'Customer details',
  nationality: 'Nationality',
};

const fmtDate = (iso: string) => formatDate(iso, { day: '2-digit', month: 'short', timeZone: 'Asia/Bangkok' });
/** Date and time, in Bangkok — the card says when, not just which day. */
const fmtDateTime = (iso: string) => formatDate(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });

// Everyone on the deal by name — Sales in blue, Closers in green (owner, 2026-09-29: initials in
// circles told nobody who was who). First names only, made unambiguous across the board by `names`;
// the tooltip still lists everyone in full. At most three chips, then "+N", so a crowded deal can't
// push the card taller.
const MAX_NAME_CHIPS = 3;
type Person = { id: string; name: string };

/** Everyone who appears on the board as a Sales, a Closer or the writer of a report — to build its short names from. */
const boardPeople = (deals: Pick<Deal, 'assignedSales' | 'assignedClosers' | 'sellerReport'>[]) =>
  deals.flatMap((d) => [...[...(d.assignedSales ?? []), ...(d.assignedClosers ?? [])].map((p) => p.name), d.sellerReport?.by]);

function AssigneeStack({ sales, closers, names }: { sales?: Person[]; closers?: Person[]; names?: Map<string, string> }) {
  // Faces by NAME only: these ids are the lead's Employee ids, or the deal's User id when the lead
  // has none (deals.service `assignedSales`), so the id kind is not known here.
  const photos = useStaffPhotos();
  const s = sales ?? [];
  const c = closers ?? [];
  if (!s.length && !c.length) return null;
  const people = [...s.map((p) => ({ ...p, role: 'sale' as const })), ...c.map((p) => ({ ...p, role: 'closer' as const }))];
  const shown = people.slice(0, MAX_NAME_CHIPS);
  const more = people.length - shown.length;
  const tip = (
    <Box sx={{ py: 0.25 }}>
      {s.length > 0 && (
        <>
          <Typography variant="caption" fontWeight={800} display="block">Assigned Sales</Typography>
          {s.map((x) => <Typography key={x.id} variant="caption" display="block">• {x.name}</Typography>)}
        </>
      )}
      {c.length > 0 && (
        <>
          <Typography variant="caption" fontWeight={800} display="block" sx={{ mt: s.length ? 0.5 : 0 }}>Assigned Closers</Typography>
          {c.map((x) => <Typography key={x.id} variant="caption" display="block">• {x.name}</Typography>)}
        </>
      )}
    </Box>
  );
  return (
    <Tooltip title={tip} arrow>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, minWidth: 0 }}>
        {shown.map((p) => (
          <Chip
            key={`${p.role}-${p.id}`} size="small"
            color={p.role === 'sale' ? 'primary' : 'success'}
            avatar={<Avatar src={staffPhotoFor(photos, { name: p.name })} alt="">{initialsOf(p.name)}</Avatar>}
            label={shortName(names, p.name)}
            sx={{ height: 36, borderRadius: 5, fontSize: 12, fontWeight: 600, maxWidth: 150, '& .MuiChip-avatar': { width: 32, height: 32, fontSize: 12, ml: 0.25 } }}
          />
        ))}
        {more > 0 && <Chip size="small" variant="outlined" label={`+${more}`} sx={{ height: 36, borderRadius: 5, fontSize: 12 }} />}
      </Box>
    </Tooltip>
  );
}

/**
 * Whose deal it is, by face, and when somebody last worked on it - the top of the card's one box.
 * The faces stay large (2026-12-08: "photo of seller face need to be bigger"); since 2026-12-30 they
 * sit in the same box as the visit and the report instead of a column of their own, so the card
 * reads as one thing on a phone too.
 */
function SellerFaces({ deal, names }: { deal: Deal; names?: Map<string, string> }) {
  const photos = useStaffPhotos();
  const people = [
    ...(deal.assignedSales ?? []).map((p) => ({ ...p, role: 'Sales' as const })),
    ...(deal.assignedClosers ?? []).map((p) => ({ ...p, role: 'Closer' as const })),
  ];
  const shown = people.slice(0, MAX_NAME_CHIPS);
  return (
    <Stack direction="row" alignItems="flex-start" spacing={1} sx={{ minWidth: 0 }}>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {people.length === 0
          ? <Typography fontSize={12} color="text.secondary">No seller assigned</Typography>
          : shown.map((p) => (
            <Tooltip key={`${p.role}-${p.id}`} title={`${p.role}: ${p.name}`}>
              <Stack direction="row" alignItems="center" spacing={0.75} sx={{ minWidth: 0, maxWidth: '100%' }}>
                <Avatar src={staffPhotoFor(photos, { name: p.name })} alt={p.name}
                  sx={{ width: 44, height: 44, fontSize: 16, flex: 'none', border: '2px solid', borderColor: p.role === 'Sales' ? 'primary.main' : 'success.main' }}>
                  {initialsOf(p.name)}
                </Avatar>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontSize={12.5} fontWeight={700} noWrap>{shortName(names, p.name)}</Typography>
                  <Typography fontSize={10.5} color="text.secondary" noWrap>{p.role}</Typography>
                </Box>
              </Stack>
            </Tooltip>
          ))}
        {people.length > shown.length && (
          <Tooltip title={people.slice(shown.length).map((p) => `${p.role}: ${p.name}`).join(', ')}>
            <Typography fontSize={12} fontWeight={700} color="text.secondary">+{people.length - shown.length}</Typography>
          </Tooltip>
        )}
      </Box>
      {deal.lastActivity && <Box sx={{ flex: 'none' }}><DealLastActivity last={deal.lastActivity} /></Box>}
    </Stack>
  );
}

/**
 * The last thing a seller wrote about the deal or its customer, wherever it was written, and who and
 * when (2026-12-08). It says so when nobody has written anything, because a quiet card and an
 * unreported one look the same otherwise.
 */
function SellerReportText({ report: r, names }: { report: Deal['sellerReport']; names?: Map<string, string> }) {
  return (
    <Box sx={{ mt: 1, pt: 1, borderTop: '1px solid', borderColor: 'divider', minWidth: 0 }}>
      <Typography fontSize={11} fontWeight={800} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>Seller report</Typography>
      {r ? (
        <>
          <Typography fontSize={13} title={r.text}
            sx={{ mt: 0.25, lineHeight: 1.45, wordBreak: 'break-word', display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {r.text}
          </Typography>
          <Typography fontSize={11} color="text.secondary" sx={{ mt: 0.25 }}>
            {REPORT_KIND_LABEL[r.kind] ?? 'Report'}{r.by ? ` by ${shortName(names, r.by)}` : ''} · {fmtDateTime(r.at)}
          </Typography>
        </>
      ) : (
        <Typography fontSize={12} color="text.secondary" sx={{ mt: 0.25 }}>No report yet. Open the deal to write one.</Typography>
      )}
    </Box>
  );
}

/**
 * Two boards on one page (owner, 2026-11-30): the Sales team's Leads and a separate Online
 * Pipeline, split by the lead source each card already shows - see api/src/deals/pipeline.rules.ts.
 */
export default function DealsPage({ pipeline = 'sales' }: { pipeline?: 'sales' | 'online' }) {
  const { user } = useAuth();
  const seesBoth = seesOnlineSale(user);
  const navTo = useNavigate();
  const isManager = ['manager', 'super_admin', 'admin', 'closer'].includes(user?.role ?? '');

  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  // ?q= / ?agencyId= / ?project= also arrive in links: from the Dashboard Holding drill (a booking
  // no.), an agency's page or a report (2026-11-26) — read from the address by usePageState, and kept there
  const [q, setQ] = usePageState('deals.q', '', { url: 'q' });
  const [nextAction, setNextAction] = usePageState('deals.nextAction', '');
  const [missing, setMissing] = usePageState('deals.missing', ''); // '' | 'any' | 'nationality' | 'deal' | 'customer'
  const [ownerId, setOwnerId] = usePageState('deals.owner', '', { url: 'owner' });       // sale หรือ closer
  const [agencyId, setAgencyId] = usePageState('deals.agencyId', '', { url: 'agencyId' });
  const [project, setProject] = usePageState('deals.project', '', { url: 'project' });
  // Tags filter. Several selected mean OR — "anything tagged Online or Facebook" — which is the
  // question people actually ask; AND within one tag group returns nothing almost every time.
  const [labelSel, setLabelSel] = usePageState<string[]>('deals.labels', []);
  const { tagColor } = useTagVocabulary('deal');
  const [probability, setProbability] = usePageState('deals.probability', '');
  const [stageSel, setStageSel] = usePageState<string[]>('deals.stages', []); // Empty = ทุก stage
  const [dateField, setDateField] = usePageState('deals.dateField', ''); // '' = Any (inert until a From/To range is set)
  const [dateFrom, setDateFrom] = usePageState('deals.dateFrom', '');
  const [dateTo, setDateTo] = usePageState('deals.dateTo', '');
  const [meta, setMeta] = useState<DealsMeta>({ owners: [], agencies: [], projects: [], labels: [], tags: [] });
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from: dateFrom, to: dateTo }, set: (d) => { setDateFrom(d.from); setDateTo(d.to); } },
    seller: { people: meta.owners, current: ownerId || null, set: (id) => setOwnerId(id ?? '') },
  });
  const [stagesOpen, setStagesOpen] = useState(false);
  // The report and a deal opened on the board are steps of the history: Back from a page opened in
  // them comes back to them, Back with one open closes it, Forward opens it again.
  const [reportOpen, setReportOpen] = usePageState('deals.report', false, { step: true });
  const [venioOpen, setVenioOpen] = useState(false);
  const [openDealId, setOpenDealId, setOpenDealIdHere] = usePageState<string | null>('deals.openDeal', null, { step: true });
  // เปิดดีลจากลิงก์ (?open=<id>) — เช่น หลังกด Create Deal จากหน้าลูกค้า
  // และ (?q=<คำค้น>) — เช่น มาจาก Dashboard Holding drill (pre-filter board by booking no.)
  const [sp, setSp] = useSearchParams();
  // Board, table or calendar: kept in the address (?view=), so a link and Back keep it, and remembered
  // on this device for the next visit. Switching adds a history entry, like the Appointment views.
  const view: BoardView = boardViewOf(sp.get('view')) ?? boardViewOf(localStorage.getItem('deals_view')) ?? 'kanban';
  const setView = (v: BoardView) => setSp((p) => { const n = new URLSearchParams(p); n.set('view', v); return n; });
  useEffect(() => {
    const o = sp.get('open');
    // ?agencyId= / ?project= — "Open on Deals board" from an agency's page or a report (2026-11-26).
    // Before this the link opened the whole board, unfiltered, and looked like it had worked.
    // They and ?q= are the filters' own params now (usePageState above); only ?open= is taken out.
    if (o) {
      setOpenDealIdHere(o); // the link's own entry shows it: no step is added for it
      const n = new URLSearchParams(sp);
      n.delete('open');
      setSp(n, { replace: true });
    }
  }, [sp, setSp]);
  const [agencies, setAgencies] = useState<AgencyOpt[]>([]);
  const [lostDrag, setLostDrag] = useState<{ dealId: string; stageKey: string; stageLabel: string } | null>(null);
  // Phase 1 — a card dropped on "Holding / Reservation" can't say which of the two it is, so we ask.
  const [subDrag, setSubDrag] = useState<{ dealId: string; stageKey: string; stageLabel: string; current: SubStatus | null } | null>(null);

  useEffect(() => { localStorage.setItem('deals_view', view); }, [view]);

  // โหลด agency Allไว้ทำ dropdown (โอนดีล/ผูก agency)
  useEffect(() => {
    api.get('/agencies?q=&limit=500').then((r) => setAgencies(Array.isArray(r.data) ? r.data : (r.data?.items ?? []))).catch(() => {});
  }, []);

  // Only the newest request may fill the board: typing a search or changing the dates sends one
  // request per change, and an older, slower answer arriving last used to put the wrong deals back.
  const loadSeq = useRef(0);
  // The board's filters as its query - the calendar view asks with the very same ones.
  const boardParams = useMemo(() => {
    const params: Record<string, string> = { pipeline };
    if (q.trim()) params.q = q.trim();
    if (nextAction) params.nextAction = nextAction;
    // owner ค้นทั้ง sale และ closer — backend จับ OR ให้ผ่านพารามิเตอร์ owner
    if (ownerId) params.owner = ownerId;
    if (agencyId) params.agencyId = agencyId;
    if (project) params.project = project;
    if (labelSel.length) params.labels = labelSel.join(',');
    if (probability) params.probability = probability;
    if (missing) params.missing = missing;
    if (stageSel.length) params.stages = stageSel.join(',');
    if (dateFrom || dateTo) { params.dateField = dateField; if (dateFrom) params.dateFrom = dateFrom; if (dateTo) params.dateTo = dateTo; }
    return params;
  }, [pipeline, q, nextAction, ownerId, agencyId, project, labelSel, probability, missing, stageSel, dateField, dateFrom, dateTo]);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      setError('');
      const { data } = await api.get<Board>('/deals/board', { params: boardParams });
      if (seq !== loadSeq.current) return;
      setBoard(data);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(errMsg(e));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [boardParams]);

  useEffect(() => {
    api.get<DealsMeta>('/deals/meta').then((r) => setMeta(r.data)).catch(() => {});
  }, []);

  // Short names for everyone on the board, so two people who share a first name never look the same.
  const names = useMemo(
    () => buildShortNames(boardPeople([...(board?.columns.flatMap((c) => c.deals) ?? []), ...(board?.orphans ?? [])])),
    [board],
  );

  // อัปเดตบอร์ดสดเมื่อมีคนอื่นแก้Deals (ย้าย stage / Edit / ลบ)
  useRealtime('deals', load);

  // debounce การค้นหา — อย่ายิง API ทุกตัวอักษร
  useEffect(() => {
    const t = setTimeout(load, q ? 350 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const onDragEnd = async (result: DropResult) => {
    const { source, destination, draggableId } = result;
    if (!destination || source.droppableId === destination.droppableId) return;
    if (!board) return;

    const target = board.columns.find((c) => c.key === destination.droppableId);
    const deal = board.columns.flatMap((c) => c.deals).find((d) => d.id === draggableId);
    if (!target || !deal) return;

    // ย้ายเข้า stage Lost → ถามReasonก่อน (ยังไม่ commit)
    if (target.isLost) {
      setLostDrag({ dealId: deal.id, stageKey: target.key, stageLabel: target.label });
      return;
    }
    // Merged Holding / Reservation → ask which one. Never pick one silently: the server refuses a
    // move here without a sub status, and a guess is how the two conversion rates stop meaning anything.
    if (needsSubStatus(target.key)) {
      setSubDrag({ dealId: deal.id, stageKey: target.key, stageLabel: target.label, current: deal.subStatus ?? null });
      return;
    }
    await commitMove(deal, target.key, target.label);
  };

  const commitMove = async (deal: Deal, stageKey: string, stageLabel: string, reason?: string, subStatus?: SubStatus) => {
    if (!board) return;
    const prev = board;
    setBoard(moveLocally(board, deal, stageKey, subStatus)); // optimistic
    try {
      await api.patch(`/deals/${deal.id}/stage`, { stage: stageKey, reason, subStatus });
      setToast(`Moved "${deal.customerName || deal.dealName || deal.bookingNo}" → ${stageLabel}${subStatus ? ` · ${SUB_STATUS_LABEL[subStatus]}` : ''}`);
      load();
    } catch (e) {
      setBoard(prev); // ย้อนกลับเมื่อ API ปฏิเสธ
      setToast(errMsg(e));
    }
  };

  const totals = board?.totals;
  // A deal made from a "New leads" card (Online Pipeline): the board again, and the deal opened here,
  // on this board - not the customer page's jump to /deals?open=.
  const onDealFromLead = (dealId: string) => { load(); setOpenDealId(dealId); };
  const newLeads = board?.newLeads;
  const [dealsStart, setDealsStart] = useState('');
  useEffect(() => {
    api.get<{ startDate: string | null }>('/deals/settings')
      .then((r) => setDealsStart(r.data.startDate ?? '')).catch(() => {});
  }, [board]);
  const activeFilters = [ownerId, agencyId, project, nextAction, q, probability, missing, dateFrom, dateTo].filter(Boolean).length + stageSel.length + labelSel.length;
  const clearFilters = () => {
    setOwnerId(''); setAgencyId(''); setProject(''); setLabelSel([]); setNextAction(''); setQ('');
    setProbability(''); setMissing(''); setStageSel([]); setDateFrom(''); setDateTo('');
  };
  const stageOpts = board?.columns ?? [];

  // Phase 1 — Holding / Reservation counts per column, for the two counters in the merged header.
  // Counted from the cards, so the pills only appear once the board API carries `subStatus`.
  const subCounts = useMemo(() => {
    const m = new Map<string, { holding: number; reservation: number; total: number }>();
    for (const c of board?.columns ?? []) {
      let holding = 0; let reservation = 0;
      for (const d of c.deals) {
        if (d.subStatus === 'holding') holding++;
        else if (d.subStatus === 'reservation') reservation++;
      }
      m.set(c.key, { holding, reservation, total: holding + reservation });
    }
    return m;
  }, [board]);

  // Smart filter chips (#4)
  const myOwnerId = (user as { employee?: { id?: string } } | null)?.employee?.id ?? '';
  const NA_LABEL: Record<string, string> = { upcoming: 'Upcoming', overdue: 'Overdue', none: 'No follow-up' };
  const PROB_LABEL: Record<string, string> = { vlow: 'Very Low', low: 'Low', med: 'Medium', high: 'High', vhigh: 'Very High' };
  const activeChips: { key: string; label: string; onClear: () => void }[] = [];
  if (ownerId) activeChips.push({ key: 'owner', label: `Salesperson: ${meta.owners.find((o) => o.id === ownerId)?.name ?? ownerId}`, onClear: () => setOwnerId('') });
  if (nextAction) activeChips.push({ key: 'na', label: `Follow-up: ${NA_LABEL[nextAction] ?? nextAction}`, onClear: () => setNextAction('') });
  if (project) activeChips.push({ key: 'proj', label: `Project: ${project}`, onClear: () => setProject('') });
  // What the Tags filter offers: the vocabulary an administrator maintains, plus any name still
  // on a card that is no longer offered — otherwise those cards become unfindable.
  const tagOptions = [...new Set([...meta.tags.map((t) => t.label), ...meta.labels])].sort();
  labelSel.forEach((l) => activeChips.push({
    key: `label-${l}`,
    label: `Tag: ${l === '__none__' ? 'No tags' : l}`,
    onClear: () => setLabelSel(labelSel.filter((x) => x !== l)),
  }));
  if (probability) activeChips.push({ key: 'prob', label: `Probability: ${PROB_LABEL[probability] ?? probability}`, onClear: () => setProbability('') });
  if (missing) activeChips.push({ key: 'missing', label: `Missing: ${MISSING_LABEL[missing] ?? missing}`, onClear: () => setMissing('') });
  if (agencyId) activeChips.push({ key: 'agency', label: 'Agency filter', onClear: () => setAgencyId('') });
  if (q) activeChips.push({ key: 'q', label: `Search: "${q}"`, onClear: () => setQ('') });
  stageSel.forEach((sk) => activeChips.push({ key: `stage-${sk}`, label: `Stage: ${stageOpts.find((c) => c.key === sk)?.label ?? sk}`, onClear: () => setStageSel(stageSel.filter((x) => x !== sk)) }));
  if (dateFrom) activeChips.push({ key: 'df', label: `From ${dateFrom}`, onClear: () => setDateFrom('') });
  if (dateTo) activeChips.push({ key: 'dt', label: `To ${dateTo}`, onClear: () => setDateTo('') });

  return (
    <Box sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" fontWeight={700}>{pipeline === 'online' ? 'Online Pipeline' : 'Leads'}</Typography>
        {/* Whoever works both boards switches here; the Sales team only ever sees its own. */}
        {seesBoth && (
          <ToggleButtonGroup size="small" exclusive value={pipeline}
            onChange={(_, v) => { if (v && v !== pipeline) navTo(v === 'online' ? '/online-sale/pipeline' : '/deals'); }}>
            <ToggleButton value="sales" sx={{ textTransform: 'none', px: 1.5 }}>Sales team</ToggleButton>
            <ToggleButton value="online" sx={{ textTransform: 'none', px: 1.5 }}>Online</ToggleButton>
          </ToggleButtonGroup>
        )}
        {totals && (
          // the new leads beside the deal totals, never inside them: they are customers with no deal yet
          <Chip size="small" label={`${totals.count} deals · ${totals.units} units · ${money(totals.value)}${newLeadsHeader(board?.newLeads)}`} />
        )}
        {/* A2 — a lease is never folded into the sales figure, so it gets its own chip. Shown only
            when there is one, so a company with no rentals sees no change at all. */}
        {!!totals?.rentalDeals && (
          <Tooltip title="Rental contracts are not counted in the sales figure — a 12-month lease and an outright sale are not the same number. This is the total contract rent.">
            <Chip size="small" variant="outlined"
              label={`+ ${totals.rentalDeals} rental · ${money(totals.rentalValue)}`} />
          </Tooltip>
        )}
        <Tooltip title="Every card shows the deal's CURRENT stage, live now. The Date filter only changes which deals appear — never the stage they're shown in.">
          <Chip size="small" label="● Live status" sx={{ height: 22, fontWeight: 700, color: '#16a34a', bgcolor: 'rgba(22,163,74,.12)' }} />
        </Tooltip>
        {/* บอกให้ชัดว่าบอร์ดถูกตัดตามวันเริ่มต้น ไม่ใช่ข้อมูลหาย */}
        {dealsStart && (
          <Tooltip title="Older deals are hidden from the board, not deleted. A manager can change this in Stage Settings.">
            <Chip size="small" variant="outlined" color="info"
              label={`from ${formatDate(`${dealsStart}T00:00:00`)}`} />
          </Tooltip>
        )}
        <Box sx={{ flex: 1 }} />
        {/* The CRM summary of the online side (owner, 2026-12-10 - the red box before History). */}
        {pipeline === 'online' && <OnlineSummaryButton />}
        {/* Who changed what on this board (owner, 2026-11-30 - the red box on the toolbar). */}
        <PageHistoryButton />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="kanban" aria-label="Kanban view"><Tooltip title="Kanban"><ViewKanbanIcon fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="list" aria-label="Table view"><Tooltip title="Table"><TableRowsIcon fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="calendar" aria-label="Calendar view"><Tooltip title="Calendar: plans, follow-ups and activities"><CalendarMonthIcon fontSize="small" /></Tooltip></ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="Report"><IconButton aria-label="Report" onClick={() => setReportOpen(true)}><AssessmentIcon /></IconButton></Tooltip>
        <Tooltip title="Refresh"><IconButton aria-label="Refresh" onClick={load}><RefreshIcon /></IconButton></Tooltip>
        {isManager && <Tooltip title="Stage settings"><IconButton aria-label="Stage settings" onClick={() => setStagesOpen(true)}><SettingsIcon /></IconButton></Tooltip>}
        {isManager && <Tooltip title="Import Deals from Venio"><IconButton aria-label="Import Deals from Venio" onClick={() => setVenioOpen(true)}><CloudSyncIcon /></IconButton></Tooltip>}
      </Stack>

      {/* The board reads at most `cap` deals and sums THOSE into the chip above, so a cut list
          would understate the pipeline with nothing on screen to say so. */}
      {board?.truncated && <TruncatedNotice cap={board.cap ?? 2000} what="deals" />}
      {board?.dateCut && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          So much was worked on in these dates that the board could not check all of it. Choose fewer days to be sure every deal is shown.
        </Alert>
      )}
      {/* The search found something on the other board (owner, 2026-11-30: "search is not working"
          - the deal was an online lead, so it was on the Online Pipeline, not here). */}
      {!!q.trim() && !!board?.elsewhere?.count && (
        <Alert severity="info" sx={{ mb: 1.5 }}
          action={seesBoth ? (
            <Button color="inherit" size="small"
              onClick={() => navTo(`${board.elsewhere!.pipeline === 'online' ? '/online-sale/pipeline' : '/deals'}?q=${encodeURIComponent(q.trim())}`)}>
              Show {board.elsewhere.count === 1 ? 'it' : 'them'}
            </Button>
          ) : undefined}>
          {board.elsewhere.count} {board.elsewhere.count === 1 ? 'deal' : 'deals'} matching "{q.trim()}"{' '}
          {board.elsewhere.count === 1 ? 'is' : 'are'} on the {board.elsewhere.pipeline === 'online' ? 'Online Pipeline' : 'Sales team Leads board'}
          {seesBoth ? '' : ', which the Online Sale team works'}.
        </Alert>
      )}

      {/* Smart filter chips (#4): one-tap presets + removable active filters. Works on mobile,
          where the filter sidebar below is hidden. */}
      <Stack direction="row" sx={{ mb: 2, flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
        {myOwnerId && meta.owners.some((o) => o.id === myOwnerId) && (
          <Chip size="small" label="My deals" color={ownerId === myOwnerId ? 'primary' : 'default'}
            variant={ownerId === myOwnerId ? 'filled' : 'outlined'} onClick={() => setOwnerId(ownerId === myOwnerId ? '' : myOwnerId)} />
        )}
        <Chip size="small" label="Overdue" color={nextAction === 'overdue' ? 'error' : 'default'}
          variant={nextAction === 'overdue' ? 'filled' : 'outlined'} onClick={() => setNextAction(nextAction === 'overdue' ? '' : 'overdue')} />
        <Chip size="small" label="Upcoming" color={nextAction === 'upcoming' ? 'primary' : 'default'}
          variant={nextAction === 'upcoming' ? 'filled' : 'outlined'} onClick={() => setNextAction(nextAction === 'upcoming' ? '' : 'upcoming')} />
        {activeChips.length > 0 && <Box sx={{ width: '1px', height: 20, bgcolor: 'divider', mx: 0.5 }} />}
        {activeChips.map((ch) => (
          <Chip key={ch.key} size="small" variant="outlined" label={ch.label} onDelete={ch.onClear} />
        ))}
        {activeFilters > 0 && <Button size="small" onClick={clearFilters} sx={{ minWidth: 0 }}>Clear all</Button>}
      </Stack>

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexDirection: { xs: 'column', md: 'row' } }}>
        {/* ── Filter sidebar (ซ้าย) แบบ Venio — a bottom sheet on mobile (UX-012) ── */}
        <ResponsiveFilters activeCount={activeFilters} onClear={clearFilters}>
        <Box sx={{ width: { xs: '100%', md: 232 }, flexShrink: 0 }}>
          <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
            <Typography fontSize={13} fontWeight={700} color="text.secondary" sx={{ flex: 1 }}>Filters</Typography>
            {activeFilters > 0 && <Button size="small" sx={{ minWidth: 0 }} onClick={clearFilters}>Clear all</Button>}
          </Stack>

          <FilterSection title="Salesperson">
            <Autocomplete
              size="small" options={meta.owners} getOptionLabel={(o) => o.name}
              value={meta.owners.find((o) => o.id === ownerId) ?? null}
              onChange={(_, v) => setOwnerId(v?.id ?? '')}
              renderInput={(p) => <TextField {...p} placeholder="Everyone" />}
            />
          </FilterSection>

          {meta.projects.length > 0 && (
            <FilterSection title="Interested In">
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {meta.projects.map((p) => (
                  <Chip key={p} label={p} size="small"
                    variant={project === p ? 'filled' : 'outlined'}
                    color={project === p ? 'primary' : 'default'}
                    onClick={() => setProject(project === p ? '' : p)} />
                ))}
              </Box>
            </FilterSection>
          )}

          {tagOptions.length > 0 && (
            <FilterSection title="Tags">
              <SidebarRow active={labelSel.length === 0} onClick={() => setLabelSel([])} text="All" />
              {tagOptions.map((l) => (
                <SidebarRow
                  key={l}
                  active={labelSel.includes(l)}
                  onClick={() => setLabelSel(labelSel.includes(l) ? labelSel.filter((x) => x !== l) : [...labelSel.filter((x) => x !== '__none__'), l])}
                  dot={tagColor(l) ?? '#9CA3AF'}
                  text={l}
                />
              ))}
              <SidebarRow
                active={labelSel.includes('__none__')}
                onClick={() => setLabelSel(labelSel.includes('__none__') ? [] : ['__none__'])}
                dot="#9CA3AF"
                text="No tags"
              />
            </FilterSection>
          )}

          <FilterSection title="Next Action">
            {([['', 'All'], ['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['none', 'None']] as [string, string][]).map(([v, t]) => (
              <SidebarRow key={v} active={nextAction === v} onClick={() => setNextAction(v)} text={t} />
            ))}
          </FilterSection>
        </Box>
        </ResponsiveFilters>

        {/* ── Main content ── */}
        <Box sx={{ flex: 1, minWidth: 0, width: { xs: '100%', md: 'auto' } }}>
          {/* Top filter chips */}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
            <TextField size="small" placeholder="Search name / deal no. / phone / email / unit / tag" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
            <Autocomplete
              size="small" sx={{ minWidth: 180 }} options={meta.agencies} getOptionLabel={(o) => o.name}
              value={meta.agencies.find((o) => o.id === agencyId) ?? null}
              onChange={(_, v) => setAgencyId(v?.id ?? '')}
              renderInput={(p) => <TextField {...p} label="Agency" />}
            />
            <TextField size="small" select label="Probability" value={probability} onChange={(e) => setProbability(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="vlow">Very Low (0-20%)</MenuItem>
              <MenuItem value="low">Low (21-40%)</MenuItem>
              <MenuItem value="med">Medium (41-60%)</MenuItem>
              <MenuItem value="high">High (61-80%)</MenuItem>
              <MenuItem value="vhigh">Very High (81-100%)</MenuItem>
            </TextField>
            {/* Deals whose customer still needs a nationality or a budget range (owner, 2026-09-29) */}
            <TextField size="small" select label="Missing info" value={missing} onChange={(e) => setMissing(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">All</MenuItem>
              {Object.entries(MISSING_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
            <TextField
              size="small" select label="Deal Stage" value={stageSel}
              SelectProps={{ multiple: true, renderValue: (s: any) => ((s as string[]).length ? `${(s as string[]).length} stage` : 'All') }}
              onChange={(e) => setStageSel(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]))}
              sx={{ minWidth: 150 }}
            >
              {stageOpts.map((s) => (
                <MenuItem key={s.key} value={s.key}>
                  <Checkbox size="small" checked={stageSel.includes(s.key)} />{s.label}
                </MenuItem>
              ))}
            </TextField>
            <Tooltip title={`${DEAL_DATE_OPTIONS.find((o) => o.value === dateField)?.hint ?? ''}. The stage each deal is shown in is always its current, live stage.`}>
              <TextField size="small" select label="Show deals by" value={dateField} onChange={(e) => setDateField(e.target.value)} sx={{ minWidth: 170 }}>
                {DEAL_DATE_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.value ? o.label : <em>{o.label}</em>}</MenuItem>)}
              </TextField>
            </Tooltip>
            <TextField size="small" type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 145 }} />
            <TextField size="small" type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 145 }} />
            {activeFilters > 0 && <Button size="small" startIcon={<ClearIcon />} onClick={clearFilters}>Clear ({activeFilters})</Button>}
          </Stack>

      {error && <LoadError what="deals" error={error} onRetry={load} />}
      {view === 'calendar' && <PipelineCalendar params={boardParams} onOpen={setOpenDealId} />}
      {loading && !error && view !== 'calendar' && (view === 'list'
        ? <Paper variant="outlined"><Table size="small"><TableBody><TableSkeleton cols={DEAL_COLS.length + 2} /></TableBody></Table></Paper>
        : <CardSkeleton count={4} height={260} />)}

      {board && !loading && view !== 'calendar' && (
        <>
          {board.orphans.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              There are {board.orphans.length} deals in a disabled stage — re-enable it or move them out
            </Alert>
          )}
          {newLeads && !newLeads.shown && (
            <Typography fontSize={12} color="text.secondary" sx={{ mb: 1 }}>{newLeadsHiddenText(newLeads.hiddenBy)}</Typography>
          )}
          {/* The table lists deals; the new leads are the Kanban's first column. */}
          {view === 'list' && newLeads?.shown && !!newLeads.count && (
            <Alert severity="info" sx={{ mb: 1.5 }}
              action={<Button color="inherit" size="small" onClick={() => setView('kanban')}>Show</Button>}>
              {newLeadsText(newLeads.count)} with no deal yet {newLeads.count === 1 ? 'is' : 'are'} in the first column of the Kanban view.
            </Alert>
          )}
          {view === 'list' ? (
            <DealsList board={board} onOpen={setOpenDealId} onChanged={load} filtered={activeFilters > 0} onClearFilters={clearFilters} />
          ) : (
          <DragDropContext onDragEnd={onDragEnd}>
            <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1, alignItems: 'flex-start' }}>
              {/* Online Pipeline: online leads with no deal yet, before the first stage (2026-12-12). Not a drop target. */}
              {newLeads?.shown && <NewLeadsColumn column={newLeads} onCreated={onDealFromLead} />}
              {board.columns.map((col) => (
                <Droppable key={col.key} droppableId={col.key}>
                  {(provided, snapshot) => (
                    <Box ref={provided.innerRef} {...provided.droppableProps} 
                      // a set width: the column used to grow to its longest agency name, so cards were wide and half empty
                      sx={{ width: col.deals.length ? { xs: 290, sm: 440 } : 250, flexShrink: 0 }}>
                      <Box sx={{ bgcolor: col.color, color: '#fff', px: 1.5, py: 0.75, borderRadius: '8px 8px 0 0' }}>
                        <Stack direction="row" alignItems="center" spacing={0.5}>
                          <Typography fontWeight={700} fontSize={13} noWrap>{col.label}</Typography>
                          {col.isWon && <Chip size="small" label="Won" sx={{ height: 16, fontSize: 10, bgcolor: 'rgba(255,255,255,.25)', color: '#fff' }} />}
                          {col.isLost && <Chip size="small" label="Lost" sx={{ height: 16, fontSize: 10, bgcolor: 'rgba(255,255,255,.25)', color: '#fff' }} />}
                          {/* Phase 1 — the merged column still says how many are Holding and how many
                              are Reservation, in the same white pill Won/Lost use. */}
                          {col.key === MERGED_STAGE && (subCounts.get(col.key)?.total ?? 0) > 0 && SUB_STATUSES.map((s) => (
                            <Tooltip key={s} title={`${SUB_STATUS_LABEL[s]}: ${subCounts.get(col.key)?.[s] ?? 0} deals`}>
                              <Chip
                                size="small"
                                label={`${SUB_STATUS_INITIAL[s]} ${subCounts.get(col.key)?.[s] ?? 0}`}
                                aria-label={`${SUB_STATUS_LABEL[s]} ${subCounts.get(col.key)?.[s] ?? 0}`}
                                sx={{ height: 16, fontSize: 10, bgcolor: 'rgba(255,255,255,.25)', color: '#fff' }}
                              />
                            </Tooltip>
                          ))}
                        </Stack>
                        <Typography fontSize={11} sx={{ opacity: 0.9 }}>
                          {col.count} deals · {col.units} units · {money(col.value)}
                          {!!col.rentalDeals && ` · + ${money(col.rentalValue)} rent`}
                        </Typography>
                      </Box>
                      <Box sx={{
                        bgcolor: snapshot.isDraggingOver ? 'action.hover' : 'background.paper',
                        border: '1px solid', borderTop: 'none', borderColor: 'divider',
                        borderRadius: '0 0 8px 8px', minHeight: 100, maxHeight: '68vh', overflowY: 'auto', p: 0.75,
                        transition: 'background-color .2s',
                      }}>
                        {col.deals.map((d, idx) => (
                          <Draggable key={d.id} draggableId={d.id} index={idx}>
                            {(dp, ds) => (
                              <Card
                                ref={dp.innerRef} {...dp.draggableProps} {...dp.dragHandleProps}
                                onClick={() => setOpenDealId(d.id)}
                                sx={{
                                  mb: 0.75, boxShadow: ds.isDragging ? 4 : 0, cursor: 'pointer',
                                  border: '1px solid', borderColor: (d.followUp ? d.followUp.overdue : d.overdue) ? 'error.light' : 'divider',
                                  '&:hover': { borderColor: 'primary.main' },
                                }}
                              >
                                {/* One card in three parts (owner, 2026-12-30: "fix this to be a more nicer
                                    visual and clear as 1 thing and clear information organise view
                                    professionals"): who and how much; what happened - the seller, where
                                    the visit was, its photos and the report, in one box; what is next. */}
                                <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 }, minWidth: 0 }}>
                                  <Stack direction="row" alignItems="baseline" spacing={1} sx={{ minWidth: 0 }}>
                                    <Typography fontWeight={700} fontSize={14} noWrap sx={{ flex: 1, minWidth: 0 }}>
                                      {d.lead?.name || d.customerName || d.dealName || d.bookingNo || '(no name)'}
                                    </Typography>
                                    <Typography fontSize={12} fontWeight={700} color="text.secondary" noWrap sx={{ flex: 'none' }}>
                                      {d.value > 0 ? `${money(d.value)} · ` : ''}{d.unitCount} {d.unitCount === 1 ? 'unit' : 'units'}
                                    </Typography>
                                  </Stack>
                                  {/* Agency · its salesperson. A freelancer has no agency company, so the
                                      salesperson's name stands alone rather than disappearing. */}
                                  {(d.agencyName || d.agentName) && (
                                    <Typography fontSize={11} color="text.secondary" noWrap>
                                      {[d.agencyName, d.agentName ? `👤 ${d.agentName}` : null].filter(Boolean).join(' · ')}
                                    </Typography>
                                  )}
                                  {/* Leads Status — เห็นได้จากบนบอร์ดว่าดีลนี้มาจากลูกค้าคนไหน */}
                                  <Tooltip title={d.lead
                                    ? `Lead: ${d.lead.name} · ${d.lead.status}${d.lead.stages?.length ? ` · ${d.lead.stages.join(', ')}` : ''}`
                                    : 'Not linked to a lead yet'}>
                                    <Chip
                                      size="small"
                                      label={d.lead ? `🔗 ${d.lead.status}` : 'No lead'}
                                      color={d.lead ? 'info' : 'default'}
                                      variant={d.lead ? 'filled' : 'outlined'}
                                      sx={{ height: 20, fontSize: 10, mt: 0.5, '& .MuiChip-label': { px: 0.75, lineHeight: 1.4, display: 'inline-flex', alignItems: 'center' } }}
                                    />
                                  </Tooltip>
                                  {/* Badges: New/Existing · Repeat · projects · labels on the LEFT (wrap); Source pinned RIGHT */}
                                  <Stack direction="row" alignItems="flex-start" sx={{ mt: 0.5, gap: 0.5 }}>
                                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, flex: 1, minWidth: 0 }}>
                                      <Chip size="small" label={d.customerKind === 'existing' ? 'Existing' : 'New'}
                                        color={d.customerKind === 'existing' ? 'success' : 'default'}
                                        variant={d.customerKind === 'existing' ? 'filled' : 'outlined'}
                                        sx={{ height: 18, fontSize: 10 }} />
                                      {d.isRepeat && <Chip size="small" label="🔁 Repeat" color="info" variant="outlined" sx={{ height: 18, fontSize: 10 }} />}
                                      {/* From the linked customer. A budget typed before the ranges existed is
                                          shown as typed, dashed, until someone picks a range. */}
                                      {real(d.nationality) && (
                                        <Chip size="small" label={d.nationality} variant="outlined" sx={{ height: 18, fontSize: 10, maxWidth: 110 }} />
                                      )}
                                      {real(d.budget) && (
                                        <Tooltip title={isBudgetBand(d.budget) ? 'Budget' : 'Budget as typed — open the deal to pick a range'}>
                                          <Chip size="small" label={`฿ ${d.budget}`} variant="outlined"
                                            sx={{ height: 18, fontSize: 10, maxWidth: 110, ...(isBudgetBand(d.budget) ? {} : { borderStyle: 'dashed', color: 'text.secondary' }) }} />
                                        </Tooltip>
                                      )}
                                      {d.projects.slice(0, 2).map((p) => (
                                        <Chip key={p} size="small" label={p} sx={{ height: 18, fontSize: 10 }} />
                                      ))}
                                      {/* Phase 1 — the sub status joins the existing chip row: same
                                          height 18 · fontSize 10, no new row, no change to card height. */}
                                      {isSubStatus(d.subStatus) && (
                                        <Chip
                                          size="small" color="warning"
                                          variant={d.subStatus === 'reservation' ? 'filled' : 'outlined'}
                                          label={SUB_STATUS_LABEL[d.subStatus]}
                                          sx={{ height: 18, fontSize: 10 }}
                                        />
                                      )}
                                      {d.labels.slice(0, 2).map((l) => (
                                        <TagChip key={l} label={l} color={tagColor(l)} />
                                      ))}
                                      <DealJourneyChip journey={d.journey} />
                                      <DealSourceBadge source={d.leadSource} />
                                    </Box>
                                    <Chip size="small" label={sourceMeta(d.source).label} color={sourceMeta(d.source).color}
                                      sx={{ height: 18, fontSize: 10, flex: 'none' }} />
                                  </Stack>
                                  {/* What happened, as one thing: whose deal it is, by face; the latest visit
                                      - where (a pin that opens the map), when, its photos (owner, 2026-11-26);
                                      and the last thing a seller wrote (2026-12-08). */}
                                  <Box sx={{ mt: 1, p: 1, borderRadius: 1.5, bgcolor: 'action.hover', minWidth: 0 }}>
                                    <SellerFaces deal={d} names={names} />
                                    {d.latestVisit && (
                                      <Box sx={{ mt: 1, minWidth: 0 }}>
                                        <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap sx={{ gap: 0.75, minWidth: 0 }}>
                                          <VisitPlacePin place={d.latestVisit.place} />
                                          <Typography fontSize={11.5} color="text.secondary" noWrap>Visit {fmtDateTime(d.latestVisit.at)}</Typography>
                                          {d.latestVisit.completed && (
                                            <Chip size="small" color="success" variant="outlined" label="Reported" sx={{ height: 18, fontSize: 10 }} />
                                          )}
                                        </Stack>
                                        {d.latestVisit.photos.length > 0 && (
                                          <Box sx={{ mt: 0.75 }}><PhotoStrip photos={d.latestVisit.photos} size={52} limit={3} label={d.customerName ?? 'Visit'} /></Box>
                                        )}
                                        {/* the visit's own words, unless they are the seller report below */}
                                        {d.latestVisit.report && d.sellerReport?.kind !== 'visit' && (
                                          <Typography fontSize={12} color="text.primary" sx={{ mt: 0.5, lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                            {d.latestVisit.report}
                                          </Typography>
                                        )}
                                      </Box>
                                    )}
                                    <SellerReportText report={d.sellerReport} names={names} />
                                  </Box>
                                  {/* What is next: the follow-up and how late it is, what is still blank, and
                                      when the customer was put on the board. */}
                                  <Box sx={{ mt: 0.5 }}>
                                  <DealFollowUp followUp={d.followUp} />
                                  {/* What is still blank, named. A count alone ("3 missing") sends
                                      somebody hunting; the names are what gets them filled in. */}
                                  {(d.missingFields?.length ?? 0) > 0 && (
                                    <Tooltip title={`Still to fill in: ${d.missingFields!.map((m) => m.label).join(', ')}`}>
                                      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.5 }}>
                                        <ErrorOutlineIcon sx={{ fontSize: 13, color: 'warning.main' }} />
                                        <Typography fontSize={10.5} color="warning.main" noWrap>
                                          {d.missingFields!.slice(0, 2).map((m) => m.label).join(', ')}
                                          {d.missingFields!.length > 2 ? ` +${d.missingFields!.length - 2}` : ''}
                                        </Typography>
                                      </Stack>
                                    </Tooltip>
                                  )}
                                  <DealAdded at={d.createdAt} />
                                  </Box>
                                </CardContent>
                              </Card>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                        {col.deals.length === 0 && !snapshot.isDraggingOver && (
                          <Typography fontSize={11} color="text.disabled" sx={{ textAlign: 'center', py: 2 }}>Empty</Typography>
                        )}
                      </Box>
                    </Box>
                  )}
                </Droppable>
              ))}
            </Box>
          </DragDropContext>
          )}
        </>
      )}
        </Box>
      </Box>

      {stagesOpen && <StageManager onClose={() => { setStagesOpen(false); load(); }} onSettingsSaved={load} />}
      {venioOpen && <VenioImportDialog onClose={() => setVenioOpen(false)} onDone={() => { load(); }} />}
      {reportOpen && <DealReport owners={meta.owners} initialOwner={ownerId} dateField={dateField} dateFrom={dateFrom} dateTo={dateTo} pipeline={pipeline} onClose={() => setReportOpen(false)} onOpenDeal={setOpenDealId} />}
      {lostDrag && (
        <LostReasonDialog
          stageLabel={lostDrag.stageLabel}
          onCancel={() => setLostDrag(null)}
          onConfirm={(reason) => {
            const deal = board?.columns.flatMap((c) => c.deals).find((d) => d.id === lostDrag.dealId);
            if (deal) commitMove(deal, lostDrag.stageKey, lostDrag.stageLabel, reason);
            setLostDrag(null);
          }}
        />
      )}
      {subDrag && (
        <SubStatusDialog
          open
          stageLabel={subDrag.stageLabel}
          current={subDrag.current}
          onCancel={() => setSubDrag(null)}
          onConfirm={(subStatus, remark) => {
            const deal = board?.columns.flatMap((c) => c.deals).find((d) => d.id === subDrag.dealId);
            if (deal) commitMove(deal, subDrag.stageKey, subDrag.stageLabel, remark || undefined, subStatus);
            setSubDrag(null);
          }}
        />
      )}
      {openDealId && (
        <DealDetail
          id={openDealId} isManager={isManager} agencies={agencies} owners={meta.owners}
          stages={board?.columns.map((c) => ({ key: c.key, label: c.label, isLost: c.isLost })) ?? []}
          onClose={() => setOpenDealId(null)}
          onSaved={() => { load(); setToast('Saved'); }}
        />
      )}
      <Snackbar open={!!toast} autoHideDuration={3000} onClose={() => setToast('')} message={toast} />
    </Box>
  );
}

// ย้ายการ์ดในสเตทเพื่อให้ UI ตอบสนองทันที (ตัวเลขหัวคอลัมน์อัปเดตตาม)
function moveLocally(board: Board, deal: Deal, toKey: string, subStatus?: SubStatus): Board {
  const columns = board.columns.map((c) => {
    if (c.key === deal.stage) {
      const deals = c.deals.filter((d) => d.id !== deal.id);
      return { ...c, deals, count: deals.length, units: sum(deals, 'unitCount'), value: sum(deals, 'value') };
    }
    if (c.key === toKey) {
      // the sub status only exists under the merged stage — anywhere else it goes back to null
      const deals = [{ ...deal, stage: toKey, subStatus: needsSubStatus(toKey) ? (subStatus ?? null) : null }, ...c.deals];
      return { ...c, deals, count: deals.length, units: sum(deals, 'unitCount'), value: sum(deals, 'value') };
    }
    return c;
  });
  return { ...board, columns };
}
const sum = (ds: Deal[], k: 'unitCount' | 'value') => ds.reduce((n, d) => n + (d[k] || 0), 0);

// ── Stage settings (manager ขึ้นไป) ────────────────────────────────────────
function StageManager({ onClose, onSettingsSaved }: { onClose: () => void; onSettingsSaved?: () => void }) {
  const [rows, setRows] = useState<Column[]>([]);
  const [err, setErr] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [startDate, setStartDate] = useState('');
  const [savingStart, setSavingStart] = useState(false);

  useEffect(() => {
    api.get<{ startDate: string | null }>('/deals/settings')
      .then((r) => setStartDate(r.data.startDate ?? '')).catch(() => {});
  }, []);

  const saveStart = async () => {
    setSavingStart(true); setErr('');
    try { await api.patch('/deals/settings', { startDate: startDate || null }); onSettingsSaved?.(); }
    catch (e) { setErr(errMsg(e)); } finally { setSavingStart(false); }
  };

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Column[]>('/deals/stages');
      setRows(data);
    } catch (e) { setErr(errMsg(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const patch = async (id: string, body: Record<string, unknown>) => {
    try { setErr(''); await api.patch(`/deals/stages/${id}`, body); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const add = async () => {
    if (!newLabel.trim()) return;
    try { setErr(''); await api.post('/deals/stages', { label: newLabel.trim() }); setNewLabel(''); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const del = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this stage?', message: "Only a stage with no deals can be deleted. This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { setErr(''); await api.delete(`/deals/stages/${id}`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Stage Settings</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={1}>
          {rows.map((s) => (
            <Stack key={s.id} direction="row" alignItems="center" spacing={1}>
              <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: s.color, flexShrink: 0 }} />
              <TextField
                size="small" defaultValue={s.label} sx={{ flex: 1 }}
                onBlur={(e) => e.target.value !== s.label && patch(s.id, { label: e.target.value })}
              />
              <TextField
                size="small" type="number" inputProps={{ min: 0 }} defaultValue={s.sortOrder} sx={{ width: 80 }} label="Order"
                onBlur={(e) => Number(e.target.value) !== s.sortOrder && patch(s.id, { sortOrder: Number(e.target.value) })}
              />
              <FormControlLabel
                control={<Checkbox size="small" checked={s.isActive} onChange={(e) => patch(s.id, { isActive: e.target.checked })} />}
                label={<Typography fontSize={12}>Show</Typography>}
              />
              <Tooltip title="Delete (must have no deals in this stage)">
                <IconButton size="small" aria-label={`Delete stage ${s.label}`} onClick={() => del(s.id)}><DeleteIcon fontSize="small" /></IconButton>
              </Tooltip>
            </Stack>
          ))}
        </Stack>
        <Divider sx={{ my: 2 }} />
        <Stack direction="row" spacing={1}>
          <TextField size="small" label="Add a new stage" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} sx={{ flex: 1 }} />
          <Button startIcon={<AddIcon />} onClick={add} variant="outlined">Add</Button>
        </Stack>

        {/* จุดเริ่มต้นของข้อมูล — ดีลที่เก่ากว่านี้ไม่ขึ้นบอร์ด/รายงาน แต่ไม่ได้ถูกลบ */}
        <Divider sx={{ my: 2 }}><Typography variant="caption" color="text.secondary">Data start date</Typography></Divider>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" type="date" label="Show deals created from" value={startDate}
            onChange={(e) => setStartDate(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          <Button variant="contained" onClick={saveStart} disabled={savingStart}>Save</Button>
          {startDate && <Button onClick={() => { setStartDate(''); }}>Clear</Button>}
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
          Deals created before this date are hidden from the board and the deal reports so the pipeline
          only shows current work. Nothing is deleted — the older records stay in the database and remain
          visible under Venio. Leave it empty to show everything.
        </Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// Lead-source badge meta — shared by the Kanban card and the list. Color-coded for quick scanning.
const SOURCE_META: Record<string, { label: string; color: 'primary' | 'warning' | 'success' | 'default' }> = {
  agency: { label: 'Agency', color: 'primary' },
  online: { label: 'Online', color: 'warning' },
  walk_in: { label: 'Walk-in', color: 'success' },
  other: { label: 'Other', color: 'default' },
};
const sourceMeta = (s?: string) => SOURCE_META[s ?? 'other'] ?? SOURCE_META.other;

// ── List / table view ──────────────────────────────────────────────────
const DEAL_COLS = [
  { key: 'customer', label: 'Customer / Deal' },
  { key: 'stage', label: 'Stage' },
  { key: 'customerType', label: 'Customer type' },
  { key: 'nationality', label: 'Nationality' },
  { key: 'budget', label: 'Budget' },
  { key: 'source', label: 'Source' },
  { key: 'projects', label: 'Projects' },
  { key: 'agency', label: 'Agency' },
  { key: 'agent', label: 'Agency salesperson' },
  { key: 'owner', label: 'Owner' },
  { key: 'sellerReport', label: 'Seller report' },
  { key: 'units', label: 'Units' },
  { key: 'value', label: 'Value' },
  { key: 'leadStatus', label: 'Lead status' },
  { key: 'nextFollowUp', label: 'Next follow-up' },
];

function DealsList({ board, onOpen, onChanged, filtered, onClearFilters }: {
  board: Board; onOpen: (id: string) => void; onChanged: () => void; filtered?: boolean; onClearFilters?: () => void;
}) {
  // แผ่ทุก deal จากทุกคอลัมน์เป็นแถวเดียว — most recently worked on first, as on the board
  const rows = useMemo(() => {
    const all = board.columns.flatMap((c) => c.deals.map((d) => ({ ...d, stageLabel: c.label, stageColor: c.color })));
    const at = (d: Deal) => d.lastActivity?.at ?? d.updatedAt;
    all.sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
    return all;
  }, [board]);
  const pg = usePagination(rows, 'deals-list');
  const names = useMemo(() => buildShortNames(boardPeople(rows)), [rows]);
  const { tagColor: colorOf } = useTagVocabulary('deal');

  const navigate = useNavigate();
  // Its columns are moved and hidden like every other table's. What people chose with the settings
  // this list had of its own is carried over the first time (before the table is drawn).
  const { user } = useAuth();
  const { pathname } = useLocation();
  useState(() => adoptOldSettings(columnStoreOf(user?.id ?? ''), window.localStorage, pageKey(pathname), 'ac_table_deals-list', DEAL_COLS));
  const sel = useRowSelection(rows.map((r) => r.id));
  const [moveAnchor, setMoveAnchor] = useState<null | HTMLElement>(null);
  const [rowMenu, setRowMenu] = useState<{ anchor: HTMLElement; deal: typeof rows[number] } | null>(null);
  const closeRow = () => setRowMenu(null);
  const copyPhone = (p: string) => { navigator.clipboard?.writeText(p).then(() => toast.success('Phone copied')).catch(() => {}); };
  const canExport = useCanExport();

  // stage lookups: exclude Lost stages from quick moves — those need a reason (use the board to mark Lost)
  const stageByKey = new Map(board.columns.map((c) => [c.key, c]));
  const moveTargets = board.columns.filter((c) => !c.isLost);
  const stageOptions = moveTargets.map((c) => ({ value: c.key, label: c.label }));

  const changeStage = async (id: string, stage: string) => {
    await api.patch(`/deals/${id}/stage`, { stage });
  };

  const bulkMove = async (stageKey: string) => {
    setMoveAnchor(null);
    const label = stageByKey.get(stageKey)?.label ?? stageKey;
    const ids = sel.ids;
    try {
      await Promise.all(ids.map((id) => changeStage(id, stageKey)));
      toast.success(`Moved ${ids.length} deal${ids.length > 1 ? 's' : ''} → ${label}`);
      sel.clear();
      onChanged();
    } catch (e) { toast.error(errMsg(e)); onChanged(); }
  };

  const renderCell = (key: string, d: typeof rows[number]) => {
    switch (key) {
      case 'customer':
        return (
          <TableCell key={key}>
            <Typography fontSize={13} fontWeight={600} noWrap>{d.lead?.name || d.customerName || d.dealName || d.bookingNo || '(no name)'}</Typography>
            {d.labels.length > 0 && (
              <Stack direction="row" spacing={0.5} sx={{ mt: 0.25 }}>
                {d.labels.slice(0, 3).map((l) => <TagChip key={l} label={l} color={colorOf(l)} />)}
              </Stack>
            )}
          </TableCell>
        );
      case 'stage':
        return (
          <TableCell key={key} onClick={(e) => e.stopPropagation()}>
            <InlineEdit type="select" value={d.stage} options={stageOptions}
              display={(v) => { const c = stageByKey.get(v); return <Chip size="small" label={c?.label ?? d.stageLabel} sx={{ bgcolor: c?.color ?? d.stageColor, color: '#fff', height: 20, fontSize: 11 }} />; }}
              onSave={async (v) => { await changeStage(d.id, v); toast.success('Stage updated'); onChanged(); }} />
          </TableCell>
        );
      case 'customerType':
        return (
          <TableCell key={key} sx={{ width: 130 }}>
            <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', gap: 0.5 }}>
              <Chip size="small" label={d.customerKind === 'existing' ? 'Existing' : 'New'}
                color={d.customerKind === 'existing' ? 'success' : 'default'}
                variant={d.customerKind === 'existing' ? 'filled' : 'outlined'} sx={{ height: 18, fontSize: 10 }} />
              {d.isRepeat && <Chip size="small" label="🔁" color="info" variant="outlined" sx={{ height: 18, fontSize: 10 }} />}
            </Stack>
          </TableCell>
        );
      case 'source':
        return (
          <TableCell key={key} sx={{ width: 90 }}>
            <Chip size="small" label={sourceMeta(d.source).label} color={sourceMeta(d.source).color} sx={{ height: 18, fontSize: 10 }} />
          </TableCell>
        );
      case 'projects':
        return (
          <TableCell key={key} sx={{ maxWidth: 200 }}>
            {d.projects.length ? (
              <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', gap: 0.5 }}>
                {d.projects.slice(0, 2).map((p) => <Chip key={p} size="small" label={p} sx={{ height: 18, fontSize: 10, maxWidth: 120 }} />)}
                {d.projects.length > 2 && <Chip size="small" label={`+${d.projects.length - 2}`} variant="outlined" sx={{ height: 18, fontSize: 10 }} />}
              </Stack>
            ) : <Typography fontSize={12} color="text.disabled">—</Typography>}
          </TableCell>
        );
      case 'leadStatus':
        return (
          <TableCell key={key} sx={{ width: 110 }}>
            <Chip size="small" label={d.lead ? `🔗 ${d.lead.status}` : 'No lead'} color={d.lead ? 'info' : 'default'}
              variant={d.lead ? 'filled' : 'outlined'} sx={{ height: 18, fontSize: 10 }} />
          </TableCell>
        );
      case 'agency':
        return <TableCell key={key}><Typography fontSize={12} noWrap>{d.agencyName ?? '—'}</Typography></TableCell>;
      case 'agent':
        return <TableCell key={key}><Typography fontSize={12} noWrap color={d.agentName ? 'text.primary' : 'text.disabled'}>{d.agentName || '—'}</Typography></TableCell>;
      case 'nationality':
        return <TableCell key={key}><Typography fontSize={12} noWrap color={real(d.nationality) ? 'text.primary' : 'text.disabled'}>{real(d.nationality) || '—'}</Typography></TableCell>;
      case 'budget':
        return <TableCell key={key} sx={{ maxWidth: 140 }}><Typography fontSize={12} noWrap color={real(d.budget) ? 'text.primary' : 'text.disabled'} title={real(d.budget) ?? undefined}>{real(d.budget) || '—'}</Typography></TableCell>;
      case 'owner':
        return <TableCell key={key}><AssigneeStack sales={d.assignedSales} closers={d.assignedClosers} names={names} /></TableCell>;
      case 'sellerReport':
        return (
          <TableCell key={key} sx={{ minWidth: 240, maxWidth: 320 }}>
            {d.sellerReport ? (
              <>
                <Typography fontSize={12.5} title={d.sellerReport.text} sx={{ wordBreak: 'break-word', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{d.sellerReport.text}</Typography>
                <Typography fontSize={11} color="text.secondary">
                  {REPORT_KIND_LABEL[d.sellerReport.kind] ?? 'Report'}{d.sellerReport.by ? ` by ${shortName(names, d.sellerReport.by)}` : ''} · {fmtDateTime(d.sellerReport.at)}
                </Typography>
              </>
            ) : <Typography fontSize={12} color="text.secondary">No report yet</Typography>}
          </TableCell>
        );
      case 'units':
        return <TableCell key={key} align="right">{d.unitCount}</TableCell>;
      case 'value':
        return <TableCell key={key} align="right"><Typography fontSize={12}>{d.value > 0 ? money(d.value) : '—'}</Typography></TableCell>;
      case 'nextFollowUp':
        return (
          <TableCell key={key}>
            {d.nextFollowUpAt
              ? <Typography fontSize={12} fontWeight={d.overdue ? 700 : 400} color={d.overdue ? 'error.main' : 'text.secondary'} noWrap>
                  {d.overdue && <EventBusyIcon sx={{ fontSize: 13, mr: 0.3, verticalAlign: 'text-bottom' }} />}
                  {d.overdue ? 'Overdue · ' : ''}{fmtDate(d.nextFollowUpAt)}
                </Typography>
              : <Typography fontSize={12} color="text.disabled">—</Typography>}
          </TableCell>
        );
      default: return null;
    }
  };

  return (
    <>
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
        <PageColumnsButton text />
      </Stack>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox" sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 3 }}>
                <Checkbox size="small" checked={sel.allSelected} indeterminate={sel.someSelected} onChange={sel.toggleAll} />
              </TableCell>
              {DEAL_COLS.map((c) => (
                <TableCell key={c.key} align={c.key === 'units' || c.key === 'value' ? 'right' : 'left'}>{c.label}</TableCell>
              ))}
              <TableCell padding="checkbox" />
            </TableRow>
          </TableHead>
          <TableBody>
            {pg.pageRows.map((d) => (
              <TableRow key={d.id} hover selected={sel.has(d.id)} sx={{ cursor: 'pointer' }} onClick={() => onOpen(d.id)}>
                <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()} sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                  <Checkbox size="small" checked={sel.has(d.id)} onChange={() => sel.toggle(d.id)} />
                </TableCell>
                {DEAL_COLS.map((c) => renderCell(c.key, d))}
                <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                  <Tooltip title="Quick actions">
                    <IconButton size="small" aria-label="Quick actions" aria-haspopup="menu" onClick={(e) => setRowMenu({ anchor: e.currentTarget, deal: d })}><MoreVertIcon fontSize="small" /></IconButton>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={DEAL_COLS.length + 2} sx={{ p: 0 }}>
                {filtered
                  ? <EmptyState title="No matching deals" message="Nothing matches these filters. Try clearing some of them." onCreate={onClearFilters} createLabel="Clear filters" />
                  : <EmptyState title="No deals yet" message="Deals appear here when a customer is converted to a deal or imported from Venio." />}
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </TableContainer>

      <BulkBar count={sel.count} onClear={sel.clear} actions={[
        { label: 'Move to stage', icon: <TableRowsIcon fontSize="small" />, onClick: () => setMoveAnchor(document.getElementById('deals-bulk-anchor')) },
      ]} />
      {/* anchor + menu for the bulk stage picker */}
      <Box id="deals-bulk-anchor" sx={{ position: 'fixed', left: '50%', bottom: 'calc(60px + var(--page-bar-bottom-h, 0px))', width: 0, height: 0 }} />
      <Menu anchorEl={moveAnchor} open={Boolean(moveAnchor)} onClose={() => setMoveAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }} transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        {moveTargets.map((c) => (
          <MenuItem key={c.key} onClick={() => bulkMove(c.key)}>
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.color, mr: 1 }} />{c.label}
          </MenuItem>
        ))}
      </Menu>

      {/* Per-row quick actions (#3) */}
      <Menu anchorEl={rowMenu?.anchor} open={Boolean(rowMenu)} onClose={closeRow}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {rowMenu && [
          <MenuItem key="open" onClick={() => { onOpen(rowMenu.deal.id); closeRow(); }}>Open deal</MenuItem>,
          rowMenu.deal.leadId ? <MenuItem key="cust" onClick={() => { navigate(`/customers/${rowMenu.deal.leadId}`); closeRow(); }}>Open customer</MenuItem> : null,
          rowMenu.deal.customerPhone ? <MenuItem key="call" component="a" href={`tel:${rowMenu.deal.customerPhone}`} onClick={closeRow}>Call {rowMenu.deal.customerPhone}</MenuItem> : null,
          canExport && rowMenu.deal.customerPhone ? <MenuItem key="copy" onClick={() => { copyPhone(rowMenu.deal.customerPhone!); closeRow(); }}>Copy phone</MenuItem> : null,
          <Divider key="d1" />,
          <Typography key="hdr" variant="caption" color="text.secondary" sx={{ px: 2, py: 0.5, display: 'block' }}>Move to stage</Typography>,
          ...moveTargets.map((c) => (
            <MenuItem key={c.key} onClick={async () => { closeRow(); try { await changeStage(rowMenu.deal.id, c.key); toast.success(`Moved → ${c.label}`); onChanged(); } catch (e) { toast.error(errMsg(e)); } }}>
              <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.color, mr: 1 }} />{c.label}
            </MenuItem>
          )),
        ]}
      </Menu>
    </>
  );
}

// ── Deal Detail panel (แก้ objection / next follow-up / commission + timeline + tasks) ──
type DealFull = {
  id: string; bookingNo: string | null; dealName: string | null; status: string; stageLabel: string;
  customerName: string | null; customerPhone: string | null; value: number;
  saleName: string | null; closerName: string | null;
  agency: { id: string; name: string; code: string | null } | null;
  objection: string | null; probability: number | null; probabilityNote: string | null;
  nextFollowUpAt: string | null; commissionPct: number | null; cashback: number | null; cashBonus: number | null;
  // Commission PR 2 — the agency rate the system filled in, and where it came from
  commissionPctPrefill?: number | null; commissionPctPrefillSource?: 'contract' | 'default' | 'expired_default' | null;
  unitCount: number; labels: string[]; interestedProjects: string[];
  reportStatus: string | null;
  quotaCategory?: string | null;
  bookingSyncedAt?: string | null;
  // Phase 1 — Holding / Reservation under the merged funnel stage; null everywhere else.
  subStatus?: SubStatus | null;
  soldAt?: string | null;
};
type DetailResp = {
  deal: DealFull & { saleId: string | null; closerId: string | null; agencyId: string | null; leadId: string | null; lostReason?: string | null };
  lead: { id: string; name: string; firstName: string | null; lastName: string | null; phone: string | null; email?: string | null; primaryType: string; status: string; source?: string | null; tags?: string[]; languageTag?: string | null; nationality?: string | null; qualBudget?: string | null; lastContactedAt: string | null; nextFollowUpAt: string | null; createdAt?: string | null } | null;
  tasks: { id: string; title: string; status: string; dueDate: string | null }[];
  timeline: { id: string; source: 'deal' | 'lead'; kind: string; label: string; at: string; by: string | null; detail: any; summary: string | null; status: string | null }[];
  /**
   * The last office visit with something written on it (owner, 2026-10-26) — preferring one
   * recorded against this deal over one recorded against the customer. `unreportedVisits` counts
   * visits that happened and were never written up; it is the reason a deal can look quiet.
   */
  lastReport?: {
    id: string; visitNo: string | null; visitAt: string; visitType: string | null;
    purpose: string | null; note: string | null; result: string | null; feedback: string | null;
    problemHelp: string | null; nextAction: string | null; nextVisitDate: string | null;
    nextPlanStatus: string | null; discussionTopics: string[];
    onThisDeal: boolean; byName: string | null;
  } | null;
  unreportedVisits?: number;
  lastReportBasis?: string;
  leadActivityCount?: Record<string, number>;
  /** The sellers' reports and everything that changed, in words: the top of the dialog. */
  activity?: DealActivityData;
  /** Where the customer stands on the way to buying (api/src/deals/journey.rules.ts). */
  journey?: DealJourneyData | null;
  leadRecords?: {
    tasks: LeadRec[]; notes: LeadRec[]; documents: LeadRec[]; appointments: LeadRec[]; conversations: LeadRec[];
  } | null;
};
type LeadRec = { id: string; kind: string; status: string | null; dueDate: string | null; createdAt: string; title: string | null; text: string | null; url: string | null; channel: string | null; createdById?: string | null; createdByName?: string | null; editedById?: string | null; editedByName?: string | null; editedAt?: string | null; imported?: boolean };
type LeadOpt = { id: string; name: string; firstName: string | null; lastName: string | null; phone: string | null; primaryType: string };

/** A section read now and then. What is inside is loaded when it is first opened, and kept after that. */
function Folded({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Accordion variant="outlined" disableGutters TransitionProps={{ mountOnEnter: true }}>
      <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />}>
        <Stack direction="row" alignItems="center" spacing={1}>{icon}<Typography fontWeight={700} fontSize={17}>{title}</Typography></Stack>
      </AccordionSummary>
      <AccordionDetails>{children}</AccordionDetails>
    </Accordion>
  );
}

// input datetime-local Show/รับเป็นเวลาไทย (Asia/Bangkok) ไม่ใช่ UTC
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  // ดึง Y-M-D H:m ของเวลาไทยออกมาตรง ๆ ผ่าน en-CA (จัดรูป YYYY-MM-DD)
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}
function fromLocalInput(v: string) {
  if (!v) return null;
  // v คือเวลาไทย → ต่อ +07:00 ให้ Date ตีความถูกโซน
  return new Date(`${v}:00+07:00`).toISOString();
}

// Commission PR 2 — says where the deal's agency rate came from, and whether someone changed it.
const PREFILL_LABEL: Record<string, string> = {
  contract: "agency's contract rate",
  default: 'company default for the agency type',
  expired_default: 'company default — the agency agreement has expired',
};
function CommissionRateHint({ deal, value, onUse }: {
  deal?: { agency?: { id: string } | null; commissionPctPrefill?: number | null; commissionPctPrefillSource?: string | null } | null;
  value: unknown;
  onUse: (v: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (!deal) return null;
  const typed = value === '' || value == null ? null : Number(value);
  const prefill = deal.commissionPctPrefill ?? null;
  const src = PREFILL_LABEL[deal.commissionPctPrefillSource ?? ''] ?? 'agency rate';
  if (prefill != null) {
    if (typed === prefill) return <>Filled in from the {src}</>;
    return (
      <>Changed by hand · the {src} is {prefill}%{' '}
        <Link component="button" type="button" variant="caption" onClick={() => onUse(prefill)}>Use {prefill}%</Link>
      </>
    );
  }
  // Older deals (before the agency rate existed) have nothing filled in — offer the agency's rate today.
  if (typed == null && deal.agency?.id) {
    const fetchRate = async () => {
      setBusy(true);
      try {
        const { data } = await api.get<{ effective: { ratePct: number | null; explanation: string } }>(`/commission-settings/agency/${deal.agency!.id}`);
        if (data.effective.ratePct != null) onUse(data.effective.ratePct);
        else toast.info(data.effective.explanation);
      } catch (e) { toast.error(errMsg(e)); }
      finally { setBusy(false); }
    };
    return <Link component="button" type="button" variant="caption" disabled={busy} onClick={fetchRate}>Use the agency's rate</Link>;
  }
  return null;
}

/**
 * Agency picker (2026-09-28). There are ~1,900 agencies and the page only preloads 500, so the box
 * used to look empty for most deals and could not find the rest. It searches the server as you type,
 * and always keeps the deal's own agency in the list so it is shown even when it is not in a result.
 */
function AgencyPicker({ current, valueId, options, onChange }: {
  current: AgencyOpt | null;
  valueId: string;
  options: AgencyOpt[];
  onChange: (id: string) => void;
}) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<AgencyOpt[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) { setFound([]); setBusy(false); return; }
    setBusy(true);
    const timer = setTimeout(() => {
      api.get<AgencyOpt[]>(`/agencies?search=${encodeURIComponent(q)}&limit=20`)
        .then((r) => setFound(Array.isArray(r.data) ? r.data : []))
        .catch(() => setFound([]))
        .finally(() => setBusy(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);

  // what is shown: the search results (or the preloaded list), always including the deal's agency
  const list = useMemo(() => {
    const base = found.length || text.trim().length >= 2 ? found : options;
    const seen = new Set(base.map((a) => a.id));
    return current && !seen.has(current.id) ? [current, ...base] : base;
  }, [found, options, text, current]);

  const selected = list.find((a) => a.id === valueId)
    ?? (current && current.id === valueId ? current : null);

  return (
    <Autocomplete
      size="small" options={list} loading={busy}
      getOptionLabel={(o) => o.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      filterOptions={(x) => x} // the server already filtered
      value={selected}
      onChange={(_, v) => onChange(v?.id ?? '')}
      onInputChange={(_, v, reason) => { if (reason === 'input') setText(v); }}
      noOptionsText={text.trim().length < 2 ? 'Type at least 2 letters to search' : busy ? 'Searching…' : 'No agency found'}
      renderInput={(p) => <TextField {...p} label="Agency" placeholder="Search by name or code" />}
    />
  );
}

function DealDetail({ id, isManager, agencies, owners, stages, onClose, onSaved }: {
  id: string; isManager: boolean; agencies: AgencyOpt[];
  /** Seller / Closer options for the Convert to Sold Deal wizard (from /deals/meta). */
  owners: { id: string; name: string }[];
  stages: { key: string; label: string; isLost: boolean }[];
  onClose: () => void; onSaved: () => void;
}) {
  const [data, setData] = useState<DetailResp | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, any>>({});
  const [baseForm, setBaseForm] = useState<Record<string, any>>({});
  // One expression, read twice: the close guard and the Print button both need to know whether the
  // form holds edits the server has not seen.
  const dirty = !!data && JSON.stringify(form) !== JSON.stringify(baseForm);
  const guard = useUnsavedGuard(dirty);
  // The tag list shared with leads, for the Tags field below
  const { tags: dealTags, tagColor: dealTagColor } = useTagVocabulary('deal');
  const [leadOpts, setLeadOpts] = useState<LeadOpt[]>([]);
  const [leadSug, setLeadSug] = useState<{ id: string; name: string; phone: string | null; primaryType: string; agencyName: string | null; score: number; reasons: string[] }[]>([]);
  const [linking, setLinking] = useState(false);
  const [changingLink, setChangingLink] = useState(false); // "Change customer" reveal (non-committal until re-picked)
  const [stageLost, setStageLost] = useState<{ key: string; label: string } | null>(null); // Funnel Stage → Lost prompt
  // Funnel Stage → Holding / Reservation asks which one, exactly as a drop on the board does.
  const [stageSub, setStageSub] = useState<{ key: string; label: string } | null>(null);
  const [convertOpen, setConvertOpen] = useState(false);
  // ASSIGN-MULTI: Sales/Closer bind to the linked lead's ownerIds/closerIds (Employee ids, multi)
  const [empOpts, setEmpOpts] = useState<{ id: string; name: string; code?: string }[]>([]);
  useEffect(() => { api.get<{ id: string; name: string; code?: string }[]>('/employees/options').then((r) => setEmpOpts(r.data ?? [])).catch(() => {}); }, []);
  const [staffOpts, setStaffOpts] = useState<StaffOpt[]>([]);
  // Set when the server REFUSES this agency's staff list - shown under the field.
  const [staffRefusal, setStaffRefusal] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setErr('');
      const { data } = await api.get<DetailResp>(`/deals/${id}`);
      setData(data);
      const d = data.deal;
      // Customer phone: fill-if-empty from the linked customer's phone/mobile (DEAL-PHONE-SYNC)
      const seededPhone = d.customerPhone || (data.lead as any)?.phone || (data.lead as any)?.mobile || '';
      const loadedForm: Record<string, any> = {
        dealName: d.dealName ?? '', customerPhone: seededPhone,
        objection: d.objection ?? '', probability: d.probability ?? '',
        probabilityNote: d.probabilityNote ?? '',
        reportStatus: d.reportStatus ?? '',
        quotaCategory: d.quotaCategory ?? '',
        nextFollowUp: toLocalInput(d.nextFollowUpAt),
        commissionPct: d.commissionPct ?? '', cashback: d.cashback ?? '', cashBonus: d.cashBonus ?? '',
        // A2 — anything not explicitly 'rental' is a sale, matching the server's own default
        dealType: (d as any).dealType === 'rental' ? 'rental' : 'sale',
        rentMonthly: (d as any).rentMonthly ?? '', rentMonths: (d as any).rentMonths ?? '',
        unitCount: d.unitCount ?? 1,
        unitIds: (d as { unitIds?: string[] }).unitIds ?? [],
        saleId: d.saleId ?? '', closerId: d.closerId ?? '', agencyId: d.agencyId ?? '',
        // ASSIGN-MULTI: multi Sales/Closer come from the linked lead (Employee ids)
        ownerIds: (data.lead as any)?.ownerIds ?? [], closerIds: (data.lead as any)?.closerIds ?? [],
        leadId: d.leadId ?? '',
        agencyStaffId: (d as any).agencyStaffId ?? '', agentName: (d as any).agentName ?? '',
        agentPhone: (d as any).agentPhone ?? '',
        interestedProjects: d.interestedProjects ?? [],
        labels: d.labels ?? [],
        // Nationality + Language live on the linked customer
        nationality: (data.lead as any)?.nationality ?? '',
        languageTag: (data.lead as any)?.languageTag ?? '',
        budget: data.lead?.qualBudget ?? '',
      };
      setForm(loadedForm); setBaseForm(loadedForm);
    } catch (e) { setErr(errMsg(e)); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // ยังไม่ผูกลูกค้า → ให้ระบบเสนอ Lead ที่จับคู่ได้ (คนกดยืนยันเอง)
  useEffect(() => {
    if (!data || data.lead) { setLeadSug([]); return; }
    api.get<{ suggestions: any[] }>(`/deals/${id}/lead-suggestions`)
      .then((r) => setLeadSug(r.data.suggestions ?? [])).catch(() => setLeadSug([]));
  }, [data, id]);

  const linkLead = async (leadId: string) => {
    setLinking(true);
    try { await api.patch(`/deals/${id}`, { leadId }); setChangingLink(false); await load(); }
    catch (e) { setErr(errMsg(e)); } finally { setLinking(false); }
  };

  // Funnel Stage — move the deal to the picked Kanban stage (reuses the drag/move endpoint, which
  // also syncs reportStatus + timeline). A Lost stage prompts for a reason first.
  const changeStage = async (stageKey: string, reason?: string, subStatus?: SubStatus) => {
    if (!stageKey) return;
    // Re-picking the same stage is a no-op — except for the merged one, where only the sub status changes.
    if (stageKey === data?.deal?.status && !subStatus && !needsSubStatus(stageKey)) return;
    const stg = stages.find((s) => s.key === stageKey);
    if (stg?.isLost && !reason) { setStageLost({ key: stageKey, label: stg.label }); return; }
    // The merged stage can't be inferred — ask, never guess (the server refuses it without one).
    if (needsSubStatus(stageKey) && !subStatus) { setStageSub({ key: stageKey, label: stg?.label ?? stageKey }); return; }
    try {
      await api.patch(`/deals/${id}/stage`, { stage: stageKey, reason, subStatus });
      // update the box + top chip locally (don't full-reload — that would discard other in-progress edits)
      setData((prev) => (prev ? { ...prev, deal: { ...prev.deal, status: stageKey, stageLabel: stg?.label ?? prev.deal.stageLabel, subStatus: subStatus ?? null } } : prev));
      onSaved(); // refresh the board behind the modal
    } catch (e) { setErr(errMsg(e)); }
  };

  // ── Conversation minutes (shared with the Customer's Conversation tab) ──
  const { user } = useAuth();
  const navigate = useNavigate();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  // "Send to Booking" is Manager/Admin only (excludes Closer/Sales) — stricter than isManager.
  const canSendBooking = ['manager', 'admin', 'super_admin'].includes(user?.role ?? '');
  const isAgencySupport = user?.employee?.position === 'agency_support';
  // An external agency login. Holdings are refused for these server-side
  // (`visibilityFilter` returns 'none'), so the button is not offered either.
  const isAgencyUser = user?.role === 'agency_user';
  const canEditConv = isManager || !isAgencySupport; // Management + Sales edit/delete; Agency Support view-only
  const [noteText, setNoteText] = useState('');
  // how it was done (owner, 2026-12-15, #29): asked for every new General Note
  const [noteChannel, setNoteChannel] = useState('');
  // An online deal's note is its follow-up report (DealFollowUpReport; owner, 2026-12-09, 53.jpg)
  const [onlineReport, setOnlineReport] = useState(false);
  const [editConvId, setEditConvId] = useState<string | null>(null);
  const [editConvText, setEditConvText] = useState('');
  const [busyRec, setBusyRec] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState('');
  // The door this dialog was missing (owner, 2026-11-17): a deal could only ever carry the ONE
  // auto task that the Next Follow-up date creates as a side effect.
  const [taskOpen, setTaskOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const sendToBooking = async () => {
    setSending(true); setSendMsg('');
    try {
      const { data: res } = await api.post<{ ok: boolean; status: number }>(`/deals/${id}/send-to-booking`, {});
      setSendMsg(res.ok ? '✓ Sent to CTN Booking system' : `Booking system replied ${res.status} — check the sheet`);
      await load();
    } catch (e) { setSendMsg(errMsg(e)); } finally { setSending(false); }
  };
  const leadId = data?.lead?.id;
  const completeLeadTask = async (recId: string) => {
    setBusyRec(true);
    try { await api.patch(`/customer-leads/records/${recId}`, { status: 'done' }); await load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusyRec(false); }
  };
  // Conversation minutes → stored as kind 'conversation' so they also appear in Customer detail → Conversation tab
  const addConversation = async () => {
    if (!leadId || !noteText.trim()) return;
    if (!isActivityChannel(noteChannel)) { toast.error('Choose the channel: message, call or meet'); return; }
    setBusyRec(true);
    try {
      await api.post(`/customer-leads/${leadId}/records`, { kind: 'conversation', data: { note: noteText.trim(), channel: noteChannel } });
      setNoteText(''); setNoteChannel(''); await load(); toast.success('General note added');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusyRec(false); }
  };
  const saveEditConversation = async () => {
    if (!editConvId || !editConvText.trim()) return;
    // the note's channel stays with it when its words are changed
    const kept = data?.leadRecords?.conversations.find((c) => c.id === editConvId)?.channel;
    setBusyRec(true);
    try {
      await api.patch(`/customer-leads/records/${editConvId}`, { data: { note: editConvText.trim(), ...(isActivityChannel(kept) ? { channel: kept } : {}) } });
      setEditConvId(null); setEditConvText(''); await load(); toast.success('General note updated');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusyRec(false); }
  };
  const deleteConversation = async (recId: string) => {
    if (!(await confirmAction({ title: 'Delete this general note?', message: "It's also removed from the customer's General Note tab. This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    setBusyRec(true);
    try { await api.delete(`/customer-leads/records/${recId}`); await load(); toast.success('General note deleted'); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusyRec(false); }
  };

  /**
   * The agency's own salespeople, for the Agent field.
   *
   * A 403 here is a RULE, not a fault: `assertAgencyAccess` allows a salesperson only the agencies
   * assigned to them, while this deal is visible because they own its lead. Both rules are
   * deliberate and they disagree about this one list. Swallowing the refusal left an empty dropdown
   * with nothing on screen to explain it - the same failure shape as the visit files panel, which
   * took three days to notice. So the refusal is shown, and the field stays typeable.
   */
  useEffect(() => {
    const aid = data?.deal.agencyId;
    setStaffRefusal(null);
    if (!aid) { setStaffOpts([]); return; }
    api.get<StaffOpt[]>(`/agencies/${aid}/staff`)
      .then((r) => setStaffOpts(Array.isArray(r.data) ? r.data : []))
      .catch((e) => { setStaffOpts([]); setStaffRefusal(refusalMsg(e)); });
  }, [data?.deal.agencyId]);

  const searchLeads = async (q: string) => {
    if (q.trim().length < 2) return;
    try { const { data } = await api.get<LeadOpt[]>(`/deals/lead-search?q=${encodeURIComponent(q)}`); setLeadOpts(data); }
    catch { /* ignore */ }
  };

  const save = async () => {
    if (saving) return;
    const pct = form.commissionPct === '' || form.commissionPct == null ? null : Number(form.commissionPct);
    if (pct != null && (isNaN(pct) || pct < 0 || pct > 100)) { setErr('Enter a commission between 0 and 100%'); return; }
    if (form.cashBonus !== '' && form.cashBonus != null && Number(form.cashBonus) < 0) { setErr("The cash bonus can't be negative"); return; }
    if (form.unitCount !== '' && form.unitCount != null && Number(form.unitCount) < 0) { setErr("The unit count can't be negative"); return; }
    setSaving(true);
    try {
      setErr('');
      await api.patch(`/deals/${id}`, {
        dealName: form.dealName, customerPhone: form.customerPhone,
        objection: form.objection, probability: form.probability, probabilityNote: form.probabilityNote,
        // reportStatus is no longer edited here — the Funnel Stage box drives the stage directly
        // (via /deals/:id/stage), which syncs reportStatus server-side. Sending a stale value would
        // move the stage back, so we omit it.
        quotaCategory: form.quotaCategory || null,
        interestedProjects: form.interestedProjects ?? [],
        // Tags. The server has accepted `labels` on a deal since the field was added and no
        // screen ever sent them: they arrived only from the Venio import. This is the first
        // place a person can set one.
        labels: form.labels ?? [],
        nextFollowUpAt: fromLocalInput(form.nextFollowUp),
        commissionPct: form.commissionPct, cashBonus: form.cashBonus,
        // A2 — rent is sent only for a rental, so switching back to a sale does not leave a stale
        // lease on the record that a later report could pick up
        dealType: form.dealType,
        rentMonthly: form.dealType === 'rental' ? form.rentMonthly : null,
        rentMonths: form.dealType === 'rental' ? form.rentMonths : null,
        // The server derives `unitCount` from the picked units once there are any, so the two
        // cannot disagree in a report. The typed number is still sent: it is what counts when no
        // unit has been chosen, which is every deal that predates this field.
        unitCount: form.unitCount,
        unitIds: form.unitIds ?? [],
        agencyStaffId: form.agencyStaffId || null, agentName: form.agentName || null,
        agentPhone: form.agentPhone || null,
        // Nationality + Language persist to the linked customer (server writes them to the CustomerLead)
        nationality: form.nationality || null, languageTag: form.languageTag || null,
        // Budget only when it was changed — an old free-text budget that nobody touched stays as it is
        ...(form.budget !== baseForm.budget ? { budget: form.budget || null } : {}),
        leadId: form.leadId || null,
        // Sales/Closer are now assigned on the linked customer (below) — the deal's primary
        // saleId/closerId is derived server-side. Agency stays manager-only here.
        ...(isManager ? { agencyId: form.agencyId || null } : {}),
      });
      // ASSIGN-MULTI: persist multi Sales/Closer to the linked customer (source of truth) — only when changed
      const origOwners: string[] = (data?.lead as any)?.ownerIds ?? [];
      const origClosers: string[] = (data?.lead as any)?.closerIds ?? [];
      const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
      if (form.leadId && (!sameSet(form.ownerIds ?? [], origOwners) || !sameSet(form.closerIds ?? [], origClosers))) {
        await api.patch(`/customer-leads/${form.leadId}`, { ownerIds: form.ownerIds ?? [], closerIds: form.closerIds ?? [] });
      }
      await load();
      onSaved();
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  // Photo Evidence upload — saves to the linked customer's Photo Evidence tab (same store).
  const onPickPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length || !form.leadId) return;
    setPhotoMsg(''); setPhotoBusy(true);
    try {
      let n = 0;
      for (const file of files) {
        const bad = validatePhoto(file);
        if (bad) { setPhotoMsg(bad); continue; }
        const up = await uploadLeadPhoto(file);
        await createLeadPhotoRecord(form.leadId, { ...up, uploadedByName: user?.name });
        n++;
      }
      if (n) setPhotoMsg(`${n} photo${n > 1 ? 's' : ''} saved to the customer's Photo report.`);
    } catch (err) { setPhotoMsg(errMsg(err)); } finally { setPhotoBusy(false); }
  };

  const d = data?.deal;
  const f = (k: string) => (e: any) => setForm((s) => ({ ...s, [k]: e.target.value }));

  // D5 — remove a card (soft-delete) for a misclick/mistake; distinct from moving to "Cancelled".
  const [removeOpen, setRemoveOpen] = useState(false);
  const removeCard = async (reason: string) => {
    setRemoveOpen(false);
    try { setSaving(true); await api.delete(`/deals/${id}`, { data: { reason } }); onSaved(); onClose(); }
    catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <>
    <Dialog open onClose={guard(onClose)} maxWidth="md" fullWidth fullScreen={fullScreen}>
      <DialogTitle sx={{ pr: 1, py: 1.5 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="h6" fontWeight={700} sx={{ flex: 1 }} noWrap>
            {/* the customer's name as it is now, as on the card: the copy on the deal is never renamed */}
            {data?.lead?.name || d?.customerName || d?.dealName || d?.bookingNo || 'Deal'}
          </Typography>
          {(isManager || (d && user && (d as any).createdById === user.id)) && (
            <Tooltip title="Remove card (for a misclick/mistake — use the Cancelled stage for a real lost deal)">
              <IconButton color="error" aria-label="Remove card" onClick={() => setRemoveOpen(true)}><DeleteIcon /></IconButton>
            </Tooltip>
          )}
          <Tooltip title="Close"><IconButton aria-label="Close" onClick={guard(onClose)}><CloseIcon /></IconButton></Tooltip>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>

        {err && data && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {err && !data && <LoadError compact what="this deal" error={err} onRetry={load} />}
        {!data && !err && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}

        {d && (
          <>
            <DealKeyFacts deal={{ ...d, customerName: data.lead?.name || d.customerName }} activity={data.activity}
              customerActions={data.lead && !changingLink ? (
                <>
                  <Chip size="small" label={data.lead.primaryType} />
                  <Tooltip title="Open customer in a new tab">
                    <IconButton aria-label="Open customer in a new tab" onClick={() => window.open(`/customers/${data.lead!.id}`, '_blank')}><OpenInNewIcon fontSize="small" /></IconButton>
                  </Tooltip>
                  {/* request 52: a small chat window with the customer, for the people who use the Unified Inbox */}
                  {seesOnlineSale(user) && <DealChatButton leadId={data.lead.id} name={data.lead.name} />}
                  {isManager && (
                    <Tooltip title="Change linked customer (you can cancel)">
                      <IconButton aria-label="Change linked customer" disabled={linking} onClick={() => setChangingLink(true)}><SwapHorizIcon fontSize="small" /></IconButton>
                    </Tooltip>
                  )}
                </>
              ) : undefined} />
            <DealJourney dealId={id} journey={data.journey} onSaved={load} />

            {(!data.lead || changingLink) && (
              <Stack spacing={1} sx={{ mb: 2 }}>
                {/* ลูกค้าที่ผูก (leadId) */}
                {/* เฟส 2 — ระบบเสนอ Lead ที่น่าจะใช่ ให้กดยืนยันผูก */}
                {!data.lead && leadSug.length > 0 && (
                  <Box sx={{ p: 1, borderRadius: 1, border: '1px dashed', borderColor: 'info.main', bgcolor: 'info.light', mb: 0.5 }}>
                    <Typography fontSize={11} fontWeight={700} color="info.dark" sx={{ mb: 0.5 }}>
                      Suggested customer{leadSug.length > 1 ? 's' : ''} for this deal
                    </Typography>
                    <Stack spacing={0.5}>
                      {leadSug.map((sg) => (
                        <Stack key={sg.id} direction="row" alignItems="center" spacing={1}
                          sx={{ p: 0.5, borderRadius: 1, bgcolor: 'background.paper' }}>
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography fontSize={12} fontWeight={600} noWrap>{sg.name}</Typography>
                            <Typography fontSize={10} color="text.secondary" noWrap>
                              {sg.phone ? `☎ ${sg.phone} · ` : ''}{sg.reasons.join(' · ')} ({sg.score}%)
                            </Typography>
                          </Box>
                          <Button size="small" variant="contained" disabled={linking}
                            onClick={() => linkLead(sg.id)}>Link</Button>
                        </Stack>
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* Link/change customer — shown when the deal isn't linked (imports / manual bookings) or when
                    the user chose to change it. Picking re-links immediately (non-committal until then — Cancel
                    keeps the original). Phone fills from the customer via load's fill-if-empty. */}
                <Stack direction="row" spacing={1} alignItems="center">
                  <Autocomplete
                    fullWidth size="small" options={leadOpts}
                    filterOptions={(x) => x}
                    getOptionLabel={(o) => `${o.name}${o.phone ? ` · ${o.phone}` : ''}`}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    value={null} disabled={linking}
                    onInputChange={(_, v) => searchLeads(v)}
                    onChange={(_, v) => { if (v?.id) linkLead(v.id); }}
                    renderInput={(p) => <TextField {...p} label={changingLink ? 'Change customer (type name/phone ≥2 chars)' : 'Link a customer (type name/phone ≥2 chars)'} />}
                  />
                  {changingLink && <Button size="small" onClick={() => setChangingLink(false)} disabled={linking}>Cancel</Button>}
                </Stack>
              </Stack>
            )}

            {data.activity && <DealHistory activity={data.activity} unreported={data.unreportedVisits} />}

            <Divider sx={{ my: 2 }} />
            <Typography component="h3" sx={{ fontSize: 20, fontWeight: 800, mb: 1.5 }}>Deal details</Typography>
            <Stack spacing={1.75}>
              {/* Deal Name + Phone */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField size="small" label="Deal name" value={form.dealName} onChange={f('dealName')} fullWidth
                  placeholder="e.g. Mr. John LIWB 1234"
                  helperText="Please input a unique deal name for easier identification." />
                <TextField size="small" label="Customer phone" value={form.customerPhone} onChange={f('customerPhone')} fullWidth />
              </Stack>

              {/* Nationality + Language + Budget — stored on the linked customer */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <Autocomplete
                  fullWidth size="small" options={COUNTRIES} disabled={!data.lead}
                  value={form.nationality || null}
                  onChange={(_, v) => setForm((s) => ({ ...s, nationality: v || '' }))}
                  renderInput={(p) => <TextField {...p} label="Nationality" helperText={!data.lead ? 'Link a customer first' : undefined} />}
                />
                <TextField select size="small" label="Language" value={form.languageTag || ''} onChange={f('languageTag')} disabled={!data.lead} fullWidth
                  helperText={!data.lead ? 'Link a customer first' : undefined}>
                  <MenuItem value=""><em>— Not set —</em></MenuItem>
                  {LANGS.map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
                </TextField>
                <TextField select size="small" label="Budget" value={form.budget || ''} onChange={f('budget')} disabled={!data.lead} fullWidth
                  helperText={!data.lead ? 'Link a customer first' : form.budget && !isBudgetBand(form.budget) ? 'Typed before ranges existed — please pick a range' : undefined}>
                  <MenuItem value=""><em>— Not set —</em></MenuItem>
                  {/* keep an old free-text budget visible as the current value until a range is picked */}
                  {form.budget && !isBudgetBand(form.budget) && <MenuItem value={form.budget}>As typed: {form.budget}</MenuItem>}
                  {BUDGET_BANDS.map((b) => <MenuItem key={b} value={b}>{b}</MenuItem>)}
                </TextField>
              </Stack>

              {/* Funnel Stage + Quota Category + Interested Project */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField
                  size="small" select label="Funnel Stage"
                  value={stages.some((s) => s.key === data.deal.status) ? data.deal.status : ''}
                  onChange={(e) => changeStage(e.target.value)} fullWidth
                  helperText={needsSubStatus(data.deal.status) ? (
                    <>
                      {isSubStatus(data.deal.subStatus)
                        ? `Sub status: ${SUB_STATUS_LABEL[data.deal.subStatus]} · `
                        : 'Sub status not set · '}
                      <Button
                        size="small" variant="text"
                        sx={{ minWidth: 0, p: 0, fontSize: 11, verticalAlign: 'baseline' }}
                        onClick={() => setStageSub({ key: data.deal.status, label: data.deal.stageLabel })}
                      >
                        Change
                      </Button>
                    </>
                  ) : undefined}
                >
                  {!stages.some((s) => s.key === data.deal.status) && (
                    <MenuItem value=""><em>{data.deal.stageLabel}</em></MenuItem>
                  )}
                  {stages.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
                </TextField>
                <TextField
                  size="small" select label="Quota category"
                  value={form.quotaCategory ?? ''} onChange={f('quotaCategory')} fullWidth
                >
                  <MenuItem value=""><em>— Not set —</em></MenuItem>
                  {QUOTA_CATEGORIES.map((q) => <MenuItem key={q} value={q}>{q}</MenuItem>)}
                </TextField>
              </Stack>
              <ProjectMultiSelect value={form.interestedProjects ?? []} onChange={(v) => setForm((s) => ({ ...s, interestedProjects: v }))} />

              {/* Tags, from the list shared with leads (Settings -> Tags). Typing a new one is
                  allowed; the server folds whatever arrives to one canonical spelling. */}
              <Autocomplete
                multiple freeSolo size="small"
                options={dealTags.map((t) => t.label)}
                value={form.labels ?? []}
                onChange={(_, v) => setForm((s) => ({
                  ...s,
                  labels: [...new Set((v as string[]).map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean))],
                }))}
                renderOption={(props, option) => (
                  <li {...props} key={option}><TagChip label={option} color={dealTagColor(option)} /></li>
                )}
                renderTags={(val, getTagProps) => val.map((o, i) => {
                  const { key, ...rest } = getTagProps({ index: i });
                  return <TagChip key={key} label={o} color={dealTagColor(o)} chipProps={rest} />;
                })}
                renderInput={(pp) => <TextField {...pp} label="Tags" placeholder="Choose or type a tag" />}
              />

              {/* Sales Assigned + Closer (assigned on the linked customer) */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <Autocomplete
                  sx={{ flex: 1 }}
                  multiple disableCloseOnSelect size="small" options={empOpts} disabled={!data.lead}
                  getOptionLabel={(o) => o.name}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  value={empOpts.filter((e) => (form.ownerIds ?? []).includes(e.id))}
                  onChange={(_, v) => setForm((s) => ({ ...s, ownerIds: v.map((x) => x.id) }))}
                  renderOption={(props, o, { selected }) => (
                    <li {...props} key={o.id}><Checkbox checked={selected} size="small" sx={{ mr: 1, p: 0.25 }} />{o.name}</li>
                  )}
                  renderInput={(p) => <TextField {...p} label="Sales (assigned)" helperText={!data.lead ? 'Link a customer to assign' : undefined} />}
                />
                <Autocomplete
                  sx={{ flex: 1 }}
                  multiple disableCloseOnSelect size="small" options={empOpts} disabled={!data.lead}
                  getOptionLabel={(o) => o.name}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  value={empOpts.filter((e) => (form.closerIds ?? []).includes(e.id))}
                  onChange={(_, v) => setForm((s) => ({ ...s, closerIds: v.map((x) => x.id) }))}
                  renderOption={(props, o, { selected }) => (
                    <li {...props} key={o.id}><Checkbox checked={selected} size="small" sx={{ mr: 1, p: 0.25 }} />{o.name}</li>
                  )}
                  renderInput={(p) => <TextField {...p} label="Closer" />}
                />
              </Stack>

              {/* Agency */}
              {isManager && (
                <AgencyPicker
                  current={d.agency}
                  valueId={form.agencyId}
                  options={agencies}
                  onChange={(agencyId) => setForm((s) => ({ ...s, agencyId }))}
                />
              )}

              {/* Agency Salesperson Name + Contact (the referring agent — used for commission) */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <Autocomplete
                  sx={{ flex: 1 }}
                  size="small" freeSolo options={staffOpts}
                  getOptionLabel={(o) => (typeof o === 'string' ? o : o.name)}
                  value={form.agentName || null}
                  onChange={(_, v) => {
                    if (v && typeof v !== 'string') setForm((s) => ({ ...s, agencyStaffId: v.id, agentName: v.name, agentPhone: v.phone || s.agentPhone }));
                    else setForm((s) => ({ ...s, agencyStaffId: '', agentName: (v as string) || '' }));
                  }}
                  onInputChange={(_, v, reason) => { if (reason === 'input') setForm((s) => ({ ...s, agentName: v, agencyStaffId: '' })); }}
                  renderOption={(props, o) => <li {...props}>{o.name}{o.position ? ` · ${o.position}` : ''}</li>}
                  renderInput={(p) => (
                    <TextField {...p} label="Agency Salesperson Name"
                      helperText={staffRefusal ? `${staffRefusal} You can still type the name.` : undefined} />
                  )}
                />
                <TextField sx={{ flex: 1 }} size="small" label="Agency Salesperson Contact" value={form.agentPhone} onChange={f('agentPhone')} />
              </Stack>

              {/* A2 — Sale or Rental. A rental has no sale price: its value is the whole lease, and
                  the agency's % is charged on that. It is reported beside sales value, never inside
                  it, so a 12-month lease never lands in a sales target. */}
              <Stack direction="row" spacing={1}>
                <TextField select size="small" label="Deal type" value={form.dealType ?? 'sale'}
                  onChange={f('dealType')} sx={{ flex: 1 }}>
                  <MenuItem value="sale">Sale</MenuItem>
                  <MenuItem value="rental">Rental</MenuItem>
                </TextField>
                {form.dealType === 'rental' && <>
                  <TextField size="small" type="number" label="Rent / month" inputProps={{ min: 0 }}
                    value={form.rentMonthly} onChange={f('rentMonthly')} sx={{ flex: 1 }} />
                  <TextField size="small" type="number" label="Months" inputProps={{ min: 1, step: 1 }}
                    value={form.rentMonths} onChange={f('rentMonths')} sx={{ width: 110 }} />
                </>}
              </Stack>
              {form.dealType === 'rental' && (
                <Alert severity="info" sx={{ py: 0.25 }}>
                  Contract value {money((Number(form.rentMonthly) || 0) * Math.max(0, Math.floor(Number(form.rentMonths) || 0)))}
                  {' '}— the agency's % is charged on this, and it is reported separately from sales.
                  {(!(Number(form.rentMonthly) > 0) || !(Number(form.rentMonths) > 0)) && ' Enter both to give the contract a value.'}
                </Alert>
              )}

              {/* Commission % + Cash Bonus + Unit */}
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small" type="number" label="Commission %" inputProps={{ min: 0, max: 100 }} value={form.commissionPct} onChange={f('commissionPct')}
                  sx={{ flex: 1 }} InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
                  helperText={<CommissionRateHint deal={data?.deal} value={form.commissionPct}
                    onUse={(v) => setForm((s) => ({ ...s, commissionPct: v }))} />}
                />
                <TextField size="small" type="number" label="Cash Bonus" inputProps={{ min: 0 }} value={form.cashBonus} onChange={f('cashBonus')} sx={{ flex: 1 }} />
                {/* The count is the typed one only while no unit has been picked. Once units are
                    chosen the server derives it from them (the owner's call), so the field goes
                    read-only rather than showing a number that the next save will overwrite. */}
                <TextField
                  size="small" type="number" label="Unit" inputProps={{ min: 0 }}
                  value={(form.unitIds?.length || 0) > 0 ? form.unitIds.length : form.unitCount}
                  onChange={f('unitCount')}
                  disabled={(form.unitIds?.length || 0) > 0}
                  helperText={(form.unitIds?.length || 0) > 0 ? 'From the units below' : undefined}
                  sx={{ width: 110 }}
                />
              </Stack>

              {/* Which units, not how many. Only on a saved deal: the picker asks the server what
                  this deal may take, and a deal that does not exist yet cannot be asked about. */}
              {d && (
                <DealUnitsPicker
                  dealId={d.id}
                  value={form.unitIds ?? []}
                  onChange={(ids) => setForm((p: typeof form) => ({ ...p, unitIds: ids }))}
                  held={d.status === 'holding_reservation' || !!d.soldAt}
                />
              )}

              {/* Next Follow-up */}
              <TextField
                size="small" type="datetime-local" label="Next Follow-up"
                value={form.nextFollowUp} onChange={f('nextFollowUp')} fullWidth InputLabelProps={{ shrink: true }}
                helperText="Setting a date auto-creates a follow-up Task"
              />

              {/* Objection — between Next Follow-up and the photo pill */}
              <TextField
                size="small" label="Objection / reason not booked" value={form.objection}
                onChange={f('objection')} fullWidth multiline minRows={2}
              />

              {/* Photo evidence upload → saved to the customer's Photo Evidence tab */}
              <Box>
                <input ref={fileRef} type="file" accept={PHOTO_ACCEPT} multiple hidden onChange={onPickPhotos} />
                <Button size="small" variant="outlined"
                  startIcon={photoBusy ? <CircularProgress size={14} /> : <PhotoCameraIcon />}
                  disabled={photoBusy || !form.leadId} onClick={() => fileRef.current?.click()}>
                  Upload evidence photo
                </Button>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                  {!form.leadId ? 'Link a customer to attach photos' : "Saved to the customer's Photo report (JPG / PNG / WEBP, up to 2 MB)"}
                </Typography>
                {photoMsg && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{photoMsg}</Typography>}
              </Box>
            </Stack>

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
              <TaskAltIcon fontSize="small" color="action" />
              <Typography fontWeight={600} fontSize={18}>Related tasks ({data.tasks.length})</Typography>
            </Stack>
            {data.tasks.length === 0 && <Typography fontSize={16} color="text.disabled">No tasks yet</Typography>}
            <Stack spacing={0.5}>
              {data.tasks.map((t) => (
                <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                  <Chip size="small" label={statusLabel(t.status)}
                    color={statusColor(t.status)} />
                  <Typography fontSize={16} sx={{ flex: 1 }} noWrap>{t.title}</Typography>
                  {t.dueDate && <Typography fontSize={14} color="text.secondary">{fmtDate(t.dueDate)}</Typography>}
                  <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={() => void load()} />
                </Stack>
              ))}
            </Stack>

            {data.lead && data.leadRecords && (
              <>
                <Divider sx={{ my: 2 }} />
                <Typography fontWeight={700} fontSize={17} color="info.main" sx={{ mb: 1 }}>
                  Customer record · {data.lead.name}
                </Typography>

                {/* Tasks จาก lead — กดปิดได้ */}
                {data.leadRecords.tasks.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography fontSize={16} fontWeight={600} sx={{ mb: 0.5 }}>Tasks ({data.leadRecords.tasks.length})</Typography>
                    <Stack spacing={0.5}>
                      {data.leadRecords.tasks.map((t) => (
                        <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                          <Chip size="small" label={statusLabel(t.status ?? 'pending')}
                            color={statusColor(t.status ?? 'pending')} />
                          <Typography fontSize={16} sx={{ flex: 1 }} noWrap>{t.title || t.text || 'Task'}</Typography>
                          {t.dueDate && <Typography fontSize={14} color="text.secondary">{fmtDate(t.dueDate)}</Typography>}
                          {t.status !== 'done' && (
                            <Button size="small" disabled={busyRec} onClick={() => completeLeadTask(t.id)}>Done</Button>
                          )}
                        </Stack>
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* Documents / Quotation / Contract */}
                {data.leadRecords.documents.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography fontSize={16} fontWeight={600} sx={{ mb: 0.5 }}>Documents ({data.leadRecords.documents.length})</Typography>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {data.leadRecords.documents.map((f) => (
                        <Chip key={f.id} size="small" icon={<AttachFileIcon />} label={f.title || f.kind}
                          clickable={!!f.url} component={f.url ? 'a' : 'div'} href={f.url ?? undefined} target="_blank" />
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* Appointments */}
                {data.leadRecords.appointments.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography fontSize={16} fontWeight={600} sx={{ mb: 0.5 }}>Appointments ({data.leadRecords.appointments.length})</Typography>
                    <Stack spacing={0.3}>
                      {data.leadRecords.appointments.map((a) => (
                        <Typography key={a.id} fontSize={16}>📅 {a.title || a.text || 'Appointment'} {a.dueDate ? `· ${fmtDate(a.dueDate)}` : ''}</Typography>
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* General Note — shared per-lead note thread; also recorded in the customer's General Note tab. Management/Sales edit·delete; Agency Support view-only */}
                <Typography fontSize={16} fontWeight={600} sx={{ mb: 0.5 }}>General Note ({data.leadRecords.conversations.length})</Typography>
                <Stack spacing={0.5} sx={{ mb: 1 }}>
                  {data.leadRecords.conversations.slice(0, 8).map((c) => (
                    <Box key={c.id} sx={{ p: 0.75, borderRadius: 1, bgcolor: 'action.hover' }}>
                      {editConvId === c.id ? (
                        <Stack direction="row" spacing={0.5} alignItems="flex-start">
                          <TextField size="small" fullWidth multiline value={editConvText} onChange={(e) => setEditConvText(e.target.value)} autoFocus />
                          <Tooltip title="Save note"><span><IconButton size="small" color="primary" aria-label="Save note" disabled={busyRec || !editConvText.trim()} onClick={saveEditConversation}><CheckIcon sx={{ fontSize: 16 }} /></IconButton></span></Tooltip>
                          <Tooltip title="Cancel editing"><IconButton size="small" aria-label="Cancel editing" onClick={() => { setEditConvId(null); setEditConvText(''); }}><CloseIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
                        </Stack>
                      ) : (
                        <>
                          <Stack direction="row" alignItems="flex-start" spacing={0.5}>
                            <Typography fontSize={16} sx={{ flex: 1, whiteSpace: 'pre-wrap' }}>{c.text || c.title}</Typography>
                            {canEditConv && (
                              <>
                                <Tooltip title="Edit note"><IconButton size="small" aria-label="Edit note" onClick={() => { setEditConvId(c.id); setEditConvText(c.text || ''); }}><EditIcon sx={{ fontSize: 14 }} /></IconButton></Tooltip>
                                <Tooltip title="Delete note"><IconButton size="small" color="error" aria-label="Delete note" onClick={() => deleteConversation(c.id)}><DeleteIcon sx={{ fontSize: 14 }} /></IconButton></Tooltip>
                              </>
                            )}
                          </Stack>
                          <Box sx={{ my: 0.5 }}><ChannelChip channel={c.channel} showNone /></Box>
                          <Typography fontSize={14} color="text.secondary">
                            {/* createdById / editedById are User ids (deals.service leadRecordsGrouped). */}
                            {c.imported ? 'Imported note · ' : c.createdByName ? <><StaffName name={c.createdByName} userId={c.createdById} inline variant="inherit" size={24} />{' · '}</> : ''}{fmtDate(c.createdAt)}
                            {c.editedByName && c.editedAt ? <>{' · ✎ edited by '}<StaffName name={c.editedByName} userId={c.editedById} inline variant="inherit" size={24} />{` ${fmtDate(c.editedAt)}`}</> : ''}
                          </Typography>
                        </>
                      )}
                    </Box>
                  ))}
                  {data.leadRecords.conversations.length === 0 && <Typography fontSize={14} color="text.secondary">No notes yet.</Typography>}
                </Stack>
                <DealFollowUpReport dealId={id} canWrite={canEditConv} onOnline={setOnlineReport} onSaved={load} />
                {onlineReport ? null : canEditConv ? (
                  <Stack spacing={1}>
                    <ChannelPicker value={noteChannel} onChange={setNoteChannel} required size="small" />
                    <Stack direction="row" spacing={1}>
                      <TextField size="small" fullWidth multiline maxRows={4} placeholder="Add a general note (shared with the team; also shows in the customer's General Note tab)"
                        value={noteText} onChange={(e) => setNoteText(e.target.value)} />
                      <Button variant="outlined" disabled={busyRec || !noteText.trim() || !isActivityChannel(noteChannel)} onClick={addConversation}>Add</Button>
                    </Stack>
                  </Stack>
                ) : (
                  <Typography fontSize={14} color="text.secondary">Agency Support has view-only access to general notes.</Typography>
                )}
              </>
            )}

            {/* Money comes last and folded: read now and then, and long. Each is loaded when it is opened. */}
            <Divider sx={{ my: 2 }} />
            {/* Phase 2 — the customer's payment schedule, the same panel the Payments page shows. */}
            <Folded icon={<PaymentsRoundedIcon color="action" />} title="Payments">
              <DealPaymentsPanel dealId={id} canEdit={canSendBooking} />
            </Folded>
            {/* Phase 3 — the commission entries on this deal, and the basis they run on. */}
            <Folded icon={<PercentRoundedIcon color="action" />} title="Commission">
              <DealCommissionPanel dealId={id} canReview={canSendBooking} canApprove={canSendBooking} />
            </Folded>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.5, gap: 1, flexWrap: 'wrap' }}>
        {sendMsg && (
          <Typography variant="caption" sx={{ mr: 'auto' }} color={sendMsg.startsWith('✓') ? 'success.main' : 'text.secondary'}>{sendMsg}</Typography>
        )}
        {/* Raise a task against this deal. Unlike the Next Follow-up date — which keeps a single
            auto task and rewrites it — these are ordinary tasks: as many as the work needs, each
            assignable to somebody else. */}
        {d && (
          <Button variant="outlined" startIcon={<AddTaskRoundedIcon fontSize="small" />} onClick={() => setTaskOpen(true)}>
            Add Task
          </Button>
        )}
        {/* Send for Holding. An agency account is refused by the server; everyone else may, and
            the duration rule (7/14, or a manager's custom with a reason) is checked there too. */}
        {d && !d.soldAt && !isAgencyUser && (
          <Button variant="outlined" color="warning" startIcon={<EventBusyRoundedIcon fontSize="small" />}
            onClick={() => setHoldOpen(true)}>
            Send for Holding
          </Button>
        )}
        {/* Phase 1 — a sale is created ONE way only: through the wizard. Never by moving a dropdown
            from Reservation to Sold. Hidden once the deal has already been converted. */}
        {d && !d.soldAt && (
          <Button variant="outlined" color="success" startIcon={<TaskAltIcon fontSize="small" />} onClick={() => setConvertOpen(true)}>
            Convert to Sold Deal
          </Button>
        )}
        {d && canSendBooking && (
          <Button variant="outlined" color="secondary" onClick={sendToBooking} disabled={sending}
            startIcon={sending ? <CircularProgress size={14} /> : <SendIcon fontSize="small" />}>
            {data?.deal?.bookingSyncedAt
              ? `Re-send to Booking (sent ${formatDate(data.deal.bookingSyncedAt)})`
              : 'Send to Booking'}
          </Button>
        )}
        {/* Print this deal on one A4 (owner, 2026-10-26). Disabled while there are unsaved edits:
            printing the saved deal while the form shows something else hands somebody a page that
            disagrees with the screen, and paper outlives the tab it came from. */}
        {d && (
          <ExportOnly>
          <Tooltip title={dirty ? 'Save first — printing would show the saved deal, not your edits' : 'Print this deal on one A4 page'}>
            <span>
              <Button variant="outlined" startIcon={<PrintRoundedIcon fontSize="small" />}
                onClick={() => window.print()} disabled={dirty}>
                Print
              </Button>
            </span>
          </Tooltip>
          </ExportOnly>
        )}
        <Button onClick={guard(onClose)}>Close</Button>
        {d && <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>}
      </DialogActions>
    </Dialog>
    <SendToHoldingDialog
      open={holdOpen}
      deal={d ? {
        id: d.id, leadId: data?.deal?.leadId ?? null, agencyId: data?.deal?.agencyId ?? null,
        customerName: d.customerName, customerPhone: d.customerPhone,
        interestedProjects: d.interestedProjects ?? [], value: d.value, bookingNo: d.bookingNo,
        // The units the deal has picked. The dialog turns the room field into a choice between
        // them rather than something to be typed again - and typed differently.
        unitIds: form.unitIds ?? [],
      } : null}
      onClose={() => setHoldOpen(false)}
      onCreated={(no) => { toast.success(no ? `Holding ${no} created` : 'Holding created'); load(); }}
    />
    <AddTaskDialog
      open={taskOpen}
      dealId={d?.id}
      originLabel={d?.customerName ?? d?.bookingNo ?? undefined}
      defaultTitle={d?.customerName ? `Follow up: ${d.customerName}` : ''}
      onClose={() => setTaskOpen(false)}
      // `load()` so the new task appears under Related tasks straight away — the panel it lands in
      // is on screen behind this dialog, and a list that does not change reads as a failed save.
      onCreated={() => { toast.success('Task added'); load(); }}
    />
    {/* The printable sheet and the stylesheet that reveals it. Rendered OUTSIDE the Dialog on
        purpose: MUI puts a dialog in a portal with its own stacking and transforms, and a
        `position: absolute` print layout inside one lands in the wrong place or gets clipped. */}
    {d && (
      <>
        <style>{DEAL_PRINT_STYLE}</style>
        <DealPrintSheet
          deal={{
            bookingNo: d.bookingNo, dealName: d.dealName, stageLabel: d.stageLabel,
            subStatus: d.subStatus ? SUB_STATUS_LABEL[d.subStatus] : null,
            customerName: d.customerName, customerPhone: d.customerPhone, value: d.value,
            dealType: (d as any).dealType, saleName: d.saleName, closerName: d.closerName,
            agency: d.agency ? { name: d.agency.name, code: d.agency.code } : null,
            agentName: (d as any).agentName, agentPhone: (d as any).agentPhone,
            objection: d.objection, nextFollowUpAt: d.nextFollowUpAt,
            commissionPct: d.commissionPct, cashBonus: d.cashBonus, unitCount: d.unitCount,
            interestedProjects: d.interestedProjects ?? [], quotaCategory: d.quotaCategory,
            labels: d.labels ?? [], reportStatus: d.reportStatus, soldAt: d.soldAt,
          }}
          lead={data?.lead ? {
            nationality: data.lead.nationality, languageTag: data.lead.languageTag,
            qualBudget: data.lead.qualBudget, email: data.lead.email,
          } : null}
          report={data?.lastReport ? {
            visitAt: data.lastReport.visitAt, byName: data.lastReport.byName,
            result: data.lastReport.result, note: data.lastReport.note,
            nextAction: data.lastReport.nextAction,
          } : null}
          printedBy={user?.name ?? '—'}
        />
      </>
    )}
    {stageLost && (
      <LostReasonDialog
        stageLabel={stageLost.label}
        onCancel={() => setStageLost(null)}
        onConfirm={(reason) => { const k = stageLost.key; setStageLost(null); changeStage(k, reason); }}
      />
    )}
    {stageSub && (
      <SubStatusDialog
        open
        stageLabel={stageSub.label}
        current={data?.deal.subStatus ?? null}
        onCancel={() => setStageSub(null)}
        onConfirm={(subStatus, remark) => { const k = stageSub.key; setStageSub(null); changeStage(k, remark || undefined, subStatus); }}
      />
    )}
    {convertOpen && (
      <ConvertToSoldDialog
        dealId={id}
        owners={owners}
        onClose={() => setConvertOpen(false)}
        onCreated={() => { void load(); onSaved(); }}
        // The Sold tab is management's (2026-12-09): a seller is not offered a page that would refuse them.
        onViewSoldDeal={canSendBooking ? () => { setConvertOpen(false); navigate('/bookings/sold'); } : undefined}
      />
    )}
    <ReasonDialog
      open={removeOpen}
      title="Remove this card?"
      label="Reason"
      description={'Use this only for a mistake or a misclick. For a real lost deal, move the card to "Cancelled" instead.'}
      required
      confirmLabel="Remove card"
      destructive
      onCancel={() => setRemoveOpen(false)}
      onConfirm={removeCard}
    />
    </>
  );
}

// ── Lead Status Quantitative Report — Sale Assist table (per Sales team × Closer team × stage) ──
/**
 * A report row's team is names joined with " · " (deals.service `salesRows`), and the row's ids mix
 * Employee and User ids, so each name gets its own face, looked up by name only. "Unassigned" / "—"
 * are not people and stay text.
 */
function TeamNames({ names, bold }: { names: string; bold?: boolean }) {
  const list = names.split(' · ').map((n) => n.trim()).filter(Boolean);
  if (!list.length || names === 'Unassigned' || names === '—') return <>{names}</>;
  return (
    <Stack spacing={0.5}>
      {list.map((n, i) => <StaffName key={`${n}-${i}`} name={n} bold={bold} />)}
    </Stack>
  );
}

type SalesRow = {
  /** The row's identity (Sales team | Closer team), sent back to ask for the deals behind a number. */
  key: string;
  saleId: string | null; salesName: string; closerId: string | null; closerName: string;
  customers: number; holding: number; reservation: number; open: number;
  followUp1: number; followUp2: number; followUp3: number; followUp4: number; missed: number;
  closedDeals: number; cancelled: number;
};
type ReportResp = {
  salesRows: SalesRow[];
  totals: { customers: number; holding: number; reservation: number; open: number; followUp1: number; followUp2: number; followUp3: number; followUp4: number; missed: number; closedDeals: number; cancelled: number };
  dealCount: number;
  /** The report sums at most `cap` deals. True = there are more, so the totals are not the whole set. */
  truncated?: boolean;
  cap?: number;
  /** The deals behind one number, when `row` and `col` were asked (deals/report-cell.rules.ts). */
  list?: ReportCellListData;
};
type ReportCellListData = {
  row: string; col: string; total: number; customers: number;
  deals: { id: string; leadId: string | null; customerName: string; projectName: string | null; dealNo: string | null; column: ReportColumnKey; salesName: string; closerName: string; since: string | null }[];
};
/** One number of the report: which row ('' = Total) and column, and how to title its list. */
type ReportCell = { row: string; col: ReportColumnKey | 'customers'; title: string };

/** The figures shown above the table (B2: the reservation and closed counts at a glance). */
const REPORT_SUMMARY: { key: 'customers' | 'holding' | 'reservation' | 'closedDeals'; label: string }[] = [
  { key: 'customers', label: 'Customers' },
  { key: 'holding', label: 'Holding' },
  { key: 'reservation', label: 'Reservation' },
  { key: 'closedDeals', label: 'Closed deals' },
];

const REPORT_COL_LABELS: Record<ReportColumnKey, string> = {
  customers: 'No. of Customer',
  open: 'Open',
  followUp1: '1st Follow up',
  followUp2: '2nd Follow Up',
  followUp3: '3rd Follow Up',
  holding: 'Holding',
  followUp4: '4th Follow Up',
  reservation: 'Reservation',
  missed: 'Missed',
  closedDeals: 'Closed Deals',
  cancelled: 'Cancelled',
};
// Column order is driven by the single-source REPORT_COLUMN_ORDER (matches the Kanban sequence);
// this same list feeds the on-screen table, CSV, and PDF so the three never diverge.
const REPORT_COLS: { key: keyof ReportResp['totals']; label: string }[] =
  REPORT_COLUMN_ORDER.map((key) => ({ key, label: REPORT_COL_LABELS[key] }));

function DealReport({ owners, initialOwner, dateField: boardDateField, dateFrom: boardFrom, dateTo: boardTo, pipeline, onClose, onOpenDeal }: {
  owners: { id: string; name: string }[]; initialOwner?: string;
  dateField?: string; dateFrom?: string; dateTo?: string; pipeline?: 'sales' | 'online'; onClose: () => void;
  /** Opens a deal's window over the report (a row of a number's list). */
  onOpenDeal?: (id: string) => void;
}) {
  const [data, setData] = useState<ReportResp | null>(null);
  // B2 (owner, 2026-12-09, 64.jpg): the report's own dates and search, starting from the board's
  // Kept with the report's step (usePageState), so Back from a deal opened in it finds it as it was.
  const [dateField, setDateField] = usePageState('dealReport.dateField', boardDateField ?? '');
  const [dateFrom, setDateFrom] = usePageState('dealReport.from', boardFrom ?? '');
  const [dateTo, setDateTo] = usePageState('dealReport.to', boardTo ?? '');
  const [qInput, setQInput] = usePageState('dealReport.q', '');
  const [q, setQ] = useState(() => qInput.trim());
  useEffect(() => { const t = setTimeout(() => setQ(qInput.trim()), 350); return () => clearTimeout(t); }, [qInput]);
  // The deals behind a figure: a step of the history too
  const [cell, setCell] = usePageState<ReportCell | null>('dealReport.cell', null, { step: true });
  // Multi-select Salesperson + Closer. Rule: at most ONE side may hold >1 selection — when a 2nd is
  // picked on one side, the other trims to a single value (A1: shared deals stay one combined row).
  const [ownerIds, setOwnerIds] = usePageState<string[]>('dealReport.owners', initialOwner ? [initialOwner] : []);
  const [closerIds, setCloserIds] = usePageState<string[]>('dealReport.closers', []);
  const [note, setNote] = useState('');
  const onOwners = (ids: string[]) => {
    if (ids.length > 1 && closerIds.length > 1) { setCloserIds(closerIds.slice(0, 1)); setNote('Only one closer can be selected when multiple salespeople are chosen.'); }
    else setNote('');
    setOwnerIds(ids);
  };
  const onClosers = (ids: string[]) => {
    if (ids.length > 1 && ownerIds.length > 1) { setOwnerIds(ownerIds.slice(0, 1)); setNote('Only one salesperson can be selected when multiple closers are chosen.'); }
    else setNote('');
    setCloserIds(ids);
  };
  const [sort, setSort] = usePageState<ReportSort>('dealReport.sort', null); // presentation-only column sort; null = server/default order
  const [err, setErr] = useState('');

  // Single source of truth for the displayed row order — used by the table AND both exports.
  // Sorting runs purely on the already-filtered/grouped rows; the totals row stays separate.
  const displayRows = useMemo(() => (data ? sortReportRows(data.salesRows, sort) : []), [data, sort]);
  const toggleSort = (key: ReportSortKey) => setSort((cur) => nextSort(cur, key));

  // One set of filters for the table and for the list behind a number, so the two always agree.
  const params = useMemo(() => {
    const p: Record<string, string> = {};
    if (ownerIds.length) p.owner = ownerIds.join(',');
    if (closerIds.length) p.closer = closerIds.join(',');
    // the "Show deals by" choice, "Any date" included, as the board counts it
    if (dateFrom || dateTo) { p.dateField = dateField ?? ''; if (dateFrom) p.dateFrom = dateFrom; if (dateTo) p.dateTo = dateTo; }
    if (pipeline) p.pipeline = pipeline;
    if (q) p.q = q;
    return p;
  }, [ownerIds, closerIds, dateField, dateFrom, dateTo, pipeline, q]);
  const load = useCallback(async () => {
    try {
      setErr('');
      const { data } = await api.get<ReportResp>('/deals/report', { params });
      setData(data);
    } catch (e) { setErr(errMsg(e)); }
  }, [params]);
  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    // Shared util handles cell escaping (commas/quotes) + UTF-8 BOM (Thai names render in Excel).
    const headers = ['Sales', 'Closer', ...REPORT_COLS.map((c) => c.label)];
    const rows: (string | number)[][] = [
      // Export follows the current on-screen sort order (displayRows), totals last.
      ...displayRows.map((r) => [r.salesName, r.closerName, ...REPORT_COLS.map((c) => r[c.key] as number)]),
      ['Total', '', ...REPORT_COLS.map((c) => data.totals[c.key])],
    ];
    downloadCsv(headers, rows, 'lead-status-quantitative-report.csv');
  };

  const openCell = (row: string, col: ReportColumnKey | 'customers', who: string) =>
    setCell({ row, col, title: `${col === 'customers' ? 'All deals' : REPORT_COL_LABELS[col]} · ${who}` });
  // a number opens the deals behind it (B2: "clicking a number opens the list")
  const numCell = (v: number, row: string, col: ReportColumnKey | 'customers', who: string, bold = false) => (
    <TableCell key={col} align="center" sx={{ fontVariantNumeric: 'tabular-nums', ...(bold ? { fontWeight: 800 } : {}) }}>
      {v ? (
        <Link component="button" type="button" underline="hover" onClick={() => openCell(row, col, who)}
          sx={{ fontWeight: bold ? 800 : 600, fontVariantNumeric: 'tabular-nums', verticalAlign: 'baseline' }}>
          {v}
        </Link>
      ) : 0}
    </TableCell>
  );
  const firstName = (names: string) => names.split(' · ')[0] || names;

  return (
    <Dialog open onClose={onClose} maxWidth="xl" fullWidth>
      <DialogTitle>
        <Stack spacing={0.75}>
          <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
            <AssessmentIcon color="primary" />
            <Typography variant="h6" fontWeight={700} sx={{ flex: 1, minWidth: 220 }}>Lead Status Quantitative Report</Typography>
            <ExportOnly>
            <Button size="small" variant="outlined" onClick={() => exportTableToPdf('deal-activity-print', 'lead-status-quantitative-report', 'Lead Status Quantitative Report')} disabled={!data}>Export PDF</Button>
            <Button size="small" variant="outlined" onClick={exportCsv} disabled={!data}>Export CSV</Button>
            </ExportOnly>
            <Autocomplete
              multiple size="small" disableCloseOnSelect options={owners} getOptionLabel={(o) => o.name}
              renderOption={(props, o, { selected }) => (<li {...props} key={o.id}><Checkbox checked={selected} size="small" sx={{ mr: 1, p: 0.25 }} />{o.name}</li>)}
              value={owners.filter((o) =>ownerIds.includes(o.id))}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              onChange={(_, v) => onOwners(v.map((x) => x.id))}
              renderInput={(p) => <TextField {...p} label="Salesperson" placeholder={ownerIds.length ? '' : 'All'} />}
              sx={{ minWidth: 220, maxWidth: 320 }}
            />
            <Autocomplete
              multiple size="small" disableCloseOnSelect options={owners} getOptionLabel={(o) => o.name}
              renderOption={(props, o, { selected }) => (<li {...props} key={o.id}><Checkbox checked={selected} size="small" sx={{ mr: 1, p: 0.25 }} />{o.name}</li>)}
              value={owners.filter((o) =>closerIds.includes(o.id))}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              onChange={(_, v) => onClosers(v.map((x) => x.id))}
              renderInput={(p) => <TextField {...p} label="Closer" placeholder={closerIds.length ? '' : 'All'} />}
              sx={{ minWidth: 220, maxWidth: 320 }}
            />
          </Stack>
          <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
            <TextField size="small" label="Search" placeholder="Customer, phone, project, agency, seller" value={qInput}
              onChange={(e) => setQInput(e.target.value)} sx={{ minWidth: 260, flex: 1, maxWidth: 380 }} />
            <TextField size="small" select label="Show deals by" value={dateField} onChange={(e) => setDateField(e.target.value)} sx={{ minWidth: 170 }}>
              {DEAL_DATE_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.value ? o.label : <em>{o.label}</em>}</MenuItem>)}
            </TextField>
            <TextField size="small" type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
            <TextField size="small" type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
            {(qInput || dateFrom || dateTo) && (
              <Button size="small" onClick={() => { setQInput(''); setDateFrom(''); setDateTo(''); }}>Clear</Button>
            )}
          </Stack>
          {note && <Typography variant="caption" color="warning.main">{note}</Typography>}
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ overflowX: 'auto' }}>
        {/* The report sums at most `cap` deals, so a cut read understated every column */}
        {data?.truncated && <TruncatedNotice cap={data.cap ?? 5000} what="deals" />}
        {err && data && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        {err && !data && <LoadError what="the report" error={err} onRetry={load} />}
        {!data && !err && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}
        {data && (
          // inline-block + minWidth:100% lets the captured element grow to the FULL table width so
          // every column (incl. Missed / Closed Deals / Cancelled) is rendered — the on-screen
          // horizontal scroll now lives on the DialogContent, and the PDF (html2canvas of this
          // element) captures all columns instead of clipping to the old inner-scroll width.
          <Box id="deal-activity-print" sx={{ bgcolor: 'background.paper', display: 'inline-block', minWidth: '100%' }}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              {REPORT_SUMMARY.map((f) => {
                const v = data.totals[f.key] || 0;
                return (
                  <Paper key={f.key} variant="outlined" onClick={v ? () => openCell('', f.key, 'Everyone') : undefined}
                    sx={{ px: 1.5, py: 0.75, minWidth: 120, cursor: v ? 'pointer' : 'default', '&:hover': v ? { borderColor: 'primary.main' } : {} }}>
                    <Typography fontSize={11} fontWeight={700} color="text.secondary">{f.label}</Typography>
                    <Typography fontSize={20} fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>
                  </Paper>
                );
              })}
            </Stack>
            <Typography fontWeight={800} fontSize={15} sx={{ mb: 1 }}>Sale Assist</Typography>
            <TableContainer component={Paper} variant="outlined" sx={{ overflow: 'visible' }}>
              <Table size="small" sx={{ '& th, & td': { whiteSpace: 'nowrap' } }}>
                <TableHead>
                  <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                    <TableCell sortDirection={sort?.key === 'sales' ? sort.dir : false}>
                      <TableSortLabel active={sort?.key === 'sales'} direction={sort?.key === 'sales' ? sort.dir : 'asc'} onClick={() => toggleSort('sales')}>Sales</TableSortLabel>
                    </TableCell>
                    <TableCell sortDirection={sort?.key === 'closer' ? sort.dir : false}>
                      <TableSortLabel active={sort?.key === 'closer'} direction={sort?.key === 'closer' ? sort.dir : 'asc'} onClick={() => toggleSort('closer')}>Closer</TableSortLabel>
                    </TableCell>
                    {REPORT_COLS.map((c) => (
                      <TableCell key={c.key} align="center" sortDirection={sort?.key === c.key ? sort.dir : false}>
                        <TableSortLabel active={sort?.key === c.key} direction={sort?.key === c.key ? sort.dir : 'asc'} onClick={() => toggleSort(c.key)}>{c.label}</TableSortLabel>
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {displayRows.map((r, i) => (
                    <TableRow key={r.key ?? `${r.saleId ?? 'x'}-${r.closerId ?? 'x'}-${i}`} hover>
                      <TableCell sx={{ fontWeight: 600 }}><TeamNames names={r.salesName} bold /></TableCell>
                      <TableCell><TeamNames names={r.closerName} /></TableCell>
                      {REPORT_COLS.map((c) => numCell(r[c.key] as number, r.key, c.key, firstName(r.salesName)))}
                    </TableRow>
                  ))}
                  {data.salesRows.length === 0 && (
                    <TableRow><TableCell colSpan={2 + REPORT_COLS.length}>
                      <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No deals in range.</Typography>
                    </TableCell></TableRow>
                  )}
                </TableBody>
                {data.salesRows.length > 0 && (
                  <TableBody>
                    <TableRow sx={{ '& td': { fontWeight: 800, borderTop: '2px solid', borderColor: 'divider' } }}>
                      <TableCell>Total</TableCell>
                      <TableCell />
                      {REPORT_COLS.map((c) => numCell(data.totals[c.key] || 0, '', c.key, 'Everyone', true))}
                    </TableRow>
                  </TableBody>
                )}
              </Table>
            </TableContainer>
            <Typography fontSize={10.5} color="text.secondary" sx={{ mt: 1 }}>
              Each deal is counted once, in the column matching its current Kanban stage — so this report always agrees with the board ({data.dealCount} deals).
              {' '}Click a number to see its deals.
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
      {cell && <ReportCellList params={params} cell={cell} onClose={() => setCell(null)} onOpenDeal={onOpenDeal} />}
    </Dialog>
  );
}

/** The deals behind one number of the report, newest stage move first; a row opens the deal. */
function ReportCellList({ params, cell, onClose, onOpenDeal }: {
  params: Record<string, string>; cell: ReportCell; onClose: () => void; onOpenDeal?: (id: string) => void;
}) {
  const [list, setList] = useState<ReportCellListData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setList(null); setErr('');
    api.get<ReportResp>('/deals/report', { params: { ...params, row: cell.row, col: cell.col } })
      .then(({ data }) => { if (live) setList(data.list ?? { row: cell.row, col: cell.col, total: 0, customers: 0, deals: [] }); })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [params, cell]);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        {cell.title}
        {list && <Typography component="span" color="text.secondary" sx={{ ml: 1 }}>{plural(list.total, 'deal')}, {plural(list.customers, 'customer')}</Typography>}
      </DialogTitle>
      <DialogContent dividers sx={{ overflowX: 'auto' }}>
        {err && <Alert severity="error">{err}</Alert>}
        {!list && !err && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}
        {list && (
          <Table size="small" sx={{ '& th, & td': { whiteSpace: 'nowrap' } }}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                <TableCell>#</TableCell><TableCell>Customer</TableCell><TableCell>Project</TableCell><TableCell>Stage</TableCell>
                <TableCell>Sales</TableCell><TableCell>Closer</TableCell><TableCell>In this stage since</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.deals.map((d, i) => (
                <TableRow key={d.id} hover onClick={onOpenDeal ? () => onOpenDeal(d.id) : undefined} sx={{ cursor: onOpenDeal ? 'pointer' : 'default' }}>
                  <TableCell sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>
                    {d.customerName}
                    {d.dealNo && <Typography component="span" fontSize={11} color="text.secondary"> · {d.dealNo}</Typography>}
                  </TableCell>
                  <TableCell>{d.projectName ?? '—'}</TableCell>
                  <TableCell>{REPORT_COL_LABELS[d.column] ?? d.column}</TableCell>
                  <TableCell><TeamNames names={d.salesName} /></TableCell>
                  <TableCell><TeamNames names={d.closerName} /></TableCell>
                  <TableCell>{d.since ? fmtDateTime(d.since) : '—'}</TableCell>
                </TableRow>
              ))}
              {!list.deals.length && (
                <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No deals.</Typography></TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        )}
        {list && list.total > list.deals.length && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Showing the newest {list.deals.length} of {list.total}.</Typography>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}


// ── ถามReasonตอนDealsLost (ลากเข้า stage lost) ─────────────────────────────
const LOST_REASONS = ['Price higher than competitor', 'Chose a competitor', 'Insufficient budget', 'No longer interested', 'Duplicate', 'Unreachable'];
function LostReasonDialog({ stageLabel, onCancel, onConfirm }: {
  stageLabel: string; onCancel: () => void; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  return (
    <Dialog open onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Move to “{stageLabel}”</DialogTitle>
      <DialogContent dividers>
        <Typography fontSize={13} color="text.secondary" sx={{ mb: 1.5 }}>A lost deal must say why — pick one or write your own.</Typography>
        <Stack direction="row" spacing={0.5} sx={{ mb: 1.5, flexWrap: 'wrap', gap: 0.5 }}>
          {LOST_REASONS.map((r) => (
            <Chip key={r} label={r} size="small" variant={reason === r ? 'filled' : 'outlined'} color={reason === r ? 'primary' : 'default'} onClick={() => setReason(r)} />
          ))}
        </Stack>
        <TextField
          size="small" fullWidth multiline minRows={2} label="Reason" value={reason} required
          error={touched && !reason.trim()}
          helperText={touched && !reason.trim() ? 'Enter the reason this deal was lost' : ' '}
          onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} autoFocus
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="contained" color="warning" disabled={!reason.trim()}
          onClick={() => { setTouched(true); if (reason.trim()) onConfirm(reason.trim()); }}
        >
          Confirm move
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Import Deals from Venio ──────────────────────────────────────────────────
type VenioResult = { totalVenio: number; created: number; updated: number; skipped: number; unlinked: number };
function VenioImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [scope, setScope] = useState<'all' | 'active'>('active');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<VenioResult | null>(null);

  const run = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<VenioResult>('/deals/import-venio', { scope });
      setResult(data);
      onDone();
    } catch (e) { setErr(errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Import Deals from Venio</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        {!result ? (
          <>
            <Typography fontSize={13} color="text.secondary" sx={{ mb: 1.5 }}>
              Pull synced Venio deals onto the board (auto-dedup — safe to re-run; existing deals update instead of duplicating)
            </Typography>
            <TextField select size="small" fullWidth label="Scope" value={scope} onChange={(e) => setScope(e.target.value as any)}>
              <MenuItem value="active">Only open deals (exclude Won/Cancelled/Missed)</MenuItem>
              <MenuItem value="all">All (include closed deals as history)</MenuItem>
            </TextField>
            {busy && <Box sx={{ mt: 2 }}><LinearProgress /><Typography fontSize={12} color="text.secondary" sx={{ mt: 0.5 }}>Importing… (may take a moment)</Typography></Box>}
          </>
        ) : (
          <Stack spacing={0.75}>
            <Alert severity="success">Import complete</Alert>
            <Typography fontSize={13}>Total Venio deals: <b>{result.totalVenio}</b></Typography>
            <Typography fontSize={13}>Created: <b>{result.created}</b> · Updated: <b>{result.updated}</b></Typography>
            <Typography fontSize={13} color="text.secondary">Skipped: {result.skipped} · Unlinked agency: {result.unlinked}</Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{result ? 'Close' : 'Cancel'}</Button>
        {!result && <Button variant="contained" onClick={run} disabled={busy}>{busy ? 'Importing…' : 'Import'}</Button>}
      </DialogActions>
    </Dialog>
  );
}

// ── ตัวช่วย filter sidebar แบบ Venio ────────────────────────────────────

function FilterSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ mb: 2 }}>
      <Typography fontSize={13} fontWeight={700} sx={{ mb: 0.75, borderBottom: '1px solid', borderColor: 'divider', pb: 0.5 }}>{title}</Typography>
      {children}
    </Box>
  );
}

function SidebarRow({ active, onClick, text, dot }: { active: boolean; onClick: () => void; text: string; dot?: string }) {
  return (
    <Stack
      direction="row" alignItems="center" spacing={1} onClick={onClick}
      sx={{
        px: 1, py: 0.5, borderRadius: 1, cursor: 'pointer',
        bgcolor: active ? 'action.selected' : 'transparent',
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      {dot && <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: dot, flexShrink: 0 }} />}
      <Typography fontSize={13} sx={{ flex: 1 }} color={active ? 'text.primary' : 'text.secondary'} fontWeight={active ? 600 : 400}>{text}</Typography>
      {active && <CheckIcon sx={{ fontSize: 15, color: 'primary.main' }} />}
    </Stack>
  );
}
