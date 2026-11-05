import { useEffect, useState } from 'react';
import { useTheme } from '@mui/material';
import {
  Box, Menu, MenuItem, Paper, Stack, Typography, Dialog, DialogTitle, DialogContent,
  IconButton, List, ListItemButton, ListItemText, LinearProgress, Tooltip,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import { officeVisitsApi, OfficeVisit, purposeLabel, channelLabel } from '../api/officeVisits';
import MonthCalendar from '../components/MonthCalendar';
import IncompleteNotice from '../components/IncompleteNotice';
import PersonChip from '../components/PersonChip';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import { exportCsv } from '../utils/csvExport';
import { exportTableToPdf } from '../utils/exportPdf';
import { businessMonth } from '../utils/today';
import LoadError from '../components/LoadError';
import PeriodSnapshot from '../components/PeriodSnapshot';
import { CardSkeleton } from '../components/Skeletons';
import { statusLabel } from '../utils/status';
import { formatDate, formatDateTime, formatMoneyShort } from '../utils/format';

// ── PIC·Purpose drill-down: report(s) behind one dashboard row (read-only slim summary, no photos) ──
type PicVisitRef = { id: string; date: string; customer: string | null; status: string };
// QTY = completed / total reports (completed = the visit's My Day status is 'completed').
const qtyDone = (visits: PicVisitRef[]) => visits.filter((v) => v.status === 'completed').length;
const qtyColor = (visits: PicVisitRef[]) => {
  const t = visits.length, d = qtyDone(visits);
  return d === 0 ? '#ef4444' : d >= t ? '#22c55e' : '#eab308'; // red none / green all / yellow partial
};
const isPending = (v: PicVisitRef) => v.status !== 'completed';

function SummaryRow({ label, value }: { label: string; value?: React.ReactNode }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 1, py: 0.45, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
    </Box>
  );
}

function PicVisitModal({ pic, purpose, period, visits, onClose }: {
  pic: string; purpose: string; period: string; visits: PicVisitRef[]; onClose: () => void;
}) {
  const [selId, setSelId] = useState<string | null>(visits.length === 1 ? visits[0].id : null);
  // Calendar view of the reports behind one cell (owner, stage 2).
  const [visitView, setVisitView] = useState<'list' | 'calendar'>('list');
  const [v, setV] = useState<OfficeVisit | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [retry, setRetry] = useState(0);
  // Office-visit sales are resolved through `user.findMany` on the server, so these are user ids.
  const photos = useStaffPhotos();
  useEffect(() => {
    if (!selId) { setV(null); return; }
    setLoading(true);
    setLoadErr('');
    officeVisitsApi.get(selId).then(setV).catch((e) => { setV(null); setLoadErr(errMsg(e)); }).finally(() => setLoading(false));
  }, [selId, retry]);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography sx={{ fontWeight: 700, fontSize: 16 }}>{pic} · {purpose}</Typography>
        <Typography variant="caption" color="text.secondary">{period} · {visits.length} report{visits.length > 1 ? 's' : ''} · <Box component="span" sx={{ color: qtyColor(visits), fontWeight: 700 }}>{qtyDone(visits)}/{visits.length} completed</Box></Typography>
        <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {visits.length > 1 && (
          <>
            {/*
              Calendar view (owner, stage 2). The reports behind one cell each carry a date, and
              seeing them across the month answers the question a list cannot: whether the work was
              spread out or bunched into a few days. Clicking a day opens that report, exactly as
              clicking the row below does.
            */}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <ToggleButtonGroup size="small" exclusive value={visitView} onChange={(_, v) => { if (v) setVisitView(v); }}>
                <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
                <ToggleButton value="calendar" aria-label="Calendar view"><CalendarMonthIcon fontSize="small" /></ToggleButton>
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary">
                {visitView === 'calendar' ? 'The same reports, by day' : `${visits.length} reports`}
              </Typography>
            </Stack>
            {visitView === 'calendar' ? (
              <Box sx={{ mb: 1 }}>
                <MonthCalendar
                  // The cell belongs to one period, so the calendar opens on it rather than today.
                  month={/^\d{4}-\d{2}/.test(period) ? period.slice(0, 7) : businessMonth()}
                  onMonthChange={() => undefined}
                  items={visits.map((vv) => ({
                    id: vv.id,
                    date: vv.date,
                    label: vv.customer ?? 'Report',
                    sub: statusLabel(vv.status),
                    color: (isPending(vv) ? 'error' : 'success') as 'error' | 'success',
                  }))}
                  onItemClick={(it) => setSelId(it.id)}
                  dense
                  emptyHint="No reports fall in this month."
                />
              </Box>
            ) : (
              <List dense disablePadding sx={{ mb: 1 }}>
                {visits.map((vv) => (
                  <ListItemButton key={vv.id} selected={vv.id === selId} onClick={() => setSelId(vv.id)} sx={{ borderRadius: 1 }}>
                    <ListItemText primary={`${formatDate(vv.date)} · ${vv.customer ?? '—'}`}
                      secondary={isPending(vv) ? `● Pending (${statusLabel(vv.status)})` : `✓ ${statusLabel(vv.status)}`}
                      primaryTypographyProps={{ fontSize: 13 }}
                      secondaryTypographyProps={{ fontSize: 11, sx: { color: isPending(vv) ? '#ef4444' : '#16a34a', fontWeight: isPending(vv) ? 700 : 500 } }} />
                  </ListItemButton>
                ))}
              </List>
            )}
          </>
        )}
        {!selId && visits.length > 1 && <Typography variant="body2" color="text.secondary">Select a report above to view its summary.</Typography>}
        {loading && <LinearProgress />}
        {loadErr && !loading && <LoadError what="this report" error={loadErr} compact onRetry={() => setRetry((n) => n + 1)} />}
        {v && (
          <Box>
            <SummaryRow label="Date / Time" value={formatDateTime(v.visitAt)} />
            <SummaryRow label="Customer" value={v.customerName} />
            <SummaryRow label="Type" value={purposeLabel(v.purpose)} />
            <SummaryRow label="Agency" value={v.agencyName} />
            <SummaryRow label="Sales" value={(() => {
              const ids = v.saleIds?.length ? v.saleIds : (v.saleId ? [v.saleId] : []);
              const names = v.saleNames?.length ? v.saleNames : (v.saleName ? [v.saleName] : []);
              if (!names.length) return undefined;
              return (
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  {names.map((n, i) => (
                    <PersonChip key={`${ids[i] ?? n}-${i}`} name={n}
                      photoUrl={ids[i] ? photos.byUser[ids[i]!] : undefined} />
                  ))}
                </Stack>
              );
            })()} />
            <SummaryRow label="New / Old" value={v.customerKind === 'new' ? 'New Customer' : v.customerKind === 'existing' ? 'Old Customer' : undefined} />
            <SummaryRow label="Online Channel" value={v.onlineChannel ? channelLabel(v.onlineChannel) : undefined} />
            <SummaryRow label="Discussion Topics" value={v.note} />
            <SummaryRow label="Result" value={v.result} />
            <SummaryRow label="Next appointment" value={v.nextAction} />
            <SummaryRow label="Status" value={statusLabel(v.status)} />
            <SummaryRow label="Recorded by" value={v.createdByName} />
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * CRM 360° — "CRM Daily Report" executive dashboard, laid out as a business flow
 * (visitor → source → purpose → owner → result), restyled to the app's navy/blue MUI theme.
 *
 * EVERY FIGURE ON THIS PAGE IS LIVE. It is read from `GET /crm360` with the filters applied, and an
 * empty period reads as a real zero or an explicit "no data" line — there is no sample fallback left
 * anywhere on it.
 *
 * The comment that used to sit here said the opposite, because it was written during the port from
 * the mockup and never updated as the panels were wired one by one. It outlived its truth by months
 * and sent two later audits looking for sample data that no longer existed, so: if a panel here is
 * ever fed something other than the endpoint, say which panel, not "the page".
 */

// ── shared chart-series hues (theme has only blue/gold, so fix the extra series) ────────
function useHues() {
  const { palette: p } = useTheme();
  return {
    blue: p.primary.main, blueDark: p.primary.dark, gold: p.warning.main, goldDark: p.warning.dark,
    green: p.success.main, red: p.error.main, cyan: '#06b6d4', purple: '#8b5cf6', indigo: '#4f46e5',
    sky: '#0ea5e9', violet: '#8b5cf6', slate: p.text.secondary, track: alpha(p.text.primary, 0.08),
  };
}
// ── Gallery Appointments: meeting type + new/existing tallies ─────────────────────────
type KindTally = { new: number; existing: number; blank: number };
type ModeTally = { marina_office: number; online_meeting: number; project_visit: number };
type ApptLane = { appt: { with: number; without: number }; kind: { with: KindTally; without: KindTally } };
const MODE_ITEMS: { key: keyof ModeTally; label: string; color: string }[] = [
  { key: 'marina_office', label: 'Marina Office', color: '#0F766E' },
  { key: 'online_meeting', label: 'Online Meeting', color: '#0369A1' },
  { key: 'project_visit', label: 'Project Visit', color: '#B45309' },
];
const addKind = (a: KindTally, b: KindTally): KindTally => ({ new: a.new + b.new, existing: a.existing + b.existing, blank: a.blank + b.blank });

/** "Marina Office 5 · Online Meeting 1 · Project Visit 0" — how a lane's visits were held. */
function ModeLine({ t, dense }: { t?: ModeTally; dense?: boolean }) {
  if (!t) return null;
  return (
    <Stack direction="row" gap={dense ? 1 : 1.5} flexWrap="wrap" justifyContent="center" sx={{ mt: dense ? 1 : 1.5 }}>
      {MODE_ITEMS.map((m) => (
        <Stack key={m.key} direction="row" alignItems="center" gap={0.6}>
          <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: m.color, flex: 'none' }} />
          <Typography sx={{ fontSize: dense ? 10.5 : 11, color: 'text.secondary' }}>{m.label}</Typography>
          <Typography sx={{ fontSize: dense ? 10.5 : 11, fontWeight: 700, fontFamily: 'ui-monospace,Menlo,monospace' }}>{t[m.key]}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}

/** "New 3 · Existing 1" (+ how many were not answered — never guessed). */
function KindLine({ label, k }: { label: string; k?: KindTally }) {
  if (!k) return null;
  return (
    <Typography sx={{ fontSize: 11, mt: 0.75 }}>
      <Box component="span" sx={{ color: 'text.secondary' }}>{label}: </Box>
      <Box component="span" sx={{ fontWeight: 700 }}>New {k.new}</Box>
      {' · '}
      <Box component="span" sx={{ fontWeight: 700 }}>Existing {k.existing}</Box>
      {k.blank > 0 && <Box component="span" sx={{ color: 'text.disabled' }}> · not recorded {k.blank}</Box>}
    </Typography>
  );
}

// CSV export format (always in millions). On-screen values use formatMoneyShort.
const money = (m: number) => `฿${m.toFixed(1)}M`;

// ── primitives ──────────────────────────────────────────────────────────────────────
function Card({ gno, title, hint, right, children, sx }: {
  gno?: string; title?: string; hint?: string; right?: React.ReactNode; children: React.ReactNode; sx?: object;
}) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', ...sx }}>
      {(title || right) && (
        <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.75, pt: 1.5 }}>
          <Stack direction="row" alignItems="baseline" gap={1} flexWrap="wrap" sx={{ flex: 1 }}>
            {gno && <Box component="span" sx={{ fontWeight: 800, fontSize: 9.5, fontFamily: 'ui-monospace,Menlo,monospace', color: 'warning.dark' }}>{gno}</Box>}
            {title && <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{title}</Typography>}
            {hint && <Typography sx={{ fontSize: 11, color: 'text.disabled' }}>{hint}</Typography>}
          </Stack>
          {right}
        </Stack>
      )}
      <Box sx={{ px: 1.75, pt: 1.5, pb: 1.75, flex: 1 }}>{children}</Box>
    </Paper>
  );
}

function CountPill({ children, tone = 'gray' }: { children: React.ReactNode; tone?: 'gray' | 'blue' }) {
  const t = useTheme();
  const c = tone === 'blue' ? t.palette.primary.main : t.palette.text.secondary;
  return <Box component="span" sx={{ fontSize: 10.5, fontWeight: 600, color: c, bgcolor: alpha(c, 0.12), borderRadius: 999, px: 1.1, py: 0.4 }}>{children}</Box>;
}

/** KPI card — dark (hero), gold (highlight) or plain outlined. */
/** Donut via conic-gradient + legend with value + pct. */
function Donut({ size = 104, segments, center, label, tight = false }: {
  size?: number; segments: { color: string; value: number; name: string; pct?: string }[]; center: React.ReactNode; label: string; tight?: boolean;
}) {
  const t = useTheme();
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  let acc = 0;
  const stops = segments.map((s) => { const a = (acc / total) * 100; acc += s.value; const b = (acc / total) * 100; return `${s.color} ${a}% ${b}%`; }).join(',');
  return (
    <Stack direction="row" alignItems="center" gap={2.25} sx={{ mt: 2 }}>
      <Box sx={{ width: size, height: size, borderRadius: '50%', flex: 'none', position: 'relative', background: `conic-gradient(${stops})` }}>
        <Box sx={{ position: 'absolute', inset: size * 0.16, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeContent: 'center', textAlign: 'center', boxShadow: `inset 0 1px 2px ${alpha(t.palette.common.black, 0.1)}` }}>
          <Typography sx={{ fontWeight: 700, fontSize: 20, lineHeight: 1 }}>{center}</Typography>
          <Typography sx={{ fontSize: 8, fontWeight: 700, letterSpacing: '.1em', color: 'text.disabled' }}>{label}</Typography>
        </Box>
      </Box>
      <Box sx={{ flex: 1, display: 'grid', gap: 1.1 }}>
        {segments.map((s) => (
          <Stack key={s.name} direction="row" alignItems="center" gap={1.1} sx={{ fontSize: 11.5 }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: s.color, flex: 'none' }} />
            <Typography sx={{ flex: tight ? 'none' : 1, fontSize: 11.5 }}>{s.name}</Typography>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, fontFamily: 'ui-monospace,Menlo,monospace' }}>{s.value}</Typography>
            <Typography sx={{ fontSize: 10.5, color: 'text.disabled', width: tight ? 'auto' : 44, textAlign: tight ? 'left' : 'right', fontFamily: 'ui-monospace,Menlo,monospace', flex: 'none' }}>{s.pct ?? '—'}</Typography>
            {tight && <Box sx={{ flex: 1 }} />}
          </Stack>
        ))}
      </Box>
    </Stack>
  );
}

