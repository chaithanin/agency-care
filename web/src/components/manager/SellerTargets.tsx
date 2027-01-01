import { useCallback, useState, type ReactNode } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import PersonRemoveRoundedIcon from '@mui/icons-material/PersonRemoveRounded';
import DrillDown from '../DrillDown';
import PersonChip from '../PersonChip';
import { RowNoCell, RowNoHead, RowNoText } from '../RowNo';
import SearchField, { NoMatchRow, useTextFilter } from '../SearchField';
import type { WorkListOpen } from '../WorkList';
import { CellNumber, Empty, Section, num } from '../reportBlocks';
import { formatDate, formatMoney, formatMoneyShort } from '../../utils/format';

/**
 * Targets and the sellers' table of the Manager Report (2026-12-08: "add option to set up team target or
 * individual target and see the target meaning here so we can clear what is our expectation"). Every
 * target says three things: what was made, what is asked for the month, and what is expected by today.
 */

export type Pace = 'met' | 'on_track' | 'behind' | 'no_target';
export type TargetFig = { actual: number; target: number | null; pct: number | null; pace: Pace; /** The share of the target due by the report's last day. */ expected: number | null };
type TeamFig = TargetFig & { targetFrom: 'team' | 'sellers' | null };
/** A month's five target figures (owner, 2026-12-27); `F` is a team's figure, which also says whose target it is. */
type TopicFigs<F extends TargetFig> = { visits: F; visitedUs: F; customers: F; sales: F & { units: number }; calls: F };
export interface TeamTargetsData extends TopicFigs<TeamFig> {
  period: string;
  teams: ({ teamId: string; name: string; sellers: number } & TopicFigs<TeamFig>)[];
  sellersWithTargets: number;
  /** Sold by somebody who is not a seller in the table, or under a Mango name nobody has mapped. */
  salesOther: { units: number; value: number; names: string[] } | null;
}
export interface SellerRow {
  employeeId: string; name: string; code: string | null; position: string | null; photoUrl: string | null; teamId: string | null; team: string | null;
  split: Record<string, { planned: number; done: number }>;
  /** How many of each kind of work: api/src/work-ledger/work-ledger.rules.ts. */
  work: Record<string, number>; reportsMissing: number; soldValue: number;
  callLog: number; onlineLeads: number; tasks: { open: number; overdue: number };
  month: TopicFigs<TargetFig>;
}

const PACE: Record<Pace, { label: string; color: 'success' | 'info' | 'error' | 'default' }> = {
  met: { label: 'Target met', color: 'success' },
  on_track: { label: 'On track', color: 'info' },
  behind: { label: 'Behind', color: 'error' },
  no_target: { label: 'No target', color: 'default' },
};
/**
 * The five targets, in the owner's order and words (2026-12-27: "Please fix target topics and update across
 * program - Agency visits office - Agency visit us - Bring customer - Sale - Call"), and the work each one
 * counts: the same kind as the sellers' column of that name, so the two read the same number. The server's
 * list is api/src/manager-report/manager-report.rules.ts TARGET_TOPICS; the target history and Set targets
 * read this one.
 */
export const TARGETS = [
  { key: 'visits', field: 'visitTarget', label: 'Agency visits office', kind: 'visit_agency', money: false, means: "visits made to an agency's office this month" },
  { key: 'visitedUs', field: 'visitedUsTarget', label: 'Agency visits us', kind: 'agency_visits_us', money: false, means: 'visits an agency made to us this month: office visits by an agency, Agency Visits Us reports, showroom appointments that took place, U on the Agency Matrix' },
  { key: 'customers', field: 'customerTarget', label: 'Bring customer', kind: 'have_customer', money: false, means: "customers who came this month, as the sellers' Have customer column counts them" },
  { key: 'sales', field: 'salesTarget', label: 'Sale', kind: 'sold', money: true, means: 'rooms booked in Mango this month, at the net price' },
  { key: 'calls', field: 'callTarget', label: 'Call', kind: 'call_agency', money: false, means: "calls made to agencies this month, from the sellers' reports and the phone log" },
] as const;
export type TargetTopic = (typeof TARGETS)[number];

