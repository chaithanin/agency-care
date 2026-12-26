import { useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Chip, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import { CellNumber, Empty, Grid, Section, num } from '../reportBlocks';
import SearchField, { NoMatchRow } from '../SearchField';
import TablePager from '../TablePager';
import StaffName, { StaffNames } from '../StaffName';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import { formatDate } from '../../utils/format';
import { textMatches } from '../../utils/textMatch';
import {
  AGENCY_CLASSES, AGENCY_CLASS_LABEL, type AgencyClass, type AgencyScoreRow, type Bar, type IntelFilters, type IntelRow, type SellerScoreRow,
} from '../../api/intelligence';
import { HeadRow, HeadTile, Measure, Panel, RankBars, Split, drillOf, money, moneyShort, statDrill, useIntel } from './IntelBlocks';
import { Columns } from './IntelCharts';
import RowActions from './RowActions';
import { CLASS_TONE, DEAL_BOARD_COLOR, MANGO_COLOR, SERIES, amountOf, extraOf, monthLabel, narrowBy, pct } from './intelModel';

/**
 * Projects, Holdings & Reservations, Sales, Agencies and Salespeople. Sales are counted twice, and
 * said so: the deal board's won deals (they know the agency, the salesperson, the customer and the
 * unit) and Mango's contracts (the official sales, with no agency on them) - owner, 2026-12-24.
 */

const SOURCES_NOTE = 'Two records of a sale, side by side. Deal board (won deals): the deals marked Won here, which know the agency, the salesperson, the customer and the unit; a won deal with no sale date counts on the day it was marked Won. Mango contracts (official, no agency): the rooms Mango sold by book date, without the cancelled ones. The two are kept apart on purpose and will not agree.';

const head = (label: string, align?: 'right', hint?: string) => (
  <TableCell key={label} align={align} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
    {hint ? <Tooltip title={hint}><span>{label}</span></Tooltip> : label}
  </TableCell>
);

// ── Sales by month ───────────────────────────────────────────────────────────

/**
 * Units (or value) sold each month: the deal board's bar beside Mango's. Bar.extra carries the rest:
 * `value` the deal board's value, `deals` its won deals, `mango` and `mangoValue` Mango's units and value.
 */
export function SalesByMonth({ note = true }: { note?: boolean }) {
  const { data, open } = useIntel();
  const [by, setBy] = usePageState<'units' | 'value'>('mgmt.salesBy', 'units');
  const mango = data.headline.mango.connected;
  const value = by === 'value';
  const series = [
    { id: 'board', label: 'Deal board (won deals)', color: DEAL_BOARD_COLOR, money: value, get: (b: Bar) => (value ? amountOf(b) : b.value),
      onPick: (b: Bar) => open(drillOf('sales', `Deal board sales · ${monthLabel(b.key)}`, null, narrowBy.period(b))) },
    ...(mango ? [{ id: 'mango', label: 'Mango contracts (official, no agency)', color: MANGO_COLOR, money: value, get: (b: Bar) => (value ? extraOf(b, 'mangoValue') : extraOf(b, 'mango')),
      onPick: (b: Bar) => open(drillOf('mango_sales', `Mango contracts · ${monthLabel(b.key)}`, null, narrowBy.period(b))) }] : []),
  ];
  return (
    <Section title="Sales by month" hint={mango ? 'The deal board beside Mango, month by month. Press a bar for the sales behind it.' : 'The deal board month by month. Mango is not connected, so its contracts are not shown.'}
      right={(
        <ToggleButtonGroup size="small" exclusive value={by} onChange={(_, v) => v && setBy(v)} aria-label="Show units or value"
          sx={{ '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5 } }}>
          <ToggleButton value="units">Units</ToggleButton>
          <ToggleButton value="value">Value</ToggleButton>
        </ToggleButtonGroup>
      )}>
      <Columns label={`Sales by month, ${by}`} rows={data.sales.byMonth} tick={(b) => monthLabel(b.key)} series={series} height={280}
        empty="No sale on the deal board or in Mango for these filters." />
      {mango && note && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>{SOURCES_NOTE}</Typography>}
    </Section>
  );
}

// ── Projects ─────────────────────────────────────────────────────────────────

export function ProjectsSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const rows = useMemo(() => [...data.projects].sort((a, b) => b.sales - a.sales || b.customers - a.customers || a.project.localeCompare(b.project)), [data.projects]);
  const bars: Bar[] = rows.map((r) => ({ key: r.project, label: r.project, value: r.sales, extra: { ...r } as unknown as Record<string, number> }));
  const p = (r: { project: string }): IntelFilters => ({ project: r.project });
  const sum = (k: 'enquiries' | 'customers' | 'showroom' | 'reservations' | 'holdings' | 'sales' | 'salesValue' | 'holdingValue' | 'reservationValue') => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  const unitSeries = [
    { id: 'reservations', label: 'Reserved', color: SERIES[0], get: (b: Bar) => extraOf(b, 'reservations'), onPick: (b: Bar) => open(drillOf('reservations', `Reservations · ${b.label}`, null, narrowBy.project(b))) },
    { id: 'holdings', label: 'Holding', color: SERIES[1], get: (b: Bar) => extraOf(b, 'holdings'), onPick: (b: Bar) => open(drillOf('holdings', `Holdings · ${b.label}`, null, narrowBy.project(b))) },
    { id: 'sales', label: 'Sold (deal board)', color: SERIES[2], get: (b: Bar) => extraOf(b, 'sales'), onPick: (b: Bar) => open(drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.project(b))) },
  ];
  const interestSeries = [
    { id: 'enquiries', label: 'Enquiries', color: SERIES[0], get: (b: Bar) => extraOf(b, 'enquiries'), onPick: (b: Bar) => open(drillOf('enquiries', `Enquiries · ${b.label}`, null, narrowBy.project(b))) },
    { id: 'customers', label: 'From agencies', color: SERIES[2], get: (b: Bar) => extraOf(b, 'customers'), onPick: (b: Bar) => open(drillOf('customers', `Customers · ${b.label}`, null, narrowBy.project(b))) },
    { id: 'showroom', label: 'Showroom visits', color: SERIES[3], get: (b: Bar) => extraOf(b, 'showroom'), onPick: (b: Bar) => open(drillOf('visited_us', `Showroom visits · ${b.label}`, null, narrowBy.project(b))) },
  ];
  const top = bars.slice(0, 10);
  const cell = (n: number, label: string, go: () => void, children?: React.ReactNode) => <CellNumber n={n} label={label} onClick={go}>{children}</CellNumber>;
  return (
    <Section title="Projects side by side" hint="Each project's interest and where its units stand, for these filters. Press a bar or a number for its records.">
      {!rows.length ? <Empty>No project has a customer, a visit, a hold or a sale for these filters.</Empty> : (
        <>
          <Split cols="1fr 1fr">
            <Panel title="Where the units stand" hint="Reserved, holding and sold, one bar a project.">
              <Columns horizontal stacked label="Units by project" rows={top} series={unitSeries} empty="No unit is reserved, held or sold." />
            </Panel>
            <Panel title="Interest" hint="Enquiries, customers from agencies and showroom visits.">
              <Columns horizontal label="Interest by project" rows={top} series={interestSeries} empty="No enquiry or visit for these projects." />
            </Panel>
          </Split>
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
            <Table size="small" aria-label="Projects compared">
              <TableHead>
                <TableRow sx={{ bgcolor: 'action.hover' }}>
                  {head('Project')}{head('Enquiries', 'right')}{head('From agencies', 'right')}{head('Showroom', 'right')}{head('Reserved', 'right')}
                  {head('Holding', 'right')}{head('Sold', 'right', 'Deal board (won deals)')}{head('Sales value', 'right')}{head('Holding value', 'right')}{head('Reservation value', 'right')}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.project} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{r.project}</TableCell>
                    <TableCell align="right">{cell(r.enquiries, `enquiries for ${r.project}`, () => open(drillOf('enquiries', `Enquiries · ${r.project}`, null, p(r))))}</TableCell>
                    <TableCell align="right">{cell(r.customers, `customers for ${r.project}`, () => open(drillOf('customers', `Customers · ${r.project}`, null, p(r))))}</TableCell>
                    <TableCell align="right">{cell(r.showroom, `showroom visits for ${r.project}`, () => open(drillOf('visited_us', `Showroom visits · ${r.project}`, null, p(r))))}</TableCell>
                    <TableCell align="right">{cell(r.reservations, `reservations in ${r.project}`, () => open(drillOf('reservations', `Reservations · ${r.project}`, null, p(r))))}</TableCell>
                    <TableCell align="right">{cell(r.holdings, `holdings in ${r.project}`, () => open(drillOf('holdings', `Holdings · ${r.project}`, null, p(r))))}</TableCell>
                    <TableCell align="right">{cell(r.sales, `units sold in ${r.project}`, () => open(drillOf('sales', `Units sold · ${r.project}`, null, p(r))))}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{cell(r.salesValue, `sales value of ${r.project}`, () => open(drillOf('sales', `Units sold · ${r.project}`, null, p(r))), money(r.salesValue))}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{cell(r.holdingValue, `holding value in ${r.project}`, () => open(drillOf('holdings', `Holdings · ${r.project}`, null, p(r))), money(r.holdingValue))}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{cell(r.reservationValue, `reservation value in ${r.project}`, () => open(drillOf('reservations', `Reservations · ${r.project}`, null, p(r))), money(r.reservationValue))}</TableCell>
                  </TableRow>
                ))}
                <TableRow sx={{ bgcolor: 'action.hover', '& td': { fontWeight: 800, borderTop: '2px solid', borderColor: 'divider' } }}>
                  <TableCell>All {num(rows.length)} projects</TableCell>
                  <TableCell align="right">{cell(sum('enquiries'), 'every enquiry', () => open(statDrill(data.headline.enquiries, 'Enquiries')))}</TableCell>
                  <TableCell align="right">{cell(sum('customers'), 'every customer', () => open(statDrill(data.headline.customers, 'Customers introduced by agencies')))}</TableCell>
                  <TableCell align="right">{cell(sum('showroom'), 'every showroom visit', () => open(statDrill(data.headline.visitedUs, 'Agencies visited our office / showroom')))}</TableCell>
                  <TableCell align="right">{cell(sum('reservations'), 'every reservation', () => open(statDrill(data.headline.reservations, 'Reservations on the board')))}</TableCell>
                  <TableCell align="right">{cell(sum('holdings'), 'every holding', () => open(statDrill(data.headline.holdings, 'Holdings on the board')))}</TableCell>
                  <TableCell align="right">{cell(sum('sales'), 'every unit sold', () => open(statDrill(data.headline.sales, 'Units sold - Deal board (won deals)')))}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(sum('salesValue'))}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(sum('holdingValue'))}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(sum('reservationValue'))}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1, color: theme.palette.text.secondary }}>
            A customer interested in two projects counts under both, so the projects add up to more than the customers.
          </Typography>
        </>
      )}
    </Section>
  );
}

