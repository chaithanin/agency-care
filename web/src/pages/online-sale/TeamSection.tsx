import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { TableSkeletonBlock } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { presetRange, type DateRange } from '../../components/dateRangePresets';
import { usePageState } from '../../hooks/usePageState';
import ArrivedFilter from './ArrivedFilter';
import { howLong, leadsLink } from './onlineLeads';

/** One person's figures (api/src/online-sale/team-performance.rules.ts). Null: could not be read. */
interface Figures {
  leads: number;
  given: { rules: number; byHand: number; other: number } | null;
  response: { onTimePct: number | null; onTime: number; decided: number; medianMinutes: number | null; waitingLate: number };
  contacts: { total: number; perLead: number | null } | null;
  writtenDown: number | null;
  open: number;
  nextPlan: number | null;
  overdue: number | null;
  booked: number | null;
  came: number | null;
  won: number | null;
}
interface Team {
  from: string; to: string | null; teamSaved: boolean; capped: boolean;
  members: Array<{ id: string; name: string; left: boolean } & Figures>;
  total: Figures;
  incomplete: boolean; missing: string[];
}

const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-US'));
const share = (part: number | null, of: number) => (part === null ? '' : of ? ` (${Math.round((part / of) * 100)}%)` : '');

const COLUMNS: { label: string; about: string }[] = [
  { label: 'Person', about: 'The online team saved in Online Leads → Rules.' },
  { label: 'Leads', about: 'Online leads they hold now that arrived in these days.' },
  { label: 'Given by rules / by hand / other', about: 'How they got each lead: the online rules; a person (Assign, or who registered it); other (came with the lead from Zoho or respond.io, or not recorded).' },
  { label: 'Answered in 1 h', about: 'First answers within the hour, of the leads whose hour is over or who were answered (as on the dashboard above). Half were answered within the time below.' },
  { label: 'Contacts per lead', about: 'Calls, visits, notes and logs that reached the customer, and each day with an answer in a chat, as each row of Online Leads counts them.' },
  { label: 'Last contact written down', about: 'Leads whose last contact has words to read: its note, its report, or the message sent.' },
  { label: 'Next plan', about: 'Open leads with a next step ahead of them (a task, an appointment, a follow-up date).' },
  { label: 'Overdue', about: 'Open leads whose next step is past and still open.' },
  { label: 'Appointments', about: 'Leads with an appointment made / who came to us (to an appointment or to the office).' },
  { label: 'Deals won', about: 'Deals of these leads in a won stage.' },
];

/**
 * Online Dashboard → Team (2026-12-10): each person of the online team over the days chosen, and how
 * well they keep in touch. Every figure is one Online Leads shows on its rows; the person's leads open
 * from their number.
 */
export default function TeamSection() {
  const [range, setRange] = usePageState<DateRange>('onlineTeam.range', () => presetRange('this_month'));
  const [t, setT] = useState<Team | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    let alive = true;
    setError(''); setT(null);
    api.get<Team>('/online-sale/team', { params: { from: range.from || undefined, to: range.to || undefined } })
      .then((r) => { if (alive) setT(r.data); }).catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [range]);
  useEffect(load, [load]);

  const row = (key: string, who: ReactNode, f: Figures, seller: string | null) => {
    const link = (view: string) => leadsLink({ view, ...range, ...(seller ? { seller } : {}) });
    return (
      <TableRow key={key} hover sx={seller ? undefined : { '& td': { fontWeight: 700 } }}>
        <TableCell>{who}</TableCell>
        {/* a person's number opens their leads; the team's total is not one list of Online Leads */}
        <TableCell align="right">{f.leads && seller ? <Link component={RouterLink} to={link('all')}>{n(f.leads)}</Link> : n(f.leads)}</TableCell>
        <TableCell align="right">{f.given ? `${n(f.given.rules)} / ${n(f.given.byHand)} / ${n(f.given.other)}` : '—'}</TableCell>
        <TableCell align="right">
          {f.response.onTimePct === null ? '—' : `${f.response.onTimePct}%`}
          <Typography variant="body2" color="text.secondary">
            {f.response.decided ? `${n(f.response.onTime)} of ${n(f.response.decided)}` : 'none due yet'}
            {f.response.medianMinutes !== null && <> · half in {howLong(f.response.medianMinutes)}</>}
          </Typography>
        </TableCell>
        <TableCell align="right">{f.contacts ? (f.contacts.perLead === null ? '—' : f.contacts.perLead.toLocaleString('en-US')) : '—'}</TableCell>
        <TableCell align="right">{n(f.writtenDown)}{share(f.writtenDown, f.leads)}</TableCell>
        <TableCell align="right">{n(f.nextPlan)}{f.nextPlan === null ? '' : ` of ${n(f.open)}`}</TableCell>
        <TableCell align="right">{f.overdue && seller ? <Link component={RouterLink} to={link('overdue')} color="error.main">{n(f.overdue)}</Link> : n(f.overdue)}</TableCell>
        <TableCell align="right">{n(f.booked)} / {n(f.came)}</TableCell>
        <TableCell align="right">{n(f.won)}</TableCell>
      </TableRow>
    );
  };

  return (
    <Paper variant="outlined" sx={{ mb: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={1} alignItems={{ md: 'center' }} sx={{ p: 1.5, pb: 1 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="body1" fontWeight={700}>Online team</Typography>
          <Typography variant="body2" color="text.secondary">Each person's online leads that arrived in these days, and how they kept in touch.</Typography>
        </Box>
        <ArrivedFilter value={range} onChange={setRange} />
      </Stack>
      {error ? <Box p={1.5}><LoadError what="the online team" error={error} onRetry={load} /></Box> : !t ? <TableSkeletonBlock cols={8} /> : (
        <>
          {!t.teamSaved && <Alert severity="info" sx={{ mx: 1.5, mb: 1 }}>The online team is not saved yet, so everybody who can be given leads is shown. Choose the team in Online Leads → Rules.</Alert>}
          {t.capped && <Alert severity="warning" sx={{ mx: 1.5, mb: 1 }}>Only the first 5,000 leads of these days are counted. Choose fewer days.</Alert>}
          {t.incomplete && <Alert severity="warning" sx={{ mx: 1.5, mb: 1 }}>Could not be read just now: {t.missing.join(', ')}. Those figures show as —, not as 0.</Alert>}
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ minWidth: 1100, '& td': { verticalAlign: 'top' } }}>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  {COLUMNS.map((c, i) => (
                    <Tooltip key={c.label} title={c.about} placement="top"><TableCell align={i ? 'right' : 'left'}>{c.label}</TableCell></Tooltip>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {t.members.map((m) => row(m.id, <StaffName name={m.name} employeeId={m.id} sub={m.left ? 'Has left' : null} />, m, m.id))}
                {!t.members.length && <TableRow><TableCell colSpan={COLUMNS.length}><Typography variant="body2" color="text.secondary">Nobody is in the online team.</Typography></TableCell></TableRow>}
                {t.members.length > 1 && row('total', 'Team', t.total, null)}
              </TableBody>
            </Table>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
            {COLUMNS.slice(1).map((c) => `${c.label}: ${c.about}`).join(' ')}
          </Typography>
        </>
      )}
    </Paper>
  );
}
