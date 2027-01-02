import { useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { Close } from '@mui/icons-material';
import { errMsg } from '../api/client';
import {
  DISPLAY_STATUS, DisplayStatus, FigureReport, GalleryAppointment, GalleryFigureRecords, apptKindColor, apptKindLabel,
  bkkDate, bkkTime, galleryApi, sourceLabel,
} from '../api/galleryAppointments';
import { apptWho } from '../api/appointmentKinds';
import { formatDate } from '../utils/format';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import StaffName from './StaffName';

/**
 * What a figure of the Dashboard's "Appointments — last N days" block opened (owner, 2026-12-29:
 * "make this dashboard interactive: when we click it show us the data information and report list
 * of the figures we click on").
 *
 * Small JSON on purpose: it is kept in the page's history (usePageState `step`), so Back closes the
 * box and Forward, or Back from an appointment opened out of it, brings it back with its rows read
 * again.
 */
export interface FigurePick {
  /** the figure's key (gallery-stats.rules.ts FIGURES, or source:/mode:/sale:) */
  figure: string;
  /** what the box is headed with: the figure's own words, as on the page */
  title: string;
  /** the period the figure was read over, Bangkok dates */
  from: string;
  to: string;
  /**
   * A rate ("Show-up · 9 of 15") counts some appointments out of others. The box opens on the ones
   * it counted and can switch to all it was counted over.
   */
  over?: { figure: string; counted: string; all: string };
  /** showing the `over` list rather than the counted one */
  showOver?: boolean;
}

type Item = GalleryAppointment & { display: DisplayStatus; report: FigureReport | null };

/** Which of the listed appointments to show, by their visit report. */
type ReportFilter = 'all' | 'done' | 'waiting';
const REPORT_FILTERS: Record<Exclude<ReportFilter, 'all'>, (a: Item) => boolean> = {
  done: (a) => !!a.report?.done,
  waiting: (a) => !!a.report && !a.report.done,
};

function ReportChip({ r }: { r: FigureReport }) {
  return (
    <Chip size="small" variant="outlined" color={r.done ? 'success' : 'warning'} sx={{ fontWeight: 700 }}
      label={`${r.done ? '✓ Report done' : 'Report waiting'}${r.photoCount ? ` · 📷 ${r.photoCount}` : ''}`} />
  );
}

/** Text cut to a few lines; the whole of it is in the appointment's box. */
const clamp = (lines: number) => ({
  display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden', wordBreak: 'break-word' as const,
});

/**
 * What happened, under each appointment (owner, 2026-12-30: "if report have how report also clear"):
 * the visit report of an arrival — done or waiting, what was talked about, the result, the next plan —
 * why a cancelled one was cancelled, and when a postponed one was first booked for. The words of a
 * report are only here for someone who may open that visit (the API leaves them out otherwise).
 */
/** Whether there is anything to say under an appointment: a report, a cancel reason, a postponement. */
const hasHappened = (a: Item) => !!a.report || a.postponeCount > 0 || (a.display === 'cancelled' && !!a.cancelReason);

function WhatHappened({ a, lines, wide = false }: { a: Item; lines: number; wide?: boolean }) {
  const r = a.report;
  const rows: [string, string][] = [];
  if (r?.mayRead) {
    if (r.topics) rows.push(['Talked about', r.topics]);
    if (r.result) rows.push(['Result', r.result]);
    const next = [r.nextPlan, r.nextDate ? day(r.nextDate) : null].filter(Boolean).join(' · ');
    if (next) rows.push(['Next plan', next]);
  }
  if (a.display === 'cancelled' && a.cancelReason) rows.push(['Why cancelled', a.cancelReason]);
  if (a.postponeCount > 0) {
    rows.push(['Postponed', `${a.postponeCount}× · first booked for ${a.originalStartTime ? `${day(bkkDate(a.originalStartTime))} ${bkkTime(a.originalStartTime)}` : '—'}`]);
  }
  if (!r && !rows.length) return null;
  return (
    <Stack direction={wide ? 'row' : 'column'} spacing={wide ? 1.5 : 0.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
      {r && <Box><ReportChip r={r} /></Box>}
      {r && !r.done && !rows.length && (
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Nothing written yet: it is completed on My Day.</Typography>
      )}
      {r && r.done && !r.mayRead && (
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Only the salespeople on this visit and managers can read it.</Typography>
      )}
      {rows.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1, rowGap: 0.25, minWidth: 0, flex: 1 }}>
          {rows.map(([label, text]) => (
            <Box key={label} sx={{ display: 'contents' }}>
              <Typography sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>{label}</Typography>
              <Typography sx={{ fontSize: 12, ...clamp(lines) }} title={text}>{text}</Typography>
            </Box>
          ))}
        </Box>
      )}
    </Stack>
  );
}

