import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Box, Typography, Card, CardContent, Chip, Stack, Avatar, TextField, MenuItem,
  CircularProgress, Alert, Snackbar, IconButton, Tooltip, Button, Dialog, DialogTitle,
  DialogContent, DialogActions, FormControlLabel, Checkbox, Divider, Drawer, InputAdornment,
} from '@mui/material';
import { DragDropContext, Droppable, Draggable, DropResult } from 'react-beautiful-dnd';
import SettingsIcon from '@mui/icons-material/Settings';
import RefreshIcon from '@mui/icons-material/Refresh';
import DeleteIcon from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import CloseIcon from '@mui/icons-material/Close';
import HistoryIcon from '@mui/icons-material/History';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import ViewKanbanIcon from '@mui/icons-material/ViewKanban';
import TableRowsIcon from '@mui/icons-material/TableRows';
import ClearIcon from '@mui/icons-material/Clear';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import AssessmentIcon from '@mui/icons-material/Assessment';
import CloudSyncIcon from '@mui/icons-material/CloudSync';
import CheckIcon from '@mui/icons-material/Check';
import LinearProgress from '@mui/material/LinearProgress';
import { ToggleButton, ToggleButtonGroup, Autocomplete, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Paper } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/realtime';

type Deal = {
  id: string; bookingNo: string | null; dealName: string | null; stage: string;
  customerName: string | null; customerPhone: string | null;
  agencyId: string | null; agencyName: string | null; agentName: string | null;
  projects: string[];
  saleId: string | null; saleName: string | null;
  closerId: string | null; closerName: string | null;
  unitCount: number; value: number; labels: string[];
  probability: number | null; nextFollowUpAt: string | null; overdue: boolean;
  updatedAt: string;
  // ลูกค้า (Lead) ที่ผูกกับดีลนี้
  leadId?: string | null;
  lead?: { id: string; name: string; status: string; stages: string[]; quotationStatus: string } | null;
};
type StaffOpt = { id: string; name: string; position?: string | null };
type Column = {
  id: string; key: string; label: string; color: string; sortOrder: number;
  isWon: boolean; isLost: boolean; isActive: boolean;
  deals: Deal[]; count: number; units: number; value: number;
};
type Board = { columns: Column[]; orphans: Deal[]; totals: { count: number; units: number; value: number } };
type DealsMeta = {
  owners: { id: string; name: string; role?: string }[];
  agencies: { id: string; name: string }[];
  projects: string[];
  labels: string[];
};
type UserOpt = { id: string; name: string; role?: string };
type AgencyOpt = { id: string; name: string; code?: string | null };

const money = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : `${n}`;

