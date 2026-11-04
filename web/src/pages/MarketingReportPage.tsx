import { ReactNode, useEffect, useMemo, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, AlertTitle, Box, Button, Chip,
  CircularProgress, Collapse,
  Divider, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TableSortLabel, TextField, ToggleButton, ToggleButtonGroup,
  Typography, useMediaQuery, useTheme,
} from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import ArrowDropUpRoundedIcon from '@mui/icons-material/ArrowDropUpRounded';
import ArrowDropDownRoundedIcon from '@mui/icons-material/ArrowDropDownRounded';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip,
  XAxis, YAxis,
} from 'recharts';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { CardSkeleton } from '../components/Skeletons';
import { formatDate } from '../utils/format';
import {
  AdRow, AdsSnapshot, CampaignRow, Connection, DateRange, PRESETS, Preset,
  adInsight, adRows, alerts, byAccount, byCampaign, byGoal, costPerFbRealLead, dayByDay,
  daysBetween, GLOSSARY, inRange, int, leadTotals, leadsByPlatform, leadsByProject, pct,
  priorRange, rangeFor, summarySentence, thb, thb2, totals,
} from '../utils/marketingReport';
import { motionProps } from '../components/ui/chartMotion';

/**
 * Marketing Report — Meta ad spend and the enquiries it bought (owner, 2026-10-27).
 *
 * The owner asked for the GTG Ads Pulse dashboard to live inside Agency Care and show the same
 * thing. So this is a rebuild, not an interpretation: the same periods, the same panels in the same
 * order, the same arithmetic (`utils/marketingReport.ts` holds every rule and says where each one
 * came from) and the same words on the labels.
 *
 * Four honest differences, each of them stated on the page rather than hidden:
 *
 *  1. **The figures are a snapshot**, copied in on the capture date. Nothing here refreshes them.
 *     See `api/src/marketing-report/marketing-report.service.ts` for what making them live needs.
 *  2. **Periods are relative to the last day of data**, not to today — otherwise "Today" would be
 *     empty and "Last 30 days" would end in blank days, which reads as broken rather than stale.
 *  3. **No creative previews.** The source's ad pictures live in its own asset store and do not
 *     resolve from here, so the cards carry the ad's name instead of a picture.
 *  4. **English only**, like the rest of this application. The source had a language switcher.
 */

const METRICS = [
  { key: 'spend', label: 'Spend' },
  { key: 'results', label: 'Results' },
  { key: 'cpr', label: 'Cost per result' },
] as const;
type Metric = typeof METRICS[number]['key'];

const AD_SECTIONS = [
  { group: 'on' as const, title: 'Turned ON — running now', color: 'success.main' },
  { group: 'warn' as const, title: 'Needs attention — not delivering properly', color: 'warning.main' },
  { group: 'off' as const, title: 'Turned OFF — paused or ended', color: 'text.disabled' },
];

const TABLE_COLUMNS = [
  { key: 'campaign', label: 'Campaign', numeric: false },
  { key: 'account', label: 'Account', numeric: false },
  { key: 'status', label: 'Status', numeric: false },
  { key: 'spend', label: 'Spend', numeric: true },
  { key: 'impressions', label: 'Impressions', numeric: true },
  { key: 'reach', label: 'Reach', numeric: true },
  { key: 'linkClicks', label: 'Link clicks', numeric: true },
  { key: 'ctr', label: 'CTR', numeric: true },
  { key: 'cpm', label: 'CPM', numeric: true },
  { key: 'results', label: 'Results', numeric: true },
  { key: 'cpr', label: 'Cost / result', numeric: true },
] as const;
type SortKey = typeof TABLE_COLUMNS[number]['key'];

