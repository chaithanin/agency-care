import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Chip, LinearProgress, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import {
  TodayVisitRow, VISIT_TILE_LABEL, VisitTile, visitCategoryLabel, visitClock, visitFigures, visitTileMatches,
} from '../api/todayVisits';
import { visitTileDrillDown } from '../api/planQuery';
import { businessToday } from '../utils/today';
import { phoneCards } from '../utils/phoneCards';
import { PLAN_CATEGORIES, callOrTextOpen, countByCategory, planCategoryKey } from '../utils/planCategory';
import { statusColor, statusLabel } from '../utils/status';
import { textMatches } from '../utils/textMatch';
import { useRealtime } from '../realtime/realtime';
import ChooseCallOrText from './ChooseCallOrText';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import ReportMark, { reportMarkText } from './ReportMark';
import SearchField from './SearchField';
import StaffName from './StaffName';
import WrittenReport from './WrittenReport';

/** What the plan is about, as the seller planned it. */
const detailsOf = (r: TodayVisitRow) => [r.about, r.requestDetails].filter(Boolean).join(' · ');

/** Every text of a row, so the search finds whatever a person can read in it. */
const textOf = (r: TodayVisitRow) => [
  visitClock(r), r.agency.name, r.agency.code, r.employee.name, r.employee.code, visitCategoryLabel(r), detailsOf(r),
  statusLabel(r.status), reportMarkText(r), r.written,
];

/**
 * Dashboard → Today → the visit plans half (2026-11-10).
 *
 * See the long note at the top of `api/todayVisits.ts` for why this block exists: the card counted
 * appointments only, this team works in visit plans, and a permission fix could never have made the
 * appointment figure non-zero.
 *
 * ── Scope comes from the server, and is not re-derived here ─────────────────
 *
 * `GET /visits/plans?date=` is the list PlansPage already uses, and `visit.service.listPlans`
 * decides whose rows come back: a manager or closer sees everyone, anyone else sees the plans they
 * own PLUS the ones they attended. That is the owner's rule from 2026-10-05 and the reason this
 * component does no filtering of its own — a second copy of a visibility rule is this codebase's
 * most frequent defect.
 *
 * ── The figures filter in place, and also open out ─────────────────────────
 *
 * Clicking a figure filters the table here. The link under the figures opens the same day on Activity
 * Plan with the same figure and category chosen: both pages read the same list and ask the same rule
 * (`visitTileMatches`, `planCategoryKey`), so the two cannot show a different number of rows.
 *
 * Search and category (2026-12-08): the box here belongs to this list; what is typed in the search at
 * the top of the Dashboard still narrows it too.
 */
