import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Chip, CircularProgress, Drawer, Grid, IconButton, Link, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { usePageState } from '../hooks/usePageState';
import { formatDate, formatDateTime } from '../utils/format';

/**
 * Marketing Center → Meta Campaigns (2026-11-26, Meta Ads Management Center phase 1).
 *
 * Campaigns, ad sets and ads as Meta has them, beside what they spent in the chosen window. Read
 * only: nothing on this page changes anything at Meta. Figures are Meta's own; CRM-confirmed
 * results (viewings, bookings) arrive with Lead Ads in phase 2.
 */
type Group = 'active' | 'paused' | 'ended';
interface Sums { spend: number; impressions: number; clicks: number; linkClicks: number; results: number; leads: number; costPerLead: number | null }
interface CampaignRow extends Sums {
  metaId: string; name: string; account: string; objective: string | null; effectiveStatus: string | null; group: Group;
  currency: string; dailyBudget: number | null; lifetimeBudget: number | null; startTime: string | null; stopTime: string | null;
  createdTime: string | null; adsets: number; ads: number; inAgencyCare?: number;
}
interface ListResult {
  days: number; since: string; through: string; lastSyncedAt: string | null; accounts: string[];
  totals: (Sums & { account: string; campaigns: number; active: number; currency: string })[];
  campaigns: CampaignRow[];
}
interface Ad extends Sums { metaId: string; name: string; effectiveStatus: string | null; group: Group; creative: { title: string | null; body: string | null; thumbnailUrl: string | null } | null }
interface Detail {
  days: number;
  campaign: CampaignRow & { syncedAt: string };
  adsets: { metaId: string; name: string; effectiveStatus: string | null; group: Group; optimization: string | null; dailyBudget: number | null; lifetimeBudget: number | null; spend: number; leads: number; costPerLead: number | null; ads: Ad[] }[];
  unplacedAds: Ad[];
}

