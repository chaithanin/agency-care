import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, Box, Button, Drawer, IconButton, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Tab, Tabs, Tooltip, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import GridOnRoundedIcon from '@mui/icons-material/GridOnRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import { errMsg } from '../api/client';
import { FILTER_KEYS, downloadExport, getOverview, type IntelFilters, type OverviewAnswer } from '../api/intelligence';
import { countActive } from '../components/ResponsiveFilters';
import SearchField from '../components/SearchField';
import { InPageBar, useHasPageBar, useTabInView } from '../components/pageBar/PageBar';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';
import { useDebounced } from '../hooks/useDebounced';
import { useRegisterExport } from '../context/ExportContext';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { formatDate, formatDateTime } from '../utils/format';
import { IntelProvider, NotesBox, SeesChip, type IntelCtx } from '../components/intelligence/IntelBlocks';
import IntelFilterPanel, { LABELS } from '../components/intelligence/IntelFilterPanel';
import { RecordsDialog } from '../components/intelligence/IntelRecords';
import { useIntelFilters } from '../components/intelligence/useIntelFilters';
import { SEES_LABEL, drillFilters, filtersLine, type Drill, shortRange } from '../components/intelligence/intelModel';
import { THAI_PDF_NOTE, exportOverviewPdf, overviewParts, printOverview } from '../components/intelligence/intelExports';
import { forgetPeeks } from '../components/intelligence/IntelPeek';
import {
  CommunicationSection, CustomersSection, JourneySection, OverviewSection, TasksSection, VisitsSection,
} from '../components/intelligence/sectionsActivity';
import {
  AgenciesSection, HoldingsSection, ProjectsSection, SalesSection, SellersSection,
} from '../components/intelligence/sectionsBusiness';
import { ExportOnly } from '../auth/exportAccess';

/**
 * The Management Dashboard (owner, 2026-12-24): one page over every activity, customer, holding,
 * reservation, sale and task, read through one set of filters, where every graph, statistic and
 * number opens the records behind it and the records can be acted on in place.
 *
 * Management sees the whole company, a team leader their team, a salesperson their own work (the
 * API decides, and says which: `sees`) - the same page, under "My Dashboard" in the sales menu.
 *
 * What is remembered, per history entry (usePageState): every filter (also in the address, so a
 * link carries it), the section open, and the records open over it with their search and how many
 * pages were read. Back from a record lands on the same section with the same list open.
 */

const SECTIONS = [
  { key: 'overview', label: 'Overview' },
  { key: 'communication', label: 'Communication' },
  { key: 'visits', label: 'Visits' },
  { key: 'customers', label: 'Customers' },
  { key: 'projects', label: 'Projects' },
  { key: 'holdings', label: 'Holdings & Reservations' },
  { key: 'sales', label: 'Sales' },
  { key: 'agencies', label: 'Agencies' },
  { key: 'sellers', label: 'Salespeople' },
  { key: 'journey', label: 'Customer Journey' },
  { key: 'tasks', label: 'Tasks' },
] as const;
type SectionKey = (typeof SECTIONS)[number]['key'];

const BODY: Record<SectionKey, () => JSX.Element> = {
  overview: OverviewSection, communication: CommunicationSection, visits: VisitsSection, customers: CustomersSection,
  projects: ProjectsSection, holdings: HoldingsSection, sales: SalesSection, agencies: AgenciesSection, sellers: SellersSection,
  journey: JourneySection, tasks: TasksSection,
};

