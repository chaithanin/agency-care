import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { errMsg } from '../../api/client';
import { ASSET_CONDITIONS, ASSET_STATUSES, kindLabel, materials, type InventoryReport, type LocationOption, type Named } from '../../api/materialsInventory';
import DateRangeFilter, { presetRange, type DateRange } from '../DateRangeFilter';
import LoadError from '../LoadError';
import { CardSkeleton } from '../Skeletons';
import { Fig, Grid, Section, num } from '../reportBlocks';
import { exportCsv } from '../../utils/csvExport';
import { formatDate, formatDateTime, formatMoney } from '../../utils/format';
import { openStyledReport } from '../../utils/saleReports';
import { usePageState } from '../../hooks/usePageState';
import { ExportOnly } from '../../auth/exportAccess';

const money = (n: number | null | undefined) => (n == null ? '-' : formatMoney(n, 2));

/**
 * Inventory reports (#34: "reports"): what there is and what it is worth, per project, location and
 * supplier; what came in and went out in the period; the assets by status and condition; and the
 * damage of the period. Stock and asset counts are as of now; the movements and the damage are the
 * period's.
 */
export default function MaterialsReportTab({ projects, locations }: { projects: Named[]; locations: LocationOption[] }) {
  const [range, setRange] = usePageState<DateRange>('invReport.range', () => presetRange('this_month'));
  const [projectId, setProjectId] = usePageState('invReport.project', '');
  const [locationId, setLocationId] = usePageState('invReport.location', '');
  const [data, setData] = useState<InventoryReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setLoading(true); setError('');
    materials.report({ from: range.from || undefined, to: range.to || undefined, projectId: projectId || undefined, locationId: locationId || undefined })
      .then(setData).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  }, [range, projectId, locationId]);
  useEffect(load, [load]);

  const period = data ? `${formatDate(data.range.from)} – ${formatDate(data.range.to)}` : '';
  const itemCsv = () => data && exportCsv(
    ['Code', 'Item', 'Kind', 'Project', 'Supplier', 'Unit', 'Unit cost', 'On hand', 'Stock value', 'Received', 'Returned', 'Issued', 'Distributed', 'Written off', 'Written off value', 'Adjusted', 'Assets'],
    data.items.map((r) => [r.code, r.name, kindLabel(r.kind), r.project, r.supplier, r.unit, r.unitCost ?? '', r.onHand, r.stockValue, r.received, r.returned, r.issued, r.distributed, r.writtenOff, r.writtenOffValue, r.adjusted, r.assets]),
    `inventory-report-${data.range.from}-to-${data.range.to}.csv`,
  );
  const itemPrint = () => data && openStyledReport({
    title: 'Marketing materials - stock and movement', subtitle: period, note: `${data.items.length} items · stock value ${money(data.totals.stockValue)} THB`, rows: data.items,
    columns: [
      { label: 'Code', get: (r) => r.code }, { label: 'Item', get: (r) => r.name }, { label: 'Project', get: (r) => r.project },
      { label: 'On hand', align: 'right', get: (r) => num(r.onHand) }, { label: 'Value (THB)', align: 'right', get: (r) => money(r.stockValue) },
      { label: 'In', align: 'right', get: (r) => num(r.received + r.returned) }, { label: 'Out', align: 'right', get: (r) => num(r.issued + r.distributed) },
      { label: 'Damaged', align: 'right', get: (r) => num(r.writtenOff) }, { label: 'Assets', align: 'right', get: (r) => num(r.assets) },
    ],
  });
  const damageCsv = () => data && exportCsv(
    ['When', 'Kind', 'Item code', 'Item', 'Asset tag', 'Location', 'Quantity', 'Value', 'What happened', 'By', 'Photos'],
    data.damage.map((d) => [formatDateTime(d.at), d.kind, d.itemCode, d.itemName, d.tag ?? '', d.location, d.qty, d.value ?? '', d.reason, d.by ?? '', d.photos]),
    `inventory-damage-${data.range.from}-to-${data.range.to}.csv`,
  );

  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <Stack spacing={1}>
          <DateRangeFilter value={range} onChange={setRange} />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <TextField select size="small" label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">All projects</MenuItem><MenuItem value="none">No project</MenuItem>
              {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">All locations</MenuItem>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      </Paper>
      {error && <LoadError what="the inventory report" error={error} onRetry={load} />}
      {loading && !data && !error && <CardSkeleton count={6} height={90} />}
      <Box sx={{ height: 4, mb: 1 }}>{loading && data && <LinearProgress />}</Box>
      {data && (
        <Box sx={{ opacity: loading ? 0.6 : 1 }}>
          <Section title="Stock and value" hint="As of now. The value is on hand x unit cost; an item with no unit cost counts as 0.">
            <Grid>
              <Fig label="Items" value={data.totals.items} />
              <Fig label="On hand (units)" value={data.totals.onHand} />
              <Fig label="Stock value (THB)" value={money(data.totals.stockValue)} />
              <Fig label="Low stock" value={data.totals.low} tone={data.totals.low ? '#ca8a04' : undefined} />
              <Fig label="In stock with no cost" value={data.totals.uncosted} tone={data.totals.uncosted ? '#ca8a04' : undefined} />
              <Fig label="Assets" value={data.totals.assets} />
              <Fig label="Asset value (THB)" value={money(data.totals.assetValue)} />
              <Fig label="Damaged assets" value={data.totals.damagedAssets} tone={data.totals.damagedAssets ? '#dc2626' : undefined} />
            </Grid>
          </Section>
          <Section title="In and out" hint={`${period}. Transfers between locations are not counted.`}>
            <Grid>
              <Fig label="Received" value={data.totals.received} />
              <Fig label="Returned" value={data.totals.returned} />
              <Fig label="Issued" value={data.totals.issued} />
              <Fig label="Distributed" value={data.totals.distributed} />
              <Fig label="Written off as damaged" value={data.totals.writtenOff} tone={data.totals.writtenOff ? '#dc2626' : undefined} />
              <Fig label="Damage value (THB)" value={money(data.totals.writtenOffValue)} />
            </Grid>
          </Section>
          <Section title="By project">
            <GroupTable rows={data.byProject} />
          </Section>
          <Section title="By location">
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Location</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Stock value</TableCell><TableCell align="right">Assets</TableCell></TableRow></TableHead>
                <TableBody>{data.byLocation.map((l) => <TableRow key={l.locationId ?? 'none'}><TableCell>{l.location}</TableCell><TableCell align="right">{num(l.onHand)}</TableCell><TableCell align="right">{money(l.stockValue)}</TableCell><TableCell align="right">{num(l.assets)}</TableCell></TableRow>)}</TableBody>
              </Table>
            </TableContainer>
          </Section>
          <Section title="By supplier">
            <GroupTable rows={data.bySupplier} />
          </Section>
          <Section title="Assets by status and condition">
            <Grid>
              {ASSET_STATUSES.filter((s) => s.key !== 'disposed').map((s) => <Fig key={s.key} label={s.label} value={data.assetsByStatus[s.key] ?? 0} />)}
              {ASSET_CONDITIONS.map((c) => <Fig key={c.key} label={c.label} value={data.assetsByCondition[c.key] ?? 0} tone={(c.key === 'damaged' || c.key === 'broken') && data.assetsByCondition[c.key] ? '#dc2626' : undefined} />)}
            </Grid>
          </Section>
          <Section title="Each item" hint={period}
            right={<ExportOnly><Stack direction="row" gap={1}><Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={itemCsv}>Export CSV</Button><Button size="small" variant="outlined" onClick={itemPrint}>Print / PDF</Button></Stack></ExportOnly>}>
            <TableContainer sx={{ maxHeight: '70vh' }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Item</TableCell><TableCell>Project</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Value</TableCell>
                  <TableCell align="right">In</TableCell><TableCell align="right">Out</TableCell><TableCell align="right">Damaged</TableCell><TableCell align="right">Assets</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {data.items.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell>{r.name}<Typography variant="caption" color="text.secondary" display="block">{r.code} · {kindLabel(r.kind)}</Typography></TableCell>
                      <TableCell>{r.project}</TableCell>
                      <TableCell align="right" sx={{ color: r.low ? 'warning.main' : undefined, fontWeight: 700 }}>{num(r.onHand)}</TableCell>
                      <TableCell align="right">{r.uncosted ? <Typography variant="caption" color="warning.main">no cost</Typography> : money(r.stockValue)}</TableCell>
                      <TableCell align="right">{num(r.received + r.returned)}</TableCell>
                      <TableCell align="right">{num(r.issued + r.distributed)}</TableCell>
                      <TableCell align="right" sx={{ color: r.writtenOff ? 'error.main' : undefined }}>{num(r.writtenOff)}</TableCell>
                      <TableCell align="right">{r.kind === 'asset' ? num(r.assets) : '-'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Section>
          <Section title="Damage" hint={`${period}: stock written off and assets reported damaged.`}
            right={<ExportOnly><Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={damageCsv} disabled={!data.damage.length}>Export CSV</Button></ExportOnly>}>
            {!data.damage.length ? <Typography color="text.secondary">No damage recorded in these dates.</Typography> : (
              <TableContainer>
                <Table size="small">
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <TableCell>When</TableCell><TableCell>Item</TableCell><TableCell>Where</TableCell><TableCell align="right">Qty</TableCell><TableCell align="right">Value</TableCell><TableCell>What happened</TableCell><TableCell>Photos</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {data.damage.map((d) => (
                      <TableRow key={`${d.kind}-${d.id}`}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(d.at)}</TableCell>
                        <TableCell>{d.itemName}<Typography variant="caption" color="text.secondary" display="block">{d.tag ? `Asset ${d.tag}` : d.itemCode}</Typography></TableCell>
                        <TableCell>{d.location || '-'}</TableCell>
                        <TableCell align="right">{d.qty} {d.unit}</TableCell>
                        <TableCell align="right">{money(d.value)}</TableCell>
                        <TableCell>{d.reason}{d.by && <Typography variant="caption" color="text.secondary" display="block">{d.by}</Typography>}</TableCell>
                        <TableCell>{d.photos || '-'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Section>
        </Box>
      )}
    </Box>
  );
}

function GroupTable({ rows }: { rows: InventoryReport['byProject'] }) {
  return (
    <TableContainer>
      <Table size="small">
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
          <TableCell>Name</TableCell><TableCell align="right">Items</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Stock value</TableCell>
          <TableCell align="right">Assets</TableCell><TableCell align="right">Asset value</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key ?? 'none'}>
              <TableCell>{r.name}</TableCell><TableCell align="right">{num(r.items)}</TableCell><TableCell align="right">{num(r.onHand)}</TableCell>
              <TableCell align="right">{money(r.stockValue)}</TableCell><TableCell align="right">{num(r.assets)}</TableCell><TableCell align="right">{money(r.assetValue)}</TableCell>
            </TableRow>
          ))}
          {!rows.length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary">Nothing to show.</Typography></TableCell></TableRow>}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