export function TargetCell({ t, money, asOf, label, onClick }: { t: TargetFig; money?: boolean; asOf: string; label: string; onClick: () => void }) {
  const fmt = (n: number) => (money ? formatMoneyShort(n) : num(n));
  const m = PACE[t.pace];
  return (
    <DrillDown onClick={t.actual > 0 ? onClick : undefined} label={`Open ${label}`}>
      <Box sx={{ minWidth: 148 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 700 }}>
          {fmt(t.actual)}{t.target !== null && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}> of {fmt(t.target)}</Box>}
        </Typography>
        {t.target !== null && (
          <LinearProgress variant="determinate" value={Math.min(100, t.pct ?? 0)} color={t.pace === 'behind' ? 'error' : t.pace === 'met' ? 'success' : 'primary'}
            sx={{ height: 6, borderRadius: 3, my: 0.5 }} />
        )}
        <Chip size="small" color={m.color} variant={t.pace === 'no_target' ? 'outlined' : 'filled'} label={t.pct === null ? m.label : `${t.pct}% · ${m.label}`} sx={{ fontWeight: 700 }} />
        {t.expected !== null && t.pace !== 'met' && (
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.25, whiteSpace: 'nowrap' }}>{fmt(t.expected)} expected by {formatDate(asOf)}</Typography>
        )}
      </Box>
    </DrillDown>
  );
}

/** The team's targets: everybody together, then each team. */
export function TeamTargets({ targets, monthStart, monthEnd, asOf, person, hint, onSet, onOpen }: {
  targets: TeamTargetsData; monthStart: string; monthEnd: string; asOf: string; person: { employeeId: string; name: string } | null; hint?: string;
  onSet?: () => void; onOpen: (o: WorkListOpen) => void;
}) {
  const any = targets.sellersWithTargets > 0 || [targets, ...targets.teams].some((t) => TARGETS.some((x) => t[x.key].target !== null));
  const rows = [
    { key: 'all', name: person ? person.name : 'Whole sales team', sub: null as string | null, filter: person ? { employeeId: person.employeeId } : {}, fig: targets },
    ...targets.teams.map((t) => ({ key: t.teamId, name: t.name, sub: `${num(t.sellers)} ${t.sellers === 1 ? 'seller' : 'sellers'}` as string | null, filter: { teamId: t.teamId }, fig: t })),
  ];
  return (
    <Section id="mr-targets" title={`Targets · ${targets.period}`} hint={`Month to date (${formatDate(monthStart)} – ${formatDate(asOf)}). ${hint ?? ''}`}
      right={onSet ? <Button startIcon={<FlagRoundedIcon />} onClick={onSet}>Set targets</Button> : undefined}>
      {!any && (
        <Alert severity="info" sx={{ mb: 1.5 }}>No targets are set for {targets.period} yet.{onSet ? ` Press Set targets to add ${TARGETS.map((x) => x.label.toLowerCase()).join(', ')} targets for a team or for each seller.` : ''}</Alert>
      )}
      <Stack spacing={1.5}>
        {rows.map((r) => (
          <Box key={r.key} sx={{ display: 'grid', gap: 1.5, alignItems: 'start', gridTemplateColumns: { xs: 'repeat(auto-fill, minmax(150px, 1fr))', lg: `180px repeat(${TARGETS.length}, minmax(0, 1fr))` }, borderTop: r.key === 'all' ? 0 : 1, borderColor: 'divider', pt: r.key === 'all' ? 0 : 1.5 }}>
            <Box sx={{ gridColumn: { xs: '1 / -1', lg: 'auto' } }}>
              <Typography sx={{ fontWeight: 800, fontSize: 17 }}>{r.name}</Typography>
              {r.sub && <Typography variant="body2" color="text.secondary">{r.sub}</Typography>}
            </Box>
            {TARGETS.map((x) => {
              const t = r.fig[x.key];
              return (
                <Paper key={x.key} variant="outlined" sx={{ p: 1.5 }}>
                  <Typography sx={{ fontWeight: 700, mb: 0.5 }}>{x.label}</Typography>
                  <TargetCell t={t} money={x.money} asOf={asOf} label={`${x.label} of ${r.name}`}
                    onClick={() => onOpen({ title: `${x.label} · ${r.name}`, hint: 'the whole month', filter: { from: monthStart, to: monthEnd, kind: x.kind, ...r.filter } })} />
                  {t.targetFrom === 'sellers' && !person && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>The sum of the sellers&apos; own targets</Typography>}
                </Paper>
              );
            })}
          </Box>
        ))}
      </Stack>
      {targets.salesOther && (
        <Typography sx={{ fontSize: 15, mt: 1.5 }}>
          Sold in {targets.period} by people who are not in the sellers&apos; table: <b>{num(targets.salesOther.units)}</b> unit{targets.salesOther.units === 1 ? '' : 's'},{' '}
          <b>{formatMoney(targets.salesOther.value)}</b> ({targets.salesOther.names.join(', ')}). The whole team&apos;s Sales above includes it.
        </Typography>
      )}
    </Section>
  );
}