/** "Purpose and PIC" — scoped PIC · Purpose · Qty table (lists every assigned salesperson). */
function CustomerPurposeTable({ title, sub, rows, period, onRow, bare }: { title: string; sub: string; rows: { pic: string; purpose: string; count: number; visits: PicVisitRef[] }[]; period: string; onRow: (r: { pic: string; purpose: string; visits: PicVisitRef[] }) => void; bare?: boolean }) {
  // `bare` — inside a lane card: same PIC · PURPOSE heading as the Agency lanes, no card of its own
  const heading = bare
    ? <Typography sx={{ fontSize: 10, letterSpacing: '.1em', color: 'text.disabled', fontWeight: 700, mb: 0.5 }}>PIC · PURPOSE</Typography>
    : <>
        <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>{title}</Typography>
        <Typography sx={{ fontSize: 11, color: 'text.secondary', textAlign: 'center', mt: 0.4, mb: 1 }}>{sub}</Typography>
      </>;
  const body = (
    <>
      {rows.length === 0 ? (
        <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>No {sub} {period}.</Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Box sx={{ minWidth: 240 }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1.5fr 1.6fr 40px', gap: 0.75, fontSize: 9.5, letterSpacing: '.04em', color: 'text.disabled', fontWeight: 700, pb: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Box>PIC</Box><Box>PURPOSE</Box><Box sx={{ textAlign: 'right' }}>QTY</Box>
            </Box>
            {rows.map((r, i) => (
              <Box key={i} onClick={() => r.visits.length && onRow({ pic: r.pic, purpose: r.purpose, visits: r.visits })}
                sx={{ display: 'grid', gridTemplateColumns: '1.5fr 1.6fr 40px', gap: 0.75, fontSize: 11, py: 0.6, borderTop: i ? '1px solid' : 0, borderColor: 'divider', alignItems: 'center', cursor: r.visits.length ? 'pointer' : 'default', borderRadius: 0.5, '&:hover': r.visits.length ? { bgcolor: 'action.hover' } : undefined }}>
                <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.pic}>{r.pic}</Box>
                <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.purpose}>{r.purpose}</Box>
                <Box sx={{ textAlign: 'right', fontFamily: 'ui-monospace,Menlo,monospace', fontWeight: 700, color: qtyColor(r.visits) }}
                  title={`${qtyDone(r.visits)} of ${r.count} reports completed`}>{qtyDone(r.visits)}/{r.count}</Box>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </>
  );
  return bare
    ? <Box>{heading}{body}</Box>
    : <Card sx={{ height: 'auto' }}>{heading}{body}</Card>;
}

/** "New Agency Visits" — PIC · New Agency · Purpose · Qty (pending/completed), clickable rows.
    Sits under "Agency visits by name" for prospective agencies not yet in the master list. */
function NewAgencyTable({ rows, period, onRow }: { rows: { pic: string; agency: string; purpose: string; count: number; visits: PicVisitRef[] }[]; period: string; onRow: (r: { pic: string; purpose: string; visits: PicVisitRef[] }) => void }) {
  const cols = '1fr 1.2fr 1.3fr 40px';
  return (
    <Card sx={{ height: 'auto', p: 0 }}>
      <Box sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700 }}>🌱 New Agency Visits</Typography>
      </Box>
      <Box sx={{ p: 2 }}>
        {rows.length === 0 ? (
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>No new agency visits {period}.</Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Box sx={{ minWidth: 260 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: cols, gap: 0.75, fontSize: 9.5, letterSpacing: '.04em', color: 'text.disabled', fontWeight: 700, pb: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box>PIC</Box><Box>NEW AGENCY</Box><Box>PURPOSE</Box><Box sx={{ textAlign: 'right' }}>QTY</Box>
              </Box>
              {rows.map((r, i) => (
                <Box key={i} onClick={() => r.visits.length && onRow({ pic: r.pic, purpose: r.purpose, visits: r.visits })}
                  sx={{ display: 'grid', gridTemplateColumns: cols, gap: 0.75, fontSize: 11, py: 0.6, borderTop: i ? '1px solid' : 0, borderColor: 'divider', alignItems: 'center', cursor: r.visits.length ? 'pointer' : 'default', borderRadius: 0.5, '&:hover': r.visits.length ? { bgcolor: 'action.hover' } : undefined }}>
                  <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.pic}>{r.pic}</Box>
                  <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.agency}>{r.agency}</Box>
                  <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.purpose}>{r.purpose}</Box>
                  <Box sx={{ textAlign: 'right', fontFamily: 'ui-monospace,Menlo,monospace', fontWeight: 700, color: qtyColor(r.visits) }}
                    title={`${qtyDone(r.visits)} of ${r.count} reports completed`}>{qtyDone(r.visits)}/{r.count}</Box>
                </Box>
              ))}
            </Box>
          </Box>
        )}
      </Box>
    </Card>
  );
}

/** Simple detail table with blue header + zebra rows. */
function DetailTable({ head, rows, cols, minWidth = 460 }: { head: React.ReactNode; cols: { label: string; align?: 'left' | 'center' | 'right'; w: string }[]; rows: (string | React.ReactNode)[][]; minWidth?: number }) {
  const t = useTheme();
  return (
    <Card sx={{ p: 0 }}>
      <Box sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1 }}>{head}</Box>
      <Box sx={{ overflowX: 'auto' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: cols.map((c) => c.w).join(' '), minWidth }}>
          {cols.map((c) => (
            <Box key={c.label} sx={{ bgcolor: 'primary.main', color: '#fff', fontSize: 10.5, fontWeight: 700, lineHeight: 1.3, px: 1.25, py: 1.1, textAlign: c.align ?? 'left' }}>{c.label}</Box>
          ))}
          {rows.map((r, ri) => r.map((cell, ci) => {
            const mono = cols[ci].align && cols[ci].align !== 'left';
            return (
              <Box key={`${ri}-${ci}`} sx={{ fontSize: 11.5, px: 1.25, py: 1.25, borderBottom: ri < rows.length - 1 ? '1px solid' : 0, borderColor: 'divider', textAlign: cols[ci].align ?? 'left', bgcolor: ri % 2 ? alpha(t.palette.text.primary, 0.02) : undefined, fontFamily: mono ? 'ui-monospace,Menlo,monospace' : undefined, fontWeight: mono ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cell}</Box>
            );
          }))}
        </Box>
      </Box>
    </Card>
  );
}

