import { useMemo } from 'react';
import { Box, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography, Paper, useTheme, type Theme } from '@mui/material';
import { CellNumber, Empty, num } from '../reportBlocks';
import StaffName from '../StaffName';
import { formatMoney } from '../../utils/format';
import { DAY_PARTS, type Bar, type ChartParts, type DayActivity, type DayActivityAnswer, type DayPart, type IntelFilters, type SellerActivityRow } from '../../api/intelligence';
import { Panel, drillOf, money, useIntel } from './IntelBlocks';
import { Columns, type Series } from './IntelCharts';
import { SERIES, dayLabel, extraOf, narrowBy } from './intelModel';
import type { Drill } from './intelModel';

/**
 * Sales activity day by day, and who was in charge of it, on the Visits tab (owner, 2026-12-26, a
 * screenshot of its "Day by day" chart: "Please fix this report to add sale. Holding. Bring customer. And
 * show also whom assigned on this activities so we can see clearly the amount figures and whom assigned in
 * charge of this activities. Report need to be improved as professionally so we can understand the
 * performance of sales team and their agency and sales activities").
 *
 * Five parts a day - our visits to agencies, the agencies' visits to us, the customers agencies brought,
 * the holds placed and the units sold - counted by the server from the dashboard's own records
 * (api/src/intelligence/intelligence.day-activity.ts). Hovering a day names the salespeople of each part,
 * with their faces; under the chart the same records a row per salesperson. Every part and every number
 * opens the records it counts.
 */

/** A part's words, colour and the records it opens. */
interface PartInfo {
  label: string;
  /** The column of the salesperson table. */
  short: string;
  /** What a record of the part is, for the drill's title. */
  what: string;
  figure: Drill['figure'];
  key: string | null;
}

export const DAY_PART_INFO: Record<DayPart, PartInfo> = {
  visits: { label: 'We visited agencies', short: 'We visited', what: 'Visits to agencies', figure: 'visits', key: null },
  visitedUs: { label: 'Agencies visited us', short: 'Visited us', what: 'Agencies visited us', figure: 'visited_us', key: null },
  customers: { label: 'Customers brought', short: 'Customers', what: 'Customers brought by agencies', figure: 'customers', key: null },
  // the holds on the board now that were placed on those dates (the records key `placed`)
  holds: { label: 'Holds placed', short: 'Holds', what: 'Holds placed', figure: 'holdings', key: 'placed' },
  sales: { label: 'Units sold', short: 'Units sold', what: 'Units sold', figure: 'sales', key: null },
};

function usePartColors(): Record<DayPart, string> {
  const theme = useTheme();
  return { visits: theme.palette.primary.main, visitedUs: SERIES[1], customers: SERIES[2], holds: SERIES[3], sales: '#7C3AED' };
}

const dayBar = (d: DayActivity): Bar => ({
  key: d.day, label: d.day, value: DAY_PARTS.reduce((n, p) => n + d.counts[p], 0), extra: { ...d.counts, salesValue: d.salesValue },
});

/** The salespeople of one part of a day, with their faces and how many each. */
function PartPeople({ parts }: { parts: ChartParts }) {
  if (!parts.parts.length) return null;
  return (
    <Stack direction="row" gap={0.75} rowGap={0.25} flexWrap="wrap" sx={{ pl: 2, mt: 0.25 }}>
      {parts.parts.map((p) => (
        <Stack key={p.id || 'nobody'} direction="row" alignItems="center" gap={0.25}>
          {p.id ? <StaffName name={p.label} employeeId={p.id} size={18} variant="caption" />
            : <Typography variant="caption" color="text.secondary">{p.label}</Typography>}
          <Typography variant="caption" color="text.secondary" fontWeight={700}>{num(p.value)}</Typography>
        </Stack>
      ))}
      {parts.more && (
        <Typography variant="caption" color="text.secondary">+{num(parts.more.count)} more ({num(parts.more.value)})</Typography>
      )}
    </Stack>
  );
}

