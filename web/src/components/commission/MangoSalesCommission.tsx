import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Link, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
  COUNT_BY_OPTIONS, DIRECT_FILTER, NEEDS_LINK_FILTER, NO_TYPE_FILTER, salesCommissionApi,
  type CountBy, type SalesCommission, type SalesCommissionAgency,
} from '../../api/salesCommission';
import { errMsg } from '../../api/client';
import DrillDown from '../DrillDown';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import SearchField from '../SearchField';
import { TableSkeletonBlock } from '../Skeletons';
import { useDebounced } from '../../hooks/useDebounced';
import { formatDateTime, formatMoney } from '../../utils/format';
import { businessToday, monthRange } from '../../utils/today';
import MangoSalesCommissionAgencies, { AGENCY_SALES_PATH } from './MangoSalesCommissionAgencies';
import MangoSalesCommissionDays from './MangoSalesCommissionDays';
import MangoSalesCommissionRows from './MangoSalesCommissionRows';
import { dayLabel, n } from './mangoCommissionFormat';

/**
 * Commissions › From Mango sales (owner, 2026-12-11: "connect to mango data base see report of
 * comission for agency from there").
 *
 * Mango has no commission report, so this is worked out by the server from the Mango sales report
 * uploaded on Agency Sales: Price by contract × the agency's rate, day by day, per agency, booking
 * by booking (`GET /agency-sales/commission`). The page counts nothing itself.
 *
 * Read only. Managers and admins: the switch that opens it is theirs only, and the API refuses
 * everyone else.
 */

/**
 * A figure, and the way to what it counts: the commission opens the agencies it adds up from, the
 * sales value the bookings, and the three kinds of booking with no commission narrow the page to
 * themselves (the agency filter) - so the rows shown always add up to the figure clicked.
 */