function StatusChip({ s }: { s: DisplayStatus }) {
  const c = DISPLAY_STATUS[s];
  return <Chip size="small" label={c.label} sx={{ bgcolor: c.bg, color: c.color, fontWeight: 700, border: `1px solid ${c.color}40` }} />;
}

const day = (d: string) => formatDate(`${d}T00:00:00+07:00`, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

/** The appointments behind one figure: a table on a computer, one card per appointment on a phone. */
export default function AppointmentFigureRecords({ pick, onChange, onClose, onOpen }: {
  pick: FigurePick | null;
  /** the counted / all switch of a rate, on the same step */
  onChange: (p: FigurePick) => void;
  onClose: () => void;
  /** an appointment's row was pressed */
  onOpen: (a: Item) => void;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [data, setData] = useState<GalleryFigureRecords | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  // a narrowing of what is on screen, not a step: it starts again on every list
  const [only, setOnly] = useState<ReportFilter>('all');

  const figure = pick ? (pick.showOver && pick.over ? pick.over.figure : pick.figure) : null;
  // read in an effect on the pick, not in the click that opened it: a box brought back by Back or
  // Forward has had no click (back-forward skill)
  useEffect(() => {
    if (!pick || !figure) return;
    let live = true;
    setData(null);
    setError(null);
    setOnly('all');
    galleryApi.statsRecords(figure, pick.from, pick.to)
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [figure, pick?.from, pick?.to, again]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = data?.items ?? [];
  const reports = useMemo(() => ({
    done: all.filter(REPORT_FILTERS.done).length,
    waiting: all.filter(REPORT_FILTERS.waiting).length,
  }), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pick) return null;
  const items = only === 'all' ? all : all.filter(REPORT_FILTERS[only]);
  const period = pick.from === pick.to ? day(pick.from) : `${day(pick.from)} – ${day(pick.to)}`;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" fullScreen={phone} aria-labelledby="appt-figure-title">
      <DialogTitle id="appt-figure-title" sx={{ pr: 6 }}>
        {pick.title}
        <Typography component="div" sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>
          {period}{data ? ` · ${data.total} appointment${data.total === 1 ? '' : 's'}` : ''}
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ p: phone ? 1.5 : 2 }}>
        {pick.over && (
          <ToggleButtonGroup
            size="small" exclusive sx={{ mb: 1.5, flexWrap: 'wrap' }}
            value={pick.showOver ? 'all' : 'counted'}
            onChange={(_, v) => v && onChange({ ...pick, showOver: v === 'all' })}
          >
            <ToggleButton value="counted">{pick.over.counted}</ToggleButton>
            <ToggleButton value="all">{pick.over.all}</ToggleButton>
          </ToggleButtonGroup>
        )}

        {/* the visit reports of the arrivals listed: how many are written, and a press shows just those */}
        {data && reports.done + reports.waiting > 0 && (
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', mr: 0.25 }}>Visit reports</Typography>
            {([['done', `✓ ${reports.done} done`, 'success'], ['waiting', `${reports.waiting} waiting`, 'warning']] as const).map(([k, label, color]) => (
              <Chip key={k} size="small" label={label} color={color} clickable
                variant={only === k ? 'filled' : 'outlined'} aria-pressed={only === k}
                onClick={() => setOnly(only === k ? 'all' : k)} disabled={!reports[k]} />
            ))}
            {only !== 'all' && <Chip size="small" label="Show all" onClick={() => setOnly('all')} variant="outlined" />}
          </Stack>
        )}

        {error ? <LoadError compact what="these appointments" error={error} onRetry={() => setAgain((n) => n + 1)} />
          : !data ? <LinearProgress />
          : all.length === 0 ? <EmptyState title="No appointments here" message="Nothing in this period was counted under this figure." />
          : items.length === 0 ? <EmptyState title="None here" message="No appointment in this list has a report like that." />
          : phone ? (
            <Stack spacing={1}>
              {items.map((a) => (
                <Paper key={a.id} variant="outlined" role="button" tabIndex={0} aria-label={`Open ${a.apptNo}`}
                  onClick={() => onOpen(a)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(a); }}
                  sx={{ p: 1.25, cursor: 'pointer', opacity: a.display === 'cancelled' ? 0.7 : 1, '&:hover': { bgcolor: 'action.hover' } }}>
                  <Stack direction="row" alignItems="center" gap={1} justifyContent="space-between">
                    <Typography sx={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {day(a.apptDate)} · {bkkTime(a.startTime)}
                    </Typography>
                    <StatusChip s={a.display} />
                  </Stack>
                  <Typography sx={{ fontSize: 14, fontWeight: 600, mt: 0.5 }}>{apptWho(a)}</Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1, rowGap: 0.25, mt: 0.5, fontSize: 12 }}>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Source</Typography>
                    <Typography sx={{ fontSize: 12 }}>{sourceLabel(a)}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Meeting</Typography>
                    <Typography sx={{ fontSize: 12 }}>{apptKindLabel(a) || '—'}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Salesperson</Typography>
                    <Box sx={{ fontSize: 12 }}>
                      {/* Appointment.sale is a LOGIN (gallery-appointment.service.ts) */}
                      <StaffName name={a.sale?.name} userId={a.sale?.id} inline variant="caption" size={18} />
                      {a.coSales.length ? ` +${a.coSales.length}` : ''}
                    </Box>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>No.</Typography>
                    <Typography sx={{ fontSize: 12 }}>{a.apptNo}</Typography>
                  </Box>
                  {hasHappened(a) && (
                    <Box sx={{ mt: 1, pt: 1, borderTop: '1px dashed', borderColor: 'divider' }}>
                      <WhatHappened a={a} lines={3} />
                    </Box>
                  )}
                </Paper>
              ))}
            </Stack>
          ) : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" stickyHeader sx={{ minWidth: 820 }}>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
                  <TableCell>Date</TableCell><TableCell>Time</TableCell><TableCell>Customer</TableCell><TableCell>Source</TableCell>
                  <TableCell>Meeting</TableCell><TableCell>Salesperson</TableCell><TableCell>Status</TableCell><TableCell>No.</TableCell>
                </TableRow></TableHead>
                {/* one body per appointment: its row, then what happened across the whole width under it,
                    so the report is read in full lines rather than squeezed into a column */}
                {items.map((a) => {
                  const told = hasHappened(a);
                  return (
                    <TableBody key={a.id} onClick={() => onOpen(a)}
                      sx={{
                        cursor: 'pointer', opacity: a.display === 'cancelled' ? 0.6 : 1, '&:hover': { bgcolor: 'action.hover' },
                        ...(told ? { '& > tr:first-of-type > td': { borderBottom: 0 } } : {}),
                      }}>
                      <TableRow>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(a.apptDate)}</TableCell>
                        <TableCell sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{bkkTime(a.startTime)}</TableCell>
                        <TableCell>{apptWho(a)}</TableCell>
                        <TableCell>{sourceLabel(a)}</TableCell>
                        <TableCell><Chip size="small" label={apptKindLabel(a) || '—'} sx={{ bgcolor: apptKindColor(a), color: '#fff', fontWeight: 600 }} /></TableCell>
                        <TableCell>
                          {/* Appointment.sale is a LOGIN (gallery-appointment.service.ts) */}
                          <StaffName name={a.sale?.name} userId={a.sale?.id} inline />
                          {a.coSales.length ? ` +${a.coSales.length}` : ''}
                        </TableCell>
                        <TableCell><StatusChip s={a.display} /></TableCell>
                        <TableCell sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>{a.apptNo}</TableCell>
                      </TableRow>
                      {told && (
                        <TableRow>
                          <TableCell colSpan={8} sx={{ pt: 0, pb: 1.25 }}>
                            <Box sx={{ ml: 1, pl: 1.25, borderLeft: '3px solid', borderColor: a.report ? (a.report.done ? 'success.light' : 'warning.light') : 'divider' }}>
                              <WhatHappened a={a} lines={2} wide />
                            </Box>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  );
                })}
              </Table>
            </Box>
          )}
        {data && data.total > items.length && (
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>
            Showing the newest {items.length} of {data.total}. Pick a shorter period to see the rest.
          </Typography>
        )}
      </DialogContent>
    </Dialog>
  );
}
