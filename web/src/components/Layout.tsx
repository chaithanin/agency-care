import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Typography,
  Stack,
  Snackbar,
  Alert,
  Drawer,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  IconButton,
  Avatar,
  Tooltip,
  Divider,
  useMediaQuery,
  Menu,
  MenuItem,
  Button,
  Chip,
  Collapse,
  TextField,
  InputAdornment,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { canGoBack } from '../utils/canGoBack';
import { searchFlatMenu, searchMenu, searchWords } from '../utils/menuSearch';

/**
 * Nine entries the owner asked to hide on 2026-11-17: Sold Deals, Holding Unit Information,
 * Booking, Payments, Commission, Deposit Tracking, Sale Assessment, Complaint Management and
 * Assessment Dashboard.
 *
 * The word used was "for now", so this is one constant rather than twelve deletions: flip it to
 * `false` and every entry comes back exactly where it was, in both menus. It follows the
 * precedent already in this file - respond.io is hidden with the same `hidden` flag rather than
 * being removed.
 *
 * What it does NOT do, deliberately:
 *   - the ROUTES still answer, as they do for the three entries taken out of the menu before
 *     this; a bookmark or a link already sent still opens the page;
 *   - the Payments and Commission panels INSIDE the deal dialog are untouched, and so are the
 *     Reports group's own Payment and Commission entries, which point at the same two pages.
 *     Those were not on the list, and widening it is the owner's call, not mine.
 */
const HIDDEN_FOR_NOW = true;

/** One menu entry, in any of the three menus. */
interface NavEntry { to: string; label: string; icon: ReactNode; adminOnly?: boolean; hidden?: boolean }
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import SchoolRoundedIcon from '@mui/icons-material/SchoolRounded';
import EngineeringRoundedIcon from '@mui/icons-material/EngineeringRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import { useTheme as useMuiTheme } from '@mui/material/styles';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import LearnMoreButton from './LearnMoreButton';
import DarkModeRoundedIcon from '@mui/icons-material/DarkModeRounded';
import LightModeRoundedIcon from '@mui/icons-material/LightModeRounded';
import { useTheme as useThemeMode } from '../theme/ThemeContext';
import DashboardRoundedIcon from '@mui/icons-material/DashboardRounded';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import MyLocationRoundedIcon from '@mui/icons-material/MyLocationRounded';
import EventNoteRoundedIcon from '@mui/icons-material/EventNoteRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import PsychologyRoundedIcon from '@mui/icons-material/PsychologyRounded';
import TodayRoundedIcon from '@mui/icons-material/TodayRounded';
import AssignmentRoundedIcon from '@mui/icons-material/AssignmentRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import EditCalendarRoundedIcon from '@mui/icons-material/EditCalendarRounded';
import TravelExploreRoundedIcon from '@mui/icons-material/TravelExploreRounded';
import PushBanner from './PushBanner';
import TopScrollbars from './TopScrollbars';
import NavigationMemory from './NavigationMemory';
import { PageColumnsButton, TableColumns } from './table/ColumnTable';
import NotificationToaster from './NotificationToaster';
import FollowUpRing from './FollowUpRing';
import SalesSupportRing from './SalesSupportRing';
import ChatDock from './ChatDock';
import MarketingChatDock from './marketing-chat/MarketingChatDock';
import NotificationCenter from './NotificationCenter';
import ActivityHistoryButton from './ActivityHistoryDrawer';
import { ToMeButton } from './ToMe';
import ErrorBoundary from './ErrorBoundary';
import GoogleTranslate from './GoogleTranslate';
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import SummarizeRoundedIcon from '@mui/icons-material/SummarizeRounded';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import HowToRegRoundedIcon from '@mui/icons-material/HowToRegRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import AssessmentRoundedIcon from '@mui/icons-material/AssessmentRounded';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import SpaceDashboardRoundedIcon from '@mui/icons-material/SpaceDashboardRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import { seesOnlineSale } from '../auth/onlineSaleAccess';
import { seesAgencyInbox } from '../auth/agencyInboxAccess';
import { seesSpecialTasks } from '../auth/specialTaskAccess';
import { seesBookings } from '../auth/managementAccess';
import DirectionsWalkRoundedIcon from '@mui/icons-material/DirectionsWalkRounded';
import BeachAccessRoundedIcon from '@mui/icons-material/BeachAccessRounded';
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import LocalOfferRoundedIcon from '@mui/icons-material/LocalOfferRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import QrCodeScannerRoundedIcon from '@mui/icons-material/QrCodeScannerRounded';
import CallRoundedIcon from '@mui/icons-material/CallRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import ViewQuiltRoundedIcon from '@mui/icons-material/ViewQuiltRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import CommandPalette from './CommandPalette';
import { ToastHost, toast } from './toast';
import { useCanExport } from '../auth/exportAccess';
import { ConfirmHost } from './confirm';
import HelpOutlineRoundedIcon from '@mui/icons-material/HelpOutlineRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import FolderSpecialRoundedIcon from '@mui/icons-material/FolderSpecialRounded';
import HubRoundedIcon from '@mui/icons-material/HubRounded';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import { can } from '../auth/roleAccess';
import SellRoundedIcon from '@mui/icons-material/SellRounded';
import HowToVoteRoundedIcon from '@mui/icons-material/HowToVoteRounded';
import ManageSearchRoundedIcon from '@mui/icons-material/ManageSearchRounded';
import StorageRoundedIcon from '@mui/icons-material/StorageRounded';
import AccountCircleRoundedIcon from '@mui/icons-material/AccountCircleRounded';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import StarRateRoundedIcon from '@mui/icons-material/StarRateRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import PercentRoundedIcon from '@mui/icons-material/PercentRounded';
import HandshakeRoundedIcon from '@mui/icons-material/HandshakeRounded';
import RocketLaunchRoundedIcon from '@mui/icons-material/RocketLaunchRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import GridOnRoundedIcon from '@mui/icons-material/GridOnRounded';
import { exportPageTableToReport, openDataReport, exportDataCsv, exportPageTableToCsv } from '../utils/pageExport';
import { useExport } from '../context/ExportContext';
import { useAuth, featureOn, type Role } from '../auth/AuthContext';
import { useT } from '../i18n';
import { api } from '../api/client';
import { usePageVisit } from '../hooks/usePageVisit';
import { useRealtime } from '../realtime/realtime';
import { CONTENT_PLANNER_ROLES, MARKETING_PREVIEW_ROLES } from '../auth/marketingAccess';
import { ev as eventsApi } from '../api/events';
import { PageBar, PageBarProvider } from './pageBar/PageBar';
import { pathsOf } from './pageBar/addItems';
import { useMenuPrefs } from '../hooks/useMenuPrefs';
import { movePin, pageColor } from '../utils/menuPrefs';
import { NAV_ROW_SX, NavEntryMenu, NavMoreButton, PinnedGroup, type MenuPageTarget } from './MenuPins';
import { usePageState } from '../hooks/usePageState';
import type { MenuPage } from '../utils/pageSections';

const DRAWER_WIDTH = 252;

/**
 * The narrowest the left half of the top bar may get: the width of its fixed-size buttons, which
 * cannot shrink with it. Below `md` that is Back + Menu (40 + 12 gap + 40); from `md` up the Menu
 * button is not there, so it is Back alone. See the note on the top bar for why this exists.
 */
const TOPBAR_LEFT_MIN = { xs: 96, md: 48 };

function initials(name?: string) {
  if (!name) return '?';
  const p = name.trim().split(/\s+/);
  return (p[0]?.[0] ?? '') + (p[1]?.[0] ?? '');
}

const roleLabel: Record<string, string> = {
  // ชุดใหม่ — role = สิทธิ์เข้าระบบเท่านั้น
  super_admin: 'Super Admin',
  admin: 'Admin',
  manager: 'Manager',
  staff: 'Staff',
  read_only: 'Read Only',
  agency_user: 'Agency User',
  // ค่าเดิม ยังมีผู้ใช้อยู่ระหว่างช่วงย้าย
  closer: 'Closer',
  sales: 'Sales',
  hr: 'HR',
  marketing: 'Marketing',
};

