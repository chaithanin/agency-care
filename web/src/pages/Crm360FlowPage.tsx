import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, useTheme } from '@mui/material';
import {
  Box, Menu, MenuItem, Paper, Stack, Typography, Dialog, DialogTitle, DialogContent,
  Chip, IconButton, LinearProgress, Tooltip, ToggleButton, ToggleButtonGroup, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import { officeVisitsApi, OfficeVisit, purposeLabel, channelLabel, canEditOfficeVisit } from '../api/officeVisits';
import PhotoStrip from '../components/PhotoStrip';
import { visitsApi } from '../api/visits';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import { useAuth } from '../auth/AuthContext';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import MonthCalendar from '../components/MonthCalendar';
import IncompleteNotice from '../components/IncompleteNotice';
import PersonChip from '../components/PersonChip';
import { StaffNames, type StaffRef } from '../components/StaffName';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import { exportCsv } from '../utils/csvExport';
import { exportTableToPdf } from '../utils/exportPdf';
import { businessMonth, businessToday, shiftYmd } from '../utils/today';
import LoadError from '../components/LoadError';
import SearchField from '../components/SearchField';
import WrittenReport from '../components/WrittenReport';
import ReportMark, { reportMarkText, type ReportState } from '../components/ReportMark';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { textMatches } from '../utils/textMatch';
import PeriodSnapshot from '../components/PeriodSnapshot';
import RecordActions from '../components/RecordActions';
import RecordChat from '../components/RecordChat';
import BookingQuotationsPanel from '../components/BookingQuotationsPanel';
import { CardSkeleton } from '../components/Skeletons';
import { statusLabel } from '../utils/status';
import { stickyTools } from '../utils/stickyTools';
import { formatDate, formatDateTime, formatMoneyShort } from '../utils/format';
import { ExportOnly } from '../auth/exportAccess';

// ── PIC·Purpose drill-down: report(s) behind one dashboard row (read-only slim summary, with the visit's photos) ──
export type PicVisitRef = {
  id: string; date: string; customer: string | null; status: string;
  agency?: string | null; agencyId?: string | null; leadId?: string | null; pic?: string; purpose?: string;
  /** The user ids of the people in `pic`, in its order (api/src/crm360/drill.rules.ts). */
  picIds?: string[];
  /** What was written about the visit, cut at 1,000 characters (api/src/common/written-report.ts). */
  written?: string | null;
  /** Is the report written, missing or not due yet (api/src/common/office-visit-progress.ts). */
  reportState?: ReportState;
  /** Some of it is written and a part it needs is still empty. */
  unfinished?: boolean;
  /**
   * The visit's first photos and how many it has (api/src/crm360/drill.rules.ts DRILL_PHOTO_MAX). Owner,
   * 2026-12-26: "we need to see and show the photos of the activities in the reporting now its not showing".
   */
  photos?: string[];
  photoCount?: number;
};
/**
 * A visit's photos as the strip's keys: a public url, or `path:<object path>` for a private photo
 * (added on the Visits page), as the server's drill rows send them (api/src/crm360/drill.rules.ts).
 */
const visitPhotoKeys = (photos?: readonly unknown[] | null): string[] => {
  const out: string[] = [];
  for (const item of photos ?? []) {
    const p = (typeof item === 'string' ? { url: item } : item) as { path?: unknown; url?: unknown } | null;
    const path = typeof p?.path === 'string' ? p.path.trim() : '';
    const url = typeof p?.url === 'string' ? p.url.trim() : '';
    const key = path ? `path:${path}` : url;
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
};
/**
 * Fetches a visit's private photos with the reader's token, once each while the drill-down is open,
 * and lets them go when it closes (the Visits page does the same). A public url is used as it is.
 */
function useVisitPhotos() {
  const kept = useRef(new Map<string, Promise<string>>());
  useEffect(() => () => {
    kept.current.forEach((p) => { void p.then((u) => { if (u.startsWith('blob:')) URL.revokeObjectURL(u); }).catch(() => undefined); });
    kept.current.clear();
  }, []);
  return useCallback((visitId: string, key: string): Promise<string> => {
    if (!key.startsWith('path:')) return Promise.resolve(key);
    const id = `${visitId}|${key}`;
    let got = kept.current.get(id);
    if (!got) {
      got = visitsApi.photoUrl(visitId, { path: key.slice('path:'.length) });
      got.catch(() => kept.current.delete(id)); // a failure is not kept: the next look tries again
      kept.current.set(id, got);
    }
    return got;
  }, []);
}
/** A visit's photos on its row or in its report, private ones fetched for it. */
function VisitPhotos({ visitId, photos, size, limit, label }: { visitId: string; photos: string[]; size: number; limit?: number; label: string }) {
  const fetchPhoto = useContext(VisitPhotoFetch);
  const resolve = useCallback((key: string) => fetchPhoto(visitId, key), [fetchPhoto, visitId]);
  return <PhotoStrip photos={photos} size={size} limit={limit} wrap label={label} resolve={resolve} />;
}
const VisitPhotoFetch = createContext<(visitId: string, key: string) => Promise<string>>((_, key) => Promise.resolve(key.startsWith('path:') ? '' : key));
/** Where a search of the visits looks: every text the row shows. */
const visitText = (v: PicVisitRef) => [
  v.customer, v.agency, v.pic, v.purpose, statusLabel(v.status), formatDate(v.date), v.written, reportMarkText(v), v.unfinished ? 'report not finished' : '',
];
const told = (t?: string | null) => (t && t !== '—' ? t : '');

/**
 * The people of a visit with their ids, for their faces (2026-12-10: "show the seller photos
 * everywhere"). The server sends `pic` as the names joined in the order of `picIds`; a row from an
 * older server, or one whose names do not pair up, keeps its text alone.
 */
const picPeople = (pic?: string | null, picIds?: string[]): StaffRef[] | null => {
  const names = told(pic) ? (pic as string).split(', ') : [];
  if (!picIds?.length || names.length !== picIds.length) return null;
  return names.map((name, i) => ({ name, userId: picIds[i] }));
};
/** The PIC of a visit: faces when the ids are known, else the names as text. */
function PicFaces({ pic, picIds, size = 22, row = false }: { pic?: string | null; picIds?: string[]; size?: number; row?: boolean }) {
  const people = picPeople(pic, picIds);
  if (!people) return <>{told(pic) || '—'}</>;
  if (row) {
    return (
      <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap component="span" sx={{ display: 'inline-flex', verticalAlign: 'middle' }}>
        {people.map((p, i) => <PersonChipFor key={`${p.userId}-${i}`} p={p} size={size} />)}
      </Stack>
    );
  }
  return <StaffNames people={people} size={size} />;
}
function PersonChipFor({ p, size }: { p: StaffRef; size: number }) {
  const photos = useStaffPhotos();
  return <PersonChip name={p.name} photoUrl={p.userId ? photos.byUser[p.userId] : undefined} size={size} inline />;
}

/** The report mark of an office visit; "not finished" when a part of it is still empty. */
function VisitMark({ v }: { v: PicVisitRef }) {
  if (v.unfinished) return <Chip size="small" label="Report not finished" color="warning" variant="outlined" sx={{ fontWeight: 700 }} />;
  if (v.reportState) return <ReportMark reportState={v.reportState} />;
  return <Chip size="small" label={statusLabel(v.status)} color={isPending(v) ? 'error' : 'success'} variant="outlined" />;
}

/**
 * One visit in the list: who and when on the left, what the seller wrote on the right, where the
 * manager drew it (2026-12-08). On a phone the report is under the rest.
 */
function VisitLine({ v, selected, query, onPick }: { v: PicVisitRef; selected: boolean; query: string; onPick: () => void }) {
  return (
    <Box role="button" tabIndex={0} aria-expanded={selected} onClick={onPick}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onPick(); } }}
      sx={{
        display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 2fr) minmax(0, 3fr)' }, columnGap: 3, rowGap: 0.75, px: 1, py: 1.25,
        borderTop: '1px solid', borderColor: 'divider', cursor: 'pointer', bgcolor: selected ? 'action.selected' : undefined, '&:hover': { bgcolor: 'action.hover' },
      }}>
      <Box>
        <Typography variant="body1" fontWeight={700}>{v.customer ?? '—'}</Typography>
        <Typography variant="body2">{[formatDate(v.date), told(v.agency)].filter(Boolean).join(' · ')}</Typography>
        <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          {told(v.pic) && <PicFaces pic={v.pic} picIds={v.picIds} row />}
          {told(v.pic) && told(v.purpose) && ' · '}
          {told(v.purpose)}
        </Typography>
        <Box sx={{ mt: 0.5 }}><VisitMark v={v} /></Box>
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <WrittenReport text={v.written} query={query} lines={4} />
        {!!v.photos?.length && (
          // a photo opens the viewer, not the row
          <Box sx={{ mt: 1 }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <VisitPhotos visitId={v.id} photos={v.photos} size={64} label={`${v.customer ?? 'Visit'} · ${formatDate(v.date)}`} />
            {(v.photoCount ?? 0) > v.photos.length && (
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.25 }}>
                {v.photoCount} photos · open the report to see them all
              </Typography>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}
/** Every figure's visits, tagged by the server where it counted them (api/src/crm360/drill.rules.ts). */
type DrillPayload = { visits: PicVisitRef[]; tags: Record<string, number[]> };
// completed / total reports in the drill-down modal (completed = the visit's My Day status is 'completed').
const qtyDone = (visits: PicVisitRef[]) => visits.filter((v) => v.status === 'completed').length;
const qtyColor = (visits: PicVisitRef[]) => {
  const t = visits.length, d = qtyDone(visits);
  return d === 0 ? '#ef4444' : d >= t ? '#22c55e' : '#eab308'; // red none / green all / yellow partial
};
const isPending = (v: PicVisitRef) => v.status !== 'completed';

function SummaryRow({ label, value }: { label: string; value?: React.ReactNode }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '104px minmax(0, 1fr)', sm: '150px minmax(0, 1fr)' }, gap: 1, py: 0.6, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      {/* a div, not a <p>: the Sales row puts person chips (divs) in here */}
      <Typography component="div" variant="body1" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</Typography>
    </Box>
  );
}

