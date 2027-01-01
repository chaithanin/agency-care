import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip,
  Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, InputLabel, LinearProgress, MenuItem,
  Paper, Select, Stack, Tab, Table, TableBody, TableCell,
  TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import {
  Add, Download, ErrorOutline, Inventory2, ListAlt,
  People, Refresh, WarningAmber,
} from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { ExportOnly } from '../auth/exportAccess';
import { ddmmyy } from '../utils/exportName';
import { formatDate } from '../utils/format';
import { businessDateAnchor, businessToday, ymdOf } from '../utils/today';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import { usePageState } from '../hooks/usePageState';

// ─── Types ───────────────────────────────────────────────────────────────────
interface InvItem {
  id: string; code: string; name: string;
  category: string; description?: string | null;
  unit: string; stockQty: number; reorderPoint: number;
  used30: number; low: boolean; urgent: boolean;
}

interface DistLog {
  id: string; date: string; quantity: number;
  item: { code: string; name: string; unit: string; category: string };
  agency: { id: string; code: string; name: string };
  employee: { name: string; code: string };
  visitPlanId: string;
}

interface AgRow {
  id: string; code: string; name: string; zone?: string | null;
  materials: Record<string, { qty: number; unit: string; category: string }>;
  total: number; lastGiven: string | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
const todayStr = () => businessToday();
// Same day one month back, counted on the business calendar. The old line mixed two zones in one
// expression: local `setMonth` on a local `Date`, then read back as UTC.
const monthAgoStr = () => { const d = businessDateAnchor(); d.setUTCMonth(d.getUTCMonth() - 1); return ymdOf(d); };

const CATEGORY_LABEL: Record<string, string> = {
  display: 'Display', printed: 'Printed', gift: 'Gift', general: 'General',
};
const CATEGORY_COLOR: Record<string, 'primary' | 'secondary' | 'success' | 'default'> = {
  display: 'primary', printed: 'success', gift: 'secondary', general: 'default',
};
const CATEGORIES = ['display', 'printed', 'gift', 'general'];
const EMPTY_POSM_ITEM = { code: '', name: '', category: 'general', description: '', unit: '', stockQty: '', reorderPoint: '' };

function StockBar({ qty, reorder }: { qty: number; reorder: number }) {
  if (!reorder) return null;
  const pct = Math.min(100, Math.round((qty / (reorder * 2)) * 100));
  const color = qty <= reorder * 0.5 ? 'error' : qty <= reorder ? 'warning' : 'success';
  return (
    <Tooltip title={`${qty} / min ${reorder}`}>
      <LinearProgress variant="determinate" value={pct} color={color}
        aria-label={`Stock ${qty} of minimum ${reorder}`}
        sx={{ height: 6, borderRadius: 3, width: 80 }} />
    </Tooltip>
  );
}

// ─── Tab 1: Stock Overview ────────────────────────────────────────────────────
function StockTab() {
  const { t } = useT();
  const [data, setData] = useState<{ lowStockCount: number; urgentCount: number; items: InvItem[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [catFilter, setCatFilter] = usePageState('posmStock.category', 'all');
  const [nameSearch, setNameSearch] = usePageState('posmStock.q', '');

  // Add item dialog
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_POSM_ITEM });
  const [addErr, setAddErr] = useState('');

  // Manage dialog (refill + reorder point)
  const [manageFor, setManageFor] = useState<InvItem | null>(null);
  const [delta, setDelta] = useState('');
  const [rp, setRp] = useState('');
  const [manErr, setManErr] = useState('');
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    api.get('/posm/inventory').then((r) => setData(r.data)).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (saving) return;
    if ((form.stockQty && Number(form.stockQty) < 0) || (form.reorderPoint && Number(form.reorderPoint) < 0)) {
      setAddErr('Initial stock and minimum stock cannot be negative'); return;
    }
    setAddErr('');
    setSaving(true);
    try {
      await api.post('/posm/items', {
        code: form.code, name: form.name,
        category: form.category || undefined,
        description: form.description || undefined,
        unit: form.unit || undefined,
        stockQty: form.stockQty ? Number(form.stockQty) : undefined,
        reorderPoint: form.reorderPoint ? Number(form.reorderPoint) : undefined,
      });
      setAddOpen(false);
      setForm({ ...EMPTY_POSM_ITEM });
      load();
    } catch (e) { setAddErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  const openManage = (it: InvItem) => {
    setManageFor(it); setDelta(''); setRp(String(it.reorderPoint)); setManErr('');
  };

  const saveManage = async () => {
    if (!manageFor || saving) return; setManErr('');
    if (delta && manageFor.stockQty + Number(delta) < 0) { setManErr(`Stock can't go below zero — at most ${manageFor.stockQty} can be removed`); return; }
    if (rp !== '' && Number(rp) < 0) { setManErr('Minimum stock level cannot be negative'); return; }
    setSaving(true);
    try {
      if (delta && Number(delta) !== 0) await api.post(`/posm/items/${manageFor.id}/adjust`, { delta: Number(delta) });
      if (rp !== '' && Number(rp) !== manageFor.reorderPoint) await api.patch(`/posm/items/${manageFor.id}`, { reorderPoint: Number(rp) });
      setManageFor(null); load();
    } catch (e) { setManErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  const items = (data?.items ?? []).filter((it) => {
    if (catFilter !== 'all' && it.category !== catFilter) return false;
    if (nameSearch && !it.name.toLowerCase().includes(nameSearch.toLowerCase()) && !it.code.toLowerCase().includes(nameSearch.toLowerCase())) return false;
    return true;
  });

  // Group by category for display
  const grouped = CATEGORIES.map((cat) => ({
    cat,
    rows: items.filter((it) => it.category === cat),
  })).filter((g) => g.rows.length > 0);

  return (
    <Box>
      {/* Alerts */}
      {(data?.urgentCount ?? 0) > 0 && (
        <Alert severity="error" icon={<ErrorOutline />} sx={{ mb: 1.5 }}>
          🚨 <strong>{data!.urgentCount} {t('posm.items')}</strong> {t('posm.urgentAlert')}
        </Alert>
      )}
      {(data?.lowStockCount ?? 0) > 0 && (data?.urgentCount ?? 0) === 0 && (
        <Alert severity="warning" icon={<WarningAmber />} sx={{ mb: 1.5 }}>
          ⚠️ <strong>{data!.lowStockCount} {t('posm.items')}</strong> {t('posm.lowAlert2')}
        </Alert>
      )}

      {/* Controls */}
      <Stack direction="row" spacing={1} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
        <FormControl size="small" sx={{ minWidth: 130 }}>
          <InputLabel>{t('posm.category')}</InputLabel>
          <Select value={catFilter} label={t('posm.category')} onChange={(e) => setCatFilter(e.target.value)}>
            <MenuItem value="all">{t('posm.all')}</MenuItem>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{CATEGORY_LABEL[c]}</MenuItem>)}
          </Select>
        </FormControl>
        <TextField size="small" placeholder="Search name / item code" value={nameSearch}
          onChange={(e) => setNameSearch(e.target.value)} sx={{ minWidth: 180 }} />
        <Button startIcon={<Refresh />} onClick={load} disabled={loading}>{t('posm.refresh')}</Button>
        <ExportPdfButton tableId="posm-inventory-table" filename="posm-inventory" title="POSM Inventory" size="small" variant="outlined" />
        <Box flex={1} />
        <Button variant="contained" startIcon={<Add />} onClick={() => { setAddErr(''); setAddOpen(true); }}>
          {t('posm.addItem')}
        </Button>
      </Stack>

      {loading && data && <LinearProgress sx={{ mb: 2 }} />}
      {loadError && <LoadError what="POSM stock" error={loadError} onRetry={load} />}
      {loading && !data && !loadError && <Paper sx={{ borderRadius: 3 }}><ListSkeleton rows={5} /></Paper>}
      {!loading && !loadError && grouped.length === 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          {(data?.items.length ?? 0) > 0
            ? <EmptyState title="No matching items" message="Nothing matches this category or search. Clear the filters to see all items." />
            : <EmptyState title="No POSM items yet" message="Add an item to start tracking its stock." createLabel={t('posm.addItem')} onCreate={() => { setAddErr(''); setAddOpen(true); }} />}
        </Paper>
      )}

      {/* Tables by category */}
      <Box id="posm-inventory-table">
        {grouped.map(({ cat, rows }) => (
          <Paper key={cat} sx={{ mb: 3, borderRadius: 3, overflowX: 'auto' }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Chip size="small" color={CATEGORY_COLOR[cat]} label={CATEGORY_LABEL[cat]} />
              <Typography variant="caption" color="text.secondary">{rows.length} {t('posm.items')}</Typography>
            </Stack>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12 } }}>
                  <TableCell>{t('posm.codeAndName')}</TableCell>
                  <TableCell>{t('posm.stock')}</TableCell>
                  <TableCell>{t('posm.minStockCol')}</TableCell>
                  <TableCell>{t('c.status')}</TableCell>
                  <TableCell align="right">{t('posm.used30')}</TableCell>
                  <TableCell align="right">{t('c.manage')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id} hover
                    sx={{ bgcolor: p.urgent ? 'error.50' : p.low ? 'warning.50' : undefined }}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{p.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{p.code} · {p.unit}</Typography>
                      {p.description && <Typography variant="caption" color="text.disabled" display="block">{p.description}</Typography>}
                    </TableCell>
                    <TableCell>
                      <Typography fontWeight={800} color={p.urgent ? 'error.main' : p.low ? 'warning.main' : 'success.main'}>
                        {p.stockQty}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" color="text.secondary">{p.reorderPoint || '—'}</Typography>
                      <StockBar qty={p.stockQty} reorder={p.reorderPoint} />
                    </TableCell>
                    <TableCell>
                      {p.urgent
                        ? <Chip size="small" color="error" label={`🚨 ${t('posm.statusCritical')}`} />
                        : p.low
                          ? <Chip size="small" color="warning" label={`⚠️ ${t('posm.statusLow')}`} />
                          : <Chip size="small" color="success" label={`✓ ${t('posm.statusOk')}`} />}
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2">{p.used30}</Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => openManage(p)}>{t('posm.refill')}</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        ))}
      </Box>

      {/* Add Item Dialog */}
      <Dialog open={addOpen} onClose={() => setAddOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t('posm.addDialogTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {addErr && <Alert severity="error">{addErr}</Alert>}
            <Stack direction="row" spacing={2}>
              <TextField label={t('c.code')} value={form.code} required sx={{ flex: 1 }}
                onChange={(e) => setForm({ ...form, code: e.target.value })} />
              <FormControl sx={{ flex: 1 }}>
                <InputLabel>{t('posm.category')}</InputLabel>
                <Select value={form.category} label={t('posm.category')}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{CATEGORY_LABEL[c]}</MenuItem>)}
                </Select>
              </FormControl>
            </Stack>
            <TextField label={t('posm.itemName')} value={form.name} required
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="X-Stand, Brochure EN, Gift Box" />
            <TextField label={t('posm.descriptionOpt')} value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder={t('posm.descriptionPh')} />
            <Stack direction="row" spacing={2}>
              <TextField label={t('posm.unit')} value={form.unit} sx={{ flex: 1 }}
                onChange={(e) => setForm({ ...form, unit: e.target.value })} />
              <TextField label={t('posm.initialStock')} type="number" value={form.stockQty} sx={{ flex: 1 }}
                inputProps={{ min: 0 }} onChange={(e) => setForm({ ...form, stockQty: e.target.value })} />
              <TextField label={t('posm.minStockLabel')} type="number" value={form.reorderPoint} sx={{ flex: 1 }}
                inputProps={{ min: 0 }} onChange={(e) => setForm({ ...form, reorderPoint: e.target.value })} />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAddOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={save} disabled={!form.code || !form.name || saving}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* Manage Stock Dialog */}
      <Dialog open={!!manageFor} onClose={() => setManageFor(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <span>{manageFor?.name}</span>
            <Chip size="small" color={manageFor?.urgent ? 'error' : manageFor?.low ? 'warning' : 'success'}
              label={`${t('posm.stock')} ${manageFor?.stockQty} ${manageFor?.unit}`} />
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} mt={1}>
            {manErr && <Alert severity="error">{manErr}</Alert>}
            {manageFor?.low && (
              <Alert severity={manageFor.urgent ? 'error' : 'warning'}>
                {manageFor.urgent ? `🚨 ${t('posm.alertCritical')}` : `⚠️ ${t('posm.alertLow')}`}
              </Alert>
            )}
            <TextField
              label={t('posm.adjustLabel')}
              type="number"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              placeholder={t('posm.adjustPh')}
              helperText={delta && Number(delta) !== 0
                ? `${t('posm.newStockWillBe')}: ${(manageFor?.stockQty ?? 0) + Number(delta)} ${manageFor?.unit}`
                : t('posm.adjustHint')}
            />
            <TextField
              label={t('posm.minStockLevel')}
              type="number"
              value={rp}
              inputProps={{ min: 0 }}
              onChange={(e) => setRp(e.target.value)}
              helperText={t('posm.minStockHint')}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setManageFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveManage} disabled={saving}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// ─── Tab 2: Agency Distribution Summary ──────────────────────────────────────
function AgencyTab() {
  const { t } = useT();
  const [from, setFrom] = usePageState('posmAgency.from', monthAgoStr());
  const [to, setTo] = usePageState('posmAgency.to', todayStr());
  const [rows, setRows] = useState<AgRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = usePageState('posmAgency.q', '');
  const [expandedId, setExpandedId] = usePageState<string | null>('posmAgency.expanded', null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    api.get('/posm/agency-summary', { params: { from, to } })
      .then((r) => setRows(r.data))
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const filtered = rows.filter((r) =>
    !search || r.name.toLowerCase().includes(search.toLowerCase()) || r.code.toLowerCase().includes(search.toLowerCase()),
  );

  const totalItems = rows.reduce((s, r) => s + r.total, 0);
  const totalAgencies = rows.length;

  return (
    <Box>
      {/* Controls */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" flexWrap="wrap">
          <TextField size="small" type="date" label={t('posm.from')} value={from}
            onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('posm.to')} value={to}
            onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" onClick={load} startIcon={<Refresh />}>{t('posm.viewData')}</Button>
          <ExportPdfButton tableId="posm-agency-table" filename="posm-agency-summary" title="POSM Agency Distribution" size="small" variant="outlined" />
          <TextField size="small" placeholder={t('posm.searchAgency')} value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 200 }} />
        </Stack>
      </Paper>

      {/* Summary KPIs */}
      <Stack direction="row" gap={2} mb={3} flexWrap="wrap">
        <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderRadius: 3, textAlign: 'center' }}>
          <Typography variant="h5" fontWeight={800}>{totalAgencies}</Typography>
          <Typography variant="caption" color="text.secondary">{t('posm.agenciesReceived')}</Typography>
        </Paper>
        <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderRadius: 3, textAlign: 'center' }}>
          <Typography variant="h5" fontWeight={800}>{totalItems}</Typography>
          <Typography variant="caption" color="text.secondary">{t('posm.totalDistributed')}</Typography>
        </Paper>
        <Paper sx={{ p: 2, flex: 1, minWidth: 160, borderRadius: 3, textAlign: 'center' }}>
          <Typography variant="h5" fontWeight={800}>
            {totalAgencies > 0 ? (totalItems / totalAgencies).toFixed(1) : 0}
          </Typography>
          <Typography variant="caption" color="text.secondary">{t('posm.avgPerAgency')}</Typography>
        </Paper>
      </Stack>

      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {loadError && <LoadError what="the agency distribution summary" error={loadError} onRetry={load} />}

