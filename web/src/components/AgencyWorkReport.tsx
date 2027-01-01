import { useCallback } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Button, Chip, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, TextField, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { exportCsv } from '../utils/csvExport';
import { formatDate, formatMoney, formatMoneyShort } from '../utils/format';
import { openStyledReport } from '../utils/saleReports';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import { CellNumber, Fig, Grid, num } from './reportBlocks';
import { RowNoCell, RowNoHead, RowNoText } from './RowNo';
import SearchField, { useTextFilter } from './SearchField';
import { CardSkeleton } from './Skeletons';
import TablePager from './TablePager';
import { WorkListDialog, type WorkListOpen } from './WorkList';
import { WorkFilters, WorkNotes, anyWork, compare, nextSort, sumValue, times, useWorkReport, type Sort, type WorkHead, type WorkSums } from './workReport';
import { ExportOnly } from '../auth/exportAccess';

interface AgencyRow extends WorkSums {
  agencyId: string; code: string; name: string; active: boolean; zone: string | null; level: string | number | null; assigned: string[]; workedBy: string[];
}
interface Report extends WorkHead { rows: AgencyRow[] }

/** The columns in the words of the request: what we did for them, what they did for us. */
const COLS: { key: string; label: string; hint: string }[] = [
  { key: 'call_agency', label: 'We called', hint: 'Calls to the agency: reported by a seller, or connected in the phone log' },
  { key: 'text_agency', label: 'We texted', hint: 'Messages to the agency that a seller reported, and L ticked on the Agency Matrix' },
  { key: 'call_or_text', label: 'Call or text', hint: 'Call / Text activities where nobody chose call or text, C ticked on the Agency Matrix, and appointments by phone that took place' },
  { key: 'visit_agency', label: 'We visited', hint: 'Visits to the agency\'s office: an activity checked in, reported or finished, an appointment to visit them that took place, or V ticked on the Agency Matrix. One visit in more than one place is counted once' },
  { key: 'agency_visits_us', label: 'They visited us', hint: 'Visits of the agency to our office: office visits, reports, showroom appointments that took place and U on the Agency Matrix, each visit once' },
  { key: 'agency_called_us', label: 'They called us', hint: 'Agency Called Us reports, and incoming calls from the agency\'s number' },
  { key: 'agency_texted_us', label: 'They texted us', hint: 'Agency Texted Us reports' },
  { key: 'have_customer', label: 'Brought a customer', hint: 'Visits where the agency brought a customer, Bring Customer appointments that took place and B on the Agency Matrix, each once' },
  { key: 'orientation', label: 'Orientation', hint: 'Project orientations for the agency' },
  { key: 'holding', label: 'Holding', hint: 'Rooms put on hold or reserved through the agency' },
  { key: 'sold', label: 'Sold', hint: 'Rooms sold through the agency, in Mango' },
];
const SHOW = [{ key: '', label: 'All agencies' }, { key: 'work', label: 'With activity' }, { key: 'none', label: 'No activity' }, { key: 'sold', label: 'Sold for us' }];

/**
 * Agency Performance (2026-12-08: "this data is not correct ... search any key words, by seller, show how
 * many times we call them, visit them, they bring us customers, they sold for us, they message us, we
 * message them"). It scored agencies by fields nobody fills in, from plans of every status; it now counts
 * the same records as the Seller Report and KPI, and each number opens them.
 */