/** Exported for the Manager Report (2026-12-06), which opens the same office visits from its figures. */
export function PicVisitModal({ pic, purpose, period, visits, onClose }: {
  pic: string; purpose: string; period: string; visits: PicVisitRef[]; onClose: () => void;
}) {
  const [selId, setSelId] = useState<string | null>(visits.length === 1 ? visits[0].id : null);
  // Calendar view of the reports behind one cell (owner, stage 2).
  const [visitView, setVisitView] = useState<'list' | 'calendar'>('list');
  const [query, setQuery] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const missing = visits.filter((x) => x.reportState === 'missing').length;
  const listed = visits.filter((x) => (!missingOnly || x.reportState === 'missing') && textMatches(visitText(x), query));
  // "All time" lists thousands of visits
  const pg = usePagination(listed, 'crm360.visits');
  const [v, setV] = useState<OfficeVisit | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [retry, setRetry] = useState(0);
  // Edit the report without leaving the drill-down (requested 2026-12-03) - see the button below.
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  // Office-visit sales are resolved through `user.findMany` on the server, so these are user ids.
  const photos = useStaffPhotos();
  const fetchVisitPhoto = useVisitPhotos();
  useEffect(() => {
    if (!selId) { setV(null); return undefined; }
    let current = true; // a slow answer must not unfold under the next report
    setLoading(true);
    setLoadErr('');
    officeVisitsApi.get(selId)
      .then((r) => { if (current) setV(r); })
      .catch((e) => { if (current) { setV(null); setLoadErr(errMsg(e)); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [selId, retry]);
  /** The report that was opened. In the list it unfolds under its own row, so the reader keeps the place. */
  const summary = selId && (
    <Box sx={{ px: 1, pb: 2 }}>
      {loading && <LinearProgress />}
      {loadErr && !loading && <LoadError what="this report" error={loadErr} compact onRetry={() => setRetry((n) => n + 1)} />}
      {v && !loading && (
        <Stack direction={{ xs: 'column', md: 'row' }} gap={3} alignItems="stretch">
          <Box sx={{ flex: 3, minWidth: 0 }}>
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
            {/* every photo of the visit (owner, 2026-12-26: "here it must to show the photo of the activities") */}
            <SummaryRow label="Photos" value={visitPhotoKeys(v.photos).length
              ? <VisitPhotos visitId={v.id} photos={visitPhotoKeys(v.photos)} size={96} limit={50} label={`${v.customerName ?? 'Visit'} · ${formatDate(v.visitAt)}`} />
              : <Typography variant="body2" color="text.secondary">No photo was added to this visit.</Typography>} />
            <SummaryRow label="Status" value={statusLabel(v.status)} />
            <SummaryRow label="Recorded by" value={v.createdByName} />
            {/* go to the activity itself, to edit it, add to it or assign something on it (2026-11-26) */}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mt: 1.5 }}>
              <RecordActions r={{
                link: `/office-visits?open=${v.id}`, openLabel: 'Open visit',
                agencyId: v.agencyId, agencyName: v.agencyName, leadId: v.leadId, customerName: v.customerName,
              }} />
              {/*
                Edit report (requested 2026-12-03): the same form the Office Visits page opens, so a
                wrong purpose, customer or note found while reading the report is fixed here instead
                of after a trip to another screen. Offered by the one rule both screens share; the
                save is decided by the server either way.
              */}
              {canEditOfficeVisit(user, v) && (
                <Button size="small" variant="outlined" startIcon={<EditRoundedIcon />} onClick={() => setEditing(true)}>
                  Edit report
                </Button>
              )}
            </Stack>
            {/* the people of this visit and anybody tagged talk here and are rung (2026-12-08) */}
            <Box sx={{ mt: 2 }}><RecordChat type="office_visit" id={v.id} /></Box>
          </Box>
        </Stack>
      )}
    </Box>
  );
  const inList = visits.length > 1 && visitView === 'list' && pg.pageRows.some((x) => x.id === selId);

  return (
    <VisitPhotoFetch.Provider value={fetchVisitPhoto}>
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth fullScreen={phone}>
      <DialogTitle component="div" sx={{ pr: 6 }}>
        <Typography component="h2" variant="h6" fontWeight={700}>{pic} · {purpose}</Typography>
        <Typography variant="body2" color="text.secondary">{period} · {visits.length} report{visits.length > 1 ? 's' : ''} · <Box component="span" sx={{ color: qtyColor(visits), fontWeight: 700 }}>{qtyDone(visits)}/{visits.length} completed</Box></Typography>
        <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 1.5, sm: 3 } }}>
        {visits.length > 1 && (
          <>
            {/*
              Calendar view (owner, stage 2). The reports behind one cell each carry a date, and
              seeing them across the month answers the question a list cannot: whether the work was
              spread out or bunched into a few days. Clicking a day opens that report, exactly as
              clicking the row below does.
            */}
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={stickyTools}>
              <SearchField value={query} onChange={setQuery} placeholder="Search customer, agency, seller or report" width="min(360px, 100%)" />
              <ToggleButtonGroup size="small" exclusive value={visitView} onChange={(_, v) => { if (v) setVisitView(v); }}>
                <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
                <ToggleButton value="calendar" aria-label="Calendar view"><CalendarMonthIcon fontSize="small" /></ToggleButton>
              </ToggleButtonGroup>
              {visits.some((x) => x.reportState) && (
                <Chip label={`Report missing (${missing})`} color={missing ? 'error' : 'default'} variant={missingOnly ? 'filled' : 'outlined'}
                  aria-pressed={missingOnly} onClick={() => setMissingOnly((m) => !m)} sx={{ fontWeight: 700 }} />
              )}
              <Typography variant="body2" color="text.secondary" role="status">
                {listed.length !== visits.length ? `${listed.length} of ${visits.length} reports` : visitView === 'calendar' ? 'The same reports, by day' : 'Click a report to open it'}
              </Typography>
            </Stack>
            {visitView === 'calendar' ? (
              <Box sx={{ mb: 1 }}>
                <MonthCalendar
                  // The cell belongs to one period, so the calendar opens on it rather than today.
                  month={/^\d{4}-\d{2}/.test(period) ? period.slice(0, 7) : businessMonth()}
                  onMonthChange={() => undefined}
                  items={listed.map((vv) => ({
                    id: vv.id,
                    date: vv.date,
                    label: vv.customer ?? 'Report',
                    sub: reportMarkText(vv) || statusLabel(vv.status),
                    color: (isPending(vv) ? 'error' : 'success') as 'error' | 'success',
                  }))}
                  onItemClick={(it) => setSelId(it.id)}
                  dense
                  emptyHint="No reports fall in this month."
                />
              </Box>
            ) : (
              <Box sx={{ mb: 1 }}>
                {!listed.length && <Typography variant="body1" color="text.secondary" sx={{ py: 2 }}>{query.trim() ? `No report matches “${query}”.` : 'No report is missing here.'}</Typography>}
                {pg.pageRows.map((vv) => (
                  <Box key={vv.id}>
                    <VisitLine v={vv} selected={vv.id === selId} query={query} onPick={() => setSelId((id) => (id === vv.id ? null : vv.id))} />
                    {vv.id === selId && summary}
                  </Box>
                ))}
                <TablePager {...pg.pager} />
              </Box>
            )}
          </>
        )}
        {visits.length === 1 && <Box sx={{ px: 1, pb: 1 }}><VisitMark v={visits[0]} /></Box>}
        {!inList && summary}
        {/*
          Saving reloads the summary. The list of reports and the figures on the page behind
          keep what they showed when the drill-down opened, as they always have; they are right
          again the next time the page loads its data.
        */}
        {v && editing && (
          <OfficeVisitDialog open editFor={v} onClose={() => setEditing(false)}
            onSaved={() => { setEditing(false); setRetry((n) => n + 1); }} />
        )}
      </DialogContent>
    </Dialog>
    </VisitPhotoFetch.Provider>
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
/**
 * A figure that opens its records (owner, 2026-11-26). Zero opens nothing, so a click never lands on
 * an empty list; everything else is underlined on hover and keyboard-reachable.
 */
function Pick({ n, onPick, children, sx }: { n: number; onPick?: () => void; children: React.ReactNode; sx?: object }) {
  const live = !!onPick && n > 0;
  return (
    <Box component="span" role={live ? 'button' : undefined} tabIndex={live ? 0 : undefined}
      onClick={live ? (e: React.MouseEvent) => { e.stopPropagation(); onPick!(); } : undefined}
      onKeyDown={live ? (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick!(); } } : undefined}
      sx={{ ...(live ? { cursor: 'pointer', borderRadius: 0.5, '&:hover': { textDecoration: 'underline', bgcolor: 'action.hover' } } : {}), ...sx }}>
      {children}
    </Box>
  );
}

/** "Marina Office 5 · Online Meeting 1 · Project Visit 0" — how a lane's visits were held. */
function ModeLine({ t, dense, onPick }: { t?: ModeTally; dense?: boolean; onPick?: (mode: keyof ModeTally, label: string) => void }) {
  if (!t) return null;
  return (
    <Stack direction="row" gap={dense ? 1 : 1.5} flexWrap="wrap" justifyContent="center" sx={{ mt: dense ? 1 : 1.5 }}>
      {MODE_ITEMS.map((m) => (
        <Pick key={m.key} n={t[m.key]} onPick={onPick ? () => onPick(m.key, m.label) : undefined}>
          <Stack direction="row" alignItems="center" gap={0.6}>
            <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: m.color, flex: 'none' }} />
            <Typography sx={{ fontSize: dense ? 10.5 : 11, color: 'text.secondary' }}>{m.label}</Typography>
            <Typography sx={{ fontSize: dense ? 10.5 : 11, fontWeight: 700, fontFamily: 'ui-monospace,Menlo,monospace' }}>{t[m.key]}</Typography>
          </Stack>
        </Pick>
      ))}
    </Stack>
  );
}

