import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import CloudSyncRoundedIcon from '@mui/icons-material/CloudSyncRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import ImageNotSupportedRoundedIcon from '@mui/icons-material/ImageNotSupportedRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import SmsRoundedIcon from '@mui/icons-material/SmsRounded';
import TipsAndUpdatesRoundedIcon from '@mui/icons-material/TipsAndUpdatesRounded';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis,
} from 'recharts';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { PRESETS, presetRange } from '../../components/dateRangePresets';
import { motionProps } from '../../components/ui/chartMotion';
import { formatDate } from '../../utils/format';
import type { Channel } from '../../utils/inbox';
import { ChannelIcon } from './inbox/ChannelAvatar';
import { dayLabel, leadsLink, originLabel, presetOf } from './onlineLeads';
import NameTick from '../../components/NameTick';
import { ExportOnly } from '../../auth/exportAccess';

/**
 * The Online Pipeline's Summary report (owner, 2026-12-10). The figures and their definitions come from
 * the server (api/src/online-sale/online-summary.rules.ts); this page draws them, says what each one
 * counts, and opens the records behind a number: Online Leads for leads (same dates, seller and source),
 * the report's own list for appointments, deals and leads without an entry or an appointment.
 */

type Group = 'day' | 'week' | 'month';
type ApptKind = 'viewing' | 'sales' | 'other';
type ApptState = 'held' | 'open' | 'no_show' | 'cancelled';
interface ApptFigures { booked: number; held: number; open: number; noShow: number; cancelled: number }
interface Report {
  from: string; to: string; days: number; group: Group; buckets: string[];
  scope: { management: boolean; seller: { id: string; name: string } | null; own: boolean };
  capped: boolean; leadCap: number; incomplete: boolean; missing: string[];
  leads: {
    total: number; messages: number; withSeller: number; appointment: number; won: number;
    bySource: { key: string; leads: number; messages: number; withSeller: number; entered: number; appointment: number; won: number }[];
    byBucket: { bucket: string; leads: number; messages: number; bySource: Record<string, number> }[];
  };
  firstEntry: {
    leads: number; entered: number; noEntry: number; within1h: number; within24h: number; medianMinutes: number | null;
    bands: { key: string; label: string; count: number }[];
    target: { withTarget: number; answered: number; onTime: number; onTimePct: number | null; medianMinutes: number | null; waitingLate: number };
    byBucket: { bucket: string; medianMinutes: number | null; entered: number }[];
  };
  communications: {
    total: number; reached: number; customers: number; unattributed: number;
    byChannel: { key: string; count: number; reached: number }[];
    byBucket: { bucket: string; total: number; byChannel: Record<string, number> }[];
    byPerson: { key: string; name: string; count: number; reached: number; leads: number; byChannel: Record<string, number> }[];
  };
  appointments: Record<ApptKind, ApptFigures> & {
    capped: boolean; due: number; noShow: number; rental: null;
    byBucket: { bucket: string; viewing: number; sales: number; other: number; held: number }[];
  };
  deals: {
    won: { deals: number; units: number; value: number }; rentals: { deals: number; units: number; value: number }; notBought: { deals: number; units: number };
    lostReasons: { name: string; count: number }[];
    byBucket: { bucket: string; unitsWon: number; rentals: number; notBought: number }[];
  };
  projects: { interest: { name: string; count: number }[]; noInterest: number; bought: { name: string; count: number }[] };
  ads: null | {
    hasData: boolean; lastDate: string | null; lastSyncedAt: string | null; spend: number; impressions: number; clicks: number; metaLeads: number;
    leads: number; appointments: number; costPerLead: number | null; costPerAppointment: number | null;
    byBucket: { bucket: string; spend: number }[];
    campaigns: { campaignId: string; name: string; account: string; spend: number; impressions: number; clicks: number; metaLeads: number; leads: number; appointments: number; costPerLead: number | null; costPerAppointment: number | null }[];
    ads: { adId: string; ad: string; campaign: string; account: string; spend: number; impressions: number; clicks: number; metaLeads: number; leads: number; appointments: number; title: string | null; thumbnailUrl: string | null; status: string | null }[];
  };
  sellers: {
    key: string; employeeId: string | null; name: string; leads: number; entered: number; within1h: number; medianFirstEntryMinutes: number | null;
    noAppointment: number; withAppointment: number; communications: number; reached: number; customersContacted: number;
    viewings: number; salesAppointments: number; held: number; unitsWon: number; rentals: number; notBought: number;
  }[];
  noAppointment: { leads: number; reasons: { reason: string; source: string; count: number }[] };
  suggestions: { key: string; text: string; figure: string }[];
  lists: {
    cap: number;
    appointments: { id: string; apptNo: string; day: string; customer: string | null; leadId: string | null; kind: ApptKind; state: ApptState; seller: string | null; reason: string | null }[];
    deals: { id: string; bookingNo: string; day: string; customer: string; leadId: string | null; project: string; unit: string | null; units: number; rental: boolean; won: boolean; value: number; reason: string | null; seller: string | null }[];
    noAppointment: { id: string; name: string; origin: string; seller: string | null; reason: string; source: string }[];
    noEntry: { id: string; name: string; origin: string; seller: string | null; arrived: string }[];
  };
}
interface Seller { id: string; name: string; position: string }

const PRINT_CLASS = 'online-summary-report';
/**
 * Printing the dialog, not the board behind it: the app is taken out of the flow (as DealPrintSheet
 * does) and the full-screen dialog, a sibling of #root, prints as an ordinary long page.
 */
const PRINT_STYLE = `
@media print {
  @page { size: A4 landscape; margin: 8mm; }
  html, body { overflow: visible !important; height: auto !important; background: #fff !important; }
  #root { display: none !important; }
  .${PRINT_CLASS}, .${PRINT_CLASS} .MuiDialog-container { position: static !important; height: auto !important; display: block !important; }
  .${PRINT_CLASS} .MuiDialog-paper { position: static !important; overflow: visible !important; max-height: none !important; height: auto !important; box-shadow: none !important; margin: 0 !important; }
  .${PRINT_CLASS} .MuiDialogContent-root { overflow: visible !important; }
  .${PRINT_CLASS} .MuiBackdrop-root, .no-print { display: none !important; }
  .report-section { break-inside: avoid; page-break-inside: avoid; }
}
`;

