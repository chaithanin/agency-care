import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Paper, Stack, Chip, Table, TableHead, TableRow, TableCell, TableBody,
  TextField, MenuItem, Button, LinearProgress, Dialog, DialogTitle, DialogContent, DialogActions,
  IconButton, Tooltip, Collapse,
} from '@mui/material';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';

interface Unit {
  id: string; project: string; building?: string | null; floor?: string | null; room: string;
  roomType?: string | null; status: string; size?: string | null; view?: string | null;
  priceTC?: number | null; priceFQ?: number | null; priceTQ?: number | null;
  furniture?: string | null; isPromo?: boolean; promoNote?: string | null; note?: string | null;
}
interface ProjectStat {
  project: string; total: number; available: number; booked: number; other: number;
  promo: number; minPrice: number | null; maxPrice: number | null;
}
interface PriceHist { id: string; priceTC?: number | null; priceFQ?: number | null; priceTQ?: number | null; source?: string | null; createdAt: string; }

const money = (n?: number | null) => (n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 0 }));
const STATUS_COLOR: Record<string, 'success' | 'warning' | 'error' | 'default' | 'info'> = {
  available: 'success', booked: 'error', reserved: 'warning', sold: 'default',
};

// map ส่วนหัวจาก Google Sheet → key ที่ import endpoint ต้องการ
const HEADER_MAP: Record<string, string> = {
  project: 'project', building: 'building', floor: 'floor', room: 'room', status: 'status',
  size: 'size', view: 'view', 'price tc': 'priceTC', 'price fq': 'priceFQ', 'price tq': 'priceTQ',
  type: 'roomType', furniture: 'furniture', note: 'note',
};

function parseCsv(text: string): Record<string, unknown>[] {
  const parseLine = (line: string) => {
    const out: string[] = []; let cur = '', q = false;
    for (const c of line) {
      if (c === '"') q = !q;
      else if (c === ',' && !q) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  };
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const headers = parseLine(lines[0]).map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = parseLine(line);
    const row: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      const key = HEADER_MAP[h];
      if (key) row[key] = (cells[i] ?? '').trim();
    });
    return row;
  }).filter((r) => r.project && r.room);
}