const initials = (name?: string | null) =>
  (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Bangkok' });

export default function DealsPage() {
  const { user } = useAuth();
  const isManager = ['manager', 'super_admin', 'admin', 'closer'].includes(user?.role ?? '');

  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [q, setQ] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [ownerId, setOwnerId] = useState('');       // sale หรือ closer
  const [agencyId, setAgencyId] = useState('');
  const [project, setProject] = useState('');
  const [label, setLabel] = useState('');
  const [probability, setProbability] = useState('');
  const [stageSel, setStageSel] = useState<string[]>([]); // Empty = ทุก stage
  const [dateField, setDateField] = useState('created');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [view, setView] = useState<'kanban' | 'list'>(() => (localStorage.getItem('deals_view') as any) || 'kanban');
  const [meta, setMeta] = useState<DealsMeta>({ owners: [], agencies: [], projects: [], labels: [] });
  const [stagesOpen, setStagesOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [venioOpen, setVenioOpen] = useState(false);
  const [newDealOpen, setNewDealOpen] = useState(false);
  const [openDealId, setOpenDealId] = useState<string | null>(null);
  // เปิดดีลจากลิงก์ (?open=<id>) — เช่น หลังกด Create Deal จากหน้าลูกค้า
  const [sp, setSp] = useSearchParams();
  useEffect(() => {
    const o = sp.get('open');
    if (o) { setOpenDealId(o); const n = new URLSearchParams(sp); n.delete('open'); setSp(n, { replace: true }); }
  }, [sp, setSp]);
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [agencies, setAgencies] = useState<AgencyOpt[]>([]);
  const [lostDrag, setLostDrag] = useState<{ dealId: string; stageKey: string; stageLabel: string } | null>(null);

  useEffect(() => { localStorage.setItem('deals_view', view); }, [view]);

  // โหลด user/agency Allไว้ทำ dropdown สร้าง/โอนDeals
  useEffect(() => {
    api.get('/users?limit=200').then((r) => setUsers(Array.isArray(r.data) ? r.data : (r.data?.users ?? []))).catch(() => {});
    api.get('/agencies?q=&limit=500').then((r) => setAgencies(Array.isArray(r.data) ? r.data : (r.data?.items ?? []))).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      setError('');
      const params: Record<string, string> = {};
      if (q.trim()) params.q = q.trim();
      if (nextAction) params.nextAction = nextAction;
      // owner ค้นทั้ง sale และ closer — backend จับ OR ให้ผ่านพารามิเตอร์ owner
      if (ownerId) params.owner = ownerId;
      if (agencyId) params.agencyId = agencyId;
      if (project) params.project = project;
      if (label) params.label = label;
      if (probability) params.probability = probability;
      if (stageSel.length) params.stages = stageSel.join(',');
      if (dateFrom || dateTo) { params.dateField = dateField; if (dateFrom) params.dateFrom = dateFrom; if (dateTo) params.dateTo = dateTo; }
      const { data } = await api.get<Board>('/deals/board', { params });
      setBoard(data);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [q, nextAction, ownerId, agencyId, project, label, probability, stageSel, dateField, dateFrom, dateTo]);

  useEffect(() => {
    api.get<DealsMeta>('/deals/meta').then((r) => setMeta(r.data)).catch(() => {});
  }, []);

  // อัปเดตบอร์ดสดเมื่อมีคนอื่นแก้Deals (ย้าย stage / Edit / ลบ)
  useRealtime('deals', load);

  // debounce การค้นหา — อย่ายิง API ทุกตัวอักษร
  useEffect(() => {
    const t = setTimeout(load, q ? 350 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const onDragEnd = async (result: DropResult) => {
    const { source, destination, draggableId } = result;
    if (!destination || source.droppableId === destination.droppableId) return;
    if (!board) return;

    const target = board.columns.find((c) => c.key === destination.droppableId);
    const deal = board.columns.flatMap((c) => c.deals).find((d) => d.id === draggableId);
    if (!target || !deal) return;

    // ย้ายเข้า stage Lost → ถามReasonก่อน (ยังไม่ commit)
    if (target.isLost) {
      setLostDrag({ dealId: deal.id, stageKey: target.key, stageLabel: target.label });
      return;
    }
    await commitMove(deal, target.key, target.label);
  };

  const commitMove = async (deal: Deal, stageKey: string, stageLabel: string, reason?: string) => {
    if (!board) return;
    const prev = board;
    setBoard(moveLocally(board, deal, stageKey)); // optimistic
    try {
      await api.patch(`/deals/${deal.id}/stage`, { stage: stageKey, reason });
      setToast(`Moved "${deal.customerName || deal.dealName || deal.bookingNo}" → ${stageLabel}`);
      load();
    } catch (e) {
      setBoard(prev); // ย้อนกลับเมื่อ API ปฏิเสธ
      setToast(errMsg(e));
    }
  };

  const totals = board?.totals;
  const [dealsStart, setDealsStart] = useState('');
  useEffect(() => {
    api.get<{ startDate: string | null }>('/deals/settings')
      .then((r) => setDealsStart(r.data.startDate ?? '')).catch(() => {});
  }, [board]);
  const activeFilters = [ownerId, agencyId, project, label, nextAction, q, probability, dateFrom, dateTo].filter(Boolean).length + stageSel.length;
  const clearFilters = () => {
    setOwnerId(''); setAgencyId(''); setProject(''); setLabel(''); setNextAction(''); setQ('');
    setProbability(''); setStageSel([]); setDateFrom(''); setDateTo('');
  };
  const stageOpts = board?.columns ?? [];

  return (
    <Box sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" fontWeight={700}>Deals</Typography>
        {totals && (
          <Chip size="small" label={`${totals.count} deals · ${totals.units} units · ${money(totals.value)}`} />
        )}
        {/* บอกให้ชัดว่าบอร์ดถูกตัดตามวันเริ่มต้น ไม่ใช่ข้อมูลหาย */}
        {dealsStart && (
          <Tooltip title="Older deals are hidden from the board, not deleted. A manager can change this in Stage Settings.">
            <Chip size="small" variant="outlined" color="info"
              label={`from ${new Date(`${dealsStart}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`} />
          </Tooltip>
        )}
        <Box sx={{ flex: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="kanban"><Tooltip title="Kanban"><ViewKanbanIcon fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="list"><Tooltip title="Table"><TableRowsIcon fontSize="small" /></Tooltip></ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="Report"><IconButton onClick={() => setReportOpen(true)}><AssessmentIcon /></IconButton></Tooltip>
        <Tooltip title="Refresh"><IconButton onClick={load}><RefreshIcon /></IconButton></Tooltip>
        {isManager && <Tooltip title="Stage settings"><IconButton onClick={() => setStagesOpen(true)}><SettingsIcon /></IconButton></Tooltip>}
        {isManager && <Tooltip title="Import Deals from Venio"><IconButton onClick={() => setVenioOpen(true)}><CloudSyncIcon /></IconButton></Tooltip>}
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewDealOpen(true)}>New Deal</Button>
      </Stack>

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
        {/* ── Filter sidebar (ซ้าย) แบบ Venio ── */}
        <Box sx={{ width: 232, flexShrink: 0, display: { xs: 'none', md: 'block' } }}>
          <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
            <Typography fontSize={13} fontWeight={700} color="text.secondary" sx={{ flex: 1 }}>Filters</Typography>
            {activeFilters > 0 && <Button size="small" sx={{ minWidth: 0 }} onClick={clearFilters}>Clear all</Button>}
          </Stack>

          <FilterSection title="Owner">
            <Autocomplete
              size="small" options={meta.owners} getOptionLabel={(o) => o.name}
              value={meta.owners.find((o) => o.id === ownerId) ?? null}
              onChange={(_, v) => setOwnerId(v?.id ?? '')}
              renderInput={(p) => <TextField {...p} placeholder="Everyone" />}
            />
          </FilterSection>

          {meta.projects.length > 0 && (
            <FilterSection title="Interested In">
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {meta.projects.map((p) => (
                  <Chip key={p} label={p} size="small"
                    variant={project === p ? 'filled' : 'outlined'}
                    color={project === p ? 'primary' : 'default'}
                    onClick={() => setProject(project === p ? '' : p)} />
                ))}
              </Box>
            </FilterSection>
          )}

          {meta.labels.length > 0 && (
            <FilterSection title="Labels">
              <SidebarRow active={label === ''} onClick={() => setLabel('')} text="All" />
              {meta.labels.map((l) => (
                <SidebarRow key={l} active={label === l} onClick={() => setLabel(l)} dot={labelColor(l)} text={l} />
              ))}
              <SidebarRow active={label === '__none__'} onClick={() => setLabel('__none__')} dot="#9CA3AF" text="No Labels" />
            </FilterSection>
          )}

          <FilterSection title="Next Action">
            {([['', 'All'], ['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['none', 'None']] as [string, string][]).map(([v, t]) => (
              <SidebarRow key={v} active={nextAction === v} onClick={() => setNextAction(v)} text={t} />
            ))}
          </FilterSection>
        </Box>

        {/* ── Main content ── */}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {/* Top filter chips */}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
            <TextField size="small" placeholder="Search name / deal no. / phone" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
            <Autocomplete
              size="small" sx={{ minWidth: 180 }} options={meta.agencies} getOptionLabel={(o) => o.name}
              value={meta.agencies.find((o) => o.id === agencyId) ?? null}
              onChange={(_, v) => setAgencyId(v?.id ?? '')}
              renderInput={(p) => <TextField {...p} label="Agency" />}
            />
            <TextField size="small" select label="Probability" value={probability} onChange={(e) => setProbability(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="vlow">Very Low (0-20%)</MenuItem>
              <MenuItem value="low">Low (21-40%)</MenuItem>
              <MenuItem value="med">Medium (41-60%)</MenuItem>
              <MenuItem value="high">High (61-80%)</MenuItem>
              <MenuItem value="vhigh">Very High (81-100%)</MenuItem>
            </TextField>
            <TextField
              size="small" select label="Deal Stage" value={stageSel}
              SelectProps={{ multiple: true, renderValue: (s: any) => ((s as string[]).length ? `${(s as string[]).length} stage` : 'All') }}
              onChange={(e) => setStageSel(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]))}
              sx={{ minWidth: 150 }}
            >
              {stageOpts.map((s) => (
                <MenuItem key={s.key} value={s.key}>
                  <Checkbox size="small" checked={stageSel.includes(s.key)} />{s.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField size="small" select label="Date" value={dateField} onChange={(e) => setDateField(e.target.value)} sx={{ minWidth: 120 }}>
              <MenuItem value="created">Created</MenuItem>
              <MenuItem value="deal">Deal Date</MenuItem>
              <MenuItem value="expected">Expected Close</MenuItem>
              <MenuItem value="stage">Stage Changed</MenuItem>
            </TextField>
            <TextField size="small" type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 145 }} />
            <TextField size="small" type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 145 }} />
            {activeFilters > 0 && <Button size="small" startIcon={<ClearIcon />} onClick={clearFilters}>Clear ({activeFilters})</Button>}
          </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>}

      {board && !loading && (
        <>
          {board.orphans.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              There are {board.orphans.length} deals in a disabled stage — re-enable it or move them out
            </Alert>
          )}
          {view === 'list' ? (
            <DealsList board={board} onOpen={setOpenDealId} />
          ) : (
          <DragDropContext onDragEnd={onDragEnd}>
            <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1, alignItems: 'flex-start' }}>
              {board.columns.map((col) => (
                <Droppable key={col.key} droppableId={col.key}>
                  {(provided, snapshot) => (
                    <Box ref={provided.innerRef} {...provided.droppableProps} sx={{ minWidth: 250, flexShrink: 0 }}>
                      <Box sx={{ bgcolor: col.color, color: '#fff', px: 1.5, py: 0.75, borderRadius: '8px 8px 0 0' }}>
                        <Stack direction="row" alignItems="center" spacing={0.5}>
                          <Typography fontWeight={700} fontSize={13} noWrap>{col.label}</Typography>
                          {col.isWon && <Chip size="small" label="Won" sx={{ height: 16, fontSize: 10, bgcolor: 'rgba(255,255,255,.25)', color: '#fff' }} />}
                          {col.isLost && <Chip size="small" label="Lost" sx={{ height: 16, fontSize: 10, bgcolor: 'rgba(255,255,255,.25)', color: '#fff' }} />}
                        </Stack>
                        <Typography fontSize={11} sx={{ opacity: 0.9 }}>
                          {col.count} deals · {col.units} units · {money(col.value)}
                        </Typography>
                      </Box>
                      <Box sx={{
                        bgcolor: snapshot.isDraggingOver ? 'action.hover' : 'background.paper',
                        border: '1px solid', borderTop: 'none', borderColor: 'divider',
                        borderRadius: '0 0 8px 8px', minHeight: 100, maxHeight: '68vh', overflowY: 'auto', p: 0.75,
                        transition: 'background-color .2s',
                      }}>
                        {col.deals.map((d, idx) => (
                          <Draggable key={d.id} draggableId={d.id} index={idx}>
                            {(dp, ds) => (
                              <Card
                                ref={dp.innerRef} {...dp.draggableProps} {...dp.dragHandleProps}
                                onClick={() => setOpenDealId(d.id)}
                                sx={{
                                  mb: 0.75, boxShadow: ds.isDragging ? 4 : 0, cursor: 'pointer',
                                  border: '1px solid', borderColor: d.overdue ? 'error.light' : 'divider',
                                  '&:hover': { borderColor: 'primary.main' },
                                }}
                              >
                                <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
                                  <Typography fontWeight={600} fontSize={13} noWrap>
                                    {d.customerName || d.dealName || d.bookingNo || '(no name)'}
                                  </Typography>
                                  {d.agencyName && (
                                    <Typography fontSize={11} color="text.secondary" noWrap>
                                      {d.agencyName}{d.agentName ? ` · 👤 ${d.agentName}` : ''}
                                    </Typography>
                                  )}
                                  {/* Leads Status — เห็นได้จากบนบอร์ดว่าดีลนี้มาจากลูกค้าคนไหน */}
                                  <Tooltip title={d.lead
                                    ? `Lead: ${d.lead.name} · ${d.lead.status}${d.lead.stages?.length ? ` · ${d.lead.stages.join(', ')}` : ''}`
                                    : 'Not linked to a lead yet'}>
                                    <Chip
                                      size="small"
                                      label={d.lead ? `🔗 ${d.lead.status}` : 'No lead'}
                                      color={d.lead ? 'info' : 'default'}
                                      variant={d.lead ? 'filled' : 'outlined'}
                                      sx={{ height: 17, fontSize: 9.5, mt: 0.4 }}
                                    />
                                  </Tooltip>
                                  <Stack direction="row" spacing={0.5} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
                                    {d.projects.slice(0, 2).map((p) => (
                                      <Chip key={p} size="small" label={p} sx={{ height: 18, fontSize: 10 }} />
                                    ))}
                                    {d.labels.slice(0, 2).map((l) => (
                                      <Chip key={l} size="small" color="secondary" variant="outlined" label={l} sx={{ height: 18, fontSize: 10 }} />
                                    ))}
                                  </Stack>
                                  <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.75 }}>
                                    {d.saleName && (
                                      <Tooltip title={`Sales: ${d.saleName}`}>
                                        <Avatar sx={{ width: 22, height: 22, fontSize: 10, bgcolor: 'primary.main' }}>{initials(d.saleName)}</Avatar>
                                      </Tooltip>
                                    )}
                                    {d.closerName && (
                                      <Tooltip title={`Closer: ${d.closerName}`}>
                                        <Avatar sx={{ width: 22, height: 22, fontSize: 10, bgcolor: 'success.main' }}>{initials(d.closerName)}</Avatar>
                                      </Tooltip>
                                    )}
                                    <Box sx={{ flex: 1 }} />
                                    <Chip size="small" label={`${d.unitCount} u`} sx={{ height: 18, fontSize: 10 }} />
                                    {d.value > 0 && (
                                      <Typography fontSize={11} fontWeight={700} color="text.secondary">{money(d.value)}</Typography>
                                    )}
                                  </Stack>
                                  {d.nextFollowUpAt && (
                                    <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.5 }}>
                                      <EventBusyIcon sx={{ fontSize: 13, color: d.overdue ? 'error.main' : 'text.disabled' }} />
                                      <Typography fontSize={10.5} color={d.overdue ? 'error.main' : 'text.secondary'}>
                                        {d.overdue ? 'Overdue ' : 'Next follow-up '}{fmtDate(d.nextFollowUpAt)}
                                      </Typography>
                                    </Stack>
                                  )}
                                </CardContent>
                              </Card>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                        {col.deals.length === 0 && !snapshot.isDraggingOver && (
                          <Typography fontSize={11} color="text.disabled" sx={{ textAlign: 'center', py: 2 }}>Empty</Typography>
                        )}
                      </Box>
                    </Box>
                  )}
                </Droppable>
              ))}
            </Box>
          </DragDropContext>
          )}
        </>
      )}
        </Box>
      </Box>

      {stagesOpen && <StageManager onClose={() => { setStagesOpen(false); load(); }} onSettingsSaved={load} />}
      {venioOpen && <VenioImportDialog onClose={() => setVenioOpen(false)} onDone={() => { load(); }} />}
      {reportOpen && <DealReport owners={meta.owners} onClose={() => setReportOpen(false)} />}
      {newDealOpen && (
        <NewDealDialog
          users={users} agencies={agencies} stages={board?.columns ?? []}
          onClose={() => setNewDealOpen(false)}
          onCreated={(id) => { setNewDealOpen(false); load(); setOpenDealId(id); }}
        />
      )}
      {lostDrag && (
        <LostReasonDialog
          stageLabel={lostDrag.stageLabel}
          onCancel={() => setLostDrag(null)}
          onConfirm={(reason) => {
            const deal = board?.columns.flatMap((c) => c.deals).find((d) => d.id === lostDrag.dealId);
            if (deal) commitMove(deal, lostDrag.stageKey, lostDrag.stageLabel, reason);
            setLostDrag(null);
          }}
        />
      )}
      {openDealId && (
        <DealDetail
          id={openDealId} isManager={isManager} users={users} agencies={agencies}
          onClose={() => setOpenDealId(null)}
          onSaved={() => { load(); setToast('Saved'); }}
        />
      )}
      <Snackbar open={!!toast} autoHideDuration={3000} onClose={() => setToast('')} message={toast} />
    </Box>
  );
}

// ย้ายการ์ดในสเตทเพื่อให้ UI ตอบสนองทันที (ตัวเลขหัวคอลัมน์อัปเดตตาม)
function moveLocally(board: Board, deal: Deal, toKey: string): Board {
  const columns = board.columns.map((c) => {
    if (c.key === deal.stage) {
      const deals = c.deals.filter((d) => d.id !== deal.id);
      return { ...c, deals, count: deals.length, units: sum(deals, 'unitCount'), value: sum(deals, 'value') };
    }
    if (c.key === toKey) {
      const deals = [{ ...deal, stage: toKey }, ...c.deals];
      return { ...c, deals, count: deals.length, units: sum(deals, 'unitCount'), value: sum(deals, 'value') };
    }
    return c;
  });
  return { ...board, columns };
}
const sum = (ds: Deal[], k: 'unitCount' | 'value') => ds.reduce((n, d) => n + (d[k] || 0), 0);

// ── Stage settings (manager ขึ้นไป) ────────────────────────────────────────
function StageManager({ onClose, onSettingsSaved }: { onClose: () => void; onSettingsSaved?: () => void }) {
  const [rows, setRows] = useState<Column[]>([]);
  const [err, setErr] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [startDate, setStartDate] = useState('');
  const [savingStart, setSavingStart] = useState(false);

  useEffect(() => {
    api.get<{ startDate: string | null }>('/deals/settings')
      .then((r) => setStartDate(r.data.startDate ?? '')).catch(() => {});
  }, []);

  const saveStart = async () => {
    setSavingStart(true); setErr('');
    try { await api.patch('/deals/settings', { startDate: startDate || null }); onSettingsSaved?.(); }
    catch (e) { setErr(errMsg(e)); } finally { setSavingStart(false); }
  };

  const load = useCallback(async () => {
    const { data } = await api.get<Column[]>('/deals/stages');
    setRows(data);
  }, []);
  useEffect(() => { load(); }, [load]);

  const patch = async (id: string, body: Record<string, unknown>) => {
    try { setErr(''); await api.patch(`/deals/stages/${id}`, body); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const add = async () => {
    if (!newLabel.trim()) return;
    try { setErr(''); await api.post('/deals/stages', { label: newLabel.trim() }); setNewLabel(''); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const del = async (id: string) => {
    try { setErr(''); await api.delete(`/deals/stages/${id}`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Stage Settings</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={1}>
          {rows.map((s) => (
            <Stack key={s.id} direction="row" alignItems="center" spacing={1}>
              <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: s.color, flexShrink: 0 }} />
              <TextField
                size="small" defaultValue={s.label} sx={{ flex: 1 }}
                onBlur={(e) => e.target.value !== s.label && patch(s.id, { label: e.target.value })}
              />
              <TextField
                size="small" type="number" defaultValue={s.sortOrder} sx={{ width: 80 }} label="Order"
                onBlur={(e) => Number(e.target.value) !== s.sortOrder && patch(s.id, { sortOrder: Number(e.target.value) })}
              />
              <FormControlLabel
                control={<Checkbox size="small" checked={s.isActive} onChange={(e) => patch(s.id, { isActive: e.target.checked })} />}
                label={<Typography fontSize={12}>Show</Typography>}
              />
              <Tooltip title="Delete (must have no deals in this stage)">
                <IconButton size="small" onClick={() => del(s.id)}><DeleteIcon fontSize="small" /></IconButton>
              </Tooltip>
            </Stack>
          ))}
        </Stack>
        <Divider sx={{ my: 2 }} />
        <Stack direction="row" spacing={1}>
          <TextField size="small" label="Add a new stage" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} sx={{ flex: 1 }} />
          <Button startIcon={<AddIcon />} onClick={add} variant="outlined">Add</Button>
        </Stack>

        {/* จุดเริ่มต้นของข้อมูล — ดีลที่เก่ากว่านี้ไม่ขึ้นบอร์ด/รายงาน แต่ไม่ได้ถูกลบ */}
        <Divider sx={{ my: 2 }}><Typography variant="caption" color="text.secondary">Data start date</Typography></Divider>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" type="date" label="Show deals created from" value={startDate}
            onChange={(e) => setStartDate(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          <Button variant="contained" onClick={saveStart} disabled={savingStart}>Save</Button>
          {startDate && <Button onClick={() => { setStartDate(''); }}>Clear</Button>}
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
          Deals created before this date are hidden from the board and the deal reports so the pipeline
          only shows current work. Nothing is deleted — the older records stay in the database and remain
          visible under Venio. Leave it empty to show everything.
        </Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// ── List / table view ──────────────────────────────────────────────────
function DealsList({ board, onOpen }: { board: Board; onOpen: (id: string) => void }) {
  // แผ่ทุก deal จากทุกคอลัมน์เป็นแถวเดียว เรียงตามอัปเดตล่าสุด
  const rows = board.columns.flatMap((c) => c.deals.map((d) => ({ ...d, stageLabel: c.label, stageColor: c.color })));
  rows.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell>Customer / Deal</TableCell>
            <TableCell>Stage</TableCell>
            <TableCell>Agency</TableCell>
            <TableCell>Owner</TableCell>
            <TableCell align="right">Units</TableCell>
            <TableCell align="right">Value</TableCell>
            <TableCell>Next follow-up</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((d) => (
            <TableRow key={d.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(d.id)}>
              <TableCell>
                <Typography fontSize={13} fontWeight={600} noWrap>{d.customerName || d.dealName || d.bookingNo || '(no name)'}</Typography>
                {d.labels.length > 0 && (
                  <Stack direction="row" spacing={0.5} sx={{ mt: 0.25 }}>
                    {d.labels.slice(0, 3).map((l) => <Chip key={l} size="small" label={l} sx={{ height: 16, fontSize: 9 }} />)}
                  </Stack>
                )}
              </TableCell>
              <TableCell><Chip size="small" label={d.stageLabel} sx={{ bgcolor: d.stageColor, color: '#fff', height: 20, fontSize: 11 }} /></TableCell>
              <TableCell><Typography fontSize={12} noWrap>{d.agencyName ?? '—'}</Typography></TableCell>
              <TableCell>
                <Stack direction="row" spacing={0.5}>
                  {d.saleName && <Tooltip title={`Sales: ${d.saleName}`}><Avatar sx={{ width: 22, height: 22, fontSize: 10, bgcolor: 'primary.main' }}>{initials(d.saleName)}</Avatar></Tooltip>}
                  {d.closerName && <Tooltip title={`Closer: ${d.closerName}`}><Avatar sx={{ width: 22, height: 22, fontSize: 10, bgcolor: 'success.main' }}>{initials(d.closerName)}</Avatar></Tooltip>}
                </Stack>
              </TableCell>
              <TableCell align="right">{d.unitCount}</TableCell>
              <TableCell align="right"><Typography fontSize={12}>{d.value > 0 ? money(d.value) : '—'}</Typography></TableCell>
              <TableCell>
                {d.nextFollowUpAt
                  ? <Typography fontSize={12} color={d.overdue ? 'error.main' : 'text.secondary'}>{fmtDate(d.nextFollowUpAt)}</Typography>
                  : <Typography fontSize={12} color="text.disabled">—</Typography>}
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 && (
            <TableRow><TableCell colSpan={7}><Typography fontSize={13} color="text.disabled" sx={{ textAlign: 'center', py: 3 }}>No deals match the filters</Typography></TableCell></TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// ── Deal Detail panel (แก้ objection / next follow-up / commission + timeline + tasks) ──
type DealFull = {
  id: string; bookingNo: string | null; dealName: string | null; status: string; stageLabel: string;
  customerName: string | null; customerPhone: string | null; value: number;
  saleName: string | null; closerName: string | null;
  agency: { id: string; name: string; code: string | null } | null;
  objection: string | null; probability: number | null; probabilityNote: string | null;
  nextFollowUpAt: string | null; commissionPct: number | null; cashback: number | null; cashBonus: number | null;
  unitCount: number; labels: string[]; interestedProjects: string[];
};
type DetailResp = {
  deal: DealFull & { saleId: string | null; closerId: string | null; agencyId: string | null; leadId: string | null; lostReason?: string | null };
  aiProbability: { score: number; factors: string[] };
  lead: { id: string; name: string; firstName: string | null; lastName: string | null; phone: string | null; email?: string | null; primaryType: string; status: string; source?: string | null; tags?: string[]; lastContactedAt: string | null; nextFollowUpAt: string | null; createdAt?: string | null } | null;
  tasks: { id: string; title: string; status: string; dueDate: string | null }[];
  timeline: { id: string; source: 'deal' | 'lead'; kind: string; label: string; at: string; by: string | null; detail: any; summary: string | null; status: string | null }[];
  leadActivityCount?: Record<string, number>;
  leadRecords?: {
    tasks: LeadRec[]; notes: LeadRec[]; documents: LeadRec[]; appointments: LeadRec[]; conversations: LeadRec[];
  } | null;
};
type LeadRec = { id: string; kind: string; status: string | null; dueDate: string | null; createdAt: string; title: string | null; text: string | null; url: string | null; channel: string | null };
type LeadOpt = { id: string; name: string; firstName: string | null; lastName: string | null; phone: string | null; primaryType: string };

const ACTION_LABEL: Record<string, string> = {
  create: 'Create Deal', update: 'Edit', delete: 'Delete deal',
};

function dtLocal(iso: string) {
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok',
  });
}
// input datetime-local Show/รับเป็นเวลาไทย (Asia/Bangkok) ไม่ใช่ UTC
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  // ดึง Y-M-D H:m ของเวลาไทยออกมาตรง ๆ ผ่าน en-CA (จัดรูป YYYY-MM-DD)
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}
function fromLocalInput(v: string) {
  if (!v) return null;
  // v คือเวลาไทย → ต่อ +07:00 ให้ Date ตีความถูกโซน
  return new Date(`${v}:00+07:00`).toISOString();
}

function DealDetail({ id, isManager, users, agencies, onClose, onSaved }: {
  id: string; isManager: boolean; users: UserOpt[]; agencies: AgencyOpt[];
  onClose: () => void; onSaved: () => void;
}) {
  const [data, setData] = useState<DetailResp | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, any>>({});
  const [leadOpts, setLeadOpts] = useState<LeadOpt[]>([]);
  const [leadSug, setLeadSug] = useState<{ id: string; name: string; phone: string | null; primaryType: string; agencyName: string | null; score: number; reasons: string[] }[]>([]);
  const [linking, setLinking] = useState(false);
  const [staffOpts, setStaffOpts] = useState<StaffOpt[]>([]);

  const load = useCallback(async () => {
    try {
      setErr('');
      const { data } = await api.get<DetailResp>(`/deals/${id}`);
      setData(data);
      const d = data.deal;
      setForm({
        dealName: d.dealName ?? '', customerPhone: d.customerPhone ?? '',
        objection: d.objection ?? '', probability: d.probability ?? '',
        probabilityNote: d.probabilityNote ?? '',
        nextFollowUp: toLocalInput(d.nextFollowUpAt),
        commissionPct: d.commissionPct ?? '', cashback: d.cashback ?? '', cashBonus: d.cashBonus ?? '',
        unitCount: d.unitCount ?? 1,
        saleId: d.saleId ?? '', closerId: d.closerId ?? '', agencyId: d.agencyId ?? '',
        leadId: d.leadId ?? '',
        agencyStaffId: (d as any).agencyStaffId ?? '', agentName: (d as any).agentName ?? '',
      });
    } catch (e) { setErr(errMsg(e)); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // ยังไม่ผูกลูกค้า → ให้ระบบเสนอ Lead ที่จับคู่ได้ (คนกดยืนยันเอง)
  useEffect(() => {
    if (!data || data.lead) { setLeadSug([]); return; }
    api.get<{ suggestions: any[] }>(`/deals/${id}/lead-suggestions`)
      .then((r) => setLeadSug(r.data.suggestions ?? [])).catch(() => setLeadSug([]));
  }, [data, id]);

  const linkLead = async (leadId: string) => {
    setLinking(true);
    try { await api.patch(`/deals/${id}`, { leadId }); await load(); }
    catch (e) { setErr(errMsg(e)); } finally { setLinking(false); }
  };

  // ── เฟส 2 (ทำให้ครบ) — Tasks/Notes/Documents ที่แชร์จาก Lead ทำงานได้จริง ──
  const [noteText, setNoteText] = useState('');
  const [busyRec, setBusyRec] = useState(false);
  const leadId = data?.lead?.id;
  const completeLeadTask = async (recId: string) => {
    setBusyRec(true);
    try { await api.patch(`/customer-leads/records/${recId}`, { status: 'done' }); await load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusyRec(false); }
  };
  const addLeadNote = async () => {
    if (!leadId || !noteText.trim()) return;
    setBusyRec(true);
    try {
      await api.post(`/customer-leads/${leadId}/records`, { kind: 'note', data: { note: noteText.trim() } });
      setNoteText(''); await load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusyRec(false); }
  };

  // โหลดAgent (staff) ของ agency บนDeals
  useEffect(() => {
    const aid = data?.deal.agencyId;
    if (!aid) { setStaffOpts([]); return; }
    api.get<StaffOpt[]>(`/agencies/${aid}/staff`).then((r) => setStaffOpts(Array.isArray(r.data) ? r.data : [])).catch(() => setStaffOpts([]));
  }, [data?.deal.agencyId]);

  const searchLeads = async (q: string) => {
    if (q.trim().length < 2) return;
    try { const { data } = await api.get<LeadOpt[]>(`/deals/lead-search?q=${encodeURIComponent(q)}`); setLeadOpts(data); }
    catch { /* ignore */ }
  };

  const save = async () => {
    setSaving(true);
    try {
      setErr('');
      await api.patch(`/deals/${id}`, {
        dealName: form.dealName, customerPhone: form.customerPhone,
        objection: form.objection, probability: form.probability, probabilityNote: form.probabilityNote,
        nextFollowUpAt: fromLocalInput(form.nextFollowUp),
        commissionPct: form.commissionPct, cashback: form.cashback, cashBonus: form.cashBonus,
        unitCount: form.unitCount,
        agencyStaffId: form.agencyStaffId || null, agentName: form.agentName || null,
        closerId: form.closerId || null, leadId: form.leadId || null,
        // sale/agency ส่งเฉพาะ manager (backend ก็กันซ้ำ)
        ...(isManager ? { saleId: form.saleId || null, agencyId: form.agencyId || null } : {}),
      });
      await load();
      onSaved();
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  const applyAi = async () => {
    setSaving(true);
    try {
      setErr('');
      const { data: ai } = await api.post<{ score: number }>(`/deals/${id}/ai-probability`);
      setForm((s) => ({ ...s, probability: ai.score }));
      await load();
      onSaved();
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  const d = data?.deal;
  const f = (k: string) => (e: any) => setForm((s) => ({ ...s, [k]: e.target.value }));

  return (
    <Drawer anchor="right" open onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 460 } } }}>
      <Box sx={{ p: 2 }}>
        <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" fontWeight={700} sx={{ flex: 1 }} noWrap>
            {d?.customerName || d?.dealName || d?.bookingNo || 'Deal'}
          </Typography>
          <IconButton onClick={onClose}><CloseIcon /></IconButton>
        </Stack>

        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        {!data && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}

        {d && (
          <>
            <Stack direction="row" spacing={1} sx={{ mb: 1.5, flexWrap: 'wrap', gap: 0.5 }}>
              <Chip size="small" label={d.stageLabel} color="primary" />
              {d.agency && <Chip size="small" variant="outlined" label={d.agency.name} />}
              {d.value > 0 && <Chip size="small" variant="outlined" label={`${money(d.value)}`} />}
            </Stack>
            <Typography fontSize={12} color="text.secondary" sx={{ mb: 2 }}>
              {d.bookingNo}{d.saleName ? ` · Sales: ${d.saleName}` : ''}{d.closerName ? ` · Closer: ${d.closerName}` : ''}
            </Typography>

            {/* AI probability — คำแนะนำ deterministic ไม่เขียนทับค่าที่ตั้งเอง */}
            {data.aiProbability && (
              <Box sx={{ mb: 2, p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <AutoAwesomeIcon fontSize="small" color="secondary" />
                  <Typography fontSize={13} fontWeight={600}>AI suggested win probability: {data.aiProbability.score}%</Typography>
                  <Box sx={{ flex: 1 }} />
                  <Button size="small" onClick={applyAi} disabled={saving}>Use this</Button>
                </Stack>
                <Typography fontSize={11} color="text.secondary" sx={{ mt: 0.5 }}>
                  {data.aiProbability.factors.join(' · ')}
                </Typography>
                {d.probability != null && (
                  <Typography fontSize={11} sx={{ mt: 0.5 }}>Current: <b>{d.probability}%</b></Typography>
                )}
              </Box>
            )}

            <Stack spacing={1.5}>
              <TextField size="small" label="Deal name" value={form.dealName} onChange={f('dealName')} fullWidth />
              <TextField size="small" label="Customer phone" value={form.customerPhone} onChange={f('customerPhone')} fullWidth />
              <TextField
                size="small" label="Objection / reason not booked" value={form.objection}
                onChange={f('objection')} fullWidth multiline minRows={2}
              />

              {/* ลูกค้าที่ผูก (leadId) */}
              {/* เฟส 2 — ระบบเสนอ Lead ที่น่าจะใช่ ให้กดยืนยันผูก */}
              {!data.lead && leadSug.length > 0 && (
                <Box sx={{ p: 1, borderRadius: 1, border: '1px dashed', borderColor: 'info.main', bgcolor: 'info.light', mb: 0.5 }}>
                  <Typography fontSize={11} fontWeight={700} color="info.dark" sx={{ mb: 0.5 }}>
                    Suggested customer{leadSug.length > 1 ? 's' : ''} for this deal
                  </Typography>
                  <Stack spacing={0.5}>
                    {leadSug.map((sg) => (
                      <Stack key={sg.id} direction="row" alignItems="center" spacing={1}
                        sx={{ p: 0.5, borderRadius: 1, bgcolor: 'background.paper' }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography fontSize={12} fontWeight={600} noWrap>{sg.name}</Typography>
                          <Typography fontSize={10} color="text.secondary" noWrap>
                            {sg.phone ? `☎ ${sg.phone} · ` : ''}{sg.reasons.join(' · ')} ({sg.score}%)
                          </Typography>
                        </Box>
                        <Button size="small" variant="contained" disabled={linking}
                          onClick={() => linkLead(sg.id)}>Link</Button>
                      </Stack>
                    ))}
                  </Stack>
                </Box>
              )}

              <Autocomplete
                size="small" options={leadOpts}
                getOptionLabel={(o) => `${o.name}${o.phone ? ` · ${o.phone}` : ''}`}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                value={data.lead ? { id: data.lead.id, name: data.lead.name, firstName: data.lead.firstName, lastName: data.lead.lastName, phone: data.lead.phone, primaryType: data.lead.primaryType } : null}
                onInputChange={(_, v) => searchLeads(v)}
                onChange={(_, v) => setForm((s) => ({ ...s, leadId: v?.id ?? '' }))}
                renderInput={(p) => <TextField {...p} label="Linked customer (type name/phone ≥2 chars)" />}
              />
              {data.lead && (
                <Box sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover', fontSize: 12 }}>
                  <Typography fontSize={12} fontWeight={600}>{data.lead.name} <Chip size="small" label={data.lead.primaryType} sx={{ height: 16, fontSize: 9 }} /></Typography>
                  {data.lead.phone && <Typography fontSize={11} color="text.secondary">☎ {data.lead.phone}</Typography>}
                  <Typography fontSize={11} color="text.secondary">
                    {data.lead.lastContactedAt ? `Last contacted ${fmtDate(data.lead.lastContactedAt)}` : 'No contact log yet'}
                    {data.lead.nextFollowUpAt ? ` · Next ${fmtDate(data.lead.nextFollowUpAt)}` : ''}
                  </Typography>
                  <Typography fontSize={11} color="text.secondary">
                    {data.lead.source ? `Source: ${data.lead.source}` : ''}
                    {data.lead.createdAt ? `${data.lead.source ? ' · ' : ''}Lead since ${fmtDate(data.lead.createdAt)}` : ''}
                  </Typography>
                  {data.leadActivityCount && Object.keys(data.leadActivityCount).length > 0 && (
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                      {Object.entries(data.leadActivityCount).map(([k, n]) => (
                        <Chip key={k} size="small" variant="outlined" label={`${k}: ${n}`} sx={{ height: 16, fontSize: 9 }} />
                      ))}
                    </Stack>
                  )}
                  <Button size="small" sx={{ mt: 0.5, p: 0, minWidth: 0 }}
                    onClick={() => window.open(`/customers/${data.lead!.id}`, '_blank')}>
                    Open customer →
                  </Button>
                </Box>
              )}

              {/* โอน/เปลี่ยนผู้รับผิดชอบ */}
              <Autocomplete
                size="small" options={users}
                getOptionLabel={(o) => o.name}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                value={users.find((u) => u.id === form.closerId) ?? null}
                onChange={(_, v) => setForm((s) => ({ ...s, closerId: v?.id ?? '' }))}
                renderInput={(p) => <TextField {...p} label="Closer" />}
              />
              {isManager && (
                <>
                  <Autocomplete
                    size="small" options={users}
                    getOptionLabel={(o) => o.name}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    value={users.find((u) => u.id === form.saleId) ?? null}
                    onChange={(_, v) => setForm((s) => ({ ...s, saleId: v?.id ?? '' }))}
                    renderInput={(p) => <TextField {...p} label="Sales (transfer deal)" />}
                  />
                  <Autocomplete
                    size="small" options={agencies}
                    getOptionLabel={(o) => o.name}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    value={agencies.find((a) => a.id === form.agencyId) ?? null}
                    onChange={(_, v) => setForm((s) => ({ ...s, agencyId: v?.id ?? '' }))}
                    renderInput={(p) => <TextField {...p} label="Agency" />}
                  />
                </>
              )}
              {d.lostReason && (
                <Alert severity="warning" sx={{ py: 0 }}>Lost reason: {d.lostReason}</Alert>
              )}

              <TextField
                size="small" type="datetime-local" label="Next Follow-up"
                value={form.nextFollowUp} onChange={f('nextFollowUp')} fullWidth InputLabelProps={{ shrink: true }}
                helperText="Setting a date auto-creates a follow-up Task"
              />

              {/* Agentผู้แนะนำ (จ่ายค่าคอม) — เลือกจาก staff ของ agency หรือพิมพ์เอง */}
              <Autocomplete
                size="small" freeSolo options={staffOpts}
                getOptionLabel={(o) => (typeof o === 'string' ? o : o.name)}
                value={form.agentName || null}
                onChange={(_, v) => {
                  if (v && typeof v !== 'string') setForm((s) => ({ ...s, agencyStaffId: v.id, agentName: v.name }));
                  else setForm((s) => ({ ...s, agencyStaffId: '', agentName: (v as string) || '' }));
                }}
                onInputChange={(_, v, reason) => { if (reason === 'input') setForm((s) => ({ ...s, agentName: v, agencyStaffId: '' })); }}
                renderOption={(props, o) => <li {...props}>{o.name}{o.position ? ` · ${o.position}` : ''}</li>}
                renderInput={(p) => <TextField {...p} label="Referring agent (for commission)" />}
              />
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small" type="number" label="Win probability %" value={form.probability} onChange={f('probability')}
                  sx={{ flex: 1 }} InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
                />
                <TextField
                  size="small" type="number" label="Commission %" value={form.commissionPct} onChange={f('commissionPct')}
                  sx={{ flex: 1 }} InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
                />
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField size="small" type="number" label="Cashback" value={form.cashback} onChange={f('cashback')} sx={{ flex: 1 }} />
                <TextField size="small" type="number" label="Cash Bonus" value={form.cashBonus} onChange={f('cashBonus')} sx={{ flex: 1 }} />
                <TextField size="small" type="number" label="Units" value={form.unitCount} onChange={f('unitCount')} sx={{ width: 90 }} />
              </Stack>
              <Button variant="contained" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </Stack>

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
              <TaskAltIcon fontSize="small" color="action" />
              <Typography fontWeight={600} fontSize={14}>Related tasks ({data.tasks.length})</Typography>
            </Stack>
            {data.tasks.length === 0 && <Typography fontSize={12} color="text.disabled">No tasks yet</Typography>}
            <Stack spacing={0.5}>
              {data.tasks.map((t) => (
                <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                  <Chip size="small" label={t.status} sx={{ height: 18, fontSize: 10 }}
                    color={t.status === 'done' ? 'success' : t.status === 'cancelled' ? 'default' : 'warning'} />
                  <Typography fontSize={12} sx={{ flex: 1 }} noWrap>{t.title}</Typography>
                  {t.dueDate && <Typography fontSize={11} color="text.secondary">{fmtDate(t.dueDate)}</Typography>}
                </Stack>
              ))}
            </Stack>

            {data.lead && data.leadRecords && (
              <>
                <Divider sx={{ my: 2 }} />
                <Typography fontWeight={700} fontSize={13} color="info.main" sx={{ mb: 1 }}>
                  Shared with {data.lead.name}
                </Typography>

                {/* Tasks จาก lead — กดปิดได้ */}
                {data.leadRecords.tasks.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography fontSize={12} fontWeight={600} sx={{ mb: 0.5 }}>Tasks ({data.leadRecords.tasks.length})</Typography>
                    <Stack spacing={0.5}>
                      {data.leadRecords.tasks.map((t) => (
                        <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                          <Chip size="small" label={t.status ?? 'pending'} sx={{ height: 18, fontSize: 10 }}
                            color={t.status === 'done' ? 'success' : 'warning'} />
                          <Typography fontSize={12} sx={{ flex: 1 }} noWrap>{t.title || t.text || 'Task'}</Typography>
                          {t.dueDate && <Typography fontSize={11} color="text.secondary">{fmtDate(t.dueDate)}</Typography>}
                          {t.status !== 'done' && (
                            <Button size="small" disabled={busyRec} onClick={() => completeLeadTask(t.id)}>Done</Button>
                          )}
                        </Stack>
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* Documents / Quotation / Contract */}
                {data.leadRecords.documents.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography fontSize={12} fontWeight={600} sx={{ mb: 0.5 }}>Documents ({data.leadRecords.documents.length})</Typography>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {data.leadRecords.documents.map((f) => (
                        <Chip key={f.id} size="small" icon={<AttachFileIcon />} label={f.title || f.kind}
                          clickable={!!f.url} component={f.url ? 'a' : 'div'} href={f.url ?? undefined} target="_blank" />
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* Appointments */}
                {data.leadRecords.appointments.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography fontSize={12} fontWeight={600} sx={{ mb: 0.5 }}>Appointments ({data.leadRecords.appointments.length})</Typography>
                    <Stack spacing={0.3}>
                      {data.leadRecords.appointments.map((a) => (
                        <Typography key={a.id} fontSize={12}>📅 {a.title || a.text || 'Appointment'} {a.dueDate ? `· ${fmtDate(a.dueDate)}` : ''}</Typography>
                      ))}
                    </Stack>
                  </Box>
                )}

                {/* Notes — อ่าน + เพิ่มได้ (เขียนกลับไปที่ lead) */}
                <Typography fontSize={12} fontWeight={600} sx={{ mb: 0.5 }}>Notes ({data.leadRecords.notes.length})</Typography>
                <Stack spacing={0.5} sx={{ mb: 1 }}>
                  {data.leadRecords.notes.slice(0, 6).map((n) => (
                    <Box key={n.id} sx={{ p: 0.75, borderRadius: 1, bgcolor: 'action.hover' }}>
                      <Typography fontSize={12}>{n.text || n.title}</Typography>
                      <Typography fontSize={10} color="text.secondary">{fmtDate(n.createdAt)}</Typography>
                    </Box>
                  ))}
                </Stack>
                <Stack direction="row" spacing={1}>
                  <TextField size="small" fullWidth placeholder="Add a note (saved on the customer)"
                    value={noteText} onChange={(e) => setNoteText(e.target.value)} />
                  <Button variant="outlined" disabled={busyRec || !noteText.trim()} onClick={addLeadNote}>Add</Button>
                </Stack>
              </>
            )}

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
              <HistoryIcon fontSize="small" color="action" />
              <Typography fontWeight={600} fontSize={14}>Timeline</Typography>
            </Stack>
            <Stack spacing={1}>
              {data.timeline.map((e) => (
                <Box key={e.id} sx={{
                  borderLeft: '2px solid', pl: 1.5, py: 0.25,
                  borderColor: e.source === 'lead' ? 'info.main' : 'divider',
                }}>
                  <Typography fontSize={12} fontWeight={600} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    {e.source === 'lead' && (
                      <Chip label={e.label} size="small" color="info" variant="outlined" sx={{ height: 15, fontSize: 8 }} />
                    )}
                    {e.source === 'deal'
                      ? `${ACTION_LABEL[e.kind] ?? e.label}${e.detail?.remark ? `: ${e.detail.remark}` : ''}`
                      : (e.summary || e.label)}
                  </Typography>
                  <Typography fontSize={11} color="text.secondary">
                    {dtLocal(e.at)}{e.by ? ` · ${e.by}` : ''}{e.source === 'lead' ? ' · from Lead' : ''}
                  </Typography>
                </Box>
              ))}
              {data.timeline.length === 0 && <Typography fontSize={12} color="text.disabled">No history yet</Typography>}
            </Stack>
          </>
        )}
      </Box>
    </Drawer>
  );
}

// ── Deal Activity Report (funnel + win rate + weighted pipeline + per-owner) ──
type ReportResp = {
  totals: {
    deals: number; open: number; won: number; lost: number; winRate: number;
    pipelineValue: number; weightedValue: number; wonValue: number; overdue: number;
  };
  leadFunnel: { key: string; label: string; count: number }[];
  funnel: { key: string; label: string; color: string; isWon: boolean; isLost: boolean; count: number; units: number; value: number }[];
  byOwner: { ownerId: string; name: string; total: number; won: number; lost: number; openValue: number }[];
  byAgent: { name: string; total: number; won: number; wonValue: number; commission: number }[];
};

function DealReport({ owners, onClose }: { owners: { id: string; name: string }[]; onClose: () => void }) {
  const [data, setData] = useState<ReportResp | null>(null);
  const [owner, setOwner] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      setErr('');
      const { data } = await api.get<ReportResp>('/deals/report', { params: owner ? { owner } : {} });
      setData(data);
    } catch (e) { setErr(errMsg(e)); }
  }, [owner]);
  useEffect(() => { load(); }, [load]);

  const t = data?.totals;
  const maxFunnel = data ? Math.max(1, ...data.funnel.map((s) => s.count)) : 1;

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" alignItems="center" spacing={1}>
          <AssessmentIcon color="primary" />
          <Typography variant="h6" fontWeight={700} sx={{ flex: 1 }}>Deal Activity Report</Typography>
          <TextField
            size="small" select label="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} sx={{ minWidth: 160 }}
          >
            <MenuItem value="">All</MenuItem>
            {owners.map((o) => <MenuItem key={o.id} value={o.id}>{o.name}</MenuItem>)}
          </TextField>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        {!data && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}
        {t && (
          <>
            {/* KPI cards */}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(4,1fr)' }, gap: 1, mb: 2 }}>
              <KpiBox label="Total deals" value={`${t.deals}`} sub={`Open ${t.open}`} />
              <KpiBox label="Win rate" value={`${t.winRate}%`} sub={`Won ${t.won} · Lost ${t.lost}`} color="success.main" />
              <KpiBox label="Pipeline" value={money(t.pipelineValue)} sub={`Weighted ${money(t.weightedValue)}`} />
              <KpiBox label="Overdue follow-up" value={`${t.overdue}`} sub={`Won ${money(t.wonValue)}`} color={t.overdue ? 'error.main' : 'text.primary'} />
            </Box>

            {/* Full funnel: Lead → Deal → Booking */}
            {data.leadFunnel && data.leadFunnel.length > 0 && (() => {
              const maxLF = Math.max(1, ...data.leadFunnel.map((x) => x.count));
              return (
                <>
                  <Typography fontWeight={600} fontSize={14} sx={{ mb: 1 }}>Lead → Deal → Booking</Typography>
                  <Stack spacing={0.75} sx={{ mb: 2 }}>
                    {data.leadFunnel.map((x, i) => {
                      const prev = i > 0 ? data.leadFunnel[i - 1].count : x.count;
                      const conv = prev > 0 ? Math.round((x.count / prev) * 100) : 0;
                      return (
                        <Box key={x.key}>
                          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.25 }}>
                            <Typography fontSize={12} fontWeight={700} sx={{ flex: 1 }}>{x.label}</Typography>
                            <Typography fontSize={12} color="text.secondary">
                              {x.count.toLocaleString()}{i > 0 ? ` · ${conv}% of ${data.leadFunnel[i - 1].label}` : ''}
                            </Typography>
                          </Stack>
                          <LinearProgress variant="determinate" value={(x.count / maxLF) * 100}
                            sx={{ height: 14, borderRadius: 1, bgcolor: 'action.hover',
                              '& .MuiLinearProgress-bar': { borderRadius: 1, bgcolor: ['#6366F1','#8B5CF6','#3B82F6','#0EA5E9','#14B8A6','#22C55E'][i % 6] } }} />
                        </Box>
                      );
                    })}
                  </Stack>
                  <Divider sx={{ mb: 2 }} />
                </>
              );
            })()}

            {/* Funnel */}
            <Typography fontWeight={600} fontSize={14} sx={{ mb: 1 }}>Funnel by Stage</Typography>
            <Stack spacing={0.75} sx={{ mb: 2 }}>
              {data.funnel.map((s) => (
                <Box key={s.key}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.25 }}>
                    <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: s.color }} />
                    <Typography fontSize={12} sx={{ flex: 1 }}>{s.label}</Typography>
                    <Typography fontSize={12} color="text.secondary">{s.count} deals · {s.units} u · {money(s.value)}</Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate" value={(s.count / maxFunnel) * 100}
                    sx={{ height: 8, borderRadius: 1, '& .MuiLinearProgress-bar': { bgcolor: s.color } }}
                  />
                </Box>
              ))}
            </Stack>

            {/* per-owner */}
            {data.byOwner.length > 0 && (
              <>
                <Typography fontWeight={600} fontSize={14} sx={{ mb: 1 }}>By Owner</Typography>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Owner</TableCell>
                        <TableCell align="right">Deals</TableCell>
                        <TableCell align="right">Won</TableCell>
                        <TableCell align="right">Lost</TableCell>
                        <TableCell align="right">Open Pipeline</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.byOwner.map((o) => (
                        <TableRow key={o.ownerId}>
                          <TableCell>{o.name}</TableCell>
                          <TableCell align="right">{o.total}</TableCell>
                          <TableCell align="right">{o.won}</TableCell>
                          <TableCell align="right">{o.lost}</TableCell>
                          <TableCell align="right">{money(o.openValue)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            )}

            {/* per-agent — ค่าคอมต่อAgentผู้แนะนำ */}
            {data.byAgent && data.byAgent.length > 0 && (
              <>
                <Typography fontWeight={600} fontSize={14} sx={{ mt: 2, mb: 1 }}>👤 Commission by Referring Agent</Typography>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Agent</TableCell>
                        <TableCell align="right">Deals</TableCell>
                        <TableCell align="right">Won</TableCell>
                        <TableCell align="right">Won value</TableCell>
                        <TableCell align="right">Commission (est.)</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.byAgent.map((a) => (
                        <TableRow key={a.name}>
                          <TableCell>{a.name}</TableCell>
                          <TableCell align="right">{a.total}</TableCell>
                          <TableCell align="right">{a.won}</TableCell>
                          <TableCell align="right">{money(a.wonValue)}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>{a.commission > 0 ? money(a.commission) : '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
                <Typography fontSize={10.5} color="text.secondary" sx={{ mt: 0.5 }}>
                  * Est. commission = won value × Commission% + Cashback + Cash Bonus (from won deals)
                </Typography>
              </>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function KpiBox({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.25 }}>
      <Typography fontSize={11} color="text.secondary">{label}</Typography>
      <Typography fontSize={20} fontWeight={700} sx={{ color: color ?? 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
      {sub && <Typography fontSize={10.5} color="text.secondary">{sub}</Typography>}
    </Paper>
  );
}

// ── Create Dealใหม่จากบอร์ด ────────────────────────────────────────────────
function NewDealDialog({ users, agencies, stages, onClose, onCreated }: {
  users: UserOpt[]; agencies: AgencyOpt[]; stages: Column[];
  onClose: () => void; onCreated: (id: string) => void;
}) {
  const [f, setF] = useState<Record<string, any>>({
    customerName: '', customerPhone: '', dealName: '', projectName: '',
    agencyId: '', saleId: '', closerId: '', stage: stages[0]?.key ?? 'open',
    sellingPrice: '', discount: '', unitCount: 1,
  });
  const [leadOpts, setLeadOpts] = useState<LeadOpt[]>([]);
  const [leadId, setLeadId] = useState('');
  const [staffOpts, setStaffOpts] = useState<StaffOpt[]>([]);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: any) => setF((s) => ({ ...s, [k]: e.target.value }));

  const searchLeads = async (q: string) => {
    if (q.trim().length < 2) return;
    try { const { data } = await api.get<LeadOpt[]>(`/deals/lead-search?q=${encodeURIComponent(q)}`); setLeadOpts(data); }
    catch { /* ignore */ }
  };

  // โหลดAgent (staff) ของ agency ที่เลือก
  useEffect(() => {
    if (!f.agencyId) { setStaffOpts([]); return; }
    api.get<StaffOpt[]>(`/agencies/${f.agencyId}/staff`).then((r) => setStaffOpts(Array.isArray(r.data) ? r.data : [])).catch(() => setStaffOpts([]));
  }, [f.agencyId]);

  const submit = async () => {
    if (!f.customerName.trim() && !f.dealName.trim()) { setErr('Enter at least a customer name or a deal name'); return; }
    setSaving(true);
    try {
      setErr('');
      const { data } = await api.post<{ id: string }>('/deals', { ...f, leadId: leadId || null });
      onCreated(data.id);
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New Deal</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Stack spacing={1.5} sx={{ mt: 0.5 }}>
          <Stack direction="row" spacing={1}>
            <TextField size="small" label="Customer name" value={f.customerName} onChange={set('customerName')} sx={{ flex: 1 }} autoFocus />
            <TextField size="small" label="Phone" value={f.customerPhone} onChange={set('customerPhone')} sx={{ width: 150 }} />
          </Stack>
          <Autocomplete
            size="small" options={leadOpts}
            getOptionLabel={(o) => `${o.name}${o.phone ? ` · ${o.phone}` : ''}`}
            onInputChange={(_, v) => searchLeads(v)}
            onChange={(_, v) => { setLeadId(v?.id ?? ''); if (v) setF((s) => ({ ...s, customerName: s.customerName || v.name, customerPhone: s.customerPhone || (v.phone ?? '') })); }}
            renderInput={(p) => <TextField {...p} label="Link existing customer (type ≥2 chars, optional)" />}
          />
          <TextField size="small" label="Deal name (optional)" value={f.dealName} onChange={set('dealName')} fullWidth />
          <Autocomplete
            size="small" options={agencies} getOptionLabel={(o) => o.name}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            value={agencies.find((a) => a.id === f.agencyId) ?? null}
            onChange={(_, v) => setF((s) => ({ ...s, agencyId: v?.id ?? '', agencyStaffId: '', agentName: '' }))}
            renderInput={(p) => <TextField {...p} label="Agency" />}
          />
          {/* Agentผู้แนะนำ (จ่ายค่าคอม) — เลือกจาก staff ของ agency หรือพิมพ์เอง */}
          <Autocomplete
            size="small" freeSolo options={staffOpts}
            getOptionLabel={(o) => (typeof o === 'string' ? o : o.name)}
            value={f.agentName || null}
            onChange={(_, v) => {
              if (v && typeof v !== 'string') setF((s) => ({ ...s, agencyStaffId: v.id, agentName: v.name }));
              else setF((s) => ({ ...s, agencyStaffId: '', agentName: (v as string) || '' }));
            }}
            onInputChange={(_, v, reason) => { if (reason === 'input') setF((s) => ({ ...s, agentName: v, agencyStaffId: '' })); }}
            renderOption={(props, o) => <li {...props}>{o.name}{o.position ? ` · ${o.position}` : ''}</li>}
            renderInput={(p) => <TextField {...p} label="Referring agent (for commission)" placeholder={f.agencyId ? 'Select or type a name' : 'Select an Agency first'} />}
          />
          <Stack direction="row" spacing={1}>
            <Autocomplete
              size="small" sx={{ flex: 1 }} options={users} getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              value={users.find((u) => u.id === f.saleId) ?? null}
              onChange={(_, v) => setF((s) => ({ ...s, saleId: v?.id ?? '' }))}
              renderInput={(p) => <TextField {...p} label="Sales (blank = yourself)" />}
            />
            <Autocomplete
              size="small" sx={{ flex: 1 }} options={users} getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              value={users.find((u) => u.id === f.closerId) ?? null}
              onChange={(_, v) => setF((s) => ({ ...s, closerId: v?.id ?? '' }))}
              renderInput={(p) => <TextField {...p} label="Closer" />}
            />
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField size="small" select label="Stage" value={f.stage} onChange={set('stage')} sx={{ flex: 1 }}>
              {stages.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
            </TextField>
            <TextField size="small" label="Project" value={f.projectName} onChange={set('projectName')} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="number" label="Selling price" value={f.sellingPrice} onChange={set('sellingPrice')} sx={{ flex: 1 }} />
            <TextField size="small" type="number" label="Discount" value={f.discount} onChange={set('discount')} sx={{ flex: 1 }} />
            <TextField size="small" type="number" label="Units" value={f.unitCount} onChange={set('unitCount')} sx={{ width: 90 }} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving}>{saving ? 'Creating…' : 'Create Deal'}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── ถามReasonตอนDealsLost (ลากเข้า stage lost) ─────────────────────────────
const LOST_REASONS = ['Price higher than competitor', 'Chose a competitor', 'Insufficient budget', 'No longer interested', 'Duplicate', 'Unreachable'];
function LostReasonDialog({ stageLabel, onCancel, onConfirm }: {
  stageLabel: string; onCancel: () => void; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Dialog open onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Move to “{stageLabel}”</DialogTitle>
      <DialogContent dividers>
        <Typography fontSize={13} color="text.secondary" sx={{ mb: 1.5 }}>Give the reason this deal was lost (helps later analysis)</Typography>
        <Stack direction="row" spacing={0.5} sx={{ mb: 1.5, flexWrap: 'wrap', gap: 0.5 }}>
          {LOST_REASONS.map((r) => (
            <Chip key={r} label={r} size="small" variant={reason === r ? 'filled' : 'outlined'} color={reason === r ? 'primary' : 'default'} onClick={() => setReason(r)} />
          ))}
        </Stack>
        <TextField
          size="small" fullWidth multiline minRows={2} label="Reason" value={reason}
          onChange={(e) => setReason(e.target.value)} autoFocus
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" color="warning" onClick={() => onConfirm(reason)}>Confirm move</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Import Deals from Venio ──────────────────────────────────────────────────
type VenioResult = { totalVenio: number; created: number; updated: number; skipped: number; unlinked: number };
function VenioImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [scope, setScope] = useState<'all' | 'active'>('active');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<VenioResult | null>(null);

  const run = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<VenioResult>('/deals/import-venio', { scope });
      setResult(data);
      onDone();
    } catch (e) { setErr(errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Import Deals from Venio</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        {!result ? (
          <>
            <Typography fontSize={13} color="text.secondary" sx={{ mb: 1.5 }}>
              Pull synced Venio deals onto the board (auto-dedup — safe to re-run; existing deals update instead of duplicating)
            </Typography>
            <TextField select size="small" fullWidth label="Scope" value={scope} onChange={(e) => setScope(e.target.value as any)}>
              <MenuItem value="active">Only open deals (exclude Won/Cancelled/Missed)</MenuItem>
              <MenuItem value="all">All (include closed deals as history)</MenuItem>
            </TextField>
            {busy && <Box sx={{ mt: 2 }}><LinearProgress /><Typography fontSize={12} color="text.secondary" sx={{ mt: 0.5 }}>Importing… (may take a moment)</Typography></Box>}
          </>
        ) : (
          <Stack spacing={0.75}>
            <Alert severity="success">Import complete</Alert>
            <Typography fontSize={13}>Total Venio deals: <b>{result.totalVenio}</b></Typography>
            <Typography fontSize={13}>Created: <b>{result.created}</b> · Updated: <b>{result.updated}</b></Typography>
            <Typography fontSize={13} color="text.secondary">Skipped: {result.skipped} · Unlinked agency: {result.unlinked}</Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{result ? 'Close' : 'Cancel'}</Button>
        {!result && <Button variant="contained" onClick={run} disabled={busy}>{busy ? 'Importing…' : 'Import'}</Button>}
      </DialogActions>
    </Dialog>
  );
}

// ── ตัวช่วย filter sidebar แบบ Venio ────────────────────────────────────
const LABEL_COLOR: Record<string, string> = { FQ: '#7C3AED', TC: '#14B8A6', TQ: '#EC4899', FO: '#F59E0B', TO: '#3B82F6' };
function labelColor(l: string) { return LABEL_COLOR[l] ?? '#9CA3AF'; }

function FilterSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ mb: 2 }}>
      <Typography fontSize={13} fontWeight={700} sx={{ mb: 0.75, borderBottom: '1px solid', borderColor: 'divider', pb: 0.5 }}>{title}</Typography>
      {children}
    </Box>
  );
}

function SidebarRow({ active, onClick, text, dot }: { active: boolean; onClick: () => void; text: string; dot?: string }) {
  return (
    <Stack
      direction="row" alignItems="center" spacing={1} onClick={onClick}
      sx={{
        px: 1, py: 0.5, borderRadius: 1, cursor: 'pointer',
        bgcolor: active ? 'action.selected' : 'transparent',
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      {dot && <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: dot, flexShrink: 0 }} />}
      <Typography fontSize={13} sx={{ flex: 1 }} color={active ? 'text.primary' : 'text.secondary'} fontWeight={active ? 600 : 400}>{text}</Typography>
      {active && <CheckIcon sx={{ fontSize: 15, color: 'primary.main' }} />}
    </Stack>
  );
}
