import { useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Chip, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Empty, Grid, Section, num } from '../reportBlocks';
import SearchField, { NoMatchRow } from '../SearchField';
import TablePager from '../TablePager';
import StaffName, { StaffNames } from '../StaffName';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import { formatDate } from '../../utils/format';
import { textMatches } from '../../utils/textMatch';
import {
  AGENCY_CLASSES, AGENCY_CLASS_LABEL, classList, type AgencyClass, type AgencyScoreRow, type Bar, type IntelFilters, type IntelRow, type SellerScoreRow,
} from '../../api/intelligence';
import { DrillCell, HeadRow, HeadTile, Measure, Panel, RankBars, Split, drillOf, money, moneyShort, statDrill, useIntel } from './IntelBlocks';
import { Columns } from './IntelCharts';
import RowActions from './RowActions';
import { CLASS_TONE, DEAL_BOARD_COLOR, MANGO_COLOR, SERIES, amountOf, extraOf, isUnlinkedSeller, monthLabel, narrowBy, pct, type Drill } from './intelModel';

/**
 * Projects, Holdings & Reservations, Sales, Agencies and Salespeople. Units sold are one count
 * (owner, 2026-12-27, replacing 2026-12-24's two counts side by side): every room Mango sold, and
 * every won deal on the deal board Mango does not have, each unit once - with the agency of a Mango
 * room found in our records (api intelligence.sold.ts).
 */

const SOURCES_NOTE = 'Units sold are every room Mango sold in the period (the official contracts, by book date, cancelled ones left out) and every won deal on the deal board that Mango does not have - each unit counted once. Mango names no agency, so a room\'s agency is our deal\'s on the same room, else the room\'s in Booking, else that of our customer with the same name, else the agent in the Mango sales report uploaded on Agency Sales; "Agency from" on each row says which.';
const SOLD_HINT = 'Every unit sold: the rooms Mango sold and the won deals Mango does not have, each once';

const head = (label: string, align?: 'right', hint?: string) => (
  <TableCell key={label} align={align} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
    {hint ? <Tooltip title={hint}><span>{label}</span></Tooltip> : label}
  </TableCell>
);

// ── Sales by month ───────────────────────────────────────────────────────────

/**
 * Units (or value) sold each month, one stacked bar: the rooms in Mango and the won deals Mango does
 * not have. Bar.extra carries `value` (all), `mango`/`mangoValue` and `deal`/`dealValue`.
 */