/** "New 3 · Existing 1" (+ how many were not answered — never guessed). */
function KindLine({ label, k, onPick }: { label: string; k?: KindTally; onPick?: (kind: keyof KindTally, label: string) => void }) {
  if (!k) return null;
  const pick = (kind: keyof KindTally, l: string) => (onPick ? () => onPick(kind, l) : undefined);
  return (
    <Typography component="div" sx={{ fontSize: 11, mt: 0.75 }}>
      <Box component="span" sx={{ color: 'text.secondary' }}>{label}: </Box>
      <Pick n={k.new} onPick={pick('new', 'New')} sx={{ fontWeight: 700 }}>New {k.new}</Pick>
      {' · '}
      <Pick n={k.existing} onPick={pick('existing', 'Existing')} sx={{ fontWeight: 700 }}>Existing {k.existing}</Pick>
      {k.blank > 0 && <Pick n={k.blank} onPick={pick('blank', 'Not recorded')} sx={{ color: 'text.disabled' }}> · not recorded {k.blank}</Pick>}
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
function Donut({ size = 104, segments, center, label, tight = false, onPick }: {
  size?: number; segments: { color: string; value: number; name: string; pct?: string; tag?: string }[]; center: React.ReactNode; label: string; tight?: boolean;
  /** Open the records behind a slice — called with the slice's tag. */
  onPick?: (tag: string, name: string) => void;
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
          <Pick key={s.name} n={s.value} onPick={onPick && s.tag ? () => onPick(s.tag!, s.name) : undefined}>
            <Stack direction="row" alignItems="center" gap={1.1} sx={{ fontSize: 11.5 }}>
              <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: s.color, flex: 'none' }} />
              <Typography sx={{ flex: tight ? 'none' : 1, fontSize: 11.5 }}>{s.name}</Typography>
              <Typography sx={{ fontSize: 11.5, fontWeight: 700, fontFamily: 'ui-monospace,Menlo,monospace' }}>{s.value}</Typography>
              <Typography sx={{ fontSize: 10.5, color: 'text.disabled', width: tight ? 'auto' : 44, textAlign: tight ? 'left' : 'right', fontFamily: 'ui-monospace,Menlo,monospace', flex: 'none' }}>{s.pct ?? '—'}</Typography>
              {tight && <Box sx={{ flex: 1 }} />}
            </Stack>
          </Pick>
        ))}
      </Box>
    </Stack>
  );
}

/**
 * One visit per row (owner, 2026-11-30): "add agency name, agent name and time — in ALL activities
 * it should show agency name and time". The rows used to be PIC + purpose aggregates with a QTY of
 * completed / total, and a line standing for several visits cannot name one agency or one time, so
 * the server now sends one row per visit (api/src/crm360/activity-rows.ts) and QTY became STATUS.
 */
type ActivityRowT = {
  id?: string; pic: string; purpose: string; count: number; visits: PicVisitRef[];
  /** The user ids of the people in `pic`, in its order: their faces. */
  picIds?: string[];
  /** agency rows: the agency; new-agency rows: the prospective agency; null on a direct customer */
  agency?: string | null;
  /** the agency's person who came; null when none was recorded */
  agent?: string | null;
  /** the visitor name — shown as CUSTOMER on the Direct side */
  customerName?: string | null;
  /** Bangkok clock, "14:30", or "30 Nov 14:30" when the range spans days */
  time?: string; at?: string; status?: string;
  /** agency rows only: did the agency bring a customer */
  customer?: 'yes' | 'no' | null;
};
type ActivityKind = 'agency' | 'direct' | 'newAgency';
const ACTIVITY_LIMIT = 12;

/**
 * The PIC · PURPOSE table every lane on this page uses — agency lanes, direct lanes and the New
 * Agency Visits card. Long text truncates with a tooltip; the table scrolls sideways inside its card.
 */
function ActivityTable({ kind, rows, empty, onRow }: {
  kind: ActivityKind; rows: ActivityRowT[]; empty: string;
  onRow: (r: { pic: string; purpose: string; visits: PicVisitRef[] }) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  if (rows.length === 0) return <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{empty}</Typography>;
  const found = rows.filter((r) => textMatches([r.pic, r.agency, r.agent, r.customerName, r.purpose, r.time, ...r.visits.flatMap(visitText)], query));
  // a multi-day range puts the day in front of the clock, so the column widens with it
  const timeW = rows.some((r) => (r.time ?? '').length > 5) ? '98px' : '48px';
  const mark = (c: 'yes' | 'no' | null | undefined) =>
    c === 'yes' ? <Box component="span" sx={{ color: 'success.main', fontWeight: 700 }}>✓</Box>
    : c === 'no' ? <Box component="span" sx={{ color: 'error.main', fontWeight: 700 }}>✗</Box>
    : <Box component="span" sx={{ color: 'text.disabled' }}>–</Box>;
  // long text: one line, cut with an ellipsis, the whole value in a tooltip
  const text = (v: string | null | undefined) => {
    const t = (v ?? '').trim();
    if (!t || t === '—') return <Box sx={{ color: 'text.disabled' }}>—</Box>;
    return (
      <Tooltip title={t} enterDelay={400} disableInteractive>
        <Box sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t}</Box>
      </Tooltip>
    );
  };
  // the agency of an agency lane, big and bold and whole (2026-12-10: "make the agency names bigger
  // and bold"): the name is what the reader looks for, so it wraps rather than being cut
  const strong = (v: string | null | undefined) => {
    const t = (v ?? '').trim();
    if (!t || t === '—') return <Box sx={{ color: 'text.disabled' }}>—</Box>;
    return <Box sx={{ fontSize: 14, fontWeight: 800, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{t}</Box>;
  };
  const status = (r: ActivityRowT) => {
    const s = r.status ?? r.visits[0]?.status ?? '';
    const done = s === 'completed';
    const first = r.visits[0];
    const why = first?.unfinished ? 'Report not finished' : first ? reportMarkText(first) : '';
    return (
      <Tooltip title={done ? 'Completed' : why || `Pending (${statusLabel(s)})`} enterDelay={300} disableInteractive>
        <Box component="span" sx={{ fontWeight: 700, color: done ? 'success.main' : 'error.main' }}>{done ? '✓' : '●'}</Box>
      </Tooltip>
    );
  };
  type Col = { label: string; w: string; align?: 'center' | 'right'; cell: (r: ActivityRowT) => React.ReactNode };
  const party: Col[] = kind === 'agency'
    ? [{ label: 'AGENCY', w: '1.4fr', cell: (r) => strong(r.agency) }, { label: 'AGENT', w: '1fr', cell: (r) => text(r.agent) }]
    : kind === 'newAgency'
      ? [{ label: 'NEW AGENCY', w: '1.15fr', cell: (r) => text(r.agency) }]
      // a direct customer came without an agency, so the customer is named here instead
      : [{ label: 'CUSTOMER', w: '1.15fr', cell: (r) => text(r.customerName) }];
  const cols: Col[] = [
    { label: 'PIC', w: '1.1fr', cell: (r) => (picPeople(r.pic, r.picIds) ? <PicFaces pic={r.pic} picIds={r.picIds} /> : text(r.pic)) },
    ...party,
    { label: 'TIME', w: timeW, cell: (r) => (
      <Tooltip title={r.at ? formatDateTime(r.at) : ''} enterDelay={400} disableInteractive>
        <Box sx={{ fontFamily: 'ui-monospace,Menlo,monospace', whiteSpace: 'nowrap' }}>{r.time ?? '—'}</Box>
      </Tooltip>
    ) },
    ...(kind === 'agency' ? [{ label: 'BRING CUSTOMER', w: '62px', align: 'center', cell: (r) => mark(r.customer) } as Col] : []),
    { label: 'PURPOSE', w: '1.4fr', cell: (r) => text(r.purpose) },
    { label: 'STATUS', w: '46px', align: 'center', cell: status },
  ];
  const grid = cols.map((c) => c.w).join(' ');
  const shown = showAll ? found : found.slice(0, ACTIVITY_LIMIT);
  return (
    <Box>
      {rows.length > 1 && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 0.75 }}>
          <SearchField value={query} onChange={setQuery} placeholder="Search name or report" width="min(260px, 100%)" />
          {query.trim() && <Typography variant="caption" color="text.secondary" role="status">{found.length} of {rows.length}</Typography>}
        </Stack>
      )}
      <Box sx={{ overflowX: 'auto' }}>
        <Box sx={{ minWidth: kind === 'agency' ? 620 : 440 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: grid, gap: 0.75, fontSize: 9.5, letterSpacing: '.04em', color: 'text.disabled', fontWeight: 700, pb: 0.5, borderBottom: '1px solid', borderColor: 'divider', alignItems: 'end' }}>
            {cols.map((c) => <Box key={c.label} sx={{ textAlign: c.align ?? 'left', lineHeight: 1.15 }}>{c.label}</Box>)}
          </Box>
          {shown.map((r, i) => (
            <Box key={r.id ?? i} onClick={() => r.visits.length && onRow({ pic: r.pic, purpose: r.purpose, visits: r.visits })}
              sx={{ display: 'grid', gridTemplateColumns: grid, gap: 0.75, fontSize: 13, py: 0.75, borderTop: i ? '1px solid' : 0, borderColor: 'divider', alignItems: 'center', cursor: r.visits.length ? 'pointer' : 'default', borderRadius: 0.5, '&:hover': r.visits.length ? { bgcolor: 'action.hover' } : undefined }}>
              {cols.map((c) => <Box key={c.label} sx={{ minWidth: 0, textAlign: c.align ?? 'left' }}>{c.cell(r)}</Box>)}
              {r.visits.filter((x) => x.written || x.reportState === 'missing').map((x) => (
                <Box key={x.id} sx={{ gridColumn: '1 / -1' }}>{x.written ? <WrittenReport text={x.written} query={query} lines={2} /> : <VisitMark v={x} />}</Box>
              ))}
            </Box>
          ))}
        </Box>
      </Box>
      {!found.length && <Typography sx={{ fontSize: 12, color: 'text.secondary', py: 1 }}>Nothing matches “{query}”.</Typography>}
      {found.length > ACTIVITY_LIMIT && (
        <Button size="small" onClick={() => setShowAll((v) => !v)} sx={{ mt: 0.5, fontSize: 11, textTransform: 'none' }}>
          {showAll ? 'Show fewer' : `Show all ${found.length}`}
        </Button>
      )}
    </Box>
  );
}