/** The columns of the period's work. `bucket` is the plan type whose plans were not made. */
const WORK: { kind: string; label: string; bucket?: string }[] = [
  { kind: 'visit_agency', label: 'We visit the agency', bucket: 'weVisit' },
  { kind: 'agency_visits_us', label: 'Agency visits us' },
  { kind: 'call_agency', label: 'Call agency', bucket: 'call' },
  { kind: 'text_agency', label: 'Text agency' },
  { kind: 'have_customer', label: 'Have customer' },
  { kind: 'holding', label: 'Holding' },
  { kind: 'sold', label: 'Sold' },
];

export function SellersTable({ sellers, period, range, month, asOf, today, hasTeams, onRange, onSet, onOpen, onNotMade, onPerson, onLog, onLeads, onTasks, onHistory, onRemove, removing }: {
  sellers: SellerRow[]; period: string; range: { from: string; to: string }; month: { from: string; to: string }; asOf: string; today: string; hasTeams: boolean;
  onRange: (from: string, to: string) => void; onSet?: () => void;
  onOpen: (o: WorkListOpen) => void;
  onNotMade: (s: SellerRow, bucket: string, label: string, n: number) => void;
  onPerson: (id: string) => void; onLog: (s: SellerRow) => void; onLeads: (s: SellerRow) => void; onTasks: (s: SellerRow, filter: 'open' | 'overdue') => void;
  /** Their targets and results of the months before (2026-12-15, #5). */
  onHistory?: (s: SellerRow) => void;
  /**
   * Take a seller off the month's target list, from the report itself (owner, 2026-12-27: "Add option to remove
   * sellers from target dashboard"). Only for those who may set targets; the page asks first. `removing` is
   * the seller whose removal is being saved.
   */
  onRemove?: (s: SellerRow) => void;
  removing?: string;
}) {
  const phone = useMediaQuery(useTheme().breakpoints.down('md'));
  const [team, setTeam] = useState('');
  const fields = useCallback((s: SellerRow) => [s.name, s.code, s.position, s.team], []);
  const search = useTextFilter<SellerRow>(fields, '', 'managerReport.sellersQ');
  const teams = [...new Map(sellers.filter((s) => s.teamId).map((s) => [s.teamId as string, s.team ?? 'Team'])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const rows = search.filter(sellers).filter((s) => !team || s.teamId === team);

  const worked = (s: SellerRow, w: (typeof WORK)[number]) => {
    const n = s.work[w.kind] ?? 0;
    const p = w.bucket ? s.split[w.bucket] : undefined;
    const left = p ? Math.max(0, p.planned - p.done) : 0;
    return (
      <>
        <CellNumber n={n} label={`${w.label} of ${s.name}`} onClick={() => onOpen({ title: `${w.label} · ${s.name}`, filter: { ...range, kind: w.kind, employeeId: s.employeeId } })} />
        {left > 0 && (
          <Link component="button" type="button" underline="hover" color="text.secondary" onClick={() => onNotMade(s, w.bucket!, w.label, left)}
            sx={{ display: 'block', fontSize: 13, whiteSpace: 'nowrap', ml: 'auto' }}>{num(left)} planned, not made</Link>
        )}
      </>
    );
  };
  const missing = (s: SellerRow) => (
    <CellNumber n={s.reportsMissing} label={`missing reports of ${s.name}`} onClick={() => onOpen({ title: `Report missing · ${s.name}`, filter: { ...range, report: 'missing', employeeId: s.employeeId } })}>
      <Box component="span" sx={{ color: s.reportsMissing ? 'error.main' : undefined }}>{num(s.reportsMissing)}</Box>
    </CellNumber>
  );
  const tasks = (s: SellerRow) => (
    <>
      <CellNumber n={s.tasks.open} label={`open tasks of ${s.name}`} onClick={() => onTasks(s, 'open')} />{' / '}
      <CellNumber n={s.tasks.overdue} label={`overdue tasks of ${s.name}`} onClick={() => onTasks(s, 'overdue')}>
        <Box component="span" sx={{ color: s.tasks.overdue ? 'error.main' : undefined }}>{num(s.tasks.overdue)}</Box>
      </CellNumber>
    </>
  );
  const target = (s: SellerRow, x: (typeof TARGETS)[number]) => (
    <TargetCell t={s.month[x.key]} money={x.money} asOf={asOf} label={`${x.label} of ${s.name} in ${period}`}
      onClick={() => onOpen({ title: `${x.label} · ${s.name}`, hint: 'the whole month', filter: { ...month, kind: x.kind, employeeId: s.employeeId } })} />
  );
  const extra: { label: string; cell: (s: SellerRow) => ReactNode }[] = [
    { label: 'Report missing', cell: missing },
    { label: 'Phone log', cell: (s) => <CellNumber n={s.callLog} label={`phone log of ${s.name}`} onClick={() => onLog(s)} /> },
    { label: 'Online leads', cell: (s) => <CellNumber n={s.onlineLeads} label={`online leads of ${s.name}`} onClick={() => onLeads(s)} /> },
    { label: 'Tasks open / overdue', cell: tasks },
  ];
  const name = (s: SellerRow) => (
    <Box>
      <Box component="button" type="button" onClick={() => onPerson(s.employeeId)} aria-label={`Show the report for ${s.name}`}
        sx={{ cursor: 'pointer', border: 0, p: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left' }}>
        <PersonChip name={s.name} photoUrl={s.photoUrl} sub={[s.code, s.team].filter(Boolean).join(' · ') || undefined} size={32} bold />
      </Box>
      {onHistory && (
        <Link component="button" type="button" underline="hover" onClick={() => onHistory(s)} aria-label={`Target history of ${s.name}`}
          sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontSize: 13, mt: 0.5 }}>
          <HistoryRoundedIcon sx={{ fontSize: 16 }} />Target history
        </Link>
      )}
      {onRemove && (
        <Link component="button" type="button" underline="hover" color="error" disabled={!!removing} onClick={() => onRemove(s)}
          aria-label={`Take ${s.name} off the target list`}
          sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontSize: 13, mt: 0.5, '&[disabled]': { color: 'text.disabled', cursor: 'default' } }}>
          {removing === s.employeeId ? <CircularProgress size={14} /> : <PersonRemoveRoundedIcon sx={{ fontSize: 16 }} />}
          {removing === s.employeeId ? 'Removing…' : 'Remove from targets'}
        </Link>
      )}
    </Box>
  );
  const sticky = { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper' } as const;

  return (
    <Section id="mr-sellers" title="Each seller" hint="Press a name to see the whole report for that person, or a number to see the records and what the seller wrote."
      right={onSet ? <Button startIcon={<FlagRoundedIcon />} onClick={onSet}>Set targets</Button> : undefined}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1.5 }}>
        <SearchField value={search.query} onChange={search.setQuery} placeholder="Search seller, code or team" />
        {teams.length > 1 && (
          <TextField select size="small" label="Team" value={team} onChange={(e) => setTeam(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">All teams</MenuItem>
            {teams.map(([id, label]) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
          </TextField>
        )}
        <TextField size="small" type="date" label="From" value={range.from} InputLabelProps={{ shrink: true }} inputProps={{ max: today }}
          onChange={(e) => e.target.value && onRange(e.target.value, e.target.value > range.to ? e.target.value : range.to)} />
        <TextField size="small" type="date" label="To" value={range.to} InputLabelProps={{ shrink: true }} inputProps={{ min: range.from }}
          onChange={(e) => e.target.value && e.target.value >= range.from && onRange(range.from, e.target.value)} />
        <Button size="small" variant="outlined" sx={{ minHeight: 40 }}
          onClick={() => onOpen({ title: team ? `Everything ${teams.find(([id]) => id === team)?.[1]} did` : 'Everything the sellers did', filter: { ...range, ...(team ? { teamId: team } : {}) } })}>
          Search their records
        </Button>
        {(search.active || team) && <Typography variant="body2" color="text.secondary" role="status">{rows.length} of {sellers.length}</Typography>}
      </Stack>
      <Box sx={{ mb: 1.5, p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
        <Typography sx={{ fontSize: 14, fontWeight: 700 }}>What we expect in {period}</Typography>
        {TARGETS.map((x) => <Typography key={x.key} sx={{ fontSize: 14, color: 'text.secondary' }}><b>{x.label}</b>: {x.means}.</Typography>)}
        <Typography sx={{ fontSize: 14, color: 'text.secondary' }}>
          A target is for the whole month. &quot;Expected by&quot; is the share due on that day; below it the seller is Behind.{hasTeams ? ' The teams’ targets are in the Targets section above.' : ''}
        </Typography>
      </Box>
      {!sellers.length ? <Empty>No active sellers.</Empty> : phone ? (
        <Stack spacing={1}>
          {rows.map((s, i) => (
            <Paper key={s.employeeId} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" alignItems="center" gap={0.5}><RowNoText n={i + 1} />{name(s)}</Stack>
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', my: 1.5 }}>
                {TARGETS.map((x) => <Box key={x.key}><Typography variant="body2" color="text.secondary" fontWeight={700}>{x.label}</Typography>{target(s, x)}</Box>)}
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.5, alignItems: 'start' }}>
                {[...WORK.map((w) => ({ label: w.label, cell: (r: SellerRow) => worked(r, w) })), ...extra].map((c) => [
                  <Typography key={`${c.label}-l`} variant="body2" color="text.secondary">{c.label}</Typography>,
                  <Box key={c.label} sx={{ textAlign: 'right' }}>{c.cell(s)}</Box>,
                ])}
              </Box>
            </Paper>
          ))}
          {!rows.length && <Empty>No seller matches.</Empty>}
        </Stack>
      ) : (
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, maxHeight: '80vh' }}>
          <Table size="small" stickyHeader sx={{ '& th': { fontWeight: 700, fontSize: 14, lineHeight: 1.25, verticalAlign: 'bottom' }, '& td': { verticalAlign: 'top', fontSize: 16 } }}>
            <TableHead>
              <TableRow>
                <RowNoHead />
                <TableCell sx={{ position: 'sticky', left: 0, zIndex: 4, minWidth: 180 }}>Seller</TableCell>
                {TARGETS.map((x) => <TableCell key={x.key}>{x.label} · target</TableCell>)}
                {WORK.map((w) => <TableCell key={w.kind} align="right">{w.label}</TableCell>)}
                {extra.map((c) => <TableCell key={c.label} align="right">{c.label}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((s, i) => (
                <TableRow key={s.employeeId} hover>
                  <RowNoCell n={i + 1} />
                  <TableCell sx={sticky}>{name(s)}</TableCell>
                  {TARGETS.map((x) => <TableCell key={x.key}>{target(s, x)}</TableCell>)}
                  {WORK.map((w) => <TableCell key={w.kind} align="right">{worked(s, w)}</TableCell>)}
                  {extra.map((c) => <TableCell key={c.label} align="right" sx={{ whiteSpace: 'nowrap' }}>{c.cell(s)}</TableCell>)}
                </TableRow>
              ))}
              {!rows.length && <NoMatchRow query={search.query || 'this team'} cols={TARGETS.length + WORK.length + extra.length + 2} what="seller" onClear={() => { search.setQuery(''); setTeam(''); }} />}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Section>
  );
}
