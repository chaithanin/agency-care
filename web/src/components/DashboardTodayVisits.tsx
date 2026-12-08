import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Chip, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip,
  Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import {
  TodayVisitRow, VISIT_TILE_LABEL, VisitTile, hasWriteUp, visitCategoryLabel, visitClock, visitFigures,
  visitTileMatches,
} from '../api/todayVisits';
import { visitTileDrillDown } from '../api/planQuery';
import { businessToday } from '../utils/today';
import { useRealtime } from '../realtime/realtime';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import StaffName from './StaffName';
import WrittenReport from './WrittenReport';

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
 * ── The figures filter in place, and now also open out ─────────────────────
 *
 * They used not to open anywhere. The note here said why: `PlansPage` seeded its range to today
 * MINUS TWO DAYS and ignored `?from=`/`?to=`, so a link from a one-day figure opened roughly three
 * times the rows it counted. That gap is closed (owner, 2026-11-11) — `PlansPage` reads the range
 * from the URL — so the card keeps its in-place filtering AND offers a way out to the full screen.
 *
 * Clicking a figure still filters here rather than navigating: that behaviour works and nobody
 * asked for it to change. The link is additive, one control under the figures.
 *
 * ── Not every tile can be linked exactly, and the card says which ──────────
 *
 * `/plans` sends ONE status to the server, so only a tile whose bucket is a single status opens on
 * exactly the rows it counted — `done` today. `toGo` is four statuses, `off` is three, and
 * `reported` is not a status at all ("completed AND written up"). For those the link opens the
 * whole day and SAYS SO, in its label and its tooltip. A figure reading 3 that silently opens 12 is
 * the failure this block refused to ship before; saying it out loud is not the same failure.
 * `visitTileDrillDown` works this out from `VISIT_TILE_STATUSES`, so widening a bucket makes the
 * link inexact by itself instead of leaving a stale claim here.
 */
export default function DashboardTodayVisits({ search = '' }: { search?: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<TodayVisitRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tile, setTile] = useState<VisitTile | null>(null);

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
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const items = useMemo(() => (rows ?? []).filter((r) => {
    if (tile && !visitTileMatches(tile, r)) return false;
    if (!words.length) return true;
    const hay = `${r.agency.name} ${r.agency.code} ${r.employee.name} ${visitCategoryLabel(r)} ${r.written ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }), [rows, tile, search]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Clicking the active tile again clears it — the same control turns the filter off. */
  const pick = (t: VisitTile) => setTile((cur) => (cur === t ? null : t));

  /** Where "open this on the full screen" goes, and whether it lands on exactly these rows. */
  const drill = visitTileDrillDown(tile, businessToday());

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1}>
        <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>
          VISITS, CALLS &amp; TEXTS ({f.planned})
        </Typography>
      </Stack>

      {err ? <LoadError compact what="today's visit plans" error={err} onRetry={load} />
        : !rows ? <LinearProgress />
        : (
          <>
            <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
              <VisitFigure label="Planned" value={f.planned} onClick={() => setTile(null)} active={tile === null} />
              <VisitFigure label="Completed" value={f.done} color="#16a34a" onClick={() => pick('done')} active={tile === 'done'} />
              {/* Hinted as a SUBSET, not a fifth state: Planned = Completed + Still to go +
                  Cancelled, and Written up sits inside Completed. Without the hint a reader adds
                  all five and overcounts. */}
              <VisitFigure
                label="Written up" value={f.reported} color="#2563eb"
                hint="Of the completed ones, how many already have a report — counted inside Completed, not in addition to it"
                onClick={() => pick('reported')} active={tile === 'reported'}
              />
              <VisitFigure label="Still to go" value={f.toGo} color={f.toGo ? '#d97706' : undefined} onClick={() => pick('toGo')} active={tile === 'toGo'} />
              <VisitFigure label="Cancelled or moved" value={f.off} hint="Cancelled, rescheduled or postponed — not work still owed today" onClick={() => pick('off')} active={tile === 'off'} />
              {/* Only ever appears if `VisitStatus` gains a value this card does not know. Shown
                  rather than absorbed, so the figures keep adding up out loud. */}
              {f.unclassified > 0 && (
                <VisitFigure label="Other status" value={f.unclassified} hint="A plan status this card does not recognise yet — open the row to see it" />
              )}
            </Stack>

            <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
              {tile && (
                <>
                  <Chip size="small" color="primary" label={`Showing: ${VISIT_TILE_LABEL[tile]}`} onDelete={() => setTile(null)} />
                  <Button size="small" onClick={() => setTile(null)}>Show all of today</Button>
                </>
              )}
              {/*
                The way out to the full screen. `businessToday()` and not the browser's date, for
                the same reason the fetch above uses it: `planDate` is compared as a Bangkok
                calendar day, so a UTC "today" sends the link to the wrong day before 07:00 local.
              */}
              <Tooltip title={drill.exact
                ? 'Opens the same rows on Activity Plan'
                : `Activity Plan filters by one status at a time, and ${VISIT_TILE_LABEL[tile!].toLowerCase()} is not one — the list there opens on the whole day`}>
                <Button size="small" component={RouterLink} to={drill.href} sx={{ ml: tile ? 0 : 'auto' }}>
                  {drill.label}
                </Button>
              </Tooltip>
            </Stack>

            <Box sx={{ maxHeight: 360, overflow: 'auto' }}>
              <Table size="small" stickyHeader sx={{ minWidth: 640 }}>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
                  <TableCell>Time</TableCell><TableCell>Agency</TableCell><TableCell>Category</TableCell>
                  <TableCell>Salesperson</TableCell><TableCell>Status</TableCell><TableCell>Report</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {items.length === 0 ? (
                    <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                      {/* A filtered-empty table is a different fact from an empty day and must not
                          borrow its wording. */}
                      {tile
                        ? <EmptyState title={`Nothing under ${VISIT_TILE_LABEL[tile].toLowerCase()} today`} message="Pick another figure above, or Show all of today." />
                        : words.length
                        ? <EmptyState title="No matching visits" message="Try different search words, or clear the search." />
                        : <EmptyState title="No visits planned for today" message="Plans made on Routine Visits, Calls & Text appear here on their day." />}
                    </TableCell></TableRow>
                  ) : items.map((r) => (
                    <TableRow
                      key={r.id} hover sx={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/visits/${r.id}`)}
                    >
                      <TableCell sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{visitClock(r) || '—'}</TableCell>
                      <TableCell>{r.agency.name}</TableCell>
                      <TableCell>{visitCategoryLabel(r)}</TableCell>
                      <TableCell><StaffName name={r.employee.name} employeeId={r.employee.id} /></TableCell>
                      <TableCell><Chip size="small" label={r.status.replace(/_/g, ' ')} sx={{ fontWeight: 600 }} /></TableCell>
                      <TableCell sx={{ width: '38%' }}>
                        {hasWriteUp(r) && <Chip size="small" label="Written up" sx={{ bgcolor: '#dcfce7', color: '#166534', fontWeight: 700, mb: r.written ? 0.5 : 0 }} />}
                        {(r.written || !hasWriteUp(r)) && <WrittenReport text={r.written} query={search} lines={2} empty="—" />}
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
      <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{label}</Typography>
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