/** A Direct lane's PIC · PURPOSE block: the same heading as the Agency lanes, one row per visit. */
function DirectActivity({ rows, empty, onRow }: { rows: ActivityRowT[]; empty: string; onRow: (r: { pic: string; purpose: string; visits: PicVisitRef[] }) => void }) {
  return (
    <Box>
      <Typography sx={{ fontSize: 10, letterSpacing: '.1em', color: 'text.disabled', fontWeight: 700, mb: 0.5 }}>PIC · PURPOSE · {rows.length}</Typography>
      <ActivityTable kind="direct" rows={rows} empty={empty} onRow={onRow} />
    </Box>
  );
}

/** "New Agency Visits" — one row per visit: PIC · New Agency · Time · Purpose · Status, clickable rows.
    Sits under "Agency visits by name" for prospective agencies not yet in the master list. */
function NewAgencyTable({ rows, period, onRow }: { rows: ActivityRowT[]; period: string; onRow: (r: { pic: string; purpose: string; visits: PicVisitRef[] }) => void }) {
  return (
    <Card sx={{ height: 'auto', p: 0 }}>
      <Box sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700 }}>🌱 New Agency Visits</Typography>
      </Box>
      <Box sx={{ p: 2 }}>
        <ActivityTable kind="newAgency" rows={rows} empty={`No new agency visits ${period}.`} onRow={onRow} />
      </Box>
    </Card>
  );
}

/** Simple detail table with blue header + zebra rows. */
function DetailTable({ head, rows: all, names, cols, minWidth = 460 }: {
  head: React.ReactNode; cols: { label: string; align?: 'left' | 'center' | 'right'; w: string }[]; rows: (string | React.ReactNode)[][];
  /** The words of each row, in the order of `rows`, for the search box. */
  names: string[]; minWidth?: number;
}) {
  const t = useTheme();
  const [query, setQuery] = useState('');
  const rows = all.filter((_, i) => textMatches([names[i]], query));
  return (
    <Card sx={{ p: 0 }}>
      <Box sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1 }}>{head}</Box>
      {all.length > 1 && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ px: 2.25, py: 1 }}>
          <SearchField value={query} onChange={setQuery} placeholder="Search agency" width="min(240px, 100%)" />
          {query.trim() && <Typography variant="body2" color="text.secondary" role="status">{rows.length} of {all.length}</Typography>}
        </Stack>
      )}
      <Box sx={{ overflowX: 'auto' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: cols.map((c) => c.w).join(' '), minWidth }}>
          {cols.map((c) => (
            <Box key={c.label} sx={{ bgcolor: 'primary.main', color: '#fff', fontSize: 12, fontWeight: 700, lineHeight: 1.3, px: 1.25, py: 1.1, textAlign: c.align ?? 'left' }}>{c.label}</Box>
          ))}
          {rows.map((r, ri) => r.map((cell, ci) => {
            const mono = cols[ci].align && cols[ci].align !== 'left';
            return (
              <Box key={`${ri}-${ci}`} sx={{ fontSize: 13, px: 1.25, py: 1.25, borderBottom: ri < rows.length - 1 ? '1px solid' : 0, borderColor: 'divider', textAlign: cols[ci].align ?? 'left', bgcolor: ri % 2 ? alpha(t.palette.text.primary, 0.02) : undefined, fontFamily: mono ? 'ui-monospace,Menlo,monospace' : undefined, fontWeight: mono ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cell}</Box>
            );
          }))}
        </Box>
      </Box>
    </Card>
  );
}

/** One deal in the Holding / Reservation column, as the server sends it (deals/holding-bucket.rules.ts). */
type HoldingRowT = {
  id: string; bookingNo: string | null; side: 'holding' | 'reservation' | 'unsorted'; status: string;
  agencyId: string | null; agency: string; agent: string; customer: string; leadId: string | null;
  project: string; room: string; roomType: string; value: number; units: number;
  sale: string; closer: string; since: string | null; source: 'agency' | 'walkin' | 'online' | 'call';
  kind?: 'new' | 'existing'; link: string;
  saleId?: string | null; closerId?: string | null;
  /** the value is the rooms' list price - the deal has no price of its own (2026-12-05) */
  valueIsListPrice?: boolean;
  /** rooms already booked or sold in the unit master: the deal was never moved on */
  roomsGone?: string[];
};
type HoldingFilter ={ side?: 'holding' | 'reservation'; source?: HoldingRowT['source']; kind?: 'new' | 'existing'; label: string } | null;

/**
 * Holding / Reservation — detail (owner, 2026-11-26): sales person, closer, room type, the date and
 * time it went on hold, and the agency's agent, with the agency name opening the agency profile and
 * each row able to open the deal or raise a task on the agency or the customer.
 *
 * It lists EVERY deal in the bucket (it used to stop at 16), so it is also the drill-down for the
 * figures in the card above it: clicking "3 Holding" or "Agency 5" filters this table to them.
 */
