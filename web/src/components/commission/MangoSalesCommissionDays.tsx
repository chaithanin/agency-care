import { useMemo } from 'react';
import {
  Box, Paper, Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableRow, Typography, useTheme,
} from '@mui/material';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as ReTooltip, XAxis, YAxis } from 'recharts';
import type { SalesCommission, SalesCommissionDay } from '../../api/salesCommission';
import TablePager from '../TablePager';
import { usePagination } from '../../hooks/usePagination';
import { formatMoney } from '../../utils/format';
import { shiftYmd } from '../../utils/today';
import { motionProps } from '../ui/chartMotion';
import { dayLabel, n, shortDayLabel } from './mangoCommissionFormat';

/** 1,250,000 -> "1.3M", 45,000 -> "45k", 800 -> "800": an axis of small amounts never reads "0k, 0k, 0k". */
function axisMoney(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `${Math.round(v / 1e3)}k`;
  return String(Math.round(v));
}

/** A period this short is drawn with its empty days too, so the bars sit where the days are. */
const FILL_DAYS_UP_TO = 92;

/** The days of the chart: every day of a short period, or only the days with bookings. */
function chartDays(days: SalesCommissionDay[], from: string, to: string): { day: string; commission: number; units: number }[] {
  const have = new Map(days.map((d) => [d.day, d]));
  if (from && to && from <= to) {
    const all: string[] = [];
    for (let d = from; d <= to && all.length <= FILL_DAYS_UP_TO; d = shiftYmd(d, 1)) all.push(d);
    if (all.length <= FILL_DAYS_UP_TO) {
      return all.map((d) => ({ day: d, commission: have.get(d)?.commission ?? 0, units: have.get(d)?.units ?? 0 }));
    }
  }
  return days.map((d) => ({ day: d.day, commission: d.commission, units: d.units }));
}

/**
 * Commission day by day, on the date the page counts by: a chart, and the table it is drawn from,
 * newest day first. Direct sales are their own columns - they are sales, but earn no commission.
 */
export default function MangoSalesCommissionDays({ data, from, to }: { data: SalesCommission; from: string; to: string }) {
  const theme = useTheme();
  const newestFirst = useMemo(() => [...data.days].reverse(), [data.days]);
  const pg = usePagination(newestFirst, 'mango-commission-days');
  const chart = useMemo(() => chartDays(data.days, from, to), [data.days, from, to]);
  const anyUnpriced = data.days.some((d) => d.unpriced > 0);
  const anyDirect = data.days.some((d) => d.directUnits > 0);

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle1" fontWeight={800}>Day by day</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        Each booking on its {data.countedBy.toLowerCase()}.
      </Typography>

      {chart.length > 1 && chart.some((c) => c.commission > 0) && (
        <Box sx={{ height: 220, mb: 2 }} role="img" aria-label="Commission per day; the same figures are in the table below">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="day" tickFormatter={shortDayLabel} tick={{ fontSize: 11 }} minTickGap={16} />
              <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11 }} width={48} />
              <ReTooltip
                labelFormatter={(d) => dayLabel(String(d))}
                formatter={(v, _name, item) => [
                  `${formatMoney(Number(v), 2)} · ${n(Number((item?.payload as { units?: number } | undefined)?.units ?? 0))} units`,
                  'Commission',
                ]}
              />
              <Bar {...motionProps(0)} dataKey="commission" fill={theme.palette.primary.main} radius={[3, 3, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </Box>
      )}

      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{data.countedBy}</TableCell>
              <TableCell align="right">Bookings</TableCell>
              <TableCell align="right">Units</TableCell>
              <TableCell align="right">Sales value</TableCell>
              <TableCell align="right">Commission</TableCell>
              {anyUnpriced && <TableCell align="right" title="Bookings through an agent with no link or no agency type: no commission worked out">No rate</TableCell>}
              {anyDirect && <TableCell align="right">Direct units</TableCell>}
              {anyDirect && <TableCell align="right">Direct value</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {pg.pageRows.map((d) => (
              <TableRow key={d.day} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayLabel(d.day)}</TableCell>
                <TableCell align="right">{n(d.rows)}</TableCell>
                <TableCell align="right">{n(d.units)}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(d.value, 2)}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(d.commission, 2)}</TableCell>
                {anyUnpriced && (
                  <TableCell align="right" sx={{ color: d.unpriced ? 'warning.main' : 'text.disabled' }}>{d.unpriced ? n(d.unpriced) : '—'}</TableCell>
                )}
                {anyDirect && <TableCell align="right">{d.directUnits ? n(d.directUnits) : '—'}</TableCell>}
                {anyDirect && <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{d.directUnits ? formatMoney(d.directValue, 2) : '—'}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow sx={{ '& td': { fontWeight: 800, color: 'text.primary', fontSize: 'inherit' } }}>
              <TableCell>Total, {n(data.days.length)} day{data.days.length === 1 ? '' : 's'}</TableCell>
              <TableCell align="right">{n(data.totals.rows)}</TableCell>
              <TableCell align="right">{n(data.totals.units)}</TableCell>
              <TableCell align="right">{formatMoney(data.totals.value, 2)}</TableCell>
              <TableCell align="right">{formatMoney(data.totals.commission, 2)}</TableCell>
              {anyUnpriced && <TableCell align="right">{n(data.totals.needsLink.rows + data.totals.noRate.rows)}</TableCell>}
              {anyDirect && <TableCell align="right">{n(data.direct.units)}</TableCell>}
              {anyDirect && <TableCell align="right">{formatMoney(data.direct.value, 2)}</TableCell>}
            </TableRow>
          </TableFooter>
        </Table>
      </TableContainer>
      <TablePager {...pg.pager} />
    </Paper>
  );
}