function Tile({ label, value, hint, tone, onClick, active }: {
  label: string; value: string; hint?: string; tone?: string; onClick: () => void; active?: boolean;
}) {
  return (
    <Box sx={{ flex: { xs: '1 1 140px', sm: '1 1 170px' }, minWidth: 0 }}>
      <DrillDown onClick={onClick} active={active} label={`${label}: ${value}. Show what it counts`}>
        <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
          <Typography variant="caption" color="text.secondary">{label}</Typography>
          <Typography variant="h5" fontWeight={800} sx={{ color: tone ?? 'text.primary', mt: 0.5, fontVariantNumeric: 'tabular-nums', fontSize: { xs: '1.1rem', sm: undefined } }}>{value}</Typography>
          {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
        </Paper>
      </DrillDown>
    </Box>
  );
}

const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;

export default function MangoSalesCommission({ switcher }: { switcher: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const today = businessToday();
  const thisMonth = monthRange(today);

  // Kept in the address like the deal entries' filters, so a view can be shared. An empty `from=`
  // and `to=` is "All time"; with neither in the address, this month.
  const [by, setBy] = useState<CountBy>(() => COUNT_BY_OPTIONS.find((o) => o.value === params.get('by'))?.value ?? 'contract');
  const [from, setFrom] = useState(() => params.get('from') ?? thisMonth.from);
  const [to, setTo] = useState(() => params.get('to') ?? thisMonth.to);
  const [project, setProject] = useState(() => params.get('project') ?? '');
  const [agencyId, setAgencyId] = useState(() => params.get('agency') ?? '');
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const query = useDebounced(q, 300);

  const [data, setData] = useState<SalesCommission | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const asked = useRef(0);
  const agenciesAt = useRef<HTMLDivElement>(null);
  const bookingsAt = useRef<HTMLDivElement>(null);
  const scrollTo = (at: { current: HTMLDivElement | null }) => at.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const narrowTo = (filter: string) => { setAgencyId(agencyId === filter ? '' : filter); setQ(''); };

  const load = useCallback(async () => {
    const mine = ++asked.current;
    setLoading(true);
    try {
      const out = await salesCommissionApi.get({ by, from, to, project, agencyId, q: query });
      if (mine !== asked.current) return; // a later filter has already asked again
      setData(out);
      setError('');
    } catch (e) {
      if (mine === asked.current) setError(errMsg(e));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, [by, from, to, project, agencyId, query]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const next = new URLSearchParams(params);
    next.set('view', 'mango');
    next.set('by', by);
    next.set('from', from);
    next.set('to', to);
    for (const [k, v] of [['project', project], ['agency', agencyId], ['q', q]] as const) {
      v ? next.set(k, v) : next.delete(k);
    }
    // replace: filters, the search box among them, are not steps to go Back through
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [by, from, to, project, agencyId, q]);

  const year = today.slice(0, 4);
  const presets = [
    { label: 'This month', ...thisMonth },
    { label: 'Last month', ...monthRange(today, -1) },
    { label: 'This year', from: `${year}-01-01`, to: `${year}-12-31` },
    { label: 'All time', from: '', to: '' },
  ];
  const setPeriod = (p: { from: string; to: string }) => { setFrom(p.from); setTo(p.to); };
  const showAgency = (a: SalesCommissionAgency) => {
    if (a.agencyId) { setAgencyId(a.agencyId); setQ(''); }
    else { setAgencyId(''); setQ(a.agentCodes[0] ?? a.name); }
  };
  const filtered = !!(project || agencyId || q);
  const countedBy = (COUNT_BY_OPTIONS.find((o) => o.value === by)?.label ?? 'Contract date').toLowerCase();

  return (
    <Box>
      {switcher}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Commission from Mango sales</Typography>
          <Typography variant="body2" color="text.secondary">
            Day by day and per agency, from the Mango sales report uploaded on Agency Sales.
          </Typography>
        </Box>
        <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      <Alert severity="info" sx={{ mb: 2 }}>
        <Typography variant="body2" fontWeight={700}>Worked out here, not read from Mango: Mango has no commission report.</Typography>
        <Typography variant="body2" component="div">
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            <li>
              Each booking's <b>Price by contract</b> in Mango × its agency's commission rate: the agency's own contract rate,
              or the company default for its type
              {data ? ` (Company ${data.defaults.companyDefaultPct}%, Freelance ${data.defaults.freelanceDefaultPct}%)` : ''}.
            </li>
            <li>Promotions, discounts and other deductions that lower the basis are <b>not</b> taken off.</li>
            <li>
              The commission payable on a deal is still the entries recorded on that deal (<b>Deal entries</b>).
            </li>
            <li>
              Cancelled bookings are left out. Bookings with no agent in Mango are direct sales, with no commission.
              Due: a week after the contract date.
            </li>
          </ul>
        </Typography>
        {data && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {data.imports.length
              ? <>Source: {data.imports.map((i) => `${i.project} (uploaded ${formatDateTime(i.uploadedAt)}${i.uploadedByName ? ` by ${i.uploadedByName}` : ''})`).join('; ')}. </>
              : 'No Mango sales report uploaded yet. '}
            A newer report is uploaded on <Link component={RouterLink} to={AGENCY_SALES_PATH}>Agencies › Agency Sales</Link>.
          </Typography>
        )}
      </Alert>

      {/* Filters: one row above everything they drive */}
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} sx={{ mb: 1 }}>
        <SearchField value={q} onChange={setQ} placeholder="Customer, unit or agency" width={240} />
        <TextField select size="small" label="Count by" value={by} sx={{ minWidth: 150 }}
          onChange={(e) => setBy(e.target.value as CountBy)}
        >
          {COUNT_BY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Project" value={project} sx={{ minWidth: 160 }}
          onChange={(e) => setProject(e.target.value)}
        >
          <MenuItem value="">All</MenuItem>
          {project && !data?.options.projects.includes(project) && <MenuItem value={project}>{project}</MenuItem>}
          {(data?.options.projects ?? []).map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Agency" value={agencyId} sx={{ minWidth: 190 }}
          onChange={(e) => setAgencyId(e.target.value)}
        >
          <MenuItem value="">All</MenuItem>
          <MenuItem value={NEEDS_LINK_FILTER}>Not linked to an agency</MenuItem>
          <MenuItem value={NO_TYPE_FILTER}>Agency type not set</MenuItem>
          <MenuItem value={DIRECT_FILTER}>Direct sales (no agent)</MenuItem>
          {agencyId && ![NEEDS_LINK_FILTER, NO_TYPE_FILTER, DIRECT_FILTER].includes(agencyId) && !data?.options.agencies.some((a) => a.id === agencyId)
            && <MenuItem value={agencyId}>Selected agency</MenuItem>}
          {(data?.options.agencies ?? []).map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
        </TextField>
        <TextField size="small" type="date" label="From" value={from} InputLabelProps={{ shrink: true }} sx={{ width: 155 }}
          onChange={(e) => setFrom(e.target.value)} />
        <TextField size="small" type="date" label="To" value={to} InputLabelProps={{ shrink: true }} sx={{ width: 155 }}
          onChange={(e) => setTo(e.target.value)} />
        {filtered && <Button size="small" onClick={() => { setProject(''); setAgencyId(''); setQ(''); }}>Clear filters</Button>}
      </Stack>
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={0.75} alignItems="center" sx={{ mb: 2 }}>
        {presets.map((p) => (
          <Button key={p.label} size="small" variant={p.from === from && p.to === to ? 'contained' : 'outlined'} onClick={() => setPeriod(p)}>
            {p.label}
          </Button>
        ))}
        <Typography variant="caption" color="text.secondary">
          {from || to ? `By ${countedBy}, ${from ? dayLabel(from) : 'the start'} to ${to ? dayLabel(to) : 'today'}.` : `By ${countedBy}, all time.`}
        </Typography>
      </Stack>

      {error ? (
        <LoadError what="the commission from Mango sales" error={error} onRetry={load} />
      ) : !data ? (
        <TableSkeletonBlock rows={6} />
      ) : (
        <Box sx={{ opacity: loading ? 0.6 : 1, transition: 'opacity 120ms' }}>
          <Stack direction="row" flexWrap="wrap" useFlexGap gap={1.5} sx={{ mb: 1 }}>
            <Tile
              label="Commission" value={formatMoney(data.totals.commission, 2)} tone="primary.main"
              hint={`on ${plural(data.totals.priced, 'booking')}`} onClick={() => scrollTo(agenciesAt)}
            />
            <Tile
              label="Sales value through agencies" value={formatMoney(data.totals.value)}
              hint={`${plural(data.totals.rows, 'booking')} · ${plural(data.totals.units, 'unit')}`} onClick={() => scrollTo(bookingsAt)}
            />
            <Tile
              label="Not linked to an agency" value={plural(data.totals.needsLink.rows, 'booking')}
              hint={`${formatMoney(data.totals.needsLink.value)} · no rate`} tone={data.totals.needsLink.rows ? 'warning.main' : undefined}
              onClick={() => narrowTo(NEEDS_LINK_FILTER)} active={agencyId === NEEDS_LINK_FILTER}
            />
            <Tile
              label="Agency type not set" value={plural(data.totals.noRate.rows, 'booking')}
              hint={`${formatMoney(data.totals.noRate.value)} · no rate`} tone={data.totals.noRate.rows ? 'warning.main' : undefined}
              onClick={() => narrowTo(NO_TYPE_FILTER)} active={agencyId === NO_TYPE_FILTER}
            />
            <Tile
              label="Direct sales, no commission" value={plural(data.direct.units, 'unit')}
              hint={`${formatMoney(data.direct.value)} · no agent in Mango`}
              onClick={() => narrowTo(DIRECT_FILTER)} active={agencyId === DIRECT_FILTER}
            />
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
            Left out of every figure: {plural(data.cancelled.rows, 'cancelled booking')} ({formatMoney(data.cancelled.value)}).
          </Typography>

          {data.totals.needsLink.rows > 0 && (
            <Alert severity="warning" sx={{ mb: 1 }}
              action={agencyId !== NEEDS_LINK_FILTER ? <Button color="inherit" size="small" onClick={() => narrowTo(NEEDS_LINK_FILTER)}>Show them</Button> : undefined}
            >
              {plural(data.totals.needsLink.rows, 'booking')} ({formatMoney(data.totals.needsLink.value)}){' '}
              {data.totals.needsLink.rows === 1 ? 'is' : 'are'} from Mango agents not linked to an agency in the register, so there is
              no rate and no commission here. Link them on <Link component={RouterLink} to={AGENCY_SALES_PATH}>Agencies › Agency Sales</Link>.
            </Alert>
          )}
          {data.totals.noRate.rows > 0 && (
            <Alert severity="warning" sx={{ mb: 1 }}
              action={agencyId !== NO_TYPE_FILTER ? <Button color="inherit" size="small" onClick={() => narrowTo(NO_TYPE_FILTER)}>Show them</Button> : undefined}
            >
              {plural(data.totals.noRate.rows, 'booking')} ({formatMoney(data.totals.noRate.value)}){' '}
              {data.totals.noRate.rows === 1 ? 'is' : 'are'} from agencies with no type (Company or Freelance), so no rate applies and no
              amount is guessed. Set the type on the agency's page (Edit › 2. Agreement Information); these bookings are marked{' '}
              <b>Agency type not set</b> below.
            </Alert>
          )}
          {data.undated.rows > 0 && (
            <Alert severity="info" sx={{ mb: 1 }}>
              {plural(data.undated.rows, 'booking')} ({formatMoney(data.undated.value)}) {data.undated.rows === 1 ? 'has' : 'have'} no{' '}
              {countedBy} in Mango yet, so {data.undated.rows === 1 ? 'it is' : 'they are'} on no day and not counted here. A booking counts
              once Mango records one.
            </Alert>
          )}

          {!data.rows.length ? (
            <Paper variant="outlined" sx={{ mt: 1 }}>
              {!data.imports.length ? (
                <EmptyState title="No Mango sales report yet" message="Upload the Mango sales report on Agencies › Agency Sales; the commission is worked out from it." />
              ) : (
                <EmptyState
                  title={filtered ? 'Nothing matches these filters' : 'No bookings in this period'}
                  message={data.latestDay
                    ? `The latest ${countedBy} in the Mango uploads${filtered ? ' for these filters' : ''} is ${dayLabel(data.latestDay)}.`
                    : `No booking in the Mango uploads has a ${countedBy}${filtered ? ' for these filters' : ''}.`}
                >
                  {data.latestDay && (
                    <Button variant="outlined" onClick={() => setPeriod(monthRange(data.latestDay!))}>Show that month</Button>
                  )}
                </EmptyState>
              )}
            </Paper>
          ) : (
            <Box sx={{ mt: 1 }}>
              {data.days.length > 0 && <MangoSalesCommissionDays data={data} from={from} to={to} />}
              <Box ref={agenciesAt} sx={{ scrollMarginTop: 72 }}>
                {data.agencies.length > 0 && <MangoSalesCommissionAgencies agencies={data.agencies} onShow={showAgency} />}
              </Box>
              <Box ref={bookingsAt} sx={{ scrollMarginTop: 72 }}>
                <MangoSalesCommissionRows data={data} />
              </Box>
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