// ── Holdings & Reservations ──────────────────────────────────────────────────

type HoldBy = 'project' | 'agency' | 'seller';
const HOLD_BY: Record<HoldBy, string> = { project: 'By project', agency: 'By agency', seller: 'By salesperson' };

/**
 * Units on the board now, on hold or reserved. A bar's value counts both; `extra.holding` and
 * `extra.reservation` split it, and `extra.value` is the money of both.
 */
export function HoldingsSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const h = data.headline;
  const hd = data.holdings;
  const [by, setBy] = usePageState<HoldBy>('mgmt.holdBy', 'project');
  const rows = by === 'project' ? hd.byProject : by === 'agency' ? hd.byAgency : hd.bySeller;
  const narrow = by === 'project' ? narrowBy.project : by === 'agency' ? narrowBy.agency : narrowBy.seller;
  const split = rows.some((b) => b.extra && ('holding' in b.extra || 'reservation' in b.extra));
  const held = (b: Bar) => (split ? extraOf(b, 'holding') : b.value);
  const reserved = (b: Bar) => (split ? extraOf(b, 'reservation') : 0);
  const sorted = [...rows].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const pickReserved = (b: Bar) => open(drillOf('reservations', `Reservations · ${b.label}`, null, narrow(b)));
  const pickHeld = (b: Bar) => open(drillOf('holdings', `Holdings · ${b.label}`, null, narrow(b)));
  const series = [
    ...(split ? [{ id: 'reservation', label: 'Reserved', color: SERIES[0], get: reserved, onPick: pickReserved }] : []),
    { id: 'holding', label: 'Holding', color: SERIES[1], get: held, onPick: pickHeld },
  ];
  return (
    <Section title="Holdings & Reservations" hint="Units on the deal board now, on hold or reserved, with their value; and the holds whose date is near or past.">
      <HeadRow min={170}>
        <HeadTile label="Reservations" value={num(h.reservations.value)} count={h.reservations.value} color={SERIES[0]} sub={moneyShort(h.reservations.amount)}
          onClick={() => open(statDrill(h.reservations, 'Reservations on the board'))} />
        <HeadTile label="Holdings" value={num(h.holdings.value)} count={h.holdings.value} color={SERIES[1]} sub={moneyShort(h.holdings.amount)}
          onClick={() => open(statDrill(h.holdings, 'Holdings on the board'))} />
        <HeadTile label="Hold date in the next 7 days" value={num(hd.expiringSoon.value)} count={hd.expiringSoon.value} color={theme.palette.warning.main}
          onClick={() => open(statDrill(hd.expiringSoon, 'Holds expiring soon'))} />
        <HeadTile label="Past their hold date" value={num(hd.expired.value)} count={hd.expired.value} color={theme.palette.error.main}
          onClick={() => open(statDrill(hd.expired, 'Holds past their date'))} />
      </HeadRow>
      <ToggleButtonGroup size="small" exclusive value={by} onChange={(_, v) => v && setBy(v)} aria-label="Group the holds"
        sx={{ mb: 1.5, flexWrap: 'wrap', '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5 } }}>
        {(Object.keys(HOLD_BY) as HoldBy[]).map((k) => <ToggleButton key={k} value={k}>{HOLD_BY[k]}</ToggleButton>)}
      </ToggleButtonGroup>
      {!sorted.some((b) => b.value > 0) ? <Empty>Nothing is on hold or reserved for these filters.</Empty> : (
        <Split cols="1fr 1fr">
          <Columns horizontal stacked people={by === 'seller'} label={`Holds and reservations ${HOLD_BY[by].toLowerCase()}`} rows={sorted.slice(0, 12)} series={series} empty="Nothing on hold or reserved." />
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
            <Table size="small" aria-label={`Holds and reservations ${HOLD_BY[by].toLowerCase()}`}>
              <TableHead>
                <TableRow sx={{ bgcolor: 'action.hover' }}>
                  {head(by === 'project' ? 'Project' : by === 'agency' ? 'Agency' : 'Salesperson')}
                  {split && head('Reserved', 'right')}{head('Holding', 'right')}{head('Value', 'right', 'Of the holds and the reservations')}
                </TableRow>
              </TableHead>
              <TableBody>
                {sorted.map((b) => (
                  <TableRow key={b.key} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{by === 'agency' ? <Link component={RouterLink} to={`/agencies/${b.key}`} underline="hover">{b.label}</Link>
                      : by === 'seller' ? <StaffName name={b.label} employeeId={b.key} size={22} bold /> : b.label}</TableCell>
                    {split && <TableCell align="right"><CellNumber n={reserved(b)} label={`reservations of ${b.label}`} onClick={() => pickReserved(b)} /></TableCell>}
                    <TableCell align="right"><CellNumber n={held(b)} label={`holdings of ${b.label}`} onClick={() => pickHeld(b)} /></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(amountOf(b))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Split>
      )}
    </Section>
  );
}

// ── Sales ────────────────────────────────────────────────────────────────────

export function SalesSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const s = data.headline.sales;
  const m = data.headline.mango;
  const sub = (b: Bar) => (amountOf(b) ? moneyShort(amountOf(b)) : null);
  return (
    <>
      <Alert severity="info" variant="outlined" sx={{ mb: 2, borderRadius: 2 }}>{SOURCES_NOTE}</Alert>
      <Split cols="3fr 2fr">
        <Section title="Deal board (won deals)" hint="Knows the agency, the salesperson, the customer and the unit.">
          <Grid min={140}>
            <Measure label="Units sold" count={s.value} tone={DEAL_BOARD_COLOR} onClick={() => open(statDrill(s, 'Units sold - Deal board (won deals)'))} />
            <Measure label="Won deals" count={s.deals} onClick={() => open(statDrill(s, 'Won deals - Deal board'))} />
            <Measure label="Sales value" value={moneyShort(s.amount)} count={s.amount} onClick={() => open(statDrill(s, 'Sales value - Deal board (won deals)'))} />
            <Measure label="Average price" value={s.avgPrice ? moneyShort(s.avgPrice) : '—'} count={s.avgPrice ? s.value : 0} sub="a unit" onClick={() => open(statDrill(s, 'Units sold - Deal board (won deals)'))} />
          </Grid>
        </Section>
        <Section title="Mango contracts" hint="The official sales, by book date. Mango has no agency on a sale.">
          {m.connected ? (
            <Grid min={140}>
              <Measure label="Units sold" count={m.value} tone={MANGO_COLOR} onClick={() => open(statDrill(m, 'Units sold - Mango contracts (official, no agency)'))} />
              <Measure label="Sales value" value={moneyShort(m.amount)} count={m.amount} onClick={() => open(statDrill(m, 'Sales value - Mango contracts'))} />
            </Grid>
          ) : <Empty>Mango is not connected, so its contracts cannot be shown.</Empty>}
        </Section>
      </Split>
      {/* the two sources are explained once, above */}
      <SalesByMonth note={false} />
      <Section title="Who and what sold" hint="Deal board (won deals): units, with their value under them. Press a bar for its sales.">
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' } }}>
          <Panel title="By project">
            <RankBars rows={data.sales.byProject} what="units sold" sub={sub} color={theme.palette.success.main} empty="No project sold a unit."
              onPick={(b) => open(drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.project(b)))} />
          </Panel>
          <Panel title="By agency">
            <RankBars rows={data.sales.byAgency} what="units sold" sub={sub} empty="No agency sold a unit."
              onPick={(b) => open(drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.agency(b)))} />
          </Panel>
          <Panel title="By salesperson">
            <RankBars people rows={data.sales.bySeller} what="units sold" sub={sub} color="#7C3AED" empty="No salesperson sold a unit."
              onPick={(b) => open(drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.seller(b)))} />
          </Panel>
        </Box>
      </Section>
    </>
  );
}