function HoldingTable({ rows, total, filter, onClear }: { rows: HoldingRowT[]; total: number; filter: HoldingFilter; onClear: () => void }) {
  const navigate = useNavigate();
  const t = useTheme();
  const [sel, setSel] = useState<HoldingRowT | null>(null);
  const photos = useStaffPhotos();
  const [query, setQuery] = usePageState('crm360.holdingQ', '');
  const picked = rows.filter((r) => !filter
    || ((!filter.side || (filter.side === 'holding' ? r.side !== 'reservation' : r.side === 'reservation'))
      && (!filter.source || r.source === filter.source)
      && (!filter.kind || r.kind === filter.kind)));
  const shown = picked.filter((r) => textMatches([
    r.status, r.agency, r.agent, r.customer, r.project, r.room, r.roomType, r.sale, r.closer, r.bookingNo, r.since && formatDateTime(r.since),
    formatMoneyShort(r.value), r.roomsGone?.length ? `room gone ${r.roomsGone.join(' ')}` : '',
  ], query));
  const cols = ['Status', 'Agency', 'Agent', 'Customer', 'Project', 'Room', 'Type', 'Sales', 'Closer', 'On hold since', 'Value'];
  const tpl = '.9fr 1.4fr 1fr 1.3fr 1.1fr .6fr .8fr .9fr .9fr 1.15fr .8fr';
  return (
    <Card sx={{ p: 0 }}>
      <Box sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Holding / Reservation — detail</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }}>Deals in the bucket now, largest value first · click a row to open the deal or add a task</Typography>
        </Box>
        {rows.length > 1 && <SearchField value={query} onChange={setQuery} placeholder="Search customer, agency, room or seller" width="min(300px, 100%)" />}
        {query.trim() && <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {picked.length}</Typography>}
        {filter && (
          <Box component="span" onClick={onClear} role="button" tabIndex={0}
            sx={{ fontSize: 11, fontWeight: 700, color: 'primary.main', bgcolor: alpha(t.palette.primary.main, 0.1), borderRadius: 999, px: 1.25, py: 0.4, cursor: 'pointer' }}>
            {filter.label} · {picked.length} ✕
          </Box>
        )}
        <CountPill>{total} total</CountPill>
      </Box>
      {shown.length === 0 ? (
        <Typography sx={{ fontSize: 14, color: 'text.secondary', p: 2.25 }}>{query.trim() && picked.length ? `No deal matches “${query}”.` : `No deal is on hold${filter ? ' under this filter' : ''}.`}</Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: tpl, minWidth: 1180 }}>
            {cols.map((c, i) => (
              <Box key={c} sx={{ bgcolor: 'primary.main', color: '#fff', fontSize: 12, fontWeight: 700, px: 1.25, py: 1.1, textAlign: i === cols.length - 1 ? 'right' : 'left' }}>{c}</Box>
            ))}
            {shown.map((r, ri) => {
              const bg = ri % 2 ? alpha(t.palette.text.primary, 0.02) : undefined;
              const cell = { fontSize: 13, px: 1.25, py: 1.1, borderBottom: '1px solid', borderColor: 'divider', bgcolor: bg, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' } as const;
              const open = () => setSel(r);
              return [
                <Box key={`${r.id}-s`} sx={cell} onClick={open}>
                  {r.status}
                  {!!r.roomsGone?.length && (
                    <Tooltip title={`Room ${r.roomsGone.join(', ')} is already booked or sold - update this deal`}>
                      <Box component="span" sx={{ ml: 0.75, px: 0.6, py: 0.1, borderRadius: 1, bgcolor: 'error.main', color: 'error.contrastText', fontSize: 10, fontWeight: 700 }}>Room gone</Box>
                    </Tooltip>
                  )}
                </Box>,
                <Box key={`${r.id}-a`} sx={cell} onClick={open} title={r.agency}>
                  {r.agencyId
                    ? <Box component="span" role="link" tabIndex={0} onClick={(e) => { e.stopPropagation(); navigate(`/agencies/${r.agencyId}`); }}
                        sx={{ color: 'primary.main', fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}>{r.agency}</Box>
                    : r.agency}
                </Box>,
                <Box key={`${r.id}-g`} sx={cell} onClick={open} title={r.agent}>{r.agent}</Box>,
                <Box key={`${r.id}-c`} sx={cell} onClick={open} title={r.customer}>{r.customer}</Box>,
                <Box key={`${r.id}-p`} sx={cell} onClick={open} title={r.project}>{r.project}</Box>,
                <Box key={`${r.id}-r`} sx={cell} onClick={open}>{r.room}</Box>,
                <Box key={`${r.id}-t`} sx={cell} onClick={open}>{r.roomType}</Box>,
                <Box key={`${r.id}-sa`} sx={cell} onClick={open} title={r.sale}>
                  {r.sale !== '—' ? <PersonChip name={r.sale} size={28} photoUrl={r.saleId ? photos.byUser[r.saleId] : undefined} /> : '—'}
                </Box>,
                <Box key={`${r.id}-cl`} sx={cell} onClick={open} title={r.closer}>
                  {r.closer !== '—' ? <PersonChip name={r.closer} size={28} photoUrl={r.closerId ? photos.byUser[r.closerId] : undefined} /> : '—'}
                </Box>,
                <Box key={`${r.id}-d`} sx={cell} onClick={open}>{r.since ? formatDateTime(r.since) : '—'}</Box>,
                <Box key={`${r.id}-v`} sx={{ ...cell, textAlign: 'right', fontFamily: 'ui-monospace,Menlo,monospace', fontWeight: 600 }} onClick={open}
                  title={r.valueIsListPrice ? 'List price of the room - the deal was saved without a price' : undefined}>
                  {formatMoneyShort(r.value)}{r.valueIsListPrice ? '*' : ''}
                </Box>,
              ];
            })}
          </Box>
        </Box>
      )}
      {sel && (
        <Dialog open onClose={() => setSel(null)} maxWidth="sm" fullWidth>
          <DialogTitle sx={{ pr: 6 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 16 }}>{sel.customer}</Typography>
            <Typography variant="caption" color="text.secondary">{sel.status}{sel.bookingNo ? ` · ${sel.bookingNo}` : ''}</Typography>
            <Tooltip title="Close"><IconButton onClick={() => setSel(null)} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
          </DialogTitle>
          <DialogContent dividers>
            <SummaryRow label="Agency" value={sel.agency} />
            <SummaryRow label="Agent" value={sel.agent} />
            <SummaryRow label="Project / Room" value={`${sel.project} · ${sel.room}`} />
            <SummaryRow label="Room type" value={sel.roomType} />
            <SummaryRow label="Sales" value={sel.sale} />
            <SummaryRow label="Closer" value={sel.closer} />
            <SummaryRow label="On hold since" value={sel.since ? formatDateTime(sel.since) : undefined} />
            <SummaryRow label="Value" value={formatMoneyShort(sel.value)} />
            <Box sx={{ mt: 1.5 }}>
              <RecordActions r={{
                link: sel.link, openLabel: 'Open deal', dealId: sel.id,
                agencyId: sel.agencyId, agencyName: sel.agency !== '—' ? sel.agency : null,
                leadId: sel.leadId, customerName: sel.customer !== '—' ? sel.customer : null,
              }} />
            </Box>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/** One line of the day's activity table: api/src/dashboard/dashboard.service.ts `ActivityDayRow`. */
type DayRow = {
  kind: 'visit' | 'call' | 'text' | 'office' | 'meeting' | 'report';
  id: string; date: string; time: string | null; agencyId: string | null; agency: string; seller: string;
  recipient: string | null; type: string; purpose: string | null; details: string | null; status: string | null; written: string | null;
  reportState?: ReportState; unfinished?: boolean; restricted?: boolean;
  planId: string | null; officeVisitId: string | null; appointmentId?: string | null;
  faces?: StaffRef[];
};
const DAY_KINDS: { key: DayRow['kind']; label: string; color: string }[] = [
  { key: 'visit', label: 'Agency visit', color: '#7c3aed' },
  { key: 'call', label: 'Call', color: '#0891b2' },
  { key: 'text', label: 'Text', color: '#2563eb' },
  { key: 'office', label: 'Office visit', color: '#16a34a' },
  { key: 'meeting', label: 'Meeting', color: '#ca8a04' },
  { key: 'report', label: 'Report', color: '#64748b' },
];
const dayKindOf = (k: DayRow['kind']) => DAY_KINDS.find((x) => x.key === k) ?? DAY_KINDS[DAY_KINDS.length - 1];

/**
 * Everybody's activity of one day, laid out like "Holding / Reservation — detail" (2026-12-10: "make
 * a table like this for today's activity: all sellers' calls, texts, visits, meetings and reports,
 * search by any word and by type of activity, with a date"). The day is its own, today unless one is
 * picked, so it can be read whatever period the page above shows. Read from
 * `GET /dashboard/activity-day`, which counts with the Dashboard's own rules; each row opens its record.
 */
function ActivityDayTable({ team }: { team?: string }) {
  const navigate = useNavigate();
  const t = useTheme();
  const [day, setDay] = usePageState('crm360.day', () => businessToday());
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = usePageState('crm360.dayQ', '');
  const [kind, setKind] = usePageState<DayRow['kind'] | null>('crm360.dayKind', null);
  useEffect(() => {
    let alive = true;
    setLoading(true); setError(''); setForbidden(false);
    api.get<DayRow[]>('/dashboard/activity-day', { params: { date: day, ...(team ? { team } : {}) } })
      .then((r) => { if (alive) setRows(r.data); })
      .catch((e) => {
        if (!alive) return;
        setRows(null);
        if ((e as { response?: { status?: number } })?.response?.status === 403) setForbidden(true); else setError(errMsg(e));
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [day, team, retry]);
  const all = rows ?? [];
  const words = (r: DayRow) => [
    dayKindOf(r.kind).label, r.time, r.agency, r.seller, ...(r.faces ?? []).map((f) => f.name), r.recipient, r.type, r.purpose, r.details,
    r.written, r.status && statusLabel(r.status), reportMarkText(r),
  ];
  const ofKind = all.filter((r) => !kind || r.kind === kind);
  const shown = ofKind.filter((r) => textMatches(words(r), query));
  const open = (r: DayRow) => {
    if (r.kind === 'office' && r.officeVisitId) navigate(`/office-visits?open=${r.officeVisitId}`);
    else if (r.kind === 'meeting' && r.appointmentId) navigate(`/appointments?appointment=${r.appointmentId}`);
    else if (r.planId) navigate(`/visits/${r.planId}`);
    else if (r.kind === 'call') navigate('/calls');
    else if (r.agencyId) navigate(`/agencies/${r.agencyId}`);
  };
  const cols = ['Time', 'Activity', 'Sales', 'Agency', 'Met / called', 'What for', 'Report', 'What was written'];
  const tpl = '.55fr .9fr 1.2fr 1.3fr 1fr 1.2fr .85fr 2.2fr';
  const input = { fontSize: 12, p: 0.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, fontFamily: 'inherit', color: 'text.primary', bgcolor: 'background.paper' } as const;
  return (
    <Card sx={{ p: 0 }}>
      <Box sx={{ px: 2.25, pt: 1.75, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Activity of the day — detail</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }}>Every seller's visits, calls, texts, meetings and reports, newest first · click a row to open it</Typography>
        </Box>
        <Typography component="label" htmlFor="crm360-activity-day" sx={{ fontSize: 10.5, fontWeight: 700, color: 'text.secondary' }}>DAY</Typography>
        <Box component="input" id="crm360-activity-day" type="date" value={day} max={businessToday()}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => { if (e.target.value) setDay(e.target.value); }} sx={input} />
        {day !== businessToday() && <Button size="small" onClick={() => setDay(businessToday())} sx={{ minWidth: 0 }}>Today</Button>}
        {all.length > 1 && <SearchField value={query} onChange={setQuery} placeholder="Search any word: seller, agency, customer, report" width="min(320px, 100%)" />}
        {(query.trim() || kind) && <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {all.length}</Typography>}
        <CountPill>{all.length} total</CountPill>
      </Box>
      {all.length > 0 && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ px: 2.25, py: 1 }} role="group" aria-label="Type of activity">
          <Chip size="small" label={`All ${all.length}`} color={kind ? 'default' : 'primary'} variant={kind ? 'outlined' : 'filled'} aria-pressed={!kind} onClick={() => setKind(null)} sx={{ fontWeight: 700 }} />
          {DAY_KINDS.map((k) => {
            const n = all.filter((r) => r.kind === k.key).length;
            return (
              <Chip key={k.key} size="small" label={`${k.label} ${n}`} disabled={!n} aria-pressed={kind === k.key}
                onClick={() => setKind(kind === k.key ? null : k.key)} variant={kind === k.key ? 'filled' : 'outlined'}
                sx={{ fontWeight: 700, ...(kind === k.key ? { bgcolor: k.color, color: '#fff' } : { borderColor: k.color, color: k.color }) }} />
            );
          })}
        </Stack>
      )}
      {loading && <LinearProgress />}
      {forbidden ? (
        <Typography sx={{ fontSize: 14, color: 'text.secondary', p: 2.25 }}>Everyone's activity is for managers: ask one to read it.</Typography>
      ) : error ? (
        <Box sx={{ p: 2 }}><LoadError what="the day's activity" error={error} compact onRetry={() => setRetry((n) => n + 1)} /></Box>
      ) : !loading && shown.length === 0 ? (
        <Typography sx={{ fontSize: 14, color: 'text.secondary', p: 2.25 }}>
          {query.trim() || kind ? 'No activity matches.' : `No activity on ${formatDate(day)}.`}
        </Typography>
      ) : shown.length > 0 && (
        <Box sx={{ overflowX: 'auto' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: tpl, minWidth: 1180 }}>
            {cols.map((c) => (
              <Box key={c} sx={{ bgcolor: 'primary.main', color: '#fff', fontSize: 12, fontWeight: 700, px: 1.25, py: 1.1 }}>{c}</Box>
            ))}
            {shown.map((r, ri) => {
              const bg = ri % 2 ? alpha(t.palette.text.primary, 0.02) : undefined;
              const cell = { fontSize: 13, px: 1.25, py: 1.1, borderBottom: '1px solid', borderColor: 'divider', bgcolor: bg, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' } as const;
              const one = { ...cell, whiteSpace: 'nowrap' } as const;
              const k = dayKindOf(r.kind);
              const go = () => open(r);
              const key = `${r.kind}-${r.id}`;
              return [
                <Box key={`${key}-t`} sx={{ ...one, fontFamily: 'ui-monospace,Menlo,monospace' }} onClick={go}>{r.time ?? '—'}</Box>,
                <Box key={`${key}-k`} sx={cell} onClick={go}>
                  <Box component="span" sx={{ fontSize: 11, fontWeight: 700, color: '#fff', bgcolor: k.color, borderRadius: 999, px: 1, py: 0.25, whiteSpace: 'nowrap' }}>{k.label}</Box>
                  {r.type && r.type !== k.label && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.5 }} noWrap title={r.type}>{r.type}</Typography>}
                </Box>,
                <Box key={`${key}-s`} sx={cell} onClick={go}>
                  {r.faces?.length ? <StaffNames people={r.faces} size={26} /> : (r.seller || '—')}
                </Box>,
                <Box key={`${key}-a`} sx={one} onClick={go} title={r.agency}>
                  {r.agencyId
                    ? <Box component="span" role="link" tabIndex={0} onClick={(e) => { e.stopPropagation(); navigate(`/agencies/${r.agencyId}`); }}
                        sx={{ color: 'primary.main', fontWeight: 700, '&:hover': { textDecoration: 'underline' } }}>{r.agency}</Box>
                    : (r.agency || '—')}
                </Box>,
                <Box key={`${key}-r`} sx={one} onClick={go} title={r.recipient ?? undefined}>{r.restricted ? 'Not shown' : (r.recipient || '—')}</Box>,
                <Box key={`${key}-p`} sx={one} onClick={go} title={r.purpose ?? undefined}>{r.purpose || '—'}</Box>,
                <Box key={`${key}-m`} sx={cell} onClick={go}>
                  {r.reportState ? <ReportMark reportState={r.reportState} /> : r.status ? <Chip size="small" variant="outlined" label={statusLabel(r.status)} /> : '—'}
                </Box>,
                <Box key={`${key}-w`} sx={{ ...cell, whiteSpace: 'normal' }} onClick={go}>
                  {r.restricted ? <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Only the seller and the managers can read this call</Typography>
                    : <WrittenReport text={r.written} query={query} lines={2} />}
                </Box>,
              ];
            })}
          </Box>
        </Box>
      )}
    </Card>
  );
}

