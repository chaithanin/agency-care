import { useEffect, useState } from 'react';
import {
  Alert, Button, Link as MuiLink, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { api, errMsg } from '../../api/client';
import { exportCsv } from '../../utils/csvExport';
import { TableSkeletonBlock } from '../Skeletons';
import LoadError from '../LoadError';
import EmptyState from '../EmptyState';
import { ExportOnly } from '../../auth/exportAccess';

export interface SellerRow {
  employeeId: string; name: string; code: string; position: string; team: string | null;
  agencies: number; byYear: Record<number, number>; total: number; sold: { customers?: number; deals: number; units: number };
}
interface Answer {
  years: number[]; grandTotal: { byYear: Record<number, number>; total: number }; soldTotal: { customers?: number; deals: number; units: number };
  sellers: SellerRow[]; sellersWithNone: number;
}

const num = (n?: number) => (n ? n.toLocaleString('en-US') : '');

/**
 * Agency performance per seller (owner, 2026-12-15, #30). Each row is the Agency Performance report
 * narrowed to that seller - the same figures the Seller filter shows (GET /agencies/performance/sellers
 * asks the report once per seller). A seller's name opens the agencies behind their row.
 */
export default function PerformanceBySeller({ years, project, onPick }: {
  years: number[]; project: string | null; onPick: (seller: { id: string; name: string }) => void;
}) {
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    const params: Record<string, string> = {};
    if (years.length) params.years = years.join(',');
    if (project) params.project = project;
    api.get<Answer>('/agencies/performance/sellers', { params })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [years, project, reload]);

  if (error) return <LoadError what="the figures per seller" error={error} onRetry={() => setReload((n) => n + 1)} />;
  if (!data) return <TableSkeletonBlock rows={8} />;
  if (!data.sellers.length) return <EmptyState title="No seller has customers in this selection" message="Pick another year or project, or clear the filters." />;

  const download = () => exportCsv(
    ['Seller', 'Code', 'Team', 'Agencies', ...data.years.map(String), 'Grand Total', 'Sold units'],
    data.sellers.map((s) => [s.name, s.code, s.team ?? '', s.agencies, ...data.years.map((y) => s.byYear[y] ?? ''), s.total, s.sold.units]),
    `agency-performance-by-seller${project ? `-${project}` : ''}.csv`,
  );

  return (
    <>
      <Stack direction="row" alignItems="center" gap={1} mb={1}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Each row is this report filtered to one seller's customers (as the seller, not as closer). A customer two sellers share is in both rows,
          so the rows do not add up to the report's Grand Total ({num(data.grandTotal.total) || 0}).
          {data.sellersWithNone > 0 && ` ${data.sellersWithNone} active seller(s) have nothing in this selection and are not listed.`}
        </Typography>
        <ExportOnly><Button size="small" startIcon={<DownloadIcon />} onClick={download}>Export CSV</Button></ExportOnly>
      </Stack>
      {data.years.length === 0 && <Alert severity="info" sx={{ mb: 1 }}>No year column in this selection.</Alert>}
      <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 640 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>No.</TableCell>
              <TableCell sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Seller</TableCell>
              <TableCell sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Team</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Agencies</TableCell>
              {data.years.map((y) => <TableCell key={y} align="right" sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>{y}</TableCell>)}
              <TableCell align="right" sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Grand Total</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700, bgcolor: 'background.paper' }}>Sold units</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.sellers.map((s, i) => (
              <TableRow key={s.employeeId} hover>
                <TableCell>{i + 1}</TableCell>
                <TableCell>
                  <MuiLink component="button" onClick={() => onPick({ id: s.employeeId, name: s.name })} sx={{ fontWeight: 700, textAlign: 'left' }}
                    aria-label={`Show the agencies of ${s.name}`}>{s.name}</MuiLink>
                </TableCell>
                <TableCell>{s.team ?? ''}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(s.agencies)}</TableCell>
                {data.years.map((y) => <TableCell key={y} align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(s.byYear[y])}</TableCell>)}
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{num(s.total)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: 'success.main' }}>{num(s.sold.units)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}