/** Hovering a day: each part with its number and its salespeople. */
function DayTip({ day, colors }: { day: DayActivity; colors: Record<DayPart, string> }) {
  const shown = DAY_PARTS.filter((p) => day.counts[p] > 0);
  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.5 }}>{dayLabel(day.day)}</Typography>
      {shown.map((p) => (
        <Box key={p} sx={{ mb: 0.5 }}>
          <Stack direction="row" alignItems="center" gap={0.75}>
            <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: colors[p], flexShrink: 0 }} />
            <Typography variant="body2" fontWeight={700}>
              {DAY_PART_INFO[p].label}: {num(day.counts[p])}{p === 'sales' && day.salesValue ? ` · ${formatMoney(day.salesValue)}` : ''}
            </Typography>
          </Stack>
          <PartPeople parts={day.who[p]} />
        </Box>
      ))}
    </Box>
  );
}

/** The chart: a day a bar, the five parts stacked; a part opens that day's records. */
export function DayActivityChart({ activity }: { activity: DayActivityAnswer }) {
  const { open } = useIntel();
  const colors = usePartColors();
  const byDay = useMemo(() => new Map(activity.days.map((d) => [d.day, d])), [activity.days]);
  const rows = useMemo(() => activity.days.map(dayBar), [activity.days]);
  const series: Series[] = DAY_PARTS.map((p) => ({
    id: p, label: DAY_PART_INFO[p].label, color: colors[p], get: (b: Bar) => extraOf(b, p),
    onPick: (b: Bar) => open(drillOf(DAY_PART_INFO[p].figure, `${DAY_PART_INFO[p].what} on ${dayLabel(b.key)}`, DAY_PART_INFO[p].key, narrowBy.period(b))),
  }));
  return (
    <Columns stacked keyOrder label="Sales activity day by day" rows={rows} tick={(b) => dayLabel(b.key)} series={series}
      empty="No visit, customer brought, hold or sale on these days."
      tipFor={(b) => { const d = byDay.get(b.key); return d ? <DayTip day={d} colors={colors} /> : null; }} />
  );
}

/** A heading cell: tinted but solid, so the rows never show through it while the table scrolls under it. */
const headSx = {
  fontWeight: 700, whiteSpace: 'nowrap', bgcolor: 'background.paper',
  backgroundImage: (t: Theme) => `linear-gradient(${t.palette.action.hover}, ${t.palette.action.hover})`,
} as const;

const head = (label: string, align?: 'right', hint?: string) => (
  <TableCell key={label} align={align} sx={headSx}>
    {hint ? <Tooltip title={hint}><span>{label}</span></Tooltip> : label}
  </TableCell>
);

