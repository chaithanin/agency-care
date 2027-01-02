import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Alert, AlertTitle, Box, Button, Chip, CircularProgress, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import TravelExploreRoundedIcon from '@mui/icons-material/TravelExploreRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import TableViewRoundedIcon from '@mui/icons-material/TableViewRounded';
import FormatListBulletedRoundedIcon from '@mui/icons-material/FormatListBulletedRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { errMsg } from '../../../api/client';
import EmptyState from '../../../components/EmptyState';
import LoadError from '../../../components/LoadError';
import ResponsiveFilters, { countActive } from '../../../components/ResponsiveFilters';
import SearchField from '../../../components/SearchField';
import { CardSkeleton } from '../../../components/Skeletons';
import WebPageLink from '../../../components/WebPageLink';
import { InPageBar, useHasPageBar } from '../../../components/pageBar/PageBar';
import { toast } from '../../../components/toast';
import { usePageState } from '../../../hooks/usePageState';
import { ExportOnly } from '../../../auth/exportAccess';
import SeoImportDialog from './SeoImportDialog';
import SeoKeywordsDialog from './SeoKeywordsDialog';
import SeoPrintSheet from './SeoPrintSheet';
import { seoApi } from './seoApi';
import { saveSheetPdf } from './seoPdf';
import {
  FILTERS, NOT_IN_GOOGLE, NOT_IN_GOOGLE_THIS_WEEK, TONE_BG, filterCounts, hasFigures, isFilter, moveText, pathOf, pos, prevText, safeDecode, visibleKeywords, weekText,
  type Filter, type KeywordResult, type SeoMeta, type Sheet, type UrlRow, type WeekHead, type WeekResult,
} from './seoRanking';

/**
 * SEO keyword ranking report (owner, 2026-12-31): Marketing > Reports > SEO ranking. Every week the
 * server asks Google Search Console where globaltopgroup.com's keywords rank, and compares the week
 * with the one before, in the layout of the owner's sheet. Self-contained (route /marketing/seo-ranking)
 * so a Marketing Reports page can link to it.
 */

/** What a failed fetch's reason code means, for the line under the week picker. */
const FAILED_TEXT: Record<string, string> = {
  no_account: 'the app is not running on Google Cloud here',
  api_disabled: 'the Search Console API is switched off in Google Cloud',
  no_access: "the app's Google account is not on the globaltopgroup.com property yet",
  failed: 'Search Console could not be reached',
};
const failedText = (error: string | null) => FAILED_TEXT[(error ?? '').split(':')[0]] ?? 'Search Console could not be reached';
const when = (s: string) => new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The template's colours for the Page cell. */
function pageSx(r: UrlRow) {
  if (r.move === 'up' || r.move === 'new') return { bgcolor: TONE_BG.yellow, color: '#000' };
  if (r.move === 'down') return { bgcolor: TONE_BG.orange, color: '#000' };
  if (r.move === 'gone') return { bgcolor: '#D32F2F', color: '#fff' };
  if (r.move === 'none') return { bgcolor: 'action.hover', color: 'text.secondary' };
  return { bgcolor: 'transparent', color: 'text.primary', border: 1, borderColor: 'divider' };
}

function PagePill({ r }: { r: UrlRow }) {
  return (
    <Box component="span" sx={{ ...pageSx(r), display: 'inline-block', px: 1, py: 0.25, borderRadius: 1, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {r.page}
    </Box>
  );
}

function Move({ r }: { r: UrlRow }) {
  if (r.move === 'up' || r.move === 'down') {
    const up = r.move === 'up';
    return (
      <Tooltip title={`Diff ${pos(r.diff ?? 0)}: ${up ? 'a smaller number is higher on Google' : 'a bigger number is lower on Google'}`}>
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, fontWeight: 800, color: up ? 'success.main' : 'warning.dark', whiteSpace: 'nowrap' }}>
          {up ? <ArrowUpwardRoundedIcon sx={{ fontSize: 16 }} /> : <ArrowDownwardRoundedIcon sx={{ fontSize: 16 }} />}
          {pos(Math.abs(r.diff ?? 0))}
        </Box>
      </Tooltip>
    );
  }
  if (r.move === 'new') return <Box component="span" sx={{ bgcolor: TONE_BG.yellow, color: '#000', px: 0.75, borderRadius: 1, fontWeight: 800, fontSize: 12.5 }}>New</Box>;
  if (r.move === 'same') return <Typography component="span" variant="body2" color="text.secondary">Same</Typography>;
  return <Typography component="span" variant="body2" color="text.disabled">—</Typography>;
}

