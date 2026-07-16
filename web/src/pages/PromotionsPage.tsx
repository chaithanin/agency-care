import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Paper, Stack, Typography, Button, Chip, TextField, MenuItem, Dialog, DialogTitle,
  DialogContent, DialogActions, Alert, LinearProgress, IconButton, Grid, Divider,
  ToggleButton, ToggleButtonGroup, Switch, FormControlLabel, useMediaQuery,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import CampaignIcon from '@mui/icons-material/Campaign';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';

interface Promo {
  id: string; title: string; promoCode?: string | null; category: string;
  description?: string | null; coverImage?: string | null; linkUrl?: string | null;
  attachments?: { url: string; name?: string }[];
  projectIds: string[]; discount?: string | null; freeGifts?: string | null;
  eligibleCustomers?: string | null; terms?: string | null;
  startDate: string; endDate: string; status: string; priority: string;
  isPinned: boolean; daysLeft: number; isRead?: boolean;
  projects?: { id: string; name: string }[]; authorName?: string;
}

const CAT_LABEL: Record<string, string> = {
  project: 'Project Promotion', sales: 'Sales Promotion', campaign: 'Campaign',
  discount: 'Discount', free_gift: 'Free Gift', cashback: 'Cashback',
  bank: 'Bank Campaign', commission: 'Commission Campaign',
  limited_time: 'Limited Time Offer', other: 'Other',
};
const STATUS_META: Record<string, { label: string; color: any }> = {
  draft: { label: 'Draft', color: 'default' },
  scheduled: { label: 'Upcoming', color: 'info' },
  active: { label: 'Active', color: 'success' },
  expired: { label: 'Expired', color: 'error' },
  cancelled: { label: 'Cancelled', color: 'default' },
};
const PRIORITY_COLOR: Record<string, string> = { normal: '#0369A1', important: '#F59E0B', urgent: '#EF4444' };

