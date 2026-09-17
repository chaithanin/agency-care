import { useEffect, useMemo, useState } from 'react';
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
import { api, errMsg } from '../api/client';
import ActivityDetailDialog from '../components/ActivityDetailDialog';
import { statusColor, statusLabel, statusIcon } from '../utils/status';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { formatDate } from '../utils/format';
import { ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ddmmyy } from '../utils/exportName';

interface Activity { id: string; employeeId: string | null; agencyId: string | null; date: string; type: string; title: string; keyActivity: string; customerName: string; status: string }
interface AgencyRef { id: string; name: string; phone?: string; location?: string; mapLink?: string }
interface Staff { id: string; name: string; position?: string; agencies?: AgencyRef[] }
interface Resp { from: string; to: string; days: string[]; staff: Staff[]; activities: Activity[] }

// activity status accent (left border) — same meaning as the shared status chips
const statusBorder = (s: string) => { const c = statusColor(s); return c === 'default' ? 'grey.400' : `${c}.main`; };
const TYPE_COLOR: Record<string, string> = { activity: '#2563eb', task: '#f59e0b', conversation: '#10b981' };
const ALL_STATUS = ['pending_plan', 'pending_approval', 'pending_checkin', 'in_progress', 'done', 'pending_report'];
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

// multi-select dropdown filter
function MultiFilter({ label, options, selected, onChange }: { label: string; options: string[]; selected: Set<string>; onChange: (s: Set<string>) => void }) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const allOn = selected.size === 0 || selected.size === options.length;
  const toggle = (o: string) => { const n = new Set(selected.size === 0 ? options : selected); if (n.has(o)) n.delete(o); else n.add(o); onChange(n); };
  return (
    <>
      <Button size="small" variant={allOn ? 'outlined' : 'contained'} onClick={(e) => setAnchor(e.currentTarget)} sx={{ textTransform: 'none' }}>
        {label}{!allOn && ` (${selected.size})`}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <MenuItem onClick={() => onChange(new Set())}><em>Select All</em></MenuItem>
        {options.map((o) => (
          <MenuItem key={o} dense onClick={() => toggle(o)}>
            <Checkbox size="small" checked={selected.size === 0 ? true : selected.has(o)} />
            <ListItemText primary={o.replace(/_/g, ' ')} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function startOfWeek(d: Date) { const x = new Date(d); const day = x.getDay(); x.setDate(x.getDate() - day + (day === 0 ? -6 : 1)); x.setHours(0, 0, 0, 0); return x; } // Monday
const iso = (d: Date) => d.toISOString().slice(0, 10);
const fmtRange = (from: string, to: string) => {
  const f = new Date(from), t = new Date(to);
  return `${f.getDate()} - ${t.getDate()} ${formatDate(t, { month: 'long', year: 'numeric' })}`;
};

export default function SalePlanView() {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [fType, setFType] = useState<Set<string>>(new Set());
  const [fStatus, setFStatus] = useState<Set<string>>(new Set());
  const [fKey, setFKey] = useState<Set<string>>(new Set());
  const [fCustomer, setFCustomer] = useState<Set<string>>(new Set());
  const [fOwner, setFOwner] = useState<Set<string>>(new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [onlyPlanned, setOnlyPlanned] = useState(true);
  const [rangeMode, setRangeMode] = useState<RangeMode>('week');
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

  const keyOptions = useMemo(() => [...new Set((data?.activities ?? []).map((a) => a.keyActivity).filter(Boolean))].sort(), [data]);
  const custOptions = useMemo(() => [...new Set((data?.activities ?? []).map((a) => a.customerName).filter(Boolean))].sort(), [data]);
  const ownerOptions = useMemo(() => (data?.staff ?? []).map((s) => s.name), [data]);

  const match = (a: Activity) => {
    if (fType.size && !fType.has(a.type)) return false;
    if (fStatus.size && !fStatus.has(a.status)) return false;
    if (fKey.size && !fKey.has(a.keyActivity)) return false;
    if (fCustomer.size && !fCustomer.has(a.customerName)) return false;
    return true;
  };
  const filtered = useMemo(() => (data?.activities ?? []).filter(match), [data, fType, fStatus, fKey, fCustomer]);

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

  const visibleStaff = (data?.staff ?? []).filter((s) => fOwner.size === 0 || fOwner.has(s.name));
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
          <Box sx={{ flexGrow: 1 }} />
          <ResponsiveFilters
            activeCount={[fType, fKey, fStatus, fCustomer, fOwner].filter((s) => s.size > 0).length}
            onClear={() => { setFType(new Set()); setFKey(new Set()); setFStatus(new Set()); setFCustomer(new Set()); setFOwner(new Set()); }}
          >
            <MultiFilter label="Type" options={ALL_TYPE} selected={fType} onChange={setFType} />
            <MultiFilter label="Key Activity" options={keyOptions} selected={fKey} onChange={setFKey} />
            <MultiFilter label="Status" options={ALL_STATUS} selected={fStatus} onChange={setFStatus} />
            <MultiFilter label="Customer" options={custOptions} selected={fCustomer} onChange={setFCustomer} />
            <MultiFilter label="Owner" options={ownerOptions} selected={fOwner} onChange={setFOwner} />
          </ResponsiveFilters>
          <Button size="small" variant="contained" color="success" startIcon={<DownloadIcon />} onClick={exportExcel} disabled={exporting}>{exporting ? 'Generating...' : 'Export Excel'}</Button>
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
                          {acts.map((a) => <ActivityChip key={a.id} a={a} onClick={() => setDetailId(a.id)} />)}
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
                    {acts.map((a) => <ActivityChip key={a.id} a={a} onClick={() => setDetailId(a.id)} />)}
                  </Box>;
                })}
              </Box>
            )}
          </Box>
        </Paper>
      )}
      <ActivityDetailDialog activityId={detailId} onClose={() => setDetailId(null)} />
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
        <Typography variant="body2" color="text.secondary">{cell.empName} · Cell {cell.agencyName} · {dLabel}</Typography>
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