/** The online customers behind one bar of Online Lead Stage. */
function LeadListModal({ title, leads, onClose }: { title: string; leads: { id: string; name: string; agency: string | null }[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const shown = leads.filter((l) => textMatches([l.name, l.agency], query));
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography sx={{ fontWeight: 700, fontSize: 16 }}>Online leads · {title}</Typography>
        <Typography variant="caption" color="text.secondary">{leads.length} customer{leads.length === 1 ? '' : 's'} at this stage now</Typography>
        <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={1}>
          <SearchField value={query} onChange={setQuery} placeholder="Search customer or agency" width="min(300px, 100%)" />
          {query.trim() && <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {leads.length}</Typography>}
        </Stack>
        {!shown.length && <Typography variant="body2" color="text.secondary">{query.trim() ? `No customer matches “${query}”.` : 'No customer at this stage.'}</Typography>}
        {shown.map((l) => (
          <Box key={l.id} sx={{ py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography variant="body1" fontWeight={700}>{l.name}</Typography>
            {l.agency && <Typography variant="body2" color="text.secondary">{l.agency}</Typography>}
            <Box sx={{ mt: 0.75 }}>
              <RecordActions r={{ link: `/customers/${l.id}`, openLabel: 'Open customer', leadId: l.id, customerName: l.name }} />
            </Box>
          </Box>
        ))}
      </DialogContent>
    </Dialog>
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
  // The range being typed, applied by Search (owner, 2026-11-26: "add search from this date to this
  // date"). It used to sit inside the DATE menu and reload the whole report on every keystroke.
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);
  useEffect(() => { setF(from); setT(to); }, [from, to]);
  const presets = [{ k: 'today', label: 'Today' }, { k: 'yesterday', label: 'Yesterday' }, { k: '7d', label: 'Last 7 days' }, { k: '30d', label: 'Last 30 days' }, { k: 'month', label: 'This month' }, { k: 'all', label: 'All time' }];
  const apply = (k: string) => {
    // Bangkok's today, not the browser's UTC date — before 07:00 the old `toISOString()` gave yesterday
    const today = businessToday(); let a = ''; let b = '';
    if (k === 'today') { a = today; b = today; }
    else if (k === 'yesterday') { a = shiftYmd(today, -1); b = a; }
    else if (k === '7d') { a = shiftYmd(today, -6); b = today; }
    else if (k === '30d') { a = shiftYmd(today, -29); b = today; }
    else if (k === 'month') { a = `${today.slice(0, 8)}01`; b = today; }
    onChange(k, a, b); setAnchor(null);
  };
  const valid = !!f && !!t && f <= t;
  const dirty = preset !== 'custom' || f !== from || t !== to;
  const display = preset === 'custom' ? `${from || '…'} → ${to || '…'}` : (presets.find((p) => p.k === preset)?.label ?? 'Today');
  const input = { fontSize: 12, p: 0.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, fontFamily: 'inherit', color: 'text.primary', bgcolor: 'background.paper' } as const;
  return (
    <>
      <FilterPill label="DATE" value={display} active={preset !== 'today'} onClick={(e) => setAnchor(e.currentTarget)} />
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} sx={{ '& .MuiPaper-root': { minWidth: 220, mt: 0.5 } }}>
        {presets.map((p) => <MenuItem key={p.k} dense selected={preset === p.k} onClick={() => apply(p.k)} sx={{ fontSize: 13 }}>{p.label}</MenuItem>)}
      </Menu>
      <Stack component="form" direction="row" gap={0.75} alignItems="center" flexWrap="wrap"
        onSubmit={(e: React.FormEvent) => { e.preventDefault(); if (valid) onChange('custom', f, t); }}>
        <Typography sx={{ fontSize: 10.5, fontWeight: 700, color: 'text.secondary' }}>FROM</Typography>
        <Box component="input" type="date" aria-label="From date" value={f} max={t || undefined}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setF(e.target.value)} sx={input} />
        <Typography sx={{ fontSize: 10.5, fontWeight: 700, color: 'text.secondary' }}>TO</Typography>
        <Box component="input" type="date" aria-label="To date" value={t} min={f || undefined}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setT(e.target.value)} sx={input} />
        <Button type="submit" size="small" variant="contained" disabled={!valid || !dirty} sx={{ minWidth: 0, px: 1.5 }}>Search</Button>
        {!!f && !!t && f > t && <Typography sx={{ fontSize: 11, color: 'error.main' }}>From must be on or before To</Typography>}
      </Stack>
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
    hrRows: HoldingRowT[];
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
      walkin: ActivityRowT[];
      online: ActivityRowT[];
      call?: ActivityRowT[];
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
      with: ActivityRowT[];
      without: ActivityRowT[];
    };
  } | null;
  newAgencyBranch: {
    picPurpose: ActivityRowT[];
  } | null;
  /** The visits behind every figure (2026-11-26). Absent from an older server: the figures just stay plain. */
  drill?: DrillPayload;
  /** The online customers behind Online Lead Stage, each with the bucket it was counted in. */
  onlineLeads?: { id: string; name: string; bucket: string; agency: string | null }[];
};