export default function ManagementDashboardPage() {
  const { filters, set, clear, defaultRange } = useIntelFilters();
  const [section, setSection] = usePageState<SectionKey>('mgmt.section', 'overview', { url: 'section' });
  // on a phone the search, the dates and filters and the tabs are in the page bar (owner, 2026-12-29)
  const hasBar = useHasPageBar();
  const sectionLabel = SECTIONS.find((s) => s.key === section)?.label ?? '';
  const barTabs = useTabInView(section);
  const [drill, setDrill] = usePageState<Drill | null>('mgmt.drill', null, { step: true });
  const [drillQ, setDrillQ] = usePageState('mgmt.drillQ', '');
  const [drillPages, setDrillPages] = usePageState('mgmt.drillPages', 1);

  const [data, setData] = useState<OverviewAnswer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const [asOf, setAsOf] = useState<Date | null>(null);
  // what was saved is read again: the page, and the boxes numbers open under the mouse
  const reload = useCallback(() => { forgetPeeks(); setNonce((n) => n + 1); }, []);

  // The figures are read again when the filters settle; what was on screen stays while they load.
  const ask = useDebounced(JSON.stringify(filters), 350);
  const settled = useMemo(() => JSON.parse(ask) as typeof filters, [ask]);
  const live = useRef(0);
  useEffect(() => {
    const ac = new AbortController();
    const mine = ++live.current;
    setLoading(true); setError('');
    getOverview(settled, ac.signal)
      .then((d) => { if (mine === live.current) { setData(d); setAsOf(new Date()); } })
      .catch((e) => { if (mine === live.current && !ac.signal.aborted) setError(errMsg(e)); })
      .finally(() => { if (mine === live.current) setLoading(false); });
    return () => ac.abort();
  }, [settled, nonce]);

  const open = useCallback((d: Drill) => { setDrillQ(''); setDrillPages(1); setDrill(d); }, [setDrill, setDrillQ, setDrillPages]);
  const ctx: IntelCtx | null = useMemo(() => (data ? { data, filters: settled, open, reload } : null), [data, settled, open, reload]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from: filters.from ?? '', to: filters.to ?? '' }, set: (d) => set({ from: d.from, to: d.to }) },
    seller: { people: data?.choices.sellers, current: filters.sellerId || null, set: (id) => set({ sellerId: id ?? '' }) },
  });

  const self = data?.sees === 'self';
  const title = self ? 'My Dashboard' : 'Management Dashboard';
  const range = `${formatDate(settled.from)} – ${formatDate(settled.to)}`;
  const meta = () => ({
    title, range, sees: data ? SEES_LABEL[data.sees] : '', asOf: formatDateTime((asOf ?? new Date()).toISOString()),
    filters: filtersLine({ ...settled, from: '', to: '' }, data?.choices ?? null, LABELS),
  });
  const narrowing = drill ? filtersLine(drillFilters(settled, drill.narrow, drill.dates), data?.choices ?? null, LABELS) : '';

  // the top bar's Export: the headline figures of what is on screen
  const head = data ? overviewParts(data)[0] : null;
  useRegisterExport(head ? { title: `${title}: ${head.title} (${range})`, columns: head.head, rows: head.body } : null, [data, range, title]);

  const Body = BODY[section] ?? OverviewSection;
  return (
    <Box sx={{ maxWidth: 1480, mx: 'auto' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'flex-start' }} justifyContent="space-between" sx={{ mb: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="h5" component="h1" fontWeight={800}>{title}</Typography>
            {data && <SeesChip sees={data.sees} />}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {range}
            {asOf && <> · figures as of {formatDateTime(asOf.toISOString())}</>}
            {' · '}press any number or bar for the records behind it
          </Typography>
        </Box>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Tooltip title="Read the figures again">
            <span>
              <IconButton aria-label="Refresh" onClick={reload} disabled={loading}><RefreshRoundedIcon /></IconButton>
            </span>
          </Tooltip>
          <ExportOnly><ReportExports data={data} filters={settled} meta={meta} /></ExportOnly>
        </Stack>
      </Stack>

      {!hasBar && <IntelFilterPanel filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={data?.choices ?? null} />}

      {data && <NotesBox notes={data.notes} />}

      {hasBar ? (
        <>
          {/* the bar's first row: this tab's search beside the dates and filters; the tabs under it */}
          <InPageBar search>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <SearchField value={filters.q ?? ''} onChange={(q) => set({ q })} placeholder={`Search ${sectionLabel.toLowerCase()}…`} width="100%" />
            </Box>
            <FiltersInTabs filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={data?.choices ?? null}
              section={section} sectionLabel={sectionLabel} inBar />
          </InPageBar>
          <InPageBar below>
            <Box ref={barTabs} sx={{ position: 'relative' }}>
          <Tabs value={section} onChange={(_, v: SectionKey) => setSection(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile
            aria-label="Dashboard sections" sx={{ flex: 1, minWidth: 0, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 44 } }}>
            {SECTIONS.map((s) => <Tab key={s.key} value={s.key} label={s.label} id={`mgmt-tab-${s.key}`} aria-controls="mgmt-section" />)}
          </Tabs>
              {loading && data && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 }} aria-label="Reading the figures" />}
            </Box>
          </InPageBar>
        </>
      ) : (
        <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2, position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.default', display: 'flex', alignItems: 'center' }}>
          {/* the dates and filters, always at hand while the page scrolls (owner, 2026-12-29) */}
          <FiltersInTabs filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={data?.choices ?? null}
            section={section} sectionLabel={sectionLabel} />
          <Tabs value={section} onChange={(_, v: SectionKey) => setSection(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile
            aria-label="Dashboard sections" sx={{ flex: 1, minWidth: 0, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 44 } }}>
            {SECTIONS.map((s) => <Tab key={s.key} value={s.key} label={s.label} id={`mgmt-tab-${s.key}`} aria-controls="mgmt-section" />)}
          </Tabs>
          {loading && data && <LinearProgress sx={{ position: 'absolute', left: 0, right: 0, bottom: -1, height: 2 }} aria-label="Reading the figures" />}
        </Box>
      )}

      <Box id="mgmt-section" role="tabpanel" aria-labelledby={`mgmt-tab-${section}`}>
        {error && <Box sx={{ mb: 2 }}><LoadError what="the dashboard" error={error} onRetry={reload} /></Box>}
        {!data ? (!error && <CardSkeleton count={6} height={120} />) : ctx && (
          <IntelProvider value={ctx}>
            <Body />
          </IntelProvider>
        )}
      </Box>

      <RecordsDialog drill={drill} base={settled} search={drillQ} onSearch={setDrillQ} pages={drillPages} onPages={setDrillPages}
        onClose={() => setDrill(null)} onChanged={reload} narrowing={narrowing} />
    </Box>
  );
}

const shortDay = (d?: string) => (d ? formatDate(`${d}T00:00:00+07:00`, { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' }) : '');


/**
 * The dates and filters at the start of the tab bar, which stays at the top while the page scrolls
 * (owner, 2026-12-29, a phone screenshot of the Communication tab: "show here in the menu that you
 * can choose the search dates or choose filter search, so it is easy to look at the information every
 * time"). The button says the dates on screen and how many filters are on; it opens the same filters
 * as the panel above the page, which work as they choose: the figures follow at once.
 *
 * Plain state, not a step of the history: it holds choices, which are remembered themselves
 * (useIntelFilters), not records to come Back to.
 */
function FiltersInTabs({ filters, set, clear, defaultRange, choices, section, sectionLabel, inBar = false }: {
  filters: IntelFilters;
  set: (part: IntelFilters) => void;
  clear: () => void;
  defaultRange: { from: string; to: string };
  choices: OverviewAnswer['choices'] | null;
  /** The tab on screen: its own filters come first in the sheet ("Yes, per tab", owner 2026-12-29). */
  section: string;
  sectionLabel: string;
  /** In the page bar, beside the search: the search is not in the sheet a second time. */
  inBar?: boolean;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [open, setOpen] = useState(false);
  const count = countActive(...FILTER_KEYS.filter((k) => k !== 'from' && k !== 'to').map((k) => filters[k]));
  const days = inBar ? shortRange(filters.from, filters.to)
    : filters.from === filters.to ? shortDay(filters.from) : `${shortDay(filters.from)} – ${shortDay(filters.to)}`;
  return (
    <>
      <Button size="small" variant="outlined" onClick={() => setOpen(true)} aria-haspopup="dialog"
        aria-label={`Dates and filters: ${days}${count ? `, ${count} filter${count === 1 ? '' : 's'} on` : ''}`}
        startIcon={<Badge color="primary" badgeContent={count} invisible={!count}><TuneRoundedIcon /></Badge>}
        sx={inBar
          ? { flexShrink: 0, minHeight: 40, textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap', borderRadius: 999, bgcolor: 'background.paper' }
          : { flexShrink: 0, mr: 1, ml: 0.5, my: 0.5, textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap', borderRadius: 999 }}>
        {days || 'Dates and filters'}
      </Button>
      <Drawer anchor={phone ? 'bottom' : 'right'} open={open} onClose={() => setOpen(false)}
        PaperProps={{ sx: phone
          ? { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '88vh' }
          : { width: 460, maxWidth: '100vw' } }}>
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>Dates and filters</Typography>
          <IconButton aria-label="Close dates and filters" onClick={() => setOpen(false)}><CloseRoundedIcon /></IconButton>
        </Stack>
        <Box sx={{ p: 2, overflowY: 'auto' }}>
          <IntelFilterPanel inSheet filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={choices}
            section={section} sectionLabel={sectionLabel} withSearch={!inBar} />
        </Box>
        <Stack direction="row" gap={1} sx={{ p: 2, pt: 1, borderTop: 1, borderColor: 'divider' }}>
          <Button onClick={clear} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }} disabled={!count && filters.from === defaultRange.from && filters.to === defaultRange.to}>Clear all</Button>
          <Button fullWidth variant="contained" onClick={() => setOpen(false)}>Show results</Button>
        </Stack>
      </Drawer>
    </>
  );
}

/** The whole report: Excel from the server (every section a sheet), PDF made here, or printed. */
function ReportExports({ data, filters, meta }: {
  data: OverviewAnswer | null;
  filters: Parameters<typeof downloadExport>[3];
  meta: () => { title: string; range: string; sees: string; asOf: string; filters: string };
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const file = `management-dashboard-${filters.from ?? ''}-${filters.to ?? ''}`.replace(/-+$/, '');
  const excel = async () => {
    setMenu(null); setBusy(true);
    try { await downloadExport('xlsx', 'summary', null, filters, file); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const pdf = () => {
    setMenu(null);
    if (!data || exportOverviewPdf(data, meta(), file) === 'saved') return;
    if (printOverview(data, meta()).ok) toast.info(THAI_PDF_NOTE); else toast.error('Allow pop-ups for this site to print.');
  };
  const print = () => { setMenu(null); if (data && !printOverview(data, meta()).ok) toast.error('Allow pop-ups for this site to print.'); };
  return (
    <>
      <Button variant="outlined" startIcon={<FileDownloadRoundedIcon />} disabled={!data || busy} onClick={(e) => setMenu(e.currentTarget)} aria-haspopup="menu"
        sx={{ display: { xs: 'inline-flex', sm: 'none' } }}>
        {busy ? 'Preparing…' : 'Report'}
      </Button>
      <Stack direction="row" gap={1} sx={{ display: { xs: 'none', sm: 'flex' } }}>
        <Button variant="outlined" startIcon={<GridOnRoundedIcon />} disabled={!data || busy} onClick={() => void excel()}>{busy ? 'Preparing…' : 'Excel report'}</Button>
        <Button variant="outlined" startIcon={<PictureAsPdfRoundedIcon />} disabled={!data} onClick={pdf}>PDF report</Button>
        <Button variant="outlined" startIcon={<PrintRoundedIcon />} disabled={!data} onClick={print}>Print</Button>
      </Stack>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => void excel()}><ListItemIcon><GridOnRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Excel report</ListItemText></MenuItem>
        <MenuItem onClick={pdf}><ListItemIcon><PictureAsPdfRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>PDF report</ListItemText></MenuItem>
        <MenuItem onClick={print}><ListItemIcon><PrintRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Print</ListItemText></MenuItem>
      </Menu>
    </>
  );
}
