import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { toast } from '../components/toast';
import {
  Box, Paper, Stack, Typography, Button, IconButton, CircularProgress, Menu, MenuItem,
  Checkbox, ListItemText, Tooltip, FormControlLabel, Switch, ToggleButton, ToggleButtonGroup,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Chip, Alert,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ChevronRight';
import DownloadIcon from '@mui/icons-material/Download';
import PhoneIcon from '@mui/icons-material/Phone';
import PlaceIcon from '@mui/icons-material/Place';
import AddIcon from '@mui/icons-material/Add';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import ActivityDetailDialog from '../components/ActivityDetailDialog';
import { statusColor, statusLabel, statusIcon } from '../utils/status';
import ResponsiveFilters, { countActive } from '../components/ResponsiveFilters';
import SearchIcon from '@mui/icons-material/Search';
import InputAdornment from '@mui/material/InputAdornment';
import { formatDate } from '../utils/format';
import { ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { ddmmyy } from '../utils/exportName';
import { usePageState } from '../hooks/usePageState';
import { ExportOnly } from '../auth/exportAccess';

interface Activity {
  id: string; employeeId: string | null; agencyId: string | null; date: string; type: string; title: string;
  keyActivity: string; customerName: string; status: string;
  /** Every Key Activity true of the item (a Visit Us orientation is both) - the server's sale-plan-keys.rules */
  keys?: string[];
  /** Notes and names the search box also looks in */
  searchText?: string;
}
interface AgencyRef { id: string; name: string; phone?: string; location?: string; mapLink?: string }
interface Staff { id: string; name: string; position?: string; agencies?: AgencyRef[] }
interface Resp { from: string; to: string; days: string[]; staff: Staff[]; activities: Activity[] }

// activity status accent (left border) — same meaning as the shared status chips
const statusBorder = (s: string) => { const c = statusColor(s); return c === 'default' ? 'grey.400' : `${c}.main`; };
const TYPE_COLOR: Record<string, string> = { activity: '#2563eb', task: '#f59e0b', conversation: '#10b981' };
const ALL_TYPE = ['activity', 'conversation', 'task'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NO_AGENCY = '__none__';

// ── sticky: lock table header (top) + agency column (left) ──
const stickyLeftCell = { position: 'sticky', left: 0, zIndex: 2, bgcolor: 'background.paper' } as const;
const stickyLeftHeader = { position: 'sticky', left: 0, zIndex: 2, bgcolor: 'action.hover' } as const;
const stickyCorner = { position: 'sticky', left: 0, top: 0, zIndex: 4, bgcolor: 'background.paper' } as const;
type RangeMode = 'week' | '2weeks' | 'month';
const RANGE_DAYS: Record<RangeMode, number> = { week: 7, '2weeks': 14, month: 28 };
const RANGE_LABEL: Record<RangeMode, string> = { week: 'Week', '2weeks': '2 Weeks', month: '1 Month' };

/**
 * A multi-select dropdown filter (owner, 2026-12-05: "we can unselect all or select all").
 *
 * Nothing ticked means no filter. Ticking an item picks it, so "only customer" is one click (it
 * used to take twelve: every box started ticked and a click took one away). "Select all" ticks
 * every box, or clears them when they are all ticked already; all ticked is the same as none.
 */
function MultiFilter({ label, options, selected, onChange }: { label: string; options: string[]; selected: Set<string>; onChange: (s: Set<string>) => void }) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const picked = options.filter((o) => selected.has(o));
  const on = picked.length > 0 && picked.length < options.length;
  const all = options.length > 0 && picked.length === options.length;
  const toggle = (o: string) => { const n = new Set(picked); if (n.has(o)) n.delete(o); else n.add(o); onChange(n); };
  return (
    <>
      <Button size="small" variant={on ? 'contained' : 'outlined'} onClick={(e) => setAnchor(e.currentTarget)} sx={{ textTransform: 'none' }}>
        {label}{on && ` (${picked.length})`}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <MenuItem dense onClick={() => onChange(all ? new Set() : new Set(options))}>
          <Checkbox size="small" checked={all} indeterminate={on} />
          <ListItemText primary={all ? 'Unselect all' : 'Select all'} primaryTypographyProps={{ fontWeight: 600 }} />
        </MenuItem>
        {picked.length > 0 && (
          <MenuItem dense onClick={() => onChange(new Set())}>
            <ListItemText inset primary="Clear" primaryTypographyProps={{ color: 'text.secondary' }} />
          </MenuItem>
        )}
        {options.map((o) => (
          <MenuItem key={o} dense onClick={() => toggle(o)}>
            <Checkbox size="small" checked={selected.has(o)} />
            <ListItemText primary={o.replace(/_/g, ' ')} />
          </MenuItem>
        ))}
        {options.length === 0 && <MenuItem disabled dense>Nothing in this period</MenuItem>}
      </Menu>
    </>
  );
}

/** The selection as a filter: only picks still on offer count, and none or all of them is no filter. */
function activeSet(selected: Set<string>, options: string[]): Set<string> | null {
  const s = new Set(options.filter((o) => selected.has(o)));
  return s.size === 0 || s.size === options.length ? null : s;
}

function startOfWeek(d: Date) { const x = new Date(d); const day = x.getDay(); x.setDate(x.getDate() - day + (day === 0 ? -6 : 1)); x.setHours(0, 0, 0, 0); return x; } // Monday
const iso = (d: Date) => d.toISOString().slice(0, 10);
const fmtRange = (from: string, to: string) => {
  const f = new Date(from), t = new Date(to);
  return `${f.getDate()} - ${t.getDate()} ${formatDate(t, { month: 'long', year: 'numeric' })}`;
};

export default function SalePlanView() {
  // Kept as the time it stands for, so Back, Forward and a reload can bring it back (usePageState
  // keeps plain values, not a Date)
  const [weekTime, setWeekTime] = usePageState('salePlan.week', () => startOfWeek(new Date()).getTime());
  const weekStart = useMemo(() => new Date(weekTime), [weekTime]);
  const setWeekStart = (d: Date) => setWeekTime(d.getTime());
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [fType, setFType] = usePageState<Set<string>>('salePlan.type', () => new Set());
  const [fStatus, setFStatus] = usePageState<Set<string>>('salePlan.status', () => new Set());
  const [fKey, setFKey] = usePageState<Set<string>>('salePlan.key', () => new Set());
  const [fCustomer, setFCustomer] = usePageState<Set<string>>('salePlan.customer', () => new Set());
  const [fOwner, setFOwner] = usePageState<Set<string>>('salePlan.owner', () => new Set());
  // Any word: agency, customer, person, topic, note (owner, 2026-12-05)
  const [q, setQ] = usePageState('salePlan.q', '');
  const qDeferred = useDeferredValue(q);
  // The activity opened here is a step of the history: Back from a page opened in it comes back to it.
  const [detailId, setDetailId] = usePageState<string | null>('salePlan.detail', null, { step: true });
  const navigate = useNavigate();
  // An office visit is not an activity the detail dialog knows: it opens on its own page.
  const openActivity = (id: string) => (id.startsWith('ov-') ? navigate(`/office-visits?open=${encodeURIComponent(id.slice(3))}`) : setDetailId(id));
  const [expanded, setExpanded] = usePageState<Set<string>>('salePlan.expanded', () => new Set());
  const [onlyPlanned, setOnlyPlanned] = usePageState('salePlan.onlyPlanned', true);
  const [rangeMode, setRangeMode] = usePageState<RangeMode>('salePlan.range', 'week');
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pickCell, setPickCell] = useState<{ empId: string; empName: string; agencyId: string; agencyName: string; date: string } | null>(null);

  const rangeLen = RANGE_DAYS[rangeMode];
  const from = iso(weekStart);
  const to = iso(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + rangeLen - 1));

  useEffect(() => {
    setLoading(true); setLoadError(null);
    api.get<Resp>('/scheduling/sale-plan', { params: { from, to } })
      .then((r) => setData(r.data)).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  }, [from, to, reloadKey]);

  const keyOptions = useMemo(() => [...new Set((data?.activities ?? []).flatMap((a) => a.keys ?? [a.keyActivity]).filter(Boolean))].sort(), [data]);
  // Statuses as the server sends them - the old fixed list named statuses nothing has, so picking
  // "pending approval" or "pending check-in" always gave nothing
  const statusOptions = useMemo(() => [...new Set((data?.activities ?? []).map((a) => a.status).filter(Boolean))].sort(), [data]);
  const custOptions = useMemo(() => [...new Set((data?.activities ?? []).map((a) => a.customerName).filter(Boolean))].sort(), [data]);
  const ownerOptions = useMemo(() => (data?.staff ?? []).map((s) => s.name), [data]);

  const staffName = useMemo(() => new Map((data?.staff ?? []).map((s) => [s.id, s.name])), [data]);
  const words = qDeferred.toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = useMemo(() => {
    const t = activeSet(fType, ALL_TYPE);
    const st = activeSet(fStatus, statusOptions);
    const k = activeSet(fKey, keyOptions);
    const c = activeSet(fCustomer, custOptions);
    return (data?.activities ?? []).filter((a) => {
      if (t && !t.has(a.type)) return false;
      if (st && !st.has(a.status)) return false;
      if (k && !(a.keys ?? [a.keyActivity]).some((x) => k.has(x))) return false;
      if (c && !c.has(a.customerName)) return false;
      if (words.length) {
        const hay = [a.title, a.keyActivity, ...(a.keys ?? []), a.customerName, a.status, a.type, a.searchText,
          a.employeeId ? staffName.get(a.employeeId) : ''].filter(Boolean).join(' ').toLowerCase().replace(/_/g, ' ');
        if (!words.every((w) => hay.includes(w.replace(/_/g, ' ')))) return false;
      }
      return true;
    });
  }, [data, fType, fStatus, fKey, fCustomer, statusOptions, keyOptions, custOptions, words.join(' '), staffName]);
  // While anything narrows the plan, only the people with a match are listed, opened up - a match
  // used to sit under a closed row below the fold, and every visible row said "0 activities".
  const narrowing = !!(activeSet(fType, ALL_TYPE) || activeSet(fStatus, statusOptions) || activeSet(fKey, keyOptions)
    || activeSet(fCustomer, custOptions) || words.length);
  const matchedStaff = useMemo(() => new Set(filtered.map((a) => a.employeeId).filter(Boolean) as string[]), [filtered]);
  useEffect(() => {
    if (narrowing) setExpanded(new Set(matchedStaff));
  }, [narrowing, matchedStaff]);

  // cell key = employeeId | agencyId | date
  const byCell = useMemo(() => {
    const m = new Map<string, Activity[]>();
    for (const a of filtered) {
      const k = `${a.employeeId ?? 'none'}|${a.agencyId ?? NO_AGENCY}|${a.date}`;
      if (!m.has(k)) m.set(k, []); m.get(k)!.push(a);
    }
    return m;
  }, [filtered]);
  const cellActs = (empId: string | null, agencyId: string, date: string) => byCell.get(`${empId ?? 'none'}|${agencyId}|${date}`) ?? [];

  // agency ids that have activity per staff
  const agencyActByEmp = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const a of filtered) {
      if (!a.employeeId) continue;
      const s = m.get(a.employeeId) ?? new Set<string>(); s.add(a.agencyId ?? NO_AGENCY); m.set(a.employeeId, s);
    }
    return m;
  }, [filtered]);

  const agencyName = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of data?.staff ?? []) for (const ag of s.agencies ?? []) m.set(ag.id, ag.name);
    for (const a of data?.activities ?? []) if (a.agencyId && a.customerName) m.set(a.agencyId, a.customerName);
    return m;
  }, [data]);

  const [exporting, setExporting] = useState(false);
  // fetch Excel file from server (colored table format like the template — 1 sheet per cell)
  const exportExcel = async () => {
    setExporting(true);
    try {
      const res = await api.get('/scheduling/sale-plan/export', { params: { from, to }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      const link = document.createElement('a');
      link.href = url; link.download = `sale-plan-${ddmmyy()}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      toast.error(`Export failed. ${errMsg(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const owners = activeSet(fOwner, ownerOptions);
  const visibleStaff = (data?.staff ?? []).filter((s) => (!owners || owners.has(s.name)) && (!narrowing || matchedStaff.has(s.id)));
  const staffTotal = (empId: string) => filtered.filter((a) => a.employeeId === empId).length;
  const unallocated = filtered.filter((a) => !a.employeeId);
  const days = data?.days ?? [];
  const dayCount = days.length || rangeLen;
  const gridCols = `220px repeat(${dayCount}, minmax(44px, 1fr))`;
  const gridMinWidth = Math.max(900, 220 + dayCount * 46);
  const shiftDays = (n: number) => setWeekStart(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + n));

  const toggleExpand = (id: string) => setExpanded((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // list of agencies to show in a staff member's sub-rows
  const agencyRowsFor = (s: Staff): AgencyRef[] => {
    const acted = agencyActByEmp.get(s.id) ?? new Set<string>();
    const assigned = s.agencies ?? [];
    const rows: AgencyRef[] = onlyPlanned ? assigned.filter((ag) => acted.has(ag.id)) : assigned.slice();
    // activities not linked to a managed agency (agencyId not in list, or null)
    const assignedIds = new Set(assigned.map((ag) => ag.id));
    const extra = [...acted].filter((id) => id !== NO_AGENCY && !assignedIds.has(id));
    for (const id of extra) rows.push({ id, name: agencyName.get(id) ?? '(Other agency)' });
    if (acted.has(NO_AGENCY)) rows.push({ id: NO_AGENCY, name: 'Unspecified agency' });
    return rows;
  };

  return (
    <Box>
      {/* Header controls */}
      <Paper sx={{ p: 1.5, mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Button size="small" variant="outlined" onClick={() => setWeekStart(startOfWeek(new Date()))}>Today</Button>
          <Tooltip title="Previous period"><IconButton size="small" aria-label="Previous period" onClick={() => shiftDays(-rangeLen)}><ChevronLeftIcon /></IconButton></Tooltip>
          <Typography variant="body2" fontWeight={700} sx={{ minWidth: 150, textAlign: 'center' }}>{fmtRange(from, to)}</Typography>
          <Tooltip title="Next period"><IconButton size="small" aria-label="Next period" onClick={() => shiftDays(rangeLen)}><ChevronRightIcon /></IconButton></Tooltip>
          <ToggleButtonGroup size="small" exclusive value={rangeMode} onChange={(_, v) => { if (v) setRangeMode(v); }} sx={{ ml: 1 }}>
            {(['week', '2weeks', 'month'] as RangeMode[]).map((m) => (
              <ToggleButton key={m} value={m} sx={{ textTransform: 'none', px: 1.5 }}>{RANGE_LABEL[m]}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField size="small" placeholder="Search agency, customer, person, topic…" value={q}
            onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 240, flexGrow: 1, maxWidth: 380 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <Box sx={{ flexGrow: 1 }} />
          <ResponsiveFilters
            activeCount={countActive(fType, fKey, fStatus, fCustomer, fOwner) + (q.trim() ? 1 : 0)}
            onClear={() => { setFType(new Set()); setFKey(new Set()); setFStatus(new Set()); setFCustomer(new Set()); setFOwner(new Set()); setQ(''); }}
          >
            <MultiFilter label="Type" options={ALL_TYPE} selected={fType} onChange={setFType} />
            <MultiFilter label="Key Activity" options={keyOptions} selected={fKey} onChange={setFKey} />
            <MultiFilter label="Status" options={statusOptions} selected={fStatus} onChange={setFStatus} />
            <MultiFilter label="Customer" options={custOptions} selected={fCustomer} onChange={setFCustomer} />
            <MultiFilter label="Owner" options={ownerOptions} selected={fOwner} onChange={setFOwner} />
          </ResponsiveFilters>
          <ExportOnly><Button size="small" variant="contained" color="success" startIcon={<DownloadIcon />} onClick={exportExcel} disabled={exporting}>{exporting ? 'Generating...' : 'Export Excel'}</Button></ExportOnly>
        </Stack>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 1 }}>
          <FormControlLabel control={<Switch size="small" checked={onlyPlanned} onChange={(e) => setOnlyPlanned(e.target.checked)} />} label={<Typography variant="caption">Show only agencies with a plan this week</Typography>} />
          <Button size="small" onClick={() => setExpanded(new Set(visibleStaff.map((s) => s.id)))}>Expand all</Button>
          <Button size="small" onClick={() => setExpanded(new Set())}>Collapse all</Button>
        </Stack>
      </Paper>

      {loading ? <Paper><ListSkeleton /></Paper>
        : loadError ? <LoadError what="the sale plan" error={loadError} onRetry={() => setReloadKey((k) => k + 1)} />
        : visibleStaff.length === 0 && unallocated.length === 0 ? (
          <Paper>
            {fOwner.size
              ? <EmptyState title="No matching staff" message="Try clearing the Owner filter." />
              : <EmptyState title="No sales plans for this period" message="Sales staff and their planned activities will appear here." />}
          </Paper>
        ) : (
        <Paper sx={{ overflow: 'auto', maxHeight: 'calc(100vh - 250px)' }}>
          <Box sx={{ minWidth: gridMinWidth }}>
            {/* Header row: days */}
            <Box sx={{ display: 'grid', gridTemplateColumns: gridCols, borderBottom: '2px solid', borderColor: 'divider', position: 'sticky', top: 0, bgcolor: 'background.paper', zIndex: 3 }}>
              <Box sx={{ p: 1, fontWeight: 700, fontSize: 12, ...stickyCorner }}>Sales / Agency</Box>
              {days.map((d) => {
                const dt = new Date(d); const isToday = iso(new Date()) === d;
                return <Box key={d} sx={{ p: 1, textAlign: 'center', bgcolor: isToday ? 'primary.main' : 'transparent', color: isToday ? '#fff' : 'inherit' }}>
                  <Typography variant="caption" sx={{ display: 'block', fontSize: 10 }}>{DOW[dt.getDay()]}</Typography>
                  <Typography variant="body2" fontWeight={700}>{String(dt.getDate()).padStart(2, '0')}</Typography>
                </Box>;
              })}
            </Box>

            {/* Staff groups → agency sub-rows */}
            {visibleStaff.map((s) => {
              const isOpen = expanded.has(s.id);
              const total = staffTotal(s.id);
              const agRows = agencyRowsFor(s);
              return (
                <Box key={s.id}>
                  {/* staff group header */}
                  <Box onClick={() => toggleExpand(s.id)}
                    sx={{ display: 'grid', gridTemplateColumns: gridCols, bgcolor: 'action.hover', borderBottom: '1px solid', borderColor: 'divider', cursor: 'pointer', '&:hover': { bgcolor: 'action.selected' } }}>
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ p: 1, minWidth: 0, ...stickyLeftHeader }}>
                      {isOpen ? <ExpandMoreIcon fontSize="small" /> : <ExpandLessIcon fontSize="small" />}
                      <StaffName dense name={s.name} employeeId={s.id} size={26} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700} noWrap>{s.name}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 10 }}>{s.position ?? ''} · {(s.agencies ?? []).length} agencies · {total} activities</Typography>
                      </Box>
                    </Stack>
                    {days.map((d) => {
                      const n = filtered.filter((a) => a.employeeId === s.id && a.date === d).length;
                      return <Box key={d} sx={{ p: 1, textAlign: 'center', color: 'text.secondary', fontSize: 12 }}>{n || ''}</Box>;
                    })}
                  </Box>
                  {/* agency sub-rows */}
                  {isOpen && agRows.length === 0 && (
                    <Box sx={{ display: 'grid', gridTemplateColumns: gridCols, borderBottom: '1px solid', borderColor: 'divider' }}>
                      <Box sx={{ p: 1, pl: 4, ...stickyLeftCell }}><Typography variant="caption" color="text.disabled">— No agencies with a plan this week —</Typography></Box>
                      {days.map((d) => <Box key={d} />)}
                    </Box>
                  )}
                  {isOpen && agRows.map((ag) => (
                    <Box key={ag.id} sx={{ display: 'grid', gridTemplateColumns: gridCols, borderBottom: '1px solid', borderColor: 'divider', minHeight: 48 }}>
                      <Box sx={{ p: 1, pl: 4, borderRight: '1px solid', borderColor: 'divider', minWidth: 0, ...stickyLeftCell }}>
                        <Typography variant="caption" fontWeight={600} noWrap sx={{ display: 'block' }}>{ag.name}</Typography>
                        {(ag.phone || ag.location) && (
                          <Stack direction="row" spacing={0.8} alignItems="center" sx={{ mt: 0.2 }}>
                            {ag.phone && (
                              <Typography component="a" href={`tel:${ag.phone}`} variant="caption" color="primary"
                                sx={{ display: 'flex', alignItems: 'center', gap: 0.2, fontSize: 10, textDecoration: 'none' }}>
                                <PhoneIcon sx={{ fontSize: 11 }} />{ag.phone}
                              </Typography>
                            )}
                            {ag.location && (
                              ag.mapLink ? (
                                <Typography component="a" href={ag.mapLink} target="_blank" rel="noopener" variant="caption" color="text.secondary"
                                  sx={{ display: 'flex', alignItems: 'center', gap: 0.2, fontSize: 10, textDecoration: 'none' }}>
                                  <PlaceIcon sx={{ fontSize: 11 }} />{ag.location}
                                </Typography>
                              ) : (
                                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'flex', alignItems: 'center', gap: 0.2, fontSize: 10 }}>
                                  <PlaceIcon sx={{ fontSize: 11 }} />{ag.location}
                                </Typography>
                              )
                            )}
                          </Stack>
                        )}
                      </Box>
                      {days.map((d) => {
                        const acts = cellActs(s.id, ag.id, d);
                        const empty = acts.length === 0 && ag.id !== NO_AGENCY;
                        return <Box key={d}
                          onClick={empty ? () => setPickCell({ empId: s.id, empName: s.name, agencyId: ag.id, agencyName: ag.name, date: d }) : undefined}
                          sx={{ p: 0.5, borderRight: '1px solid', borderColor: 'divider', minWidth: 0,
                            ...(empty && { cursor: 'pointer', '&:hover': { bgcolor: 'action.hover', '& .addicon': { opacity: 1 } } }) }}>
                          {acts.map((a) => <ActivityChip key={a.id} a={a} onClick={() => openActivity(a.id)} />)}
                          {empty && <AddIcon className="addicon" sx={{ fontSize: 14, color: 'text.disabled', opacity: 0, transition: 'opacity .15s', display: 'block', mx: 'auto' }} />}
                        </Box>;
                      })}
                    </Box>
                  ))}
                </Box>
              );
            })}

            {/* Unallocated (no sales rep responsible) */}
            {unallocated.length > 0 && (
              <Box sx={{ display: 'grid', gridTemplateColumns: gridCols, borderBottom: '1px solid', borderColor: 'divider', minHeight: 48, bgcolor: 'action.hover' }}>
                <Box sx={{ p: 1, borderRight: '1px solid', borderColor: 'divider', ...stickyLeftHeader }}>
                  <Typography variant="body2" fontWeight={600} noWrap>Unallocated</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>{unallocated.length} activities</Typography>
                </Box>
                {days.map((d) => {
                  const acts = unallocated.filter((a) => a.date === d);
                  return <Box key={d} sx={{ p: 0.5, borderRight: '1px solid', borderColor: 'divider', minWidth: 0 }}>
                    {acts.map((a) => <ActivityChip key={a.id} a={a} onClick={() => openActivity(a.id)} />)}
                  </Box>;
                })}
              </Box>
            )}
          </Box>
        </Paper>
      )}
      <ActivityDetailDialog activityId={detailId} onClose={() => setDetailId(null)} onChanged={() => setReloadKey((k) => k + 1)} />
      {pickCell && (
        <PendingPlansDialog
          cell={pickCell}
          onClose={() => setPickCell(null)}
          onMoved={() => { setPickCell(null); setReloadKey((k) => k + 1); }}
        />
      )}
    </Box>
  );
}

// ── Dialog: pick a sales rep's pending plan/activity → move it to the clicked date ──
interface PendingPlan { id: string; agencyId: string; agencyName: string; agencyPhone: string; planDate: string | null; actionType: string; status: string; priority: string; note: string; overdue: boolean }
function PendingPlansDialog({ cell, onClose, onMoved }: { cell: { empId: string; empName: string; agencyId: string; agencyName: string; date: string }; onClose: () => void; onMoved: () => void }) {
  const [plans, setPlans] = useState<PendingPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [moving, setMoving] = useState<string | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setLoading(true);
    api.get<PendingPlan[]>('/scheduling/pending-plans', { params: { employeeId: cell.empId } })
      .then((r) => setPlans(r.data)).catch((e) => setErr(`Couldn't load pending plans. ${errMsg(e)}`)).finally(() => setLoading(false));
  }, [cell.empId]);

  // sort: same agency as the clicked cell first → overdue → date
  const sorted = useMemo(() => {
    const f = plans.filter((p) => !q || p.agencyName.toLowerCase().includes(q.toLowerCase()));
    return [...f].sort((a, b) => {
      const sa = a.agencyId === cell.agencyId ? 0 : 1;
      const sb = b.agencyId === cell.agencyId ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      return (a.planDate ?? '').localeCompare(b.planDate ?? '');
    });
  }, [plans, q, cell.agencyId]);

  const move = async (id: string) => {
    setMoving(id); setErr('');
    try {
      await api.post('/scheduling/plan/move', { planId: id, date: cell.date });
      onMoved();
    } catch (e: any) { setErr(e?.response?.data?.message ?? 'Failed to move'); setMoving(null); }
  };

  const dLabel = formatDate(cell.date, { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ pb: 0.5 }}>
        Pull pending work into this day
        <Typography variant="body2" color="text.secondary">
          <StaffName inline name={cell.empName} employeeId={cell.empId} size={20} color="text.secondary" /> · Cell {cell.agencyName} · {dLabel}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <TextField size="small" fullWidth placeholder="Search agency name..." value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 1.5 }} />
        {loading ? <ListSkeleton rows={4} /> : sorted.length === 0 ? (
          q
            ? <EmptyState title="No matching pending plans" message="Try clearing the agency search." />
            : <EmptyState title="No pending plans yet" message="This sales rep has no pending plans or activities to move." />
        ) : (
          <Stack spacing={1}>
            {sorted.map((p) => (
              <Paper key={p.id} variant="outlined" sx={{ p: 1.2, borderColor: p.overdue ? 'error.light' : 'divider' }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Box flex={1} minWidth={0}>
                    <Typography variant="body2" fontWeight={700} noWrap>
                      {p.agencyName}{p.agencyId === cell.agencyId && <Chip label="This agency" size="small" color="primary" sx={{ ml: 0.5, height: 16, fontSize: 9 }} />}
                    </Typography>
                    <Stack direction="row" spacing={0.7} alignItems="center" flexWrap="wrap">
                      <Chip label={p.actionType} size="small" variant="outlined" sx={{ height: 18, fontSize: 10 }} />
                      <Chip label={statusLabel(p.status)} color={statusColor(p.status, 'plan')} size="small" sx={{ height: 18, fontSize: 10 }} />
                      <Typography variant="caption" color={p.overdue ? 'error.main' : 'text.secondary'}>
                        {p.overdue ? 'Overdue · ' : ''}{p.planDate ? formatDate(p.planDate) : 'No date'}
                      </Typography>
                    </Stack>
                    {p.note && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{p.note}</Typography>}
                  </Box>
                  <Button size="small" variant="contained" disabled={!!moving} onClick={() => move(p.id)}>
                    {moving === p.id ? <CircularProgress size={16} /> : 'Move here'}
                  </Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

function ActivityChip({ a, onClick }: { a: Activity; onClick: () => void }) {
  return (
    <Tooltip title={`${a.title} · ${a.customerName} · ${statusLabel(a.status)} · ${a.type}`}>
      <Box onClick={onClick} sx={{ p: 0.5, mb: 0.5, borderRadius: 1, bgcolor: 'action.hover', borderLeft: '3px solid', borderLeftColor: statusBorder(a.status), cursor: 'pointer', '&:hover': { bgcolor: 'action.selected' } }}>
        <Typography variant="caption" fontWeight={600} noWrap sx={{ display: 'block', fontSize: 10 }}>{statusIcon(a.status)} {a.title || a.customerName}</Typography>
        <Stack direction="row" spacing={0.3} alignItems="center">
          <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: TYPE_COLOR[a.type] ?? '#999' }} />
          <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 9 }}>{a.keyActivity || a.type}</Typography>
        </Stack>
      </Box>
    </Tooltip>
  );
}