export default function DashboardTodayVisits({ search: pageSearch = '' }: { search?: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<TodayVisitRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tile, setTile] = useState<VisitTile | null>(null);
  const [category, setCategory] = useState('');
  const [own, setOwn] = useState('');

  const load = useCallback(() => {
    setErr(null);
    // The Bangkok business day, not the browser's. `planDate` is matched for exact equality by the
    // server, so a UTC "today" would ask for the wrong day for everyone before 07:00 local.
    api.get<TodayVisitRow[]>('/visits/plans', { params: { date: businessToday() } })
      .then((r) => setRows(r.data))
      .catch((e) => setErr(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);
  useRealtime(['visits'], load);

  const f = useMemo(() => visitFigures(rows ?? []), [rows]);
  const search = `${pageSearch} ${own}`.trim();
  const found = useMemo(
    () => (rows ?? []).filter((r) => (!tile || visitTileMatches(tile, r)) && textMatches(textOf(r), search)),
    [rows, tile, search],
  );
  /** Counted before the category is applied: each choice says how many rows it will show. */
  const perCategory = useMemo(() => countByCategory(found), [found]);
  const items = category ? found.filter((r) => planCategoryKey(r) === category) : found;
  const narrowed = !!(tile || category || search);
  const showAll = () => { setTile(null); setCategory(''); setOwn(''); };

  /** Clicking the active tile again clears it — the same control turns the filter off. */
  const pick = (t: VisitTile) => setTile((cur) => (cur === t ? null : t));

  const drill = visitTileDrillDown(tile, businessToday(), category);

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1.5} mb={1.5} flexWrap="wrap">
        <Typography variant="subtitle2" fontWeight={700} color="text.secondary">
          VISITS, CALLS &amp; TEXTS ({f.planned})
        </Typography>
        {!!rows && (
          <>
            <SearchField value={own} onChange={setOwn} width="min(340px, 100%)" placeholder="Search agency, seller, category or report" />
            <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)}
              sx={{ minWidth: 'min(240px, 100%)' }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
              <MenuItem value="">All categories ({found.length})</MenuItem>
              {PLAN_CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label} ({perCategory[c.key] ?? 0})</MenuItem>)}
            </TextField>
          </>
        )}
      </Stack>

      {err ? <LoadError compact what="today's visit plans" error={err} onRetry={load} />
        : !rows ? <LinearProgress />
        : (
          <>
            <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
              <VisitFigure label="Planned" value={f.planned} onClick={() => setTile(null)} active={tile === null} />
              <VisitFigure label={VISIT_TILE_LABEL.done} value={f.done} color="#16a34a"
                hint="It happened: checked in, the call or text recorded, or the report written"
                onClick={() => pick('done')} active={tile === 'done'} />
              {/* The two report figures are hinted as counted INSIDE Made, not as further states:
                  Planned = Made + Still to go + Cancelled. Without the hint a reader adds them all. */}
              <VisitFigure label={VISIT_TILE_LABEL.reported} value={f.reported} color="#2563eb"
                hint="Counted inside Made, not in addition to it" onClick={() => pick('reported')} active={tile === 'reported'} />
              <VisitFigure label={VISIT_TILE_LABEL.missing} value={f.missing} color={f.missing ? '#dc2626' : undefined}
                hint="Made, and the seller has not written a report: counted inside Made" onClick={() => pick('missing')} active={tile === 'missing'} />
              <VisitFigure label={VISIT_TILE_LABEL.toGo} value={f.toGo} color={f.toGo ? '#d97706' : undefined} onClick={() => pick('toGo')} active={tile === 'toGo'} />
              <VisitFigure label={VISIT_TILE_LABEL.off} value={f.off} hint="Cancelled, rescheduled or postponed — not work still owed today" onClick={() => pick('off')} active={tile === 'off'} />
              {/* Only ever appears if `VisitStatus` gains a value this card does not know. Shown
                  rather than absorbed, so the figures keep adding up out loud. */}
              {f.unclassified > 0 && (
                <VisitFigure label="Other status" value={f.unclassified} hint="A plan status this card does not recognise yet — open the row to see it" />
              )}
            </Stack>

            <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
              {narrowed && (
                <>
                  <Typography variant="body2" color="text.secondary" role="status">{items.length} of {rows.length}{tile ? ` · ${VISIT_TILE_LABEL[tile]}` : ''}</Typography>
                  <Button size="small" onClick={showAll}>Show all of today</Button>
                </>
              )}
              <Button size="small" component={RouterLink} to={drill.href} sx={{ ml: 'auto' }}>
                {drill.label}
              </Button>
            </Stack>

            <Box sx={{ maxHeight: 520, overflow: 'auto' }}>
              <Table size="small" stickyHeader sx={(t) => ({ minWidth: 820, '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: phoneCards(2, 6) })}>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
                  <TableCell>Time</TableCell><TableCell sx={{ width: '24%' }}>Agency</TableCell><TableCell>Category</TableCell>
                  <TableCell>Salesperson</TableCell><TableCell>Status</TableCell><TableCell sx={{ width: '34%' }}>Report</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {items.length === 0 ? (
                    <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                      {/* A filtered-empty table is a different fact from an empty day and must not
                          borrow its wording. */}
                      {narrowed && rows.length
                        ? <EmptyState title="Nothing of today matches" message="Try other words, another figure or another category, or Show all of today." />
                        : <EmptyState title="No visits planned for today" message="Plans made on Routine Visits, Calls & Text appear here on their day." />}
                    </TableCell></TableRow>
                  ) : items.map((r) => (
                    <TableRow
                      key={r.id} hover sx={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/visits/${r.id}`)}
                    >
                      <TableCell sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{visitClock(r) || '—'}</TableCell>
                      <TableCell>
                        <Link component={RouterLink} to={`/agencies/${r.agency.id}`} underline="hover" onClick={(e) => e.stopPropagation()}>{r.agency.name}</Link>
                        {detailsOf(r) && <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 400, overflowWrap: 'anywhere' }}>{detailsOf(r)}</Typography>}
                      </TableCell>
                      <TableCell>
                        {callOrTextOpen(r)
                          ? <ChooseCallOrText planId={r.id} sellerId={r.employee.id}
                              onChosen={(v) => setRows((all) => all && all.map((x) => (x.id === r.id ? { ...x, plannedCommunicationType: v } : x)))} />
                          : visitCategoryLabel(r)}
                      </TableCell>
                      <TableCell><StaffName name={r.employee.name} employeeId={r.employee.id} /></TableCell>
                      <TableCell><Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status, 'plan')} sx={{ fontWeight: 600 }} /></TableCell>
                      <TableCell>
                        <Stack gap={0.5} alignItems="flex-start">
                          <ReportMark reportState={r.reportState} followUpMissing={r.followUpMissing} />
                          {r.written && <WrittenReport text={r.written} query={search} />}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </>
        )}
    </Box>
  );
}

/**
 * One figure on this block.
 *
 * Kept local rather than imported from `DashboardAppointments`: that one is not exported, and
 * lifting it into a shared component is a refactor of a working card for no behavioural gain.
 */
function VisitFigure({ label, value, color, hint, onClick, active }: {
  label: string; value: number; color?: string; hint?: string;
  onClick?: () => void; active?: boolean;
}) {
  const body = (
    <>
      <Typography sx={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1, color: color ?? 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
    </>
  );
  const box = {
    px: 1.5, py: 1, minWidth: 96, borderRadius: 1.5, border: '1px solid', borderColor: active ? 'primary.main' : 'divider',
    bgcolor: active ? 'action.selected' : 'transparent', textAlign: 'left' as const, display: 'block',
  };
  // Without `onClick` it stays a plain box: a tile that lifts on hover and then does nothing reads
  // as a broken page.
  const el = onClick
    ? <ButtonBase onClick={onClick} aria-label={`Show ${label}`} aria-pressed={!!active} sx={{ ...box, '&:hover': { borderColor: 'primary.main' } }}>{body}</ButtonBase>
    : <Box sx={box}>{body}</Box>;
  return hint ? <Tooltip title={hint}><Box component="span">{el}</Box></Tooltip> : el;
}