/** Section heading: mono number + title + hairline rule. */
function SectionHead({ no, title, color }: { no: string; title: string; color: string }) {
  return (
    <Stack direction="row" alignItems="baseline" gap={1.5} sx={{ mt: 4.5, mb: 1.5 }}>
      <Box component="span" sx={{ fontFamily: 'ui-monospace,Menlo,monospace', fontWeight: 800, fontSize: 10.5, letterSpacing: '.14em', color }}>{no}</Box>
      <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{title}</Typography>
      <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
    </Stack>
  );
}

/** Stacked horizontal split bar (New vs Existing etc). */
function SplitBar({ label, value, segs }: { label: string; value: number; segs: { pct: number; color: string }[] }) {
  const t = useTheme();
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '64px 1fr 24px', gap: 1.25, alignItems: 'center' }}>
      <Typography sx={{ fontSize: 11.5 }}>{label}</Typography>
      <Box sx={{ height: 11, borderRadius: 999, bgcolor: alpha(t.palette.text.primary, 0.08), display: 'flex', overflow: 'hidden' }}>
        {segs.map((s, i) => <Box key={i} sx={{ width: `${s.pct}%`, bgcolor: s.color }} />)}
      </Box>
      <Typography sx={{ fontSize: 11.5, fontWeight: 600, textAlign: 'right', fontFamily: 'ui-monospace,Menlo,monospace' }}>{value}</Typography>
    </Box>
  );
}

// ── page ────────────────────────────────────────────────────────────────────────────
// ── header filter controls (Phase 2) ───────────────────────────────────────────────
function FilterPill({ label, value, active, onClick }: { label: string; value: string; active?: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void }) {
  return (
    <Stack onClick={onClick} direction="row" alignItems="center" gap={1} sx={{
      bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.12) : 'background.paper',
      border: '1px solid', borderColor: active ? 'primary.main' : 'divider',
      borderRadius: 1, px: 1.5, py: 0.85, cursor: 'pointer', userSelect: 'none',
      '&:hover': { borderColor: 'primary.main' },
    }}>
      <Typography sx={{ fontSize: 10, fontWeight: 700, letterSpacing: '.09em', color: 'text.secondary' }}>{label}</Typography>
      <Typography sx={{ fontSize: 12, fontWeight: 600, color: 'text.primary', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</Typography>
      <KeyboardArrowDownRoundedIcon sx={{ fontSize: 15, color: 'text.disabled' }} />
    </Stack>
  );
}

function FilterMenu({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const display = options.find((o) => o.value === value)?.label ?? 'All';
  return (
    <>
      <FilterPill label={label} value={display} active={!!value} onClick={(e) => setAnchor(e.currentTarget)} />
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} sx={{ '& .MuiPaper-root': { maxHeight: 360, minWidth: 180, mt: 0.5 } }}>
        {options.map((o) => (
          <MenuItem key={o.value || '_all'} dense selected={o.value === value} onClick={() => { onChange(o.value); setAnchor(null); }} sx={{ fontSize: 13 }}>{o.label}</MenuItem>
        ))}
      </Menu>
    </>
  );
}

function DateFilter({ preset, from, to, onChange }: { preset: string; from: string; to: string; onChange: (p: string, f: string, t: string) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const presets = [{ k: 'today', label: 'Today' }, { k: 'yesterday', label: 'Yesterday' }, { k: '7d', label: 'Last 7 days' }, { k: '30d', label: 'Last 30 days' }, { k: 'month', label: 'This month' }, { k: 'all', label: 'All time' }];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const apply = (k: string) => {
    const n = new Date(); let f = ''; let t = '';
    if (k === 'today') { f = iso(n); t = iso(n); }
    else if (k === 'yesterday') { const y = new Date(n); y.setDate(y.getDate() - 1); f = iso(y); t = iso(y); }
    else if (k === '7d') { const s = new Date(n); s.setDate(s.getDate() - 6); f = iso(s); t = iso(n); }
    else if (k === '30d') { const s = new Date(n); s.setDate(s.getDate() - 29); f = iso(s); t = iso(n); }
    else if (k === 'month') { f = iso(new Date(n.getFullYear(), n.getMonth(), 1)); t = iso(n); }
    onChange(k, f, t); setAnchor(null);
  };
  const display = preset === 'custom' ? `${from || '…'} → ${to || '…'}` : (presets.find((p) => p.k === preset)?.label ?? 'Today');
  return (
    <>
      <FilterPill label="DATE" value={display} active={preset !== 'today'} onClick={(e) => setAnchor(e.currentTarget)} />
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} sx={{ '& .MuiPaper-root': { minWidth: 220, mt: 0.5 } }}>
        {presets.map((p) => <MenuItem key={p.k} dense selected={preset === p.k} onClick={() => apply(p.k)} sx={{ fontSize: 13 }}>{p.label}</MenuItem>)}
        <Box sx={{ px: 2, py: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ fontSize: 10.5, fontWeight: 700, color: 'text.secondary', mb: 0.75 }}>CUSTOM RANGE</Typography>
          <Stack direction="row" gap={1} alignItems="center">
            <Box component="input" type="date" value={from} onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange('custom', e.target.value, to)} sx={{ fontSize: 12, p: 0.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, fontFamily: 'inherit', color: 'text.primary', bgcolor: 'background.paper' }} />
            <Typography sx={{ fontSize: 12, color: 'text.disabled' }}>→</Typography>
            <Box component="input" type="date" value={to} onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange('custom', from, e.target.value)} sx={{ fontSize: 12, p: 0.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, fontFamily: 'inherit', color: 'text.primary', bgcolor: 'background.paper' }} />
          </Stack>
        </Box>
      </Menu>
    </>
  );
}