/** A percentage change, drawn so that "cheaper" is green even though the number went down. */
function Delta({ current, prior, lowerIsBetter = false }: { current: number; prior: number; lowerIsBetter?: boolean }) {
  if (!prior) return <Typography variant="caption" color="text.disabled">no prior period</Typography>;
  const change = ((current - prior) / prior) * 100;
  const flat = Math.abs(change) < 0.5;
  const up = change > 0;
  const good = flat ? null : lowerIsBetter ? !up : up;
  const color = flat ? 'text.disabled' : good ? 'success.main' : 'error.main';
  const Icon = flat ? RemoveRoundedIcon : up ? ArrowDropUpRoundedIcon : ArrowDropDownRoundedIcon;
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} sx={{ color }}>
      <Icon fontSize="small" />
      <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums' }}>{int(Math.abs(change))}%</Typography>
      <Typography variant="caption" color="text.disabled">vs prior period</Typography>
    </Stack>
  );
}

function Tile({ label, value, hint, children }: { label: string; value: string; hint?: string; children?: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, flex: '1 1 220px', minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" display="block" noWrap>{label}</Typography>
      <Typography variant="h5" sx={{ fontVariantNumeric: 'tabular-nums', my: 0.25 }}>{value}</Typography>
      {children}
      {hint && <Typography variant="caption" color="text.disabled" display="block">{hint}</Typography>}
    </Paper>
  );
}

/** A label, a figure and a proportional bar — the source's "By account" and "mix" rows. */
function ShareBar({ label, meta, value, share, color }: {
  label: string; meta: string; value: string; share: number; color?: string;
}) {
  return (
    <Box sx={{ py: 1 }}>
      <Stack direction="row" alignItems="baseline" spacing={1}>
        {color && <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: color, flexShrink: 0 }} />}
        <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap title={label}>{label}</Typography>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        <Typography variant="caption" color="text.disabled" sx={{ width: 40, textAlign: 'right' }}>
          {int(share)}%
        </Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ ml: color ? 2.25 : 0 }}>{meta}</Typography>
      <LinearProgress
        variant="determinate"
        value={Math.min(100, share)}
        sx={{ mt: 0.5, height: 5, borderRadius: 1, ...(color ? { '& .MuiLinearProgress-bar': { bgcolor: color } } : {}) }}
      />
    </Box>
  );
}

function Panel({ title, hint, action, children, defaultOpen = true }: {
  title: string; hint?: string; action?: ReactNode; children: ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle1" fontWeight={600}>{title}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
        <Box sx={{ flex: 1 }} />
        {action}
        <Button size="small" onClick={() => setOpen((v) => !v)}>{open ? 'Collapse' : 'Expand'}</Button>
      </Stack>
      <Collapse in={open}><Box sx={{ pt: 1.5 }}>{children}</Box></Collapse>
    </Paper>
  );
}

