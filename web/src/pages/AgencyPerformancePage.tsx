import { useCallback, useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Button, Alert,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { api, errMsg } from '../api/client';
import { TableSkeleton } from '../components/Skeletons';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import { businessToday } from '../utils/today';

/**
 * Agency Performance — deals introduced per agency, per year.
 *
 * Built to the sheet the owner already keeps (2026-11-09): agency down the side, years across the
 * top, a Grand Total column and a Grand Total row.
 *
 * The server decides every number and the definition behind them — see
 * `api/src/agency/agency-performance.rules.ts`. This page does no counting of its own, on purpose:
 * a total summed in the browser from rows the server capped or scoped would disagree with the
 * server's own total and nobody could tell which was right.
 */

interface Agency {
  agencyId: string | null;
  name: string;
  byYear: Record<string, number>;
  total: number;
}

interface Performance {
  years: number[];
  agencies: Agency[];
  grandTotal: { byYear: Record<string, number>; total: number };
  undated: number;
  definition: string;
}

/** A blank cell, not a zero. A 0 reads as "we checked and there were none". */
const cell = (n?: number) => (n ? n.toLocaleString('en-US') : '');

export default function AgencyPerformancePage() {
  const [data, setData] = useState<Performance | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    api.get<Performance>('/agencies/performance')
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)));
  }, []);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    const head = ['Agency Name', ...data.years.map(String), 'Grand Total'];
    const body = data.agencies.map((a) => [
      a.name, ...data.years.map((y) => a.byYear[y] ?? ''), a.total,
    ]);
    const total = ['Grand Total', ...data.years.map((y) => data.grandTotal.byYear[y] ?? ''), data.grandTotal.total];
    // Quoted: agency names contain commas ("Siam Luxury Group Co., Ltd.").
    const csv = [head, total, ...body]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    // businessToday(), not toISOString().slice(0,10) — the second is UTC, so an export taken in
    // Bangkok before 07:00 would be filed under yesterday. `business-today.spec.ts` caught this.
    a.download = `agency-performance-${businessToday()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (error) return <LoadError what="the agency performance figures" error={error} onRetry={load} />;
  if (!data) return <TableSkeleton rows={10} />;
  if (!data.agencies.length) {
    return <EmptyState title="No deals to report yet" message="Figures appear once deals carry a booking date." />;
  }

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
        <Typography variant="subtitle1" fontWeight={700}>
          Agency Performance {data.years[0]}–{data.years[data.years.length - 1]}
        </Typography>
        <Box flex={1} />
        <Button size="small" startIcon={<DownloadIcon />} onClick={exportCsv}>Export CSV</Button>
      </Stack>

      {/* The definition travels with the figure — the same rule sold-unit counts follow. Without
          it, "80" is a number somebody will act on without knowing whether it counts closed deals. */}
      <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
        {data.definition}
      </Typography>

      {/* Said out loud rather than left out of the total. These deals exist; this report cannot
          place them in a year, and a reader who is not told will take the Grand Total for the lot. */}
      {data.undated > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{data.undated.toLocaleString('en-US')} deal(s) carry no booking date</b>, so they sit in
          no year column and are not in any total below.
        </Alert>
      )}

      <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 640 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            {/* bgcolor set explicitly: the glass theme makes head cells transparent, which lets
                rows scroll visibly underneath a sticky header. */}
            <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
              <TableCell>Agency Name</TableCell>
              {data.years.map((y) => <TableCell key={y} align="right">{y}</TableCell>)}
              <TableCell align="right">Grand Total</TableCell>
            </TableRow>
            <TableRow sx={{ '& th': { fontWeight: 800, bgcolor: 'background.paper', top: 37 } }}>
              <TableCell component="th">Grand Total</TableCell>
              {data.years.map((y) => (
                <TableCell component="th" key={y} align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {cell(data.grandTotal.byYear[y])}
                </TableCell>
              ))}
              <TableCell component="th" align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {data.grandTotal.total.toLocaleString('en-US')}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.agencies.map((a) => (
              <TableRow key={a.agencyId ?? a.name} hover>
                <TableCell>{a.name}</TableCell>
                {data.years.map((y) => (
                  <TableCell key={y} align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {cell(a.byYear[y])}
                  </TableCell>
                ))}
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {a.total.toLocaleString('en-US')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
