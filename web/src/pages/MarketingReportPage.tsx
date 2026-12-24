import { ReactNode, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, AlertTitle, Box, Button, Chip,
  CircularProgress,
  Divider, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TableSortLabel, TextField, ToggleButton, ToggleButtonGroup,
  Typography, useTheme,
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
import HubTabs, { type HubTab } from '../components/HubTabs';
import { CardSkeleton } from '../components/Skeletons';
import { formatDate } from '../utils/format';
import { usePageState } from '../hooks/usePageState';
import {
  AdRow, AdsSnapshot, CampaignRow, Connection, DASH, DEFAULT_PRESET, DateRange, PRESETS, Preset,
  adInsight, adRows, alerts, byAccount, byCampaign, byGoal, costPerFbRealLead, dayByDay,
  daysBetween, GLOSSARY, inRange, int, leadTotals, leadsByPlatform, leadsByProject, money,
  partialDay, percent, priorRange, rangeFor, sortRows, summarySentence, thb, thb2, totals,
} from '../utils/marketingReport';
import { businessToday } from '../utils/today';
import { motionProps } from '../components/ui/chartMotion';

/**
 * Marketing Report — Meta ad spend and the enquiries it bought (owner, 2026-10-27).
 *
 * The owner asked for the GTG Ads Pulse dashboard to live inside Agency Care and show the same
 * thing. So this is a rebuild, not an interpretation: the same periods, the same panels in the same
 * order, the same arithmetic (`utils/marketingReport.ts` holds every rule and says where each one
 * came from) and the same words on the labels.
 *
 * The sections are tabs rather than one scroll (owner, 4 Nov 2026) — same headings, same order,
 * same content; see `sections` in the component for why, and for the two headings that had no
 * section of their own until that change.
 *
 * Four honest differences, each of them stated on the page rather than hidden:
 *
 *  1. **The figures are a snapshot**, copied in on the capture date. Nothing here refreshes them,
 *     so the page links out to the live boards instead — see `SOURCE_LINKS` for why linking is the
 *     only option and not a shortcut.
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
  // 'Reach (days)' rather than 'Reach': the column adds each day's unique viewers, which is not
  // the campaign's unique reach for the period. See the Overview tile and `Totals.reachSum`.
  { key: 'reachSum', label: 'Reach (days)', numeric: true },
  { key: 'linkClicks', label: 'Link clicks', numeric: true },
  { key: 'ctr', label: 'CTR', numeric: true },
  { key: 'cpc', label: 'CPC', numeric: true },
  { key: 'cpm', label: 'CPM', numeric: true },
  { key: 'results', label: 'Results', numeric: true },
  { key: 'cpr', label: 'Cost / result', numeric: true },
] as const;
type SortKey = typeof TABLE_COLUMNS[number]['key'];

/**
 * How many campaign cards the Campaigns tab shows.
 *
 * `byCampaign` returns them sorted by spend, descending, so these are the biggest — and the tab
 * says so, with the count it is a subset of. The rest are not hidden: Full table is a tab away and
 * holds every row. Nothing on this page sums the cards, which is the trap a capped list sets.
 */
const CARD_LIMIT = 12;

/**
 * The dashboards these figures come from, linked rather than copied (owner, 4 Nov 2026).
 *
 * We tried to read them instead. The GTG Ads Pulse page keeps its numbers in its own artifact
 * database — `ads`, `adrows`, `adinfo`, `leads`, `tags`, read straight out of the page's source —
 * and that database is not reachable from here: the artifacts belong to another organization,
 * which does not let people it has invited read artifact data from outside the web app. Granting
 * this account full editor rights on one of them changed nothing, which is how we know it is the
 * organization's rule and not the sharing on any single page. The dashboard has no export button
 * either. So the snapshot cannot be refreshed automatically from this source at all — only the
 * Meta API can do that, or a person pasting an export.
 *
 * Linking is therefore not a shortcut taken instead of reading them. It is the whole of what is
 * possible, and it beats a figure copied in October and left to age: one click reaches today's.
 *
 * Only the first of the three is the source of the figures ON this page. Saying so on each link
 * matters — otherwise a reader goes to the Content Studio looking for ad spend and finds a
 * content plan, and reports the page as broken.
 */
const SOURCE_LINKS = [
  { label: 'GTG Ads Pulse', url: 'https://claude.ai/artifact/RHyRuSHRjGcMzAqpWJ4n6Q' },
  { label: 'Freya Online Manager', url: 'https://claude.ai/artifact/X6rNjb5UqjgKVVbGQuosEa' },
  { label: 'GTG Freya Content Studio', url: 'https://claude.ai/artifact/TWjjDWCaANcguSbnvDYDvq' },
] as const;

/**
 * The three links, inside the banner that already says these figures are a copy.
 *
 * They had a panel of their own first, with a sentence describing each board. On a phone that was
 * 547px of cards and it pushed the section tabs from 493px down to 1,056 — undoing the whole point
 * of the tabs one change earlier. Cause and remedy belong in one block anyway: the banner says the
 * figures are a snapshot, and this says where today's are.
 *
 * The one distinction worth a line is which board the figures on THIS page come from. Without it a
 * reader opens the Content Studio looking for ad spend, finds a content plan, and reports the page
 * as broken. The per-board descriptions were cut; that one sentence does the work.
 */
function SourceLinks() {
  return (
    <Box sx={{ mt: 1 }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {SOURCE_LINKS.map((s) => (
          <Button
            key={s.url}
            size="small"
            variant="outlined"
            endIcon={<OpenInNewRoundedIcon />}
            href={s.url}
            target="_blank"
            rel="noopener"
          >
            {s.label}
          </Button>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
        GTG Ads Pulse is the board the figures above are copied from; the other two are the online
        team&apos;s own. All three are owned by another team — if one says not found, ask its owner
        for access rather than reporting this page.
      </Typography>
    </Box>
  );
}

/** A percentage change, drawn so that "cheaper" is green even though the number went down. */
/**
 * The change against the period before, or a plain statement that there is none.
 *
 * Both figures are nullable because the metrics are (see `Totals`). The spec is explicit about the
 * two cases (§3): a previous value of zero must read as N/A rather than as an infinite rise, and a
 * figure that cannot be worked out has no change to show. Both land on the same sentence here, and
 * neither produces a percentage.
 */
function Delta({ current, prior, lowerIsBetter = false }: {
  current: number | null; prior: number | null; lowerIsBetter?: boolean;
}) {
  if (!prior || current == null) {
    return <Typography variant="caption" color="text.disabled">no prior period</Typography>;
  }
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

/**
 * One section of the report, in the box the source draws it in.
 *
 * It used to carry a Collapse/Expand button of its own, because the whole report was a single
 * scroll and folding the top away was the only way to reach the bottom. Every section is a tab now
 * (see `sections` below), so that button would do nothing but empty the tab the reader had just
 * opened and leave a heading floating over nothing.
 */
function Panel({ title, hint, action, children }: {
  title: string; hint?: string; action?: ReactNode; children: ReactNode;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle1" fontWeight={600}>{title}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
        <Box sx={{ flex: 1 }} />
        {action}
      </Stack>
      <Box sx={{ pt: 1.5 }}>{children}</Box>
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
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(row.cpr)}</Typography>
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
  const [snap, setSnap] = useState<AdsSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [preset, setPreset] = usePageState<Preset>('mktReport.preset', DEFAULT_PRESET);
  const [custom, setCustom] = usePageState<DateRange>('mktReport.custom', { from: '', to: '' });
  const [account, setAccount] = usePageState('mktReport.account', 'all');
  const [metric, setMetric] = usePageState<Metric>('mktReport.metric', 'spend');
  const [sort, setSort] = usePageState<{ key: SortKey; asc: boolean }>('mktReport.sort', { key: 'spend', asc: false });

  /**
   * Which section is open, read and written as `?tab=`.
   *
   * `HubTabs` owns the reading; this is here for the one place that moves the reader itself — the
   * Full table button on the Campaigns tab. Both go through the same URL, so they cannot disagree.
   * A new URLSearchParams copy, and a push rather than a replace, to match what HubTabs does: Back
   * then steps through the sections you opened instead of leaving the report.
   */
  const [sp, setSp] = useSearchParams();
  const openSection = (key: string) => {
    const next = new URLSearchParams(sp);
    next.set('tab', key);
    setSp(next);
  };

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
      /**
       * The day in this range that is still being spent, if any (spec §13, §19).
       *
       * Normally null: the periods hang off the last day of DATA, so while the report runs on the
       * committed snapshot nothing reaches today. It becomes a real case the day the Meta sync is
       * live and somebody picks Today or This month — and then the figure beside the one for the
       * previous period is a part-day against a whole one, which the spec forbids presenting
       * without saying so.
       */
      partial: partialDay(range, businessToday()),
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
    // `sortRows` keeps a figure with no answer at the bottom either way round, and keeps numbers
    // off the lexical path — see the note on it for what nullable metrics did to the old sort.
    return sortRows(view.campaigns, sort.key as keyof CampaignRow, sort.asc);
  }, [view, sort]);

  if (error) return <LoadError what="the marketing report" error={error} onRetry={load} />;
  if (loading || !snap || !view) return <CardSkeleton count={6} height={96} />;

  const { totals: A, priorTotals: P } = view;
  // `isMoney`, not `money`: `money()` is the shared N/A-aware baht formatter imported above, and a
  // local called `money` shadowed it — silently, since a boolean is a legal thing to have in scope.
  const isMoney = metric !== 'results';
  const activeFilters = (preset === DEFAULT_PRESET ? 0 : 1) + (account === 'all' ? 0 : 1);


  /**
   * The report's sections — the source's own headings, one tab each.
   *
   * The owner asked for sub-tabs "ตามหัวข้องของ artifact" (4 Nov 2026). The rebuild had put all
   * eight sections on one scroll, which is how the source reads on a desktop and is not how it
   * reads here: by the campaign table the period filter is long off-screen, and the only way to
   * get past a section was the Collapse button each Panel used to carry.
   *
   * Two headings had no section of their own until now. The ad groups were three bare accordions
   * with nothing naming them, and the full campaign table was a Collapse inside Campaigns behind
   * a button — on the page, but not reachable by name and not linkable.
   *
   * `HubTabs` puts the choice in `?tab=`, the param that component reserves for a child page's own
   * tabs, so a section is a link: `/reports?section=marketing&tab=table` opens the table itself.
   * An unknown value falls back to the first tab rather than rendering nothing.
   */
  const sections: HubTab[] = [
    {
      /**
       * What the period came to, before any one section of it.
       *
       * These were the top of the page, above the tabs, because they describe the period that every
       * tab is showing. On a phone that was 1,800px of alerts and tiles before the first tab came
       * into view — the scroll the tabs were asked for, moved rather than removed. As a tab of
       * their own they are one press from anywhere, and the page now opens on them.
       *
       * The one label here that the source does not supply: its other eight are its own headings.
       */
      key: 'overview',
      label: 'Overview',
      render: () => (
        <Stack spacing={2}>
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
            <Tile label="Cost per message / lead" value={money(A.cpp)} hint="Lower is better">
              <Delta current={A.cpp} prior={P.cpp} lowerIsBetter />
            </Tile>
          </Stack>
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <Tile label="Messages started" value={int(A.msgs)}><Delta current={A.msgs} prior={P.msgs} /></Tile>
            <Tile label="All results" value={int(A.results)}><Delta current={A.results} prior={P.results} /></Tile>
            <Tile label="Form leads" value={int(A.leads)}>
              {A.cpl != null
                ? <Typography variant="caption" color="text.disabled">Cost per lead {money(A.cpl)}</Typography>
                : <Delta current={A.leads} prior={P.leads} />}
            </Tile>
            {/*
              Reach is the one tile whose LABEL carries the rule. Adding each day's unique viewers
              does not give the period's unique viewers, and the figure is bigger than the truth —
              so it says which figure it is instead of being quietly wrong (spec §7). A single-day
              period is the exception, because then there is nothing to double-count.
            */}
            <Tile
              label={A.reachIsUnique ? 'Reach' : 'Reach (daily total)'}
              value={int(A.reachSum)}
              hint={A.reachIsUnique ? undefined : 'Days added up — a repeat viewer counts twice'}
            >
              <Delta current={A.reachSum} prior={P.reachSum} />
            </Tile>
            <Tile label="Link clicks" value={int(A.linkClicks)}><Delta current={A.linkClicks} prior={P.linkClicks} /></Tile>
            <Tile label="Link CTR" value={percent(A.ctr)}><Delta current={A.ctr} prior={P.ctr} /></Tile>
            <Tile label="CPC (per link click)" value={money(A.cpc)}><Delta current={A.cpc} prior={P.cpc} lowerIsBetter /></Tile>
            <Tile label="CPM (per 1,000 views)" value={money(A.cpm)}><Delta current={A.cpm} prior={P.cpm} lowerIsBetter /></Tile>
            <Tile label="Active campaigns" value={int(A.campaigns)} hint={`${A.days} day${A.days === 1 ? '' : 's'} with spend`} />
          </Stack>
        </Stack>
      ),
    },
    {
      key: 'day',
      label: 'Day by day',
      render: () => (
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
                    tickFormatter={(v: number) => (isMoney ? thb(v) : int(v))}
                  />
                  <RTooltip
                    formatter={(v) => (typeof v === 'number' ? (isMoney ? thb2(v) : int(v)) : DASH)}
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
      ),
    },
    {
      key: 'account',
      label: 'By account',
      render: () => (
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
      ),
    },
    {
      key: 'bought',
      label: 'What the money bought',
      render: () => (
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
      ),
    },
    {
      key: 'leads',
      label: 'Leads register',
      render: () => (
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
            {/*
              Unclassified is its own number, not folded into "Not a buyer" (spec §3). A row the
              register left blank is a gap in the register, which somebody can go and fill; calling
              it "not a buyer" is a conclusion nobody reached.
            */}
            <Tile label="Unclassified" value={int(view.leadTotals.unknown)} hint="No lead type recorded in the register" />
            <Tile label="Facebook real leads" value={int(view.leadTotals.fbReal)} hint="Real leads where platform = Facebook" />
            <Tile
              label="Cost per FB real lead"
              value={money(view.cplFb)}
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
                        <TableCell align="right">Unclassified</TableCell>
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
                          <TableCell align="right">{int(r.unknown)}</TableCell>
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
          <Typography variant="caption" color="text.disabled" display="block" sx={{ mt: 0.5 }}>
            Real, spam, other and unclassified are a <b>business classification</b> of the register's
            own lead type and status, applied in that order: other first, then spam, then real, then
            unclassified for a row with no lead type. "Real" means classified real by that rule — not
            a verified buyer. The rule is written out under What the numbers mean.
          </Typography>
        </Panel>
      ),
    },
    {
      /**
       * The ad groups, now under a heading.
       *
       * The three accordions below are unchanged — ON, needs-attention and OFF, the source's own
       * split. What they never had was a title or a count, so a reader who scrolled into them saw
       * "Turned ON — running now" with no indication of what it belonged to or how much of the
       * report it covered.
       */
      key: 'ads',
      label: 'Ads ON / OFF',
      render: () => (
        <Panel
          title="Ads ON / OFF"
          hint={`${view.ads.length} ad${view.ads.length === 1 ? '' : 's'} with spend in this period`}
        >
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
        </Panel>
      ),
    },
    {
      key: 'campaigns',
      label: 'Campaigns',
      render: () => (
        <Panel
          title="Campaigns"
          hint={`${view.campaigns.length} campaign${view.campaigns.length === 1 ? '' : 's'} with spend`}
          action={<Button size="small" onClick={() => openSection('table')}>Full table</Button>}
        >
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            {view.campaigns.slice(0, CARD_LIMIT).map((c) => (
              <Paper key={`${c.account}|${c.campaignId}`} variant="outlined" sx={{ p: 1.5, flex: '1 1 300px', minWidth: 0 }}>
                <Typography variant="body2" fontWeight={600} noWrap title={c.campaign}>{c.campaign}</Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                  {snap.accounts.find((a) => a.key === c.account)?.label ?? c.account} · {c.status === 'ACTIVE' ? 'Running' : 'Off'}
                </Typography>
                <Typography variant="h6" sx={{ fontVariantNumeric: 'tabular-nums', mt: 0.5 }}>{thb(c.spend)}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {c.cpr != null ? `${int(c.results)} results at ${money(c.cpr)} each` : `Spent ${thb(c.spend)}, no results yet`}
                  {' · '}{c.days} active day{c.days === 1 ? '' : 's'}
                </Typography>
              </Paper>
            ))}
          </Stack>
          {view.campaigns.length > CARD_LIMIT && (
            <Typography variant="caption" color="text.disabled" display="block" sx={{ mt: 1 }}>
              The {CARD_LIMIT} biggest by spend, of {view.campaigns.length}. Full table has every
              one of them, sortable by any column.
            </Typography>
          )}
        </Panel>
      ),
    },
    {
      /**
       * Every campaign, sortable — its own tab rather than a Collapse inside Campaigns.
       *
       * The table is the same one, with two changes the move made worth making: it scrolls inside
       * the panel instead of running the page down past the viewport, and its header sticks, so the
       * sort controls stay reachable at row 200. The Leads register above uses the same two.
       */
      key: 'table',
      label: 'Full table',
      render: () => (
        <Panel
          title="Full table"
          hint={`${view.campaigns.length} campaign${view.campaigns.length === 1 ? '' : 's'} · tap a column to sort`}
        >
          <TableContainer sx={{ maxHeight: '70vh' }}>
            <Table size="small" stickyHeader sx={{ minWidth: 1000 }}>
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
                    <TableCell align="right">{int(c.reachSum)}</TableCell>
                    <TableCell align="right">{int(c.linkClicks)}</TableCell>
                    <TableCell align="right">{percent(c.ctr)}</TableCell>
                    <TableCell align="right">{money(c.cpc)}</TableCell>
                    <TableCell align="right">{money(c.cpm)}</TableCell>
                    <TableCell align="right">{int(c.results)}</TableCell>
                    <TableCell align="right">{money(c.cpr)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Panel>
      ),
    },
    {
      key: 'glossary',
      label: 'What the numbers mean',
      render: () => (
        <Panel title="What the numbers mean">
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
      ),
    },
  ];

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
          <SourceLinks />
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
          <SourceLinks />
        </Alert>
      )}

      <ResponsiveFilters activeCount={activeFilters} onClear={() => { setPreset(DEFAULT_PRESET); setCustom({ from: '', to: '' }); setAccount('all'); }}>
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
              {view.partial && (
                <Chip
                  size="small"
                  color="warning"
                  variant="outlined"
                  label="Intra-day figures — not final end-of-day totals"
                />
              )}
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

      <HubTabs tabs={sections} param="tab" />
    </Stack>
  );
}
