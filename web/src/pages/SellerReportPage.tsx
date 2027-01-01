import { useCallback, useState } from 'react';
import {
  Box, Button, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PersonChip from '../components/PersonChip';
import { CellNumber, Fig, Grid, Section, num } from '../components/reportBlocks';
import { RowNoCell, RowNoHead, RowNoText } from '../components/RowNo';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import { CardSkeleton } from '../components/Skeletons';
import WorkList, { WorkListDialog, type WorkListOpen } from '../components/WorkList';
import { WorkFilters, WorkNotes, anyWork, compare, nextSort, sumValue, useWorkReport, type Sort, type WorkHead, type WorkSums } from '../components/workReport';
import { exportCsv } from '../utils/csvExport';
import { formatDate, formatMoney, formatMoneyShort } from '../utils/format';
import { openStyledReport } from '../utils/saleReports';
import SellerMaterials from '../components/inventory/SellerMaterials';
import { usePageState } from '../hooks/usePageState';
import { ExportOnly } from '../auth/exportAccess';

interface SellerRow extends WorkSums { employeeId: string; name: string; code: string | null; position: string | null; team: string | null; teamId: string | null; photoUrl: string | null }
interface Report extends WorkHead { sellers: SellerRow[]; rest: WorkSums & { names: string[] } }
interface Who { id: string; name: string }

/** The order of the request: what we do, what they do, the customers, the rooms. */
const ORDER = [
  'call_agency', 'text_agency', 'call_or_text', 'visit_agency', 'agency_visits_us', 'agency_called_us', 'agency_texted_us', 'have_customer', 'old_customer',
  'orientation', 'new_agency', 'holding', 'cancel_holding', 'sold', 'cancelled_sale',
];
const TONE: Record<string, string> = { sold: '#16a34a', holding: '#ca8a04', cancel_holding: '#dc2626', cancelled_sale: '#dc2626', have_customer: '#2563eb' };

/**
 * Seller Report Performance (2026-12-08: "copy this report dashboard and make another one ... seller
 * report performance: call agency, text agency, visit agency office, agency visit us, agency call us,
 * agency text us, have customer, sold, holding, cancel holding, orientation, old customer, link all the
 * data"). The look of "Visitors at the office" in the Manager Report; every number opens its records.
 */
export default function SellerReportPage() {
  const report = useWorkReport<Report>('/work-ledger/sellers');
  const { data, loading, error, load, filter } = report;
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [open, setOpen] = useState<WorkListOpen | null>(null);
  const [sort, setSort] = usePageState<Sort>('sellerReport.sort', { key: 'name', desc: false });
  const fields = useCallback((r: SellerRow) => [r.name, r.code, r.position, r.team], []);
  const search = useTextFilter<SellerRow>(fields, '', 'sellerReport.q');

  const kinds = data ? [...data.kinds].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key)) : [];
  // a column with nothing in it for anybody is only width; the tiles above keep its zero
  const cols = data ? kinds.filter((k) => data.totals.counts[k.key]) : [];
  const rows = search.filter(data?.sellers ?? []).slice().sort((a, b) => {
    const by = sort.key === 'name' ? compare(a.name, b.name) : compare(sumValue(a, sort.key), sumValue(b, sort.key));
    return (sort.desc ? -by : by) || a.name.localeCompare(b.name);
  });
  const openKind = (k: { key: string; label: string }, who?: Who) => () =>
    setOpen({ title: who ? `${k.label} · ${who.name}` : k.label, filter: { ...filter, kind: k.key, ...(who ? { employeeId: who.id } : {}) } });
  const openMissing = (who?: Who) => () =>
    setOpen({ title: who ? `Report missing · ${who.name}` : 'Report missing', filter: { ...filter, report: 'missing', ...(who ? { employeeId: who.id } : {}) } });

  const period = data ? `${formatDate(data.range.from)} – ${formatDate(data.range.to)}` : '';
  const exportRows = () => [...rows, ...(data && !search.active && anyWork(data.rest) ? [{ ...data.rest, name: 'No seller on the record', team: null }] : [])];
  const onCsv = () => exportCsv(
    ['Seller', 'Team', ...kinds.map((k) => k.label), 'Sold (THB)', 'Report missing', 'Last activity'],
    exportRows().map((r) => [r.name, r.team ?? '', ...kinds.map((k) => r.counts[k.key] ?? 0), r.soldValue, r.reportsMissing, r.lastDate ?? '']),
    `seller-report-${data?.range.from}-to-${data?.range.to}.csv`,
  );
  const onPrint = () => openStyledReport({
    title: 'Seller Report Performance', subtitle: period, note: `${rows.length} sellers`, rows: exportRows(),
    columns: [
      { label: 'Seller', get: (r) => r.name }, ...cols.map((k) => ({ label: k.label, align: 'center' as const, get: (r: SellerRow) => r.counts[k.key] || '-' })),
      { label: 'Sold (THB)', align: 'right', get: (r) => (r.soldValue ? num(r.soldValue) : '-') }, { label: 'Report missing', align: 'center', get: (r) => r.reportsMissing || '-' },
    ],
  });

  const zero = <Box component="span" color="text.disabled">0</Box>;
  const kindCell = (s: WorkSums, k: { key: string; label: string }, who: Who) =>
    (s.counts[k.key] ? <CellNumber n={s.counts[k.key]} label={`${k.label} of ${who.name}`} onClick={openKind(k, who)} /> : zero);
  const missingCell = (s: WorkSums, who: Who) => (s.reportsMissing ? (
    <CellNumber n={s.reportsMissing} label={`missing reports of ${who.name}`} onClick={openMissing(who)}><Box component="span" color="error.main">{num(s.reportsMissing)}</Box></CellNumber>
  ) : zero);
  const sticky = { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper' } as const;

  return (
    <Box>
      <WorkFilters report={report} />
      {error && !loading && <LoadError what="the seller report" error={error} onRetry={load} />}
      {loading && !data && !error && <CardSkeleton count={8} height={90} />}
      <Box sx={{ height: 4, mb: 1 }}>{loading && data && <LinearProgress />}</Box>
      {data && (
        <Box sx={{ opacity: loading ? 0.6 : 1 }}>
          <WorkNotes data={data} onReload={load} />
          <Section title="Seller report performance" hint={`${period}. Press a number to see the records and what the seller wrote.`}>
            <Grid>
              {kinds.map((k) => (
                <Fig key={k.key} label={k.label} value={data.totals.counts[k.key] ?? 0} tone={data.totals.counts[k.key] ? TONE[k.key] : undefined} onClick={openKind(k)} />
              ))}
              <Fig label="Sold (THB)" value={data.totals.soldValue ? formatMoneyShort(data.totals.soldValue) : 0} tone={data.totals.soldValue ? TONE.sold : undefined} onClick={openKind({ key: 'sold', label: 'Sold' })} />
              <Fig label="Report missing" value={data.totals.reportsMissing} tone={data.totals.reportsMissing ? '#dc2626' : undefined} onClick={openMissing()} />
            </Grid>
          </Section>

          <Section title="Each seller" hint="Work that two sellers did together is in both rows, and once in the totals above."
            right={(
              <ExportOnly><Stack direction="row" gap={1}>
                <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={onCsv} disabled={!rows.length}>Export CSV</Button>
                <Button size="small" variant="outlined" onClick={onPrint} disabled={!rows.length}>Print / PDF</Button>
              </Stack></ExportOnly>
            )}>
            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1.5 }}>
              <SearchField value={search.query} onChange={search.setQuery} placeholder="Search seller, code or team" />
              {search.active && <Typography variant="body2" color="text.secondary" role="status">{rows.length} of {data.sellers.length}</Typography>}
            </Stack>
            {!data.sellers.length ? <EmptyState title="No seller to show" message="Choose another team or seller." /> : phone ? (
              <Stack spacing={1}>
                {rows.map((r, i) => {
                  const who = { id: r.employeeId, name: r.name };
                  return (
                    <Paper key={r.employeeId} variant="outlined" sx={{ p: 1.5 }}>
                      <Stack direction="row" alignItems="center" gap={0.5}><RowNoText n={i + 1} /><PersonChip name={r.name} sub={r.team} photoUrl={r.photoUrl} size={36} bold /></Stack>
                      {!anyWork(r) && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Nothing recorded in these dates.</Typography>}
                      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, mt: 1, alignItems: 'center' }}>
                        {cols.filter((k) => r.counts[k.key]).map((k) => [
                          <Typography key={`${k.key}-l`} variant="body2" color="text.secondary">{k.label}</Typography>,
                          <Box key={k.key} sx={{ textAlign: 'right' }}>{kindCell(r, k, who)}</Box>,
                        ])}
                        {!!r.soldValue && <><Typography variant="body2" color="text.secondary">Sold (THB)</Typography><Typography fontWeight={700}>{formatMoney(r.soldValue)}</Typography></>}
                        {!!r.reportsMissing && <><Typography variant="body2" color="error">Report missing</Typography><Box sx={{ textAlign: 'right' }}>{missingCell(r, who)}</Box></>}
                      </Box>
                    </Paper>
                  );
                })}
                {!rows.length && <EmptyState title="No matching seller" message="Try another name, or clear the search." />}
              </Stack>
            ) : (
              <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, maxHeight: '75vh' }}>
                <Table size="small" stickyHeader sx={{ '& th': { fontWeight: 700, lineHeight: 1.25, verticalAlign: 'bottom' } }}>
                  <TableHead>
                    <TableRow>
                      <RowNoHead />
                      <TableCell sx={{ position: 'sticky', left: 0, zIndex: 4, minWidth: 170 }}>
                        <TableSortLabel active={sort.key === 'name'} direction={sort.key === 'name' && sort.desc ? 'desc' : 'asc'} onClick={() => setSort((s) => nextSort(s, 'name', true))}>Seller</TableSortLabel>
                      </TableCell>
                      {[...cols, { key: 'soldValue', label: 'Sold (THB)', counts: 'The value of the rooms sold.' }, { key: 'reportsMissing', label: 'Report missing', counts: 'Work that was done and has no report.' }].map((k) => (
                        <TableCell key={k.key} align="right" title={k.counts}>
                          <TableSortLabel active={sort.key === k.key} direction={sort.key === k.key && !sort.desc ? 'asc' : 'desc'} onClick={() => setSort((s) => nextSort(s, k.key))}>{k.label}</TableSortLabel>
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((r, i) => {
                      const who = { id: r.employeeId, name: r.name };
                      return (
                        <TableRow key={r.employeeId} hover>
                          <RowNoCell n={i + 1} />
                          <TableCell sx={sticky}><PersonChip name={r.name} sub={r.team} photoUrl={r.photoUrl} size={32} bold /></TableCell>
                          {cols.map((k) => <TableCell key={k.key} align="right">{kindCell(r, k, who)}</TableCell>)}
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{r.soldValue ? formatMoney(r.soldValue) : zero}</TableCell>
                          <TableCell align="right">{missingCell(r, who)}</TableCell>
                        </TableRow>
                      );
                    })}
                    {!rows.length && <NoMatchRow query={search.query} cols={cols.length + 4} what="seller" onClear={() => search.setQuery('')} />}
                    {!search.active && anyWork(data.rest) && (
                      <TableRow hover>
                        <TableCell />
                        <TableCell sx={sticky}>
                          <Typography variant="body2" fontWeight={600}>No seller on the record</Typography>
                          {!!data.rest.names.length && <Typography variant="caption" color="text.secondary">{data.rest.names.slice(0, 4).join(', ')}{data.rest.names.length > 4 ? ' …' : ''}</Typography>}
                        </TableCell>
                        {cols.map((k) => <TableCell key={k.key} align="right">{kindCell(data.rest, k, { id: 'none', name: 'no seller on the record' })}</TableCell>)}
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{data.rest.soldValue ? formatMoney(data.rest.soldValue) : zero}</TableCell>
                        <TableCell align="right">{missingCell(data.rest, { id: 'none', name: 'no seller on the record' })}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Section>

          {/* #34 (owner 2026-12-15): the marketing materials each seller handed out or had delivered */}
          <SellerMaterials filter={filter} />

          <Section title="Everything they did" hint="Every record behind the numbers above, newest first. The search looks in the agency, the customer, the seller, the room and the report.">
            <WorkList filter={filter} />
          </Section>
        </Box>
      )}
      {open && <WorkListDialog open={open} onClose={() => setOpen(null)} />}
    </Box>
  );
}