const GROUP_COLOR: Record<Group, 'success' | 'warning' | 'default'> = { active: 'success', paused: 'warning', ended: 'default' };
const money = (v: number | null | undefined, cur = 'THB') => (v == null ? '—' : `${cur === 'THB' ? '฿' : `${cur} `}${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
const num = (v: number) => v.toLocaleString('en-US');
const words = (s: string | null) => (s ? s.replace(/^OUTCOME_/, '').replace(/_/g, ' ').toLowerCase() : '—');
const budget = (r: { dailyBudget: number | null; lifetimeBudget: number | null }, cur: string) =>
  r.dailyBudget != null ? `${money(r.dailyBudget, cur)} / day` : r.lifetimeBudget != null ? `${money(r.lifetimeBudget, cur)} total` : 'set on ad sets';

function DeliveryChip({ group, raw }: { group: Group; raw: string | null }) {
  return <Chip size="small" variant="outlined" color={GROUP_COLOR[group]} label={raw ? words(raw) : group} />;
}

function AdLine({ a, cur }: { a: Ad; cur: string }) {
  return (
    <Stack direction="row" gap={1.5} alignItems="flex-start" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      {a.creative?.thumbnailUrl
        ? <Box component="img" src={a.creative.thumbnailUrl} alt="" sx={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 1, flexShrink: 0 }} />
        : <Box sx={{ width: 48, height: 48, borderRadius: 1, bgcolor: 'action.hover', flexShrink: 0 }} />}
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <Typography variant="body2" fontWeight={600} sx={{ wordBreak: 'break-word' }}>{a.name}</Typography>
          <DeliveryChip group={a.group} raw={a.effectiveStatus} />
        </Stack>
        {a.creative?.title && <Typography variant="caption" color="text.secondary" display="block" sx={{ wordBreak: 'break-word' }}>{a.creative.title}</Typography>}
        <Typography variant="caption" color="text.secondary">
          {money(a.spend, cur)} · {num(a.leads)} leads · cost per lead {money(a.costPerLead, cur)} · {num(a.clicks)} clicks
        </Typography>
      </Box>
    </Stack>
  );
}

function CampaignDrawer({ metaId, days, onClose }: { metaId: string | null; days: number; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!metaId) return;
    setD(null); setErr('');
    api.get<Detail>(`/marketing-center/campaigns/${metaId}`, { params: { days } }).then((r) => setD(r.data)).catch((e) => setErr(errMsg(e)));
  }, [metaId, days]);
  const cur = d?.campaign.currency ?? 'THB';
  return (
    <Drawer anchor="right" open={!!metaId} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 560 } } }}>
      <Box sx={{ p: 2 }}>
        <Stack direction="row" alignItems="flex-start" gap={1} mb={1}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h6" fontWeight={700} sx={{ wordBreak: 'break-word' }}>{d?.campaign.name ?? 'Campaign'}</Typography>
            {d && <Typography variant="caption" color="text.secondary">{d.campaign.account} · {words(d.campaign.objective)} · last {d.days} days</Typography>}
          </Box>
          <IconButton onClick={onClose} aria-label="Close"><CloseRoundedIcon /></IconButton>
        </Stack>
        {err && <Alert severity="error">{err}</Alert>}
        {!d && !err && <CircularProgress size={24} />}
        {d && (
          <>
            <Stack direction="row" gap={1} flexWrap="wrap" mb={2}>
              <DeliveryChip group={d.campaign.group} raw={d.campaign.effectiveStatus} />
              <Chip size="small" variant="outlined" label={budget(d.campaign, cur)} />
              <Chip size="small" variant="outlined" label={`${money(d.campaign.spend, cur)} spent`} />
              <Chip size="small" variant="outlined" label={`${num(d.campaign.leads)} leads`} />
              <Chip size="small" variant="outlined" label={`cost per lead ${money(d.campaign.costPerLead, cur)}`} />
            </Stack>
            {d.adsets.map((s) => (
              <Paper key={s.metaId} variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
                <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                  <Typography fontWeight={700} sx={{ wordBreak: 'break-word' }}>{s.name}</Typography>
                  <DeliveryChip group={s.group} raw={s.effectiveStatus} />
                </Stack>
                <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
                  Ad set · optimised for {words(s.optimization)} · {budget(s, cur)} · {money(s.spend, cur)} · {num(s.leads)} leads
                </Typography>
                {s.ads.map((a) => <AdLine key={a.metaId} a={a} cur={cur} />)}
                {!s.ads.length && <Typography variant="caption" color="text.secondary">No ads.</Typography>}
              </Paper>
            ))}
            {!!d.unplacedAds.length && (
              <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
                <Typography fontWeight={700}>Ads whose ad set is no longer at Meta</Typography>
                {d.unplacedAds.map((a) => <AdLine key={a.metaId} a={a} cur={cur} />)}
              </Paper>
            )}
            <Typography variant="caption" color="text.secondary">Read from Meta {formatDateTime(d.campaign.syncedAt)}. Nothing here changes the campaign.</Typography>
          </>
        )}
      </Box>
    </Drawer>
  );
}

export default function MetaCampaignsPage() {
  const [days, setDays] = usePageState('metaCampaigns.days', 30, { url: 'days' });
  const [account, setAccount] = usePageState('metaCampaigns.account', '', { url: 'account' });
  const [status, setStatus] = usePageState<'all' | Group>('metaCampaigns.status', 'active', { url: 'status' });
  const [q, setQ] = usePageState('metaCampaigns.q', '', { url: 'q' });
  const [data, setData] = useState<ListResult | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<ListResult>('/marketing-center/campaigns', { params: { days, account: account || undefined, status } })
      .then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [days, account, status]);
  useEffect(load, [load]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.campaigns ?? []).filter((c) => !t || c.name.toLowerCase().includes(t));
  }, [data, q]);

  return (
    <Box>
      <Typography variant="h5" fontWeight={700}>Meta Campaigns</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Campaigns, ad sets and ads as Meta has them, with what they spent. Read only. “Leads (Meta)” is Meta’s own count; “In Agency Care” is the Lead Ads leads that reached Online Lead.
      </Typography>

      {error && <LoadError what="the campaigns" error={error} onRetry={load} />}
      {!data && !error && <CircularProgress size={24} />}
      {data && !data.lastSyncedAt && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Nothing has been read from Meta yet. An administrator saves the token on{' '}
          <Link component={RouterLink} to="/settings/integrations/meta">Settings → Meta</Link>; campaigns then arrive with the next sync (08:00, 12:00 and 15:00).
        </Alert>
      )}

      {data && (
        <>
          <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} mb={2} alignItems={{ md: 'center' }} flexWrap="wrap">
            <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)}>
              {[7, 14, 30, 90].map((d) => <ToggleButton key={d} value={d}>{d} days</ToggleButton>)}
            </ToggleButtonGroup>
            <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v) => v && setStatus(v)}>
              <ToggleButton value="active">Running</ToggleButton>
              <ToggleButton value="paused">Paused</ToggleButton>
              <ToggleButton value="ended">Ended</ToggleButton>
              <ToggleButton value="all">All</ToggleButton>
            </ToggleButtonGroup>
            <Stack direction="row" gap={0.5} flexWrap="wrap">
              <Chip size="small" label="All accounts" color={account ? 'default' : 'primary'} onClick={() => setAccount('')} />
              {data.accounts.map((a) => <Chip key={a} size="small" label={a} color={account === a ? 'primary' : 'default'} onClick={() => setAccount(a)} />)}
            </Stack>
            <TextField size="small" placeholder="Search campaigns" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
          </Stack>

          <Grid container spacing={1.5} mb={2}>
            {data.totals.map((t) => (
              <Grid item xs={12} sm={6} md={4} key={t.account}>
                <Paper variant="outlined" sx={{ p: 1.5 }}>
                  <Typography variant="overline" color="text.secondary">{t.account}</Typography>
                  <Typography variant="h6" fontWeight={700}>{money(t.spend, t.currency)}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {num(t.leads)} leads · cost per lead {money(t.costPerLead, t.currency)} · {t.campaigns} campaigns ({t.active} running)
                  </Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Campaign</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Budget</TableCell>
                  <TableCell align="right">Spent</TableCell>
                  <TableCell align="right">Leads (Meta)</TableCell>
                  <TableCell align="right">In Agency Care</TableCell>
                  <TableCell align="right">Cost / lead</TableCell>
                  <TableCell align="right">Clicks</TableCell>
                  <TableCell>Ad sets · ads</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.metaId} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(c.metaId)}>
                    <TableCell sx={{ minWidth: 220 }}>
                      <Typography variant="body2" fontWeight={600}>{c.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {c.account} · {words(c.objective)}{c.startTime ? ` · from ${formatDate(c.startTime)}` : ''}{c.stopTime ? ` to ${formatDate(c.stopTime)}` : ''}
                      </Typography>
                    </TableCell>
                    <TableCell><DeliveryChip group={c.group} raw={c.effectiveStatus} /></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{budget(c, c.currency)}</TableCell>
                    <TableCell align="right">{money(c.spend, c.currency)}</TableCell>
                    <TableCell align="right">{num(c.leads)}</TableCell>
                    <TableCell align="right">{num(c.inAgencyCare ?? 0)}</TableCell>
                    <TableCell align="right">{money(c.costPerLead, c.currency)}</TableCell>
                    <TableCell align="right">{num(c.clicks)}</TableCell>
                    <TableCell>{c.adsets} · {c.ads}</TableCell>
                  </TableRow>
                ))}
                {!rows.length && (
                  <TableRow><TableCell colSpan={9}><Typography variant="body2" color="text.secondary">No campaigns match.</Typography></TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </Paper>
          <Typography variant="caption" color="text.secondary" display="block" mt={1}>
            {data.since} to {data.through}{data.lastSyncedAt ? ` · read from Meta ${formatDateTime(data.lastSyncedAt)}` : ''}
          </Typography>
        </>
      )}
      <CampaignDrawer metaId={open} days={days} onClose={() => setOpen(null)} />
    </Box>
  );
}