const fmt = (d?: string) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';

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
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<Promo | null>(null);

  const status = sp.get('status') ?? '';
  const category = sp.get('category') ?? '';
  const search = sp.get('search') ?? '';
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    v ? n.set(k, v) : n.delete(k);
    setSp(n, { replace: true });
  };

  const load = useCallback(() => {
    setLoading(true);
    const params: Record<string, string> = {};
    if (status) params.status = status;
    if (category) params.category = category;
    if (search) params.search = search;
    api.get<Promo[]>('/promotions', { params })
      .then((r) => setRows(r.data ?? [])).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
    api.get('/promotions/dashboard').then((r) => setDash(r.data)).catch(() => {});
  }, [status, category, search]);
  useEffect(() => { load(); }, [load]);

  // เปิดจากลิงก์ในแจ้งเตือน (/promotions?id=...)
  const openId = sp.get('id');
  useEffect(() => {
    if (!openId) return;
    api.get<Promo>(`/promotions/${openId}`).then((r) => setDetail(r.data)).catch(() => {});
  }, [openId]);

  const publish = async (id: string) => {
    try { await api.post(`/promotions/${id}/publish`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  const Kpi = ({ label, value, color }: { label: string; value: number; color: string }) => (
    <Paper sx={{ p: 1.5, flex: '1 1 140px', minWidth: 120, cursor: 'pointer' }}
      onClick={() => setParam('status', label === 'Ending Soon' ? 'active' : label.toLowerCase() === 'upcoming' ? 'scheduled' : label.toLowerCase())}>
      <Typography variant="h5" fontWeight={800} color={color}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Paper>
  );

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <CampaignIcon color="primary" />
          <Typography variant="h5" fontWeight={800}>Promotion</Typography>
        </Stack>
        {canAuthor && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New Promotion</Button>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Dashboard widget */}
      {dash && (
        <Stack direction="row" spacing={1.5} mb={2} flexWrap="wrap" useFlexGap>
          <Kpi label="Active" value={dash.active} color="success.main" />
          <Kpi label="Ending Soon" value={dash.endingSoon} color="warning.main" />
          <Kpi label="Upcoming" value={dash.upcoming} color="info.main" />
          <Kpi label="Expired" value={dash.expired} color="error.main" />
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
        </Stack>
      </Paper>

      {loading ? <LinearProgress /> : rows.length === 0 ? (
        <Paper sx={{ p: 5, textAlign: 'center' }}>
          <Typography color="text.secondary">No promotions yet.</Typography>
        </Paper>
      ) : (
        <Grid container spacing={2}>
          {rows.map((p) => {
            const st = STATUS_META[p.status] ?? STATUS_META.draft;
            const endingSoon = p.status === 'active' && p.daysLeft <= 7;
            return (
              <Grid item xs={12} md={6} key={p.id}>
                <Paper
                  onClick={() => api.get<Promo>(`/promotions/${p.id}`).then((r) => setDetail(r.data)).catch((e) => setErr(errMsg(e)))}
                  sx={{
                    overflow: 'hidden', cursor: 'pointer', height: '100%',
                    borderLeft: 4, borderLeftColor: PRIORITY_COLOR[p.priority] ?? 'primary.main',
                    '&:hover': { boxShadow: 4 },
                  }}>
                  {p.coverImage && (
                    <Box component="img" src={p.coverImage} alt=""
                      sx={{ width: '100%', height: isMobile ? 120 : 150, objectFit: 'cover', display: 'block' }} />
                  )}
                  <Box sx={{ p: 1.5 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Typography variant="subtitle1" fontWeight={700}>
                        {p.isPinned ? '📌 ' : ''}{p.title}
                      </Typography>
                      <Chip size="small" color={st.color} label={st.label} />
                    </Stack>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                      <Chip size="small" variant="outlined" label={CAT_LABEL[p.category] ?? p.category} />
                      {p.discount && <Chip size="small" color="success" label={p.discount} />}
                      {p.promoCode && <Chip size="small" variant="outlined" label={`🎫 ${p.promoCode}`} />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.7 }}>
                      📅 {fmt(p.startDate)} – {fmt(p.endDate)}
                    </Typography>
                    {/* เตือนสายตาเฉพาะที่ใกล้หมดจริง — ไม่ขึ้นกับของที่หมดไปแล้ว */}
                    {endingSoon && (
                      <Chip size="small" color="warning" sx={{ mt: 0.5 }}
                        label={p.daysLeft === 0 ? 'Last day' : `${p.daysLeft} day(s) left`} />
                    )}
                    {p.status === 'draft' && canAuthor && (
                      <Button size="small" variant="contained" sx={{ mt: 1 }}
                        onClick={(e) => { e.stopPropagation(); publish(p.id); }}>Publish</Button>
                    )}
                  </Box>
                </Paper>
              </Grid>
            );
          })}
        </Grid>
      )}

      <PromoDetail promo={detail} onClose={() => { setDetail(null); if (openId) setParam('id', ''); }} />
      {canAuthor && <CreatePromoDialog open={createOpen} onClose={() => setCreateOpen(false)} onSaved={load} />}
    </Box>
  );
}

function PromoDetail({ promo, onClose }: { promo: Promo | null; onClose: () => void }) {
  if (!promo) return null;
  const st = STATUS_META[promo.status] ?? STATUS_META.draft;
  const Block = ({ label, value }: { label: string; value?: any }) =>
    value ? (
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
      </Box>
    ) : null;

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Box>
          <Typography fontWeight={700}>{promo.title}</Typography>
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
            <Chip size="small" color={st.color} label={st.label} />
            <Chip size="small" variant="outlined" label={CAT_LABEL[promo.category] ?? promo.category} />
          </Stack>
        </Box>
        <IconButton size="small" onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {promo.coverImage && (
          <Box component="img" src={promo.coverImage} alt=""
            sx={{ width: '100%', borderRadius: 1, mb: 2, display: 'block' }} />
        )}
        <Block label="Promotion Period" value={`${fmt(promo.startDate)} – ${fmt(promo.endDate)}`} />
        <Block label="Description" value={promo.description} />
        <Block label="Discount" value={promo.discount} />
        <Block label="Free Gifts" value={promo.freeGifts} />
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
        <Block label="Terms & Conditions" value={promo.terms} />
        {(promo.attachments ?? []).length > 0 && (
          <>
            <Divider sx={{ my: 1.5 }}><Typography variant="caption" color="text.secondary">Attachments</Typography></Divider>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {promo.attachments!.map((a, i) => (
                <Chip key={i} size="small" icon={<AttachFileIcon />} label={a.name || `file ${i + 1}`}
                  component="a" href={a.url} target="_blank" clickable />
              ))}
            </Stack>
          </>
        )}
        {promo.linkUrl && (
          <Button size="small" sx={{ mt: 1.5 }} startIcon={<OpenInNewIcon />}
            component="a" href={promo.linkUrl} target="_blank">Open link</Button>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function CreatePromoDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    title: '', promoCode: '', category: 'campaign', description: '',
    discount: '', freeGifts: '', eligibleCustomers: '', terms: '',
    startDate: '', endDate: '', publishAt: '',
    priority: 'normal', isPinned: false, coverImage: '',
    audienceType: 'all' as 'all' | 'role', audienceRoles: [] as string[],
    projectIds: [] as string[],
  });
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (open) api.get('/projects').then((r) => setProjects(r.data ?? [])).catch(() => {});
  }, [open]);

  const submit = async (publishNow: boolean) => {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<{ id: string }>('/promotions', {
        ...f,
        promoCode: f.promoCode || undefined,
        publishAt: f.publishAt || undefined,
        audienceRoles: f.audienceType === 'role' ? f.audienceRoles : [],
      });
      // ตั้งเวลาไว้ → ปล่อยให้ scheduler เผยแพร่ ไม่ยิงทันที
      if (publishNow && !f.publishAt) await api.post(`/promotions/${data.id}/publish`);
      onSaved(); onClose();
      setF({ ...f, title: '', promoCode: '', description: '', discount: '', freeGifts: '', eligibleCustomers: '', terms: '', startDate: '', endDate: '', publishAt: '', coverImage: '' });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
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

  const valid = f.title.trim() && f.startDate && f.endDate;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New Promotion</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth label="Promotion Title *" value={f.title} onChange={(e) => upd('title', e.target.value)} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth label="Promotion Code" value={f.promoCode} onChange={(e) => upd('promoCode', e.target.value)} />
            <TextField select size="small" fullWidth label="Category" value={f.category} onChange={(e) => upd('category', e.target.value)}>
              {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" fullWidth multiline minRows={3} label="Description" value={f.description} onChange={(e) => upd('description', e.target.value)} />

          <Divider><Typography variant="caption" color="text.secondary">Promotion Period — when it can actually be used</Typography></Divider>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth type="date" label="Start Date *" value={f.startDate}
              onChange={(e) => upd('startDate', e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" fullWidth type="date" label="End Date *" value={f.endDate}
              onChange={(e) => upd('endDate', e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
          <TextField size="small" fullWidth type="datetime-local" label="Publish at (optional — announce it early)"
            value={f.publishAt} onChange={(e) => upd('publishAt', e.target.value)} InputLabelProps={{ shrink: true }} />

          <Divider><Typography variant="caption" color="text.secondary">Offer</Typography></Divider>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth label="Discount (e.g. 10% / 50,000 THB)" value={f.discount} onChange={(e) => upd('discount', e.target.value)} />
            <TextField size="small" fullWidth label="Free Gifts" value={f.freeGifts} onChange={(e) => upd('freeGifts', e.target.value)} />
          </Stack>
          <TextField size="small" fullWidth label="Eligible Customers" value={f.eligibleCustomers} onChange={(e) => upd('eligibleCustomers', e.target.value)} />
          <TextField select size="small" fullWidth label="Applicable Projects (leave empty = all)"
            SelectProps={{ multiple: true, renderValue: (s: any) => (s as string[]).map((id) => projects.find((p) => p.id === id)?.name ?? id).join(', ') }}
            value={f.projectIds} onChange={(e) => upd('projectIds', e.target.value as unknown as string[])}>
            {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField size="small" fullWidth multiline minRows={2} label="Terms & Conditions" value={f.terms} onChange={(e) => upd('terms', e.target.value)} />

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
              {['sales', 'closer', 'agency_support', 'agency_support_manager', 'marketing', 'manager'].map((r) => (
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
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => submit(false)} disabled={!valid || busy}>Save Draft</Button>
        <Button variant="contained" onClick={() => submit(true)} disabled={!valid || busy}>
          {f.publishAt ? 'Save & Schedule' : 'Publish Now'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