export default function Crm360FlowPage() {
  const h = useHues();
  // Filter controls. Options come from live meta, and every one of them is sent to /crm360 below,
  // so changing a filter changes the figures. (It did not when this block was first written.)
  const [datePreset, setDatePreset] = usePageState('crm360.preset', 'today');
  const [dateFrom, setDateFrom] = usePageState('crm360.from', '');
  const [dateTo, setDateTo] = usePageState('crm360.to', '');
  const [fProject, setFProject] = usePageState('crm360.project', '');
  const [fTeam, setFTeam] = usePageState('crm360.team', '');
  const [fOwner, setFOwner] = usePageState('crm360.owner', '');
  const [fAgency, setFAgency] = usePageState('crm360.agency', '');
  const [fSource, setFSource] = usePageState('crm360.source', '');
  const [fMode, setFMode] = usePageState('crm360.mode', ''); // meeting type — blank = all three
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
  const [leadModal, setLeadModal] = useState<{ title: string; leads: { id: string; name: string; agency: string | null }[] } | null>(null);
  const [hrFilter, setHrFilter] = usePageState<HoldingFilter>('crm360.holdingFilter', null);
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
  // `key` is the bucket the server counted each lead in, so a bar opens exactly its own leads
  const stages = [
    { n: 'Open', key: 'open', v: ols?.open ?? 0, c: h.blue }, { n: '1st', key: 'followUp1', v: ols?.followUp1 ?? 0, c: h.gold }, { n: '2nd', key: 'followUp2', v: ols?.followUp2 ?? 0, c: h.green },
    { n: '3rd', key: 'followUp3', v: ols?.followUp3 ?? 0, c: h.blueDark }, { n: 'Holding', key: 'holding', v: ols?.holding ?? 0, c: h.purple }, { n: 'Reservation', key: 'reservation', v: ols?.reservation ?? 0, c: h.green },
    { n: 'Missed', key: 'missed', v: ols?.missed ?? 0, c: h.sky }, { n: 'Closed Deal', key: 'closedDeals', v: ols?.closedDeals ?? 0, c: h.red }, { n: 'Cancelled', key: 'cancelled', v: ols?.cancelled ?? 0, c: h.slate },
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
  const hrRows = data?.roomStatus.hrRows ?? [];

  // ── the records behind a number (owner, 2026-11-26) ──────────────────────────────────────────
  // Every figure on this page that counts office visits opens the visits the SERVER counted in it —
  // `data.drill` is tagged at the line that does the counting (api/src/crm360/drill.rules.ts), so
  // the list and the number come from one statement and cannot disagree.
  const drillOf = (tag: string): PicVisitRef[] => {
    const d = data?.drill;
    if (!d) return [];
    return (d.tags[tag] ?? []).map((i) => d.visits[i]).filter(Boolean);
  };
  const openTag = (tag: string, title: string, sub: string) => {
    const visits = drillOf(tag);
    if (visits.length) setPicModal({ pic: title, purpose: sub, visits });
  };
  // a picker only when the server sent the tags; an older response leaves the figures as plain text
  const tagPick = (tag: string, title: string, sub: string) => (data?.drill ? () => openTag(tag, title, sub) : undefined);
  const focusHolding = (f: HoldingFilter) => {
    setHrFilter(f);
    document.getElementById('crm360-holding-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const agencyVisitsRows = (data?.agencyVisits ?? []).map((a) => [
    <Pick key="n" n={a.withCustomer + a.withoutCustomer} onPick={tagPick(`agencyName:${a.name}`, a.name, 'All visits')}>{a.name}</Pick>,
    <Pick key="w" n={a.withCustomer} onPick={tagPick(`agencyName:${a.name}:with`, a.name, 'Came with a customer')} sx={{ color: 'primary.main' }}>{a.withCustomer}</Pick>,
    <Pick key="o" n={a.withoutCustomer} onPick={tagPick(`agencyName:${a.name}:without`, a.name, 'Came without a customer')} sx={{ color: 'warning.main' }}>{a.withoutCustomer}</Pick>,
  ]);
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
          <ExportOnly>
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
          </ExportOnly>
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
              <Stack key={name} direction="row" alignItems="baseline" gap={1}
                onClick={tagPick(`purpose:${name}`, 'Purpose of Visit', String(name))}
                sx={{ bgcolor: i === 0 ? alpha(h.gold, 0.12) : 'transparent', border: '1px solid', borderColor: i === 0 ? alpha(h.gold, 0.5) : 'divider', borderRadius: 999, px: 1.75, py: 0.85, ...(data?.drill ? { cursor: 'pointer', '&:hover': { borderColor: 'warning.main', boxShadow: 1 } } : {}) }}>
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
              names={(data?.agencyVisits ?? []).map((a) => a.name)}
            />
            <NewAgencyTable rows={data?.newAgencyBranch?.picPurpose ?? []} period={periodShort} onRow={setPicModal} />
          </Stack>

          {/* right: flow */}
          <Box>
            {/* total visitor hero */}
            <Box sx={{ maxWidth: 440, mx: 'auto', bgcolor: 'background.paper', color: 'text.primary', border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2.25 }}>
              <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.16em', color: 'text.secondary', textAlign: 'center' }}>TOTAL VISITORS</Typography>
              <Box sx={{ textAlign: 'center' }}>
                <Pick n={heroTotal} onPick={tagPick('all', 'Total visitors', periodShort)}>
                  <Typography component="span" sx={{ fontSize: 44, fontWeight: 700, lineHeight: 1.05, mt: 0.5, display: 'inline-block' }}>{heroTotal}</Typography>
                </Pick>
              </Box>
              <Typography sx={{ fontSize: 11, color: h.green, textAlign: 'center' }}>visitors · {periodShort}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, mt: 1.75 }}>
                {([['● REGISTERED AGENCY', heroAgency, h.blue, 'agency', 'Registered agency'], ['● DIRECT CUSTOMER', heroCustomer, h.gold, 'direct', 'Direct customer']] as const).map(([lab, val, col, tag, title]) => (
                  <Box key={lab} onClick={tagPick(tag, title, periodShort)}
                    sx={{ bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', borderRadius: 1.25, p: 1.5, textAlign: 'center', ...(data?.drill && val > 0 ? { cursor: 'pointer', '&:hover': { borderColor: col } } : {}) }}>
                    <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.1em', color: col }}>{lab}</Typography>
                    <Typography sx={{ fontSize: 26, fontWeight: 700, mt: 0.5 }}>{val}</Typography>
                  </Box>
                ))}
              </Box>
              {/*
                Who the visitors were (2026-12-10: "split the visitors: agency + customer, walk-in, old
                customer, agency alone"). The same counts and the same visits as the branches below and
                the Manager Report: an agency that brought a customer or came alone is the bring-customer
                answer of its visit (one not answered is in neither), an old customer is a walk-in who had
                been here before.
              */}
              <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.12em', color: 'text.secondary', textAlign: 'center', mt: 1.75 }}>
                WHO CAME
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 0.75 }}>
                {([
                  ['AGENCY + CUSTOMER', vfb.yes, h.blue, ['ab:with:brought:yes', 'ab:without:brought:yes'], 'Agency with a customer'],
                  ['AGENCY ALONE', vfb.no, h.gold, ['ab:with:brought:no', 'ab:without:brought:no'], 'Agency came alone'],
                  ['WALK-IN', vfc.walkin, h.green, ['direct:walkin'], 'Walk-in customers'],
                  ['OLD CUSTOMER', vf.walkinKind.old, h.purple, ['direct:walkin:kind:existing'], 'Old customers (walk-in)'],
                ] as const).map(([lab, val, col, tags, title]) => {
                  const pick = data?.drill && val > 0 ? () => {
                    const seen = new Set<string>();
                    const visits = tags.flatMap((tg) => drillOf(tg)).filter((x) => !seen.has(x.id) && !!seen.add(x.id));
                    if (visits.length) setPicModal({ pic: title, purpose: periodShort, visits });
                  } : undefined;
                  return (
                    <Box key={lab} onClick={pick} role={pick ? 'button' : undefined} tabIndex={pick ? 0 : undefined}
                      onKeyDown={pick ? (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } } : undefined}
                      aria-label={pick ? `Open ${title}` : undefined}
                      sx={{ bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', borderLeft: `3px solid ${col}`, borderRadius: 1.25, px: 1.25, py: 1, ...(pick ? { cursor: 'pointer', '&:hover': { borderColor: col } } : {}) }}>
                      <Typography sx={{ fontSize: 9.5, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.08em', color: col, fontWeight: 700 }}>{lab}</Typography>
                      <Typography sx={{ fontSize: 22, fontWeight: 700, lineHeight: 1.2 }}>{val}</Typography>
                    </Box>
                  );
                })}
              </Box>
              {/* all three meeting types are counted in the flow — this is how they split */}
              <Typography sx={{ fontSize: 10, fontFamily: 'ui-monospace,Menlo,monospace', letterSpacing: '.12em', color: 'text.secondary', textAlign: 'center', mt: 1.75 }}>
                BY MEETING TYPE{mm?.filter ? ' · FILTERED' : ''}
              </Typography>
              <ModeLine t={mm?.all} dense onPick={data?.drill ? (m, l) => openTag(`mode:all:${m}`, 'Meeting type', l) : undefined} />
            </Box>

            {/* two branches — sized to content (no forced equal-height stretch), divider spans the row */}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 2px 1fr', gap: 3, mt: 3, alignItems: 'start' }}>
              {/* agency branch */}
              <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontFamily: 'ui-monospace,Menlo,monospace', fontSize: 11, letterSpacing: '.12em', color: 'primary.main', textAlign: 'center', fontWeight: 700, mb: 1.25 }}>AGENCY BRANCH</Typography>
                {/* overview: all agency visits split with / without appointment */}
                <Card title="W &amp; W/O Appointment" sx={{ height: 'auto' }}>
                  <Donut tight center={String(abApptTotal)} label="AGENCY" onPick={(tag, name) => openTag(tag, 'Agency visits', name)} segments={[
                    { name: 'W Appt.', value: abApptWith, pct: pct(abApptWith, abApptTotal || 1), color: h.green, tag: 'ab:with' },
                    { name: 'W/O Appt.', value: abApptWithout, pct: pct(abApptWithout, abApptTotal || 1), color: h.blue, tag: 'ab:without' },
                  ]} />
                  <ModeLine t={mm?.agency} dense onPick={data?.drill ? (m, l) => openTag(`mode:agency:${m}`, 'Agency visits', l) : undefined} />
                </Card>
                {/* Two lanes stacked: With Appointment · Without Appointment — each = bring/not donut + PIC·Purpose */}
                {AGENCY_LANES.map((lane) => {
                  const br = ab?.brought[lane.key] ?? { yes: 0, no: 0, blank: 0 };
                  const brTotal = br.yes + br.no;
                  const rows = ab?.picPurpose[lane.key] ?? [];
                  return (
                    <Card key={lane.key} sx={{ mt: 2.5, height: 'auto' }}>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>{lane.label}</Typography>
                      <Donut tight size={92} center={String(brTotal)} label="TOTAL" onPick={(tag, name) => openTag(tag, `Agency · ${lane.label}`, name)} segments={[
                        { name: 'Bring Customer', value: br.yes, pct: pct(br.yes, brTotal || 1), color: h.blue, tag: `ab:${lane.key}:brought:yes` },
                        { name: 'Not Bring Customer', value: br.no, pct: pct(br.no, brTotal || 1), color: h.gold, tag: `ab:${lane.key}:brought:no` },
                      ]} />
                      {br.blank > 0 && (
                        <Pick n={br.blank} onPick={tagPick(`ab:${lane.key}:brought:blank`, `Agency · ${lane.label}`, 'Bring-customer not recorded')}>
                          <Typography component="span" sx={{ fontSize: 10.5, color: 'text.disabled', mt: 1, display: 'inline-block' }}>Not recorded: {br.blank} <Box component="span" sx={{ opacity: 0.7 }}>(bring-customer answer not yet filled)</Box></Typography>
                        </Pick>
                      )}
                      {/* the customer the agency brought — new or existing */}
                      <KindLine label="Customer brought" k={ab?.broughtKind?.[lane.key]}
                        onPick={data?.drill ? (k, l) => openTag(`ab:${lane.key}:kind:${k}`, `Agency · ${lane.label}`, `Customer brought · ${l}`) : undefined} />
                      <Typography sx={{ fontSize: 10, letterSpacing: '.1em', color: 'text.disabled', fontWeight: 700, mt: 2, mb: 0.5 }}>PIC · PURPOSE · {rows.length}</Typography>
                      <ActivityTable kind="agency" rows={rows} empty={`No agency visits ${periodShort}.`} onRow={setPicModal} />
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
                  <Donut tight center={String(vfCustTotal)} label="CUSTOMER" onPick={(tag, name) => openTag(tag, 'Direct customers', name)} segments={[
                    { name: 'Online', value: vf.customers.online, pct: pct(vf.customers.online, vfCustTotal || 1), color: h.blue, tag: 'direct:online' },
                    { name: 'Call', value: vfCall, pct: pct(vfCall, vfCustTotal || 1), color: h.purple, tag: 'direct:call' },
                    { name: 'Walk-in', value: vf.customers.walkin, pct: pct(vf.customers.walkin, vfCustTotal || 1), color: h.green, tag: 'direct:walkin' },
                  ]} />
                  <ModeLine t={mm ? { marina_office: mm.online.marina_office + mm.call.marina_office + mm.walkin.marina_office, online_meeting: mm.online.online_meeting + mm.call.online_meeting + mm.walkin.online_meeting, project_visit: mm.online.project_visit + mm.call.project_visit + mm.walkin.project_visit } : undefined} dense
                    onPick={data?.drill ? (m, l) => openTag(`mode:direct:${m}`, 'Direct customers', l) : undefined} />
                </Card>
                {/* Online and Call lanes — each: With / Without Appointment, New / Existing, then PIC · Purpose */}
                {DIRECT_LANES.map((lane) => {
                  const d = db?.[lane.key] ?? emptyLane;
                  const tot = d.appt.with + d.appt.without;
                  return (
                    <Card key={lane.key} sx={{ mt: 2.5, height: 'auto' }}>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>{lane.label}</Typography>
                      <Donut tight size={92} center={String(tot)} label="TOTAL" onPick={(tag, name) => openTag(tag, lane.label, name)} segments={[
                        { name: 'W Appt.', value: d.appt.with, pct: pct(d.appt.with, tot || 1), color: h.green, tag: `direct:${lane.key}:with` },
                        { name: 'W/O Appt.', value: d.appt.without, pct: pct(d.appt.without, tot || 1), color: lane.color, tag: `direct:${lane.key}:without` },
                      ]} />
                      <KindLine label="With appointment" k={d.kind.with}
                        onPick={data?.drill ? (k, l) => openTag(`direct:${lane.key}:with:kind:${k}`, lane.label, `With appointment · ${l}`) : undefined} />
                      <KindLine label="Without appointment" k={d.kind.without}
                        onPick={data?.drill ? (k, l) => openTag(`direct:${lane.key}:without:kind:${k}`, lane.label, `Without appointment · ${l}`) : undefined} />
                      <ModeLine t={mm?.[lane.key]} dense onPick={data?.drill ? (m, l) => openTag(`mode:${lane.key}:${m}`, lane.label, l) : undefined} />
                      {lane.key === 'online' && (
                        <Box sx={{ mt: 2 }}>
                          <Typography sx={{ fontSize: 10, letterSpacing: '.1em', color: 'text.disabled', fontWeight: 700, mb: 0.5 }}>ONLINE CHANNELS · {channels.total}</Typography>
                          {channels.items.length === 0 ? (
                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>No online visits {periodShort}.</Typography>
                          ) : (
                            <Box sx={{ overflowX: 'auto' }}>
                              <Stack direction="row" alignItems="flex-end" justifyContent="center" gap={1.25} sx={{ minWidth: 'min-content', px: 1 }}>
                                {channels.items.map((c) => (
                                  <Stack key={c.key} alignItems="center" onClick={tagPick(`channel:${c.key}`, 'Online channel', c.label)}
                                    sx={{ width: 40, flex: 'none', ...(data?.drill && c.count > 0 ? { cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } } : {}) }}>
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
                        <DirectActivity rows={data?.customerBranch?.picPurpose[lane.key] ?? []} empty={`No ${lane.label.toLowerCase()} customers ${periodShort}.`} onRow={setPicModal} />
                      </Box>
                    </Card>
                  );
                })}
                {/* Walk-in — no appointment by definition, so New / Old only */}
                <Card sx={{ mt: 2.5, height: 'auto' }}>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 700, textAlign: 'center' }}>Walk-in <Box component="span" sx={{ fontWeight: 400, color: 'text.disabled' }}>· without appointment</Box></Typography>
                  <Donut tight size={92} center={String(vfWalkTotal)} label="WALK-IN" onPick={(tag, name) => openTag(tag, 'Walk-in', name)}
                    segments={[
                      { name: 'Old Customer', value: vf.walkinKind.old, pct: pct(vf.walkinKind.old, vfWalkTotal || 1), color: h.blue, tag: 'direct:walkin:kind:existing' },
                      { name: 'New Customer', value: vf.walkinKind.new, pct: pct(vf.walkinKind.new, vfWalkTotal || 1), color: h.gold, tag: 'direct:walkin:kind:new' },
                    ]} />
                  {(db?.walkin.kind.blank ?? 0) > 0 && (
                    <Pick n={db?.walkin.kind.blank ?? 0} onPick={tagPick('direct:walkin:kind:blank', 'Walk-in', 'New / Old not recorded')}>
                      <Typography component="span" sx={{ fontSize: 10.5, color: 'text.disabled', mt: 1, display: 'inline-block' }}>Not recorded: {db?.walkin.kind.blank}</Typography>
                    </Pick>
                  )}
                  <ModeLine t={mm?.walkin} dense onPick={data?.drill ? (m, l) => openTag(`mode:walkin:${m}`, 'Walk-in', l) : undefined} />
                  <Box sx={{ mt: 2 }}>
                    <DirectActivity rows={data?.customerBranch?.picPurpose.walkin ?? []} empty={`No walk-in customers ${periodShort}.`} onRow={setPicModal} />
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
            <Pick n={hrTotal} onPick={() => focusHolding(null)}>
              <Typography component="span" sx={{ fontSize: 32, fontWeight: 700, lineHeight: 1 }}>{hrTotal}</Typography>
            </Pick>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>deals in the bucket now · {hrValueB} value</Typography>
          </Stack>
          <Stack direction="row" gap={2} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
            <Pick n={hrHolding} onPick={() => focusHolding({ side: 'holding', label: 'Holding' })}><Typography component="span" sx={{ fontSize: 11.5 }}><b>{hrHolding}</b> Holding</Typography></Pick>
            <Pick n={hrReservation} onPick={() => focusHolding({ side: 'reservation', label: 'Reservation' })}><Typography component="span" sx={{ fontSize: 11.5 }}><b>{hrReservation}</b> Reservation</Typography></Pick>
            <Typography component="div" sx={{ fontSize: 11.5, color: 'text.secondary' }}>
              <Pick n={hrKind.new} onPick={() => focusHolding({ kind: 'new', label: 'New customers' })}>New {hrKind.new}</Pick>
              {' · '}
              <Pick n={hrKind.existing} onPick={() => focusHolding({ kind: 'existing', label: 'Existing customers' })}>Existing {hrKind.existing}</Pick>
            </Typography>
          </Stack>
          <Box sx={{ display: 'grid', gap: 1.1, mt: 1.75 }}>
            {([['agency', 'Agency', h.gold], ['walkin', 'Walk-in', h.green], ['online', 'Online', h.blue], ['call', 'Call', h.purple]] as const).map(([key, label, color]) => (
              <Pick key={key} n={hrSource[key]} onPick={() => focusHolding({ source: key, label: `Source: ${label}` })} sx={{ display: 'block' }}>
                <SplitBar label={label} value={hrSource[key]} segs={[{ pct: pctI(hrSource[key], hrSrcTotal), color }]} />
              </Pick>
            ))}
          </Box>
        </Card>

        {/* Online Lead Stage — relocated from the Customer Branch; wider (9 categories) */}
        <Card title="Online Lead Stage" sx={{ height: 'auto' }}>
          <Stack direction="row" alignItems="flex-end" justifyContent="center" gap={0.75} sx={{ height: 96, mt: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
            {stages.map((s) => <Box key={s.n} sx={{ width: 18, height: `${(s.v / stageMax) * 100}%`, bgcolor: s.c }} />)}
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '8px 10px', mt: 1.75 }}>
            {stages.map((s) => (
              <Pick key={s.n} n={s.v} onPick={data?.onlineLeads ? () => setLeadModal({ title: s.n, leads: (data.onlineLeads ?? []).filter((l) => l.bucket === s.key) }) : undefined}>
                <Stack direction="row" alignItems="center" gap={0.75}>
                  <Box sx={{ width: 9, height: 9, bgcolor: s.c, flex: 'none' }} />
                  <Typography sx={{ fontSize: 11 }}>{s.n}</Typography>
                  <Typography sx={{ fontSize: 10.5, color: 'text.secondary', fontFamily: 'ui-monospace,Menlo,monospace' }}>{s.v}</Typography>
                </Stack>
              </Pick>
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
      <Box id="crm360-holding-table" sx={{ mt: 2.75, scrollMarginTop: 80 }}>
        <HoldingTable rows={hrRows} total={hrTotal} filter={hrFilter} onClear={() => setHrFilter(null)} />
      </Box>

      {/* Everybody's activity of one day, in the same layout (2026-12-10); its own day, today by default */}
      <Box id="crm360-activity-day-table" sx={{ mt: 2.75, scrollMarginTop: 80 }}>
        <ActivityDayTable team={fTeam || undefined} />
      </Box>

      {/* Quotations issued in Booking for the same period (owner, 2026-11-26). All-time has no range
          to ask Booking for, so it is left off, like the report strip. */}
      {!data.range.all && datePreset !== 'all' && (
        <Box sx={{ mt: 2.75 }}>
          <BookingQuotationsPanel from={data.range.from} to={data.range.to} period={periodShort} />
        </Box>
      )}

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
      {leadModal && <LeadListModal title={leadModal.title} leads={leadModal.leads} onClose={() => setLeadModal(null)} />}
    </Box>
  );
}
