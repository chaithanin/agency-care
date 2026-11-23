import { useCallback, useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Button, Alert, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { api, errMsg } from '../api/client';
import { TableSkeletonBlock } from '../components/Skeletons';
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
  availableYears: number[];
  agencies: Agency[];
  grandTotal: { byYear: Record<string, number>; total: number };
  undated: number;
  /** Placed by the Venio mirror's expected close date because the import recorded no deal date. */
  byProxyDate: number;
  /** Dated after today, so in no year column — a performance report covers what has happened. */
  future: number;
  definition: string;
}

/** A blank cell, not a zero. A 0 reads as "we checked and there were none". */
const cell = (n?: number) => (n ? n.toLocaleString('en-US') : '');

export default function AgencyPerformancePage() {
  const [data, setData] = useState<Performance | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Empty means every year — the same convention the endpoint uses, so neither side translates. */
  const [picked, setPicked] = useState<number[]>([]);
  /**
   * The full list of years, kept across reloads.
   *
   * The response carries `availableYears`, but holding only the latest response would make the
   * picker flicker to a skeleton on every change and, worse, a selection that returns no rows
   * would leave nothing to click to get back out of it.
   */
  const [allYears, setAllYears] = useState<number[]>([]);

  const load = useCallback((years: number[]) => {
    setData(null);
    setError(null);
    const q = years.length ? `?years=${years.join(',')}` : '';
    api.get<Performance>(`/agencies/performance${q}`)
      .then((r) => {
        setData(r.data);
        if (r.data.availableYears?.length) setAllYears(r.data.availableYears);
      })
      .catch((e) => setError(errMsg(e)));
  }, []);

  useEffect(() => { load(picked); }, [load, picked]);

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

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
        {/* Just the name (owner, 2026-11-09). It used to carry the span of the years on show,
            which repeated what the picker directly below already says and rewrote itself on every
            click — a heading that moves is a heading people stop reading. */}
        <Typography variant="subtitle1" fontWeight={700}>
          Agency Performance
        </Typography>
        <Box flex={1} />
        <Button size="small" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!data?.agencies.length}>
          Export CSV
        </Button>
      </Stack>

      {/* The definition travels with the figure — the same rule sold-unit counts follow. Without
          it, "80" is a number somebody will act on without knowing whether it counts closed deals. */}
      {/* The server owns the wording as well as the numbers, so there is no second copy here to
          drift from it. While it loads there is simply no definition yet, which is honest. */}
      {data && (
        <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
          {data.definition}
        </Typography>
      )}

      {/*
        The picker renders OUTSIDE the loading and empty branches, deliberately.

        Put it inside and a selection that returns no rows replaces itself with an empty state,
        leaving nothing on screen to click to get back out of it — the reader would have to reload
        the page. It also stops the whole control flickering to a skeleton on every change.

        Nothing selected means every year, which is the same convention the endpoint uses, so
        neither side has to translate the other's idea of "all".
      */}
      {allYears.length > 1 && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={2}>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>YEARS</Typography>
          <ToggleButtonGroup
            size="small"
            value={picked}
            onChange={(_, v: number[]) => setPicked(v)}
            aria-label="Years to show"
            sx={{ flexWrap: 'wrap', gap: 0.5, '& .MuiToggleButton-root': { border: '1px solid', borderColor: 'divider', borderRadius: '999px !important', px: 1.75, py: 0.3, textTransform: 'none' } }}
          >
            {allYears.map((y) => (
              <ToggleButton key={y} value={y} aria-label={`Show ${y}`}>{y}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Button size="small" onClick={() => setPicked([])} disabled={!picked.length}>All years</Button>
          {picked.length > 0 && (
            <Typography variant="caption" color="text.secondary">
              Totals below cover {picked.length === 1 ? 'this year' : 'these years'} only
            </Typography>
          )}
        </Stack>
      )}

      {error ? <LoadError what="the agency performance figures" error={error} onRetry={() => load(picked)} />
        : !data ? <TableSkeletonBlock rows={10} />
        : !data.agencies.length ? (
          <EmptyState
            title={picked.length ? 'No deals in the selected year(s)' : 'No deals to report yet'}
            message={picked.length
              ? 'Pick another year, or choose All years.'
              : 'Figures appear once deals carry a booking date.'}
          />
        ) : (
        <>

      {/* Said out loud rather than left out of the total. These deals exist; this report cannot
          place them in a year, and a reader who is not told will take the Grand Total for the lot. */}
      {/* A proxy the reader has to know about. Those deals came in from Venio, which did not record
          the day the deal was made, so they are placed by the day they were expected to close.
          Close enough to be useful, not the same thing, and silence here would make it look like a
          measured fact. */}
      {data.byProxyDate > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <b>{data.byProxyDate.toLocaleString('en-US')} deal(s) are placed by their expected close
          date</b>, not by a deal date — the Venio import did not record one. Their year is close
          but not exact. Re-importing with a deal date would fix it at the source.
        </Alert>
      )}

      {/* A future year is not a performance figure. Before this, one deal expected to close in
          2027 drew a 2027 column on a report read in 2026 — a column for a year that has not
          happened, which reads as a data fault rather than as one open deal. */}
      {data.future > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{data.future.toLocaleString('en-US')} deal(s) are dated after today</b> — usually a
          deal still open, carrying the date it is expected to close. This report covers work
          already done, so they are in no year column.
        </Alert>
      )}

      {data.undated > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{data.undated.toLocaleString('en-US')} deal(s) carry no date at all</b>, so they sit in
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
        </>
      )}
    </Box>
  );
}