export default function Layout({ children }: { children: ReactNode }) {
  const { user, logout, switchRole, stopImpersonation } = useAuth();
  // the top bar's Export PDF / Export CSV: Admin accounts only (owner, 2027-01-01)
  const canExport = useCanExport();
  const navigate = useNavigate();
  const [profileMenuAnchor, setProfileMenuAnchor] = useState<null | HTMLElement>(null);
  // a step of the history: the phone's Back closes the search box, and Back from a page opened out of it finds it open
  const [paletteOpen, setPaletteOpen] = usePageState('layout.search', false, { step: true });

  // Global keyboard shortcuts: Ctrl/⌘+K = search · Ctrl/⌘+N = new customer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setPaletteOpen((v) => !v); }
      else if (meta && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); navigate('/customers?new=1'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const { t, lang } = useT();
  const loc = useLocation();
  // every page opened is noted for the Activities window (owner, 2027-01-02)
  usePageVisit();
  /**
   * Is there a previous page to go back to, inside this app?
   *
   * React Router's BrowserRouter stores its position in `history.state.idx`, counting from 0 for
   * the entry the tab was opened on. At 0 there is nothing of OURS behind: `navigate(-1)` would
   * leave the application entirely, landing on whatever the person was looking at before - or on
   * a blank tab. So the button is shown and disabled rather than quietly doing that.
   *
   * Recomputed per navigation (`loc.key` changes on every one, including replace), because
   * `history.state` is mutated outside React and would otherwise be read once and never again.
   * It survives a reload: the index is restored with the history entry, so arriving deep in a
   * session and pressing F5 still leaves the button usable.
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const backAvailable = useMemo(() => canGoBack(window.history.state), [loc.key]);
  const { current: exportData } = useExport();
  const theme = useMuiTheme();
  const mdUp = useMediaQuery(theme.breakpoints.up('md'));
  const { mode, toggleTheme } = useThemeMode();

  // ผู้บริหาร: เช็คทั้ง role ถาวรและ activeRole (role switcher เป็น UI-only —
  // admin หลายคน default activeRole=sales จึงต้อง fallback ไป role ไม่งั้นเมนูหาย)
  const ADMIN_ROLES = ['manager', 'super_admin', 'admin'];
  const isAdmin = ADMIN_ROLES.includes(user?.activeRole ?? '') || ADMIN_ROLES.includes(user?.role ?? '');
  const isCloser = can(user, ['closer']);
  const isManager = isAdmin || isCloser;
  // Management = Businessman หรือผู้บริหาร (admin/manager) — sales ทั่วไปไม่เห็น
  const isBusinessman = user?.employee?.position === 'businessman' || isAdmin;
  // System / Communication / AI & Analytics = Agency Support Manager ขึ้นไป
  const isSupportManagerUp = isAdmin
    || ['agency_support_manager', 'businessman'].includes(user?.employee?.position ?? '');
  // HR / Marketing get their own focused menu (not the field/sales tools)
  const isStaff = can(user, ['hr', 'marketing']);

  const [mobileOpen, setMobileOpen] = useState(false);
  /** Unread employee-chat messages, for the badge beside the Chat entry. */
  const [chatUnread, setChatUnread] = useState(0);
  const [menuQuery, setMenuQuery] = useState('');
  const [roleMenuAnchor, setRoleMenuAnchor] = useState<null | HTMLElement>(null);
  const [switchingRole, setSwitchingRole] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const toggleGroup = (key: string) => setOpenGroups((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  // the pages this person pinned and coloured (owner, 2026-12-28), and the page whose options are open
  const [menuPrefs, updateMenuPrefs] = useMenuPrefs(user?.id);
  const [pageMenu, setPageMenu] = useState<MenuPageTarget | null>(null);


  // Role switching
  const availableRoles: Role[] = user ? [user.role, ...((user.additionalRoles ?? []) as Role[])] : [];
  const canSwitchRole = availableRoles.length > 1 && !user?.isImpersonated;

  const handleSwitchRole = async (role: Role) => {
    setRoleMenuAnchor(null);
    if (role === user?.activeRole) return;
    setSwitchingRole(true);
    try {
      await switchRole(role);
    } finally {
      setSwitchingRole(false);
    }
  };

  // Notify about tasks when a sale/closer logs in (once per session)
  const [loginMsg, setLoginMsg] = useState('');
  /**
   * The chat badge. One small count, refreshed when the socket says chat changed — not by polling,
   * and not by loading the conversation list the sidebar has no other use for.
   */
  const loadChatUnread = useCallback(() => {
    if (!user) return;
    api.get('/chat/unread')
      .then((r) => setChatUnread(Number(r.data?.unread) || 0))
      .catch(() => {});
  }, [user]);
  useEffect(loadChatUnread, [loadChatUnread]);
  useRealtime('chat', loadChatUnread);

  // Events module: the menu entry only appears when the server has EVENTS_ENABLED=1 (the API answers 404 otherwise).
  const [eventsOn, setEventsOn] = useState(false);
  useEffect(() => { if (user) eventsApi.enabled().then(setEventsOn); }, [user]);
  const eventsItem = eventsOn ? [
    { to: '/event-checkin', label: 'Event Check-in', icon: <QrCodeScannerRoundedIcon /> },
    { to: '/event-admin', label: 'Events', icon: <EventRoundedIcon /> },
  ] : [];
  useEffect(() => {
    if (!user || isManager) return;
    if (sessionStorage.getItem('loginNotified')) return;
    sessionStorage.setItem('loginNotified', '1');
    api.get('/scheduling/my-day').then((r) => {
      const d = r.data;
      if (d?.error) return;
      const n = d.visits?.length ?? 0;
      const office = d.inOffice ? t('lay.officeDutyParens') : '';
      setLoginMsg(
        `${t('lay.loginHello')} ${user.name} — ${n} ${t('lay.loginApptPost')}${office}`,
      );
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  /**
   * Marketing (owner, 2026-11-27: "a new tab named Marketing, for marketing and higher levels").
   * One list, used by both menus: a group of its own in the manager menu, and a headed section in
   * the marketing staff menu. Who sees it is the same four roles every /marketing-center route
   * already requires on the server - the menu only follows that.
   */
  // Marketing: the system administrator only, for now (owner, 2026-11-27; was admin, super_admin,
  // manager and marketing). One list, shared with the page guard: auth/marketingAccess.tsx
  const seesMarketing = can(user, MARKETING_PREVIEW_ROLES);
  // Online Sale (owner, 2026-11-27): Online Sale staff by position, and managers and up
  const seesOnline = seesOnlineSale(user);
  const onlineSaleItems: NavEntry[] = [
    { to: '/online-sale', label: 'Online Leads', icon: <SupportAgentRoundedIcon /> },
    { to: '/online-sale/inbox', label: 'Unified Inbox', icon: <ForumRoundedIcon /> },
    { to: '/online-sale/pipeline', label: 'Online Pipeline', icon: <ViewKanbanRoundedIcon /> },
    { to: '/online-sale/dashboard', label: 'Online Dashboard', icon: <InsightsRoundedIcon /> },
  ];
  const marketingItems: NavEntry[] = [
    // Social Media Center (owner, 2026-11-27): Marketing and managers only, like the API under /social
    { to: '/social', label: 'Social Media', icon: <CampaignRoundedIcon sx={{ color: '#1877F2' }} /> },
    // Social Media Management Center (owner, 2026-11-27): personal accounts, guided publishing
    { to: '/social-center', label: 'Social Center', icon: <CampaignRoundedIcon sx={{ color: '#C13584' }} /> },
    { to: '/marketing/campaigns', label: 'Meta Campaigns', icon: <CampaignRoundedIcon sx={{ color: '#0866FF' }} /> },
    { to: '/marketing/results', label: 'Campaign Results', icon: <InsightsRoundedIcon sx={{ color: '#0866FF' }} /> },
    { to: '/marketing/leads', label: 'Meta Leads', icon: <CampaignRoundedIcon sx={{ color: '#0866FF' }} /> },
    { to: '/marketing/whatsapp', label: 'WhatsApp Inbox', icon: <ForumRoundedIcon sx={{ color: '#25D366' }} /> },
    { to: '/marketing/budgets', label: 'Ad Budgets', icon: <CampaignRoundedIcon sx={{ color: '#0866FF' }} /> },
    { to: '/marketing/drafts', label: 'Ad Drafts', icon: <CampaignRoundedIcon sx={{ color: '#0866FF' }} /> },
    { to: '/marketing/creatives', label: 'Creative Library', icon: <CampaignRoundedIcon sx={{ color: '#0866FF' }} /> },
    { to: '/marketing/audiences', label: 'Audiences & Conversions', icon: <CampaignRoundedIcon sx={{ color: '#0866FF' }} /> },
  ];
  // The Content Planner (owner, 2026-12-30: "Marketing + managers"): the one Marketing page open to the
  // marketing team and managers; the rest above stays the system administrator's. Same roles as the server.
  const seesPlanner = can(user, CONTENT_PLANNER_ROLES);
  const marketingSection: NavEntry[] = [
    ...(seesPlanner ? [{ to: '/marketing/content', label: 'Content Planner', icon: <EditCalendarRoundedIcon sx={{ color: '#7B1FA2' }} /> }] : []),
    // SEO keyword ranking (owner, 2026-12-31): the same people as the Content Planner
    ...(seesPlanner ? [{ to: '/marketing/seo-ranking', label: 'SEO Ranking', icon: <TravelExploreRoundedIcon sx={{ color: '#0F9D58' }} /> }] : []),
    ...(seesMarketing ? marketingItems : []),
  ];

  // Manager menu — organized into collapsible groups (duplicate pages merged into hubs)
  const managerGroups = [
    // ── Phase 5 · Cleanup — the four domains of the restructure: Sales · Agency · Activity ·
    // Reports, with Master Data behind them. **Labels and order only. Every `to:` path is the same
    // path it was**, so permissions, deep links and bookmarks are untouched and the whole phase
    // reverts by reverting this file.
    //
    // Three entries are GONE FROM THE MENU and nowhere else: Follow-up Board, Site Visit Report and
    // Visit Summary Report. Their routes still answer (see App.tsx) — they hand over to Tasks and
    // to Visits, and each original page is still reachable with `?legacy=1`.
    { key: 'overview', label: 'Overview', items: [
      { to: '/home', label: 'Home', icon: <HomeRoundedIcon /> },
      { to: '/chat', label: 'Employee Chat', icon: <ForumRoundedIcon /> },
      { to: '/dashboard', label: 'Dashboard', icon: <DashboardRoundedIcon /> },
      // every activity, customer, sale and task through one set of filters, every number opening its
      // records (owner, 2026-12-24). In Overview, not Reports, so a closer (team leader), who has no
      // Reports group, has it too; the server decides who is seen (company, team or own work).
      { to: '/management-dashboard', label: 'Management Dashboard', icon: <SpaceDashboardRoundedIcon /> },
      // Management อยู่ใต้ Dashboard และเห็นเฉพาะ Businessman
      ...(isBusinessman
        ? [{ to: '/management', label: 'Management', icon: <AssignmentRoundedIcon /> }]
        : []),
      { to: '/news', label: 'Company News', icon: <CampaignRoundedIcon /> },
      { to: '/regulations', label: 'Rules & Regulations', icon: <MenuBookRoundedIcon /> },
    ] },
    { key: 'online', label: 'Online Sale', visible: seesOnline, items: onlineSaleItems },
    { key: 'sales', label: 'Sales', items: [
      ...eventsItem,
      { to: '/customers', label: 'Lead Registration', icon: <PeopleAltRoundedIcon /> },
      // renamed: the board is the lead funnel, and a closed deal is a sold deal
      { to: '/deals', label: 'Leads', icon: <ViewKanbanRoundedIcon /> },
      // the follow-up after every viewing, each seller's pipeline, customers per agency (owner, 2026-12-15, #32)
      { to: '/deals/journeys', label: 'Pipelines & Journeys', icon: <TimelineRoundedIcon /> },
      // Management › All tasks for the sales team (owner, 2026-12-10); whose tasks: the server's rule
      { to: '/management/sales-tasks', label: 'Sales Team Tasks', icon: <AssignmentRoundedIcon /> },
      // Booking (owner, 2026-11-20): Bookings, Holding and Sold Deals are ONE entry and one page with
      // three tabs (BookingHubPage). /holdings and /closed-deals still answer and hand over to the tab.
      // Management only from 2026-12-09; open to the sales team again since 2026-12-15 (#15), each to
      // the deals they are on - the server's rule (auth/managementAccess.tsx `seesBookings`).
      { to: '/bookings', label: 'Booking', icon: <SellRoundedIcon />, hidden: !seesBookings(user) },
      { to: '/payments', label: 'Payments', icon: <PaymentsRoundedIcon />, hidden: HIDDEN_FOR_NOW },
      { to: '/commissions', label: 'Commission', icon: <PercentRoundedIcon />, adminOnly: true , hidden: HIDDEN_FOR_NOW },
      { to: '/deposits', label: 'Deposit Tracking', icon: <AccountBalanceWalletRoundedIcon /> , hidden: HIDDEN_FOR_NOW },
      { to: '/sale-assessments', label: 'Sale Assessment', icon: <StarRateRoundedIcon />, hidden: HIDDEN_FOR_NOW },
      // FRS 2026-10-19 §2: one page, filtered by type — not a second module for the same records
      { to: '/help-requests?category=complaint', label: 'Complaint Management', icon: <ReportProblemRoundedIcon />, hidden: HIDDEN_FOR_NOW },
      { to: '/assessment-dashboard', label: 'Assessment Dashboard', icon: <InsightsRoundedIcon />, hidden: HIDDEN_FOR_NOW },
    ] },
    { key: 'agencies', label: 'Agency', items: [
      { to: '/agencies', label: 'Agencies', icon: <StorefrontRoundedIcon /> },
      // the chats with agencies, out of the Unified Inbox (owner, 2026-12-10); whose chats: the server's rule
      { to: '/agency-inbox', label: 'Agency Inbox', icon: <ForumRoundedIcon /> },
      { to: '/agency-matrix', label: 'Agency Matrix', icon: <GridViewRoundedIcon /> },
      { to: '/agency-transfers', label: 'Agency Transfers', icon: <SwapHorizRoundedIcon /> },
      { to: '/agency-location-verification', label: 'Location Verification', icon: <MyLocationRoundedIcon /> },
      { to: '/onboarding', label: 'Onboarding', icon: <RocketLaunchRoundedIcon /> },
      { to: '/agency-care/promotions', label: 'Agency Promotions', icon: <LocalOfferRoundedIcon /> },
      { to: '/agency-care/promotion-templates', label: 'Promotion Templates', icon: <MenuBookRoundedIcon /> },
      // Agency Requests sits with the other agency pages (requested 2026-12-03). It was under
      // Requests & Documents, where staff looking for something to do with an agency did not look.
      { to: '/advertising', label: 'Agency Requests', icon: <CampaignRoundedIcon /> },
      // Agency Approvals is a tab of the same page since 2026-12-10 ("the same concept"): two entries,
      // side by side, each landing on its own tab - Requests on All, Approvals on the approvals tab
      { to: '/agency-approvals', label: 'Agency Approvals', icon: <HowToRegRoundedIcon /> },
      { to: '/agency-care/discount-requests', label: 'Discount Requests', icon: <PercentRoundedIcon /> },
      { to: '/agency-care/activity', label: 'Agency Activity', icon: <InsightsRoundedIcon /> },
    ] },
    { key: 'activity', label: 'Activity', items: [
      // Visits is the one record set — Site Visit Report and Visit Summary Report fold into it
      { to: '/visits', label: 'Visits', icon: <PlaceRoundedIcon /> },
      { to: '/plans', label: 'Activity Plan', icon: <DirectionsWalkRoundedIcon /> },
      { to: '/appointments', label: 'Calendar', icon: <CalendarMonthRoundedIcon /> },
      { to: '/assignments', label: 'Assignments', icon: <EventNoteRoundedIcon /> },
      // My Day and Tasks & Reminders are one page since 2026-12-04: Today, Tasks and Follow-ups tabs
      { to: '/tasks', label: 'My Day & Tasks', icon: <TodayRoundedIcon /> },
      // Event call lists (owner, 2026-12-07). Here and not under Communication, which a closer does not
      // see; the Call Log keeps its button to the same page.
      { to: '/calls/invites', label: 'Special tasks', icon: <CampaignRoundedIcon /> },
      { to: '/approvals', label: 'Approvals', icon: <HowToVoteRoundedIcon /> },
    ] },
    { key: 'work', label: 'Requests & Documents', items: [
      { to: '/help-requests', label: 'Help Requests', icon: <HelpOutlineRoundedIcon /> },
      // Employee Chat lives under Overview, beside Home — it was listed here as well, so the same
      // entry appeared twice in one menu (owner's call, 2026-10-20: keep the Overview one).
      // Agency Requests moved to the Agency group on 2026-12-03.
      { to: '/workflows', label: 'Workflow', icon: <AccountTreeRoundedIcon /> },
      { to: '/leave', label: t('nav.leave'), icon: <BeachAccessRoundedIcon /> },
      { to: '/pr', label: 'PR Tracking', icon: <ReceiptLongRoundedIcon /> },
      { to: '/docs', label: 'Signed Forms', icon: <FolderSpecialRoundedIcon /> },
      { to: '/expenses', label: 'Expenses', icon: <ReceiptLongRoundedIcon /> },
      // Company Documents and Meetings (owner, 2026-11-30). Also buttons on the Management page;
      // listed here so a closer or anyone without that page can still reach them.
      { to: '/management/documents', label: 'Company Documents', icon: <FolderSpecialRoundedIcon /> },
      { to: '/management/meetings', label: 'Meetings', icon: <GroupsRoundedIcon /> },
    ] },
    { key: 'reports', label: 'Reports', visible: isSupportManagerUp, items: [
      // the five the design asks for, each pointing at a page that already exists
      { to: '/reports', label: 'Sales', icon: <AssessmentRoundedIcon /> },
      { to: '/payments', label: 'Payment', icon: <PaymentsRoundedIcon /> },
      { to: '/commissions', label: 'Commission', icon: <PercentRoundedIcon />, adminOnly: true },
      { to: '/agency-matrix', label: 'Agency', icon: <GridViewRoundedIcon /> },
      { to: '/visits', label: 'Visit', icon: <PlaceRoundedIcon /> },
      { to: '/seller-performance', label: 'Seller Insights', icon: <InsightsRoundedIcon /> },
      { to: '/evaluations', label: 'Evaluation', icon: <HowToVoteRoundedIcon /> },
      { to: '/ai-center', label: 'AI Center', icon: <PsychologyRoundedIcon /> },
    ] },
    { key: 'master', label: 'Master Data', items: [
      { to: '/projects', label: 'Projects', icon: <ApartmentRoundedIcon /> },
      { to: '/price-list', label: 'Price List', icon: <SellRoundedIcon /> },
      { to: '/payment-plans', label: 'Payment Plans', icon: <ReceiptLongRoundedIcon /> },
      { to: '/promotions', label: 'Promotions', icon: <LocalOfferRoundedIcon /> },
      { to: '/promotion-messages', label: 'Promotion Messages', icon: <ForumRoundedIcon /> },
      // AC-02: this is the marketing-material stock, not property units. It was
      // labelled "Units" and sat under Price List, where people looking for a unit
      // found a leaflet cupboard and the marketing team found nothing at all.
      { to: '/inventory', label: 'Marketing Materials', icon: <Inventory2RoundedIcon /> },
      // The agency requisitions (approve, hand over, payments). The page itself says so when the account has no part in them.
      { to: '/marketing-requisitions', label: 'Material Requisitions', icon: <Inventory2RoundedIcon /> },
      { to: '/selling-quota', label: 'Selling Quota', icon: <SellRoundedIcon /> },
      { to: '/construction', label: 'Construction', icon: <EngineeringRoundedIcon /> },
      { to: '/master-data', label: 'Master Data', icon: <StorageRoundedIcon /> },
    ] },
    { key: 'team', label: 'Team', visible: isSupportManagerUp, items: [
      { to: '/employees', label: 'Employees', icon: <GroupsRoundedIcon /> },
      { to: '/staff-calendar', label: 'Staff Calendar', icon: <CalendarMonthRoundedIcon /> },
      { to: '/team', label: 'Teams', icon: <GroupsRoundedIcon /> },
      { to: '/people/master?tab=departments', label: 'Departments', icon: <HubRoundedIcon /> },
      { to: '/people/master?tab=positions', label: 'Positions', icon: <AssignmentRoundedIcon /> },
      { to: '/people/master?tab=zones', label: 'Zones', icon: <MyLocationRoundedIcon /> },
      { to: '/people/roles', label: 'Roles', icon: <HowToVoteRoundedIcon />, adminOnly: true },
    ] },
    { key: 'venio', label: 'Venio (previous data)', items: [
      { to: '/venio', label: 'Venio (Deals · Expense · Insights)', icon: <HandshakeRoundedIcon /> },
    ] },
    { key: 'marketing', label: 'Marketing', visible: marketingSection.length > 0, items: marketingSection },
    { key: 'comms', label: 'Communication', visible: isSupportManagerUp, items: [
      // respond.io, hidden on the owner's instruction (2026-10-26). `hidden` rather than removing
      // the line, so turning it back on is one flag and not an archaeology exercise.
      { to: '/conversations', label: 'Conversations', icon: <ForumRoundedIcon />, hidden: !featureOn(user, 'respondIo') },
      { to: '/notification-center', label: 'Notification Center', icon: <CampaignRoundedIcon /> },
      { to: '/broadcast', label: 'LINE Broadcast', icon: <CampaignRoundedIcon sx={{ color: '#06C755' }} /> },
      { to: '/calls', label: 'Call Log', icon: <CallRoundedIcon /> },
      { to: '/line-checker', label: 'LINE Checker', icon: <FactCheckRoundedIcon sx={{ color: '#06C755' }} /> },
      { to: '/line-rich-menu', label: 'LINE Rich Menu', icon: <ViewQuiltRoundedIcon sx={{ color: '#06C755' }} />, adminOnly: true },
    ] },
    { key: 'system', label: 'System', visible: isSupportManagerUp, items: [
      { to: '/blueprint', label: 'Company Blueprint', icon: <HubRoundedIcon /> },
      { to: '/training', label: 'Training', icon: <StorageRoundedIcon /> },
      { to: '/training-test', label: 'Training & Test', icon: <SchoolRoundedIcon /> },
      { to: '/audit', label: 'Audit', icon: <ManageSearchRoundedIcon />, adminOnly: true },
      { to: '/notification-settings', label: 'Notifications', icon: <NotificationsActiveRoundedIcon /> },
      { to: '/notification-role-defaults', label: 'Notifications by Role', icon: <NotificationsActiveRoundedIcon />, adminOnly: true },
      { to: '/settings', label: 'Settings', icon: <SettingsRoundedIcon /> },
    ] },
  ];
  const salesNav = [
    { to: '/home', label: 'Home', icon: <HomeRoundedIcon /> },
    // Internal chat is for every employee. It was only in the manager menu, so the people it was
    // built for could reach it by typing the URL and no other way.
    { to: '/chat', label: 'Employee Chat', icon: <ForumRoundedIcon /> },
    ...eventsItem,
    { to: '/news', label: 'Company News', icon: <CampaignRoundedIcon /> },
      { to: '/promotions', label: 'Promotion', icon: <LocalOfferRoundedIcon /> },
      { to: '/promotion-messages', label: 'Promotion Messages', icon: <ForumRoundedIcon /> },
      { to: '/selling-quota', label: 'Selling Quota', icon: <SellRoundedIcon /> },
      { to: '/regulations', label: 'Rules & Regulations', icon: <MenuBookRoundedIcon /> },
    { to: '/my-visits', label: 'Office Visits Summary', icon: <SummarizeRoundedIcon /> },
    // the Management Dashboard over their own work, a team leader's over the team (owner, 2026-12-24:
    // "management + own view"). Read-only, support and agency logins share this menu and are not sales.
    { to: '/management-dashboard', label: 'My Dashboard', icon: <SpaceDashboardRoundedIcon />, hidden: !can(user, ['sales']) },
    { to: '/management/my-tasks', label: 'My Task Plan', icon: <AssignmentRoundedIcon /> },
    // a seller sees their own tasks there (owner, 2026-12-10). Read-only, support and agency logins share
    // this menu and are not on the sales team, so they are not offered it.
    { to: '/management/sales-tasks', label: 'Sales Team Tasks', icon: <AssignmentRoundedIcon />, hidden: !can(user, ['sales']) },
    { to: '/customers', label: 'Lead Registration', icon: <PeopleAltRoundedIcon /> },
    { to: '/agencies', label: 'Agency List', icon: <StorefrontRoundedIcon /> },
    { to: '/agency-matrix', label: 'Agency Matrix', icon: <GridViewRoundedIcon /> },
    // the chats of their own agencies (owner, 2026-12-10). Read-only, support and agency logins share this menu
    { to: '/agency-inbox', label: 'Agency Inbox', icon: <ForumRoundedIcon />, hidden: !seesAgencyInbox(user) },
    { to: '/appointments', label: 'Activity Calendar', icon: <CalendarMonthRoundedIcon /> },
    { to: '/deals', label: 'Leads', icon: <ViewKanbanRoundedIcon /> },
    { to: '/deals/journeys', label: 'Pipelines & Journeys', icon: <TimelineRoundedIcon /> },
    // Booking (owner, 2026-12-15, #15): a seller sees the deals they are on there, a team leader the
    // team's. Read-only shares this menu and reads as sales; support and agency logins are not let in.
    { to: '/bookings', label: 'Booking', icon: <SellRoundedIcon />, hidden: !seesBookings(user) },
    { to: '/visits', label: 'Visits', icon: <PlaceRoundedIcon /> },
    { to: '/price-list', label: 'Price List', icon: <ApartmentRoundedIcon /> },
    // My Day and Task are one page since 2026-12-04 (it opens on Today)
    { to: '/tasks', label: 'My Day & Tasks', icon: <TodayRoundedIcon /> },
    // The customers they have to call for an event (owner, 2026-12-07). Staff, read-only and agency
    // logins share this menu and the server does not let them in, so they are not offered it.
    { to: '/calls/invites', label: 'Special tasks', icon: <CampaignRoundedIcon />, hidden: !seesSpecialTasks(user) },
    { to: '/help-requests', label: 'Request Help', icon: <HelpOutlineRoundedIcon /> },
    // Every signed-in staff member reads these (owner, 2026-11-30).
    { to: '/management/documents', label: 'Company Documents', icon: <FolderSpecialRoundedIcon /> },
    { to: '/management/meetings', label: 'Meetings', icon: <GroupsRoundedIcon /> },
  ];
  // HR / Marketing — office roles: announcements + help desk, not the field tools
  const staffNav = [
    { to: '/home', label: 'Home', icon: <HomeRoundedIcon /> },
    { to: '/chat', label: 'Employee Chat', icon: <ForumRoundedIcon /> },
    ...eventsItem,
    { to: '/news', label: 'Company News', icon: <CampaignRoundedIcon /> },
      { to: '/promotions', label: 'Promotion', icon: <LocalOfferRoundedIcon /> },
      { to: '/promotion-messages', label: 'Promotion Messages', icon: <ForumRoundedIcon /> },
      { to: '/inventory', label: 'Marketing Materials', icon: <Inventory2RoundedIcon /> },
      { to: '/selling-quota', label: 'Selling Quota', icon: <SellRoundedIcon /> },
      { to: '/regulations', label: 'Rules & Regulations', icon: <MenuBookRoundedIcon /> },
    { to: '/help-requests', label: 'Help Requests', icon: <HelpOutlineRoundedIcon /> },
    { to: '/tasks', label: 'Task', icon: <AssignmentRoundedIcon /> },
    { to: '/docs', label: 'Signed Forms', icon: <FolderSpecialRoundedIcon /> },
    { to: '/management/documents', label: 'Company Documents', icon: <FolderSpecialRoundedIcon /> },
    { to: '/management/meetings', label: 'Meetings', icon: <GroupsRoundedIcon /> },
    { to: '/venio', label: 'Venio (previous data)', icon: <HandshakeRoundedIcon /> },
    { to: '/leave', label: t('nav.leave'), icon: <BeachAccessRoundedIcon /> },
    { to: '/notification-center', label: 'Notification Center', icon: <CampaignRoundedIcon /> },
  ];
  // flat list — used to look up the current page label (export) + render the sales/staff menu
  // Asserted rather than inferred. The three arrays are object literals whose members carry
  // different optional keys, so adding `hidden` to some of them produced a union TypeScript
  // could not assign to itself. The same widening is why the lines below already read
  // `it as { adminOnly?: boolean }`; naming the shape once is the smaller of the two evils.
  const navItems: NavEntry[] = isManager ? managerGroups.flatMap((g) => g.items as NavEntry[]) : (isStaff ? [...staffNav, ...marketingSection] : [...salesNav, ...(seesOnline ? onlineSaleItems : [])]) as NavEntry[];
  /**
   * The flat sales/staff menu rendered `navItems` straight, so it applied NEITHER `adminOnly`
   * NOR `hidden` - both of which the grouped manager menu has always applied. A `hidden` entry in
   * the sales menu would simply have stayed on screen, which is how half a hide ships.
   *
   * `navItems` itself stays unfiltered: it is also what looks up the current page's label for the
   * export header, and a hidden page still has a name.
   */
  const visibleNavItems = navItems.filter((it) => (!it.adminOnly || isAdmin) && !it.hidden);
  /**
   * Every page this person's menu shows, by the same rules as the menu below. The pins show only
   * these: a pin on a page in a group they do not see, or switched off, stays pinned but out of
   * sight, so pinning never opens a door the menu keeps shut. + Add in the page bar offers a
   * request only when its page is one of them.
   */
  const menuPages: NavEntry[] = isManager
    ? managerGroups.filter((g) => (g as { visible?: boolean }).visible !== false)
      .flatMap((g) => g.items.filter((it) => (!(it as { adminOnly?: boolean }).adminOnly || isAdmin)
        && !(it as { hidden?: boolean }).hidden) as NavEntry[])
    : visibleNavItems;
  const menuPaths = pathsOf(menuPages);
  const pinnedPages = menuPrefs.pins
    .map((to) => menuPages.find((p) => p.to === to))
    .filter((p): p is NavEntry => !!p);
  const pinnedPaths = pinnedPages.map((p) => p.to);

  // the pages the search box finds: the same pages, each with the menu group it sits in
  const searchablePages: MenuPage[] = menuPages.map((it) => ({
    to: it.to,
    label: it.label,
    group: isManager ? (managerGroups.find((g) => g.items.some((x) => x.to === it.to))?.label ?? '') : '',
  }));

  // Auto-open the group that contains the current page
  const activeGroupKey = managerGroups.find((g) => g.items.some((it) => it.to === loc.pathname))?.key;
  useEffect(() => {
    if (activeGroupKey) setOpenGroups((p) => (p.has(activeGroupKey) ? p : new Set(p).add(activeGroupKey)));
  }, [activeGroupKey]);

  const handleExportPdf = () => {
    const label = navItems.find((n) => n.to === loc.pathname)?.label ?? 'Report';
    // If this page registered export data, use its real data (more accurate than guessing the table in the DOM)
    const r = exportData
      ? openDataReport(exportData.title || `${label} — export`, exportData.columns, exportData.rows)
      : exportPageTableToReport(`${label} — export`);
    if (!r.ok) {
      if (r.reason === 'popup') toast.warning('Please allow popups to open the PDF report');
      else toast.warning('This page has no data table to export (only works on pages with a table)');
    }
  };

  const handleExportCsv = () => {
    const label = navItems.find((n) => n.to === loc.pathname)?.label ?? 'Report';
    const r = exportData
      ? exportDataCsv(exportData.title || label, exportData.columns, exportData.rows)
      : exportPageTableToCsv(label);
    if (!r.ok) toast.warning('This page has no data table to export as CSV');
  };

  const hour = new Date().getHours();
  const greet =
    hour < 12 ? t('lay.goodMorning') : hour < 17 ? t('lay.goodAfternoon') : t('lay.goodEvening');
  const dateStr = new Date().toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-US', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

  /**
   * Clear the filter once they have gone somewhere. A query left behind turns the sidebar into
   * a three-item menu the next time they look at it, which reads as the menu having broken.
   */
  useEffect(() => { setMenuQuery(''); }, [loc.pathname]);

  /**
   * The hits for the current menu search, or null when there is no query — null means "show
   * the menu as it is", which is not the same as an empty list, which means "nothing matched".
   */
  const menuHits = useMemo(() => {
    if (!searchWords(menuQuery).length) return null;
    if (!isManager) return searchFlatMenu(visibleNavItems, menuQuery);
    const visible = managerGroups
      .filter((g) => (g as { visible?: boolean }).visible !== false)
      .map((g) => ({
        ...g,
        // the same adminOnly rule the groups below use, so search cannot reveal a hidden page
        // the same adminOnly rule, plus `hidden` for a feature switched off on the server
        items: g.items.filter((it) => (!(it as { adminOnly?: boolean }).adminOnly || isAdmin)
          && !(it as { hidden?: boolean }).hidden),
      }));
    return searchMenu(visible, menuQuery);
  }, [menuQuery, isManager, isAdmin, managerGroups, navItems]);

  const renderNavItem = (n: { to: string; label: string; icon: ReactNode }) => {
    // UX-008: match by path (ignoring query) + detail-route prefix, and by full path+query for ?tab= items,
    // so query-string routes and detail pages highlight their nav entry. A page with an entry of its
    // own lights only that one: /calls/invites is Special tasks, not Call Log as well.
    const path = n.to.split('?')[0];
    const active = n.to.includes('?')
      ? (loc.pathname + loc.search) === n.to
      : (loc.pathname === path
        || (loc.pathname.startsWith(path + '/') && !visibleNavItems.some((o) => o.to === loc.pathname)));
    // the colour this person gave the page; the open page still shows as open (bold, shaded)
    const tint = pageColor(menuPrefs, n.to, theme.palette.mode);
    return (
      <Box key={n.to} sx={NAV_ROW_SX}>
        <ListItemButton
          component={Link}
          to={n.to}
          selected={active}
          onClick={() => setMobileOpen(false)}
          sx={{
            mb: 0.5, py: 0.8, ml: isManager ? 1 : 0,
            color: tint ?? (active ? 'primary.main' : 'text.secondary'),
            bgcolor: active ? 'action.selected' : 'transparent',
            '&.Mui-selected': { bgcolor: 'action.selected' },
            '&.Mui-selected:hover': { bgcolor: 'action.selected' },
            '&:hover': { bgcolor: 'action.hover', color: tint ?? 'primary.main' },
          }}
        >
          <ListItemIcon sx={{ minWidth: 36, color: active ? (tint ?? 'primary.main') : 'inherit' }}>
            {n.icon}
          </ListItemIcon>
          <ListItemText
            primary={n.label}
            primaryTypographyProps={{ fontSize: 16, fontWeight: active ? 700 : 500, noWrap: true }}
          />
          {/* Unread chat messages. The count belongs beside the entry people are not looking at —
              inside the page they can already see it. */}
          {n.to === '/chat' && chatUnread > 0 && (
            <Chip size="small" color="primary" label={chatUnread > 99 ? '99+' : chatUnread} sx={{ height: 20, fontWeight: 700 }} />
          )}
        </ListItemButton>
        <NavMoreButton label={n.label} open={pageMenu?.to === n.to}
          onOpen={(anchor) => setPageMenu({ to: n.to, label: n.label, anchor })} />
      </Box>
    );
  };

  const drawer = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', p: 1.5 }}>
      {/* Logo */}
      <Box sx={{ px: 1, py: 1.5, mb: 1, textAlign: 'center' }}>
        <Box component="img" src="/logo.png?v=20261130" alt="Agency Care Chaitanin" sx={{ width: '100%', maxWidth: 180, height: 'auto', display: 'block', mx: 'auto', borderRadius: 2 }} />
      </Box>

      {/*
        Search the menu. Eleven collapsed groups means a page somebody opens twice a month is a
        page they hunt for; typing filters every group at once and says which group each hit
        lives in, so the next time they know where to look.
      */}
      <Box sx={{ px: 0.5, mb: 1 }}>
        <TextField
          size="small" fullWidth value={menuQuery}
          onChange={(e) => setMenuQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setMenuQuery(''); }}
          placeholder={t('nav.searchMenu')}
          inputProps={{ 'aria-label': t('nav.searchMenu') }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchRoundedIcon fontSize="small" sx={{ color: 'text.disabled' }} />
              </InputAdornment>
            ),
            endAdornment: menuQuery ? (
              <InputAdornment position="end">
                <IconButton size="small" aria-label="Clear menu search" onClick={() => setMenuQuery('')}>
                  <CloseRoundedIcon fontSize="small" />
                </IconButton>
              </InputAdornment>
            ) : undefined,
            sx: { borderRadius: 2, fontSize: 14 },
          }}
        />
      </Box>

      {/* Nav */}
      <List sx={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', px: 0.5, py: 0,
        '&::-webkit-scrollbar': { width: 5 } }}>
        {/* the pages this person pinned, above every group, in the order they dragged them into;
            while the menu is searched the hits show instead, and pinned pages are among them */}
        {menuHits === null && (
          <PinnedGroup entries={pinnedPages} render={(n) => renderNavItem(n)}
            onMove={(from, to) => updateMenuPrefs((p) => movePin(p, pinnedPaths, from, to))} />
        )}
        {menuHits !== null
          ? (menuHits.length === 0
            ? (
              <Box sx={{ px: 1.5, py: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  {t('nav.searchNone')}
                </Typography>
              </Box>
            )
            : menuHits.map((h) => (
              <Box key={h.item.to}>
                {h.groupLabel && (
                  <Typography variant="caption" sx={{
                    display: 'block', px: 1.5, pt: 0.5,
                    color: 'text.disabled', fontWeight: 700, letterSpacing: 0.4,
                    textTransform: 'uppercase', fontSize: 10,
                  }}>
                    {h.groupLabel}
                  </Typography>
                )}
                {renderNavItem(h.item)}
              </Box>
            )))
          : isManager
          ? managerGroups.filter((g) => (g as { visible?: boolean }).visible !== false).map((g) => {
              const open = openGroups.has(g.key);
              // Hide adminOnly menus (e.g. Audit) from closer — visible only to admin/manager/super_admin
              const items = g.items.filter((it) => (!(it as { adminOnly?: boolean }).adminOnly || isAdmin)
                && !(it as { hidden?: boolean }).hidden);
              const hasActive = items.some((it) => it.to === loc.pathname);
              return (
                <Box key={g.key}>
                  <ListItemButton
                    onClick={() => toggleGroup(g.key)}
                    sx={{ py: 0.6, borderRadius: 2, mb: 0.25 }}
                  >
                    <ListItemText
                      primary={g.label}
                      primaryTypographyProps={{ fontSize: 13, fontWeight: 800, noWrap: true, sx: { letterSpacing: 0.6, textTransform: 'uppercase', color: hasActive ? 'primary.main' : 'text.secondary' } }}
                    />
                    {open ? <ExpandLessRoundedIcon fontSize="small" sx={{ color: 'text.disabled' }} /> : <ExpandMoreRoundedIcon fontSize="small" sx={{ color: 'text.disabled' }} />}
                  </ListItemButton>
                  <Collapse in={open} timeout="auto" unmountOnExit>
                    {items.map((n) => renderNavItem(n))}
                  </Collapse>
                </Box>
              );
            })
          : visibleNavItems.filter((n) => !marketingSection.some((m) => m.to === n.to)).map((n) => renderNavItem(n))}
        {/* the Marketing section of the staff menu (the manager menu has it as a group above) */}
        {menuHits === null && !isManager && isStaff && marketingSection.length > 0 && (
          <>
            <ListItemText
              primary="Marketing"
              sx={{ px: 2, pt: 1.5, pb: 0.5 }}
              primaryTypographyProps={{ fontSize: 13, fontWeight: 800, sx: { letterSpacing: 0.6, textTransform: 'uppercase', color: marketingSection.some((m) => m.to === loc.pathname) ? 'primary.main' : 'text.secondary' } }}
            />
            {marketingSection.map((n) => renderNavItem(n))}
          </>
        )}
      </List>
      <NavEntryMenu target={pageMenu} prefs={menuPrefs} shownPins={pinnedPaths} mode={theme.palette.mode}
        update={updateMenuPrefs} onClose={() => setPageMenu(null)} />

      {/* User card */}
      <Divider sx={{ my: 1 }} />
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{
        p: 1.2, borderRadius: 3, bgcolor: 'action.hover',
      }}>
        <Avatar src={(user as { photoUrl?: string } | null)?.photoUrl || undefined}
          sx={{ width: 38, height: 38, bgcolor: 'primary.dark', fontSize: 14, fontWeight: 700 }}>
          {initials(user?.name)}
        </Avatar>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={700} noWrap>{user?.name}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ textTransform: 'capitalize' }}>
            {user?.activeRole ? roleLabel[user.activeRole] : user?.role}
          </Typography>
        </Box>
      </Stack>
      {/* Uiverse animated logout button — จุดเดียวใน sidebar */}
      <Box sx={{ px: 0.5, pt: 1.2 }}>
        <LearnMoreButton text={t('common.logout')} title={t('common.logout')} onClick={logout} />
      </Box>
    </Box>
  );

  return (
    // Every table inside can have its columns dragged, hidden and shown (owner, 2026-12-21).
    <TableColumns userId={user?.id ?? ''}>
    <Box sx={{ display: 'flex', minHeight: '100vh', flexDirection: 'column' }}>
      {/* Skip link (2026-11-30): the first thing Tab reaches, hidden until it has focus. Without it a
          keyboard or screen-reader user tabs through the whole menu on every page to reach the content. */}
      <Box
        component="a"
        href="#main-content"
        onClick={(e: { preventDefault(): void }) => { e.preventDefault(); document.getElementById('main-content')?.focus(); }}
        sx={{
          position: 'absolute', left: 8, top: -64, zIndex: 3000, px: 2, py: 1, borderRadius: 1,
          bgcolor: 'background.paper', color: 'text.primary', boxShadow: 3, fontWeight: 600, textDecoration: 'none',
          '&:focus': { top: 8 },
        }}
      >
        Skip to main content
      </Box>
      {/* Impersonation banner */}
      {user?.isImpersonated && (
        <Box sx={{
          bgcolor: 'warning.main', color: 'warning.contrastText',
          px: 2, py: 0.75, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexShrink: 0, zIndex: 1300,
        }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <VisibilityRoundedIcon fontSize="small" />
            <Typography variant="body2" fontWeight={600}>
              {`${t('lay.viewingAsBanner')} "${user.name}" (${roleLabel[user.activeRole]})`}
            </Typography>
            {user.impersonatorName && (
              <Chip
                size="small"
                label={`${t('lay.byUser')} ${user.impersonatorName}`}
                sx={{ bgcolor: 'rgba(0,0,0,0.12)' }}
              />
            )}
          </Stack>
          <Button
            size="small"
            variant="outlined"
            onClick={stopImpersonation}
            sx={{ color: 'inherit', borderColor: 'rgba(0,0,0,0.3)', fontWeight: 700 }}
          >
            {t('lay.exitView')}
          </Button>
        </Box>
      )}

      <Box sx={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* Sidebar */}
        <Box component="nav" sx={{ width: { md: DRAWER_WIDTH }, flexShrink: { md: 0 } }}>
          {mdUp ? (
            <Drawer
              variant="permanent"
              open
              PaperProps={{
                sx: {
                  width: DRAWER_WIDTH, border: 'none',
                  bgcolor: 'background.paper',
                  borderRight: '1px solid', borderColor: 'divider',
                  top: user?.isImpersonated ? '40px' : 0,
                  height: user?.isImpersonated ? 'calc(100vh - 40px)' : '100vh',
                },
              }}
            >
              {drawer}
            </Drawer>
          ) : (
            <Drawer
              variant="temporary"
              open={mobileOpen}
              onClose={() => setMobileOpen(false)}
              ModalProps={{ keepMounted: true }}
              PaperProps={{
                sx: {
                  width: DRAWER_WIDTH, border: 'none',
                  bgcolor: 'background.paper',
                },
              }}
            >
              {drawer}
            </Drawer>
          )}
        </Box>

        {/* Main */}
        <Box sx={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {/* Top bar */}
          {/*
            The bar WRAPS when its two halves do not fit on one line (2026-12-03, a manager's phone:
            "the menu and the role switch overlap on mobile").

            What was wrong: the left half (Back, Menu, greeting) could shrink to nothing while the
            right half (role switch, history, search, theme, bell, avatar) could not shrink at all.
            On a phone the right half is about 340px of a 380px line, so the left half was squeezed
            to a sliver, the greeting vanished, and the Menu button - which has a fixed size and
            cannot shrink with its parent - spilled out over the role switch.

            Now the left half never goes below the width of its buttons (`TOPBAR_LEFT_MIN`), and
            that is also the width it claims when the line is being filled. So: if the buttons and
            the right half fit, it is one line exactly as before, with the greeting cut short by an
            ellipsis; if they do not, the right half moves to a second line, right-aligned, and the
            greeting gets the first line to itself. Nothing is hidden to make room.
          */}
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            sx={{ px: { xs: 2, md: 3.5 }, pt: { xs: 2, md: 3 }, pb: 1.5, gap: 1, flexWrap: 'wrap' }}
          >
            <Stack direction="row" alignItems="center" spacing={1.5}
              sx={{ minWidth: TOPBAR_LEFT_MIN, flexGrow: 1, flexShrink: 1, flexBasis: TOPBAR_LEFT_MIN }}>
              {/* Back, on every page (owner, 2026-11-17). In the Layout rather than on each page:
                  the pages that already have a back button send you to a FIXED list - "Back to
                  agencies" - which is a different promise from "the page you came from", and they
                  are left alone. The span is there because MUI's Tooltip needs a mounted child to
                  hang off, and a disabled button fires no events. */}
              {/* On a phone Back is in the page bar at the bottom, beside the menu, where it stays in reach
                  (owner, 2026-12-30: "Please add this small button to the menu bar"), no longer here. */}
              {mdUp && (
                <Tooltip title={backAvailable ? 'Back to the previous page' : 'No previous page in this session'}>
                  <span>
                    <IconButton
                      aria-label="Back to the previous page"
                      disabled={!backAvailable}
                      onClick={() => navigate(-1)}
                      sx={{ color: 'text.primary' }}
                    >
                      <ArrowBackRoundedIcon />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              {/* The menu (☰) on a phone is the first thing in the page bar, which stays at the top while
                  the page scrolls (owner, 2026-12-29; pageBar/PageBar.tsx), no longer here. */}
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h5" noWrap sx={{ lineHeight: 1.15, fontSize: { xs: '1.02rem', md: '1.5rem' } }}>
                  {greet}, {user?.name?.split(' ')[0]} 👋
                </Typography>
                <Typography variant="body2" color="text.secondary" noWrap sx={{ textTransform: 'capitalize', fontSize: { xs: 11, md: 14 } }}>
                  {dateStr}
                </Typography>
              </Box>
            </Stack>

            {/* `ml: auto` keeps it on the right when it is alone on the second line. It may itself
                wrap (and never be wider than the bar) so that on a very narrow phone the last
                button drops down rather than running off the edge of the screen. */}
            <Stack direction="row" alignItems="center" spacing={{ xs: 0.25, sm: 1 }} useFlexGap
              sx={{ flexShrink: 0, ml: 'auto', maxWidth: '100%', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {canExport && (<>
              <Tooltip title="Export PDF (data on this page)">
                <IconButton
                  aria-label="Export PDF of this page"
                  size="small"
                  onClick={handleExportPdf}
                  sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, color: 'error.main', display: { xs: 'none', sm: 'inline-flex' } }}
                >
                  <PictureAsPdfRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Export CSV (data on this page)">
                <IconButton
                  aria-label="Export CSV of this page"
                  size="small"
                  onClick={handleExportCsv}
                  sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, color: 'success.main', display: { xs: 'none', sm: 'inline-flex' } }}
                >
                  <GridOnRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              </>)}
              <PageColumnsButton sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, color: 'text.secondary', display: { xs: 'none', sm: 'inline-flex' } }} />
              {/* Switch Role dropdown */}
              {canSwitchRole && (
                <>
                  <Tooltip title={t('lay.switchRole')}>
                    <Button
                      size="small"
                      startIcon={<SwapHorizRoundedIcon />}
                      onClick={(e) => setRoleMenuAnchor(e.currentTarget)}
                      disabled={switchingRole}
                      sx={{
                        color: 'text.secondary',
                        border: '1px solid', borderColor: 'divider',
                        // Tighter on a phone. Measured on the screenshot that reported the overlap, the
                        // right half was 338px; a 360px phone has 328px. These three trims (padding,
                        // icon gap, and the 2px spacing on the Stack above) bring it to about 314px,
                        // so it sits on ONE line there instead of dropping its last button.
                        borderRadius: 2.5, px: { xs: 1, sm: 1.5 }, gap: 0.5, textTransform: 'none', minWidth: 0,
                        '& .MuiButton-startIcon': { mr: { xs: 0.25, sm: 1 } },
                      }}
                    >
                      {/* a long role name is cut short on a phone rather than pushing a button off the line */}
                      <Typography variant="caption" fontWeight={700} noWrap sx={{ maxWidth: { xs: 88, sm: 'none' } }}>
                        {user?.activeRole ? roleLabel[user.activeRole] : ''}
                      </Typography>
                    </Button>
                  </Tooltip>
                  <Menu
                    anchorEl={roleMenuAnchor}
                    open={Boolean(roleMenuAnchor)}
                    onClose={() => setRoleMenuAnchor(null)}
                  >
                    {availableRoles.map((r) => (
                      <MenuItem
                        key={r}
                        selected={r === user?.activeRole}
                        onClick={() => handleSwitchRole(r)}
                        sx={{ minWidth: 140 }}
                      >
                        {roleLabel[r]}
                        {r === user?.activeRole && (
                          <Chip size="small" label="Active" color="primary" sx={{ ml: 1 }} />
                        )}
                      </MenuItem>
                    ))}
                  </Menu>
                </>
              )}

              {/* The app's TH/EN button is hidden — use the Google Translate dropdown (20 languages) instead */}

              {/* Google Translate — translates the whole page into another language (default: English) */}
              <Box sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center' }}><GoogleTranslate /></Box>

              {/* To me beside Activities on every page, for everybody (owner, 2027-01-02: "Both") */}
              <ToMeButton />

              {/* Activities on every page (owner, 2026-11-26; who opened it too, 2027-01-02) — managers and admins, like the audit log */}
              <ActivityHistoryButton />

              <Tooltip title="Search (Ctrl+K)">
                <IconButton
                  aria-label="Search (Ctrl+K)"
                  onClick={() => setPaletteOpen(true)}
                  sx={{ color: 'text.secondary', border: '1px solid', borderColor: 'divider', borderRadius: 2.5, px: 1 }}
                >
                  <SearchRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>

              <Tooltip title={mode === 'light' ? 'Dark Mode' : 'Light Mode'}>
                <IconButton
                  aria-label={mode === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
                  onClick={toggleTheme}
                  sx={{
                    color: 'text.secondary', border: '1px solid rgba(255,255,255,0.08)',
                    borderRadius: 2.5, px: 1,
                  }}
                >
                  {mode === 'light' ? <DarkModeRoundedIcon fontSize="small" /> : <LightModeRoundedIcon fontSize="small" />}
                </IconButton>
              </Tooltip>

              <NotificationCenter />

              <Tooltip title="Profile">
                <Avatar
                  src={(user as { photoUrl?: string } | null)?.photoUrl || undefined}
                  sx={{ width: 38, height: 38, bgcolor: 'primary.main', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
                  onClick={(e) => setProfileMenuAnchor(e.currentTarget)}
                >
                  {initials(user?.name)}
                </Avatar>
              </Tooltip>
              <Menu anchorEl={profileMenuAnchor} open={Boolean(profileMenuAnchor)} onClose={() => setProfileMenuAnchor(null)}>
                <MenuItem onClick={() => { setProfileMenuAnchor(null); navigate('/profile'); }} sx={{ gap: 1 }}>
                  <AccountCircleRoundedIcon fontSize="small" /> Profile
                </MenuItem>
                {/* Help lives here now (was a floating balloon) — same action: Help Requests page */}
                <MenuItem onClick={() => { setProfileMenuAnchor(null); navigate('/help-requests'); }} sx={{ gap: 1 }}>
                  <HelpOutlineRoundedIcon fontSize="small" /> Help
                </MenuItem>
                <MenuItem onClick={() => { setProfileMenuAnchor(null); navigate('/line-connection'); }} sx={{ gap: 1 }}>
                  <Box sx={{ width: 16, height: 16, borderRadius: '3px', bgcolor: '#229ED9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', color: 'white', fontWeight: 'bold' }}>🔔</Box>
                  Notifications &amp; Connections
                </MenuItem>
                <Divider />
                <MenuItem onClick={() => { setProfileMenuAnchor(null); logout(); }} sx={{ gap: 1, color: 'error.main' }}>
                  <LogoutRoundedIcon fontSize="small" /> {t('common.logout')}
                </MenuItem>
              </Menu>
            </Stack>
          </Stack>

          {/* Page content */}
          {/* A second horizontal scrollbar above every table wider than the screen (owner,
              2026-10-27). Mounted once here rather than on 105 pages — see topScroll.ts. It renders
              nothing; if no table overflows, nothing changes anywhere. */}
          <TopScrollbars />
          {/* Each step of the history keeps its scroll position for Back and Forward (2026-12-24). */}
          <NavigationMemory />
          {/* The page itself is the `main` landmark (2026-11-30); the skip link above focuses it. */}
          {/* On a phone the page bar comes first: the page's search, dates, filters and tabs, and + Add,
              kept at the top while the page scrolls (owner, 2026-12-29; pageBar/PageBar.tsx). */}
          {/* the page ends above the page bar at the bottom of a phone (0px on a computer) */}
          <Box component="main" id="main-content" tabIndex={-1} sx={{ flex: 1, px: { xs: 2, md: 3.5 }, pb: 'calc(40px + var(--page-bar-bottom-h, 0px))', pt: 1, outline: 'none' }}>
            <PageBarProvider>
              <PageBar onSearch={() => setPaletteOpen(true)} onMenu={() => setMobileOpen(true)} onBack={() => navigate(-1)} backAvailable={backAvailable} menuPaths={menuPaths} />
              <PushBanner /><ErrorBoundary key={loc.pathname}>{children}</ErrorBoundary>
            </PageBarProvider>
          </Box>
        </Box>
      </Box>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} pages={searchablePages} />
      <ToastHost />
      <ConfirmHost />
      <NotificationToaster />
      <FollowUpRing />
      {/* Sales support asked for by an agency in Booking: banner + ring until somebody takes it (2026-12-28) */}
      <SalesSupportRing />
      {/* Popped-out employee chats (owner, 2026-11-18). Mounted once, here, so they stay open
          across pages; it renders nothing below `md` - computers only. */}
      <ChatDock />
      {/* The Marketing AI chat's button on every Marketing page (owner, 2027-01-02); it asks the server who may chat. */}
      <MarketingChatDock />

      <Snackbar
        open={!!loginMsg}
        autoHideDuration={6000}
        onClose={() => setLoginMsg('')}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        <Alert severity="info" variant="filled" onClose={() => setLoginMsg('')} sx={{ width: '100%' }}>
          🔔 {loginMsg}
        </Alert>
      </Snackbar>
    </Box>
    </TableColumns>
  );
}
