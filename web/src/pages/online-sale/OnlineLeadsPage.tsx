import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, MenuItem, Paper, Stack,
  Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import { api, errMsg } from '../../api/client';
import { formatDateTime } from '../../utils/format';
import { ORIGINS, ORIGIN_LABEL, OriginKey } from '../../utils/origin';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { TableSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import ContactLogDialog from '../../components/ContactLogDialog';
import { toast } from '../../components/toast';
import { PageHistoryButton } from '../../components/ActivityHistoryDrawer';

/**
 * Online Sale → Online Leads (owner, 2026-11-27). Every online lead — Zoho, Facebook / Instagram
 * Lead Ads, WhatsApp — in one queue: who still has no seller, mine, due today, overdue. Assign
 * many at once (the seller is told on LINE), record a contact, open the customer.
 */
type View = 'unassigned' | 'mine' | 'due' | 'overdue' | 'all';
const VIEWS: { key: View; label: string }[] = [
  { key: 'unassigned', label: 'No seller yet' }, { key: 'mine', label: 'Mine' }, { key: 'due', label: 'Due' },
  { key: 'overdue', label: 'Overdue' }, { key: 'all', label: 'All online leads' },
];
interface Item {
  id: string; name: string; phone: string | null; mobile: string | null; email: string | null; source: string | null;
  origin: OriginKey; status: string; createdAt: string; originalCreatedAt: string | null; responseDueAt: string | null;
  firstContactedAt: string | null; lastContactedAt: string | null; nextFollowUpAt: string | null; interestedIn: string | null;
  owners: { id: string; name: string | null }[]; late: boolean;
}
interface Queue { view: View; page: number; pageSize: number; total: number; counts: Record<View, number>; items: Item[] }
interface Seller { id: string; name: string; position: string; canBeTold: boolean }
const POSITION_LABEL: Record<string, string> = { sales: 'Sales', closer: 'Closer', online_sale: 'Online Sale' };

/** The first-answer state of a lead, as a chip. */
function AnswerChip({ it }: { it: Item }) {
  if (it.firstContactedAt) return <Chip size="small" color="success" variant="outlined" label={`Answered ${formatDateTime(it.firstContactedAt)}`} />;
  if (!it.responseDueAt) return <Typography variant="caption" color="text.secondary">—</Typography>;
  return it.late
    ? <Chip size="small" color="error" label={`Late — due ${formatDateTime(it.responseDueAt)}`} />
    : <Chip size="small" color="warning" variant="outlined" label={`Answer by ${formatDateTime(it.responseDueAt)}`} />;
}

export default function OnlineLeadsPage() {
  const [sp, setSp] = useSearchParams();
  const view = (VIEWS.some((v) => v.key === sp.get('view')) ? sp.get('view') : 'unassigned') as View;
  const origin = sp.get('origin') ?? '';
  const [search, setSearch] = useState(sp.get('search') ?? '');
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const [data, setData] = useState<Queue | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [assignOpen, setAssignOpen] = useState(false);
  const [sellerId, setSellerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [contactFor, setContactFor] = useState<Item | null>(null);

  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setSp(n, { replace: true }); };

  const load = useCallback(() => {
    setError(''); setData(null);
    const params: Record<string, string> = { view, page: String(page) };
    if (origin) params.origin = origin;
    if (sp.get('search')) params.search = sp.get('search')!;
    api.get<Queue>('/online-sale/queue', { params }).then((r) => { setData(r.data); setPicked(new Set()); }).catch((e) => setError(errMsg(e)));
  }, [view, page, origin, sp]);
  useEffect(load, [load]);
  useEffect(() => { const t = setTimeout(() => { if ((sp.get('search') ?? '') !== search.trim()) set('search', search.trim()); }, 400); return () => clearTimeout(t); }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.get<Seller[]>('/online-sale/sellers').then((r) => setSellers(r.data ?? [])).catch(() => setSellers([])); }, []);

  const items = data?.items ?? [];
  const allPicked = items.length > 0 && items.every((i) => picked.has(i.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const origins = useMemo(() => new Set(origin.split(',').filter(Boolean)), [origin]);
  const toggleOrigin = (k: string) => { const n = new Set(origins); if (n.has(k)) n.delete(k); else n.add(k); set('origin', [...n].join(',')); };

  const assign = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ assigned: number; unchanged: number; seller: { name: string }; told: boolean }>('/online-sale/assign', { leadIds: [...picked], employeeId: sellerId });
      toast.success(`${r.data.assigned} assigned to ${r.data.seller.name}${r.data.told ? ' — they were told' : ''}${r.data.unchanged ? ` (${r.data.unchanged} already theirs)` : ''}`);
      setAssignOpen(false); setSellerId(''); load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={0.5}>
        <SupportAgentRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Online Leads</Typography>
        <Box sx={{ flex: 1 }} />
        <PageHistoryButton />
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="80ch">
        Every online lead from Zoho, Facebook and Instagram Lead Ads and WhatsApp. A new lead is answered within 1 hour
        (09:00–18:00); its seller is reminded when the hour comes, and managers are told an hour later.
      </Typography>

      <Tabs value={view} onChange={(_, v) => set('view', v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 1.5 }}>
        {VIEWS.map((v) => (
          <Tab key={v.key} value={v.key} label={`${v.label}${data ? ` (${(data.counts[v.key] ?? 0).toLocaleString('en-US')})` : ''}`} sx={{ textTransform: 'none', fontWeight: 700 }} />
        ))}
      </Tabs>

      <Stack direction={{ xs: 'column', md: 'row' }} gap={1} mb={1.5} alignItems={{ md: 'center' }}>
        <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone, email or source"
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }} sx={{ minWidth: 280 }} />
        <Stack direction="row" gap={0.5} flexWrap="wrap">
          {ORIGINS.filter((o) => !['venio', 'excel', 'mango', 'created'].includes(o.key)).map((o) => (
            <Chip key={o.key} label={o.label} size="small" clickable color={origins.has(o.key) ? 'primary' : 'default'} onClick={() => toggleOrigin(o.key)} />
          ))}
        </Stack>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" disabled={!picked.size} onClick={() => setAssignOpen(true)}>
          Assign{picked.size ? ` ${picked.size}` : ''} to…
        </Button>
      </Stack>

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {error ? <Box p={2}><LoadError what="the online leads" error={error} onRetry={load} /></Box> : (
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell padding="checkbox">
                  <Checkbox size="small" checked={allPicked} indeterminate={picked.size > 0 && !allPicked}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((i) => i.id)))} inputProps={{ 'aria-label': 'Select all on this page' }} />
                </TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Came from</TableCell>
                <TableCell>Arrived</TableCell>
                <TableCell>First answer</TableCell>
                <TableCell>Seller</TableCell>
                <TableCell>Next follow-up</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {!data && <TableSkeleton cols={8} />}
              {items.map((it) => (
                <TableRow key={it.id} hover selected={picked.has(it.id)}>
                  <TableCell padding="checkbox"><Checkbox size="small" checked={picked.has(it.id)} onChange={() => toggle(it.id)} inputProps={{ 'aria-label': `Select ${it.name}` }} /></TableCell>
                  <TableCell sx={{ minWidth: 200 }}>
                    <Typography component={RouterLink} to={`/customers/${it.id}`} variant="body2" fontWeight={700} sx={{ color: 'inherit', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{it.name}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {[it.phone || it.mobile, it.email].filter(Boolean).join(' · ') || 'No phone or email'}
                    </Typography>
                    {it.interestedIn && <Typography variant="caption" color="text.secondary" display="block">Interested in {it.interestedIn}</Typography>}
                  </TableCell>
                  <TableCell>
                    <Chip size="small" label={ORIGIN_LABEL[it.origin]} />
                    {it.source && <Typography variant="caption" color="text.secondary" display="block" sx={{ maxWidth: 220 }} noWrap title={it.source}>{it.source}</Typography>}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(it.originalCreatedAt ?? it.createdAt)}</TableCell>
                  <TableCell><AnswerChip it={it} /></TableCell>
                  <TableCell>
                    {it.owners.length
                      ? <Stack gap={0.5}>{it.owners.map((o) => <StaffName key={o.id} employeeId={o.id} name={o.name ?? "—"} size={22} />)}</Stack>
                      : <Chip size="small" variant="outlined" color="warning" label="No seller yet" />}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{it.nextFollowUpAt ? formatDateTime(it.nextFollowUpAt) : '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title="Record that you contacted this customer"><Button size="small" onClick={() => setContactFor(it)}>Contacted</Button></Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {data && !items.length && (
                <TableRow><TableCell colSpan={8} sx={{ p: 0 }}>
                  <EmptyState title="Nothing here" message={view === 'unassigned' ? 'Every online lead has a seller.' : 'No online lead matches this view.'} />
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </Paper>
      {data && data.total > data.pageSize && (
        <Stack direction="row" gap={1} alignItems="center" justifyContent="flex-end" mt={1}>
          <Typography variant="caption" color="text.secondary">Page {page} of {pages} · {data.total.toLocaleString('en-US')} leads</Typography>
          <Button size="small" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>Previous</Button>
          <Button size="small" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>Next</Button>
        </Stack>
      )}

      <Dialog open={assignOpen} onClose={busy ? undefined : () => setAssignOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Assign {picked.size} online {picked.size === 1 ? 'lead' : 'leads'}</DialogTitle>
        <DialogContent>
          <TextField select fullWidth size="small" label="Seller" value={sellerId} onChange={(e) => setSellerId(e.target.value)} sx={{ mt: 1 }}>
            {sellers.map((s) => (
              <MenuItem key={s.id} value={s.id}>{s.name} · {POSITION_LABEL[s.position] ?? s.position}{s.canBeTold ? '' : ' (no login — will not be told)'}</MenuItem>
            ))}
          </TextField>
          <Alert severity="info" sx={{ mt: 1.5 }}>
            The seller gets one message listing these leads (LINE or in-app, as they chose). Each lead is answered within 1 hour.
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={assign} disabled={busy || !sellerId}>Assign</Button>
        </DialogActions>
      </Dialog>

      <ContactLogDialog open={!!contactFor} leadId={contactFor?.id ?? null} leadName={contactFor?.name} onClose={() => setContactFor(null)} onSaved={load} />
    </Box>
  );
}