/** A URL of the site as its path ("/properties/the-cloud/"), the whole address on hover, opened in a new tab. */
function PathLink({ url }: { url: string }) {
  if (!/^https?:\/\//i.test(url)) return <>{url}</>;
  return (
    <Tooltip title={safeDecode(url)}>
      <Link href={url} target="_blank" rel="noopener noreferrer" sx={{ overflowWrap: 'anywhere' }}>{pathOf(url)}</Link>
    </Tooltip>
  );
}

const Pos = ({ n, absent }: { n: number | null; absent: string }) => (n == null
  ? <Typography component="span" variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>{absent}</Typography>
  : <Typography component="span" variant="body2" fontWeight={700}>{pos(n)}</Typography>);

// ── the computer's table: the template's columns ─────────────────────────────────────────────────

function KeywordTable({ list, week }: { list: KeywordResult[]; week: WeekHead }) {
  const head = { fontWeight: 800, whiteSpace: 'nowrap', bgcolor: 'background.paper' } as const;
  return (
    <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 'calc(100vh - 260px)' }}>
      <Table size="small" stickyHeader aria-label="Keyword rankings">
        <TableHead>
          <TableRow>
            <TableCell sx={head}>#</TableCell>
            <TableCell sx={head}>Keyword</TableCell>
            <TableCell sx={head} align="center">Last week<Typography variant="caption" display="block" color="text.secondary">{prevText(week)}</Typography></TableCell>
            <TableCell sx={head} align="center">This week<Typography variant="caption" display="block" color="text.secondary">{weekText(week)}</Typography></TableCell>
            <TableCell sx={head} align="center">Change</TableCell>
            <TableCell sx={head} align="right">Impressions</TableCell>
            <TableCell sx={head} align="right">Clicks</TableCell>
            <TableCell sx={head} align="right">CTR</TableCell>
            <TableCell sx={head}>Page</TableCell>
            <TableCell sx={head}>URL</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.flatMap((k) => k.rows.map((r, i) => (
            <TableRow key={`${k.number}-${i}`} hover sx={i === 0 ? { '& > td': { borderTop: '2px solid', borderTopColor: 'divider' } } : undefined}>
              {i === 0 && <TableCell rowSpan={k.rows.length} sx={{ verticalAlign: 'top', color: 'text.secondary', fontWeight: 700 }}>{k.number}</TableCell>}
              {i === 0 && <TableCell rowSpan={k.rows.length} sx={{ verticalAlign: 'top', fontWeight: 700, minWidth: 140, maxWidth: 220 }}>{k.keyword}</TableCell>}
              <TableCell align="center"><Pos n={r.initial} absent={NOT_IN_GOOGLE} /></TableCell>
              <TableCell align="center"><Pos n={r.current} absent={r.move === 'none' ? NOT_IN_GOOGLE : NOT_IN_GOOGLE_THIS_WEEK} /></TableCell>
              <TableCell align="center"><Move r={r} /></TableCell>
              <TableCell align="right">{r.impressions}</TableCell>
              <TableCell align="right">{r.clicks}</TableCell>
              <TableCell align="right">{r.ctr}%</TableCell>
              <TableCell><PagePill r={r} /></TableCell>
              <TableCell sx={{ minWidth: 170, maxWidth: 300, fontSize: 13 }}>{r.url ? <PathLink url={r.url} /> : ''}</TableCell>
            </TableRow>
          )))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// ── the phone's cards: one per keyword, one line per URL ─────────────────────────────────────────

function KeywordLines({ list }: { list: KeywordResult[] }) {
  return (
    <Stack spacing={1}>
      {list.map((k) => (
        <Paper key={k.number} variant="outlined" sx={{ p: 1.25, borderRadius: 2 }}>
          <Stack direction="row" spacing={1} alignItems="baseline">
            <Typography variant="caption" color="text.secondary" fontWeight={700}>#{k.number}</Typography>
            <Typography fontWeight={800} sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{k.keyword}</Typography>
          </Stack>
          {k.rows.map((r, i) => (
            <Box key={i} sx={{ mt: 1, pt: i ? 1 : 0, borderTop: i ? 1 : 0, borderColor: 'divider' }}>
              {r.move === 'none' ? (
                <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>Not in Google this week or last</Typography>
              ) : (
                <>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <PagePill r={r} />
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{moveText(r)}</Typography>
                  </Stack>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    Last week <b>{r.initial != null ? pos(r.initial) : NOT_IN_GOOGLE}</b> · This week <b>{r.current != null ? pos(r.current) : NOT_IN_GOOGLE}</b>
                  </Typography>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {r.impressions} impressions · {r.clicks} clicks · {r.ctr}% CTR
                  </Typography>
                  {r.url && <Typography variant="body2" sx={{ mt: 0.25 }}><WebPageLink url={r.url} /></Typography>}
                </>
              )}
            </Box>
          ))}
        </Paper>
      ))}
    </Stack>
  );
}

// ── Search Console's state ───────────────────────────────────────────────────────────────────────

function ConnectionNotice({ meta, onImport }: { meta: SeoMeta; onImport: () => void }) {
  const c = meta.connection;
  if (c.sample) {
    return (
      <Alert severity="info" sx={{ mb: 1.5 }}>
        <AlertTitle sx={{ fontWeight: 800 }}>Sample figures: not from Google</AlertTitle>
        Made up for trying the report before Search Console is connected. Don't use them for decisions.
      </Alert>
    );
  }
  if (c.connected) return null;
  return (
    <Alert severity="warning" icon={<LinkOffRoundedIcon />} sx={{ mb: 1.5 }}>
      <AlertTitle sx={{ fontWeight: 800 }}>Not connected to Search Console yet</AlertTitle>
      {c.text}
      <Box component="ol" sx={{ m: 0, mt: 0.75, pl: 2.5 }}>
        <li>In Search Console, add the app's Google account to the {meta.site} property as a <b>Restricted</b> user.</li>
        <li>In Google Cloud, switch on the <b>Search Console API</b> for the project.</li>
      </Box>
      <Typography variant="caption" component="div" sx={{ mt: 0.5 }}>Until then the weekly report can't be fetched. It needs no password or key.</Typography>
      <Typography variant="body2" component="div" sx={{ mt: 0.75 }}>
        Meanwhile, imported reports can be used: the SEO team's weekly Keywords Ranking sheet (Excel) shows here in the same layout, marked Imported.
        {meta.canRun ? '' : ' A manager imports it.'}
      </Typography>
      {meta.canRun && (
        <Button size="small" variant="outlined" color="inherit" startIcon={<UploadFileRoundedIcon />} onClick={onImport}
          sx={{ mt: 1, textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>Import report</Button>
      )}
    </Alert>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────────────────────────

export default function SeoRankingPage() {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const hasBar = useHasPageBar();
  const [meta, setMeta] = useState<SeoMeta | null>(null);
  const [metaErr, setMetaErr] = useState('');
  const [data, setData] = useState<WeekResult | null>(null);
  const [dataErr, setDataErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [week, setWeek] = usePageState('seo.week', '', { url: 'week' });
  const [q, setQ] = usePageState('seo.q', '', { url: 'q' });
  const [filterRaw, setFilter] = usePageState<string>('seo.filter', 'all');
  const filter: Filter = isFilter(filterRaw) ? filterRaw : 'all';
  const [keywordsOpen, setKeywordsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState<'' | 'pdf' | 'excel'>('');
  const [print, setPrint] = useState<{ sheet: Sheet; name: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const printRef = useRef<HTMLDivElement>(null);

  const loadMeta = useCallback(() => seoApi.meta().then((m) => { setMeta(m); setMetaErr(''); }, (e) => setMetaErr(errMsg(e))), []);
  useEffect(() => { void loadMeta(); }, [loadMeta]);

  // the weeks with figures: fetched from Google, or imported from the team's own sheet
  const ready = useMemo(() => (meta?.weeks ?? []).filter(hasFigures), [meta]);
  const shownWeek = ready.find((w) => w.weekTo === week) ?? ready[0] ?? null;
  const lastFailed = meta?.weeks[0]?.status === 'failed' ? meta.weeks[0] : null;

  useEffect(() => {
    if (!shownWeek) { setData(null); return; }
    let live = true;
    setLoading(true);
    seoApi.week(shownWeek.weekTo).then(
      (d) => { if (live) { setData(d); setDataErr(''); } },
      (e) => { if (live) setDataErr(errMsg(e)); },
    ).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [shownWeek?.weekTo, shownWeek?.ranAt, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => visibleKeywords(data?.keywords ?? [], filter, q), [data, filter, q]);
  const counts = useMemo(() => filterCounts(data?.keywords ?? []), [data]);

  // the PDF: draw the print sheet off screen, then put its pages into the file
  useEffect(() => {
    if (!print || !printRef.current) return;
    let live = true;
    saveSheetPdf(printRef.current, print.name)
      .catch((e) => toast.error(`The PDF could not be made: ${(e as Error).message}`))
      .finally(() => { if (live) { setPrint(null); setExporting(''); } });
    return () => { live = false; };
  }, [print]);

  const pdf = async () => {
    if (!shownWeek) return;
    setExporting('pdf');
    try { setPrint(await seoApi.sheet(shownWeek.weekTo)); } catch (e) { toast.error(errMsg(e)); setExporting(''); }
  };
  const excel = async () => {
    if (!shownWeek) return;
    setExporting('excel');
    try {
      const { blob, name } = await seoApi.excel(shownWeek.weekTo);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { toast.error(errMsg(e)); } finally { setExporting(''); }
  };
  // "Fetch again" asks Google for the week shown; on an imported week (its own dates) it fetches the week due
  const fetchWeek = shownWeek?.status === 'ready' ? shownWeek : null;
  const runAgain = async () => {
    setRunning(true);
    try {
      const out = await seoApi.run(fetchWeek && fetchWeek.weekTo !== meta?.due.weekTo ? fetchWeek.weekTo : undefined);
      if (out.status === 'ready') toast.success('The week is in');
      else if (out.status === 'failed') toast.error(`It didn't work: ${failedText(out.error ?? null)}`);
      else toast.info('Google has no figures for that week yet. The app tries again tomorrow at 10:00.');
      await loadMeta();
    } catch (e) { toast.error(errMsg(e)); } finally { setRunning(false); }
  };

  const filtersOn = countActive(filter === 'all' ? '' : filter, week && shownWeek && shownWeek !== ready[0] ? week : '');
  const clearFilters = () => { setFilter('all'); setWeek(''); };

  const weekPicker = (
    <TextField select size="small" label="Week" value={shownWeek?.weekTo ?? ''} onChange={(e) => setWeek(e.target.value)} sx={{ minWidth: 230 }} disabled={!ready.length}>
      {ready.map((w) => <MenuItem key={w.weekTo} value={w.weekTo}>{weekText(w)}{w.status === 'imported' ? ' · Imported' : ''}</MenuItem>)}
      {!ready.length && <MenuItem value="">No week yet</MenuItem>}
    </TextField>
  );
  const filterPicker = (
    <TextField select size="small" label="Show" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ minWidth: 190 }}>
      {FILTERS.map((f) => <MenuItem key={f.key} value={f.key}>{f.label}{data ? ` (${counts[f.key]})` : ''}</MenuItem>)}
    </TextField>
  );
  const filterControls = (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
      {weekPicker}
      {filterPicker}
      {filtersOn > 0 && <Button onClick={clearFilters} sx={{ textTransform: 'none' }}>Clear</Button>}
    </Stack>
  );

  const actions = (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ justifyContent: { xs: 'flex-start', md: 'flex-end' } }}>
      <Button size="small" variant="outlined" startIcon={<FormatListBulletedRoundedIcon />} onClick={() => setKeywordsOpen(true)} disabled={!meta}
        sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>Keywords{meta ? ` (${meta.keywordCount})` : ''}</Button>
      <ExportOnly>
      <Button size="small" variant="outlined" startIcon={exporting === 'pdf' ? <CircularProgress size={14} /> : <PictureAsPdfRoundedIcon />} onClick={() => void pdf()}
        disabled={!shownWeek || !!exporting} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>PDF</Button>
      <Button size="small" variant="outlined" startIcon={exporting === 'excel' ? <CircularProgress size={14} /> : <TableViewRoundedIcon />} onClick={() => void excel()}
        disabled={!shownWeek || !!exporting} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>Excel</Button>
      </ExportOnly>
      {meta?.canRun && (
        <Tooltip title="The SEO team's weekly Keywords Ranking sheet (Excel), shown here marked Imported">
          <Button size="small" variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={() => setImportOpen(true)}
            sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>Import report</Button>
        </Tooltip>
      )}
      {meta?.canRun && (
        <Tooltip title={fetchWeek ? `Ask Google again for ${weekText(fetchWeek)}` : `Ask Google for ${weekText(meta.due)}`}>
          <span>
            <Button size="small" variant="contained" startIcon={running ? <CircularProgress size={14} color="inherit" /> : <RefreshRoundedIcon />} onClick={() => void runAgain()}
              disabled={running} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>{fetchWeek ? 'Fetch again' : 'Fetch now'}</Button>
          </span>
        </Tooltip>
      )}
    </Stack>
  );

  let body: ReactNode;
  if (!meta) {
    body = metaErr ? <LoadError what="the SEO report" error={/403/.test(metaErr) ? 'This page is for the marketing team and managers.' : metaErr} onRetry={() => void loadMeta()} /> : <CardSkeleton count={4} height={110} />;
  } else if (!shownWeek) {
    body = (
      <EmptyState icon={<TravelExploreRoundedIcon />} title={meta.connection.connected ? 'No week fetched yet' : 'No report yet: Search Console is not connected'}
        message={`${meta.schedule} The next one is ${weekText(meta.due)}, compared with ${prevText(meta.due)}.${meta.connection.connected ? '' : ' Meanwhile, the SEO team\'s weekly Keywords Ranking sheet (Excel) can be imported and shown here.'}`}
        onImport={meta.canRun ? () => setImportOpen(true) : undefined} importLabel="Import report" />
    );
  } else if (dataErr) {
    body = <LoadError what="this week" error={dataErr} onRetry={() => setRetry((n) => n + 1)} />;
  } else if (!data) {
    body = <CardSkeleton count={4} height={110} />;
  } else if (!list.length) {
    body = <EmptyState icon={<TravelExploreRoundedIcon />} title="No keyword fits" message={q ? `Nothing matches "${q}" with "${FILTERS.find((f) => f.key === filter)?.label}".` : `No keyword is "${FILTERS.find((f) => f.key === filter)?.label}" this week.`} />;
  } else {
    body = phone ? <KeywordLines list={list} /> : <KeywordTable list={list} week={data.week} />;
  }

  const chips: { key: Filter; label: string }[] = data ? [
    { key: 'page1', label: `${data.summary.onPage1} on page 1` },
    { key: 'up', label: `${counts.up} moved up` },
    { key: 'down', label: `${counts.down} moved down` },
    { key: 'gone', label: `${counts.gone} disappeared` },
    { key: 'new', label: `${counts.new} new` },
    { key: 'none', label: `${counts.none} not in Google` },
  ] : [];

  return (
    <Box sx={{ pb: 4 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant={phone ? 'h6' : 'h5'} sx={{ fontWeight: 800, lineHeight: 1.2 }}>SEO ranking</Typography>
          <Typography variant="body2" color="text.secondary">
            {meta?.site ?? 'globaltopgroup.com'} on Google Search, week by week{data ? ` · ${data.summary.keywords} keywords` : ''}
          </Typography>
        </Box>
        {actions}
      </Stack>

      {meta && <ConnectionNotice meta={meta} onImport={() => setImportOpen(true)} />}

      {hasBar ? (
        <>
          <InPageBar search>
            <Box sx={{ flex: 1, minWidth: 0 }}><SearchField value={q} onChange={setQ} placeholder="Search keywords or URLs…" width="100%" /></Box>
          </InPageBar>
          <ResponsiveFilters activeCount={filtersOn} onClear={clearFilters} summary={shownWeek ? weekText(shownWeek) : undefined}>{filterControls}</ResponsiveFilters>
        </>
      ) : (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <SearchField value={q} onChange={setQ} placeholder="Search keywords or URLs" width={280} />
          <ResponsiveFilters activeCount={filtersOn} onClear={clearFilters}>{filterControls}</ResponsiveFilters>
        </Stack>
      )}

      {shownWeek?.status === 'imported' && (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
          <Chip size="small" color="info" icon={<UploadFileRoundedIcon />} label="Imported" sx={{ fontWeight: 800 }} />
          <Typography variant="body2" color="text.secondary">
            <b>{weekText(shownWeek)}</b> compared with {prevText(shownWeek)}, the file's dates. Imported {when(shownWeek.ranAt)} from the SEO team's own report, not fetched from Google.
          </Typography>
        </Stack>
      )}
      {shownWeek?.status === 'ready' && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          <b>{weekText(shownWeek)}</b> compared with {prevText(shownWeek)}. Fetched {when(shownWeek.ranAt)}{shownWeek.byHand ? ' by hand' : ''}. Data from Google Search Console, about two days behind.
        </Typography>
      )}
      {lastFailed && lastFailed.weekTo !== shownWeek?.weekTo && (
        <Alert severity="error" sx={{ mb: 1.5 }}>
          {weekText(lastFailed)} could not be fetched on {when(lastFailed.ranAt)}: {failedText(lastFailed.error)}. The app tries again every day at 10:00.
        </Alert>
      )}

      {chips.length > 0 && (
        <Stack direction="row" spacing={1} sx={{ mb: 1.5, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }} role="group" aria-label="Quick filters">
          {chips.map((c) => (
            <Chip key={c.key} label={c.label} onClick={() => setFilter(filter === c.key ? 'all' : c.key)} color={filter === c.key ? 'primary' : 'default'}
              variant={filter === c.key ? 'filled' : 'outlined'} sx={{ fontWeight: 700, flexShrink: 0 }} />
          ))}
        </Stack>
      )}

      {loading && data && <LinearProgress sx={{ mb: 1 }} aria-label="Loading" />}
      {body}

      <SeoKeywordsDialog open={keywordsOpen} onClose={() => setKeywordsOpen(false)} onChanged={() => void loadMeta()} />
      <SeoImportDialog open={importOpen} onClose={() => setImportOpen(false)}
        onImported={(weekTo) => { setImportOpen(false); setWeek(weekTo); void loadMeta(); }} />
      {print && <SeoPrintSheet ref={printRef} sheet={print.sheet} />}
    </Box>
  );
}