// ── Agencies ─────────────────────────────────────────────────────────────────

const agencyRow = (r: AgencyScoreRow): IntelRow => ({
  id: r.agencyId, entity: 'agency', cells: { name: r.name }, to: `/agencies/${r.agencyId}`, agencyId: r.agencyId, agencyName: r.name,
  sellerId: null, leadId: null, dealId: null, taskId: null, chat: null,
});

export function AgenciesSection() {
  const { data, open, reload } = useIntel();
  const theme = useTheme();
  const [cls, setCls] = usePageState('mgmt.agencyClass', '');
  const [q, setQ] = usePageState('mgmt.agencyQ', '');
  const counts = useMemo(() => new Map(data.agencies.classes.map((b) => [b.cls, b.value])), [data.agencies.classes]);
  const list = useMemo(() => [...data.agencies.rows]
    .filter((r) => !cls || r.classes.includes(cls as AgencyClass))
    .filter((r) => !q.trim() || textMatches([r.name, r.code, ...r.sellers, ...r.classes.map((c) => AGENCY_CLASS_LABEL[c])], q))
    .sort((a, b) => a.rank - b.rank), [data.agencies.rows, cls, q]);
  const pg = usePagination(list, 'mgmt-agencies');
  const a = (r: AgencyScoreRow): IntelFilters => ({ agencyId: r.agencyId });
  const go = (figure: Parameters<typeof drillOf>[0], what: string, r: AgencyScoreRow, key: string | null = null) => () => open(drillOf(figure, `${what} · ${r.name}`, key, a(r)));
  const COLS = 17;
  return (
    <Section title="Agency scorecard" hint={data.agencies.basis}>
      <Stack direction="row" gap={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }} role="group" aria-label="Agency classes">
        <Chip label={`All agencies · ${num(data.agencies.rows.length)}`} color={!cls ? 'primary' : 'default'} variant={!cls ? 'filled' : 'outlined'}
          onClick={() => setCls('')} aria-pressed={!cls} sx={{ fontWeight: 700 }} />
        {AGENCY_CLASSES.map((c) => {
          const n = counts.get(c) ?? data.agencies.rows.filter((r) => r.classes.includes(c)).length;
          const on = cls === c;
          return (
            <Chip key={c} label={`${AGENCY_CLASS_LABEL[c]} · ${num(n)}`} disabled={!n} aria-pressed={on}
              color={on ? (CLASS_TONE[c] === 'default' ? 'primary' : CLASS_TONE[c]) : 'default'} variant={on ? 'filled' : 'outlined'}
              onClick={() => setCls(on ? '' : c)} sx={{ fontWeight: 600 }} />
          );
        })}
      </Stack>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1.25 }}>
        <SearchField value={q} onChange={setQ} placeholder="Search agency, code, salesperson" width="min(320px, 100%)" />
        <Typography variant="body2" color="text.secondary" role="status">{list.length === data.agencies.rows.length ? `${num(list.length)} agencies` : `${num(list.length)} of ${num(data.agencies.rows.length)} agencies`}</Typography>
        {cls && (
          <Link component="button" type="button" underline="hover" onClick={() => open(drillOf('agencies', `Agencies: ${AGENCY_CLASS_LABEL[cls as AgencyClass]}`, cls))} sx={{ fontWeight: 600 }}>
            Open this class as a list to export
          </Link>
        )}
      </Stack>
      <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <TableContainer>
          <Table size="small" aria-label="Agency scorecard" sx={{ '& td': { verticalAlign: 'top' } }}>
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                {head('Rank', 'right')}{head('Agency')}{head('Salespeople')}{head('Score', 'right', 'Out of 100; how it is worked out is written above the table')}
                {head('Comms', 'right', 'Calls and messages')}{head('Meetings', 'right', 'Visits both ways')}{head('Customers', 'right', 'Customers the agency introduced')}
                {head('Showroom', 'right', 'Of those customers, how many visited the showroom')}{head('Reserved', 'right')}{head('Holding', 'right')}{head('Sold', 'right', 'Deal board (won deals)')}
                {head('Sales value', 'right')}{head('Average', 'right', 'Sales value of a unit')}{head('Conversion', 'right', 'Customers introduced in the period who bought')}
                {head('Last activity')}{head('Class')}{head('Actions', 'right')}
              </TableRow>
            </TableHead>
            <TableBody>
              {!list.length ? (
                q.trim() ? <NoMatchRow query={q} cols={COLS} what="agency" onClear={() => setQ('')} />
                  : <TableRow><TableCell colSpan={COLS} sx={{ py: 3, textAlign: 'center', color: 'text.secondary' }}>No agency for these filters{cls ? ' in this class' : ''}.</TableCell></TableRow>
              ) : pg.pageRows.map((r) => (
                <TableRow key={r.agencyId} hover>
                  <TableCell align="right" sx={{ fontWeight: 800, color: r.rank <= 3 ? 'primary.main' : 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>#{r.rank}</TableCell>
                  <TableCell sx={{ minWidth: 170 }}>
                    <Link component={RouterLink} to={`/agencies/${r.agencyId}`} underline="hover" fontWeight={700}>{r.name}</Link>
                    {r.code && <Typography variant="caption" color="text.secondary" component="div">{r.code}</Typography>}
                  </TableCell>
                  <TableCell sx={{ maxWidth: 180 }}>
                    {r.sellers.length ? <StaffNames people={r.sellers.map((name) => ({ name }))} size={22} /> : <Typography variant="caption" color="text.disabled">No salesperson</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ minWidth: 76 }}>
                    <CellNumber n={r.score} label={`the scorecard of ${r.name}`} onClick={go('agencies', 'Scorecard', r)} />
                    <Box sx={{ height: 4, mt: 0.25, borderRadius: 2, bgcolor: 'action.hover', overflow: 'hidden' }}>
                      <Box sx={{ height: '100%', width: `${Math.max(0, Math.min(100, r.score))}%`, bgcolor: 'primary.main' }} />
                    </Box>
                  </TableCell>
                  <TableCell align="right"><CellNumber n={r.communications} label={`communications with ${r.name}`} onClick={go('communications', 'Communications', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.meetings} label={`visits with ${r.name}`} onClick={go('visits', 'Visits', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.customers} label={`customers from ${r.name}`} onClick={go('customers', 'Customers', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.customersVisited} label={`customers of ${r.name} who visited the showroom`} onClick={go('journey', 'Showroom visits', r, 'showroom')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.reservations} label={`reservations through ${r.name}`} onClick={go('reservations', 'Reservations', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.holdings} label={`holdings through ${r.name}`} onClick={go('holdings', 'Holdings', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.sales} label={`units sold by ${r.name}`} onClick={go('sales', 'Units sold', r)} /></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><CellNumber n={r.salesValue} label={`sales value of ${r.name}`} onClick={go('sales', 'Units sold', r)}>{money(r.salesValue)}</CellNumber></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><CellNumber n={r.avgValue} label={`the sales of ${r.name}`} onClick={go('sales', 'Units sold', r)}>{money(r.avgValue)}</CellNumber></TableCell>
                  <TableCell align="right"><CellNumber n={r.conversion ? r.customers : 0} label={`customers of ${r.name} who bought`} onClick={go('customers', 'Customers who bought', r, 'customer')}>{pct(r.conversion)}</CellNumber></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.lastActivity ? formatDate(r.lastActivity) : <Typography variant="caption" color="error.main">None recorded</Typography>}</TableCell>
                  <TableCell sx={{ minWidth: 140 }}>
                    <Stack direction="row" gap={0.5} flexWrap="wrap" useFlexGap>
                      {r.classes.map((c) => <Chip key={c} size="small" label={AGENCY_CLASS_LABEL[c]} color={CLASS_TONE[c] === 'default' ? undefined : CLASS_TONE[c]} variant="outlined" sx={{ height: 22, fontSize: 11.5 }} />)}
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><RowActions row={agencyRow(r)} onDone={reload} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager {...pg.pager} />
      </Paper>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1, color: theme.palette.text.secondary }}>
        Every number opens its records. The buttons on a row add a task, record a visit or a call, and the menu beside them records a showroom visit,
        adds a communication note, assigns a follow-up or opens the communication history - without leaving the report.
      </Typography>
    </Section>
  );
}

// ── Salespeople ──────────────────────────────────────────────────────────────

type SellerSort = 'sales' | 'salesValue' | 'customers' | 'calls' | 'visits' | 'agenciesContacted' | 'completionRate';
const SELLER_SORT: Record<SellerSort, string> = {
  sales: 'Units sold', salesValue: 'Sales value', customers: 'Customers', calls: 'Calls', visits: 'Visits', agenciesContacted: 'Agencies contacted', completionRate: 'Task completion',
};
const firstName = (s: string) => s.split(/\s+/)[0] ?? s;

export function SellersSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const [sort, setSort] = usePageState<SellerSort>('mgmt.sellerSort', 'sales');
  const [q, setQ] = usePageState('mgmt.sellerQ', '');
  const rows = useMemo(() => [...data.sellers.rows]
    .filter((s) => !q.trim() || textMatches([s.name, s.team], q))
    .sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || b.sales - a.sales || a.name.localeCompare(b.name)), [data.sellers.rows, sort, q]);
  const s = (r: SellerScoreRow): IntelFilters => ({ sellerId: r.sellerId });
  const go = (figure: Parameters<typeof drillOf>[0], what: string, r: SellerScoreRow, key: string | null = null) => () => open(drillOf(figure, `${what} · ${r.name}`, key, s(r)));
  const bars = (list: SellerScoreRow[]): Bar[] => list.map((r) => ({ key: r.sellerId, label: r.name, value: 0, extra: { ...r } as unknown as Record<string, number> }));
  const activity = bars([...data.sellers.rows].sort((a, b) => (b.calls + b.texts + b.visits + b.visitedUs) - (a.calls + a.texts + a.visits + a.visitedUs)).slice(0, 8));
  const results = bars([...data.sellers.rows].sort((a, b) => b.sales - a.sales || b.reservations + b.holdings - a.reservations - a.holdings || b.customers - a.customers).slice(0, 8));
  const pick = (figure: Parameters<typeof drillOf>[0], what: string) => (b: Bar) => open(drillOf(figure, `${what} · ${b.label}`, null, narrowBy.seller(b)));
  const COLS = 18;
  return (
    <>
      <Section title="Salespeople compared" hint="What each did, and what came of it, for these filters. Press a bar for its records.">
        <Split cols="1fr 1fr">
          <Panel title="Activity" hint="Calls, messages, visits to agencies and agencies' visits to us.">
            <Columns people label="Salesperson activity" rows={activity} tick={(b) => firstName(b.label)} height={280} empty="No activity for these filters."
              series={[
                { id: 'calls', label: 'Calls', color: SERIES[0], get: (b) => extraOf(b, 'calls'), onPick: pick('calls', 'Calls') },
                { id: 'texts', label: 'Messages', color: SERIES[1], get: (b) => extraOf(b, 'texts'), onPick: pick('texts', 'Messages') },
                { id: 'visits', label: 'Visits', color: SERIES[2], get: (b) => extraOf(b, 'visits'), onPick: pick('visits', 'Visits') },
                { id: 'visitedUs', label: 'Visited us', color: SERIES[3], get: (b) => extraOf(b, 'visitedUs'), onPick: pick('visited_us', 'Showroom visits') },
              ]} />
          </Panel>
          <Panel title="Business results" hint="Customers, reservations, holdings and units sold (deal board).">
            <Columns people label="Salesperson results" rows={results} tick={(b) => firstName(b.label)} height={280} empty="No result for these filters."
              series={[
                { id: 'customers', label: 'Customers', color: SERIES[0], get: (b) => extraOf(b, 'customers'), onPick: pick('customers', 'Customers') },
                { id: 'reservations', label: 'Reserved', color: SERIES[1], get: (b) => extraOf(b, 'reservations'), onPick: pick('reservations', 'Reservations') },
                { id: 'holdings', label: 'Holding', color: SERIES[2], get: (b) => extraOf(b, 'holdings'), onPick: pick('holdings', 'Holdings') },
                { id: 'sales', label: 'Sold', color: SERIES[3], get: (b) => extraOf(b, 'sales'), onPick: pick('sales', 'Units sold') },
              ]} />
          </Panel>
        </Split>
      </Section>

      <Section title="Salesperson scorecard" hint="Every salesperson the reader may see. Every number opens its records."
        right={(
          <TextField select size="small" label="Rank by" value={sort} onChange={(e) => setSort(e.target.value as SellerSort)} sx={{ minWidth: 170 }}>
            {(Object.keys(SELLER_SORT) as SellerSort[]).map((k) => <MenuItem key={k} value={k}>{SELLER_SORT[k]}</MenuItem>)}
          </TextField>
        )}>
        <Stack direction="row" gap={1} alignItems="center" sx={{ mb: 1.25 }}>
          <SearchField value={q} onChange={setQ} placeholder="Search salesperson or team" width="min(300px, 100%)" />
          <Typography variant="body2" color="text.secondary" role="status">{num(rows.length)} salespeople</Typography>
        </Stack>
        <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
          <Table size="small" aria-label="Salesperson scorecard">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                {head('Salesperson')}{head('Team')}{head('Agencies', 'right', 'Agencies assigned to them')}{head('Contacted', 'right', 'Agencies with a call, a text or a visit')}
                {head('Calls', 'right')}{head('Messages', 'right')}{head('Visits', 'right')}{head('Visited us', 'right')}{head('Customers', 'right')}{head('Follow-ups', 'right')}
                {head('Reserved', 'right')}{head('Holding', 'right')}{head('Sold', 'right', 'Deal board (won deals)')}{head('Sales value', 'right')}
                {head('Tasks done', 'right')}{head('Pending', 'right')}{head('Overdue', 'right')}{head('Completion', 'right', 'Tasks completed of those due in the period')}
              </TableRow>
            </TableHead>
            <TableBody>
              {!rows.length ? (
                q.trim() ? <NoMatchRow query={q} cols={COLS} what="salesperson" onClear={() => setQ('')} />
                  : <TableRow><TableCell colSpan={COLS} sx={{ py: 3, textAlign: 'center', color: 'text.secondary' }}>No salesperson for these filters.</TableCell></TableRow>
              ) : rows.map((r) => (
                <TableRow key={r.sellerId} hover>
                  <TableCell sx={{ minWidth: 160 }}><StaffName name={r.name} employeeId={r.sellerId} bold /></TableCell>
                  <TableCell>{r.team ?? <Typography variant="caption" color="text.disabled">—</Typography>}</TableCell>
                  <TableCell align="right"><CellNumber n={r.agenciesAssigned} label={`agencies of ${r.name}`} onClick={go('agencies', 'Agencies', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.agenciesContacted} label={`agencies ${r.name} contacted`} onClick={go('agencies_contacted', 'Agencies contacted', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.calls} label={`calls of ${r.name}`} onClick={go('calls', 'Calls', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.texts} label={`messages of ${r.name}`} onClick={go('texts', 'Messages', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.visits} label={`visits of ${r.name}`} onClick={go('visits', 'Visits', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.visitedUs} label={`agency visits to ${r.name}`} onClick={go('visited_us', 'Showroom visits', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.customers} label={`customers of ${r.name}`} onClick={go('customers', 'Customers', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.followUps} label={`follow-ups of ${r.name}`} onClick={go('follow_ups', 'Follow-ups', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.reservations} label={`reservations of ${r.name}`} onClick={go('reservations', 'Reservations', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.holdings} label={`holdings of ${r.name}`} onClick={go('holdings', 'Holdings', r)} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.sales} label={`units sold by ${r.name}`} onClick={go('sales', 'Units sold', r)} /></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><CellNumber n={r.salesValue} label={`sales value of ${r.name}`} onClick={go('sales', 'Units sold', r)}>{money(r.salesValue)}</CellNumber></TableCell>
                  <TableCell align="right"><CellNumber n={r.tasksCompleted} label={`tasks ${r.name} completed`} onClick={go('tasks', 'Completed tasks', r, 'completed')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.tasksPending} label={`pending tasks of ${r.name}`} onClick={go('tasks', 'Pending tasks', r, 'pending')} /></TableCell>
                  <TableCell align="right" sx={{ color: r.tasksOverdue ? 'error.main' : undefined }}><CellNumber n={r.tasksOverdue} label={`overdue tasks of ${r.name}`} onClick={go('tasks', 'Overdue tasks', r, 'overdue')} /></TableCell>
                  <TableCell align="right"><CellNumber n={r.completionRate != null ? r.tasksCompleted : 0} label={`tasks ${r.name} completed`} onClick={go('tasks', 'Completed tasks', r, 'completed')}>{pct(r.completionRate)}</CellNumber></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1, color: theme.palette.text.secondary }}>
          Activity is what the salesperson recorded; results are the deal board's. A customer shared by two salespeople counts for each.
        </Typography>
      </Section>
    </>
  );
}