function AdCard({ row }: { row: AdRow }) {
  const [tone, sentence] = adInsight(row);
  const toneColor = tone === 'good' ? 'success.main' : tone === 'bad' ? 'error.main' : tone === 'warn' ? 'warning.main' : 'text.secondary';
  return (
    <Paper variant="outlined" sx={{ p: 1.5, flex: '1 1 320px', minWidth: 0 }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={600} noWrap title={row.ad}>{row.ad || '(unnamed ad)'}</Typography>
          <Typography variant="caption" color="text.secondary" display="block" noWrap title={row.campaign}>
            {row.campaign}
          </Typography>
        </Box>
        {row.kind && <Chip size="small" label={row.kind} variant="outlined" />}
      </Stack>
      <Stack direction="row" spacing={2} sx={{ mt: 1 }}>
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">Spent</Typography>
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{thb(row.spend)}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">Results</Typography>
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{int(row.results)}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary" display="block">Per result</Typography>
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{row.results ? thb2(row.cpr) : '—'}</Typography>
        </Box>
      </Stack>
      <Typography variant="caption" sx={{ color: toneColor, display: 'block', mt: 1 }}>{sentence}</Typography>
      {row.last && !row.pending && (
        <Typography variant="caption" color="text.disabled" display="block">last active {formatDate(row.last)}</Typography>
      )}
    </Paper>
  );
}

export default function MarketingReportPage() {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [snap, setSnap] = useState<AdsSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [preset, setPreset] = useState<Preset>('30');
  const [custom, setCustom] = useState<DateRange>({ from: '', to: '' });
  const [account, setAccount] = useState('all');
  const [metric, setMetric] = useState<Metric>('spend');
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: 'spend', asc: false });
  const [showTable, setShowTable] = useState(false);

  /**
   * Why the figures are what they are.
   *
   * The page could already say "this is a snapshot"; it could not say WHY, so the only answer to
   * "the numbers look old" was to ask someone. `connection()` knows: whether the connector is
   * wired at all, which accounts it would read, and — when Meta has refused a token — what it
   * said. The endpoint is manager-and-above, so a 403 is an ordinary answer here, not an error:
   * the reader simply does not get the diagnosis panel.
   */
  const [conn, setConn] = useState<Connection | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () => {
    setLoading(true);
    setError('');
    api.get<AdsSnapshot>('/marketing-report/snapshot')
      .then((r) => setSnap(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
    api.get<Connection>('/marketing-report/connection')
      .then((r) => setConn(r.data))
      .catch(() => setConn(null));
  };
  useEffect(load, []);

  /**
   * Pull now, instead of waiting for 08:00, 12:00 or 15:00.
   *
   * Admin and super_admin only, which is the endpoint's own rule — it spends Meta API quota and
   * writes the table every reader then sees. A refusal is reported as it comes back rather than
   * being swallowed, because "nothing happened" is the one outcome this button must never give.
   */
  const refresh = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const { data } = await api.post<{ ok?: boolean; rows?: number; message?: string }>('/marketing-report/sync');
      setSyncMsg({
        ok: data?.ok !== false,
        text: data?.message ?? (data?.rows != null ? `Pulled ${data.rows} rows from Meta.` : 'Pulled from Meta.'),
      });
      load();
    } catch (e) {
      setSyncMsg({ ok: false, text: errMsg(e) });
    } finally {
      setSyncing(false);
    }
  };

  const view = useMemo(() => {
    if (!snap) return null;
    // Periods hang off the last day of data, not today — see the note at the top of this file.
    const anchor = snap.dataThrough ?? snap.capturedAt;
    const allDates = snap.campaignDays.map((r) => r.date);
    const range = preset === 'custom' && custom.from && custom.to ? custom : rangeFor(preset, anchor, allDates);
    const prior = priorRange(range);
    const ofAccount = (r: { account: string }) => account === 'all' || r.account === account;
    const accounts = snap.accounts.filter((a) => account === 'all' || a.key === account);

    const current = snap.campaignDays.filter((r) => ofAccount(r) && inRange(r, range));
    const before = snap.campaignDays.filter((r) => ofAccount(r) && inRange(r, prior));
    const campaigns = byCampaign(current);
    const leadsNow = snap.leads.filter((l) => inRange(l, range));
    const currentTotals = totals(current);

    return {
      anchor, range, prior, accounts,
      current, before, campaigns,
      totals: currentTotals,
      priorTotals: totals(before),
      days: daysBetween(range.from, range.to),
      alerts: alerts(current, campaigns, snap.accounts, anchor),
      daily: dayByDay(current, range, accounts.map((a) => a.key)),
      accountShare: byAccount(current, snap.accounts),
      goals: byGoal(current),
      ads: adRows(snap.adDays.filter((r) => ofAccount(r) && inRange(r, range)), snap.ads, range, anchor),
      leads: leadsNow,
      leadTotals: leadTotals(leadsNow),
      leadProjects: leadsByProject(leadsNow),
      leadPlatforms: leadsByPlatform(leadsNow),
      cplFb: costPerFbRealLead(currentTotals.spend, leadTotals(leadsNow).fbReal),
    };
  }, [snap, preset, custom, account]);

  const sortedCampaigns = useMemo(() => {
    if (!view) return [];
    const rows = [...view.campaigns];
    const { key, asc } = sort;
    rows.sort((a, b) => {
      const av = a[key as keyof CampaignRow];
      const bv = b[key as keyof CampaignRow];
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av ?? '').localeCompare(String(bv ?? ''));
      return asc ? cmp : -cmp;
    });
    return rows;
  }, [view, sort]);

  if (error) return <LoadError what="the marketing report" error={error} onRetry={load} />;
  if (loading || !snap || !view) return <CardSkeleton count={6} height={96} />;

  const { totals: A, priorTotals: P } = view;
  const money = metric !== 'results';
  const activeFilters = (preset === '30' ? 0 : 1) + (account === 'all' ? 0 : 1);

  return (
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <Stack direction="row" spacing={2} alignItems="flex-start" flexWrap="wrap" useFlexGap>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography variant="h5" fontWeight={700}>Marketing Report</Typography>
          <Typography variant="body2" color="text.secondary">
            Meta Ads · {snap.accounts.length} accounts · all figures in {snap.currency}
          </Typography>
        </Box>
        {/*
          Only shown to someone who can actually use it: `connection` is manager-and-above and
          answers 403 for everyone else, so `conn` stays null and no button appears. A button that
          always refuses is worse than no button.
        */}
        {conn && (
          <Button
            variant="outlined"
            size="small"
            startIcon={syncing ? <CircularProgress size={16} /> : <RefreshIcon />}
            disabled={syncing}
            onClick={refresh}
          >
            {syncing ? 'Pulling…' : 'Refresh now'}
          </Button>
        )}
      </Stack>

      {syncMsg && (
        <Alert severity={syncMsg.ok ? 'success' : 'warning'} onClose={() => setSyncMsg(null)}>
          {syncMsg.text}
        </Alert>
      )}

      {/* The one thing a reader must know before reading anything else. */}
      {snap.live ? (
        <Alert severity="success">
          <AlertTitle>Live from Meta</AlertTitle>
          Pulled from {snap.source}, covering {snap.dataFrom ? formatDate(snap.dataFrom) : '—'} to{' '}
          {snap.dataThrough ? formatDate(snap.dataThrough) : '—'} and refreshed every morning.
          Periods are counted back from <strong>{formatDate(view.anchor)}</strong>, the last day of
          data. <strong>The leads register below is still a snapshot</strong> — it comes from the
          team's own sheet, not from Meta, so no connection to Meta refreshes it.
        </Alert>
      ) : (
        <Alert severity="info">
          <AlertTitle>These figures are a snapshot</AlertTitle>
          Captured from {snap.source} on {formatDate(snap.capturedAt)}, covering{' '}
          {snap.dataFrom ? formatDate(snap.dataFrom) : '—'} to {snap.dataThrough ? formatDate(snap.dataThrough) : '—'}.
          The periods below are counted back from <strong>{formatDate(view.anchor)}</strong> — the
          last day of data — and not from today.
          {conn && (
            <Box component="span" sx={{ display: 'block', mt: 1 }}>
              {conn.tokenRejected
                ? <>Meta refused the token: <strong>{conn.reason ?? 'no reason given'}</strong>. A new token takes effect on the next deploy.</>
                : !conn.connected
                  ? <>The connector is not switched on: <strong>META_ADS_TOKEN and META_AD_ACCOUNTS have to be set on the service.</strong> Until both are, the 08:00, 12:00 and 15:00 syncs return without reading anything.</>
                  : <>Connected to {conn.accounts.length} account{conn.accounts.length === 1 ? '' : 's'} ({conn.accounts.join(', ')}), but no rows have been written yet — try Refresh now.</>}
            </Box>
          )}
        </Alert>
      )}

      <ResponsiveFilters activeCount={activeFilters} onClear={() => { setPreset('30'); setAccount('all'); }}>
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
              <Typography variant="caption" color="text.secondary" sx={{ minWidth: 60 }}>Period</Typography>
              {PRESETS.map((p) => (
                <Chip
                  key={p.key} label={p.label} size="small"
                  color={preset === p.key ? 'primary' : 'default'}
                  variant={preset === p.key ? 'filled' : 'outlined'}
                  onClick={() => setPreset(p.key)}
                />
              ))}
            </Stack>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
              <Typography variant="caption" color="text.secondary" sx={{ minWidth: 60 }}>Custom</Typography>
              <TextField
                type="date" size="small" label="From" InputLabelProps={{ shrink: true }}
                value={custom.from || view.range.from}
                onChange={(e) => { setCustom((c) => ({ ...c, from: e.target.value })); setPreset('custom'); }}
              />
              <TextField
                type="date" size="small" label="To" InputLabelProps={{ shrink: true }}
                value={custom.to || view.range.to}
                onChange={(e) => { setCustom((c) => ({ ...c, to: e.target.value })); setPreset('custom'); }}
              />
              <Typography variant="caption" color="text.secondary">
                {formatDate(view.range.from)} – {formatDate(view.range.to)} · {view.days} day{view.days === 1 ? '' : 's'}
              </Typography>
            </Stack>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
              <Typography variant="caption" color="text.secondary" sx={{ minWidth: 60 }}>Account</Typography>
              <Chip
                label="All accounts" size="small"
                color={account === 'all' ? 'primary' : 'default'}
                variant={account === 'all' ? 'filled' : 'outlined'}
                onClick={() => setAccount('all')}
              />
              {snap.accounts.map((a) => (
                <Chip
                  key={a.key} size="small" label={a.label}
                  color={account === a.key ? 'primary' : 'default'}
                  variant={account === a.key ? 'filled' : 'outlined'}
                  onClick={() => setAccount(a.key)}
                  icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: a.color, ml: 1 }} />}
                />
              ))}
            </Stack>
          </Stack>
        </Paper>
      </ResponsiveFilters>

      {view.alerts.map((al, i) => (
        <Alert key={i} severity={al.tone === 'good' ? 'success' : al.tone === 'bad' ? 'error' : 'warning'}>
          <AlertTitle sx={{ mb: 0 }}>{al.title}</AlertTitle>
          {al.message}
        </Alert>
      ))}

      {view.current.length === 0 ? (
        <EmptyState title="No spend in this period" message="Pick a wider period, or another account." />
      ) : (
        <Typography variant="body1">{summarySentence(A, P)}</Typography>
      )}

      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <Tile label="Total spend" value={thb(A.spend)} hint="Money spent on ads in this period">
          <Delta current={A.spend} prior={P.spend} lowerIsBetter />
        </Tile>
        <Tile label="Messages + leads" value={int(A.primary)} hint="Real enquiries: chats started plus form leads">
          <Delta current={A.primary} prior={P.primary} />
        </Tile>
        <Tile label="Cost per message / lead" value={A.primary ? thb2(A.cpp) : '—'} hint="Lower is better">
          <Delta current={A.cpp} prior={P.cpp} lowerIsBetter />
        </Tile>
      </Stack>

      <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
        <Tile label="Messages started" value={int(A.msgs)}><Delta current={A.msgs} prior={P.msgs} /></Tile>
        <Tile label="All results" value={int(A.results)}><Delta current={A.results} prior={P.results} /></Tile>
        <Tile label="Form leads" value={int(A.leads)}>
          {A.leads
            ? <Typography variant="caption" color="text.disabled">Cost per lead {thb2(A.cpl)}</Typography>
            : <Delta current={A.leads} prior={P.leads} />}
        </Tile>
        <Tile label="Reach" value={int(A.reach)}><Delta current={A.reach} prior={P.reach} /></Tile>
        <Tile label="Link clicks" value={int(A.linkClicks)}><Delta current={A.linkClicks} prior={P.linkClicks} /></Tile>
        <Tile label="Link CTR" value={pct(A.ctr)}><Delta current={A.ctr} prior={P.ctr} /></Tile>
        <Tile label="CPM (per 1,000 views)" value={thb2(A.cpm)}><Delta current={A.cpm} prior={P.cpm} lowerIsBetter /></Tile>
        <Tile label="Active campaigns" value={int(A.campaigns)} hint={`${A.days} day${A.days === 1 ? '' : 's'} with spend`} />
      </Stack>

      <Panel
        title="Day by day"
        action={(
          <ToggleButtonGroup size="small" exclusive value={metric} onChange={(_, v) => v && setMetric(v)}>
            {METRICS.map((m) => <ToggleButton key={m.key} value={m.key}>{m.label}</ToggleButton>)}
          </ToggleButtonGroup>
        )}
      >
        <Box sx={{ height: 280 }}>
          <ResponsiveContainer width="100%" height="100%">
            {metric === 'cpr' ? (
              <LineChart data={view.daily} margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} minTickGap={16} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => thb(v)} width={64} />
                <RTooltip
                  formatter={(v) => (typeof v === 'number' ? thb2(v) : '—')}
                  labelFormatter={(d) => formatDate(String(d))}
                />
                <Line {...motionProps(0)} type="monotone" dataKey="cpr" name="Cost per result" stroke={theme.palette.primary.main} strokeWidth={2} dot={false} connectNulls />
              </LineChart>
            ) : (
              <BarChart data={view.daily} margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} minTickGap={16} />
                <YAxis
                  tick={{ fontSize: 11 }} width={64}
                  tickFormatter={(v: number) => (money ? thb(v) : int(v))}
                />
                <RTooltip
                  formatter={(v) => (typeof v === 'number' ? (money ? thb2(v) : int(v)) : '—')}
                  labelFormatter={(d) => formatDate(String(d))}
                />
                {metric === 'spend'
                  ? view.accounts.map((a) => (
                    <Bar {...motionProps(1)} key={a.key} dataKey={`byAccount.${a.key}`} name={a.label} stackId="s" fill={a.color} />
                  ))
                  : <Bar dataKey="results" name="Results" fill={theme.palette.primary.main} />}
              </BarChart>
            )}
          </ResponsiveContainer>
        </Box>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {metric === 'spend' && view.accounts.map((a) => (
            <Stack key={a.key} direction="row" alignItems="center" spacing={0.75}>
              <Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: a.color }} />
              <Typography variant="caption" color="text.secondary">{a.label}</Typography>
            </Stack>
          ))}
        </Stack>
      </Panel>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="stretch">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Panel title="By account" hint="Share of spend in this period">
            {view.accountShare.length === 0
              ? <Typography variant="body2" color="text.disabled">No data loaded yet</Typography>
              : view.accountShare.map((r) => (
                <ShareBar
                  key={r.key}
                  label={r.label}
                  color={snap.accounts.find((a) => a.key === r.key)?.color}
                  meta={`${int(r.results)} results · ${r.cpr ? thb2(r.cpr) : '—'} / result · ${r.days} active day${r.days === 1 ? '' : 's'}`}
                  value={thb(r.spend)}
                  share={r.share}
                />
              ))}
          </Panel>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Panel title="What the money bought" hint="Results by campaign goal">
            {view.goals.length === 0
              ? <Typography variant="body2" color="text.disabled">No data loaded yet</Typography>
              : view.goals.map((r) => (
                <ShareBar
                  key={r.key}
                  label={r.label}
                  meta={`${int(r.results)} × ${r.cpr ? thb2(r.cpr) : '—'}`}
                  value={thb(r.spend)}
                  share={r.share}
                />
              ))}
          </Panel>
        </Box>
      </Stack>

      <Panel
        title="Leads register — Online sales"
        hint={`${view.leads.length} rows in this period`}
        action={(
          <Button
            size="small" endIcon={<OpenInNewRoundedIcon />}
            href={snap.leadsSheetUrl} target="_blank" rel="noopener"
          >
            Open sheet
          </Button>
        )}
      >
        <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
          <Tile label="All contacts" value={int(view.leadTotals.all)} />
          <Tile label="Real leads" value={int(view.leadTotals.real)} hint="Buy, rent, agent, project info, appointment" />
          <Tile label="Spam / no reply" value={int(view.leadTotals.spam)} hint="Accidental form / no reply / closed not a lead" />
          <Tile label="Not a buyer" value={int(view.leadTotals.other)} hint="HR, vendors, tests, after-sales" />
          <Tile label="Facebook real leads" value={int(view.leadTotals.fbReal)} hint="Real leads where platform = Facebook" />
          <Tile
            label="Cost per FB real lead"
            value={view.cplFb ? thb2(view.cplFb) : '—'}
            hint="All ad spend in this period ÷ Facebook real leads"
          />
        </Stack>

        {view.leads.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ mt: 2 }}>No leads logged for this period</Typography>
        ) : (
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mt: 2 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">By platform</Typography>
              {view.leadPlatforms.map((p) => (
                <ShareBar
                  key={p.platform}
                  label={p.platform}
                  meta={`${int(p.real)} real of ${int(p.all)}`}
                  value={int(p.all)}
                  share={p.share}
                />
              ))}
            </Box>
            <Box sx={{ flex: 2, minWidth: 0 }}>
              <TableContainer sx={{ maxHeight: 360 }}>
                <Table size="small" stickyHeader sx={{ minWidth: 640 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Project</TableCell>
                      <TableCell align="right">All</TableCell>
                      <TableCell align="right">Real</TableCell>
                      <TableCell align="right">Spam / no reply</TableCell>
                      <TableCell align="right">Other</TableCell>
                      <TableCell align="right">Facebook real</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {view.leadProjects.map((r) => (
                      <TableRow key={r.project} hover>
                        <TableCell>{r.project}</TableCell>
                        <TableCell align="right">{int(r.all)}</TableCell>
                        <TableCell align="right">{int(r.real)}</TableCell>
                        <TableCell align="right">{int(r.spam)}</TableCell>
                        <TableCell align="right">{int(r.other)}</TableCell>
                        <TableCell align="right">{int(r.fbReal)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          </Stack>
        )}
        <Typography variant="caption" color="text.disabled" display="block" sx={{ mt: 1 }}>
          The register does not record which campaign a contact came from, so cost per Facebook real
          lead divides ALL ad spend in the period by Facebook real leads. It answers "what did an
          enquiry cost us", not "what did this campaign's leads cost".
        </Typography>
      </Panel>

      {AD_SECTIONS.map(({ group, title, color }) => {
        const rows = view.ads.filter((a) => a.group === group);
        const spend = rows.reduce((s, r) => s + r.spend, 0);
        return (
          <Accordion key={group} defaultExpanded={group !== 'off'} disableGutters variant="outlined">
            <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ width: '100%' }} flexWrap="wrap" useFlexGap>
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />
                <Typography variant="subtitle2" fontWeight={600}>{title}</Typography>
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.secondary">
                  {rows.length} ad{rows.length === 1 ? '' : 's'} · {thb(spend)}
                </Typography>
              </Stack>
            </AccordionSummary>
            <AccordionDetails>
              {rows.length === 0
                ? <Typography variant="body2" color="text.disabled">No ads in this group for the selected period</Typography>
                : <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>{rows.map((r) => <AdCard key={r.adId} row={r} />)}</Stack>}
            </AccordionDetails>
          </Accordion>
        );
      })}

      <Panel
        title="Campaigns"
        hint={`${view.campaigns.length} campaign${view.campaigns.length === 1 ? '' : 's'} with spend`}
        action={<Button size="small" onClick={() => setShowTable((v) => !v)}>{showTable ? 'Hide full table' : 'Full table'}</Button>}
      >
        <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
          {view.campaigns.slice(0, showTable ? 0 : 12).map((c) => (
            <Paper key={`${c.account}|${c.campaignId}`} variant="outlined" sx={{ p: 1.5, flex: '1 1 300px', minWidth: 0 }}>
              <Typography variant="body2" fontWeight={600} noWrap title={c.campaign}>{c.campaign}</Typography>
              <Typography variant="caption" color="text.secondary" display="block">
                {snap.accounts.find((a) => a.key === c.account)?.label ?? c.account} · {c.status === 'ACTIVE' ? 'Running' : 'Off'}
              </Typography>
              <Typography variant="h6" sx={{ fontVariantNumeric: 'tabular-nums', mt: 0.5 }}>{thb(c.spend)}</Typography>
              <Typography variant="caption" color="text.secondary">
                {c.results ? `${int(c.results)} results at ${thb2(c.cpr)} each` : `Spent ${thb(c.spend)}, no results yet`}
                {' · '}{c.days} active day{c.days === 1 ? '' : 's'}
              </Typography>
            </Paper>
          ))}
        </Stack>

        <Collapse in={showTable}>
          <TableContainer sx={{ mt: 1 }}>
            <Table size="small" sx={{ minWidth: 1000 }}>
              <TableHead>
                <TableRow>
                  {TABLE_COLUMNS.map((col) => (
                    <TableCell key={col.key} align={col.numeric ? 'right' : 'left'}>
                      <TableSortLabel
                        active={sort.key === col.key}
                        direction={sort.key === col.key && sort.asc ? 'asc' : 'desc'}
                        onClick={() => setSort((s) => ({ key: col.key, asc: s.key === col.key ? !s.asc : false }))}
                      >
                        {col.label}
                      </TableSortLabel>
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {sortedCampaigns.map((c) => (
                  <TableRow key={`${c.account}|${c.campaignId}`} hover>
                    <TableCell sx={{ maxWidth: 280 }}>
                      <Typography variant="body2" noWrap title={c.campaign}>{c.campaign}</Typography>
                    </TableCell>
                    <TableCell>{c.account}</TableCell>
                    <TableCell>{c.status === 'ACTIVE' ? 'Running' : 'Off'}</TableCell>
                    <TableCell align="right">{thb(c.spend)}</TableCell>
                    <TableCell align="right">{int(c.impressions)}</TableCell>
                    <TableCell align="right">{int(c.reach)}</TableCell>
                    <TableCell align="right">{int(c.linkClicks)}</TableCell>
                    <TableCell align="right">{pct(c.ctr)}</TableCell>
                    <TableCell align="right">{thb2(c.cpm)}</TableCell>
                    <TableCell align="right">{int(c.results)}</TableCell>
                    <TableCell align="right">{c.results ? thb2(c.cpr) : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Collapse>
      </Panel>

      <Panel title="What the numbers mean" defaultOpen={!phone}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '1fr 1fr 1fr' }, gap: 1.5 }}>
          {GLOSSARY.map(([term, meaning]) => (
            <Box key={term}>
              <Typography variant="body2" fontWeight={600}>{term}</Typography>
              <Typography variant="caption" color="text.secondary">{meaning}</Typography>
            </Box>
          ))}
        </Box>
        <Divider sx={{ my: 1.5 }} />
        <Typography variant="caption" color="text.disabled">
          Source: {snap.source} — campaign and ad level, daily rows. {int(snap.campaignDays.length)} campaign-days
          and {int(snap.adDays.length)} ad-days loaded, captured {formatDate(snap.capturedAt)}.
          {' '}Creative previews are not carried over: they live in the source dashboard's own asset store.
        </Typography>
      </Panel>
    </Stack>
  );
}
