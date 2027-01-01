import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  IconButton, Menu, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TablePagination, TableRow, TableSortLabel, TextField, Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import LocalOfferRoundedIcon from '@mui/icons-material/LocalOfferRounded';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import VisibilityIcon from '@mui/icons-material/Visibility';
import EditIcon from '@mui/icons-material/Edit';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DescriptionIcon from '@mui/icons-material/Description';
import PrintIcon from '@mui/icons-material/Print';
import DownloadIcon from '@mui/icons-material/Download';
import BlockIcon from '@mui/icons-material/Block';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import PromotionLetter, { LETTER_ELEMENT_ID, PRINT_STYLE } from '../components/promotion/PromotionLetter';
import {
  type AgencyPromotion, type DocumentBranding, type PromotionStatus,
  STATUS_META, TYPE_LABEL, canEditPromotion, exportLetterToPdf, isApprover,
  pdfFilename,
} from '../utils/promotionDoc';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { TableSkeleton } from '../components/Skeletons';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { effectiveRole } from '../auth/roleAccess';
import { ExportOnly, useCanExport } from '../auth/exportAccess';

interface AgencyOption { id: string; code?: string; name: string }
interface ProjectOption { id: string; name: string }

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All Status' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending_approval', label: 'Pending Approval' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'active', label: 'Active' },
  { value: 'expired', label: 'Expired' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function StatusChip({ status, daysLeft }: { status: PromotionStatus; daysLeft?: number }) {
  const meta = STATUS_META[status] ?? STATUS_META.draft;
  const warn = status === 'active' && typeof daysLeft === 'number' && daysLeft <= 30;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center">
      <Chip size="small" label={meta.label} color={statusColor(status)} sx={{ fontWeight: 700 }} />
      {warn && (
        <Chip
          size="small"
          variant="outlined"
          color="warning"
          label={daysLeft! <= 0 ? 'Ends today' : `Expires in ${daysLeft} days`}
          sx={{ fontWeight: 700 }}
        />
      )}
    </Stack>
  );
}