/** The same records, a row per salesperson; every number opens its records narrowed to that person. */
export function SellerActivityTable({ activity }: { activity: DayActivityAnswer }) {
  const { open } = useIntel();
  const colors = usePartColors();
  const rows = activity.sellers;
  if (!rows.length) return <Empty>Nobody has a visit, customer, hold or sale on these dates.</Empty>;
  const go = (p: DayPart, r: SellerActivityRow) => () => {
    const narrow: IntelFilters = { sellerId: r.sellerId };
    open(drillOf(DAY_PART_INFO[p].figure, `${DAY_PART_INFO[p].what} · ${r.name}`, DAY_PART_INFO[p].key, narrow));
  };
  const goAll = (p: DayPart) => () => open(drillOf(DAY_PART_INFO[p].figure, DAY_PART_INFO[p].what, DAY_PART_INFO[p].key));
  const inRows = (p: DayPart) => rows.reduce((n, r) => n + r.counts[p], 0);
  const shared = rows.some((r) => r.sellerId) && DAY_PARTS.some((p) => inRows(p) > activity.total[p]);
  // a salesperson sees their own people named; their colleagues' records still count in the total
  const unnamed = DAY_PARTS.some((p) => inRows(p) < activity.total[p]);
  return (
    <>
      <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <TableContainer sx={{ maxHeight: 520 }}>
          {/* tight cells so the counts fit beside the names; on a phone the names stay put while the counts scroll */}
          <Table size="small" stickyHeader aria-label="Who is in charge"
            sx={{ '& th, & td': { px: 1.25 }, '& tr > :first-of-type': { position: 'sticky', left: 0, zIndex: 1 }, '& thead tr > :first-of-type': { zIndex: 3 } }}>
            <TableHead>
              <TableRow>
                {head('Salesperson')}
                {DAY_PARTS.map((p) => (
                  <TableCell key={p} align="right" sx={headSx}>
                    <Tooltip title={DAY_PART_INFO[p].label}>
                      <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={0.5}>
                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colors[p] }} />{DAY_PART_INFO[p].short}
                      </Stack>
                    </Tooltip>
                  </TableCell>
                ))}
                {head('Value', 'right', 'Sales value: the deal board value of the units sold')}
                {head('Agencies', 'right', 'The agencies these records name')}
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow sx={{ '& td': { fontWeight: 800, bgcolor: 'background.default' } }}>
                <TableCell>Total, each record once</TableCell>
                {DAY_PARTS.map((p) => (
                  <TableCell key={p} align="right">
                    <CellNumber n={activity.total[p]} label={`every record of ${DAY_PART_INFO[p].what.toLowerCase()}`} onClick={goAll(p)} />
                  </TableCell>
                ))}
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  <CellNumber n={activity.salesValue} label="every unit sold" onClick={goAll('sales')}>{money(activity.salesValue)}</CellNumber>
                </TableCell>
                <TableCell />
              </TableRow>
              {rows.map((r) => (
                <TableRow key={r.sellerId || 'nobody'} hover>
                  <TableCell sx={{ minWidth: 150, bgcolor: 'background.paper' }}>
                    {/* the team as a quiet second line, so the five counts fit beside it */}
                    {r.sellerId ? <StaffName name={r.name} employeeId={r.sellerId} size={24} bold sub={r.team} />
                      : <Typography variant="body2" color="text.secondary">{r.name}</Typography>}
                  </TableCell>
                  {DAY_PARTS.map((p) => (
                    <TableCell key={p} align="right">
                      {/* the records that name nobody cannot be narrowed to a person: the number alone */}
                      {r.sellerId ? <CellNumber n={r.counts[p]} label={`${DAY_PART_INFO[p].what.toLowerCase()} of ${r.name}`} onClick={go(p, r)} /> : num(r.counts[p])}
                    </TableCell>
                  ))}
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {r.sellerId ? <CellNumber n={r.salesValue} label={`units sold by ${r.name}`} onClick={go('sales', r)}>{money(r.salesValue)}</CellNumber> : money(r.salesValue)}
                  </TableCell>
                  <TableCell align="right">{num(r.agencies)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
      {shared && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
          A record with two salespeople on it - a visit made together, a sale with its seller and its closer - counts for each of them, so the rows can add up to more than the total.
        </Typography>
      )}
      {unnamed && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          Records made only by colleagues outside your view count in the total and on the chart, but are not listed under a name here.
        </Typography>
      )}
    </>
  );
}

/** The two panels in place of the Visits tab's old "Day by day". */
export function DayActivityPanels({ activity }: { activity: DayActivityAnswer }) {
  return (
    <>
      <Panel title="Sales activity day by day"
        hint="Our visits to agencies, agencies' visits to us, customers agencies brought, holds placed and units sold, a day a bar. Hover a day for who was in charge; press a part of a bar for those records.">
        <DayActivityChart activity={activity} />
      </Panel>
      <Box sx={{ mt: 2.5 }}>
        <Panel title="Who is in charge" hint="The same records for these dates, a row per salesperson, the most sold first. Press a number for its records.">
          <SellerActivityTable activity={activity} />
        </Panel>
      </Box>
    </>
  );
}
