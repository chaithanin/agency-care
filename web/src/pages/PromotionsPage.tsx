import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Paper, Stack, Typography, Button, Chip, TextField, MenuItem, Dialog, DialogTitle,
  DialogContent, DialogActions, Alert, LinearProgress, IconButton, Grid, Divider,
  ToggleButton, ToggleButtonGroup, Switch, FormControlLabel, useMediaQuery,
  Checkbox, ListItemText, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import CampaignIcon from '@mui/icons-material/Campaign';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import EditIcon from '@mui/icons-material/Edit';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg } from '../api/client';
import { toast } from '../components/toast';
import { useAuth } from '../auth/AuthContext';
import { ExportOnly } from '../auth/exportAccess';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import LoadError from '../components/LoadError';
import FromToDates from '../components/FromToDates';
import { CardSkeleton } from '../components/Skeletons';
import { chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';

/** ไฟล์แนบ: ของใหม่เก็บเป็น path (private bucket), ของเก่าอาจเป็น url ตรง */
interface Attach { path?: string; url?: string; name?: string; size?: number; mime?: string }

interface Promo {
  id: string; title: string; promoCode?: string | null; category: string;
  description?: string | null; coverImage?: string | null; linkUrl?: string | null;
  attachments?: Attach[];
  projectIds: string[]; discount?: string | null; freeGifts?: string | null;
  eligibleCustomers?: string | null; terms?: string | null; disclaimer?: string | null;
  promoPeriodConditions?: string | null; promoDetails?: string | null; paymentTerms?: string | null;
  priceInclusions?: string | null; sellingPoints?: string | null; keyMessage?: string | null;
  salesScript?: string | null; artworkCopy?: string | null;
  cashBonusEnabled?: boolean; cashBonusAmount?: number | null; cashBonusCurrency?: string | null;
  cashBonusCondition?: string | null; cashBonusDescription?: string | null; cashBonusUnits?: string | null;
  cashBonusCustomerType?: string | null; cashBonusValidFrom?: string | null; cashBonusValidUntil?: string | null; cashBonusNotes?: string | null;
  startDate: string; endDate?: string | null; publishAt?: string | null;
  status: string; priority: string;
  isPinned: boolean; daysLeft: number | null; isRead?: boolean;
  audienceType?: string; audienceRoles?: string[];
  projects?: { id: string; name: string }[]; authorName?: string;
}

const fmtSize = (n?: number) => (!n ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const CAT_LABEL: Record<string, string> = {
  project: 'Project Promotion', sales: 'Sales Promotion', campaign: 'Campaign',
  discount: 'Discount', free_gift: 'Free Gift', cashback: 'Cashback',
  bank: 'Bank Campaign', commission: 'Commission Campaign',
  limited_time: 'Limited Time Offer', other: 'Other',
};
// Promotion-specific wording ("scheduled" reads as "Upcoming" here); colors come from the shared status map.
const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', scheduled: 'Upcoming', active: 'Active', expired: 'Expired', cancelled: 'Cancelled',
};
const statusMeta = (s: string) => ({ label: STATUS_LABEL[s] ?? STATUS_LABEL.draft, color: statusColor(STATUS_LABEL[s] ? s : 'draft') });
const PRIORITY_COLOR: Record<string, string> = { normal: '#0369A1', important: '#F59E0B', urgent: '#EF4444' };

// สีประจำหมวด — ใช้เป็นภาพแทนเมื่อโปรฯ ไม่มีรูปปก (ตอนนี้ส่วนใหญ่ไม่มี การ์ดเลยจืด)
const CAT_COLOR: Record<string, string> = {
  project: '#4F46E5', sales: '#059669', campaign: '#7C3AED', discount: '#E11D48',
  free_gift: '#D97706', cashback: '#0D9488', bank: '#2563EB', commission: '#0891B2',
  limited_time: '#EA580C', other: '#64748B',
};

/**
 * ช่อง Discount ถูกใช้กรอกสิทธิประโยชน์ยาว ๆ คั่นด้วย ● หรือ ,
 * ถ้าโยนลง Chip เดียวจะยาวทะลุการ์ด — แตกเป็นรายการทีละบรรทัดแทน
 */
function benefitsOf(text?: string | null): string[] {
  if (!text) return [];
  return text
    .split(/[●•·\r\n]+|,(?=\s)/g)
    .map((t) => t.trim().replace(/^[-–,]\s*/, ''))
    .filter((t) => t.length > 1);
}

/** เดินมาถึงไหนแล้วของช่วงโปรฯ (0-100) */
function periodProgress(start: string, end: string): number {
  const s = new Date(start).getTime(); const e = new Date(end).getTime(); const n = Date.now();
  if (!isFinite(s) || !isFinite(e) || e <= s) return 0;
  return Math.min(100, Math.max(0, ((n - s) / (e - s)) * 100));
}

// Promotion dates are calendar days stored at UTC midnight — format them in UTC so they never shift a day.
const fmt = (d?: string) => formatDate(d, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

export default function PromotionsPage() {
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  // ตรงกับ permission matrix ฝั่ง API — Sales / Agency Support ดูอย่างเดียว
  const canAuthor = ['admin', 'super_admin', 'manager', 'marketing'].includes(user?.role ?? '');

  const [sp, setSp] = useSearchParams();
  const [rows, setRows] = useState<Promo[]>([]);
  const [dash, setDash] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Promo | null>(null);
  const [detail, setDetail] = useState<Promo | null>(null);

  // แก้ไข: ต้องโหลดตัวเต็มก่อน (การ์ดในลิสต์ไม่มีทุกฟิลด์)
  const openEdit = async (p: Promo) => {
    try {
      const { data } = await api.get<Promo>(`/promotions/${p.id}`);
      setDetail(null); setEditing(data); setCreateOpen(true);
    } catch (e) { setErr(errMsg(e)); }
  };

  const status = sp.get('status') ?? '';
  const category = sp.get('category') ?? '';
  const search = sp.get('search') ?? '';
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    v ? n.set(k, v) : n.delete(k);
    setSp(n, { replace: true });
  };
  // #40: the days a promotion runs, From–To (one running on any of those days is listed), and the
  // project it is for. Kept in the address like the rest, and asked of the server, which reads at
  // most 200. A promotion for every project shows under each project.
  const dates: FromTo = { from: sp.get('from') ?? '', to: sp.get('to') ?? '' };
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));
  const projectId = sp.get('project') ?? '';
  const setDates = (v: FromTo) => {
    const n = new URLSearchParams(sp);
    (['from', 'to'] as const).forEach((k) => (v[k] ? n.set(k, v[k]) : n.delete(k)));
    setSp(n, { replace: true });
  };
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { api.get('/projects').then((r) => setProjects(Array.isArray(r.data) ? r.data : [])).catch(() => {}); }, []);
  const narrowed = !!(status || category || search || projectId || datesApply(range));

  // ต้องล้างทีเดียว — เรียก setParam ทีละตัวจะอ่าน sp ค่าเดิมทั้งสามครั้ง ตัวสุดท้ายทับหมด
  const clearFilters = () => {
    const n = new URLSearchParams(sp);
    ['status', 'category', 'search', 'from', 'to', 'project'].forEach((k) => n.delete(k));
    setSp(n, { replace: true });
  };

  const load = useCallback(() => {
    setLoading(true);
    const params: Record<string, string> = { ...JSON.parse(daysKey) };
    if (status) params.status = status;
    if (category) params.category = category;
    if (search) params.search = search;
    if (projectId) params.projectId = projectId;
    api.get<Promo[]>('/promotions', { params })
      .then((r) => { setRows(r.data ?? []); setLoadErr(null); }).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
    api.get('/promotions/dashboard').then((r) => setDash(r.data)).catch(() => {});
  }, [status, category, search, projectId, daysKey]);
  useEffect(() => { load(); }, [load]);

  // เปิดจากลิงก์ในแจ้งเตือน (/promotions?id=...)
  const openId = sp.get('id');
  useEffect(() => {
    if (!openId) return;
    api.get<Promo>(`/promotions/${openId}`).then((r) => setDetail(r.data)).catch((e) => setErr(errMsg(e)));
  }, [openId]);

  const publish = async (id: string) => {
    try { await api.post(`/promotions/${id}/publish`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  // กล่องสรุปที่กดกรองได้ — ทำให้เห็นชัดว่ากดได้ และตอนนี้กรองอะไรอยู่
  const Kpi = ({ label, value, color, filter }:
    { label: string; value: number; color: string; filter: string }) => {
    const active = status === filter && filter !== '';
    return (
      <Paper
        variant="outlined"
        onClick={() => setParam('status', active ? '' : filter)}
        sx={{
          p: 1.5, flex: '1 1 150px', minWidth: 130, cursor: 'pointer', borderRadius: 2,
          position: 'relative', overflow: 'hidden', transition: 'all .15s',
          borderColor: active ? color : 'divider',
          bgcolor: active ? `${color}14` : 'background.paper',
          '&:hover': { borderColor: color, transform: 'translateY(-2px)', boxShadow: 2 },
        }}>
        <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: color }} />
        <Typography variant="h4" fontWeight={800} sx={{ color, lineHeight: 1.1, pl: 0.5 }}>{value}</Typography>
        <Typography variant="caption" sx={{ pl: 0.5, fontWeight: 700, color: active ? color : 'text.secondary' }}>
          {label}
        </Typography>
      </Paper>
    );
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <CampaignIcon color="primary" />
          <Typography variant="h5" fontWeight={800}>Promotion</Typography>
        </Stack>
        {canAuthor && (
          <Button variant="contained" startIcon={<AddIcon />}
            onClick={() => { setEditing(null); setCreateOpen(true); }}>New Promotion</Button>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Dashboard widget */}
      {dash && (
        <Stack direction="row" spacing={1.5} mb={2} flexWrap="wrap" useFlexGap>
          <Kpi label="Active" value={dash.active} color="#16A34A" filter="active" />
          <Kpi label="Ending Soon" value={dash.endingSoon} color="#D97706" filter="active" />
          <Kpi label="Upcoming" value={dash.upcoming} color="#2563EB" filter="scheduled" />
          <Kpi label="Expired" value={dash.expired} color="#DC2626" filter="expired" />
        </Stack>
      )}

      {/* Search & filter */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder="Search — title / code / detail" value={search}
            onChange={(e) => setParam('search', e.target.value)} sx={{ minWidth: 240, flex: 1 }} />
          <TextField select size="small" label="Category" value={category}
            onChange={(e) => setParam('category', e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">All</MenuItem>
            {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v) => setParam('status', v ?? '')}>
            <ToggleButton value="">All</ToggleButton>
            <ToggleButton value="active">Active</ToggleButton>
            <ToggleButton value="scheduled">Upcoming</ToggleButton>
            <ToggleButton value="expired">Expired</ToggleButton>
          </ToggleButtonGroup>
          <TextField select size="small" label="Project" value={projectId}
            onChange={(e) => setParam('project', e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">All</MenuItem>
            {projectId && !projects.some((p) => p.id === projectId) && <MenuItem value={projectId}>Selected project</MenuItem>}
            {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <FromToDates what="Running" value={dates} onChange={setDates} backwards={range === 'backwards'} />
        </Stack>
      </Paper>

      {loadErr ? <LoadError what="promotions" error={loadErr} onRetry={load} /> : loading ? <CardSkeleton count={6} height={260} /> : rows.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 6, textAlign: 'center', borderRadius: 2, borderStyle: 'dashed' }}>
          <CampaignIcon sx={{ fontSize: 42, color: 'text.disabled', mb: 1 }} />
          <Typography fontWeight={700} sx={{ mb: 0.5 }}>
            {narrowed ? 'Nothing matches these filters' : 'No promotions yet'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {narrowed
              ? 'Try clearing the filters to see everything.'
              : canAuthor ? 'Create the first one to share it with the team.' : 'Check back later.'}
          </Typography>
          {narrowed && (
            <Button sx={{ mt: 1.5 }} onClick={clearFilters}>Clear filters</Button>
          )}
        </Paper>
      ) : (
        <Grid container spacing={2}>
          {rows.map((p) => {
            const st = statusMeta(p.status);
            const endingSoon = p.status === 'active' && p.daysLeft != null && p.daysLeft <= 7;
            const catColor = CAT_COLOR[p.category] ?? CAT_COLOR.other;
            const benefits = benefitsOf(p.discount);
            return (
              <Grid item xs={12} sm={6} lg={4} key={p.id}>
                <Paper
                  variant="outlined"
                  onClick={() => api.get<Promo>(`/promotions/${p.id}`).then((r) => setDetail(r.data)).catch((e) => setErr(errMsg(e)))}
                  sx={{
                    overflow: 'hidden', cursor: 'pointer', height: '100%', borderRadius: 2,
                    display: 'flex', flexDirection: 'column', transition: 'all .15s',
                    '&:hover': { boxShadow: 6, transform: 'translateY(-3px)', borderColor: catColor },
                  }}>
                  {/* ความสำคัญ — โชว์เฉพาะที่ไม่ปกติ ไม่งั้นทุกใบมีแถบเหมือนกันจนไม่มีความหมาย */}
                  {p.priority !== 'normal' && (
                    <Box sx={{ height: 4, bgcolor: PRIORITY_COLOR[p.priority], flexShrink: 0 }} />
                  )}
                  {/* หัวการ์ด — ใช้รูปปกถ้ามี ไม่มีก็ใช้สีประจำหมวดแทน ไม่ปล่อยให้การ์ดโล่ง */}
                  <Box sx={{
                    position: 'relative', height: isMobile ? 96 : 112, flexShrink: 0,
                    background: p.coverImage ? undefined
                      : `linear-gradient(135deg, ${catColor} 0%, ${catColor}B0 60%, ${catColor}80 100%)`,
                  }}>
                    {p.coverImage && (
                      <Box component="img" src={p.coverImage} alt=""
                        sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    )}
                    <Box sx={{
                      position: 'absolute', inset: 0, p: 1.25,
                      display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
                      ...(p.coverImage ? { background: 'linear-gradient(180deg, rgba(0,0,0,.45), rgba(0,0,0,.15) 45%, rgba(0,0,0,.55))' } : {}),
                    }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                        <Chip size="small" label={CAT_LABEL[p.category] ?? p.category}
                          sx={{ bgcolor: 'rgba(255,255,255,.92)', color: catColor, fontWeight: 800, height: 22 }} />
                        <Stack direction="row" spacing={0.5}>
                          {p.isPinned && (
                            <Chip size="small" label="📌"
                              sx={{ bgcolor: 'rgba(255,255,255,.92)', height: 22, '& .MuiChip-label': { px: 0.75 } }} />
                          )}
                          <Chip size="small" color={st.color} label={st.label}
                            sx={{ height: 22, fontWeight: 700 }} />
                        </Stack>
                      </Stack>
                      <Typography sx={{
                        color: '#fff', fontWeight: 800, lineHeight: 1.25,
                        fontSize: isMobile ? 14 : 15, textShadow: '0 1px 3px rgba(0,0,0,.5)',
                        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                      }}>
                        {p.title}
                      </Typography>
                    </Box>
                  </Box>

                  <Box sx={{ p: 1.5, flex: 1, display: 'flex', flexDirection: 'column' }}>
                    {/* สิทธิประโยชน์ — เดิมยัดลง chip เดียวยาวทะลุการ์ด */}
                    {benefits.length > 0 && (
                      <Stack spacing={0.4} sx={{ mb: 1 }}>
                        {benefits.slice(0, 3).map((b, i) => (
                          <Stack key={i} direction="row" spacing={0.75} alignItems="flex-start">
                            <Box sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: catColor, mt: 0.7, flexShrink: 0 }} />
                            <Typography variant="body2" sx={{
                              lineHeight: 1.35,
                              display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                            }}>{b}</Typography>
                          </Stack>
                        ))}
                        {benefits.length > 3 && (
                          <Typography variant="caption" sx={{ color: catColor, fontWeight: 700, pl: 1.5 }}>
                            +{benefits.length - 3} more
                          </Typography>
                        )}
                      </Stack>
                    )}

                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                      {p.promoCode && (
                        <Chip size="small" variant="outlined" label={`🎫 ${p.promoCode}`} />
                      )}
                      {p.cashBonusEnabled && (
                        <Chip size="small" color="success" variant="outlined"
                          label={`💵 Cash Bonus ${p.cashBonusCurrency ?? 'THB'} ${Number(p.cashBonusAmount ?? 0).toLocaleString()}`} />
                      )}
                    </Stack>

                    <Box sx={{ mt: 'auto' }}>
                      {/* ช่วงเวลาโปรฯ — เห็นทันทีว่าเดินมาถึงไหนและเหลืออีกกี่วัน */}
                      <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.4 }}>
                        <Typography variant="caption" color="text.secondary">
                          {fmt(p.startDate)} – {p.endDate ? fmt(p.endDate) : 'Until further notice'}
                        </Typography>
                        {p.status === 'active' && (
                          <Typography variant="caption" fontWeight={800}
                            sx={{ color: endingSoon ? 'warning.main' : 'success.main' }}>
                            {p.daysLeft == null ? 'Ongoing' : p.daysLeft <= 0 ? 'Last day' : `${p.daysLeft}d left`}
                          </Typography>
                        )}
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={p.status === 'expired' ? 100 : !p.endDate ? 8 : periodProgress(p.startDate, p.endDate)}
                        sx={{
                          height: 4, borderRadius: 2, bgcolor: 'action.hover',
                          '& .MuiLinearProgress-bar': {
                            borderRadius: 2,
                            bgcolor: p.status === 'expired' ? '#DC2626' : endingSoon ? '#D97706' : '#16A34A',
                          },
                        }} />

                      {canAuthor && (
                        <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                          {p.status === 'draft' && (
                            <Button size="small" variant="contained" fullWidth
                              onClick={(e) => { e.stopPropagation(); publish(p.id); }}>Publish</Button>
                          )}
                          <Button size="small" variant="outlined" fullWidth startIcon={<EditIcon />}
                            onClick={(e) => { e.stopPropagation(); openEdit(p); }}>Edit</Button>
                        </Stack>
                      )}
                    </Box>
                  </Box>
                </Paper>
              </Grid>
            );
          })}
        </Grid>
      )}

      <PromoDetail promo={detail} onEdit={canAuthor ? openEdit : undefined}
        onClose={() => { setDetail(null); if (openId) setParam('id', ''); }} />
      {canAuthor && (
        <PromoFormDialog open={createOpen} editing={editing}
          onClose={() => { setCreateOpen(false); setEditing(null); }} onSaved={load} />
      )}
    </Box>
  );
}

function PromoDetail({ promo, onClose, onEdit }: { promo: Promo | null; onClose: () => void; onEdit?: (p: Promo) => void }) {
  const [templateOpen, setTemplateOpen] = useState(false);
  if (!promo) return null;
  const st = statusMeta(promo.status);

  const projectNames = (promo.projects ?? []).map((p) => p.name).join(', ') || 'All projects';
  const period = `${fmt(promo.startDate)} – ${promo.endDate ? fmt(promo.endDate) : 'Until further notice'}`;
  // Cash Bonus template (no signature area) — auto-filled from the saved promotion
  const printCashBonus = () => {
    const rows: [string, string][] = [
      ['Project', projectNames],
      ['Promotion', promo.title],
      ['Promotion Period', period],
      ['Applicable Unit(s)', promo.cashBonusUnits || '—'],
      ['Cash Bonus Amount', `${Number(promo.cashBonusAmount ?? 0).toLocaleString()} ${promo.cashBonusCurrency ?? 'THB'}`],
      ['Payment Condition', promo.cashBonusCondition || '—'],
      ['Eligibility / Terms', [promo.cashBonusCustomerType, promo.terms].filter(Boolean).join('\n') || '—'],
      ['Additional Details', [promo.cashBonusDescription, promo.cashBonusNotes].filter(Boolean).join('\n') || '—'],
    ];
    const w = window.open('', '_blank', 'width=820,height=920');
    if (!w) { toast.warning('Please allow pop-ups to print the template'); return; }
    w.document.write(`<html><head><title>Cash Bonus — ${promo.title}</title><style>body{font-family:Georgia,serif;padding:48px;color:#111}h1{text-align:center;letter-spacing:5px;font-size:22px;margin-bottom:28px}table{width:100%;border-collapse:collapse}td{padding:10px 6px;vertical-align:top;border-bottom:1px solid #e5e7eb;white-space:pre-wrap;font-size:14px}td.l{width:210px;font-weight:bold;color:#374151}</style></head><body><h1>CASH BONUS</h1><table>${rows.map(([l, v]) => `<tr><td class="l">${l}</td><td>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</td></tr>`).join('')}</table></body></html>`);
    w.document.close(); w.focus();
    setTimeout(() => w.print(), 350);
  };

  // ไฟล์แนบอยู่ใน private bucket → ต้องดึงผ่าน API ที่แนบ token แล้วเปิดเป็น blob
  const openAttachment = async (a: Attach, i: number) => {
    if (a.url && !a.path) { window.open(a.url, '_blank'); return; }
    try {
      const res = await api.get(`/promotions/${promo.id}/attachments/${i}/download`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast.error(errMsg(e)); }
  };
  const Block = ({ label, value }: { label: string; value?: any }) =>
    value ? (
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
      </Box>
    ) : null;

  return (
    <>
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Box>
          <Typography fontWeight={700}>{promo.title}</Typography>
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
            <Chip size="small" color={st.color} label={st.label} />
            <Chip size="small" variant="outlined" label={CAT_LABEL[promo.category] ?? promo.category} />
          </Stack>
        </Box>
        <Tooltip title="Close"><IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {promo.coverImage && (
          <Box component="img" src={promo.coverImage} alt=""
            sx={{ width: '100%', borderRadius: 1, mb: 2, display: 'block' }} />
        )}
        <Block label="Promotion Period" value={`${fmt(promo.startDate)} – ${promo.endDate ? fmt(promo.endDate) : 'Until further notice'}`} />
        <Block label="Description" value={promo.description} />
        {(() => {
          const bs = benefitsOf(promo.discount);
          if (!bs.length) return null;
          return (
            <Box sx={{ mb: 1.5 }}>
              <Typography variant="caption" color="text.secondary" display="block">What you get</Typography>
              <Stack spacing={0.5} sx={{ mt: 0.3 }}>
                {bs.map((b, i) => (
                  <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
                    <Box sx={{ width: 6, height: 6, borderRadius: '50%', mt: 0.75, flexShrink: 0,
                      bgcolor: CAT_COLOR[promo.category] ?? CAT_COLOR.other }} />
                    <Typography variant="body2">{b}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          );
        })()}
        <Block label="Free Gifts" value={promo.freeGifts} />
        {promo.cashBonusEnabled && (
          <Box sx={{ mb: 1.5, p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'success.main', bgcolor: 'action.hover' }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography variant="subtitle2" fontWeight={800} color="success.main">💵 Cash Bonus</Typography>
              <Button size="small" variant="outlined" color="success" onClick={() => setTemplateOpen(true)}>Generate Template</Button>
            </Stack>
            <Typography variant="h5" fontWeight={800}>
              {promo.cashBonusCurrency ?? 'THB'} {Number(promo.cashBonusAmount ?? 0).toLocaleString()}
            </Typography>
            <Stack spacing={0.25} sx={{ mt: 0.5 }}>
              {promo.cashBonusUnits && <Typography variant="body2"><b>Applicable Units:</b> {promo.cashBonusUnits}</Typography>}
              {promo.cashBonusCustomerType && <Typography variant="body2"><b>Customer Type:</b> {promo.cashBonusCustomerType}</Typography>}
              {promo.cashBonusCondition && <Typography variant="body2"><b>Condition:</b> {promo.cashBonusCondition}</Typography>}
              {(promo.cashBonusValidFrom || promo.cashBonusValidUntil) && (
                <Typography variant="body2"><b>Valid:</b> {promo.cashBonusValidFrom ? fmt(promo.cashBonusValidFrom) : '—'} – {promo.cashBonusValidUntil ? fmt(promo.cashBonusValidUntil) : '—'}</Typography>
              )}
              {promo.cashBonusDescription && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{promo.cashBonusDescription}</Typography>}
              {promo.cashBonusNotes && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{promo.cashBonusNotes}</Typography>}
            </Stack>
          </Box>
        )}
        <Block label="Eligible Customers" value={promo.eligibleCustomers} />
        <Block label="Promotion Code" value={promo.promoCode} />
        {(promo.projects ?? []).length > 0 && (
          <Box sx={{ mb: 1.5 }}>
            <Typography variant="caption" color="text.secondary" display="block">Applicable Projects</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {promo.projects!.map((pr) => <Chip key={pr.id} size="small" label={pr.name} />)}
            </Stack>
          </Box>
        )}
        {!promo.projectIds?.length && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
            Applies to all projects
          </Typography>
        )}
        {EXTRA_FIELDS.map((fld) => <Block key={fld.key} label={fld.label} value={(promo as any)[fld.key]} />)}
        <Block label="Terms & Conditions" value={promo.terms} />
        <Block label="Disclaimer" value={promo.disclaimer} />
        {(promo.attachments ?? []).length > 0 && (
          <>
            <Divider sx={{ my: 1.5 }}><Typography variant="caption" color="text.secondary">Attachments</Typography></Divider>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {promo.attachments!.map((a, i) => (
                <Chip key={i} size="small" icon={<AttachFileIcon />} clickable
                  label={`${a.name || `file ${i + 1}`}${a.size ? ` · ${fmtSize(a.size)}` : ''}`}
                  onClick={() => openAttachment(a, i)} />
              ))}
            </Stack>
          </>
        )}
        {promo.linkUrl && (
          <Button size="small" sx={{ mt: 1.5 }} startIcon={<OpenInNewIcon />}
            component="a" href={promo.linkUrl} target="_blank">Open link</Button>
        )}
      </DialogContent>
      <DialogActions>
        {onEdit && (
          <Button startIcon={<EditIcon />} onClick={() => onEdit(promo)} sx={{ mr: 'auto' }}>Edit</Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>

    <Dialog open={templateOpen} onClose={() => setTemplateOpen(false)} maxWidth="sm" fullWidth>
      <DialogTitle>Cash Bonus Template</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ fontFamily: 'Georgia, serif' }}>
          <Typography align="center" fontWeight={800} sx={{ letterSpacing: 5, fontSize: 20, mb: 2 }}>CASH BONUS</Typography>
          {([
            ['Project', projectNames],
            ['Promotion', promo.title],
            ['Promotion Period', period],
            ['Applicable Unit(s)', promo.cashBonusUnits || '—'],
            ['Cash Bonus Amount', `${Number(promo.cashBonusAmount ?? 0).toLocaleString()} ${promo.cashBonusCurrency ?? 'THB'}`],
            ['Payment Condition', promo.cashBonusCondition || '—'],
            ['Eligibility / Terms', [promo.cashBonusCustomerType, promo.terms].filter(Boolean).join('\n') || '—'],
            ['Additional Details', [promo.cashBonusDescription, promo.cashBonusNotes].filter(Boolean).join('\n') || '—'],
          ] as [string, string][]).map(([l, v]) => (
            <Box key={l} sx={{ display: 'flex', py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Typography sx={{ width: 180, flexShrink: 0, fontWeight: 700, color: 'text.secondary' }}>{l}</Typography>
              <Typography sx={{ whiteSpace: 'pre-wrap' }}>{v}</Typography>
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setTemplateOpen(false)}>Close</Button>
        <ExportOnly><Button variant="contained" onClick={printCashBonus}>Print</Button></ExportOnly>
      </DialogActions>
    </Dialog>
    </>
  );
}

const EXTRA_FIELDS: { key: string; label: string }[] = [
  { key: 'promoPeriodConditions', label: 'Promotion Period and Eligibility Conditions' },
  { key: 'promoDetails', label: 'Promotion Details' },
  { key: 'paymentTerms', label: 'Payment Terms' },
  { key: 'priceInclusions', label: 'What is included in the price' },
  { key: 'sellingPoints', label: 'Project Selling Points' },
  { key: 'keyMessage', label: 'Key Message' },
  { key: 'salesScript', label: 'Sales Presentation Script' },
  { key: 'artworkCopy', label: 'Artwork Copy' },
];

const EMPTY_FORM = {
  title: '', promoCode: '', category: 'campaign', description: '',
  discount: '', freeGifts: '', eligibleCustomers: '', terms: '', disclaimer: '',
  promoPeriodConditions: '', promoDetails: '', paymentTerms: '', priceInclusions: '',
  sellingPoints: '', keyMessage: '', salesScript: '', artworkCopy: '',
  cashBonusEnabled: false, cashBonusAmount: '', cashBonusCurrency: 'THB', cashBonusCondition: '',
  cashBonusDescription: '', cashBonusUnits: '', cashBonusCustomerType: '', cashBonusValidFrom: '',
  cashBonusValidUntil: '', cashBonusNotes: '',
  startDate: '', endDate: '', noEndDate: false, publishAt: '',
  priority: 'normal', isPinned: false, coverImage: '',
  audienceType: 'all' as 'all' | 'role', audienceRoles: [] as string[],
  projectIds: [] as string[], attachments: [] as Attach[],
};
const dateInput = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const dtLocalInput = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 16) : '');

function PromoFormDialog({ open, onClose, onSaved, editing }:
  { open: boolean; onClose: () => void; onSaved: () => void; editing?: Promo | null }) {
  const [f, setF] = useState({ ...EMPTY_FORM });
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const [start, setStart] = useState('');
  const guard = useUnsavedGuard(open && start !== '' && JSON.stringify(f) !== start);
  // Draft only for a new promotion — never while editing an existing one.
  const draft = useDraft(editing ? null : 'promotion-new', f, open && !editing);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !editing && !draftHandled && !!draft.saved && JSON.stringify(draft.saved) !== JSON.stringify(EMPTY_FORM);

  useEffect(() => {
    if (open) api.get('/projects').then((r) => setProjects(r.data ?? [])).catch(() => {});
  }, [open]);

  // เปิดฟอร์มแต่ละครั้ง: แก้ไข = เติมค่าเดิมทั้งหมด, สร้างใหม่ = ล้างฟอร์ม
  useEffect(() => {
    if (!open) return;
    if (!editing) { setF({ ...EMPTY_FORM }); setStart(JSON.stringify(EMPTY_FORM)); setErr(''); return; }
    setErr('');
    const next = {
      title: editing.title ?? '', promoCode: editing.promoCode ?? '',
      category: editing.category ?? 'campaign', description: editing.description ?? '',
      discount: editing.discount ?? '', freeGifts: editing.freeGifts ?? '',
      eligibleCustomers: editing.eligibleCustomers ?? '', terms: editing.terms ?? '', disclaimer: editing.disclaimer ?? '',
      promoPeriodConditions: (editing as any).promoPeriodConditions ?? '', promoDetails: (editing as any).promoDetails ?? '',
      paymentTerms: (editing as any).paymentTerms ?? '', priceInclusions: (editing as any).priceInclusions ?? '',
      sellingPoints: (editing as any).sellingPoints ?? '', keyMessage: (editing as any).keyMessage ?? '',
      salesScript: (editing as any).salesScript ?? '', artworkCopy: (editing as any).artworkCopy ?? '',
      cashBonusEnabled: !!editing.cashBonusEnabled,
      cashBonusAmount: editing.cashBonusAmount != null ? String(editing.cashBonusAmount) : '',
      cashBonusCurrency: editing.cashBonusCurrency ?? 'THB', cashBonusCondition: editing.cashBonusCondition ?? '',
      cashBonusDescription: editing.cashBonusDescription ?? '', cashBonusUnits: editing.cashBonusUnits ?? '',
      cashBonusCustomerType: editing.cashBonusCustomerType ?? '',
      cashBonusValidFrom: dateInput(editing.cashBonusValidFrom), cashBonusValidUntil: dateInput(editing.cashBonusValidUntil),
      cashBonusNotes: editing.cashBonusNotes ?? '',
      startDate: dateInput(editing.startDate), endDate: dateInput(editing.endDate), noEndDate: !editing.endDate,
      publishAt: dtLocalInput(editing.publishAt),
      priority: editing.priority ?? 'normal', isPinned: !!editing.isPinned,
      coverImage: editing.coverImage ?? '',
      audienceType: (editing.audienceType === 'role' ? 'role' : 'all') as 'all' | 'role',
      audienceRoles: editing.audienceRoles ?? [],
      projectIds: editing.projectIds ?? [], attachments: editing.attachments ?? [],
    };
    setF(next);
    setStart(JSON.stringify(next));
  }, [open, editing]);

  const submit = async (publishNow: boolean) => {
    setBusy(true); setErr('');
    try {
      const { noEndDate, ...rest } = f;
      const payload = {
        ...rest,
        promoCode: f.promoCode || undefined,
        endDate: noEndDate ? null : (f.endDate || undefined),
        publishAt: f.publishAt || undefined,
        audienceRoles: f.audienceType === 'role' ? f.audienceRoles : [],
        cashBonusAmount: f.cashBonusEnabled && f.cashBonusAmount !== '' ? Number(f.cashBonusAmount) : null,
        cashBonusValidFrom: f.cashBonusValidFrom || null,
        cashBonusValidUntil: f.cashBonusValidUntil || null,
      };
      if (editing) {
        await api.patch(`/promotions/${editing.id}`, payload);
      } else {
        const { data } = await api.post<{ id: string }>('/promotions', payload);
        // ตั้งเวลาไว้ → ปล่อยให้ scheduler เผยแพร่ ไม่ยิงทันที
        if (publishNow && !f.publishAt) await api.post(`/promotions/${data.id}/publish`);
        draft.clear();
      }
      onSaved(); onClose();
      setF({ ...EMPTY_FORM });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  // เอกสารแนบ เช่น สำเนาโปรโมชันที่เซ็นแล้ว — อัปโหลดได้ทีละหลายไฟล์
  const onAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    if (!files.length) return;
    setBusy(true); setErr('');
    try {
      const added: Attach[] = [];
      for (const file of files) {
        const fd = new FormData(); fd.append('file', file);
        const { data } = await api.post<Attach>('/promotions/upload-file', fd);
        added.push(data);
      }
      upd('attachments', [...f.attachments, ...added]);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const onCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<{ url: string }>('/promotions/upload', fd);
      upd('coverImage', data.url);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  const cashOk = !f.cashBonusEnabled || (
    f.cashBonusAmount !== '' && !isNaN(Number(f.cashBonusAmount)) && Number(f.cashBonusAmount) >= 0 &&
    f.cashBonusCurrency.trim() !== '' &&
    (!f.cashBonusValidFrom || !f.cashBonusValidUntil || f.cashBonusValidUntil >= f.cashBonusValidFrom)
  );
  const valid = f.title.trim() && f.startDate && (f.noEndDate || f.endDate) && cashOk;

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>{editing ? 'Edit Promotion' : 'New Promotion'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) setF({ ...EMPTY_FORM, ...draft.saved }); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth label="Promotion Title" required value={f.title} onChange={(e) => upd('title', e.target.value)} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth label="Promotion Code" value={f.promoCode} onChange={(e) => upd('promoCode', e.target.value)} />
            <TextField select size="small" fullWidth label="Category" value={f.category} onChange={(e) => upd('category', e.target.value)}>
              {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" fullWidth multiline minRows={3} label="Description" value={f.description} onChange={(e) => upd('description', e.target.value)} />

          <Divider><Typography variant="caption" color="text.secondary">Promotion Period — when it can actually be used</Typography></Divider>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth type="date" label="Start Date" required value={f.startDate}
              onChange={(e) => upd('startDate', e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" fullWidth type="date" label="End Date" required={!f.noEndDate} value={f.endDate}
              disabled={f.noEndDate}
              onChange={(e) => upd('endDate', e.target.value)} InputLabelProps={{ shrink: true }}
              helperText={f.noEndDate ? 'Until further notice' : undefined} />
          </Stack>
          <FormControlLabel
            control={<Checkbox size="small" checked={f.noEndDate} onChange={(e) => { upd('noEndDate', e.target.checked); if (e.target.checked) upd('endDate', ''); }} />}
            label="No end date (until further notice)" />
          <TextField size="small" fullWidth type="datetime-local" label="Publish at (optional — announce it early)"
            value={f.publishAt} onChange={(e) => upd('publishAt', e.target.value)} InputLabelProps={{ shrink: true }} />

          <Divider><Typography variant="caption" color="text.secondary">Offer</Typography></Divider>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth label="Discount (e.g. 10% / 50,000 THB)" value={f.discount} onChange={(e) => upd('discount', e.target.value)} />
            <TextField size="small" fullWidth label="Free Gifts" value={f.freeGifts} onChange={(e) => upd('freeGifts', e.target.value)} />
          </Stack>
          <TextField size="small" fullWidth label="Eligible Customers" value={f.eligibleCustomers} onChange={(e) => upd('eligibleCustomers', e.target.value)} />
          {/* เลือกได้หลายโครงการ — ต้องมี checkbox ให้เห็นชัดว่าคลิกติดแล้ว
              (ของเดิมคลิกแล้วเมนูไม่ปิดและไม่มีอะไรเปลี่ยน คนใช้เลยนึกว่าเลือกไม่ได้) */}
          <TextField select size="small" fullWidth label="Applicable Projects"
            InputLabelProps={{ shrink: true }}
            helperText={f.projectIds.length
              ? 'Only these projects can use this promotion.'
              : 'Nothing selected = the promotion applies to every project.'}
            SelectProps={{
              multiple: true,
              displayEmpty: true,
              MenuProps: { PaperProps: { sx: { maxHeight: 320 } } },
              renderValue: (s: any) => {
                const ids = s as string[];
                if (!ids.length) return <Box component="span" sx={{ color: 'text.secondary' }}>All projects</Box>;
                return ids.length === 1
                  ? (projects.find((p) => p.id === ids[0])?.name ?? ids[0])
                  : `${ids.length} projects selected`;
              },
            }}
            value={f.projectIds} onChange={(e) => upd('projectIds', e.target.value as unknown as string[])}>
            {projects.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                <Checkbox size="small" sx={{ p: 0.5, mr: 1 }} checked={f.projectIds.includes(p.id)} />
                <ListItemText primary={p.name} />
              </MenuItem>
            ))}
          </TextField>
          {f.projectIds.length > 0 && (
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: -1 }}>
              {f.projectIds.map((id) => (
                <Chip key={id} size="small" color="primary" variant="outlined"
                  label={projects.find((p) => p.id === id)?.name ?? id}
                  onDelete={() => upd('projectIds', f.projectIds.filter((x) => x !== id))} />
              ))}
            </Stack>
          )}
          <Divider><Typography variant="caption" color="text.secondary">💵 Cash Bonus</Typography></Divider>
          <FormControlLabel
            control={<Switch size="small" checked={f.cashBonusEnabled} onChange={(e) => upd('cashBonusEnabled', e.target.checked)} />}
            label="Enable Cash Bonus" />
          {f.cashBonusEnabled && (
            <Stack spacing={2} sx={{ pl: 1, borderLeft: '3px solid', borderColor: 'success.light' }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField size="small" fullWidth type="number" label="Cash Bonus Amount" required inputProps={{ min: 0 }} value={f.cashBonusAmount}
                  onChange={(e) => upd('cashBonusAmount', e.target.value)}
                  error={f.cashBonusAmount === '' || isNaN(Number(f.cashBonusAmount)) || Number(f.cashBonusAmount) < 0}
                  helperText={f.cashBonusAmount === '' ? 'Enter the cash bonus amount' : Number(f.cashBonusAmount) < 0 ? 'The amount can\'t be negative' : undefined} />
                <TextField size="small" sx={{ width: { sm: 130 } }} label="Currency" required value={f.cashBonusCurrency}
                  onChange={(e) => upd('cashBonusCurrency', e.target.value)} error={!f.cashBonusCurrency.trim()} />
              </Stack>
              <TextField size="small" fullWidth multiline minRows={2} label="Payment Condition"
                value={f.cashBonusCondition} onChange={(e) => upd('cashBonusCondition', e.target.value)}
                placeholder="e.g. Paid after contract signing" />
              <TextField size="small" fullWidth multiline minRows={2} label="Cash Bonus Description"
                value={f.cashBonusDescription} onChange={(e) => upd('cashBonusDescription', e.target.value)} />
              <TextField size="small" fullWidth label="Applicable Unit(s)" value={f.cashBonusUnits}
                onChange={(e) => upd('cashBonusUnits', e.target.value)} placeholder="e.g. A-1201, A-1202 or unit type" />
              <TextField size="small" fullWidth label="Applicable Customer Type" value={f.cashBonusCustomerType}
                onChange={(e) => upd('cashBonusCustomerType', e.target.value)} placeholder="e.g. Thai Ownership" />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField size="small" fullWidth type="date" label="Valid From" InputLabelProps={{ shrink: true }}
                  value={f.cashBonusValidFrom} onChange={(e) => upd('cashBonusValidFrom', e.target.value)} />
                <TextField size="small" fullWidth type="date" label="Valid Until" InputLabelProps={{ shrink: true }}
                  value={f.cashBonusValidUntil} onChange={(e) => upd('cashBonusValidUntil', e.target.value)}
                  error={!!f.cashBonusValidFrom && !!f.cashBonusValidUntil && f.cashBonusValidUntil < f.cashBonusValidFrom}
                  helperText={!!f.cashBonusValidFrom && !!f.cashBonusValidUntil && f.cashBonusValidUntil < f.cashBonusValidFrom ? 'Valid Until must be after Valid From' : undefined} />
              </Stack>
              <TextField size="small" fullWidth multiline minRows={2} label="Notes"
                value={f.cashBonusNotes} onChange={(e) => upd('cashBonusNotes', e.target.value)} />
            </Stack>
          )}

          <Divider><Typography variant="caption" color="text.secondary">Sales & Marketing Details</Typography></Divider>
          {EXTRA_FIELDS.map((fld) => (
            <TextField key={fld.key} size="small" fullWidth multiline minRows={2} label={fld.label}
              value={(f as any)[fld.key] ?? ''} onChange={(e) => upd(fld.key, e.target.value)} />
          ))}
          <TextField size="small" fullWidth multiline minRows={2} label="Terms & Conditions" value={f.terms} onChange={(e) => upd('terms', e.target.value)} />
          <TextField size="small" fullWidth multiline minRows={2} label="Disclaimer" value={f.disclaimer} onChange={(e) => upd('disclaimer', e.target.value)}
            placeholder="Legal disclaimer shown with this promotion" />

          <Divider><Typography variant="caption" color="text.secondary">Documents — e.g. the signed copy of the promotion</Typography></Divider>
          <Stack spacing={1}>
            <Button size="small" variant="outlined" component="label" startIcon={<AttachFileIcon />} disabled={busy} sx={{ alignSelf: 'flex-start' }}>
              Attach files
              <input type="file" multiple hidden
                accept=".pdf,.doc,.docx,.xls,.xlsx,image/*" onChange={onAttach} />
            </Button>
            {f.attachments.length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {f.attachments.map((a, i) => (
                  <Chip key={i} size="small" icon={<AttachFileIcon />}
                    label={`${a.name || `file ${i + 1}`}${a.size ? ` · ${fmtSize(a.size)}` : ''}`}
                    onDelete={() => upd('attachments', f.attachments.filter((_, x) => x !== i))} />
                ))}
              </Stack>
            )}
            <Typography variant="caption" color="text.secondary">
              PDF, Word, Excel or images — up to 25 MB per file. Only signed-in users can open them.
            </Typography>
          </Stack>

          <Divider><Typography variant="caption" color="text.secondary">Audience & Display</Typography></Divider>
          <Stack direction="row" spacing={1} alignItems="center">
            <ToggleButtonGroup size="small" exclusive value={f.audienceType} onChange={(_, v) => v && upd('audienceType', v)}>
              <ToggleButton value="all">All Users</ToggleButton>
              <ToggleButton value="role">By Role</ToggleButton>
            </ToggleButtonGroup>
            <TextField select size="small" label="Priority" value={f.priority} onChange={(e) => upd('priority', e.target.value)} sx={{ minWidth: 130 }}>
              {['normal', 'important', 'urgent'].map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          </Stack>
          {f.audienceType === 'role' && (
            <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
              {['sales', 'closer', 'agency_support', 'agency_support_manager', 'businessman', 'marketing', 'manager'].map((r) => (
                <Chip key={r} size="small" label={r.replace(/_/g, ' ')}
                  variant={f.audienceRoles.includes(r) ? 'filled' : 'outlined'}
                  color={f.audienceRoles.includes(r) ? 'primary' : 'default'}
                  onClick={() => upd('audienceRoles', f.audienceRoles.includes(r) ? f.audienceRoles.filter((x) => x !== r) : [...f.audienceRoles, r])} />
              ))}
            </Stack>
          )}
          <Stack direction="row" spacing={1} alignItems="center">
            <Button size="small" variant="outlined" component="label" disabled={busy}>
              Cover image
              <input type="file" accept="image/*" hidden onChange={onCover} />
            </Button>
            {f.coverImage && <Chip size="small" label="cover set" onDelete={() => upd('coverImage', '')} />}
            <FormControlLabel control={<Switch size="small" checked={f.isPinned} onChange={(e) => upd('isPinned', e.target.checked)} />} label="Pin" />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        {editing ? (
          <Button variant="contained" onClick={() => submit(false)} disabled={!valid || busy}>Save Changes</Button>
        ) : (
          <>
            <Button onClick={() => submit(false)} disabled={!valid || busy}>Save Draft</Button>
            <Button variant="contained" onClick={() => submit(true)} disabled={!valid || busy}>
              {f.publishAt ? 'Save & Schedule' : 'Publish Now'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