export default function AgencyPromotionsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = effectiveRole(user);
  const canExport = useCanExport();

  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<AgencyPromotion[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Record<string, number> | null>(null);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [branding, setBranding] = useState<DocumentBranding | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [dialogErr, setDialogErr] = useState('');

  const [menuFor, setMenuFor] = useState<{ el: HTMLElement; promo: AgencyPromotion } | null>(null);
  const [preview, setPreview] = useState<AgencyPromotion | null>(null);
  const [cancelFor, setCancelFor] = useState<AgencyPromotion | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [dupFor, setDupFor] = useState<AgencyPromotion | null>(null);
  const [dupForm, setDupForm] = useState({ agencyId: '', startDate: '', endDate: '' });
  const [busy, setBusy] = useState(false);

  const search = params.get('search') ?? '';
  const agencyId = params.get('agencyId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const promotionType = params.get('promotionType') ?? '';
  const status = params.get('status') ?? '';
  const startFrom = params.get('startFrom') ?? '';
  const endTo = params.get('endTo') ?? '';
  const sortBy = params.get('sortBy') ?? 'updatedAt';
  const sortDir = (params.get('sortDir') ?? 'desc') as 'asc' | 'desc';
  const page = Number(params.get('page') ?? 0);
  const rowsPerPage = Number(params.get('size') ?? 25);

  const setParam = useCallback((k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  }, [params, setParams]);

  const load = useCallback(() => {
    setLoading(true);
    // ส่งเฉพาะช่องที่มีค่า — ค่าว่างทำให้ validation ฝั่ง API ปฏิเสธทั้งคำขอ
    const query: Record<string, string | number> = {
      sortBy, sortDir, limit: rowsPerPage, offset: page * rowsPerPage,
    };
    for (const [k, v] of Object.entries({ search, agencyId, projectId, promotionType, status, startFrom, endTo })) {
      if (v) query[k] = v;
    }
    api.get('/agency-promotions', { params: query })
      .then((r) => { setRows(r.data.rows ?? []); setTotal(r.data.total ?? 0); setLoadErr(null); })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
    api.get('/agency-promotions/stats').then((r) => setStats(r.data)).catch(() => {});
  }, [search, agencyId, projectId, promotionType, status, startFrom, endTo, sortBy, sortDir, page, rowsPerPage]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get('/agency-promotions/meta/agencies').then((r) => setAgencies(r.data)).catch(() => {});
    api.get('/agency-promotions/meta/projects').then((r) => setProjects(r.data)).catch(() => {});
    api.get('/agency-promotions/meta/branding').then((r) => setBranding(r.data)).catch(() => {});
  }, []);

  const openFull = async (id: string): Promise<AgencyPromotion | null> => {
    try {
      const { data } = await api.get(`/agency-promotions/${id}`);
      return data;
    } catch (e) { setErr(errMsg(e)); return null; }
  };

  const doPreview = async (p: AgencyPromotion) => {
    const full = await openFull(p.id);
    if (full) setPreview(full);
  };

  const doPrint = async (p: AgencyPromotion) => {
    const full = await openFull(p.id);
    if (!full) return;
    setPreview(full);
    api.post(`/agency-promotions/${p.id}/track/printed`).catch(() => {});
    setTimeout(() => window.print(), 400);
  };

  const doPdf = async (p: AgencyPromotion) => {
    const full = await openFull(p.id);
    if (!full) return;
    setPreview(full);
    setBusy(true);
    setTimeout(async () => {
      try {
        await exportLetterToPdf(LETTER_ELEMENT_ID, pdfFilename(full));
        api.post(`/agency-promotions/${p.id}/track/pdf_downloaded`).catch(() => {});
      } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
    }, 400);
  };

  const doCancel = async () => {
    if (!cancelFor) return;
    setBusy(true); setDialogErr('');
    try {
      await api.patch(`/agency-promotions/${cancelFor.id}/cancel`, { reason: cancelReason });
      setCancelFor(null); setCancelReason(''); load();
    } catch (e) { setDialogErr(errMsg(e)); } finally { setBusy(false); }
  };

  const doDuplicate = async () => {
    if (!dupFor) return;
    if (!dupForm.agencyId) { setDialogErr('Choose the agency to copy this promotion to.'); return; }
    if (dupForm.startDate && dupForm.endDate && dupForm.endDate < dupForm.startDate) { setDialogErr('The end date must be on or after the start date.'); return; }
    setBusy(true); setDialogErr('');
    try {
      const { data } = await api.post(`/agency-promotions/${dupFor.id}/duplicate`, dupForm);
      setDupFor(null);
      navigate(`/agency-care/promotions/${data.id}/edit`);
    } catch (e) { setDialogErr(errMsg(e)); } finally { setBusy(false); }
  };

  const activeFilters = [search, agencyId, projectId, promotionType, status, startFrom, endTo].filter(Boolean).length;
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    ['search', 'agencyId', 'projectId', 'promotionType', 'status', 'startFrom', 'endTo', 'page'].forEach((k) => next.delete(k));
    setParams(next, { replace: true });
  };

  const sortHead = (key: string, label: string) => (
    <TableCell sortDirection={sortBy === key ? sortDir : false}>
      <TableSortLabel
        active={sortBy === key}
        direction={sortBy === key ? sortDir : 'asc'}
        onClick={() => {
          const next = new URLSearchParams(params);
          next.set('sortBy', key);
          next.set('sortDir', sortBy === key && sortDir === 'asc' ? 'desc' : 'asc');
          setParams(next, { replace: true });
        }}
      >{label}</TableSortLabel>
    </TableCell>
  );

  const kpis = useMemo(() => ([
    { label: 'Active', value: stats?.active ?? 0, color: '#22C55E', status: 'active' },
    { label: 'Upcoming', value: stats?.upcoming ?? 0, color: '#3B82F6', status: 'upcoming' },
    { label: 'Expiring in 30 Days', value: stats?.expiringSoon ?? 0, color: '#FBBF24', status: 'active' },
    { label: 'Expired', value: stats?.expired ?? 0, color: '#EF4444', status: 'expired' },
  ]), [stats]);

  return (
    <Box>
      <style>{PRINT_STYLE}</style>

      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1.2} alignItems="center">
          <LocalOfferRoundedIcon color="primary" />
          <Box>
            <Typography variant="h5" fontWeight={800}>Agency Promotions</Typography>
            <Typography variant="body2" color="text.secondary">
              Manage agency-specific promotions, incentives and validity periods.
            </Typography>
          </Box>
        </Stack>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => navigate('/agency-care/promotions/create')}>
          Create Promotion
        </Button>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <Stack direction="row" spacing={1.5} mb={2} flexWrap="wrap" useFlexGap>
        {kpis.map((k) => (
          <Paper
            key={k.label}
            variant="outlined"
            onClick={() => setParam('status', status === k.status ? '' : k.status)}
            sx={{
              p: 1.5, flex: '1 1 170px', minWidth: 150, cursor: 'pointer', borderRadius: 2,
              position: 'relative', overflow: 'hidden',
              borderColor: status === k.status ? k.color : 'divider',
              '&:hover': { borderColor: k.color, transform: 'translateY(-2px)' },
              transition: 'all .15s',
            }}
          >
            <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: k.color }} />
            <Typography variant="h4" fontWeight={800} sx={{ color: k.color, lineHeight: 1.1, pl: 0.5 }}>
              {k.value}
            </Typography>
            <Typography variant="caption" sx={{ pl: 0.5, fontWeight: 700, color: 'text.secondary' }}>
              {k.label}
            </Typography>
          </Paper>
        ))}
      </Stack>

      <Box sx={{ mb: 2 }}>
      <ResponsiveFilters activeCount={activeFilters} onClear={clearFilters}>
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <TextField
            size="small" placeholder="Search — agency / promotion no. / title / project"
            value={search} onChange={(e) => setParam('search', e.target.value)}
            sx={{ minWidth: 260, flex: 1 }}
          />
          <TextField select size="small" label="Agency" value={agencyId}
            onChange={(e) => setParam('agencyId', e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">All Agencies</MenuItem>
            {agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Project" value={projectId}
            onChange={(e) => setParam('projectId', e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">All Projects</MenuItem>
            {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Type" value={promotionType}
            onChange={(e) => setParam('promotionType', e.target.value)} sx={{ minWidth: 190 }}>
            <MenuItem value="">All Promotion Types</MenuItem>
            {Object.entries(TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Status" value={status}
            onChange={(e) => setParam('status', e.target.value)} sx={{ minWidth: 170 }}>
            {STATUS_FILTERS.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="Start from" InputLabelProps={{ shrink: true }}
            value={startFrom} onChange={(e) => setParam('startFrom', e.target.value)} sx={{ minWidth: 160 }} />
          <TextField size="small" type="date" label="End to" InputLabelProps={{ shrink: true }}
            value={endTo} onChange={(e) => setParam('endTo', e.target.value)} sx={{ minWidth: 160 }} />
        </Stack>
      </Paper>
      </ResponsiveFilters>
      </Box>

      {loadErr ? <LoadError what="agency promotions" error={loadErr} onRetry={load} /> : loading ? (
        <Paper variant="outlined">
          <Table size="small"><TableBody><TableSkeleton rows={8} cols={11} /></TableBody></Table>
        </Paper>
      ) : rows.length === 0 ? (
        <Paper variant="outlined" sx={{ borderRadius: 2, borderStyle: 'dashed' }}>
          {(search || agencyId || projectId || promotionType || status || startFrom || endTo)
            ? <EmptyState icon={<LocalOfferRoundedIcon />} title="No matching promotions"
                message="Nothing matches these filters. Clear the search and filters to see every promotion." />
            : <EmptyState icon={<LocalOfferRoundedIcon />} title="No agency promotions yet"
                message="Create the first agency promotion to issue its letter and track its validity period."
                onCreate={() => navigate('/agency-care/promotions/create')} createLabel="Create Promotion" />}
        </Paper>
      ) : (
        <Paper variant="outlined">
          <TableContainer>
            {/* คอลัมน์ครบตามสเปค — จอแคบให้เลื่อนแนวนอน โดยล็อกคอลัมน์ Actions ไว้ */}
            <Table size="small" sx={{ minWidth: 1180 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Promotion No.</TableCell>
                  {sortHead('agency', 'Agency')}
                  <TableCell>Promotion Title</TableCell>
                  <TableCell>Promotion / Offer</TableCell>
                  <TableCell>Projects</TableCell>
                  {sortHead('startDate', 'Start Date')}
                  {sortHead('endDate', 'End Date')}
                  {sortHead('status', 'Status')}
                  <TableCell>Created By</TableCell>
                  {sortHead('updatedAt', 'Updated At')}
                  <TableCell align="right" sx={{ position: 'sticky', right: 0, bgcolor: 'background.paper', zIndex: 2 }}>
                    Actions
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id} hover sx={{ cursor: 'pointer' }}
                    onClick={() => navigate(`/agency-care/promotions/${p.id}`)}>
                    <TableCell sx={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{p.promotionNumber}</TableCell>
                    <TableCell sx={{ fontWeight: 600, maxWidth: 170 }}>
                      <Typography variant="body2" fontWeight={600} noWrap title={p.agency?.name}>
                        {p.agency?.name ?? '—'}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 190 }}>
                      <Typography variant="body2" noWrap title={p.title}>{p.title}</Typography>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 190 }}>
                      <Typography variant="body2" color="text.secondary" noWrap title={p.offerSummary}>
                        {p.offerSummary || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Tooltip title={(p.projectNames ?? []).join(', ')}>
                        <span>{p.projectNames?.length ?? 0} project{(p.projectNames?.length ?? 0) === 1 ? '' : 's'}</span>
                      </Tooltip>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(p.startDate)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(p.endDate)}</TableCell>
                    <TableCell><StatusChip status={p.status} daysLeft={p.daysLeft} /></TableCell>
                    {/* AgencyPromotion.createdBy is a User relation - a USER id. */}
                    <TableCell><StaffName name={p.createdBy?.name} userId={p.createdBy?.id} /></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(p.updatedAt)}</TableCell>
                    <TableCell align="right" sx={{ position: 'sticky', right: 0, bgcolor: 'background.paper' }}>
                      <Tooltip title="More actions">
                        <IconButton size="small" aria-label={`More actions for ${p.promotionNumber}`} aria-haspopup="menu"
                          onClick={(e) => { e.stopPropagation(); setMenuFor({ el: e.currentTarget, promo: p }); }}>
                          <MoreVertIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={total}
            page={page}
            rowsPerPage={rowsPerPage}
            rowsPerPageOptions={[10, 25, 50, 100]}
            onPageChange={(_, p) => setParam('page', String(p))}
            onRowsPerPageChange={(e) => { setParam('size', e.target.value); setParam('page', '0'); }}
          />
        </Paper>
      )}

      {/* เมนู action ต่อแถว */}
      <Menu anchorEl={menuFor?.el} open={Boolean(menuFor)} onClose={() => setMenuFor(null)}>
        {menuFor && [
          <MenuItem key="view" onClick={() => { navigate(`/agency-care/promotions/${menuFor.promo.id}`); setMenuFor(null); }}>
            <VisibilityIcon fontSize="small" sx={{ mr: 1 }} /> View
          </MenuItem>,
          ...(canEditPromotion(menuFor.promo.status, role) ? [
            <MenuItem key="edit" onClick={() => { navigate(`/agency-care/promotions/${menuFor.promo.id}/edit`); setMenuFor(null); }}>
              <EditIcon fontSize="small" sx={{ mr: 1 }} /> Edit
            </MenuItem>,
          ] : []),
          <MenuItem key="dup" onClick={() => {
            setDupFor(menuFor.promo); setDialogErr('');
            setDupForm({ agencyId: '', startDate: menuFor.promo.startDate.slice(0, 10), endDate: menuFor.promo.endDate.slice(0, 10) });
            setMenuFor(null);
          }}>
            <ContentCopyIcon fontSize="small" sx={{ mr: 1 }} /> Duplicate
          </MenuItem>,
          <Divider key="d1" />,
          <MenuItem key="prev" onClick={() => { doPreview(menuFor.promo); setMenuFor(null); }}>
            <DescriptionIcon fontSize="small" sx={{ mr: 1 }} /> Preview Letter
          </MenuItem>,
          ...(canExport ? [
          <MenuItem key="print" onClick={() => { doPrint(menuFor.promo); setMenuFor(null); }}>
            <PrintIcon fontSize="small" sx={{ mr: 1 }} /> Print A4
          </MenuItem>,
          <MenuItem key="pdf" onClick={() => { doPdf(menuFor.promo); setMenuFor(null); }}>
            <DownloadIcon fontSize="small" sx={{ mr: 1 }} /> Download PDF
          </MenuItem>,
          ] : []),
          ...(isApprover(role) && menuFor.promo.status !== 'cancelled' ? [
            <Divider key="d2" />,
            <MenuItem key="cancel" sx={{ color: 'error.main' }}
              onClick={() => { setCancelFor(menuFor.promo); setDialogErr(''); setMenuFor(null); }}>
              <BlockIcon fontSize="small" sx={{ mr: 1 }} /> Cancel Promotion
            </MenuItem>,
          ] : []),
        ]}
      </Menu>

      {/* ตัวอย่างจดหมาย A4 */}
      <Dialog open={Boolean(preview)} onClose={() => setPreview(null)} maxWidth="lg" fullWidth>
        <DialogTitle className="no-print">
          Promotion Letter — {preview?.promotionNumber}
        </DialogTitle>
        <DialogContent sx={{ bgcolor: '#5b5b5b', display: 'flex', justifyContent: 'center', py: 3 }}>
          {preview && <PromotionLetter promo={preview} branding={branding} />}
        </DialogContent>
        <DialogActions className="no-print">
          <Button onClick={() => setPreview(null)}>Close</Button>
          <ExportOnly>
          <Button startIcon={<PrintIcon />} onClick={() => { window.print(); preview && api.post(`/agency-promotions/${preview.id}/track/printed`).catch(() => {}); }}>
            Print A4
          </Button>
          <Button
            variant="contained" startIcon={<DownloadIcon />} disabled={busy}
            onClick={async () => {
              if (!preview) return;
              setBusy(true);
              try {
                await exportLetterToPdf(LETTER_ELEMENT_ID, pdfFilename(preview));
                api.post(`/agency-promotions/${preview.id}/track/pdf_downloaded`).catch(() => {});
              } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
            }}
          >
            Download PDF
          </Button>
          </ExportOnly>
        </DialogActions>
      </Dialog>

      {/* ยกเลิกโปรโมชัน */}
      <Dialog open={Boolean(cancelFor)} onClose={() => setCancelFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel promotion</DialogTitle>
        <DialogContent>
          {dialogErr && <Alert severity="error" sx={{ mb: 2 }}>{dialogErr}</Alert>}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {cancelFor?.promotionNumber} · {cancelFor?.agency?.name}. The history stays in the system and is not deleted.
          </Typography>
          <TextField
            fullWidth multiline minRows={2} label="Reason" value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelFor(null)}>Back</Button>
          <Button color="error" variant="contained" disabled={busy} onClick={doCancel}>Cancel Promotion</Button>
        </DialogActions>
      </Dialog>

      {/* ทำซ้ำไปให้เอเจนซี่อื่น */}
      <Dialog open={Boolean(dupFor)} onClose={() => setDupFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Duplicate promotion</DialogTitle>
        <DialogContent>
          {dialogErr && <Alert severity="error" sx={{ mb: 2 }}>{dialogErr}</Alert>}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Copies the title, offers, projects and terms — a new document number is issued
          </Typography>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Agency" required value={dupForm.agencyId}
              onChange={(e) => setDupForm({ ...dupForm, agencyId: e.target.value })}>
              {agencies.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Start Date" InputLabelProps={{ shrink: true }}
              value={dupForm.startDate} onChange={(e) => setDupForm({ ...dupForm, startDate: e.target.value })} />
            <TextField type="date" label="End Date" InputLabelProps={{ shrink: true }}
              value={dupForm.endDate} onChange={(e) => setDupForm({ ...dupForm, endDate: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDupFor(null)}>Back</Button>
          <Button variant="contained" disabled={busy || !dupForm.agencyId} onClick={doDuplicate}>Duplicate</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