type Row5 = { agency: string; customer: string; project: string; room: string; value: number };
type Crm360Data = {
  range: { from: string; to: string; all?: boolean };
  /**
   * At least one source read failed, so every figure derived from it is short. The reads are
   * allowed to fail — one bad query should not blank a dashboard somebody is reading — but they
   * used to fail into an empty list, which became a zero here and in both exports.
   */
  incomplete?: boolean;
  /** Which parts went missing, named the way this page names them. */
  missing?: string[];
  kpis: { totalVisitors: number; agencyVisitors: number; topAgency: string | null; topAgencyCount: number; topSalesOwner: string | null; topTeam: string | null; topTeamCount: number; topPurpose: string | null; topPurposePct: number; reservations: number; opportunities: number; pipelineValue: number; rentalPipelineValue?: number; rentalOpportunities?: number };
  visitorSplit: { agency: number; customer: number; total: number };
  agencyVisits: { name: string; withCustomer: number; withoutCustomer: number }[];
  purposePic: { pics: string[]; rows: { name: string; values: number[] }[] } | null;
  onlineLeadStage: Record<string, number>;
  roomStatus: { hrTotal: number; hrHolding: number; hrReservation: number; hrValue: number;
    hrSource: { agency: number; walkin: number; online: number; call: number };
    hrKind: { new: number; existing: number };
    hrRows: { agency: string; customer: string; project: string; room: string; value: number; status: string }[];
    holdingTotal: number; holdingAgency: number; holdingDirect: number; reservationCount: number; reservationValue: number; opportunities: number; pipelineValue: number; rentalPipelineValue?: number; rentalOpportunities?: number; holdingSplit?: { agency: { new: number; existing: number }; direct: { new: number; existing: number } }; reservationSplit?: { kind: { new: number; existing: number }; source: { agency: number; walkin: number; online: number } }; holdingRows: Row5[]; reservationRows: Row5[] };
  demand: { categories: string[]; projects: { name: string; total: number; bars: number[] }[] } | null;
  discussion: [string, number][] | null;
  visitorFlow: {
    appt: { withAppt: number; withoutAppt: number };
    agencyBrought: { yes: number; no: number };
    customers: { walkin: number; online: number; call?: number };
    walkinKind: { old: number; new: number };
  } | null;
  onlineChannels: { total: number; items: { key: string; label: string; count: number }[] } | null;
  customerBranch: {
    picPurpose: {
      walkin: { pic: string; purpose: string; count: number; visits: PicVisitRef[] }[];
      online: { pic: string; purpose: string; count: number; visits: PicVisitRef[] }[];
      call?: { pic: string; purpose: string; count: number; visits: PicVisitRef[] }[];
    };
  } | null;
  // Gallery Appointments — Direct lanes laid out like the Agency branch, and the meeting-type split
  directBranch?: {
    online: ApptLane; call: ApptLane;
    walkin: { total: number; kind: KindTally };
  };
  meetingModes?: { filter: string | null; all: ModeTally; agency: ModeTally; online: ModeTally; call: ModeTally; walkin: ModeTally };
  agencyBranch: {
    appt: { with: number; without: number };
    brought: { with: { yes: number; no: number; blank: number }; without: { yes: number; no: number; blank: number } };
    broughtKind?: { with: KindTally; without: KindTally };
    picPurpose: {
      with: { pic: string; customer: 'yes' | 'no' | null; purpose: string; count: number; visits: PicVisitRef[] }[];
      without: { pic: string; customer: 'yes' | 'no' | null; purpose: string; count: number; visits: PicVisitRef[] }[];
    };
  } | null;
  newAgencyBranch: {
    picPurpose: { pic: string; agency: string; purpose: string; count: number; visits: PicVisitRef[] }[];
  } | null;
};