      {/* Agency table */}
      {!loadError && filtered.length > 0 && (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }} id="posm-agency-table">
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12 } }}>
                <TableCell>#</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>{t('c.zone')}</TableCell>
                <TableCell align="center">{t('posm.totalMedia')}</TableCell>
                <TableCell align="center">{t('posm.lastDate')}</TableCell>
                <TableCell align="right">{t('posm.detail')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filtered.map((r, i) => (
                <>
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer' }}
                    onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}>
                    <TableCell><Typography variant="caption" color="text.secondary">{i + 1}</Typography></TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.code}</Typography>
                    </TableCell>
                    <TableCell><Typography variant="caption">{r.zone ?? '—'}</Typography></TableCell>
                    <TableCell align="center">
                      <Chip size="small" label={r.total} color="primary" />
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="caption">{formatDate(r.lastGiven)}</Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small">{expandedId === r.id ? `${t('posm.hide')} ▲` : `${t('posm.view')} ▼`}</Button>
                    </TableCell>
                  </TableRow>
                  {expandedId === r.id && (
                    <TableRow key={`${r.id}-detail`}>
                      <TableCell colSpan={6} sx={{ bgcolor: 'action.hover', px: 4, py: 1.5 }}>
                        <Stack direction="row" flexWrap="wrap" gap={1}>
                          {Object.entries(r.materials)
                            .sort((a, b) => b[1].qty - a[1].qty)
                            .map(([name, { qty, unit, category }]) => (
                              <Chip key={name} size="small"
                                color={CATEGORY_COLOR[category] ?? 'default'}
                                variant="outlined"
                                label={`${name}: ${qty} ${unit}`} />
                            ))}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  )}
                </>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
      {!loading && !loadError && filtered.length === 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          {search && rows.length > 0
            ? <EmptyState title="No matching agencies" message="No agency matches this search. Clear the search to see all agencies." />
            : <EmptyState title={t('posm.noDistrib')} message="No POSM was given to agencies in this date range. Try a wider range." />}
        </Paper>
      )}
    </Box>
  );
}

