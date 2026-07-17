import { useCallback, useEffect, useState } from 'react';
import {
  Box, Typography, Card, CardContent, Chip, Stack, Avatar, TextField, MenuItem,
  CircularProgress, Alert, Snackbar, IconButton, Tooltip, Button, Dialog, DialogTitle,
  DialogContent, DialogActions, FormControlLabel, Checkbox, Divider,
} from '@mui/material';
import { DragDropContext, Droppable, Draggable, DropResult } from 'react-beautiful-dnd';
import SettingsIcon from '@mui/icons-material/Settings';
import RefreshIcon from '@mui/icons-material/Refresh';
import DeleteIcon from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';

type Deal = {
  id: string; bookingNo: string | null; dealName: string | null; stage: string;
  customerName: string | null; customerPhone: string | null;
  agencyId: string | null; agencyName: string | null;
  projects: string[];
  saleId: string | null; saleName: string | null;
  closerId: string | null; closerName: string | null;
  unitCount: number; value: number; labels: string[];
  probability: number | null; nextFollowUpAt: string | null; overdue: boolean;
};
type Column = {
  id: string; key: string; label: string; color: string; sortOrder: number;
  isWon: boolean; isLost: boolean; isActive: boolean;
  deals: Deal[]; count: number; units: number; value: number;
};
type Board = { columns: Column[]; orphans: Deal[]; totals: { count: number; units: number; value: number } };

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
  const [stagesOpen, setStagesOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      const params: Record<string, string> = {};
      if (q.trim()) params.q = q.trim();
      if (nextAction) params.nextAction = nextAction;
      const { data } = await api.get<Board>('/deals/board', { params });
      setBoard(data);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [q, nextAction]);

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

    // optimistic — ย้ายการ์ดทันที แล้วค่อย reload ยืนยัน
    const prev = board;
    setBoard(moveLocally(board, deal, destination.droppableId));
    try {
      await api.patch(`/deals/${deal.id}/stage`, { stage: target.key });
      setToast(`ย้าย "${deal.customerName || deal.dealName || deal.bookingNo}" → ${target.label}`);
      load();
    } catch (e) {
      setBoard(prev); // ย้อนกลับเมื่อ API ปฏิเสธ
      setToast(errMsg(e));
    }
  };

  const totals = board?.totals;

  return (
    <Box sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h5" fontWeight={700}>Deals</Typography>
        {totals && (
          <Chip size="small" label={`${totals.count} deals · ${totals.units} units · ${money(totals.value)}`} />
        )}
        <Box sx={{ flex: 1 }} />
        <TextField
          size="small" placeholder="ค้นชื่อลูกค้า / เลขดีล / เบอร์ / โครงการ"
          value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 260 }}
        />
        <TextField
          size="small" select label="Next action" value={nextAction}
          onChange={(e) => setNextAction(e.target.value)} sx={{ minWidth: 150 }}
        >
          <MenuItem value="">ทั้งหมด</MenuItem>
          <MenuItem value="overdue">เลยกำหนด</MenuItem>
          <MenuItem value="upcoming">มีนัดถัดไป</MenuItem>
          <MenuItem value="none">ยังไม่ตั้งนัด</MenuItem>
        </TextField>
        <Tooltip title="รีเฟรช"><IconButton onClick={load}><RefreshIcon /></IconButton></Tooltip>
        {isManager && (
          <Tooltip title="ตั้งค่า stage"><IconButton onClick={() => setStagesOpen(true)}><SettingsIcon /></IconButton></Tooltip>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>}

      {board && !loading && (
        <>
          {board.orphans.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              มี {board.orphans.length} ดีลที่อยู่ใน stage ที่ปิดใช้งาน — เปิด stage คืนหรือย้ายดีลออก
            </Alert>
          )}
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
                                sx={{
                                  mb: 0.75, boxShadow: ds.isDragging ? 4 : 0,
                                  border: '1px solid', borderColor: d.overdue ? 'error.light' : 'divider',
                                }}
                              >
                                <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
                                  <Typography fontWeight={600} fontSize={13} noWrap>
                                    {d.customerName || d.dealName || d.bookingNo || '(ไม่มีชื่อ)'}
                                  </Typography>
                                  {d.agencyName && (
                                    <Typography fontSize={11} color="text.secondary" noWrap>{d.agencyName}</Typography>
                                  )}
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
                                        {d.overdue ? 'เลยกำหนด ' : 'นัดถัดไป '}{fmtDate(d.nextFollowUpAt)}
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
                          <Typography fontSize={11} color="text.disabled" sx={{ textAlign: 'center', py: 2 }}>ว่าง</Typography>
                        )}
                      </Box>
                    </Box>
                  )}
                </Droppable>
              ))}
            </Box>
          </DragDropContext>
        </>
      )}

      {stagesOpen && <StageManager onClose={() => { setStagesOpen(false); load(); }} />}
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

// ── ตั้งค่า stage (manager ขึ้นไป) ────────────────────────────────────────
function StageManager({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Column[]>([]);
  const [err, setErr] = useState('');
  const [newLabel, setNewLabel] = useState('');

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
      <DialogTitle>ตั้งค่า Stage</DialogTitle>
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
                size="small" type="number" defaultValue={s.sortOrder} sx={{ width: 80 }} label="ลำดับ"
                onBlur={(e) => Number(e.target.value) !== s.sortOrder && patch(s.id, { sortOrder: Number(e.target.value) })}
              />
              <FormControlLabel
                control={<Checkbox size="small" checked={s.isActive} onChange={(e) => patch(s.id, { isActive: e.target.checked })} />}
                label={<Typography fontSize={12}>แสดง</Typography>}
              />
              <Tooltip title="ลบ (ต้องไม่มีดีลค้าง)">
                <IconButton size="small" onClick={() => del(s.id)}><DeleteIcon fontSize="small" /></IconButton>
              </Tooltip>
            </Stack>
          ))}
        </Stack>
        <Divider sx={{ my: 2 }} />
        <Stack direction="row" spacing={1}>
          <TextField size="small" label="เพิ่ม stage ใหม่" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} sx={{ flex: 1 }} />
          <Button startIcon={<AddIcon />} onClick={add} variant="outlined">เพิ่ม</Button>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>ปิด</Button></DialogActions>
    </Dialog>
  );
}