export default function Crm360FlowPage() {
  const h = useHues();
  // Filter controls. Options come from live meta, and every one of them is sent to /crm360 below,
  // so changing a filter changes the figures. (It did not when this block was first written.)
  const [datePreset, setDatePreset] = useState('today');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [fProject, setFProject] = useState('');
  const [fTeam, setFTeam] = useState('');
  const [fOwner, setFOwner] = useState('');
  const [fAgency, setFAgency] = useState('');
  const [fSource, setFSource] = useState('');
  const [fMode, setFMode] = useState(''); // meeting type — blank = all three
  const [meta, setMeta] = useState<{ owners: { id: string; name: string }[]; agencies: { id: string; name: string }[]; projects: string[] }>({ owners: [], agencies: [], projects: [] });
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api.get('/deals/meta').then((r) => setMeta({ owners: r.data?.owners ?? [], agencies: r.data?.agencies ?? [], projects: r.data?.projects ?? [] })).catch(() => {});
    api.get('/people/teams').then((r) => setTeams((r.data ?? []).map((t: { id: string; name: string }) => ({ id: t.id, name: t.name })))).catch(() => {});
  }, []);
  // ── the one source of every figure below ──────────────────────────────────────────────────
  const [data, setData] = useState<Crm360Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [picModal, setPicModal] = useState<{ pic: string; purpose: string; visits: PicVisitRef[] } | null>(null);
  useEffect(() => {
    const params: Record<string, string> = {};
    if (dateFrom) params.dateFrom = dateFrom;
    if (dateTo) params.dateTo = dateTo;
    if (fProject) params.project = fProject;
    if (fTeam) params.teamId = fTeam;
    if (fOwner) params.ownerId = fOwner;
    if (fAgency) params.agencyId = fAgency;
    if (fSource) params.source = fSource;
    if (fMode) params.mode = fMode;
    if (datePreset === 'all') params.all = '1'; // explicit all-time → backend removes the date bound
    setLoading(true);
    setError('');
    api.get<Crm360Data>('/crm360', { params })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [dateFrom, dateTo, fProject, fTeam, fOwner, fAgency, fSource, fMode, datePreset, reloadKey]);
  const opt = (items: { value: string; label: string }[]) => [{ value: '', label: 'All' }, ...items];
  const projectOpts = opt(meta.projects.map((p) => ({ value: p, label: p })));
  const teamOpts = opt(teams.map((t) => ({ value: t.id, label: t.name })));
  const ownerOpts = opt(meta.owners.map((o) => ({ value: o.id, label: o.name })));
  const agencyOpts = opt(meta.agencies.map((a) => ({ value: a.id, label: a.name })));
  const sourceOpts = [{ value: '', label: 'All' }, { value: 'agency', label: 'Agency' }, { value: 'walk_in', label: 'Walk-in' }, { value: 'online', label: 'Online' }];
  const modeOpts = [{ value: '', label: 'All' }, ...MODE_ITEMS.map((m) => ({ value: m.key, label: m.label }))];
  const discussion: [string, number][] = data?.discussion ?? [];
  const moneyB = (b: number | undefined) => money((b ?? 0) / 1e6);
  const moneyScreen = (b: number | undefined) => formatMoneyShort(b ?? 0);
  // visitor-flow donuts + KPIs — real figures from the backend (zeros when the period is empty)
  const vf = data?.visitorFlow ?? {
    appt: { withAppt: 0, withoutAppt: 0 },
    agencyBrought: { yes: 0, no: 0 },
    customers: { walkin: 0, online: 0 },
    walkinKind: { old: 0, new: 0 },
  };
  const vfb = vf.agencyBrought;
  const vfc = vf.customers;
  const pct = (n: number, tot: number) => (tot > 0 ? `${Math.round((n / tot) * 100)}%` : '0%');
  // online-channel breakdown of customer visits. Real data only — no sample fallback. Empty period
  // → empty box (an online visit shows here only
  // once it exists in range; its platform is "Not specified" until the channel is recorded).
  const channels = data?.onlineChannels ?? { total: 0, items: [] as { key: string; label: string; count: number }[] };
  const channelMax = Math.max(1, ...channels.items.map((i) => i.count));
  const channelColor = (k: string) => (
    k === 'other' || k === 'unspecified' ? h.slate
    : k === 'facebook' ? h.blue : k === 'instagram' ? h.purple : k === 'google_ads' ? h.gold
    : k === 'direct_call' ? h.green : k === 'whatsapp' ? h.green : k === 'line' ? h.green
    : k === 'line_official' ? h.green : k === 'tiktok' ? h.slate : k === 'telegram' ? h.sky : h.blue
  );
  // ── Period-aware labels (Option A): every title/subtitle reflects the selected filter ──
  const niceDate = (s?: string) => {
    if (!s) return '';
    const d = new Date(`${s}T00:00:00`);
    return Number.isNaN(d.getTime()) ? s : formatDate(d);
  };
  // long form for the header / titles
  const periodLabel = (() => {
    if (!data || data.range.all || datePreset === 'all') return 'All time';
    const { from, to } = data.range;
    if (!from) return 'All time';
    if (from === to) return datePreset === 'today' ? `Today · ${niceDate(from)}` : niceDate(from);
    return `${niceDate(from)} – ${niceDate(to)}`;
  })();
  // short phrase for inline headings ("… who came in <x>")
  const periodShort = (() => {
    if (!data || data.range.all || datePreset === 'all') return 'all time';
    if (datePreset === 'today') return 'today';
    if (datePreset === 'yesterday') return 'yesterday';
    const { from, to } = data.range;
    if (!from) return 'all time';
    return from === to ? niceDate(from) : `${niceDate(from)} – ${niceDate(to)}`;
  })();
  const vfCall = vf.customers.call ?? 0;
  const vfCustTotal = vf.customers.walkin + vf.customers.online + vfCall;
  const vfWalkTotal = vf.walkinKind.old + vf.walkinKind.new;
  const K = data?.kpis;
  const kpis = [
    { k: 'Total visitor', v: String(K?.totalVisitors ?? 0), m: `visitors · ${data?.range.from ?? 'today'}`, tone: 'dark' as const },
    { k: 'Agency', v: String(K?.agencyVisitors ?? 0), m: `${data?.visitorSplit.customer ?? 0} non-agency` },
    { k: 'Cust. by agency', v: String(vfb.yes + vfb.no), m: `${vfb.yes} brought · ${vfb.no} not` },
    { k: 'Walk-in / Online / Call', v: `${vfc.walkin} / ${vfc.online} / ${vfc.call ?? 0}`, m: 'direct customers' },
    { k: 'Top project', v: data?.demand?.projects?.[0]?.name ?? '—', m: `${data?.demand?.projects?.[0]?.total ?? 0} interested`, tone: 'gold' as const },
    { k: 'Top purpose', v: K?.topPurpose ?? '—', m: `${K?.topPurposePct ?? 0}% of talk` },
    { k: 'Top agency', v: K?.topAgency ?? '—', m: `${K?.topAgencyCount ?? 0} activities` },
    { k: 'Top team', v: K?.topTeam ?? '—', m: `${K?.topTeamCount ?? 0} handled` },
    { k: 'Top sales owner', v: K?.topSalesOwner ?? '—', m: 'highest volume' },
    { k: 'Reservations', v: String(K?.reservations ?? 0), m: moneyB(data?.roomStatus.reservationValue ?? 0) },
  ];
  const ols = data?.onlineLeadStage;
  const stages = [
    { n: 'Open', v: ols?.open ?? 0, c: h.blue }, { n: '1st', v: ols?.followUp1 ?? 0, c: h.gold }, { n: '2nd', v: ols?.followUp2 ?? 0, c: h.green },
    { n: '3rd', v: ols?.followUp3 ?? 0, c: h.blueDark }, { n: 'Holding', v: ols?.holding ?? 0, c: h.purple }, { n: 'Reservation', v: ols?.reservation ?? 0, c: h.green },
    { n: 'Missed', v: ols?.missed ?? 0, c: h.sky }, { n: 'Closed Deal', v: ols?.closedDeals ?? 0, c: h.red }, { n: 'Cancelled', v: ols?.cancelled ?? 0, c: h.slate },
  ];
  const stageMax = Math.max(1, ...stages.map((s) => s.v));
  // Hero split — sourced from the Visit-Type sub-totals so it always reconciles with the branch donuts,
  // and shows real 0 (not sample) when the period is empty. Agency = W-appt + W/O-appt agency visits;
  // Customer = walk-in + online.
  const heroAgency = data?.agencyBranch ? data.agencyBranch.appt.with + data.agencyBranch.appt.without : 0;
  const heroCustomer = data?.visitorFlow ? data.visitorFlow.customers.walkin + data.visitorFlow.customers.online + (data.visitorFlow.customers.call ?? 0) : 0;
  const mm = data?.meetingModes;
  const db = data?.directBranch;
  const emptyLane: ApptLane = { appt: { with: 0, without: 0 }, kind: { with: { new: 0, existing: 0, blank: 0 }, without: { new: 0, existing: 0, blank: 0 } } };
  const DIRECT_LANES = [
    { key: 'online' as const, label: 'Online', color: h.blue },
    { key: 'call' as const, label: 'Call', color: h.purple },
  ];
  const heroTotal = heroAgency + heroCustomer;
  // Agency Branch detail (real data; 0/empty when none) — appt overview + per-lane brought/not + PIC·purpose
  const ab = data?.agencyBranch ?? null;
  const abApptWith = ab?.appt.with ?? 0;
  const abApptWithout = ab?.appt.without ?? 0;
  const abApptTotal = abApptWith + abApptWithout;
  const AGENCY_LANES = [
    { key: 'with' as const, label: 'With Appointment' },
    { key: 'without' as const, label: 'Without Appointment' },
  ];
  const custMark = (c: 'yes' | 'no' | null) =>
    c === 'yes' ? <Box component="span" sx={{ color: h.green, fontWeight: 700 }}>✓</Box>
    : c === 'no' ? <Box component="span" sx={{ color: h.red, fontWeight: 700 }}>✗</Box>
    : <Box component="span" sx={{ color: 'text.disabled' }}>–</Box>;
  // New-vs-Existing splits (real, from prior-won history)
  const pctI = (n: number, tot: number) => (tot > 0 ? Math.round((n / tot) * 100) : 0);
  const pipelineValueB = moneyScreen(data?.roomStatus.pipelineValue ?? 0);
  // Opportunities = how many deals that pipeline figure is made of (deals still open — neither won
  // nor lost). Shown on the same card on purpose: the count and the total describe one set, and the
  // server derives both from one array so they cannot disagree.
  const opportunities = data?.roomStatus.opportunities ?? 0;
  // A2 — the pipeline figure is a SALES figure, so rental contracts are shown beside it, never
  // folded in. Only rendered when there are rentals, so a company with none sees no change.
  const rentalPipelineValue = data?.roomStatus.rentalPipelineValue ?? 0;
  const rentalOpportunities = data?.roomStatus.rentalOpportunities ?? 0;

  // Holding / Reservation is one column on the board, so it is one panel here (owner, 2026-09-28).
  // "Now" = everything sitting in that bucket, not what moved in today.
  const hrTotal = data?.roomStatus.hrTotal ?? 0;
  const hrHolding = data?.roomStatus.hrHolding ?? 0;
  const hrReservation = data?.roomStatus.hrReservation ?? 0;
  const hrValueB = moneyScreen(data?.roomStatus.hrValue ?? 0);
  const hrSource = data?.roomStatus.hrSource ?? { agency: 0, walkin: 0, online: 0, call: 0 };
  const hrKind = data?.roomStatus.hrKind ?? { new: 0, existing: 0 };
  const hrSrcTotal = Math.max(1, hrSource.agency + hrSource.walkin + hrSource.online + hrSource.call);
  const hrRows = (data?.roomStatus.hrRows ?? []).map((r) => [r.status, r.agency, r.customer, r.project, r.room, moneyScreen(r.value)]);
  const agencyVisitsRows = (data?.agencyVisits ?? []).map((a) => [a.name, <Box component="span" sx={{ color: 'primary.main' }} key="w">{a.withCustomer}</Box>, <Box component="span" sx={{ color: 'warning.main' }} key="o">{a.withoutCustomer}</Box>]);
  // Demand legend — the NAMES come from the server, which is also what indexes the bars, so the two
  // cannot drift apart. They used to be two separate lists that happened to be in the same order.
  // The palette is a frontend choice and is read modulo its length: a category the server adds gets
  // a repeated colour, where `quotaCats[i].c` on a 6th bar used to throw and blank the dashboard.
  const QUOTA_PALETTE = [h.blue, h.gold, h.green, h.cyan, h.purple, h.slate];
  const quotaCats = (data?.demand?.categories ?? []).map((n, i) => ({ n, c: QUOTA_PALETTE[i % QUOTA_PALETTE.length] }));
  const demand = (data?.demand?.projects ?? []).map((p) => ({ name: p.name, bars: p.bars }));
  const demandMax = Math.max(4, ...demand.flatMap((d) => d.bars));
  const yTicks = [1, 0.75, 0.5, 0.25, 0].map((r) => Math.round(demandMax * r));

  // ── export (PDF snapshot of the whole report / CSV of the metrics) ──────────
  const rangeLabel = (!data || data.range.all || !data.range.from) ? 'all-time'
    : (data.range.to && data.range.to !== data.range.from ? `${data.range.from}..${data.range.to}` : data.range.from);
  const [exportAnchor, setExportAnchor] = useState<HTMLElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const doExportPdf = async () => {
    setExportAnchor(null); setExporting(true);
    try { await exportTableToPdf('crm360-report', `crm360-report-${rangeLabel}`, `CRM 360 Report · ${periodLabel}`); }
    finally { setExporting(false); }
  };
  const doExportCsv = () => {
    setExportAnchor(null);
    const rows: (string | number)[][] = [];
    kpis.forEach((c) => rows.push(['KPI', c.k, `${c.v}${c.m ? ` (${c.m})` : ''}`]));
    rows.push(['Visitor flow', 'Agency — with appt / without appt', `${vf.appt.withAppt} / ${vf.appt.withoutAppt}`]);
    rows.push(['Visitor flow', 'Agency brought customer — yes / no', `${vfb.yes} / ${vfb.no}`]);
    rows.push(['Visitor flow', 'Direct customers — walk-in / online / call', `${vfc.walkin} / ${vfc.online} / ${vfc.call ?? 0}`]);
    rows.push(['Visitor flow', 'Walk-in — old / new', `${vf.walkinKind.old} / ${vf.walkinKind.new}`]);
    for (const l of DIRECT_LANES) {
      const d = db?.[l.key] ?? emptyLane;
      rows.push(['Visitor flow', `${l.label} — with / without appointment`, `${d.appt.with} / ${d.appt.without}`]);
      const k = addKind(d.kind.with, d.kind.without);
      rows.push(['Visitor flow', `${l.label} — new / existing`, `${k.new} / ${k.existing}`]);
    }
    const bk = data?.agencyBranch?.broughtKind;
    if (bk) { const k = addKind(bk.with, bk.without); rows.push(['Visitor flow', 'Customer brought by agency — new / existing', `${k.new} / ${k.existing}`]); }
    if (mm) MODE_ITEMS.forEach((m) => rows.push(['Meeting type', m.label, mm.all[m.key]]));
    (data?.onlineChannels?.items ?? []).forEach((c) => rows.push(['Online lead channel', c.label, c.count]));
    discussion.forEach(([n, c]) => rows.push(['Purpose of Visit', String(n), c]));
    (data?.agencyVisits ?? []).forEach((a) => rows.push(['Agency visit', a.name, `with ${a.withCustomer} / without ${a.withoutCustomer}`]));
    rows.push(['Holding / Reservation', 'In the bucket now', `${hrTotal} (Holding ${hrHolding} · Reservation ${hrReservation}) · ${hrValueB} value`]);
    (data?.roomStatus.hrRows ?? []).forEach((r) => rows.push([`Holding / Reservation`, `${r.status} · ${r.agency} · ${r.customer}`, `${r.project} ${r.room} · ${moneyScreen(r.value)}`]));
    // Name each bar: a bare "[3, 0, 1, 0, 0, 2]" told the reader nothing, least of all that the last
    // figure is the visits with no quota recorded.
    (data?.demand?.projects ?? []).forEach((p) => {
      const cats = data?.demand?.categories ?? [];
      const detail = p.bars.map((n, i) => `${cats[i] ?? `#${i + 1}`} ${n}`).join(' · ');
      rows.push(['Demand (project × quota)', p.name, `${p.total} interested · ${detail}`]);
    });
    // A spreadsheet outlives the banner, so the warning travels with it — at the top, where a
    // reader sees it before the numbers.
    if (data?.incomplete) {
      rows.unshift(['INCOMPLETE', `Could not load: ${(data.missing ?? []).join(', ')}`,
        'Figures below are short. Reload the page and export again.']);
    }
    exportCsv(['Section', 'Item', 'Value'], rows, `crm360-report-${rangeLabel}`);
  };

  return (
    <Box id="crm360-report" sx={{ pb: 6 }}>
      {/* ── header band (theme-aware card) with filters + export ── */}
      <Box sx={{ bgcolor: 'background.paper', color: 'text.primary', border: '1px solid', borderColor: 'divider', borderRadius: 2, px: 3, py: 2, mb: 3 }}>
        <Stack direction="row" alignItems="center" gap={2} flexWrap="wrap">
          <Box sx={{ width: 34, height: 34, borderRadius: 1.25, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', display: 'grid', placeContent: 'center', fontWeight: 700, color: h.goldDark }}>C</Box>
          <Box>
            <Typography sx={{ fontSize: 18, fontWeight: 700, letterSpacing: '-.01em' }}>CRM Report — {periodLabel}</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Executive 360° · visitor → source → purpose → owner → result</Typography>
          </Box>
          <Box sx={{ flex: 1 }} />
        </Stack>
        <Stack direction="row" alignItems="center" gap={1.25} flexWrap="wrap" sx={{ mt: 1.75 }}>
          <DateFilter preset={datePreset} from={dateFrom} to={dateTo} onChange={(p, f, t) => { setDatePreset(p); setDateFrom(f); setDateTo(t); }} />
          <FilterMenu label="PROJECT" value={fProject} options={projectOpts} onChange={setFProject} />
          <FilterMenu label="TEAM" value={fTeam} options={teamOpts} onChange={setFTeam} />
          <FilterMenu label="SALES OWNER" value={fOwner} options={ownerOpts} onChange={setFOwner} />
          <FilterMenu label="AGENCY" value={fAgency} options={agencyOpts} onChange={setFAgency} />
          <FilterMenu label="SOURCE" value={fSource} options={sourceOpts} onChange={setFSource} />
          <FilterMenu label="MEETING" value={fMode} options={modeOpts} onChange={setFMode} />
          <Box sx={{ flex: 1 }} />
          <Stack
            direction="row" alignItems="center" gap={0.75}
            onClick={(e) => !exporting && setExportAnchor(e.currentTarget)}
            sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', borderRadius: 1, px: 2, py: 0.9, fontSize: 12, fontWeight: 700, cursor: exporting ? 'default' : 'pointer', opacity: exporting ? 0.6 : 1, '&:hover': { bgcolor: 'primary.dark' } }}
          >
            <FileDownloadRoundedIcon sx={{ fontSize: 16 }} /> {exporting ? 'Exporting…' : 'Export report'}
            <KeyboardArrowDownRoundedIcon sx={{ fontSize: 16 }} />
          </Stack>
          <Menu anchorEl={exportAnchor} open={!!exportAnchor} onClose={() => setExportAnchor(null)} sx={{ '& .MuiPaper-root': { minWidth: 200, mt: 0.5 } }}>
            <MenuItem dense onClick={doExportPdf} sx={{ fontSize: 13 }}>Export as PDF (full report)</MenuItem>
            <MenuItem dense onClick={doExportCsv} sx={{ fontSize: 13 }}>Export as CSV (metrics)</MenuItem>
          </Menu>
        </Stack>
      </Box>

      {/* A failed source read is swallowed so the rest of the dashboard still draws — but it is
          never presented as a zero. This page's own header says every figure on it is live. */}
      {data?.incomplete && (
        <IncompleteNotice missing={data.missing} onReload={() => setReloadKey((k) => k + 1)} />
      )}
      {/* The three figures every report carries. The range comes from what the backend RESOLVED
          (`data.range`), not from the filter state — the presets here are resolved server-side, so
          `dateFrom`/`dateTo` are empty on "today" and the strip would quietly show a different
          period from the page around it. "All time" has no range to give it, so it is left off. */}
      {data && !data.range.all && datePreset !== 'all' && (
        <PeriodSnapshot from={data.range.from} to={data.range.to} />
      )}

      {error && <LoadError what="the CRM 360° report" error={error} onRetry={() => setReloadKey((k) => k + 1)} />}
      {loading && !data && !error && <CardSkeleton count={6} height={160} />}

      {/* the report body shows zeros for an empty period, so it is hidden while loading or when the load failed */}
      {data && (<>
      {/* ── discussion insight ── */}
      <Card sx={{ mb: 0.5 }}>
        <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">
          <Stack direction="row" alignItems="baseline" gap={1}>
            <Box component="span" sx={{ fontFamily: 'ui-monospace,Menlo,monospace', fontWeight: 700, fontSize: 10, color: 'warning.main' }}>{discussion.reduce((s, [, n]) => s + n, 0)}</Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Purpose of Visit</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.disabled' }}>why they came · {periodShort}</Typography>
          </Stack>
          <Stack direction="row" gap={1.1} flexWrap="wrap">
            {discussion.length === 0 && <Typography sx={{ fontSize: 12, color: 'text.disabled' }}>No purpose data in this period.</Typography>}
            {discussion.map(([name, n], i) => (
              <Stack key={name} direction="row" alignItems="baseline" gap={1} sx={{ bgcolor: i === 0 ? alpha(h.gold, 0.12) : 'transparent', border: '1px solid', borderColor: i === 0 ? alpha(h.gold, 0.5) : 'divider', borderRadius: 999, px: 1.75, py: 0.85 }}>
                <Typography sx={{ fontSize: 12 }}>{name}</Typography>
                <Typography sx={{ fontSize: 12, fontWeight: 700, fontFamily: 'ui-monospace,Menlo,monospace', color: 'warning.dark' }}>{n}</Typography>
              </Stack>
            ))}
          </Stack>
        </Stack>
      </Card>

      {/* "Today at a glance" KPI grid removed from the dashboard (kept in the exported report). */}

      {/* ── 01 visitor flow ── */}
      <SectionHead no="01" title={`Visitor flow — who came in ${periodShort}`} color={h.blue} />
      <Box sx={{ overflowX: 'auto' }}>
        <Box sx={{ minWidth: 1180, display: 'grid', gridTemplateColumns: '360px 1fr', gap: 3.5, alignItems: 'start' }}>

          {/* left column: agency visits by name + new agency visits, each auto-sized to its own content */}
          <Stack spacing={2.5}>
            <DetailTable
              minWidth={0}
              head={<Box><Typography sx={{ fontSize: 13, fontWeight: 700 }}>Agency visits by name</Typography></Box>}
              cols={[{ label: 'Agency Name', w: '1.3fr' }, { label: 'Come with customer', align: 'center', w: '.85fr' }, { label: 'Come without customer', align: 'center', w: '.85fr' }]}
              rows={agencyVisitsRows}
            />
            <NewAgencyTable rows={data?.newAgencyBranch?.picPurpose ?? []} period={periodShort} onRow={setPicModal} />
          </Stack>

          {/* right: flow */}
          <Box>
            {/* total visitor hero */}
            <Box sx={{ maxWidth: 440, mx: 'auto', bgcolor: 'background.paper', color: 'text.primary', border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2.25 }}>
              <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.16em', color: 'text.secondary', textAlign: 'center' }}>TOTAL VISITORS</Typography>
              <Typography sx={{ fontSize: 44, fontWeight: 700, textAlign: 'center', lineHeight: 1.05, mt: 0.5 }}>{heroTotal}</Typography>
              <Typography sx={{ fontSize: 11, color: h.green, textAlign: 'center' }}>visitors · {periodShort}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, mt: 1.75 }}>
                {[['● REGISTERED AGENCY', heroAgency, h.blue], ['● DIRECT CUSTOMER', heroCustomer, h.gold]].map(([lab, val, col]) => (
                  <Box key={lab as string} sx={{ bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', borderRadius: 1.25, p: 1.5, textAlign: 'center' }}>
                    <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.1em', color: col as string }}>{lab}</Typography>
                    <Typography sx={{ fontSize: 26, fontWeight: 700, mt: 0.5 }}>{val}</Typography>
                  </Box>
                ))}
              </Box>
              {/* all three meeting types are counted in the flow — this is how they split */}
              <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.12em', color: 'text.secondary', textAlign: 'center', mt: 1.75 }}>
                BY MEETING TYPE{mm?.filter ? ' · FILTERED' : ''}
              </Typography>
              <ModeLine t={mm?.all} dense />
            </Box>

            {/* two branches — sized to content (no forced equal-height stretch), divider spans the row */}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 2px 1fr', gap: 3, mt: 3, alignItems: 'start' }}>
              {/* agency branch */}
              <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontFamily: 'ui-monospace,Menlo,monospace', fontSize: 11, letterSpacing: '.12em', color: 'primary.main', textAlign: 'center', fontWeight: 700, mb: 1.25 }}>AGENCY BRANCH</Typography>
                {/* overview: all agency visits split with / without appointment */}
                <Card title="W &amp; W/O Appointment" sx={{ height: 'auto' }}>
                  <Donut tight center={String(abApptTotal)} label="AGENCY" segments={[
                    { name: 'W Appt.', value: abApptWith, pct: pct(abApptWith, abApptTotal || 1), color: h.green },
                    { name: 'W/O Appt.', value: abApptWithout, pct: pct(abApptWithout, abApptTotal || 1), color: h.blue },
                  ]} />
                  <ModeLine t={mm?.agency} dense />
                </Card>
                {/* Two lanes stacked: With Appointment · Without Appointment — each = bring/not donut + PIC·Purpose */}
                {AGENCY_LANES.map((lane) => {
                  const br = ab?.brought[lane.key] ?? { yes: 0, no: 0, blank: 0 };
                  const brTotal = br.yes + br.no;
                  const rows = ab?.picPurpose[lane.key] ?? [];
                  return (
                    <Card key={lane.key} sx={{ mt: 2.5, height: 'auto' }}>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>{lane.label}</Typography>
                      <Donut tight size={92} center={String(brTotal)} label="TOTAL" segments={[
                        { name: 'Bring Customer', value: br.yes, pct: pct(br.yes, brTotal || 1), color: h.blue },
                        { name: 'Not Bring Customer', value: br.no, pct: pct(br.no, brTotal || 1), color: h.gold },
                      ]} />
                      {br.blank > 0 && (
                        <Typography sx={{ fontSize: 10.5, color: 'text.disabled', mt: 1 }}>Not recorded: {br.blank} <Box component="span" sx={{ opacity: 0.7 }}>(bring-customer answer not yet filled)</Box></Typography>
                      )}
                      {/* the customer the agency brought — new or existing */}
                      <KindLine label="Customer brought" k={ab?.broughtKind?.[lane.key]} />
                      <Typography sx={{ fontSize: 10, letterSpacing: '.1em', color: 'text.disabled', fontWeight: 700, mt: 2, mb: 0.5 }}>PIC · PURPOSE</Typography>
                      {rows.length === 0 ? (
                        <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>No agency visits {periodShort}.</Typography>
                      ) : (
                        <Box sx={{ overflowX: 'auto' }}>
                          <Box sx={{ minWidth: 340 }}>
                            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 74px 1.7fr 40px', gap: 0.75, fontSize: 9.5, letterSpacing: '.04em', color: 'text.disabled', fontWeight: 700, pb: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                              <Box>PIC</Box><Box sx={{ textAlign: 'center', lineHeight: 1.15 }}>BRING CUSTOMER</Box><Box>PURPOSE</Box><Box sx={{ textAlign: 'right' }}>QTY</Box>
                            </Box>
                            {rows.map((r, i) => (
                              <Box key={i} onClick={() => r.visits.length && setPicModal({ pic: r.pic, purpose: r.purpose, visits: r.visits })}
                                sx={{ display: 'grid', gridTemplateColumns: '1fr 74px 1.7fr 40px', gap: 0.75, fontSize: 11, py: 0.6, borderTop: i ? '1px solid' : 0, borderColor: 'divider', alignItems: 'center', cursor: r.visits.length ? 'pointer' : 'default', borderRadius: 0.5, '&:hover': r.visits.length ? { bgcolor: 'action.hover' } : undefined }}>
                                <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.pic}>{r.pic}</Box>
                                <Box sx={{ textAlign: 'center' }}>{custMark(r.customer)}</Box>
                                <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.purpose}>{r.purpose}</Box>
                                <Box sx={{ textAlign: 'right', fontFamily: 'ui-monospace,Menlo,monospace', fontWeight: 700, color: qtyColor(r.visits) }}
                                  title={`${qtyDone(r.visits)} of ${r.count} reports completed`}>{qtyDone(r.visits)}/{r.count}</Box>
                              </Box>
                            ))}
                          </Box>
                        </Box>
                      )}
                    </Card>
                  );
                })}
              </Box>

              {/* divider — spans the full row height */}
              <Box sx={{ bgcolor: 'warning.main', width: 2, alignSelf: 'stretch', borderRadius: 1, opacity: 0.55 }} />

              {/* customer branch */}
              <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontFamily: 'ui-monospace,Menlo,monospace', fontSize: 11, letterSpacing: '.12em', color: 'warning.main', textAlign: 'center', fontWeight: 700, mb: 1.25 }}>DIRECT CUSTOMER BRANCH</Typography>
                {/* Overview — Online · Call · Walk-in (laid out like the Agency "W & W/O Appointment" card) */}
                <Card sx={{ height: 'auto' }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 700, textAlign: 'center' }}>Direct Customers</Typography>
                  <Donut tight center={String(vfCustTotal)} label="CUSTOMER" segments={[
                    { name: 'Online', value: vf.customers.online, pct: pct(vf.customers.online, vfCustTotal || 1), color: h.blue },
                    { name: 'Call', value: vfCall, pct: pct(vfCall, vfCustTotal || 1), color: h.purple },
                    { name: 'Walk-in', value: vf.customers.walkin, pct: pct(vf.customers.walkin, vfCustTotal || 1), color: h.green },
                  ]} />
                  <ModeLine t={mm ? { marina_office: mm.online.marina_office + mm.call.marina_office + mm.walkin.marina_office, online_meeting: mm.online.online_meeting + mm.call.online_meeting + mm.walkin.online_meeting, project_visit: mm.online.project_visit + mm.call.project_visit + mm.walkin.project_visit } : undefined} dense />
                </Card>
                {/* Online and Call lanes — each: With / Without Appointment, New / Existing, then PIC · Purpose */}
                {DIRECT_LANES.map((lane) => {
                  const d = db?.[lane.key] ?? emptyLane;
                  const tot = d.appt.with + d.appt.without;
                  return (
                    <Card key={lane.key} sx={{ mt: 2.5, height: 'auto' }}>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>{lane.label}</Typography>
                      <Donut tight size={92} center={String(tot)} label="TOTAL" segments={[
                        { name: 'W Appt.', value: d.appt.with, pct: pct(d.appt.with, tot || 1), color: h.green },
                        { name: 'W/O Appt.', value: d.appt.without, pct: pct(d.appt.without, tot || 1), color: lane.color },
                      ]} />
                      <KindLine label="With appointment" k={d.kind.with} />
                      <KindLine label="Without appointment" k={d.kind.without} />
                      <ModeLine t={mm?.[lane.key]} dense />
                      {lane.key === 'online' && (
                        <Box sx={{ mt: 2 }}>
                          <Typography sx={{ fontSize: 10, letterSpacing: '.1em', color: 'text.disabled', fontWeight: 700, mb: 0.5 }}>ONLINE CHANNELS · {channels.total}</Typography>
                          {channels.items.length === 0 ? (
                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>No online visits {periodShort}.</Typography>
                          ) : (
                            <Box sx={{ overflowX: 'auto' }}>
                              <Stack direction="row" alignItems="flex-end" justifyContent="center" gap={1.25} sx={{ minWidth: 'min-content', px: 1 }}>
                                {channels.items.map((c) => (
                                  <Stack key={c.key} alignItems="center" sx={{ width: 40, flex: 'none' }}>
                                    <Typography sx={{ fontSize: 11, fontWeight: 700, fontFamily: 'ui-monospace,Menlo,monospace', mb: 0.4 }}>{c.count}</Typography>
                                    <Box sx={{ width: 22, height: 90, display: 'flex', alignItems: 'flex-end' }}>
                                      <Box sx={{ width: '100%', height: `${Math.max(6, (c.count / channelMax) * 100)}%`, bgcolor: channelColor(c.key), borderRadius: '3px 3px 0 0' }} />
                                    </Box>
                                    <Typography sx={{ fontSize: 9.5, color: 'text.secondary', textAlign: 'center', mt: 0.6, lineHeight: 1.2, height: 24, overflow: 'hidden' }}>{c.label}</Typography>
                                  </Stack>
                                ))}
                              </Stack>
                            </Box>
                          )}
                        </Box>
                      )}
                      <Box sx={{ mt: 2 }}>
                        <CustomerPurposeTable title="Purpose and PIC" sub={`${lane.label.toLowerCase()} customers`} rows={data?.customerBranch?.picPurpose[lane.key] ?? []} period={periodShort} onRow={setPicModal} bare />
                      </Box>
                    </Card>
                  );
                })}
                {/* Walk-in — no appointment by definition, so New / Old only */}
                <Card sx={{ mt: 2.5, height: 'auto' }}>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>Walk-in <Box component="span" sx={{ fontWeight: 400, color: 'text.disabled' }}>· without appointment</Box></Typography>
                  <Donut tight size={92} center={String(vfWalkTotal)} label="WALK-IN" segments={[{ name: 'Old Customer', value: vf.walkinKind.old, pct: pct(vf.walkinKind.old, vfWalkTotal || 1), color: h.blue }, { name: 'New Customer', value: vf.walkinKind.new, pct: pct(vf.walkinKind.new, vfWalkTotal || 1), color: h.gold }]} />
                  {(db?.walkin.kind.blank ?? 0) > 0 && (
                    <Typography sx={{ fontSize: 10.5, color: 'text.disabled', mt: 1 }}>Not recorded: {db?.walkin.kind.blank}</Typography>
                  )}
                  <ModeLine t={mm?.walkin} dense />
                  <Box sx={{ mt: 2 }}>
                    <CustomerPurposeTable title="Purpose and PIC" sub="walk-in customers" rows={data?.customerBranch?.picPurpose.walkin ?? []} period={periodShort} onRow={setPicModal} bare />
                  </Box>
                </Card>
              </Box>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* ── 02 room status ── */}
      <SectionHead no="02" title="Information of Holding, Reservation and Online Leads" color={h.gold} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.2fr 1.5fr 0.8fr' }, gap: 2.75, alignItems: 'start' }}>
        {/* One bucket on the board -> one panel here (owner, 2026-09-28). The Holding vs Reservation
            split stays visible, because each deal still carries which of the two it is. */}
        <Card title="Holding / Reservation" right={<CountPill tone="blue">{hrValueB}</CountPill>}>
          <Stack direction="row" alignItems="baseline" gap={1.5} sx={{ mt: 0.5 }}>
            <Typography sx={{ fontSize: 32, fontWeight: 700, lineHeight: 1 }}>{hrTotal}</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>in the bucket now · {hrValueB} value</Typography>
          </Stack>
          <Stack direction="row" gap={2} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: 11.5 }}><b>{hrHolding}</b> Holding</Typography>
            <Typography sx={{ fontSize: 11.5 }}><b>{hrReservation}</b> Reservation</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>New {hrKind.new} · Existing {hrKind.existing}</Typography>
          </Stack>
          <Box sx={{ display: 'grid', gap: 1.1, mt: 1.75 }}>
            <SplitBar label="Agency" value={hrSource.agency} segs={[{ pct: pctI(hrSource.agency, hrSrcTotal), color: h.gold }]} />
            <SplitBar label="Walk-in" value={hrSource.walkin} segs={[{ pct: pctI(hrSource.walkin, hrSrcTotal), color: h.green }]} />
            <SplitBar label="Online" value={hrSource.online} segs={[{ pct: pctI(hrSource.online, hrSrcTotal), color: h.blue }]} />
            <SplitBar label="Call" value={hrSource.call} segs={[{ pct: pctI(hrSource.call, hrSrcTotal), color: h.purple }]} />
          </Box>
        </Card>

        {/* Online Lead Stage — relocated from the Customer Branch; wider (9 categories) */}
        <Card title="Online Lead Stage" sx={{ height: 'auto' }}>
          <Stack direction="row" alignItems="flex-end" justifyContent="center" gap={0.75} sx={{ height: 96, mt: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
            {stages.map((s) => <Box key={s.n} sx={{ width: 18, height: `${(s.v / stageMax) * 100}%`, bgcolor: s.c }} />)}
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '8px 10px', mt: 1.75 }}>
            {stages.map((s) => (
              <Stack key={s.n} direction="row" alignItems="center" gap={0.75}>
                <Box sx={{ width: 9, height: 9, bgcolor: s.c, flex: 'none' }} />
                <Typography sx={{ fontSize: 11 }}>{s.n}</Typography>
                <Typography sx={{ fontSize: 10.5, color: 'text.secondary', fontFamily: 'ui-monospace,Menlo,monospace' }}>{s.v}</Typography>
              </Stack>
            ))}
          </Box>
        </Card>

        <Card gno="26" title="Potential value" right={<CountPill tone="blue">pipeline</CountPill>} sx={{ justifyContent: 'center' }}>
          <Stack alignItems="center" justifyContent="center" sx={{ flex: 1, py: 2 }}>
            <Typography sx={{ fontSize: 38, fontWeight: 700, color: 'primary.main' }}>{pipelineValueB}</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.5 }}>active pipeline value</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1.25 }}>
              across <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{opportunities.toLocaleString()}</Box>
              {' '}{opportunities === 1 ? 'opportunity' : 'opportunities'}
            </Typography>
            <Typography sx={{ fontSize: 10.5, color: 'text.disabled', mt: 0.25 }}>deals still open — neither won nor lost</Typography>
            {!!rentalOpportunities && (
              <Typography sx={{ fontSize: 10.5, color: 'text.secondary', mt: 1 }}>
                + {moneyScreen(rentalPipelineValue)} rental ({rentalOpportunities} of the above)
              </Typography>
            )}
          </Stack>
        </Card>
      </Box>

      {/* One table, with the status on each row — the two lists were the same column on the board. */}
      <DetailTable
        head={<><Box sx={{ flex: 1 }}><Typography sx={{ fontSize: 13, fontWeight: 700 }}>Holding / Reservation — detail</Typography><Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.4 }}>Units in the bucket now, largest value first{hrRows.length < hrTotal ? ` · showing ${hrRows.length} of ${hrTotal}` : ''}</Typography></Box><CountPill>{hrTotal} total</CountPill></>}
        cols={[{ label: 'Status', w: '.7fr' }, { label: 'Agency Name', w: '1.2fr' }, { label: 'Customer', w: '1.2fr' }, { label: 'Project', w: '1.1fr' }, { label: 'Room', align: 'right', w: '.7fr' }, { label: 'Value', align: 'right', w: '.8fr' }]}
        rows={hrRows}
      />

      {/* ── 03 demand ── */}
      <SectionHead no="03" title="Demand — interested project vs. quota" color={h.green} />
      <Card sx={{ maxWidth: 1120, mx: 'auto' }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, textAlign: 'center' }}>Interested Project vs. Quota</Typography>
        <Typography sx={{ fontSize: 11, color: 'text.secondary', textAlign: 'center', mt: 0.4 }}>Quota category interest by project</Typography>
        {demand.length === 0 ? (
          <Typography sx={{ fontSize: 12, color: 'text.secondary', textAlign: 'center', py: 5 }}>
            No interested project recorded {periodShort}
          </Typography>
        ) : (<>
        <Box sx={{ display: 'grid', gridTemplateColumns: '34px 1fr', mt: 2.25 }}>
          <Stack justifyContent="space-between" sx={{ height: 230, pr: 1, textAlign: 'right', fontFamily: 'ui-monospace,Menlo,monospace', fontSize: 10.5, color: 'text.disabled' }}>
            {yTicks.map((n, i) => <Box key={i}>{n}</Box>)}
          </Stack>
          <Box sx={{ position: 'relative', height: 230, borderBottom: '1px solid', borderColor: 'text.disabled' }}>
            {[0, 25, 50, 75].map((t) => <Box key={t} sx={{ position: 'absolute', left: 0, right: 0, top: `${t}%`, height: '1px', bgcolor: 'divider' }} />)}
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: 'repeat(6,1fr)' }}>
              {demand.map((col) => (
                <Stack key={col.name} direction="row" alignItems="flex-end" justifyContent="center" gap={0.9}>
                  {col.bars.map((v, i) => <Box key={i} sx={{ width: 18, height: `${(v / demandMax) * 100}%`, bgcolor: quotaCats[i].c }} />)}
                </Stack>
              ))}
            </Box>
          </Box>
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', pt: 1, pl: '34px' }}>
          {demand.map((col) => <Typography key={col.name} sx={{ fontSize: 11.5, fontWeight: 600, textAlign: 'center' }}>{col.name}</Typography>)}
        </Box>
        <Stack direction="row" justifyContent="center" gap={2.75} flexWrap="wrap" sx={{ mt: 2 }}>
          {quotaCats.map((q) => (
            <Stack key={q.n} direction="row" alignItems="center" gap={0.9}><Box sx={{ width: 10, height: 10, bgcolor: q.c }} /><Typography sx={{ fontSize: 11.5 }}>{q.n}</Typography></Stack>
          ))}
        </Stack>
        </>)}
      </Card>
      </>)}

      {picModal && (
        <PicVisitModal pic={picModal.pic} purpose={picModal.purpose} period={periodShort} visits={picModal.visits} onClose={() => setPicModal(null)} />
      )}
    </Box>
  );
}