export function SalesByMonth({ note = true }: { note?: boolean }) {
  const { data, open } = useIntel();
  const [by, setBy] = usePageState<'units' | 'value'>('mgmt.salesBy', 'units');
  const mango = data.headline.mango.connected;
  const value = by === 'value';
  const series = [
    ...(mango ? [{ id: 'mango', label: 'In Mango', color: MANGO_COLOR, money: value, get: (b: Bar) => (value ? extraOf(b, 'mangoValue') : extraOf(b, 'mango')),
      onPick: (b: Bar) => open(drillOf('sales', `Units sold in Mango · ${monthLabel(b.key)}`, 'mango', narrowBy.period(b))) }] : []),
    { id: 'deal', label: mango ? 'Deal board only' : 'Won deals', color: DEAL_BOARD_COLOR, money: value, get: (b: Bar) => (value ? extraOf(b, 'dealValue') : extraOf(b, 'deal')),
      onPick: (b: Bar) => open(drillOf('sales', `${mango ? 'Won deals Mango does not have' : 'Won deals'} · ${monthLabel(b.key)}`, 'deal', narrowBy.period(b))) },
  ];
  return (
    <Section title="Sales by month" hint={mango ? 'Every unit sold, month by month: the rooms in Mango and the won deals Mango does not have. Press a bar for the sales behind it.' : 'The won deals month by month. Mango is not connected, so its rooms are not counted.'}
      right={(
        <ToggleButtonGroup size="small" exclusive value={by} onChange={(_, v) => v && setBy(v)} aria-label="Show units or value"
          sx={{ '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5 } }}>
          <ToggleButton value="units">Units</ToggleButton>
          <ToggleButton value="value">Value</ToggleButton>
        </ToggleButtonGroup>
      )}>
      <Columns stacked label={`Sales by month, ${by}`} rows={data.sales.byMonth} tick={(b) => monthLabel(b.key)} series={series} height={280}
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
    { id: 'sales', label: 'Sold', color: SERIES[2], get: (b: Bar) => extraOf(b, 'sales'), onPick: (b: Bar) => open(drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.project(b))) },
  ];
  const interestSeries = [
    { id: 'enquiries', label: 'Enquiries', color: SERIES[0], get: (b: Bar) => extraOf(b, 'enquiries'), onPick: (b: Bar) => open(drillOf('enquiries', `Enquiries · ${b.label}`, null, narrowBy.project(b))) },
    { id: 'customers', label: 'From agencies', color: SERIES[2], get: (b: Bar) => extraOf(b, 'customers'), onPick: (b: Bar) => open(drillOf('customers', `Customers · ${b.label}`, null, narrowBy.project(b))) },
    { id: 'showroom', label: 'Showroom visits', color: SERIES[3], get: (b: Bar) => extraOf(b, 'showroom'), onPick: (b: Bar) => open(drillOf('visited_us', `Showroom visits · ${b.label}`, null, narrowBy.project(b))) },
  ];
  const top = bars.slice(0, 10);
  const cell = (n: number, label: string, drill: Drill, children?: React.ReactNode) => <DrillCell n={n} label={label} drill={drill}>{children}</DrillCell>;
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
                  {head('Holding', 'right')}{head('Sold', 'right', SOLD_HINT)}{head('Sales value', 'right')}{head('Holding value', 'right')}{head('Reservation value', 'right')}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.project} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{r.project}</TableCell>
                    <TableCell align="right">{cell(r.enquiries, `enquiries for ${r.project}`, drillOf('enquiries', `Enquiries · ${r.project}`, null, p(r)))}</TableCell>
                    <TableCell align="right">{cell(r.customers, `customers for ${r.project}`, drillOf('customers', `Customers · ${r.project}`, null, p(r)))}</TableCell>
                    <TableCell align="right">{cell(r.showroom, `showroom visits for ${r.project}`, drillOf('visited_us', `Showroom visits · ${r.project}`, null, p(r)))}</TableCell>
                    <TableCell align="right">{cell(r.reservations, `reservations in ${r.project}`, drillOf('reservations', `Reservations · ${r.project}`, null, p(r)))}</TableCell>
                    <TableCell align="right">{cell(r.holdings, `holdings in ${r.project}`, drillOf('holdings', `Holdings · ${r.project}`, null, p(r)))}</TableCell>
                    <TableCell align="right">{cell(r.sales, `units sold in ${r.project}`, drillOf('sales', `Units sold · ${r.project}`, null, p(r)))}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{cell(r.salesValue, `sales value of ${r.project}`, drillOf('sales', `Units sold · ${r.project}`, null, p(r)), money(r.salesValue))}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{cell(r.holdingValue, `holding value in ${r.project}`, drillOf('holdings', `Holdings · ${r.project}`, null, p(r)), money(r.holdingValue))}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{cell(r.reservationValue, `reservation value in ${r.project}`, drillOf('reservations', `Reservations · ${r.project}`, null, p(r)), money(r.reservationValue))}</TableCell>
                  </TableRow>
                ))}
                <TableRow sx={{ bgcolor: 'action.hover', '& td': { fontWeight: 800, borderTop: '2px solid', borderColor: 'divider' } }}>
                  <TableCell>All {num(rows.length)} projects</TableCell>
                  <TableCell align="right">{cell(sum('enquiries'), 'every enquiry', statDrill(data.headline.enquiries, 'Enquiries'))}</TableCell>
                  <TableCell align="right">{cell(sum('customers'), 'every customer', statDrill(data.headline.customers, 'Customers introduced by agencies'))}</TableCell>
                  <TableCell align="right">{cell(sum('showroom'), 'every showroom visit', statDrill(data.headline.visitedUs, 'Agencies visited our office / showroom'))}</TableCell>
                  <TableCell align="right">{cell(sum('reservations'), 'every reservation', statDrill(data.headline.reservations, 'Reservations on the board'))}</TableCell>
                  <TableCell align="right">{cell(sum('holdings'), 'every holding', statDrill(data.headline.holdings, 'Holdings on the board'))}</TableCell>
                  <TableCell align="right">{cell(sum('sales'), 'every unit sold', statDrill(data.headline.sales, 'Units sold'))}</TableCell>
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
  const reservedOf = (b: Bar) => drillOf('reservations', `Reservations · ${b.label}`, null, narrow(b));
  const heldOf = (b: Bar) => drillOf('holdings', `Holdings · ${b.label}`, null, narrow(b));
  const pickReserved = (b: Bar) => open(reservedOf(b));
  const pickHeld = (b: Bar) => open(heldOf(b));
  const series = [
    ...(split ? [{ id: 'reservation', label: 'Reserved', color: SERIES[0], get: reserved, onPick: pickReserved }] : []),
    { id: 'holding', label: 'Holding', color: SERIES[1], get: held, onPick: pickHeld },
  ];
  return (
    <Section title="Holdings & Reservations" hint="Units on the deal board now, on hold or reserved, with their value; the holds whose date is near or past; and the units sold in the period.">
      <HeadRow min={170}>
        <HeadTile label="Sold" value={num(h.sales.value)} count={h.sales.value} color={theme.palette.success.main}
          sub={`${moneyShort(h.sales.amount)} · in the period`} drill={statDrill(h.sales, 'Units sold')} />
        <HeadTile label="Reservations" value={num(h.reservations.value)} count={h.reservations.value} color={SERIES[0]} sub={moneyShort(h.reservations.amount)}
          drill={statDrill(h.reservations, 'Reservations on the board')} />
        <HeadTile label="Holdings" value={num(h.holdings.value)} count={h.holdings.value} color={SERIES[1]} sub={moneyShort(h.holdings.amount)}
          drill={statDrill(h.holdings, 'Holdings on the board')} />
        <HeadTile label="Hold date in the next 7 days" value={num(hd.expiringSoon.value)} count={hd.expiringSoon.value} color={theme.palette.warning.main}
          drill={statDrill(hd.expiringSoon, 'Holds expiring soon')} />
        <HeadTile label="Past their hold date" value={num(hd.expired.value)} count={hd.expired.value} color={theme.palette.error.main}
          drill={statDrill(hd.expired, 'Holds past their date')} />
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
                    {split && <TableCell align="right"><DrillCell n={reserved(b)} label={`reservations of ${b.label}`} drill={reservedOf(b)} /></TableCell>}
                    <TableCell align="right"><DrillCell n={held(b)} label={`holdings of ${b.label}`} drill={heldOf(b)} /></TableCell>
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
  const { data } = useIntel();
  const theme = useTheme();
  const s = data.headline.sales;
  const m = data.headline.mango;
  const sub = (b: Bar) => (amountOf(b) ? moneyShort(amountOf(b)) : null);
  return (
    <>
      <Alert severity="info" variant="outlined" sx={{ mb: 2, borderRadius: 2 }}>{SOURCES_NOTE}</Alert>
      {!m.connected && <Alert severity="warning" variant="outlined" sx={{ mb: 2, borderRadius: 2 }}>Mango is not connected, so only the won deals on the deal board are counted.</Alert>}
      <Section title="Units sold" hint={`${SOLD_HINT}. Press a number for the units, with their agency, agent, salesperson and customer.`}>
        <Grid min={150}>
          <Measure label="Units sold" count={s.value} tone={theme.palette.success.main} drill={statDrill(s, 'Units sold')} />
          <Measure label="Sales value" value={moneyShort(s.amount)} count={s.amount} drill={statDrill(s, 'Units sold')} />
          <Measure label="Average price" value={s.avgPrice ? moneyShort(s.avgPrice) : '—'} count={s.avgPrice ? s.value : 0} sub="a unit" drill={statDrill(s, 'Units sold')} />
          {m.connected && <Measure label="In Mango" count={s.mangoUnits} tone={MANGO_COLOR} sub="the official contracts" drill={drillOf('sales', 'Units sold in Mango', 'mango')} />}
          <Measure label={m.connected ? 'Deal board only' : 'Won deals'} count={s.dealUnits} tone={DEAL_BOARD_COLOR} sub={m.connected ? 'won deals Mango does not have' : undefined}
            drill={drillOf('sales', m.connected ? 'Won deals Mango does not have' : 'Won deals', 'deal')} />
          <Measure label="No agency found" count={s.noAgency} tone={theme.palette.warning.main} sub="no record names one"
            drill={drillOf('sales', 'Units sold with no agency found', 'no_agency')} />
        </Grid>
      </Section>
      <SalesByMonth note={false} />
      <Section title="Who and what sold" hint="Every unit sold, with its value under it. Press a bar for its sales.">
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' } }}>
          <Panel title="By project">
            <RankBars rows={data.sales.byProject} what="units sold" sub={sub} color={theme.palette.success.main} empty="No project sold a unit."
              drill={(b) => drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.project(b))} />
          </Panel>
          <Panel title="By agency">
            <RankBars rows={data.sales.byAgency} what="units sold" sub={sub} empty="No agency sold a unit."
              drill={(b) => drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.agency(b))} />
          </Panel>
          <Panel title="By salesperson">
            <RankBars people rows={data.sales.bySeller} what="units sold" sub={sub} color="#7C3AED" empty="No salesperson sold a unit."
              drill={(b) => drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.seller(b))} />
            {/* a bar under Mango's own name is a sale credited to nobody (api intelligence.figures.ts `soldBySeller`) */}
            {data.sales.bySeller.some((b) => isUnlinkedSeller(b.key) && b.value > 0) && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                A name marked “not linked” or “no staff profile” is Mango’s seller name, counted under nobody.
                Link it to its person in{' '}
                <Link component={RouterLink} to="/settings/seller-mapping" underline="hover">Settings › Imported seller names</Link>.
              </Typography>
            )}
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
  // A class in its own order, as its records box lists it: "Bring the most customers" from the most down,
  // each # its place in that class (owner, 2026-12-29). The search narrows it after, so a place stays put.
  const list = useMemo(() => classList(data.agencies.rows, cls)
    .filter((r) => !q.trim() || textMatches([r.name, r.code, ...r.sellers, ...r.classes.map((c) => AGENCY_CLASS_LABEL[c])], q)), [data.agencies.rows, cls, q]);
  const pg = usePagination(list, 'mgmt-agencies');
  const a = (r: AgencyScoreRow): IntelFilters => ({ agencyId: r.agencyId });
  const dr = (figure: Parameters<typeof drillOf>[0], what: string, r: AgencyScoreRow, key: string | null = null) => drillOf(figure, `${what} · ${r.name}`, key, a(r));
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
                {head('Showroom', 'right', 'Of those customers, how many visited the showroom')}{head('Reserved', 'right')}{head('Holding', 'right')}{head('Sold', 'right', SOLD_HINT)}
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
                    <DrillCell n={r.score} label={`the scorecard of ${r.name}`} drill={dr('agencies', 'Scorecard', r)} />
                    <Box sx={{ height: 4, mt: 0.25, borderRadius: 2, bgcolor: 'action.hover', overflow: 'hidden' }}>
                      <Box sx={{ height: '100%', width: `${Math.max(0, Math.min(100, r.score))}%`, bgcolor: 'primary.main' }} />
                    </Box>
                  </TableCell>
                  <TableCell align="right"><DrillCell n={r.communications} label={`communications with ${r.name}`} drill={dr('communications', 'Communications', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.meetings} label={`visits with ${r.name}`} drill={dr('visits', 'Visits', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.customers} label={`customers from ${r.name}`} drill={dr('customers', 'Customers', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.customersVisited} label={`customers of ${r.name} who visited the showroom`} drill={dr('journey', 'Showroom visits', r, 'showroom')} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.reservations} label={`reservations through ${r.name}`} drill={dr('reservations', 'Reservations', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.holdings} label={`holdings through ${r.name}`} drill={dr('holdings', 'Holdings', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.sales} label={`units sold by ${r.name}`} drill={dr('sales', 'Units sold', r)} /></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><DrillCell n={r.salesValue} label={`sales value of ${r.name}`} drill={dr('sales', 'Units sold', r)}>{money(r.salesValue)}</DrillCell></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><DrillCell n={r.avgValue} label={`the sales of ${r.name}`} drill={dr('sales', 'Units sold', r)}>{money(r.avgValue)}</DrillCell></TableCell>
                  <TableCell align="right"><DrillCell n={r.conversion ? r.customers : 0} label={`customers of ${r.name} who bought`} drill={dr('customers', 'Customers who bought', r, 'customer')}>{pct(r.conversion)}</DrillCell></TableCell>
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
  const dr = (figure: Parameters<typeof drillOf>[0], what: string, r: SellerScoreRow, key: string | null = null) => drillOf(figure, `${what} · ${r.name}`, key, s(r));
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
          <Panel title="Business results" hint="Customers, reservations, holdings and units sold.">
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
                {head('Reserved', 'right')}{head('Holding', 'right')}{head('Sold', 'right', SOLD_HINT)}{head('Sales value', 'right')}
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
                  <TableCell align="right"><DrillCell n={r.agenciesAssigned} label={`agencies of ${r.name}`} drill={dr('agencies', 'Agencies', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.agenciesContacted} label={`agencies ${r.name} contacted`} drill={dr('agencies_contacted', 'Agencies contacted', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.calls} label={`calls of ${r.name}`} drill={dr('calls', 'Calls', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.texts} label={`messages of ${r.name}`} drill={dr('texts', 'Messages', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.visits} label={`visits of ${r.name}`} drill={dr('visits', 'Visits', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.visitedUs} label={`agency visits to ${r.name}`} drill={dr('visited_us', 'Showroom visits', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.customers} label={`customers of ${r.name}`} drill={dr('customers', 'Customers', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.followUps} label={`follow-ups of ${r.name}`} drill={dr('follow_ups', 'Follow-ups', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.reservations} label={`reservations of ${r.name}`} drill={dr('reservations', 'Reservations', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.holdings} label={`holdings of ${r.name}`} drill={dr('holdings', 'Holdings', r)} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.sales} label={`units sold by ${r.name}`} drill={dr('sales', 'Units sold', r)} /></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><DrillCell n={r.salesValue} label={`sales value of ${r.name}`} drill={dr('sales', 'Units sold', r)}>{money(r.salesValue)}</DrillCell></TableCell>
                  <TableCell align="right"><DrillCell n={r.tasksCompleted} label={`tasks ${r.name} completed`} drill={dr('tasks', 'Completed tasks', r, 'completed')} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.tasksPending} label={`pending tasks of ${r.name}`} drill={dr('tasks', 'Pending tasks', r, 'pending')} /></TableCell>
                  <TableCell align="right" sx={{ color: r.tasksOverdue ? 'error.main' : undefined }}><DrillCell n={r.tasksOverdue} label={`overdue tasks of ${r.name}`} drill={dr('tasks', 'Overdue tasks', r, 'overdue')} /></TableCell>
                  <TableCell align="right"><DrillCell n={r.completionRate != null ? r.tasksCompleted : 0} label={`tasks ${r.name} completed`} drill={dr('tasks', 'Completed tasks', r, 'completed')}>{pct(r.completionRate)}</DrillCell></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1, color: theme.palette.text.secondary }}>
          Activity is what the salesperson recorded; reservations and holdings are the deal board's, and a unit sold counts for the salesperson Mango names and for those of our deal on it. A customer shared by two salespeople counts for each.
        </Typography>
      </Section>
    </>
  );
}