export default function AgencyWorkReport() {
  const report = useWorkReport<Report>('/work-ledger/agencies');
  const { data, loading, error, load, filter } = report;
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  // the list behind a number is a step of the history (owner, 2026-12-26): Back closes it, Back from a record opened out of it reopens it
  const [open, setOpen] = usePageState<WorkListOpen | null>('workReport.list', null, { step: true });
  const [show, setShow] = usePageState('agencyWork.show', '');
  const [sort, setSort] = usePageState<Sort>('agencyWork.sort', { key: 'total', desc: true });
  const fields = useCallback((r: AgencyRow) => [r.name, r.code, r.zone, r.level, ...r.assigned, ...r.workedBy, r.active ? null : 'inactive', r.lastDate && formatDate(r.lastDate)], []);
  const search = useTextFilter<AgencyRow>(fields, '', 'agencyWork.q');

  const total = (r: WorkSums) => COLS.reduce((n, c) => n + (r.counts[c.key] ?? 0), 0);
  const valueOf = (r: AgencyRow, key: string) => (key === 'total' ? total(r) : key === 'name' ? r.name : sumValue(r, key));
  const rows = search.filter(data?.rows ?? [])
    .filter((r) => !show || (show === 'sold' ? r.counts.sold > 0 : show === 'work' ? anyWork(r) : !anyWork(r)))
    .sort((a, b) => { const by = compare(valueOf(a, sort.key), valueOf(b, sort.key)); return (sort.desc ? -by : by) || a.name.localeCompare(b.name); });
  const pg = usePagination(rows, 'agency-work');
  const openCount = (c: { key: string; label: string }, a?: AgencyRow) => () =>
    setOpen({ title: a ? `${c.label} · ${a.name}` : c.label, filter: { ...filter, kind: c.key, ...(a ? { agencyId: a.agencyId } : { agenciesOnly: 'true' as const }) } });

  const period = data ? `${formatDate(data.range.from)} – ${formatDate(data.range.to)}` : '';
  const onCsv = () => exportCsv(
    ['Code', 'Agency', 'Zone', 'Level', 'Looked after by', 'Worked on by', ...COLS.map((c) => c.label), 'Sold (THB)', 'Report missing', 'Last activity'],
    rows.map((r) => [r.code, r.name, r.zone ?? '', r.level ?? '', r.assigned.join(', '), r.workedBy.join(', '), ...COLS.map((c) => r.counts[c.key] ?? 0), r.soldValue, r.reportsMissing, r.lastDate ?? '']),
    `agency-performance-${data?.range.from}-to-${data?.range.to}.csv`,
  );
  const onPrint = () => openStyledReport({
    title: 'Agency Performance Report', subtitle: period, note: times(rows.length, 'agency', 'agencies'), rows,
    columns: [
      { label: '#', align: 'center', get: (_r, i) => i + 1 }, { label: 'Agency', get: (r) => `${r.code} — ${r.name}` }, { label: 'Looked after by', get: (r) => r.assigned.join(', ') || '-' },
      ...COLS.map((c) => ({ label: c.label, align: 'center' as const, get: (r: AgencyRow) => r.counts[c.key] || '-' })),
      { label: 'Sold (THB)', align: 'right', get: (r) => (r.soldValue ? num(r.soldValue) : '-') }, { label: 'Last activity', align: 'center', get: (r) => (r.lastDate ? formatDate(r.lastDate) : '-') },
    ],
  });
  const head = (key: string, label: string, hint?: string, words = false) => (
    <TableSortLabel active={sort.key === key} direction={sort.key === key ? (sort.desc ? 'desc' : 'asc') : words ? 'asc' : 'desc'} title={hint} onClick={() => setSort((s) => nextSort(s, key, words))}>{label}</TableSortLabel>
  );
  const zero = <Box component="span" color="text.disabled">0</Box>;
  const firstNo = pg.pager.page * pg.pager.rowsPerPage + 1;

  return (
    <Box>
      <WorkFilters report={report}>
        <SearchField value={search.query} onChange={search.setQuery} placeholder="Search agency, code, zone or seller" width="min(320px, 100%)" />
        <TextField select size="small" label="Show" value={show} onChange={(e) => setShow(e.target.value)} sx={{ minWidth: 150 }}>
          {SHOW.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
        </TextField>
      </WorkFilters>
      {error && !loading && <LoadError what="agency performance" error={error} onRetry={load} />}
      {loading && !data && !error && <CardSkeleton count={8} height={90} />}
      <Box sx={{ height: 4, mb: 1 }}>{loading && data && <LinearProgress />}</Box>
      {data && (
        <Box sx={{ opacity: loading ? 0.6 : 1 }}>
          <WorkNotes data={data} onReload={load} />
          <Box sx={{ mb: 2 }}>
            <Grid min={150}>
              {COLS.map((c) => <Fig key={c.key} label={c.label} value={data.totals.counts[c.key] ?? 0} tone={c.key === 'sold' && data.totals.counts.sold ? '#16a34a' : undefined} onClick={openCount(c)} />)}
              <Fig label="Sold (THB)" value={data.totals.soldValue ? formatMoneyShort(data.totals.soldValue) : 0} tone={data.totals.soldValue ? '#16a34a' : undefined} onClick={openCount({ key: 'sold', label: 'Sold' })} />
            </Grid>
          </Box>
          <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary" role="status">
              {rows.length === data.rows.length ? times(rows.length, 'agency', 'agencies') : `${num(rows.length)} of ${times(data.rows.length, 'agency', 'agencies')}`} · {period}
            </Typography>
            <ExportOnly>
            <Stack direction="row" gap={1}>
              <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={onCsv} disabled={!rows.length}>Export CSV</Button>
              <Button size="small" variant="outlined" onClick={onPrint} disabled={!rows.length}>Print / PDF</Button>
            </Stack>
            </ExportOnly>
          </Stack>
          {!rows.length ? <Paper variant="outlined"><EmptyState title="No agency to show" message="Try other words, other dates or another seller." /></Paper> : phone ? (
            <Stack spacing={1}>
              {pg.pageRows.map((r, i) => (
                <Paper key={r.agencyId} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" gap={0.5}>
                    <RowNoText n={firstNo + i} />
                    <Box sx={{ minWidth: 0 }}>
                      <Link component={RouterLink} to={`/agencies/${r.agencyId}`} fontWeight={700} underline="hover">{r.name}</Link>
                      <Typography variant="body2" color="text.secondary">{[r.code, r.zone, r.assigned.join(', ')].filter(Boolean).join(' · ')}</Typography>
                    </Box>
                  </Stack>
                  {!anyWork(r) ? <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>No activity in these dates.</Typography> : (
                    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, mt: 1, alignItems: 'center' }}>
                      {COLS.filter((c) => r.counts[c.key]).map((c) => [
                        <Typography key={`${c.key}-l`} variant="body2" color="text.secondary">{c.label}</Typography>,
                        <Box key={c.key} sx={{ textAlign: 'right' }}><CellNumber n={r.counts[c.key]} label={`${c.label}: ${r.name}`} onClick={openCount(c, r)} /></Box>,
                      ])}
                      {!!r.soldValue && <><Typography variant="body2" color="text.secondary">Sold (THB)</Typography><Typography fontWeight={700}>{formatMoney(r.soldValue)}</Typography></>}
                      <Typography variant="body2" color="text.secondary">Last activity</Typography><Typography variant="body2" align="right">{formatDate(r.lastDate)}</Typography>
                    </Box>
                  )}
                </Paper>
              ))}
            </Stack>
          ) : (
            <TableContainer id="agency-perf-table" component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
              <Table size="small" sx={{ '& th': { fontWeight: 700, lineHeight: 1.25, verticalAlign: 'bottom' } }}>
                <TableHead>
                  <TableRow>
                    <RowNoHead />
                    <TableCell sx={{ position: 'sticky', left: 0, zIndex: 2, bgcolor: 'background.paper', minWidth: 190 }}>{head('name', 'Agency', undefined, true)}</TableCell>
                    <TableCell sx={{ minWidth: 120 }}>Seller</TableCell>
                    {COLS.map((c) => <TableCell key={c.key} align="right">{head(c.key, c.label, c.hint)}</TableCell>)}
                    <TableCell align="right">{head('soldValue', 'Sold (THB)')}</TableCell>
                    <TableCell align="right">{head('lastDate', 'Last activity')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pg.pageRows.map((r, i) => {
                    const others = r.workedBy.filter((w) => !r.assigned.includes(w));
                    return (
                      <TableRow key={r.agencyId} hover>
                        <RowNoCell n={firstNo + i} />
                        <TableCell sx={{ position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper' }}>
                          <Link component={RouterLink} to={`/agencies/${r.agencyId}`} fontWeight={600} underline="hover">{r.name}</Link>
                          <Typography variant="caption" color="text.secondary" display="block">{[r.code, r.zone, r.level && `Level ${r.level}`].filter(Boolean).join(' · ')}</Typography>
                          {!r.active && <Chip size="small" variant="outlined" label="Inactive" />}
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{r.assigned.join(', ') || '—'}</Typography>
                          {!!others.length && <Typography variant="caption" color="text.secondary">Also {others.join(', ')}</Typography>}
                        </TableCell>
                        {COLS.map((c) => <TableCell key={c.key} align="right">{r.counts[c.key] ? <CellNumber n={r.counts[c.key]} label={`${c.label}: ${r.name}`} onClick={openCount(c, r)} /> : zero}</TableCell>)}
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{r.soldValue ? formatMoney(r.soldValue) : zero}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{r.lastDate ? formatDate(r.lastDate) : '—'}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <TablePager {...pg.pager} />
        </Box>
      )}
      {open && <WorkListDialog open={open} onClose={() => setOpen(null)} />}
    </Box>
  );
}