export default function PriceListPage() {
  const { user } = useAuth();
  const canManage = ['admin', 'super_admin', 'manager', 'closer'].includes(user?.role ?? '');

  const [stats, setStats] = useState<ProjectStat[]>([]);
  const [project, setProject] = useState('');
  const [units, setUnits] = useState<Unit[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');

  // filters
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [promoOnly, setPromoOnly] = useState(false);
  const [q, setQ] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [histUnit, setHistUnit] = useState<Unit | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const loadStats = useCallback(() => {
    api.get<ProjectStat[]>('/bookings/price-list-stats').then((r) => {
      setStats(r.data);
      if (!project && r.data.length) setProject(r.data[0].project);
    }).catch(() => {});
  }, [project]);
  useEffect(() => { loadStats(); }, [loadStats]);

  const loadUnits = useCallback(() => {
    if (!project) { setUnits([]); return; }
    setLoading(true);
    api.get<Unit[]>('/bookings/units', {
      params: { project, status: status || undefined, type: type || undefined, promo: promoOnly ? 'true' : undefined, q: q || undefined },
    }).then((r) => setUnits(r.data)).catch(() => setUnits([])).finally(() => setLoading(false));
  }, [project, status, type, promoOnly, q]);
  useEffect(() => { loadUnits(); }, [loadUnits]);

  const types = useMemo(() => [...new Set(units.map((u) => u.roomType).filter(Boolean))] as string[], [units]);

  // group units by building → floor
  const grouped = useMemo(() => {
    const g: Record<string, Record<string, Unit[]>> = {};
    for (const u of units) {
      const b = u.building || '—'; const f = u.floor || '—';
      ((g[b] ??= {})[f] ??= []).push(u);
    }
    return g;
  }, [units]);

  const togglePromo = async (u: Unit) => {
    try {
      await api.patch(`/bookings/units/${u.id}/promo`, { isPromo: !u.isPromo, promoNote: u.promoNote ?? undefined });
      loadUnits(); loadStats();
    } catch (e) { setMsg(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Price List</Typography>
          <Typography variant="caption" color="text.secondary">Unit availability & pricing (FQ / TQ / TC) per project</Typography>
        </Box>
        {canManage && (
          <Button variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={() => setImportOpen(true)}>
            Import from sheet
          </Button>
        )}
      </Stack>
      {msg && <Typography variant="caption" color="error">{msg}</Typography>}

      {/* project cards */}
      <Stack direction="row" spacing={1.5} sx={{ overflowX: 'auto', py: 1.5 }}>
        {stats.length === 0 && <Typography variant="body2" color="text.secondary">No units imported yet. {canManage ? 'Use “Import from sheet”.' : ''}</Typography>}
        {stats.map((s) => {
          const on = s.project === project;
          return (
            <Paper key={s.project} onClick={() => setProject(s.project)}
              sx={{ p: 1.5, minWidth: 180, cursor: 'pointer', flexShrink: 0, border: 2, borderColor: on ? 'primary.main' : 'transparent', bgcolor: on ? 'primary.50' : 'background.paper' }}>
              <Typography variant="subtitle2" fontWeight={700} noWrap title={s.project}>{s.project}</Typography>
              <Stack direction="row" spacing={0.5} mt={0.5} flexWrap="wrap" useFlexGap>
                <Chip size="small" color="success" label={`${s.available} avail`} sx={{ height: 20 }} />
                <Chip size="small" color="error" label={`${s.booked} booked`} sx={{ height: 20 }} />
                {s.promo > 0 && <Chip size="small" color="warning" icon={<StarRoundedIcon />} label={s.promo} sx={{ height: 20 }} />}
              </Stack>
              <Typography variant="caption" color="text.secondary">{s.total} units · ฿{money(s.minPrice)}–{money(s.maxPrice)}</Typography>
            </Paper>
          );
        })}
      </Stack>

      {/* filters */}
      {project && (
        <Paper sx={{ p: 1.5, mb: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 130 }}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="available">Available</MenuItem>
              <MenuItem value="booked">Booked</MenuItem>
              <MenuItem value="reserved">Reserved</MenuItem>
              <MenuItem value="sold">Sold</MenuItem>
            </TextField>
            <TextField select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 130 }}>
              <MenuItem value="">All</MenuItem>
              {types.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <TextField size="small" placeholder="Search room / view / type" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 180 }} />
            <Button size="small" variant={promoOnly ? 'contained' : 'outlined'} color="warning" startIcon={<StarRoundedIcon />} onClick={() => setPromoOnly((v) => !v)}>
              Hot deals
            </Button>
            <Typography variant="caption" color="text.secondary">{units.length} units</Typography>
          </Stack>
        </Paper>
      )}

      {loading && <LinearProgress />}

      {/* units grouped by building → floor */}
      {Object.entries(grouped).map(([building, floors]) => {
        const key = `b-${building}`;
        const open = expanded[key] ?? true;
        const count = Object.values(floors).reduce((a, f) => a + f.length, 0);
        return (
          <Paper key={building} sx={{ mb: 1.5 }}>
            <Stack direction="row" alignItems="center" sx={{ p: 1.5, cursor: 'pointer' }} onClick={() => setExpanded((e) => ({ ...e, [key]: !open }))}>
              <ExpandMoreRoundedIcon sx={{ transform: open ? 'none' : 'rotate(-90deg)', transition: '0.2s' }} />
              <Typography variant="subtitle1" fontWeight={700} sx={{ ml: 0.5 }}>Building {building}</Typography>
              <Chip size="small" label={`${count} units`} sx={{ ml: 1 }} />
            </Stack>
            <Collapse in={open}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Room</TableCell><TableCell>Floor</TableCell><TableCell>Type</TableCell>
                    <TableCell>Size</TableCell><TableCell>View</TableCell>
                    <TableCell align="right">Price FQ</TableCell><TableCell align="right">Price TQ</TableCell><TableCell align="right">Price TC</TableCell>
                    <TableCell>Status</TableCell><TableCell align="center">Hot</TableCell><TableCell align="center"></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {Object.entries(floors).flatMap(([, list]) => list).map((u) => (
                    <TableRow key={u.id} hover sx={{ bgcolor: u.isPromo ? 'warning.50' : undefined }}>
                      <TableCell sx={{ fontWeight: 700 }}>{u.room}</TableCell>
                      <TableCell>{u.floor || '—'}</TableCell>
                      <TableCell>{u.roomType || '—'}</TableCell>
                      <TableCell>{u.size || '—'}</TableCell>
                      <TableCell><Typography variant="caption">{u.view || '—'}</Typography></TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>{money(u.priceFQ)}</TableCell>
                      <TableCell align="right">{money(u.priceTQ)}</TableCell>
                      <TableCell align="right">{money(u.priceTC)}</TableCell>
                      <TableCell><Chip size="small" color={STATUS_COLOR[u.status] ?? 'default'} label={u.status} sx={{ height: 20, textTransform: 'capitalize' }} /></TableCell>
                      <TableCell align="center">
                        {canManage ? (
                          <Tooltip title={u.isPromo ? (u.promoNote || 'Hot deal') : 'Mark as hot deal'}>
                            <IconButton size="small" onClick={() => togglePromo(u)} color="warning">
                              {u.isPromo ? <StarRoundedIcon fontSize="small" /> : <StarBorderRoundedIcon fontSize="small" />}
                            </IconButton>
                          </Tooltip>
                        ) : (u.isPromo && <StarRoundedIcon fontSize="small" color="warning" />)}
                      </TableCell>
                      <TableCell align="center">
                        <Tooltip title="Price history">
                          <IconButton size="small" onClick={() => setHistUnit(u)}><HistoryRoundedIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Collapse>
          </Paper>
        );
      })}
      {project && !loading && units.length === 0 && <Typography color="text.secondary" sx={{ p: 2 }}>No units match the filters.</Typography>}

      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); loadStats(); loadUnits(); }} />}
      {histUnit && <HistoryDialog unit={histUnit} onClose={() => setHistUnit(null)} />}
    </Box>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>('');
  const rows = useMemo(() => (text.trim() ? parseCsv(text) : []), [text]);

  const run = async () => {
    if (!rows.length) return;
    setBusy(true); setResult('');
    try {
      const r = await api.post<{ created: number; updated: number; priceChanges: number }>('/bookings/units/import', { rows });
      setResult(`✅ Created ${r.data.created}, updated ${r.data.updated}, price changes recorded ${r.data.priceChanges}.`);
      setTimeout(onDone, 1200);
    } catch (e) { setResult('❌ ' + errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Import units from sheet (CSV)</DialogTitle>
      <DialogContent>
        <Typography variant="caption" color="text.secondary">
          Paste the sheet as CSV (File → Download → CSV, or copy cells). Expected columns:
          Project, Building, Floor, Room, Status, Size, View, Price TC, Price FQ, Price TQ, Type, Note. Matched by Project + Room (upsert).
        </Typography>
        <TextField multiline minRows={8} fullWidth value={text} onChange={(e) => setText(e.target.value)} placeholder="Project,Building,Floor,Room,Status,..." sx={{ mt: 1.5, fontFamily: 'monospace' }} />
        <Typography variant="caption" color={rows.length ? 'success.main' : 'text.secondary'} sx={{ mt: 1, display: 'block' }}>
          Parsed {rows.length} valid rows.
        </Typography>
        {result && <Typography variant="body2" sx={{ mt: 1 }}>{result}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={!rows.length || busy} onClick={run}>Import {rows.length || ''}</Button>
      </DialogActions>
    </Dialog>
  );
}

function HistoryDialog({ unit, onClose }: { unit: Unit; onClose: () => void }) {
  const [rows, setRows] = useState<PriceHist[] | null>(null);
  useEffect(() => {
    api.get<PriceHist[]>(`/bookings/units/${unit.id}/price-history`).then((r) => setRows(r.data)).catch(() => setRows([]));
  }, [unit.id]);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Price history — {unit.project} / {unit.room}</DialogTitle>
      <DialogContent>
        {rows === null && <LinearProgress />}
        {rows && rows.length === 0 && <Typography color="text.secondary">No history recorded.</Typography>}
        {rows && rows.length > 0 && (
          <Table size="small">
            <TableHead><TableRow><TableCell>Date</TableCell><TableCell align="right">FQ</TableCell><TableCell align="right">TQ</TableCell><TableCell align="right">TC</TableCell><TableCell>Source</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((h) => (
                <TableRow key={h.id}>
                  <TableCell>{new Date(h.createdAt).toLocaleDateString()}</TableCell>
                  <TableCell align="right">{money(h.priceFQ)}</TableCell>
                  <TableCell align="right">{money(h.priceTQ)}</TableCell>
                  <TableCell align="right">{money(h.priceTC)}</TableCell>
                  <TableCell>{h.source || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