const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-US'));
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const thb = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `฿${Math.round(v).toLocaleString('en-US')}`);
const howLong = (min: number | null | undefined): string => {
  if (min === null || min === undefined) return '—';
  if (min < 60) return `${min} min`;
  if (min < 2880) { const h = Math.floor(min / 60); const m = min % 60; return m ? `${h} h ${m} min` : `${h} h`; }
  return `${Math.round(min / 1440)} days`;
};

/** A bar's name: "10 Dec", "Week of 7 Dec", "Dec 2026". */
function bucketLabel(b: string, group: Group): string {
  if (group === 'month') return formatDate(`${b}-01T00:00:00Z`, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const d = formatDate(`${b}T00:00:00Z`, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return group === 'week' ? `Week of ${d}` : d;
}

const CHANNEL_LABEL: Record<string, string> = {
  call: 'Phone call', meeting: 'Meeting or visit', whatsapp: 'WhatsApp', line: 'LINE', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok',
  telegram: 'Telegram', webchat: 'Website chat', respondio: 'respond.io', email: 'Email', sms: 'SMS', social: 'Social (network not named)', other: 'Other',
};
const CHANNEL_COLOUR: Record<string, string> = {
  call: '#2563EB', meeting: '#7C3AED', whatsapp: '#128C4A', line: '#05A647', facebook: '#1877F2', instagram: '#C13584', tiktok: '#EE1D52',
  telegram: '#1E88C9', webchat: '#4F46E5', respondio: '#0EA5E9', email: '#64748B', sms: '#F59E0B', social: '#A855F7', other: '#94A3B8',
};
const INBOX_CHANNELS: Channel[] = ['whatsapp', 'facebook', 'instagram', 'line', 'tiktok', 'telegram', 'webchat', 'email'];
function ChannelMark({ ch }: { ch: string }) {
  if ((INBOX_CHANNELS as string[]).includes(ch)) return <ChannelIcon channel={ch as Channel} size={18} />;
  const Icon = ch === 'call' ? PhoneRoundedIcon : ch === 'meeting' ? GroupsRoundedIcon : SmsRoundedIcon;
  return <Icon sx={{ fontSize: 18, color: CHANNEL_COLOUR[ch] ?? '#94A3B8' }} />;
}

/** The mark of a lead source: the channel's own icon, or what the system that brought it is. */
const ORIGIN_CHANNEL: Record<string, Channel> = { fb_lead_ads: 'facebook', fb_message: 'facebook', ig_lead_ads: 'instagram', ig_message: 'instagram', whatsapp: 'whatsapp', respondio: 'webchat' };
const ORIGIN_COLOUR: Record<string, string> = {
  zoho: '#E42527', fb_lead_ads: '#1877F2', ig_lead_ads: '#C13584', whatsapp: '#128C4A', fb_message: '#60A5FA', ig_message: '#F472B6',
  respondio: '#0EA5E9', venio: '#F59E0B', excel: '#16A34A', mango: '#EAB308', created: '#64748B',
};
function OriginMark({ origin }: { origin: string }) {
  const ch = ORIGIN_CHANNEL[origin];
  if (ch) return <ChannelIcon channel={ch} size={18} />;
  const Icon = origin === 'created' ? EditNoteRoundedIcon : origin === 'zoho' ? CloudSyncRoundedIcon : UploadFileRoundedIcon;
  return <Icon sx={{ fontSize: 18, color: ORIGIN_COLOUR[origin] ?? '#64748B' }} />;
}

/** One section of the report, with what it counts written under its title. */
function Section({ title, about, children, action }: { title: string; about?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <Paper variant="outlined" className="report-section" sx={{ p: 2, mb: 2, borderRadius: 2 }}>
      <Stack direction="row" alignItems="center" gap={1} mb={about ? 0.25 : 1}>
        <Typography variant="h6" fontWeight={800} sx={{ flex: 1 }}>{title}</Typography>
        {action}
      </Stack>
      {about && <Typography variant="body2" color="text.secondary" mb={1.5} maxWidth="110ch">{about}</Typography>}
      {children}
    </Paper>
  );
}

/** One number. It opens the records behind it: a page (`to`) or the report's own list (`onOpen`). */
function Figure({ label, value, sub, to, onOpen, tone }: { label: string; value: string; sub?: string; to?: string; onOpen?: () => void; tone?: 'muted' }) {
  const clickable = !!to || !!onOpen;
  const body = (
    <Paper variant="outlined" sx={{ p: 1.5, height: '100%', borderRadius: 2, bgcolor: tone === 'muted' ? 'action.hover' : undefined, '&:hover': clickable ? { borderColor: 'primary.main' } : undefined }}>
      <Typography variant="h5" fontWeight={800} color={tone === 'muted' ? 'text.secondary' : undefined}>{value}</Typography>
      <Typography variant="body2" fontWeight={700}>{label}</Typography>
      {sub && <Typography variant="caption" color="text.secondary" component="div">{sub}</Typography>}
    </Paper>
  );
  if (to) return <Box component={RouterLink} to={to} target="_blank" sx={{ textDecoration: 'none', color: 'inherit', display: 'block', height: '100%' }}>{body}</Box>;
  if (onOpen) return <Box component="button" type="button" onClick={onOpen} sx={{ all: 'unset', cursor: 'pointer', display: 'block', height: '100%', width: '100%' }}>{body}</Box>;
  return body;
}

function NumberRow({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(auto-fill, minmax(170px, 1fr))' }, gap: 1.25, mb: 2 }}>{children}</Box>;
}

/** A number in a table that opens its list. */
function Opens({ value, to, onOpen }: { value: number; to?: string; onOpen?: () => void }) {
  if (!value) return <>{n(value)}</>;
  if (to) return <Link component={RouterLink} to={to} target="_blank" underline="hover">{n(value)}</Link>;
  if (onOpen) return <Link component="button" type="button" onClick={onOpen} underline="hover" sx={{ verticalAlign: 'baseline' }}>{n(value)}</Link>;
  return <>{n(value)}</>;
}

/** A thumbnail Meta may have expired: the ad's name stays, the picture says it is gone. */
function AdPicture({ url, alt }: { url: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <Box sx={{ width: '100%', aspectRatio: '1 / 1', display: 'grid', placeItems: 'center', bgcolor: 'action.hover', borderRadius: 1.5, color: 'text.disabled' }}>
        <Stack alignItems="center"><ImageNotSupportedRoundedIcon /><Typography variant="caption">{url ? 'Picture expired' : 'No picture'}</Typography></Stack>
      </Box>
    );
  }
  return <Box component="img" src={url} alt={alt} referrerPolicy="no-referrer" onError={() => setBroken(true)} sx={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 1.5, display: 'block' }} />;
}

type ListAsk =
  | { kind: 'appointments'; title: string; keep: (r: Report['lists']['appointments'][number]) => boolean }
  | { kind: 'deals'; title: string; keep: (r: Report['lists']['deals'][number]) => boolean }
  | { kind: 'noAppointment'; title: string; keep: (r: Report['lists']['noAppointment'][number]) => boolean }
  | { kind: 'noEntry'; title: string };

const STATE_LABEL: Record<ApptState, string> = { held: 'Held', open: 'Booked', no_show: 'No-show', cancelled: 'Cancelled' };
const KIND_LABEL: Record<ApptKind, string> = { viewing: 'Viewing', sales: 'Sales appointment', other: 'Other appointment' };

/** The records behind a number, from the report's own read; every row opens its record in a new tab. */
function RecordList({ ask, lists, onClose }: { ask: ListAsk; lists: Report['lists']; onClose: () => void }) {
  const open = (to: string, label: ReactNode) => <Link component={RouterLink} to={to} target="_blank" underline="hover">{label}</Link>;
  let head: string[] = [];
  let rows: ReactNode[][] = [];
  let all = 0;
  if (ask.kind === 'appointments') {
    const r = lists.appointments.filter(ask.keep);
    all = lists.appointments.length;
    head = ['Date', 'Appointment', 'Customer', 'Kind', 'Status', 'Seller', 'Cancel reason'];
    rows = r.map((a) => [dayLabel(a.day), open(`/appointments?appointment=${a.id}`, a.apptNo), a.leadId ? open(`/customers/${a.leadId}`, a.customer ?? '—') : a.customer ?? '—', KIND_LABEL[a.kind], STATE_LABEL[a.state], a.seller ?? '—', a.reason ?? '']);
  } else if (ask.kind === 'deals') {
    const r = lists.deals.filter(ask.keep);
    all = lists.deals.length;
    head = ['Moved on', 'Deal', 'Customer', 'Project', 'Unit', 'Units', 'Seller', 'Reason'];
    rows = r.map((d) => [dayLabel(d.day), open(`/online-sale/pipeline?open=${d.id}`, d.bookingNo), d.leadId ? open(`/customers/${d.leadId}`, d.customer) : d.customer, d.project, d.unit ?? '—', n(d.units), d.seller ?? '—', d.reason ?? '']);
  } else if (ask.kind === 'noAppointment') {
    const r = lists.noAppointment.filter(ask.keep);
    all = lists.noAppointment.length;
    head = ['Lead', 'Came from', 'Seller', 'Reason'];
    rows = r.map((l) => [open(`/customers/${l.id}`, l.name), originLabel(l.origin), l.seller ?? 'No seller', l.reason]);
  } else {
    all = lists.noEntry.length;
    head = ['Lead', 'Came from', 'Arrived', 'Seller'];
    rows = lists.noEntry.map((l) => [open(`/customers/${l.id}`, l.name), originLabel(l.origin), formatDate(l.arrived, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }), l.seller ?? 'No seller']);
  }
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {ask.title} <Typography component="span" color="text.secondary">({n(rows.length)})</Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {all >= lists.cap && <Alert severity="info" sx={{ mb: 1 }}>The report carries the first {n(lists.cap)} records of this kind. Choose a shorter period or one seller to see them all.</Alert>}
        {!rows.length ? <Typography color="text.secondary">Nothing here.</Typography> : (
          <Table size="small" stickyHeader>
            <TableHead><TableRow>{head.map((h) => <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>{rows.map((r, i) => <TableRow key={i} hover>{r.map((c, j) => <TableCell key={j}>{c}</TableCell>)}</TableRow>)}</TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}

function HBars({ rows, colour, unit }: { rows: { name: string; count: number }[]; colour: string; unit: string }) {
  if (!rows.length) return <Typography variant="body2" color="text.secondary">Nothing recorded in this period.</Typography>;
  const top = rows.slice(0, 10);
  return (
    <Box sx={{ height: Math.max(120, top.length * 30 + 20) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={top} layout="vertical" margin={{ top: 0, right: 24, bottom: 0, left: 8 }}>
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
          <YAxis type="category" dataKey="name" width={150} interval={0} tick={(t) => <NameTick {...t} fontSize={11} />} />
          <RTooltip formatter={(v) => [`${n(Number(v))} ${unit}`, '']} />
          <Bar {...motionProps(0)} dataKey="count" fill={colour} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </Box>
  );
}

export default function OnlineSummaryReport({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const [range, setRange] = useState(() => presetRange('this_month'));
  const [group, setGroup] = useState<Group | ''>('');
  const [seller, setSeller] = useState('');
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [list, setList] = useState<ListAsk | null>(null);

  const load = useCallback(() => {
    let alive = true;
    setLoading(true); setError('');
    const params = Object.fromEntries(Object.entries({ from: range.from, to: range.to, group, seller }).filter(([, v]) => v));
    api.get<Report>('/online-sale/summary-report', { params })
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) { setData(null); setError(errMsg(e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [range.from, range.to, group, seller]);
  useEffect(load, [load]);
  // only management may pick a seller; the server answers anybody else with their own figures
  const management = data?.scope.management ?? false;
  useEffect(() => {
    if (!management) return;
    api.get<Seller[]>('/online-sale/sellers').then((r) => setSellers(r.data ?? [])).catch(() => setSellers([]));
  }, [management]);

  const preset = presetOf(range);
  const g = data?.group ?? 'day';
  const label = (b: string) => bucketLabel(b, g);
  const dates = data ? { from: data.from, to: data.to } : range;
  const sellerParam = data?.scope.seller?.id ?? '';
  const leadsTo = (q: Record<string, string>) => leadsLink({ view: 'all', ...dates, seller: sellerParam, ...q });

  const charts = useMemo(() => {
    if (!data) return null;
    const topSources = data.leads.bySource.filter((s) => s.leads).slice(0, 6).map((s) => s.key);
    const leadBars = data.leads.byBucket.map((b) => {
      const row: Record<string, number | string> = { bucket: b.bucket, messages: b.messages };
      let other = 0;
      for (const [k, v] of Object.entries(b.bySource)) { if (topSources.includes(k)) row[k] = v; else other += v; }
      row.otherSources = other;
      return row;
    });
    const channels = data.communications.byChannel.map((c) => c.key);
    const commBars = data.communications.byBucket.map((b) => ({ bucket: b.bucket, ...b.byChannel }));
    return { topSources, leadBars, channels, commBars };
  }, [data]);

  const a = data?.appointments;
  const openAppts = (title: string, keep: (r: Report['lists']['appointments'][number]) => boolean) => setList({ kind: 'appointments', title, keep });
  const openDeals = (title: string, keep: (r: Report['lists']['deals'][number]) => boolean) => setList({ kind: 'deals', title, keep });
  const whose = data?.scope.seller ? `${data.scope.seller.name}'s` : 'Everybody\'s';

  return (
    <Dialog open fullScreen onClose={onClose} className={PRINT_CLASS} aria-labelledby="online-summary-title">
      <style>{PRINT_STYLE}</style>
      <Box sx={{ position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider', px: { xs: 1.5, md: 3 }, py: 1.25 }}>
        <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          <InsightsRoundedIcon color="primary" />
          <Typography id="online-summary-title" variant="h5" fontWeight={800} sx={{ flex: 1, minWidth: 220 }}>
            Online Pipeline · Summary report
          </Typography>
          <Box className="no-print">
            <ExportOnly><Tooltip title="Print or save as PDF"><span><IconButton aria-label="Print" onClick={() => window.print()} disabled={!data}><PrintRoundedIcon /></IconButton></span></Tooltip></ExportOnly>
            <Tooltip title="Read again"><IconButton aria-label="Refresh" onClick={load}><RefreshRoundedIcon /></IconButton></Tooltip>
            <Tooltip title="Close"><IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton></Tooltip>
          </Box>
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {whose} figures, {dayLabel(dates.from)} to {dayLabel(dates.to)}{data ? `, by ${g}` : ''}. Bangkok days.
        </Typography>
        <Stack className="no-print" direction="row" gap={1} mt={1} flexWrap="wrap" alignItems="center">
          {PRESETS.map((p) => (
            <Chip key={p.key} size="small" label={p.label} onClick={() => setRange(presetRange(p.key))}
              color={preset === p.key ? 'primary' : 'default'} variant={preset === p.key ? 'filled' : 'outlined'} sx={{ fontWeight: 600 }} />
          ))}
          <TextField size="small" type="date" label="From" value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })}
            InputLabelProps={{ shrink: true }} inputProps={{ max: range.to || undefined }} sx={{ width: 160 }} />
          <TextField size="small" type="date" label="To" value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })}
            InputLabelProps={{ shrink: true }} inputProps={{ min: range.from || undefined }} sx={{ width: 160 }} />
          <ToggleButtonGroup size="small" exclusive value={g} onChange={(_, v) => v && setGroup(v)} aria-label="Group by">
            {(['day', 'week', 'month'] as Group[]).map((k) => <ToggleButton key={k} value={k} sx={{ px: 1.5, textTransform: 'none', fontWeight: 700 }}>{k[0].toUpperCase() + k.slice(1)}</ToggleButton>)}
          </ToggleButtonGroup>
          {management ? (
            <TextField select size="small" label="Seller" value={seller} onChange={(e) => setSeller(e.target.value)} sx={{ minWidth: 200 }}>
              <MenuItem value="">Everyone</MenuItem>
              {sellers.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
            </TextField>
          ) : data && <Chip size="small" label="Your own figures" />}
        </Stack>
        {loading && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: 0 }} />}
      </Box>

      <DialogContent sx={{ px: { xs: 1.5, md: 3 }, py: 2, bgcolor: 'background.default' }}>
        {error ? <LoadError what="the summary report" error={error} onRetry={load} /> : !data || !charts ? null : (
          <>
            {data.capped && <Alert severity="warning" sx={{ mb: 1.5 }}>Only the first {n(data.leadCap)} leads of this period are counted. Choose a shorter period.</Alert>}
            {data.incomplete && <Alert severity="warning" sx={{ mb: 1.5 }}>Could not be read just now: {data.missing.join(', ')}. Those figures are too low or missing.</Alert>}

            <NumberRow>
              <Figure label="Leads" value={n(data.leads.total)} sub="arrived in the period" to={leadsTo({})} />
              <Figure label="Message contacts" value={n(data.leads.messages)} sub="only wrote in a chat" to={leadsTo({ kind: 'message' })} />
              <Figure label="Communications" value={n(data.communications.total)} sub={`with ${n(data.communications.customers)} customers`} />
              <Figure label="Time to first entry" value={howLong(data.firstEntry.medianMinutes)} sub="median" />
              <Figure label="Viewings booked" value={n(data.appointments.viewing.booked)} onOpen={() => openAppts('Viewings booked', (r) => r.kind === 'viewing' && r.state !== 'cancelled')} />
              <Figure label="Sales appointments" value={n(data.appointments.sales.booked)} onOpen={() => openAppts('Sales appointments booked', (r) => r.kind === 'sales' && r.state !== 'cancelled')} />
              <Figure label="Units won" value={n(data.deals.won.units)} sub={`${n(data.deals.won.deals)} deals`} onOpen={() => openDeals('Deals won', (r) => r.won && !r.rental)} />
              <Figure label="Rentals" value={n(data.deals.rentals.units)} sub={`${n(data.deals.rentals.deals)} contracts`} onOpen={() => openDeals('Rentals won', (r) => r.won && r.rental)} />
              {data.ads && <Figure label="Ad spend" value={thb(data.ads.spend)} sub="Meta, company-wide" />}
            </NumberRow>

            {/* ── leads by source ─────────────────────────────────────────────────────────── */}
            <Section title="Leads by source"
              about="Online leads and message contacts that arrived in the period (by the day the customer reached out), split by the system that brought them, as Online Leads shows them. With a seller, an entry, an appointment (booked, held or no-show) and a won deal are what those same leads have now. Names and figures open Online Leads with the same dates and seller.">
              <Box sx={{ height: 240, mb: 1.5 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.leadBars} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                    <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={12} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                    <RTooltip labelFormatter={(b) => label(String(b))} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {charts.topSources.map((k, i) => <Bar key={k} {...motionProps(i)} dataKey={k} name={originLabel(k)} stackId="l" fill={ORIGIN_COLOUR[k] ?? '#64748B'} />)}
                    <Bar {...motionProps(7)} dataKey="otherSources" name="Other sources" stackId="l" fill="#CBD5E1" />
                    <Bar {...motionProps(8)} dataKey="messages" name="Message contacts" fill="#94A3B8" />
                  </BarChart>
                </ResponsiveContainer>
              </Box>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                      <TableCell>Came from</TableCell><TableCell align="right">Leads</TableCell><TableCell align="right">Message contacts</TableCell>
                      <TableCell align="right">With a seller</TableCell><TableCell align="right">Entered</TableCell><TableCell align="right">Appointment</TableCell>
                      <TableCell align="right">Won</TableCell><TableCell align="right">Lead → appointment</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.leads.bySource.map((s) => (
                      <TableRow key={s.key} hover>
                        <TableCell><Stack direction="row" gap={1} alignItems="center"><OriginMark origin={s.key} />{originLabel(s.key)}</Stack></TableCell>
                        <TableCell align="right"><Opens value={s.leads} to={leadsTo({ origin: s.key })} /></TableCell>
                        <TableCell align="right"><Opens value={s.messages} to={leadsTo({ origin: s.key, kind: 'message' })} /></TableCell>
                        <TableCell align="right">{n(s.withSeller)}</TableCell><TableCell align="right">{n(s.entered)}</TableCell>
                        <TableCell align="right">{n(s.appointment)}</TableCell><TableCell align="right">{n(s.won)}</TableCell>
                        <TableCell align="right">{pct(s.appointment, s.leads)}</TableCell>
                      </TableRow>
                    ))}
                    {!data.leads.bySource.length && <TableRow><TableCell colSpan={8}><Typography variant="body2" color="text.secondary">No online leads arrived in this period.</Typography></TableCell></TableRow>}
                    {data.leads.bySource.length > 0 && (
                      <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                        <TableCell>Total</TableCell>
                        <TableCell align="right"><Opens value={data.leads.total} to={leadsTo({})} /></TableCell>
                        <TableCell align="right"><Opens value={data.leads.messages} to={leadsTo({ kind: 'message' })} /></TableCell>
                        <TableCell align="right">{n(data.leads.withSeller)}</TableCell><TableCell align="right">{n(data.firstEntry.entered)}</TableCell>
                        <TableCell align="right">{n(data.leads.appointment)}</TableCell><TableCell align="right">{n(data.leads.won)}</TableCell>
                        <TableCell align="right">{pct(data.leads.appointment, data.leads.total)}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </Box>
            </Section>

            {/* ── communications ──────────────────────────────────────────────────────────── */}
            <Section title="Communications"
              about={<>Every contact our side made with an online customer in the period, whenever the customer arrived: calls from the Call Log (matched by the customer's number when the call has no customer) and from Zoho, Contacted entries, notes with a channel, visits and online meetings, conversation logs, WhatsApp, Facebook, Instagram and LINE answers{data.communications.byChannel.some((c) => c.key === 'respondio') ? ', respond.io answers' : ''} and deal follow-ups with the customer. <b>A chat counts once per customer, Bangkok day and channel</b>, for whoever wrote first that day; a call or a meeting counts each time. Reached leaves out calls nobody answered. A note that reached nobody is not a communication.</>}>
              <NumberRow>
                <Figure label="Communications" value={n(data.communications.total)} />
                <Figure label="Reached the customer" value={n(data.communications.reached)} sub={pct(data.communications.reached, data.communications.total)} />
                <Figure label="Customers contacted" value={n(data.communications.customers)} />
                {data.communications.unattributed > 0 && <Figure label="Recorded without a person" value={n(data.communications.unattributed)} sub="Zoho's own users and respond.io answers" tone="muted" />}
              </NumberRow>
              <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
                {data.communications.byChannel.map((c) => (
                  <Chip key={c.key} variant="outlined" icon={<ChannelMark ch={c.key} />} label={`${CHANNEL_LABEL[c.key] ?? c.key} · ${n(c.count)}`} />
                ))}
              </Stack>
              {charts.channels.length > 0 && (
                <Box sx={{ height: 240, mb: 1.5 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={charts.commBars} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                      <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={12} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                      <RTooltip labelFormatter={(b) => label(String(b))} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {charts.channels.map((k, i) => <Bar key={k} {...motionProps(i)} dataKey={k} name={CHANNEL_LABEL[k] ?? k} stackId="c" fill={CHANNEL_COLOUR[k] ?? '#94A3B8'} />)}
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              )}
              <Typography variant="subtitle2" fontWeight={800} mb={0.5}>Who communicated</Typography>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                      <TableCell>Person</TableCell><TableCell align="right">Communications</TableCell><TableCell align="right">Reached</TableCell>
                      <TableCell align="right">Customers</TableCell><TableCell>How</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.communications.byPerson.map((p) => (
                      <TableRow key={p.key} hover>
                        <TableCell>{p.name}</TableCell><TableCell align="right">{n(p.count)}</TableCell><TableCell align="right">{n(p.reached)}</TableCell>
                        <TableCell align="right">{n(p.leads)}</TableCell>
                        <TableCell>
                          <Stack direction="row" gap={1.5} flexWrap="wrap">
                            {Object.entries(p.byChannel).sort((x, y) => y[1] - x[1]).map(([ch, v]) => (
                              <Stack key={ch} direction="row" gap={0.5} alignItems="center"><ChannelMark ch={ch} /><Typography variant="body2">{n(v)}</Typography></Stack>
                            ))}
                          </Stack>
                        </TableCell>
                      </TableRow>
                    ))}
                    {!data.communications.byPerson.length && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary">No communication recorded in this period.</Typography></TableCell></TableRow>}
                  </TableBody>
                </Table>
              </Box>
            </Section>

            {/* ── time to first entry ─────────────────────────────────────────────────────── */}
            <Section title="Time to first entry"
              about="For each lead that arrived in the period: from the moment the customer reached out to the first thing anybody on our side did about them, whichever came first of the first answer the lead records and the first entry of any kind (a call, even unanswered, a chat, a note, a visit, a Call Log call). The 1-hour target figures are the Online Dashboard's, over the leads that had the target.">
              <NumberRow>
                <Figure label="Median" value={howLong(data.firstEntry.medianMinutes)} sub={`over ${n(data.firstEntry.entered)} leads with an entry`} />
                <Figure label="Within 1 hour" value={pct(data.firstEntry.within1h, data.firstEntry.entered)} sub={`${n(data.firstEntry.within1h)} leads`} />
                <Figure label="Within 24 hours" value={pct(data.firstEntry.within24h, data.firstEntry.entered)} sub={`${n(data.firstEntry.within24h)} leads`} />
                <Figure label="No entry yet" value={n(data.firstEntry.noEntry)} sub="nothing done at all" onOpen={data.firstEntry.noEntry ? () => setList({ kind: 'noEntry', title: 'Leads with no entry yet' }) : undefined} />
                <Figure label="1-hour target met" value={data.firstEntry.target.onTimePct === null ? '—' : `${data.firstEntry.target.onTimePct}%`}
                  sub={`${n(data.firstEntry.target.onTime)} of ${n(data.firstEntry.target.answered + data.firstEntry.target.waitingLate)} decided · ${n(data.firstEntry.target.waitingLate)} waiting late`} tone="muted" />
              </NumberRow>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
                <Box sx={{ height: 220 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.firstEntry.bands} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                      <XAxis dataKey="label" interval={0} height={40} tick={(t) => <NameTick {...t} side="bottom" fontSize={11} />} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                      <RTooltip formatter={(v) => [`${n(Number(v))} leads`, '']} />
                      <Bar {...motionProps(0)} dataKey="count" name="Leads" fill={theme.palette.primary.main} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
                <Box sx={{ height: 220 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.firstEntry.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                      <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={12} />
                      <YAxis tick={{ fontSize: 11 }} width={48} tickFormatter={(v: number) => howLong(v)} />
                      <RTooltip labelFormatter={(b) => label(String(b))} formatter={(v) => [howLong(typeof v === 'number' ? v : null), 'Median']} />
                      <Line {...motionProps(0)} type="monotone" dataKey="medianMinutes" name="Median" stroke={theme.palette.warning.main} strokeWidth={2} dot={false} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </Box>
              </Box>
            </Section>

            {/* ── appointments ────────────────────────────────────────────────────────────── */}
            {a && (
              <Section title="Viewings and sales appointments"
                about={<>Appointments dated in the period with an online customer (or booked as a direct online appointment without one). <b>Nothing in an appointment says viewing or sales, so this report decides: a Project Visit is a viewing; a meeting at the Marina office or an online meeting is a sales appointment</b>; an appointment from the old form, which has no meeting mode, is Other. Booked is everything not cancelled; held means the customer came.</>}>
                {a.capped && <Alert severity="info" sx={{ mb: 1 }}>Only the first 5,000 appointments of this period are counted.</Alert>}
                <Box sx={{ overflowX: 'auto', mb: 1.5 }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                        <TableCell /><TableCell align="right">Booked</TableCell><TableCell align="right">Held</TableCell><TableCell align="right">Still to come or not marked</TableCell>
                        <TableCell align="right">No-show</TableCell><TableCell align="right">Cancelled</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(['viewing', 'sales', 'other'] as ApptKind[]).map((k) => (
                        <TableRow key={k} hover>
                          <TableCell sx={{ fontWeight: 700 }}>{k === 'viewing' ? 'Viewings' : k === 'sales' ? 'Sales appointments' : 'Other appointments'}</TableCell>
                          <TableCell align="right"><Opens value={a[k].booked} onOpen={() => openAppts(`${KIND_LABEL[k]}: booked`, (r) => r.kind === k && r.state !== 'cancelled')} /></TableCell>
                          <TableCell align="right"><Opens value={a[k].held} onOpen={() => openAppts(`${KIND_LABEL[k]}: held`, (r) => r.kind === k && r.state === 'held')} /></TableCell>
                          <TableCell align="right"><Opens value={a[k].open} onOpen={() => openAppts(`${KIND_LABEL[k]}: still to come or not marked`, (r) => r.kind === k && r.state === 'open')} /></TableCell>
                          <TableCell align="right"><Opens value={a[k].noShow} onOpen={() => openAppts(`${KIND_LABEL[k]}: no-show`, (r) => r.kind === k && r.state === 'no_show')} /></TableCell>
                          <TableCell align="right"><Opens value={a[k].cancelled} onOpen={() => openAppts(`${KIND_LABEL[k]}: cancelled`, (r) => r.kind === k && r.state === 'cancelled')} /></TableCell>
                        </TableRow>
                      ))}
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700 }}>Rental appointments</TableCell>
                        <TableCell colSpan={5}><Typography variant="body2" color="text.secondary">Not recorded. An appointment has no field that says it is about renting, so they cannot be told apart from the others.</Typography></TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Box>
                <Box sx={{ height: 240 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={a.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                      <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={12} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                      <RTooltip labelFormatter={(b) => label(String(b))} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar {...motionProps(0)} dataKey="viewing" name="Viewings" fill="#0EA5E9" />
                      <Bar {...motionProps(1)} dataKey="sales" name="Sales appointments" fill="#7C3AED" />
                      <Bar {...motionProps(2)} dataKey="other" name="Other" fill="#CBD5E1" />
                      <Bar {...motionProps(3)} dataKey="held" name="Held (all kinds)" fill="#16A34A" />
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              </Section>
            )}

            {/* ── deals ───────────────────────────────────────────────────────────────────── */}
            <Section title="Units won, not bought and rented"
              about="Deals on the Online Pipeline that moved to a won or a lost stage in the period and are still there, as the Manager Report counts deal moves. A rental contract is counted apart from sales and never added to them. Not bought is a deal that moved to a lost stage; its reason is the deal's lost reason, else the reason given when it moved, else its objection.">
              <NumberRow>
                <Figure label="Units won" value={n(data.deals.won.units)} sub={`${n(data.deals.won.deals)} deals · ${thb(data.deals.won.value)}`} onOpen={() => openDeals('Deals won', (r) => r.won && !r.rental)} />
                <Figure label="Rentals" value={n(data.deals.rentals.units)} sub={`${n(data.deals.rentals.deals)} contracts · ${thb(data.deals.rentals.value)} rent`} onOpen={() => openDeals('Rentals', (r) => r.won && r.rental)} />
                <Figure label="Not bought" value={n(data.deals.notBought.units)} sub={`${n(data.deals.notBought.deals)} deals lost`} onOpen={() => openDeals('Not bought', (r) => !r.won)} />
                <Figure label="Rental appointments" value="Not recorded" sub="no field says an appointment is about renting" tone="muted" />
              </NumberRow>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '3fr 2fr' }, gap: 2 }}>
                <Box sx={{ height: 240 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.deals.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                      <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={12} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                      <RTooltip labelFormatter={(b) => label(String(b))} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar {...motionProps(0)} dataKey="unitsWon" name="Units won" fill="#16A34A" />
                      <Bar {...motionProps(1)} dataKey="rentals" name="Rented units" fill="#0EA5E9" />
                      <Bar {...motionProps(2)} dataKey="notBought" name="Not bought" fill="#DC2626" />
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
                <Box>
                  <Typography variant="subtitle2" fontWeight={800} mb={0.5}>Why not bought</Typography>
                  <HBars rows={data.deals.lostReasons} colour="#DC2626" unit="deals" />
                </Box>
              </Box>
            </Section>

            {/* ── projects ────────────────────────────────────────────────────────────────── */}
            <Section title="Projects"
              about={`Interest: the projects the leads that arrived in the period are interested in (their own list, else the qualification's project, else Zoho's), a lead counted once per project; ${n(data.projects.noInterest)} leads name none. Bought: units won in the period by project (rentals not included).`}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
                <Box><Typography variant="subtitle2" fontWeight={800} mb={0.5}>Project interest</Typography><HBars rows={data.projects.interest} colour="#6366F1" unit="leads" /></Box>
                <Box><Typography variant="subtitle2" fontWeight={800} mb={0.5}>Project bought</Typography><HBars rows={data.projects.bought} colour="#16A34A" unit="units" /></Box>
              </Box>
            </Section>

            {/* ── ads ─────────────────────────────────────────────────────────────────────── */}
            {data.ads ? (
              <Section title="Ad spend"
                about={<>Meta's figures for the whole company, whichever seller is chosen: spend by Meta's own day, per campaign and per ad. Leads and appointments are Agency Care's: only Lead Ads leads carry their campaign, so a campaign's leads are the Lead Ads leads that arrived through it in the period, and its appointments those of them with an appointment that was not cancelled. {data.ads.lastDate ? `Read from Meta up to ${dayLabel(data.ads.lastDate)}.` : ''}</>}>
                {!data.ads.hasData ? <Typography variant="body2" color="text.secondary">No ad figures for this period.</Typography> : (
                  <>
                    <NumberRow>
                      <Figure label="Spend" value={thb(data.ads.spend)} />
                      <Figure label="Leads (Meta)" value={n(data.ads.metaLeads)} sub="Meta's own count" />
                      <Figure label="Lead Ads leads here" value={n(data.ads.leads)} sub={`${thb(data.ads.costPerLead)} each`} />
                      <Figure label="With an appointment" value={n(data.ads.appointments)} sub={`${thb(data.ads.costPerAppointment)} each`} />
                      <Figure label="Clicks" value={n(data.ads.clicks)} sub={`${n(data.ads.impressions)} impressions`} />
                    </NumberRow>
                    <Box sx={{ height: 220, mb: 1.5 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.ads.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                          <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={12} />
                          <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v: number) => thb(v)} />
                          <RTooltip labelFormatter={(b) => label(String(b))} formatter={(v) => [thb(Number(v)), 'Spend']} />
                          <Bar {...motionProps(0)} dataKey="spend" name="Spend" fill="#1877F2" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </Box>
                    <Typography variant="subtitle2" fontWeight={800} mb={0.5}>Per campaign</Typography>
                    <Box sx={{ overflowX: 'auto', mb: 2 }}>
                      <Table size="small">
                        <TableHead>
                          <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                            <TableCell>Campaign</TableCell><TableCell>Account</TableCell><TableCell align="right">Spend</TableCell><TableCell align="right">Leads (Meta)</TableCell>
                            <TableCell align="right">Leads here</TableCell><TableCell align="right">Appointments</TableCell><TableCell align="right">Per lead</TableCell><TableCell align="right">Per appointment</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {data.ads.campaigns.map((c) => (
                            <TableRow key={c.campaignId} hover>
                              <TableCell>{c.name}</TableCell><TableCell>{c.account}</TableCell><TableCell align="right">{thb(c.spend)}</TableCell>
                              <TableCell align="right">{n(c.metaLeads)}</TableCell><TableCell align="right">{n(c.leads)}</TableCell><TableCell align="right">{n(c.appointments)}</TableCell>
                              <TableCell align="right">{thb(c.costPerLead)}</TableCell><TableCell align="right">{thb(c.costPerAppointment)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Box>
                    <Typography variant="subtitle2" fontWeight={800} mb={1}>The ads that spent most</Typography>
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(6, 1fr)' }, gap: 1.5 }}>
                      {data.ads.ads.map((ad) => (
                        <Paper key={ad.adId} variant="outlined" sx={{ p: 1, borderRadius: 2, breakInside: 'avoid' }}>
                          <AdPicture url={ad.thumbnailUrl} alt={ad.title || ad.ad} />
                          <Typography variant="body2" fontWeight={700} mt={0.75} noWrap title={ad.ad}>{ad.ad}</Typography>
                          <Typography variant="caption" color="text.secondary" component="div" noWrap title={ad.campaign}>{ad.campaign}</Typography>
                          <Typography variant="caption" component="div">{thb(ad.spend)} · {n(ad.metaLeads)} Meta leads</Typography>
                          <Typography variant="caption" component="div">{n(ad.leads)} leads here · {n(ad.appointments)} appointments</Typography>
                        </Paper>
                      ))}
                    </Box>
                  </>
                )}
              </Section>
            ) : (
              <Section title="Ad spend" about="Ad spend is the company's figure, shown to managers. Your own figures are above." >{null}</Section>
            )}

            {/* ── sellers ─────────────────────────────────────────────────────────────────── */}
            <Section title="Production per seller"
              about="Leads: the leads that arrived in the period and the seller holds now (a lead two sellers hold counts for each). Communications: what the seller did in the period. Appointments: dated in the period, for the seller who booked them. Units: deals won or lost in the period, for the deal's seller.">
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                      <TableCell>Seller</TableCell><TableCell align="right">Leads</TableCell><TableCell align="right">First entry (median)</TableCell>
                      <TableCell align="right">Within 1 hour</TableCell><TableCell align="right">Communications</TableCell><TableCell align="right">Customers contacted</TableCell>
                      <TableCell align="right">Viewings</TableCell><TableCell align="right">Sales appts</TableCell><TableCell align="right">Held</TableCell>
                      <TableCell align="right">Leads without appt</TableCell><TableCell align="right">Units won</TableCell><TableCell align="right">Rented</TableCell><TableCell align="right">Not bought</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.sellers.map((s) => (
                      <TableRow key={s.key} hover>
                        <TableCell>{s.name}</TableCell>
                        <TableCell align="right"><Opens value={s.leads} to={s.employeeId ? leadsLink({ view: 'all', ...dates, seller: s.employeeId }) : undefined} /></TableCell>
                        <TableCell align="right">{howLong(s.medianFirstEntryMinutes)}</TableCell><TableCell align="right">{pct(s.within1h, s.entered)}</TableCell>
                        <TableCell align="right">{n(s.communications)}</TableCell><TableCell align="right">{n(s.customersContacted)}</TableCell>
                        <TableCell align="right"><Opens value={s.viewings} onOpen={() => openAppts(`${s.name}: viewings`, (r) => r.seller === s.name && r.kind === 'viewing' && r.state !== 'cancelled')} /></TableCell>
                        <TableCell align="right"><Opens value={s.salesAppointments} onOpen={() => openAppts(`${s.name}: sales appointments`, (r) => r.seller === s.name && r.kind === 'sales' && r.state !== 'cancelled')} /></TableCell>
                        <TableCell align="right">{n(s.held)}</TableCell>
                        <TableCell align="right"><Opens value={s.noAppointment} onOpen={() => setList({ kind: 'noAppointment', title: `${s.name}: leads without an appointment`, keep: (r) => !!r.seller?.split(', ').includes(s.name) })} /></TableCell>
                        <TableCell align="right"><Opens value={s.unitsWon} onOpen={() => openDeals(`${s.name}: deals won`, (r) => r.seller === s.name && r.won && !r.rental)} /></TableCell>
                        <TableCell align="right">{n(s.rentals)}</TableCell>
                        <TableCell align="right"><Opens value={s.notBought} onOpen={() => openDeals(`${s.name}: not bought`, (r) => r.seller === s.name && !r.won)} /></TableCell>
                      </TableRow>
                    ))}
                    {!data.sellers.length && <TableRow><TableCell colSpan={13}><Typography variant="body2" color="text.secondary">Nothing recorded for any seller in this period.</Typography></TableCell></TableRow>}
                  </TableBody>
                </Table>
              </Box>
            </Section>

            {/* ── why no appointment ──────────────────────────────────────────────────────── */}
            <Section title="Why no appointment was made"
              about="Leads that arrived in the period and have no appointment (or only cancelled ones). Nobody records why an appointment was not made, so the reason is the nearest thing somebody wrote: why their appointment was cancelled, why their deal was lost or its objection, why the customer was closed. Otherwise: no reason recorded.">
              <NumberRow>
                <Figure label="Leads without an appointment" value={n(data.noAppointment.leads)} sub={pct(data.noAppointment.leads, data.leads.total)}
                  onOpen={() => setList({ kind: 'noAppointment', title: 'Leads without an appointment', keep: () => true })} />
              </NumberRow>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Reason</TableCell><TableCell>Written on</TableCell><TableCell align="right">Leads</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.noAppointment.reasons.map((r) => (
                    <TableRow key={`${r.source}|${r.reason}`} hover>
                      <TableCell>{r.reason}</TableCell>
                      <TableCell>{({ appointment: 'Cancelled appointment', deal: 'Deal', customer: 'Customer', none: '—', mixed: 'Several' } as Record<string, string>)[r.source] ?? r.source}</TableCell>
                      <TableCell align="right">
                        <Opens value={r.count} onOpen={r.source === 'mixed' ? undefined : () => setList({ kind: 'noAppointment', title: `Without an appointment: ${r.reason}`, keep: (x) => x.source === r.source && x.reason.toLowerCase() === r.reason.toLowerCase() })} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>

            {/* ── suggestions ─────────────────────────────────────────────────────────────── */}
            <Section title="Strategy suggestions"
              about="Worked out from the figures above by fixed rules, each naming the figure it comes from: a slow first entry, leads nobody touched or holds, a source, campaign or seller with few appointments, many no-shows, missing reasons. Nothing is sent to an AI.">
              {!data.suggestions.length ? <Typography variant="body2" color="text.secondary">Nothing stands out in this period.</Typography> : (
                <Stack gap={1}>
                  {data.suggestions.map((s) => (
                    <Alert key={s.key} severity="info" icon={<TipsAndUpdatesRoundedIcon />} sx={{ alignItems: 'flex-start' }}>
                      <Typography variant="body2">{s.text}</Typography>
                      <Chip size="small" variant="outlined" label={`From: ${s.figure}`} sx={{ mt: 0.75 }} />
                    </Alert>
                  ))}
                </Stack>
              )}
            </Section>

            <Typography variant="caption" color="text.secondary" component="div" sx={{ textAlign: 'right' }}>
              Agency Care · printed {formatDate(new Date(), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </Typography>
          </>
        )}
      </DialogContent>
      {list && data && <RecordList ask={list} lists={data.lists} onClose={() => setList(null)} />}
    </Dialog>
  );
}