// ─── Tab 3: Distribution Log ──────────────────────────────────────────────────
function LogTab() {
  const { t } = useT();
  const [from, setFrom] = usePageState('posmLog.from', monthAgoStr());
  const [to, setTo] = usePageState('posmLog.to', todayStr());
  const [rows, setRows] = useState<DistLog[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<{ id: string; name: string }[]>([]);
  const [itemFilter, setItemFilter] = usePageState('posmLog.item', '');
  // MUI TablePagination uses 0-based page index
  const [page, setPage] = usePageState('posmLog.page', 0);
  const [rowsPerPage, setRowsPerPage] = usePageState('posmLog.rowsPerPage', 50);
  const [loadError, setLoadError] = useState('');

  const load = useCallback((pg: number, rpp: number) => {
    setLoading(true); setLoadError('');
    api.get('/posm/distribution-log', {
      params: { from, to, itemId: itemFilter || undefined, page: pg + 1, limit: rpp },
    })
      .then((r) => {
        setRows(r.data.data);
        setTotal(r.data.total);
      })
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [from, to, itemFilter]);

  // Reset to page 0 and reload when filters change
  const handleSearch = () => {
    setPage(0);
    load(0, rowsPerPage);
  };

  useEffect(() => {
    api.get('/posm/items').then((r) => setItems(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    load(page, rowsPerPage);
  }, [load, page, rowsPerPage]);
  // a log that shrank under the page it came Back to: its last page, once there are rows at all
  useEffect(() => {
    const last = Math.max(0, Math.ceil(total / rowsPerPage) - 1);
    if (total > 0 && page > last) setPage(last);
  }, [total, page, rowsPerPage, setPage]);

  const quantityTotal = rows.reduce((s, r) => s + r.quantity, 0);

  const exportCsv = () => {
    const header = ['Date', 'Agency Code', 'Agency Name', 'Item', 'Category', 'Qty', 'Unit', 'Seller'];
    const csvRows = rows.map((r) => [
      r.date.slice(0, 10),
      r.agency.code,
      r.agency.name,
      r.item.name,
      r.item.category,
      r.quantity,
      r.item.unit,
      r.employee.name,
    ]);
    const content = '﻿' + [header, ...csvRows].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `posm-log-${from}-to-${to}-${ddmmyy()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Box>
      {/* Controls */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" flexWrap="wrap">
          <TextField size="small" type="date" label={t('posm.from')} value={from}
            onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('posm.to')} value={to}
            onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel>{t('posm.filterMedia')}</InputLabel>
            <Select value={itemFilter} label={t('posm.filterMedia')}
              onChange={(e) => setItemFilter(e.target.value)}>
              <MenuItem value="">{t('posm.all')}</MenuItem>
              {items.map((it) => <MenuItem key={it.id} value={it.id}>{it.name}</MenuItem>)}
            </Select>
          </FormControl>
          <Button variant="contained" onClick={handleSearch} startIcon={<Refresh />}>{t('posm.viewData')}</Button>
          {rows.length > 0 && (
            <ExportOnly><Button variant="outlined" startIcon={<Download />} onClick={exportCsv}>{t('pl.exportCsv')}</Button></ExportOnly>
          )}
          {rows.length > 0 && (
            <ExportPdfButton tableId="posm-distribution-table" filename="posm-distribution-log" title="POSM Distribution Log" size="small" variant="outlined" />
          )}
          {total > 0 && (
            <Typography variant="caption" color="text.secondary">
              {total} {t('posm.items')} · {t('posm.total')} {quantityTotal} {t('posm.pieces')}
            </Typography>
          )}
        </Stack>
      </Paper>

      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {loadError && <LoadError what="the distribution log" error={loadError} onRetry={() => load(page, rowsPerPage)} />}

      {!loadError && rows.length > 0 && (
        <Paper sx={{ borderRadius: 3 }} id="posm-distribution-table">
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12 } }}>
                  <TableCell>{t('pl2.date')}</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>{t('posm.media')}</TableCell>
                  <TableCell>{t('posm.category')}</TableCell>
                  <TableCell align="center">{t('va.qty')}</TableCell>
                  <TableCell>{t('c.seller')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell>
                      <Typography variant="caption">{formatDate(r.date)}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 200 }}>{r.agency.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.agency.code}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{r.item.name}</Typography>
                    </TableCell>
                    <TableCell>
                      <Chip size="small" color={CATEGORY_COLOR[r.item.category] ?? 'default'}
                        label={CATEGORY_LABEL[r.item.category] ?? r.item.category} />
                    </TableCell>
                    <TableCell align="center">
                      <Chip size="small" label={`${r.quantity} ${r.item.unit}`} />
                    </TableCell>
                    <TableCell>
                      <StaffName name={r.employee.name} variant="caption" size={20} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          <TablePagination
            component="div"
            count={total}
            page={page}
            rowsPerPage={rowsPerPage}
            rowsPerPageOptions={[25, 50, 100]}
            onPageChange={(_, newPage) => setPage(newPage)}
            onRowsPerPageChange={(e) => {
              setRowsPerPage(Number(e.target.value));
              setPage(0);
            }}
          />
        </Paper>
      )}
      {!loading && !loadError && rows.length === 0 && (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState title={t('posm.noDistrib')}
            message={itemFilter ? 'Nothing was given out for this item in the date range. Try All items or a wider range.' : 'Nothing was given out in this date range. Try a wider range.'} />
        </Paper>
      )}
    </Box>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function PosmPage() {
  const { t } = useT();
  const [tab, setTab] = usePageState('posm.tab', 0);
  const [lowCount, setLowCount] = useState(0);

  useEffect(() => {
    api.get('/posm/inventory').then((r) => setLowCount(r.data.lowStockCount)).catch(() => {});
  }, []);

  return (
    <Box>
      <Typography variant="h5" fontWeight={800} mb={3}>{t('posm.title')}</Typography>

      <Paper sx={{ borderRadius: 3, mb: 3 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          <Tab icon={<Inventory2 fontSize="small" />} iconPosition="start"
            label={
              <Stack direction="row" alignItems="center" spacing={0.5}>
                <span>{t('posm.tabStock')}</span>
                {lowCount > 0 && (
                  <Chip size="small" color="warning" label={lowCount} sx={{ height: 18, fontSize: 10 }} />
                )}
              </Stack>
            } />
          <Tab icon={<People fontSize="small" />} iconPosition="start" label={t('posm.tabByAgency')} />
          <Tab icon={<ListAlt fontSize="small" />} iconPosition="start" label={t('posm.tabLog')} />
        </Tabs>
      </Paper>

      <Box hidden={tab !== 0}><StockTab /></Box>
      <Box hidden={tab !== 1}><AgencyTab /></Box>
      <Box hidden={tab !== 2}><LogTab /></Box>
    </Box>
  );
}
