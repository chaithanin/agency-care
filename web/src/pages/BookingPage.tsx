import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useRealtime } from '../realtime/realtime';
import {
  Box, Typography, Paper, Stack, Button, Chip, Table, TableHead, TableRow, TableCell, TableBody,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Grid, IconButton,
  CircularProgress, Alert, Tooltip, Autocomplete, useMediaQuery,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import { Add, ArrowForward, ArrowBack, Cancel, Refresh, Edit } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import AgencyCard from '../components/AgencyCard';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PeopleFilterSelect from '../components/PeopleFilterSelect';
import TruncatedNotice from '../components/TruncatedNotice';
import { RowNoCell, RowNoHead, RowNoText } from '../components/RowNo';
import StaffName from '../components/StaffName';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import Attachments from '../components/Attachments';
import MonthCalendar from '../components/MonthCalendar';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import { formatDate, formatMoney } from '../utils/format';
import { businessMonth } from '../utils/today';
import { hiddenUnitProblem } from '../utils/bookingUnit';
import { cancelKeptNote } from '../utils/unitNotes';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';
import { useIsManagement } from '../auth/managementAccess';

// fallback เมื่อยังโหลด DealStage ไม่เสร็จ (stage จริงมาจาก /deals/stages — ชุดเดียวกับหน้า Deals)
const FALLBACK_LABEL: Record<string, string> = {
  reserve: 'Reserve', booking: 'Booking', deposit: 'Deposit', contract: 'Contract',
  transfer: 'Transfer', completed: 'Completed', cancelled: 'Cancelled',
};
const FALLBACK_COLOR: Record<string, string> = {
  reserve: '#94A3B8', booking: '#3B82F6', deposit: '#8B5CF6', contract: '#6366F1',
  transfer: '#F59E0B', completed: '#22C55E', cancelled: '#EF4444',
};
interface DealStage { key: string; label: string; color: string; isActive: boolean; isLost: boolean }

interface Booking {
  id: string; bookingNo: string; status: string; agencyName?: string | null; projectDisplay?: string | null;
  building?: string | null; floor?: string | null; unit?: string | null; roomType?: string | null;
  sellingPrice?: number | null; customerName?: string | null; saleName?: string | null; agentName?: string | null;
  bookingFee?: number | null; deposit?: number | null; bookingDate?: string | null; expireDate?: string | null;
  projectName?: string | null; agencyId?: string | null;
  /** Booking.saleId - a USER id (booking.service names it from prisma.user). */
  saleId?: string | null;
  /** The customer's profile (CustomerLead), when the deal is linked to one. */
  leadId?: string | null;
  // Read with a fallback for deals from the Leads board, which keep these elsewhere (owner,
  // 2026-12-15, #15) - api/src/booking/booking-list.rules.ts says how each is found.
  rooms?: BookingRoom[];
  customerDisplay?: string | null;
  price?: number | null; priceFrom?: 'deal' | 'units' | null;
  bookedOn?: string | null; bookedFrom?: 'booking' | 'board' | null;
  /** The day the customer viewed the room (owner, 2026-12-15, #15); `viewedOn` is it as a day. */
  viewingDate?: string | null; viewedOn?: string | null;
}
/** One room of a deal: picked from the unit list (with its list price) or typed on the deal. */
interface BookingRoom { id: string | null; project: string | null; building: string | null; floor: string | null; room: string; roomType: string | null; price: number | null }
const roomText = (r: BookingRoom) => [r.building, r.floor, r.room, r.roomType].filter(Boolean).join(' / ');
/** The rooms the table shows: what the server read, or the typed fields of an older answer. */
const roomsOf = (b: Booking): BookingRoom[] => b.rooms
  ?? (b.unit ? [{ id: null, project: null, building: b.building ?? null, floor: b.floor ?? null, room: b.unit, roomType: b.roomType ?? null, price: null }] : []);
interface AgencyOpt { id: string; name: string; code: string }
// `/users/options` returns id + name only; the role filter is applied server-side.
interface UserRef { id: string; name: string }
const fmtB = (n?: number | null) => (n != null ? formatMoney(n) : '-');

interface Unit { id: string; project: string; building?: string | null; floor?: string | null; room: string; roomType?: string | null; size?: string | null; view?: string | null; priceFQ?: number | null; priceTC?: number | null }
const emptyForm = {
  projectId: '', projectName: '', agencyId: '', agencyName: '', building: '', floor: '', unit: '', roomType: '',
  sellingPrice: '', discount: '', promotion: '', customerName: '', agentName: '', saleId: '', bookingFee: '', deposit: '',
  paymentMethod: '', bookingDate: '', expireDate: '', viewingDate: '', note: '', status: 'reserve', unitId: '',
};

/** `embedded`: shown as the Bookings tab of Booking, which owns the page title. */
export default function BookingPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const navigate = useNavigate();
  // Every write here is management's; the sales team reads the deals they are on (#15). The server
  // decides both - this only keeps the buttons from offering what it would refuse.
  const manage = useIsManagement();
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<Booking[]>([]);
  // The list reads at most `cap` deals, newest entered; it used to stop at 500 without a word.
  const [capped, setCapped] = useState<{ truncated: boolean; cap: number }>({ truncated: false, cap: 500 });
  const [editId, setEditId] = useState<string | null>(null);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [filter, setFilter] = usePageState('bookings.stage', '');
  // Booking date range (owner, 2026-10-02). Both ends are optional; either one narrows the list.
  // Calendar view (owner, stage 2) — reservation expiries by day, from the same rows as the list.
  const [bkView, setBkView] = usePageState<'list' | 'calendar'>('bookings.view', 'list');
  const [bkMonth, setBkMonth] = usePageState('bookings.month', () => businessMonth());
  const [bkFrom, setBkFrom] = usePageState('bookings.from', '');
  const [bkTo, setBkTo] = usePageState('bookings.to', '');
  // the viewing date, searched the same way (#15)
  const [vwFrom, setVwFrom] = usePageState('bookings.viewedFrom', '');
  const [vwTo, setVwTo] = usePageState('bookings.viewedTo', '');
  // #40 (owner, 2026-12-16): a project, and for management the sellers. The list is the newest 500,
  // so the server narrows it; the stage chips count the same deals.
  const [bkProject, setBkProject] = usePageState('bookings.project', '');
  const [bkSellers, setBkSellers] = usePageState<string[]>('bookings.sellers', []);
  // stage เดียวกับหน้า Deals
  const [dealStages, setDealStages] = useState<DealStage[]>([]);
  useEffect(() => { api.get<DealStage[]>('/deals/stages').then((r) => setDealStages(r.data ?? [])).catch(() => {}); }, []);
  // ลำดับ + label + สี ที่ใช้ทั้งหน้า (fallback ถ้ายังไม่มา)
  const activeStages = dealStages.filter((s) => s.isActive && !s.isLost);
  const STAGES = activeStages.length ? activeStages.map((s) => s.key) : ['reserve', 'booking', 'deposit', 'contract', 'transfer', 'completed'];
  const STAGE_LABEL: Record<string, string> = dealStages.length
    ? Object.fromEntries(dealStages.map((s) => [s.key, s.label])) : FALLBACK_LABEL;
  const STAGE_COLOR: Record<string, string> = dealStages.length
    ? Object.fromEntries(dealStages.map((s) => [s.key, s.color])) : FALLBACK_COLOR;
  const cancelledColor = STAGE_COLOR.cancelled ?? '#EF4444';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState('');
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [users, setUsers] = useState<UserRef[]>([]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from: bkFrom, to: bkTo }, set: (d) => { setBkFrom(d.from); setBkTo(d.to); } },
    seller: manage ? { people: users, current: bkSellers, set: (id) => setBkSellers(id ? [id] : []) } : undefined,
  });
  const [agencyOpts, setAgencyOpts] = useState<AgencyOpt[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [baseForm, setBaseForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);
  const formDirty = open && JSON.stringify(form) !== JSON.stringify(baseForm);
  const guard = useUnsavedGuard(formDirty);
  // Auto-save draft for NEW bookings only (not while editing an existing one)
  const draft = useDraft<typeof emptyForm>(open && !editId ? 'new-booking' : null, form, open && !editId);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !editId && !draftHandled && !!draft.saved;
  const [cancelFor, setCancelFor] = useState<Booking | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  // Pick a unit from the master list
  const [unitProjects, setUnitProjects] = useState<string[]>([]);
  const [unitProject, setUnitProject] = useState('');
  const [availUnits, setAvailUnits] = useState<Unit[]>([]);
  // Whether `availUnits` is the list for the project selected now - see hiddenUnitProblem.
  const [availLoaded, setAvailLoaded] = useState(false);
  useEffect(() => { api.get<string[]>('/bookings/unit-projects').then((r) => setUnitProjects(r.data)).catch(() => {}); }, []);
  useEffect(() => {
    setAvailLoaded(false);
    if (!unitProject) { setAvailUnits([]); return; }
    api.get<Unit[]>('/bookings/units', { params: { project: unitProject, status: 'available' } })
      .then((r) => { setAvailUnits(r.data); setAvailLoaded(true); }).catch(() => {});
  }, [unitProject]);
  const hiddenUnit = hiddenUnitProblem({
    unitId: form.unitId, unitProject, listLoaded: availLoaded, availableIds: availUnits.map((u) => u.id), room: form.unit,
  });
  // After a save is refused because the unit was taken: the list on screen was read when the
  // project was chosen, and is now known to be out of date.
  const refreshAvailUnits = () => {
    if (!unitProject) return;
    api.get<Unit[]>('/bookings/units', { params: { project: unitProject, status: 'available' } }).then((r) => setAvailUnits(r.data)).catch(() => {});
  };
  const pickUnit = (u: Unit | null) => {
    if (!u) { setForm((f) => ({ ...f, unitId: '' })); return; }
    setForm((f) => ({ ...f, unitId: u.id, projectName: u.project, building: u.building ?? '', floor: u.floor ?? '', unit: u.room, roomType: u.roomType ?? '', sellingPrice: u.priceFQ != null ? String(u.priceFQ) : (u.priceTC != null ? String(u.priceTC) : f.sellingPrice) }));
  };

  const load = useCallback(() => {
    setLoading(true); setError(''); setLoadErr(null);
    // The chips count the same deals as the list, in the same dates — only the stage is left open.
    const dates = {
      ...(bkFrom ? { from: bkFrom } : {}), ...(bkTo ? { to: bkTo } : {}),
      ...(vwFrom ? { viewedFrom: vwFrom } : {}), ...(vwTo ? { viewedTo: vwTo } : {}),
      ...(bkProject ? { project: bkProject } : {}), ...(manage && bkSellers.length ? { sellers: bkSellers.join(',') } : {}),
    };
    Promise.all([
      api.get<{ items: Booking[]; truncated?: boolean; cap?: number }>('/bookings', { params: { ...(filter ? { status: filter } : {}), ...dates } }),
      api.get<Record<string, number>>('/bookings/summary', { params: dates }),
    ]).then(([r, s]) => {
      setRows(r.data.items ?? []); setSummary(s.data);
      setCapped({ truncated: !!r.data.truncated, cap: r.data.cap ?? 500 });
    })
      .catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  }, [filter, bkFrom, bkTo, vwFrom, vwTo, bkProject, bkSellers, manage]);
  useEffect(() => { load(); }, [load]);
  // Booking = Deal ตารางเดียวกัน — ฟัง channel เดียวกับ Deals ให้ sync กัน
  useRealtime('deals', load);
  useEffect(() => {
    if (!manage) return; // the form's lists; nobody else opens the form
    api.get('/projects').then((r) => setProjects(r.data)).catch(() => {});
    // The only use of this list is the Sales/Closer dropdown, which filtered `u.role` in the
    // browser — so it fetched the admin-only list and was refused. The filter moved to the server
    // (`?role=`), which is why `role` is no longer needed in the payload.
    api.get<UserRef[]>('/users/options', { params: { role: 'sales,closer' } })
      .then((r) => setUsers(r.data ?? [])).catch(() => {});
  }, [manage]);
  const searchAgency = (q: string) => {
    if (!q) return;
    api.get<AgencyOpt[]>(`/agencies?q=${encodeURIComponent(q)}&limit=20`).then((r) => setAgencyOpts(r.data)).catch(() => {});
  };

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!editId) {
      if (!form.unitId && !form.projectId) errs.projectId = 'Select the project';
      if (form.projectId === '__other__' && !form.projectName.trim()) errs.projectName = 'Enter the project name';
      if (!form.unit.trim()) errs.unit = 'Enter the unit number';
      if (!form.customerName.trim()) errs.customerName = "Enter the customer's name";
    }
    const money: [keyof typeof form, string][] = [['sellingPrice', 'Selling price'], ['discount', 'Discount'], ['bookingFee', 'Booking fee'], ['deposit', 'Deposit']];
    for (const [k, label] of money) {
      if (form[k] !== '' && Number(form[k]) < 0) errs[k] = `${label} can't be negative`;
    }
    if (form.bookingDate && form.expireDate && form.expireDate < form.bookingDate) errs.expireDate = 'Expire date must be on or after the booking date';
    return errs;
  };
  const fe = (k: string) => (fieldErr[k] ? { error: true, helperText: fieldErr[k] } : {});

  const create = async () => {
    if (saving) return;
    const errs = validate();
    setFieldErr(errs);
    if (Object.keys(errs).length) { setFormErr(Object.values(errs)[0]); return; }
    setSaving(true); setFormErr('');
    try {
      const payload: Record<string, unknown> = {
        ...form,
        projectId: form.projectId === '__other__' ? '' : form.projectId,
        projectName: form.projectId === '__other__' ? form.projectName : '',
      };
      if (editId) {
        // แก้ไข: ส่งเฉพาะช่องที่กรอกจริง — ไม่งั้นค่าว่างจะไปทับข้อมูลเดิมที่ฟอร์มไม่ได้โหลดมา
        for (const k of Object.keys(payload)) if (payload[k] === '' || payload[k] == null) delete payload[k];
        // a viewing date that was set and has been cleared is sent as cleared, not left as it was
        if (baseForm.viewingDate && !form.viewingDate) payload.viewingDate = null;
        delete payload.status; // เปลี่ยน stage ด้วยปุ่ม ← / → เท่านั้น
        await api.patch(`/bookings/${editId}`, payload);
      } else {
        await api.post('/bookings', payload);
      }
      if (!editId) draft.clear();
      setOpen(false); setEditId(null); setForm({ ...emptyForm }); load();
    } catch (e) {
      setFormErr(errMsg(e));
      if (!editId && form.unitId) refreshAvailUnits();
    } finally { setSaving(false); }
  };
  const openNew = () => {
    setFormErr(''); setFieldErr({}); setEditId(null); setForm({ ...emptyForm }); setBaseForm({ ...emptyForm });
    setDraftHandled(false); setOpen(true);
  };

  /**
   * Arriving from the Price List with ?unit=<id>&project=<name> (owner, 2026-10-02 — management asked
   * for a button from the price list through to booking). The project is needed because the available
   * units are fetched per project; once they arrive the unit is picked and its price filled in, the
   * same as choosing it by hand. The parameters are dropped afterwards so a refresh does not reopen it.
   */
  const [sp, setSp] = useSearchParams();
  const [pendingUnit, setPendingUnit] = useState<string | null>(null);
  useEffect(() => {
    const unitId = sp.get('unit');
    const project = sp.get('project');
    if (!unitId || !manage) return;
    openNew();
    if (project) setUnitProject(project);
    setPendingUnit(unitId);
    const n = new URLSearchParams(sp); n.delete('unit'); n.delete('project'); setSp(n, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp]);
  useEffect(() => {
    if (!pendingUnit || !availUnits.length) return;
    const u = availUnits.find((x) => x.id === pendingUnit);
    if (u) { pickUnit(u); setPendingUnit(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingUnit, availUnits]);
  const closeForm = () => { if (formDirty && !editId) draft.clear(); setOpen(false); setEditId(null); };
  const openEdit = (b: Booking) => {
    setFormErr(''); setFieldErr({});
    setEditId(b.id);
    const next = {
      ...emptyForm,
      projectName: b.projectName ?? '', agencyId: b.agencyId ?? '', agencyName: b.agencyName ?? '',
      building: b.building ?? '', floor: b.floor ?? '', unit: b.unit ?? '', roomType: b.roomType ?? '',
      sellingPrice: b.sellingPrice != null ? String(b.sellingPrice) : '',
      customerName: b.customerName ?? '', agentName: b.agentName ?? '',
      bookingFee: b.bookingFee != null ? String(b.bookingFee) : '',
      deposit: b.deposit != null ? String(b.deposit) : '',
      bookingDate: b.bookingDate ? String(b.bookingDate).slice(0, 10) : '',
      expireDate: b.expireDate ? String(b.expireDate).slice(0, 10) : '',
      viewingDate: b.viewingDate ? String(b.viewingDate).slice(0, 10) : '',
      status: b.status,
    };
    setForm(next); setBaseForm(next);
    setOpen(true);
  };
  const advance = async (id: string) => { try { await api.post(`/bookings/${id}/advance`, {}); load(); } catch (e) { setError(errMsg(e)); } };
  const revert = async (id: string) => { try { await api.post(`/bookings/${id}/revert`, {}); load(); } catch (e) { setError(errMsg(e)); } };
  const [cancelErr, setCancelErr] = useState('');
  const [cancelling, setCancelling] = useState(false);
  // What a cancel did not do: a sold unit is not handed back by cancelling its booking.
  const [notice, setNotice] = useState('');
  const doCancel = async () => {
    if (!cancelFor || cancelling) return;
    setCancelling(true); setCancelErr('');
    try {
      const r = await api.post<{ unitsKeptSold?: number }>(`/bookings/${cancelFor.id}/cancel`, { lostReason: cancelReason });
      setNotice(cancelKeptNote(cancelFor.bookingNo, r.data?.unitsKeptSold));
      setCancelFor(null); setCancelReason(''); load();
    }
    catch (e) { setCancelErr(errMsg(e)); } finally { setCancelling(false); }
  };

  const emptyState = filter ? (
    <EmptyState title="No matching bookings" message="No bookings are at this stage. Pick another stage or clear the filter."
      onCreate={() => setFilter('')} createLabel="Show all" />
  ) : manage ? (
    <EmptyState title="No bookings yet" message="Create a booking when a customer reserves a unit."
      onCreate={openNew} createLabel="New Booking" />
  ) : (
    <EmptyState title="No deals of yours yet" message="Deals you are on, as seller or closer, appear here." />
  );

  /** The customer, opening their profile when the deal is linked to one (#15). */
  const customerCell = (b: Booking, variant: 'body2' | 'caption' = 'body2') => {
    const name = b.customerDisplay ?? b.customerName ?? null;
    if (!name) return <Typography variant={variant} component="span">-</Typography>;
    return b.leadId ? (
      <Typography variant={variant} component="span" role="link" tabIndex={0}
        onClick={() => navigate(`/customers/${b.leadId}`)}
        onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/customers/${b.leadId}`); }}
        sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{name}</Typography>
    ) : <Typography variant={variant} component="span">{name}</Typography>;
  };
  /** Every room of the deal, each with its list price when it came from the unit list. */
  const roomsCell = (b: Booking) => {
    const rooms = roomsOf(b);
    if (!rooms.length) return <Typography variant="caption">-</Typography>;
    return (
      <Stack spacing={0.25}>
        {rooms.map((r, i) => (
          <Typography key={r.id ?? `typed-${i}`} variant="caption" sx={{ display: 'block', whiteSpace: 'nowrap' }}>
            {roomText(r)}{r.price != null && <Box component="span" color="text.secondary"> · {fmtB(r.price)}</Box>}
          </Typography>
        ))}
      </Stack>
    );
  };
  const priceCell = (b: Booking) => (
    <>
      {fmtB(b.price ?? b.sellingPrice)}
      {b.priceFrom === 'units' && <Typography variant="caption" color="text.secondary" display="block">List price of the rooms</Typography>}
    </>
  );
  const bookedDay = (b: Booking) => b.bookedOn ?? b.bookingDate ?? null;

  return (
    <Box p={embedded ? 0 : { xs: 1.5, md: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} mb={2}>
        <Box>
          {!embedded && <Typography variant="h5" fontWeight={800}>Booking</Typography>}
          {/* The stage chips below are the real flow (the deal stages); the old fixed line
              "Available → Reserve → … → Completed" described stages no booking moves through. */}
          <Typography variant="body2" color="text.secondary">
            {manage ? 'Deals by stage. Advance or move back one stage at a time.'
              : 'The deals you are on, as seller or closer, by stage. A team leader sees the team\'s. Management moves them.'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Tooltip title="Refresh"><span><IconButton aria-label="Refresh" onClick={load} disabled={loading}><Refresh /></IconButton></span></Tooltip>
          {manage && <Button variant="contained" startIcon={<Add />} onClick={openNew}>New Booking</Button>}
        </Stack>
      </Stack>

      {/* stage pipeline / KPI */}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2}>
        <Chip label={`All${filter ? '' : ' ●'}`} onClick={() => setFilter('')} variant={filter ? 'outlined' : 'filled'} />
        {STAGES.map((s) => (
          <Chip key={s} onClick={() => setFilter(s)} variant={filter === s ? 'filled' : 'outlined'}
            label={`${STAGE_LABEL[s]} · ${summary[s] ?? 0}`}
            sx={{ bgcolor: filter === s ? STAGE_COLOR[s] : undefined, color: filter === s ? '#fff' : STAGE_COLOR[s], borderColor: STAGE_COLOR[s], fontWeight: 700 }} />
        ))}
        <Chip onClick={() => setFilter('cancelled')} variant={filter === 'cancelled' ? 'filled' : 'outlined'}
          label={`Cancelled · ${summary.cancelled ?? 0}`}
          sx={{ color: filter === 'cancelled' ? '#fff' : cancelledColor, bgcolor: filter === 'cancelled' ? cancelledColor : undefined, borderColor: cancelledColor }} />
      </Stack>

      {/* Booking date range (owner, 2026-10-02 — "search from date to date"), and the viewing date
          the same way (owner, 2026-12-15, #15). Either end narrows; both ranges together narrow both. */}
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap mb={2}>
        <TextField size="small" type="date" label="Booked from" value={bkFrom}
          onChange={(e) => setBkFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 165 }} />
        <TextField size="small" type="date" label="to" value={bkTo}
          onChange={(e) => setBkTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 165 }} />
        <TextField size="small" type="date" label="Viewed from" value={vwFrom}
          onChange={(e) => setVwFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 165 }} />
        <TextField size="small" type="date" label="to" value={vwTo} inputProps={{ 'aria-label': 'Viewed to' }}
          onChange={(e) => setVwTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 165 }} />
        {(bkFrom || bkTo || vwFrom || vwTo) && (
          <Button size="small" onClick={() => { setBkFrom(''); setBkTo(''); setVwFrom(''); setVwTo(''); }}>Clear dates</Button>
        )}
        <TextField select size="small" label="Project" value={bkProject} onChange={(e) => setBkProject(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">All</MenuItem>
          {[...new Set([...projects.map((p) => p.name), ...unitProjects].filter(Boolean))].sort((a, b) => a.localeCompare(b))
            .map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
        {manage && (
          <PeopleFilterSelect label="Seller" allLabel="All sellers" noun="seller" people={users}
            value={bkSellers} onChange={setBkSellers} />
        )}
      </Stack>

      {capped.truncated && <TruncatedNotice cap={capped.cap} what="deals" />}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}

      {/*
        Calendar view (owner, stage 2). The document asks for "a calendar of what is due and when".
        What this page holds is the EXPIRY of each reservation, so that is what it plots, and the
        toggle says so rather than implying it covers the instalment schedule — those dates live on
        the deal's payment panel and reaching them from here is a separate piece of work. Showing
        expiries under a label that promises payments would be worse than showing nothing.
      */}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <ToggleButtonGroup size="small" exclusive value={bkView} onChange={(_, v) => { if (v) setBkView(v); }}>
          <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
          <ToggleButton value="calendar" aria-label="Expiry calendar"><CalendarMonthIcon fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary">
          {bkView === 'calendar' ? 'When each reservation expires' : `${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'deal' : 'deals'} · newest booking first`}
        </Typography>
      </Stack>

      {bkView === 'calendar' && (
        <Box sx={{ mb: 2 }}>
          <MonthCalendar
            month={bkMonth}
            onMonthChange={setBkMonth}
            items={rows.map((b) => {
              const expired = !!b.expireDate && new Date(b.expireDate) < new Date();
              return {
                id: b.id,
                date: b.expireDate ?? null,
                label: b.customerDisplay || b.customerName || b.bookingNo || 'Booking',
                sub: `${b.bookingNo ?? ''}${expired ? ' · expired' : ''}`.trim(),
                color: (expired ? 'error' : 'warning') as 'error' | 'warning',
              };
            })}
            emptyHint="No reservations expire in this month. The filters above apply here too."
          />
        </Box>
      )}

      <Paper variant="outlined" sx={{ overflowX: 'auto', borderRadius: 2 }}>
        {loading && !rows.length ? (isMobile ? <ListSkeleton rows={5} /> : (
          <Table size="small"><TableBody><TableSkeleton cols={14} /></TableBody></Table>
        )) : loadErr ? (
          <Box sx={{ px: 1.5 }}><LoadError what="bookings" error={loadErr} onRetry={load} /></Box>
        ) : isMobile ? (
          <Stack spacing={1} sx={{ p: 1.5 }}>
            {rows.length === 0 ? (
              emptyState
            ) : rows.map((b, i) => {
              const idx = STAGES.indexOf(b.status as never);
              const canAdvance = idx >= 0 && idx < STAGES.length - 1;
              return (
                <Paper key={b.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Stack direction="row" spacing={0.75} alignItems="baseline">
                      <RowNoText n={i + 1} />
                      <Typography variant="subtitle2" fontWeight={800}>{b.bookingNo}</Typography>
                    </Stack>
                    <Chip size="small" label={STAGE_LABEL[b.status] ?? b.status} sx={{ bgcolor: STAGE_COLOR[b.status] ?? '#999', color: '#fff', fontWeight: 700 }} />
                  </Stack>
                  <Stack spacing={0.3} sx={{ mt: 0.75 }}>
                    <Typography variant="caption" color="text.secondary">Booked: <Box component="span" color="text.primary">{bookedDay(b) ? formatDate(bookedDay(b)) : 'Not booked yet'}</Box>{b.bookedFrom === 'board' ? ' (moved on the Leads board)' : ''}</Typography>
                    <Typography variant="caption" color="text.secondary">Viewed: <Box component="span" color="text.primary">{b.viewedOn ? formatDate(b.viewedOn) : 'Not recorded'}</Box></Typography>
                    <Typography variant="caption" color="text.secondary">Project: <Box component="span" color="text.primary">{b.projectDisplay ?? '-'}</Box></Typography>
                    <Typography variant="caption" color="text.secondary">Agency: <Box component="span" color="text.primary">{b.agencyName ?? '-'}</Box></Typography>
                    <Typography variant="caption" color="text.secondary" component="div">Units: <Box component="span" color="text.primary">{roomsOf(b).length ? roomsOf(b).map((r) => `${roomText(r)}${r.price != null ? ` · ${fmtB(r.price)}` : ''}`).join('; ') : '-'}</Box></Typography>
                    <Typography variant="caption" color="text.secondary">Customer: {customerCell(b, 'caption')}</Typography>
                    <Typography variant="caption" color="text.secondary">Sales: {b.saleName ? <StaffName name={b.saleName} userId={b.saleId} inline variant="caption" size={16} color="text.primary" /> : <Box component="span" color="text.primary">-</Box>}</Typography>
                    <Typography variant="caption" color="text.secondary">Price: <Box component="span" color="text.primary">{fmtB(b.price ?? b.sellingPrice)}</Box>{b.priceFrom === 'units' ? ' (list price of the rooms)' : ''}</Typography>
                    <Typography variant="caption" color="text.secondary">Deposit: <Box component="span" color="text.primary">{fmtB(b.deposit)}</Box></Typography>
                    <Typography variant="caption" color="text.secondary">Expire: <Box component="span" color={b.expireDate && new Date(b.expireDate) < new Date() ? 'error.main' : 'text.primary'}>{b.expireDate ? formatDate(b.expireDate) : '-'}{b.expireDate && new Date(b.expireDate) < new Date() ? ' ⚠ Expired' : ''}</Box></Typography>
                  </Stack>
                  {manage && (
                    <Stack direction="row" spacing={0.5} sx={{ mt: 1 }}>
                      <Tooltip title="Edit / add deposit"><IconButton size="small" aria-label="Edit / add deposit" onClick={() => openEdit(b)}><Edit fontSize="small" /></IconButton></Tooltip>
                      {idx > 0 && b.status !== 'cancelled' && (
                        <Tooltip title={`Back to ${STAGE_LABEL[STAGES[idx - 1]]}`}>
                          <IconButton size="small" aria-label={`Back to ${STAGE_LABEL[STAGES[idx - 1]]}`} onClick={() => revert(b.id)}><ArrowBack fontSize="small" /></IconButton>
                        </Tooltip>
                      )}
                      {canAdvance && (
                        <Tooltip title={`Advance to ${STAGE_LABEL[STAGES[idx + 1]]}`}>
                          <IconButton size="small" color="primary" aria-label={`Advance to ${STAGE_LABEL[STAGES[idx + 1]]}`} onClick={() => advance(b.id)}><ArrowForward fontSize="small" /></IconButton>
                        </Tooltip>
                      )}
                      {b.status !== 'completed' && b.status !== 'cancelled' && (
                        <Tooltip title="Cancel booking"><IconButton size="small" color="error" aria-label={`Cancel booking ${b.bookingNo}`} onClick={() => { setCancelReason(''); setCancelErr(''); setCancelFor(b); }}><Cancel fontSize="small" /></IconButton></Tooltip>
                      )}
                    </Stack>
                  )}
                </Paper>
              );
            })}
          </Stack>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <RowNoHead />
                {['Booking No.', 'Booked', 'Viewed', 'Project', 'Agency', 'Agent', 'Units', 'Customer', 'Sales', 'Price', 'Deposit', 'Status', 'Expire', ...(manage ? [''] : [])].map((h) => <TableCell key={h}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={manage ? 15 : 14} sx={{ p: 0 }}>{emptyState}</TableCell></TableRow>
              ) : rows.map((b, i) => {
                const idx = STAGES.indexOf(b.status as never);
                const canAdvance = idx >= 0 && idx < STAGES.length - 1;
                return (
                  <TableRow key={b.id} hover>
                    <RowNoCell n={i + 1} />
                    <TableCell sx={{ fontWeight: 700 }}>{b.bookingNo}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {bookedDay(b) ? formatDate(bookedDay(b)) : <Typography variant="caption" color="text.disabled">Not booked yet</Typography>}
                      {b.bookedFrom === 'board' && <Typography variant="caption" color="text.secondary" display="block">On the Leads board</Typography>}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {b.viewedOn ? formatDate(b.viewedOn) : <Typography variant="caption" color="text.disabled">Not recorded</Typography>}
                    </TableCell>
                    <TableCell>{b.projectDisplay ?? '-'}</TableCell>
                    <TableCell sx={{ maxWidth: 160 }}>
                      {b.agencyName && (b as any).agencyId ? (
                        <Typography variant="body2" noWrap onClick={() => setCardFor((b as any).agencyId)}
                          sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{b.agencyName}</Typography>
                      ) : <Typography variant="body2" noWrap>{b.agencyName ?? '-'}</Typography>}
                    </TableCell>
                    <TableCell><Typography variant="body2" noWrap>{b.agentName ? `👤 ${b.agentName}` : '-'}</Typography></TableCell>
                    <TableCell>{roomsCell(b)}</TableCell>
                    <TableCell>{customerCell(b)}</TableCell>
                    <TableCell>{b.saleName ? <StaffName name={b.saleName} userId={b.saleId} /> : '-'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{priceCell(b)}</TableCell>
                    <TableCell>{fmtB(b.deposit)}</TableCell>
                    <TableCell><Chip size="small" label={STAGE_LABEL[b.status] ?? b.status} sx={{ bgcolor: STAGE_COLOR[b.status] ?? '#999', color: '#fff', fontWeight: 700 }} /></TableCell>
                    <TableCell><Typography variant="caption" color={b.expireDate && new Date(b.expireDate) < new Date() ? 'error.main' : 'text.secondary'}>{b.expireDate ? formatDate(b.expireDate) : '-'}{b.expireDate && new Date(b.expireDate) < new Date() ? ' ⚠ Expired' : ''}</Typography></TableCell>
                    {manage && <TableCell>
                      <Stack direction="row" spacing={0.3}>
                        <Tooltip title="Edit / add deposit"><IconButton size="small" aria-label="Edit / add deposit" onClick={() => openEdit(b)}><Edit fontSize="small" /></IconButton></Tooltip>
                        {idx > 0 && b.status !== 'cancelled' && (
                          <Tooltip title={`Back to ${STAGE_LABEL[STAGES[idx - 1]]}`}>
                            <IconButton size="small" aria-label={`Back to ${STAGE_LABEL[STAGES[idx - 1]]}`} onClick={() => revert(b.id)}><ArrowBack fontSize="small" /></IconButton>
                          </Tooltip>
                        )}
                        {canAdvance && (
                          <Tooltip title={`Advance to ${STAGE_LABEL[STAGES[idx + 1]]}`}>
                            <IconButton size="small" color="primary" aria-label={`Advance to ${STAGE_LABEL[STAGES[idx + 1]]}`} onClick={() => advance(b.id)}><ArrowForward fontSize="small" /></IconButton>
                          </Tooltip>
                        )}
                        {b.status !== 'completed' && b.status !== 'cancelled' && (
                          <Tooltip title="Cancel booking"><IconButton size="small" color="error" aria-label={`Cancel booking ${b.bookingNo}`} onClick={() => { setCancelReason(''); setCancelErr(''); setCancelFor(b); }}><Cancel fontSize="small" /></IconButton></Tooltip>
                        )}
                      </Stack>
                    </TableCell>}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Paper>

      {/* create dialog */}
      <Dialog open={open} onClose={guard(closeForm)} fullWidth maxWidth="md">
        <DialogTitle>{editId ? 'Edit Booking' : 'New Booking'}</DialogTitle>
        <DialogContent dividers>
          {showRestore && (
            <Alert severity="info" sx={{ mb: 2 }}
              action={<>
                <Button color="inherit" size="small" onClick={() => {
                  if (draft.saved) {
                    setForm(draft.saved);
                    // The draft kept the unit, not the picker's project; without this the unit
                    // was held by the form and shown nowhere.
                    if (draft.saved.unitId && draft.saved.projectName) setUnitProject(draft.saved.projectName);
                  }
                  setDraftHandled(true);
                }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved draft from before.
            </Alert>
          )}
          {formErr && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setFormErr('')}>{formErr}</Alert>}
          <Grid container spacing={2} sx={{ mt: 0 }}>
            {/* Pick an available unit from master → auto-fill */}
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 2 }}>
                <Typography variant="caption" fontWeight={700} color="primary">Select an available unit from the system (auto-fill)</Typography>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} mt={0.5}>
                  <TextField select size="small" label="Project (unit)" value={unitProject} onChange={(e) => setUnitProject(e.target.value)} sx={{ minWidth: 200 }}>
                    <MenuItem value="">—</MenuItem>
                    {unitProjects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
                  </TextField>
                  <Autocomplete size="small" sx={{ flex: 1, minWidth: 220 }} options={availUnits} disabled={!unitProject}
                    value={availUnits.find((u) => u.id === form.unitId) ?? null} isOptionEqualToValue={(a, b) => a.id === b.id}
                    getOptionLabel={(u) => `${u.room}${u.roomType ? ' · ' + u.roomType : ''}${u.size ? ' · ' + u.size + 'sqm' : ''}${u.priceFQ != null ? ' · ' + formatMoney(u.priceFQ) : ''}`}
                    onChange={(_, v) => pickUnit(v)}
                    renderInput={(p) => <TextField {...p} label={`Available units (${availUnits.length})`} />} />
                </Stack>
                {hiddenUnit && (
                  <Alert severity="warning" sx={{ mt: 1 }}
                    action={<Button color="inherit" size="small" onClick={() => setForm((f) => ({ ...f, unitId: '', unit: '' }))}>Clear it</Button>}>
                    {hiddenUnit}
                  </Alert>
                )}
              </Paper>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Project (Project master)" required={!editId && !form.unitId} {...fe('projectId')} value={form.projectId}
                onChange={(e) => setForm((f) => ({ ...f, projectId: e.target.value }))}>
                <MenuItem value="">—</MenuItem>
                {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                <MenuItem value="__other__">Other (enter manually)…</MenuItem>
              </TextField>
            </Grid>
            {form.projectId === '__other__' && (
              <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Project Name (Other)" required {...fe('projectName')} value={form.projectName} onChange={(e) => setForm((f) => ({ ...f, projectName: e.target.value }))} /></Grid>
            )}
            <Grid item xs={12} sm={6}>
              <Autocomplete size="small" options={agencyOpts} getOptionLabel={(o) => `${o.name} (${o.code})`}
                onInputChange={(_, v) => searchAgency(v)}
                onChange={(_, v) => setForm((f) => ({ ...f, agencyId: v?.id ?? '', agencyName: v?.name ?? '' }))}
                renderInput={(p) => <TextField {...p} label="Agency (type to search)" />} />
            </Grid>
            {(['building', 'floor', 'unit', 'roomType'] as const).map((k) => (
              <Grid item xs={6} sm={3} key={k}><TextField size="small" fullWidth label={{ building: 'Building', floor: 'Floor', unit: 'Unit', roomType: 'Room Type' }[k]} required={k === 'unit' && !editId} {...fe(k)} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} /></Grid>
            ))}
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="number" label="Selling Price" inputProps={{ min: 0 }} {...fe('sellingPrice')} value={form.sellingPrice} onChange={(e) => setForm((f) => ({ ...f, sellingPrice: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="number" label="Discount" inputProps={{ min: 0 }} {...fe('discount')} value={form.discount} onChange={(e) => setForm((f) => ({ ...f, discount: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Promotion" value={form.promotion} onChange={(e) => setForm((f) => ({ ...f, promotion: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Customer Name" required={!editId} {...fe('customerName')} value={form.customerName} onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Agent (referring agent)" value={form.agentName} onChange={(e) => setForm((f) => ({ ...f, agentName: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}>
              <TextField select size="small" fullWidth label="Sales" value={form.saleId} onChange={(e) => setForm((f) => ({ ...f, saleId: e.target.value }))}>
                <MenuItem value="">—</MenuItem>
                {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="number" label="Booking Fee" inputProps={{ min: 0 }} {...fe('bookingFee')} value={form.bookingFee} onChange={(e) => setForm((f) => ({ ...f, bookingFee: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="number" label="Deposit" inputProps={{ min: 0 }} {...fe('deposit')} value={form.deposit} onChange={(e) => setForm((f) => ({ ...f, deposit: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField size="small" fullWidth label="Payment Method" value={form.paymentMethod} onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="date" label="Booking Date" InputLabelProps={{ shrink: true }} value={form.bookingDate} onChange={(e) => setForm((f) => ({ ...f, bookingDate: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="date" label="Expire Date" InputLabelProps={{ shrink: true }} {...fe('expireDate')} value={form.expireDate} onChange={(e) => setForm((f) => ({ ...f, expireDate: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField size="small" fullWidth type="date" label="Viewing Date" InputLabelProps={{ shrink: true }} helperText="The day the customer viewed the room" value={form.viewingDate} onChange={(e) => setForm((f) => ({ ...f, viewingDate: e.target.value }))} /></Grid>
            <Grid item xs={12}><TextField size="small" fullWidth multiline minRows={2} label="Notes" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} /></Grid>
            {/*
              Documents on the deal (owner, 2026-10-02 — stage 2). Management asked for a copy of the
              reservation form and the contract, which until now could only be a link typed into a
              field. Files go to private storage and are read back through the server, so a document
              here is reachable only by this deal's sale, its closer, its creator and management.
              Papers identifying the customer are the owner's call, not ours: this box takes whatever
              is put in it, and who may keep what, for how long, is a decision for him and the
              company's PDPA position — it is raised in the handover, not settled here.
            */}
            <Grid item xs={12}>
              {editId ? (
                <Attachments entity="booking" id={editId}
                  label="Documents — reservation form, contract, customer papers" dense />
              ) : (
                <Typography variant="caption" color="text.disabled">
                  Save the booking first, then reopen it to attach the reservation form and the contract.
                </Typography>
              )}
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(closeForm)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={create} disabled={saving} startIcon={saving ? <CircularProgress size={16} /> : undefined}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* cancel dialog */}
      <Dialog open={!!cancelFor} onClose={() => setCancelFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>Cancel Booking {cancelFor?.bookingNo}</DialogTitle>
        <DialogContent>
          {cancelErr && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setCancelErr('')}>{cancelErr}</Alert>}
          <TextField size="small" fullWidth label="Reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelFor(null)}>Close</Button>
          <Button variant="contained" color="error" onClick={doCancel} disabled={cancelling}>Confirm Cancel</Button>
        </DialogActions>
      </Dialog>

      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} />
    </Box>
  );
}
