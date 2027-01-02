import { useEffect, useState } from 'react';
import { Box, Button, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { errMsg } from '../../api/client';
import { materials, type SellerMaterials as Report } from '../../api/materialsInventory';
import LoadError from '../LoadError';
import { Fig, Grid, Section, num } from '../reportBlocks';
import { exportCsv } from '../../utils/csvExport';
import { formatMoney } from '../../utils/format';
import { ExportOnly } from '../../auth/exportAccess';

/** What one seller's (or the totals') items read as in one line: "Leaflet A x 40, Standee x 2". */
export function itemsLine(items: { name: string; qty: number }[], max = 3): string {
  const shown = items.slice(0, max).map((i) => `${i.name} x ${num(i.qty)}`);
  return items.length > max ? `${shown.join(', ')} +${items.length - max} more` : shown.join(', ');
}

/**
 * Marketing materials in Seller Report Performance (#34: "materials shown inside seller reports"):
 * what each seller handed out on their visits, and what was delivered to the agencies assigned to
 * them, in the report's dates. The server decides whose rows the reader sees (customer-sight) and
 * whether the value is shown.
 */
export default function SellerMaterials({ filter }: { filter: { from: string; to: string; employeeId?: string; teamId?: string } }) {
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setError('');
    materials.sellerMaterials(filter).then((r) => { if (alive) setData(r); }).catch((e) => { if (alive) { setData(null); setError(errMsg(e)); } });
    return () => { alive = false; };
  }, [filter, tick]);

  if (error) return <Section title="Marketing materials"><LoadError compact what="the materials" error={error} onRetry={() => setTick((t) => t + 1)} /></Section>;
  if (!data) return null;
  const t = data.totals;
  const onCsv = () => exportCsv(
    ['Seller', 'Team', 'Handed out on visits', 'Delivered to their agencies', 'Total', 'Agencies', ...(data.costsShown ? ['Value (THB)'] : []), 'Items'],
    data.sellers.map((s) => [s.name, s.team ?? '', s.handedOut, s.delivered, s.total, s.agencies, ...(data.costsShown ? [s.value ?? 0] : []), itemsLine(s.items, 20)]),
    `seller-materials-${data.range.from}-to-${data.range.to}.csv`,
  );
  return (
    <Section title="Marketing materials" hint="Handed out on each seller's visits, and delivered to the agencies assigned to them. An agency with two sellers counts in both rows, and once in the totals."
      right={<ExportOnly><Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={onCsv} disabled={!data.sellers.length}>Export CSV</Button></ExportOnly>}>
      <Grid>
        <Fig label="Handed out on visits" value={t.handedOut} />
        <Fig label="Delivered to agencies" value={t.delivered} />
        <Fig label="Agencies reached" value={t.agencies} />
        {data.costsShown && <Fig label="Value (THB)" value={t.value ? formatMoney(t.value) : 0} />}
      </Grid>
      {!data.sellers.length ? (
        <Typography color="text.secondary" sx={{ mt: 2 }}>No materials went out for these sellers in these dates.</Typography>
      ) : (
        <TableContainer sx={{ mt: 2, border: 1, borderColor: 'divider', borderRadius: 1.5 }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Seller</TableCell><TableCell align="right">Handed out</TableCell><TableCell align="right">Delivered</TableCell>
              <TableCell align="right">Agencies</TableCell>{data.costsShown && <TableCell align="right">Value (THB)</TableCell>}<TableCell>Items</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {data.sellers.map((s) => (
                <TableRow key={s.employeeId} hover>
                  <TableCell><Typography variant="body2" fontWeight={600}>{s.name}</Typography>{s.team && <Typography variant="caption" color="text.secondary">{s.team}</Typography>}</TableCell>
                  <TableCell align="right">{num(s.handedOut)}</TableCell>
                  <TableCell align="right">{num(s.delivered)}</TableCell>
                  <TableCell align="right">{num(s.agencies)}</TableCell>
                  {data.costsShown && <TableCell align="right">{s.value ? formatMoney(s.value) : '-'}</TableCell>}
                  <TableCell><Typography variant="caption">{itemsLine(s.items)}</Typography></TableCell>
                </TableRow>
              ))}
              {data.rest && data.rest.total > 0 && (
                <TableRow>
                  <TableCell><Typography variant="body2" fontWeight={600}>No seller on the record</Typography></TableCell>
                  <TableCell align="right">{num(data.rest.handedOut)}</TableCell>
                  <TableCell align="right">{num(data.rest.delivered)}</TableCell>
                  <TableCell align="right">{num(data.rest.agencies)}</TableCell>
                  {data.costsShown && <TableCell align="right">{data.rest.value ? formatMoney(data.rest.value) : '-'}</TableCell>}
                  <TableCell><Typography variant="caption">{itemsLine(data.rest.items)}</Typography></TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {t.items.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>By item</Typography>
          <Paper variant="outlined">
            <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} sx={{ p: 1 }}>
              {t.items.map((i) => <Typography key={i.itemId} variant="body2" sx={{ px: 1 }}>{i.name}: <b>{num(i.qty)}</b> {i.unit}</Typography>)}
            </Stack>
          </Paper>
        </Box>
      )}
    </Section>
  );
}
