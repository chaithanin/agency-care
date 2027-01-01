import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Chip, Divider, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { Add, EventNote, Insights } from '@mui/icons-material';
import { errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import {
  DISPLAY_STATUS, DisplayStatus, GalleryAppointment, GalleryStats, GalleryToday, MEETING_MODES,
  Rate, apptKindColor, apptKindLabel, arrivalLabel, bkkDate, bkkTime, canArriveNow, galleryApi,
  sourceLabel,
} from '../api/galleryAppointments';
import { apptWho, isGalleryAppointment, oldAppointmentLink } from '../api/appointmentKinds';
// Separate module on purpose — see the note in todayTiles.ts: it must stay importable from a test
// that cannot load the axios client.
import { TILE_LABEL, tileMatches, type TodayTile } from '../api/todayTiles';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';
import { formatDateTime } from '../utils/format';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import GalleryAppointmentDetail from './GalleryAppointmentDetail';
import GalleryAppointmentDialog from './GalleryAppointmentDialog';
import GalleryArrivalDialog from './GalleryArrivalDialog';
import DashboardTodayVisits from './DashboardTodayVisits';
import AppointmentFigureRecords, { type FigurePick } from './AppointmentFigureRecords';
import StaffName from './StaffName';

function StatusChip({ s }: { s: DisplayStatus }) {
  const c = DISPLAY_STATUS[s];
  return <Chip size="small" label={c.label} sx={{ bgcolor: c.bg, color: c.color, fontWeight: 700, border: `1px solid ${c.color}40` }} />;
}

/** One figure: the number, what it is, and (optionally) a colour for the state it stands for. */
/**
 * One figure on the Dashboard.
 *
 * With `onClick` it becomes a button that filters the table below to the rows that figure counted.
 * Without one it stays a plain box — the tiles that cannot be filtered must not LOOK filterable,
 * because a tile that highlights on hover and then does nothing reads as a broken page.
 */
function Figure({ label, value, color, hint, onClick, active }: {
  label: string; value: number | string; color?: string; hint?: string;
  onClick?: () => void; active?: boolean;
}) {
  const body = (
    <>
      <Typography sx={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1, color: color ?? 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{label}</Typography>
    </>
  );
  const sx = {
    px: 1.5, py: 1, borderRadius: 1.5, minWidth: 92, textAlign: 'left' as const,
    bgcolor: active ? 'action.selected' : 'action.hover',
    border: '1px solid', borderColor: active ? 'primary.main' : 'transparent',
  };
  if (!onClick) return <Box sx={sx} title={hint}>{body}</Box>;
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={!!active}
      aria-label={`Show ${label} appointments`}
      title={hint}
      sx={{ ...sx, display: 'block', '&:hover': { bgcolor: 'action.selected' } }}
    >
      {body}
    </ButtonBase>
  );
}

function RateFigure({ label, r, good, onClick }: { label: string; r: Rate; good?: boolean; onClick?: () => void }) {
  const pct = r.pct == null ? '—' : `${r.pct}%`;
  const color = r.pct == null ? undefined : good ? (r.pct >= 70 ? '#15803D' : r.pct >= 40 ? '#B45309' : '#DC2626') : undefined;
  return <Figure label={`${label} · ${r.count} of ${r.of}`} value={pct} color={color} onClick={r.of > 0 ? onClick : undefined} />;
}

/**
 * A labelled horizontal bar, scaled to the largest value in its group. With `onClick` (and something
 * to show) the whole row is a button that opens the appointments it counted.
 */
function Bar({ label, value, max, color, onClick }: { label: string; value: number; max: number; color: string; onClick?: () => void }) {
  const row = (
    <Stack direction="row" alignItems="center" gap={1} sx={{ width: '100%' }}>
      <Typography sx={{ fontSize: 12, width: 112, flex: 'none', textAlign: 'left' }}>{label}</Typography>
      <Box sx={{ flex: 1, height: 10, bgcolor: 'action.hover', borderRadius: 5, overflow: 'hidden' }}>
        <Box sx={{ width: `${max ? (value / max) * 100 : 0}%`, height: '100%', bgcolor: color, borderRadius: 5 }} />
      </Box>
      <Typography sx={{ fontSize: 12, fontWeight: 700, width: 32, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Stack>
  );
  if (!onClick || !value) return row;
  return (
    <ButtonBase onClick={onClick} aria-label={`Show the ${value} ${label} appointments`}
      sx={{ display: 'block', width: '100%', borderRadius: 1, px: 0.5, mx: -0.5, py: 0.25, '&:hover': { bgcolor: 'action.hover' } }}>
      {row}
    </ButtonBase>
  );
}

const PERIODS = [
  { key: '7', label: '7 days', days: 7 },
  { key: '30', label: '30 days', days: 30 },
  { key: '90', label: '90 days', days: 90 },
];

/**
 * Dashboard → Today's Appointments (gallery appointments), today's figures, and the figures for a
 * period. Anyone internal can book or record an arrival from here; the row opens the appointment.
 */
/**
 * Is the appointments half of the "Today" card shown? (owner, 2026-11-10: "เอา APPOINTMENTS (0)
 * ออกเลย" / "ซ่อนไว้ยังไม่ต้องแสดง".)
 *
 * HIDDEN, NOT DELETED, and the distinction is the owner's: "ยังไม่ต้องแสดง" is "not yet", so the
 * block has to come back by flipping this one line rather than by writing it again.
 *
 * Why it is off: measured over thirty days this company books THREE appointments. Their day is in
 * visit plans, which the block above holds. So this half read (0) on roughly twenty-seven days in
 * thirty — correctly — and a correct zero taking up half the card is what got it reported as "no
 * rows" twice, first as a permission bug and then as a missing list.
 *
 * What is given up while it is off, said out loud rather than discovered later:
 *   - on the ~3 days a month that DO have an appointment, it is not on the dashboard
 *   - "New appointment" and "All appointments" are gone from here; booking is /appointments
 *   - the arrival button on a row goes with them, so arrivals are recorded on /appointments
 * The 30-day block below is a separate Paper and is NOT affected — the figures, funnel and
 * breakdowns still read every appointment.
 *
 * Turning it back on is this line and nothing else: the fetch, the realtime refresh and the
 * render all read it.
 */
const SHOW_TODAY_APPOINTMENTS = false;

export default function DashboardAppointments({ search = '' }: { search?: string }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const canWrite = !!user?.role && !['read_only', 'agency_user'].includes(user.role);
  const [today, setToday] = useState<GalleryToday | null>(null);
  const [todayErr, setTodayErr] = useState<string | null>(null);
  const [period, setPeriod] = useState('30');
  const [stats, setStats] = useState<GalleryStats | null>(null);
  const [statsErr, setStatsErr] = useState<string | null>(null);
  // the appointment opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [openId, setOpenId] = usePageState<string | null>('dashAppointments.open', null, { step: true });
  const [arriving, setArriving] = useState<GalleryAppointment | null>(null);
  const [booking, setBooking] = useState(false);
  /**
   * Which figure the table below is showing, or null for all of today.
   *
   * Filtering the table rather than navigating somewhere: `figures` and `items` arrive in the same
   * payload, and the server stamps each item with the same `display` it counted by — so the rows a
   * tile reveals are, by construction, the rows that tile counted. A link to another screen would
   * have had to re-derive the set from a different query, and the first time the two disagreed
   * nobody could have said which was right.
   */
  const [tile, setTile] = useState<TodayTile | null>(null);
  /**
   * The figure of the period block whose appointments are open (owner, 2026-12-29: "make this
   * dashboard interactive: when we click it show us the data information and report list of the
   * figures we click on"). A step of the history: Back closes it, and Back from an appointment opened
   * out of it finds it open.
   */
  const [figure, setFigure] = usePageState<FigurePick | null>('dashAppointments.figure', null, { step: true });

  const loadToday = useCallback(() => {
    // Hidden means not fetched. Rendering nothing but still calling the endpoint on every
    // dashboard open — and again on every `appointments` realtime event — would be a request
    // whose answer nobody can see.
    if (!SHOW_TODAY_APPOINTMENTS) return;
    setTodayErr(null);
    galleryApi.today().then(setToday).catch((e) => setTodayErr(errMsg(e)));
  }, []);
  const loadStats = useCallback(() => {
    setStatsErr(null);
    const days = PERIODS.find((p) => p.key === period)?.days ?? 30;
    const from = new Date(Date.now() - (days - 1) * 86400000);
    galleryApi.stats(bkkDate(from), bkkDate()).then(setStats).catch((e) => setStatsErr(errMsg(e)));
  }, [period]);
  useEffect(() => { loadToday(); }, [loadToday]);
  useEffect(() => { setStats(null); loadStats(); }, [loadStats]);
  useRealtime(['appointments'], () => { loadToday(); loadStats(); });

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const items = useMemo(() => (today?.items ?? []).filter((a) => {
    if (tile && !tileMatches(tile, a.display)) return false;
    if (!words.length) return true;
    // `apptKindLabel`, not `meetingModeLabel`: the latter is '' for an old-form row, so searching
    // for the kind of meeting would skip exactly those rows while still listing them unsearched.
    const hay = `${apptWho(a)} ${a.sale?.name ?? ''} ${a.apptNo} ${apptKindLabel(a)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }), [today, search, tile]); // eslint-disable-line react-hooks/exhaustive-deps

  const f = today?.figures;
  /** Clicking the active tile again clears it — the same control turns the filter off. */
  const pickTile = (t: TodayTile) => setTile((cur) => (cur === t ? null : t));
  const srcMax = stats ? Math.max(stats.bySource.agency, stats.bySource.online, stats.bySource.call) : 0;
  const modeMax = stats ? Math.max(...MEETING_MODES.map((m) => stats.byMode[m.key] ?? 0)) : 0;
  const saleMax = stats ? Math.max(0, ...stats.bySale.map((s) => s.booked)) : 0;
  const refresh = () => { loadToday(); loadStats(); };
  /** Open the appointments one period figure counted, over the period it was read for. */
  const openFigure = (p: Omit<FigurePick, 'from' | 'to'>) => stats && setFigure({ ...p, from: stats.from, to: stats.to });
  const openAppointment = (a: { id: string; meetingMode?: string | null }) =>
    (isGalleryAppointment(a) ? setOpenId(a.id) : nav(oldAppointmentLink(a.id)));

  return (
    <>
      {/* ── Today ── */}
      <Paper sx={{ p: 2, mt: 2 }}>
        <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
          <EventNote fontSize="small" color="primary" />
          {/*
            "Today", not "Today's Appointments" (owner, 2026-11-10).
            The heading now has to cover two entities. The owner read this card at (0) and took it
            for a permission bug; it was not — for a company-level role the appointment query
            applies no filter at all, so (0) was the honest count of a table this team barely uses
            (its own 30-day block read "3 Booked"). Their daily work is visit plans, which the
            block below counts. The title names what the card covers; each half keeps its OWN
            count, because one number summing appointments and visits would be a figure whose unit
            is two different things and which no list could then open honestly.

            Renamed "Today" → "Plan of today for Sales" (requested 2026-12-03). The appointments
            half is hidden (SHOW_TODAY_APPOINTMENTS), so what the card shows is the sales team's
            visit / call / text plans for the day. If that half is switched back on, this title
            stops covering the whole card and needs another look.
          */}
          <Typography variant="subtitle1" fontWeight={700}>Plan of today for Sales</Typography>
        </Stack>

        {/*
          VISITS FIRST (owner, 2026-11-10).

          The appointments half used to open this card and the owner reported it as "no rows" twice.
          It was not a fault: measured over thirty days this company books THREE appointments, so on
          roughly twenty-seven days in thirty that half reads (0) and the 0 is correct. Their daily
          work is visit plans, which is what the block below the fold was holding.

          So the first thing on the card is now the half that has the day's work in it, and the
          appointments half keeps its place underneath — honest either way, but no longer opening
          with a correct zero that reads as a broken page.
        */}
        <DashboardTodayVisits search={search} />

        {SHOW_TODAY_APPOINTMENTS && <>
        <Divider sx={{ my: 2 }} />

        <Stack direction="row" alignItems="center" gap={1} mb={1} flexWrap="wrap">
          <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>
            APPOINTMENTS ({items.length})
          </Typography>
          {/* These two act on appointments only, so they travel with that half rather than sitting
              in the card header, where they would now hang above the visits block and read as
              controls for it. */}
          <Box flex={1} />
          <Button size="small" component={Link} to="/appointments?view=list">All appointments</Button>
          {canWrite && <Button size="small" variant="contained" startIcon={<Add />} onClick={() => setBooking(true)}>New appointment</Button>}
        </Stack>

        {todayErr ? <LoadError compact what="today's appointments" error={todayErr} onRetry={loadToday} />
          : !today ? <LinearProgress />
          : (
            <>
              <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
                <Figure label="Booked" value={f!.booked} onClick={() => pickTile('booked')} active={tile === 'booked'} />
                <Figure label="Arrived" value={f!.arrived} color={DISPLAY_STATUS.arrived.color} onClick={() => pickTile('arrived')} active={tile === 'arrived'} />
                <Figure label="Still to come" value={f!.toCome} color={DISPLAY_STATUS.upcoming.color} onClick={() => pickTile('toCome')} active={tile === 'toCome'} />
                <Figure label="Late" value={f!.late} color={f!.late ? DISPLAY_STATUS.late.color : undefined} hint="Start time passed, not arrived yet — a label only; nothing is marked automatically" onClick={() => pickTile('late')} active={tile === 'late'} />
                <Figure label="No-show" value={f!.noShow} onClick={() => pickTile('noShow')} active={tile === 'noShow'} />
                <Figure label="Cancelled" value={f!.cancelled} onClick={() => pickTile('cancelled')} active={tile === 'cancelled'} />
                {/* No onClick: these were booked for today and moved AWAY, so they are not in
                    `items` and a click could only ever empty the table. Left as a plain figure
                    rather than a control that does nothing. */}
                <Figure label="Moved to another day" value={f!.movedAway} hint="First booked for today, then postponed" />
              </Stack>

              {/* Says what the table is showing, and how to get back. Without it a filtered table
                  is indistinguishable from a quiet day — the same failure the scope notice on the
                  visit reports exists for. */}
              {tile && (
                <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
                  <Chip
                    size="small"
                    color="primary"
                    label={`Showing: ${TILE_LABEL[tile]}`}
                    onDelete={() => setTile(null)}
                  />
                  <Button size="small" onClick={() => setTile(null)}>Show all of today</Button>
                </Stack>
              )}
              <Box sx={{ maxHeight: 360, overflow: 'auto' }}>
                <Table size="small" stickyHeader sx={{ minWidth: 720 }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
                    <TableCell>Time</TableCell><TableCell>Customer</TableCell><TableCell>Source</TableCell>
                    <TableCell>Meeting</TableCell><TableCell>Salesperson</TableCell><TableCell>Status</TableCell><TableCell align="right" />
                  </TableRow></TableHead>
                  <TableBody>
                    {items.length === 0 ? (
                      <TableRow><TableCell colSpan={7} sx={{ p: 0 }}>
                        {/* A filtered-empty table is not the same fact as an empty day, and must
                            not borrow its wording — "No appointments today" under an active
                            filter is simply false. */}
                        {tile
                          ? <EmptyState title={`No ${TILE_LABEL[tile].toLowerCase()} appointments today`} message="Pick another figure above, or Show all of today." />
                          : words.length
                          ? <EmptyState title="No matching appointments" message="Try different search words, or clear the search." />
                          : <EmptyState title="No appointments today" message="Book one with New appointment — it shows here on its day." />}
                      </TableCell></TableRow>
                    ) : items.map((a) => (
                      // An old-form appointment cannot be opened in the gallery dialog — it reads
                      // /gallery-appointments/:id, which refuses it — so that row goes to the
                      // Appointments page, which knows both kinds. This table has held those rows
                      // since #315 widened today(); until now every one of them opened a dialog
                      // that could only show an error.
                      <TableRow key={a.id} hover sx={{ cursor: 'pointer', opacity: a.display === 'cancelled' ? 0.6 : 1 }}
                        onClick={() => openAppointment(a)}>
                        <TableCell sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{bkkTime(a.startTime)}</TableCell>
                        <TableCell>{apptWho(a)}</TableCell>
                        <TableCell>{sourceLabel(a)}</TableCell>
                        <TableCell><Chip size="small" label={apptKindLabel(a)} sx={{ bgcolor: apptKindColor(a), color: '#fff', fontWeight: 600 }} /></TableCell>
                        <TableCell>
                          {/* Appointment.sale is a LOGIN (gallery-appointment.service.ts) */}
                          <StaffName name={a.sale?.name} userId={a.sale?.id} inline />
                          {a.coSales.length ? ` +${a.coSales.length}` : ''}
                        </TableCell>
                        <TableCell><StatusChip s={a.display} /></TableCell>
                        <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                          {canWrite && canArriveNow(a) && (
                            <Button size="small" variant="outlined" color="success" onClick={() => setArriving(a)}>
                              {arrivalLabel(a)}
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </>
          )}
        </>}

      </Paper>

      {/* ── Period ── */}
      <Paper sx={{ p: 2, mt: 2 }}>
        <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
          <Insights fontSize="small" color="primary" />
          <Typography variant="subtitle1" fontWeight={700}>Appointments — last {PERIODS.find((p) => p.key === period)?.label}</Typography>
          <Box flex={1} />
          <ToggleButtonGroup size="small" exclusive value={period} onChange={(_, v) => v && setPeriod(v)}>
            {PERIODS.map((p) => <ToggleButton key={p.key} value={p.key}>{p.label}</ToggleButton>)}
          </ToggleButtonGroup>
        </Stack>

        {statsErr ? <LoadError compact what="the appointment figures" error={statsErr} onRetry={loadStats} />
          : !stats ? <LinearProgress />
          : stats.booked === 0 ? (
            <EmptyState title="No appointments in this period" message="Figures appear once appointments are booked." />
          ) : (
            <Stack spacing={2.5}>
              <Stack direction="row" gap={1} flexWrap="wrap">
                {/* Each opens the appointments it counted; a rate opens the ones it counted and can
                    switch to all it was counted over. A 0 stays a plain figure: nothing to open. */}
                <Figure label="Booked" value={stats.booked} hint="Every appointment booked in this period, cancelled ones included"
                  onClick={() => openFigure({ figure: 'booked', title: `Booked · ${stats.booked}` })} />
                <RateFigure label="Show-up" r={stats.showUp} good
                  onClick={() => openFigure({
                    figure: 'arrived', title: `Show-up · ${stats.showUp.count} of ${stats.showUp.of}`,
                    over: { figure: 'due', counted: `${stats.showUp.count} arrived`, all: `All ${stats.showUp.of} due` },
                  })} />
                <RateFigure label="Postponed" r={stats.postponeRate}
                  onClick={() => openFigure({
                    figure: 'postponed', title: `Postponed · ${stats.postponeRate.count} of ${stats.postponeRate.of}`,
                    over: { figure: 'booked', counted: `${stats.postponeRate.count} postponed`, all: `All ${stats.postponeRate.of} booked` },
                  })} />
                <RateFigure label="Cancelled" r={stats.cancelRate}
                  onClick={() => openFigure({
                    figure: 'cancelled', title: `Cancelled · ${stats.cancelRate.count} of ${stats.cancelRate.of}`,
                    over: { figure: 'booked', counted: `${stats.cancelRate.count} cancelled`, all: `All ${stats.cancelRate.of} booked` },
                  })} />
                <Figure label="No-show" value={stats.noShow}
                  onClick={stats.noShow ? () => openFigure({ figure: 'noShow', title: `No-show · ${stats.noShow}` }) : undefined} />
              </Stack>

              {/* appointment → arrived → deal */}
              <Box>
                <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>FROM APPOINTMENT TO DEAL</Typography>
                <Stack direction="row" alignItems="center" gap={1} mt={0.75} flexWrap="wrap">
                  {([
                    ['Booked', stats.funnel.booked, 'live'],
                    ['Arrived', stats.funnel.arrived, 'arrived'],
                    ['Deal opened after arrival', stats.funnel.deal, 'deal'],
                    ['Sold', stats.funnel.sold, 'sold'],
                  ] as const).map(([label, n, key], i) => {
                    const step = (
                      <>
                        <Typography component="span" sx={{ fontWeight: 700, mr: 0.75, fontVariantNumeric: 'tabular-nums' }}>{n}</Typography>
                        <Typography component="span" sx={{ fontSize: 12, color: 'text.secondary' }}>{label}</Typography>
                      </>
                    );
                    const box = { px: 1.5, py: 0.75, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' };
                    return (
                      <Stack key={label} direction="row" alignItems="center" gap={1}>
                        {i > 0 && <Typography color="text.disabled">→</Typography>}
                        {n ? (
                          <ButtonBase onClick={() => openFigure({ figure: key, title: `${label} · ${n}` })} aria-label={`Show the ${n} ${label} appointments`}
                            sx={{ ...box, display: 'block', '&:hover': { bgcolor: 'action.hover', borderColor: 'primary.main' } }}>
                            {step}
                          </ButtonBase>
                        ) : <Box sx={box}>{step}</Box>}
                      </Stack>
                    );
                  })}
                </Stack>
                <Typography sx={{ fontSize: 11, color: 'text.disabled', mt: 0.5 }}>
                  A deal is counted when one is opened on the same lead on or after the arrival ({stats.funnel.arrivedWithLead} of {stats.funnel.arrived} arrivals were linked to a lead).
                </Typography>
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1.2fr' }, gap: 3 }}>
                <Stack spacing={1}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>BY SOURCE</Typography>
                  <Bar label="Agency" value={stats.bySource.agency} max={srcMax} color="#2563EB"
                    onClick={() => openFigure({ figure: 'source:agency', title: `Source: Agency · ${stats.bySource.agency}` })} />
                  <Bar label="Direct · Online" value={stats.bySource.online} max={srcMax} color="#0EA5E9"
                    onClick={() => openFigure({ figure: 'source:online', title: `Source: Direct · Online · ${stats.bySource.online}` })} />
                  <Bar label="Direct · Call" value={stats.bySource.call} max={srcMax} color="#8B5CF6"
                    onClick={() => openFigure({ figure: 'source:call', title: `Source: Direct · Call · ${stats.bySource.call}` })} />
                </Stack>
                <Stack spacing={1}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>BY MEETING TYPE</Typography>
                  {MEETING_MODES.map((m) => (
                    <Bar key={m.key} label={m.short} value={stats.byMode[m.key] ?? 0} max={modeMax} color={m.color}
                      onClick={() => openFigure({ figure: `mode:${m.key}`, title: `Meeting: ${m.short} · ${stats.byMode[m.key] ?? 0}` })} />
                  ))}
                </Stack>
                <Stack spacing={1}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>BY SALESPERSON · BOOKED / ARRIVED</Typography>
                  {stats.bySale.map((s) => (
                    <ButtonBase key={s.saleId} aria-label={`Show the ${s.booked} appointments of ${s.name}`}
                      onClick={() => openFigure({ figure: `sale:${s.saleId}`, title: `${s.name} · ${s.booked} booked, ${s.arrived} arrived` })}
                      sx={{ display: 'block', width: '100%', borderRadius: 1, px: 0.5, mx: -0.5, py: 0.25, '&:hover': { bgcolor: 'action.hover' } }}>
                    <Stack direction="row" alignItems="center" gap={1}>
                      <Box sx={{ width: 112, flex: 'none', overflow: 'hidden', textAlign: 'left' }} title={s.name}>
                        {/* bySale is keyed by the appointment's salesperson, a LOGIN id */}
                        <StaffName name={s.name} userId={s.saleId} inline variant="caption" size={18} />
                      </Box>
                      <Box sx={{ flex: 1, height: 10, bgcolor: 'action.hover', borderRadius: 5, overflow: 'hidden', position: 'relative' }}>
                        <Box sx={{ position: 'absolute', inset: 0, width: `${saleMax ? (s.booked / saleMax) * 100 : 0}%`, bgcolor: 'primary.light', opacity: 0.45 }} />
                        <Box sx={{ position: 'absolute', inset: 0, width: `${saleMax ? (s.arrived / saleMax) * 100 : 0}%`, bgcolor: 'success.main' }} />
                      </Box>
                      <Typography sx={{ fontSize: 12, fontWeight: 700, width: 48, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{s.booked} / {s.arrived}</Typography>
                    </Stack>
                    </ButtonBase>
                  ))}
                </Stack>
              </Box>

              <Box>
                <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>LATEST POSTPONE AND CANCEL REASONS</Typography>
                {stats.latestReasons.length === 0 ? (
                  <Typography sx={{ fontSize: 12, color: 'text.disabled', mt: 0.5 }}>None in this period.</Typography>
                ) : (
                  <Stack spacing={0.75} mt={0.75}>
                    {stats.latestReasons.map((r, i) => (
                      <Stack key={i} direction="row" gap={1} alignItems="baseline" flexWrap="wrap">
                        <Chip size="small" label={r.action === 'cancelled' ? 'Cancelled' : 'Postponed'}
                          sx={r.action === 'cancelled' ? { bgcolor: DISPLAY_STATUS.cancelled.bg, color: DISPLAY_STATUS.cancelled.color } : { bgcolor: DISPLAY_STATUS.postponed.bg, color: DISPLAY_STATUS.postponed.color }} />
                        <Typography sx={{ fontSize: 13 }}>“{r.reason}”</Typography>
                        <Typography sx={{ fontSize: 11, color: 'text.disabled' }}>{r.apptNo} · {r.by} · {formatDateTime(r.at)}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Box>
            </Stack>
          )}
      </Paper>

      {/* before the appointment's own box, so an appointment opened from the list shows over it */}
      <AppointmentFigureRecords pick={figure} onChange={setFigure} onClose={() => setFigure(null)} onOpen={openAppointment} />
      {openId && <GalleryAppointmentDetail id={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
      {arriving && <GalleryArrivalDialog appt={arriving} onClose={() => setArriving(null)} onDone={() => { setArriving(null); refresh(); }} />}
      <GalleryAppointmentDialog open={booking} onClose={() => setBooking(false)} onSaved={() => { setBooking(false); refresh(); }} />
    </>
  );
}
