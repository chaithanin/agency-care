import { type ReactNode, useEffect, useState } from 'react';
import { Box, Button, Chip, Grid, Link, Paper, Stack, TextField, Typography } from '@mui/material';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import PageBreadcrumbs from '../../components/PageBreadcrumbs';
import { ListSkeleton } from '../../components/Skeletons';
import { toast } from '../../components/toast';
import { openDataReport } from '../../utils/pageExport';
import { businessToday } from '../../utils/today';
import { BIG, LATE_TEXT, delayText } from './mgmt';
import { Face } from './TaskCard';
import TaskQuickUpdate from '../../components/task/TaskQuickUpdate';
import { ExportOnly } from '../../auth/exportAccess';

/**
 * The managers' day, one card each, and the same as a printable page (owner, 2026-12-10: "Make report:
 * what each manager is doing now, today's meetings, their call and text activity; printable"). Where
 * each line comes from: api/src/management/daily-report.rules.ts. Printing uses the app's own report
 * window (utils/pageExport.ts), so it is saved as a PDF the way every other list is.
 */
interface Person {
  employeeId: string; name: string; position: string; photoUrl: string | null;
  now: { atAgency: { agency: string | null; since: string | null } | null; working: { id: string; title: string }[] } | null;
  app: { actions: number; last: string | null };
  tasks: { id: string; title: string; status: string; late: number; marks: { key: string; label: string }[] }[];
  taskCount: number;
  meetings: { kind: 'meeting' | 'appointment'; id: string; title: string; time: string | null; detail: string | null; reported: boolean | null; link: string }[];
  calls: { total: number; outgoing: number; incoming: number; answered: number; minutes: number; rows: { time: string | null; who: string | null; line: string }[] };
  texts: { total: number; rows: { time: string | null; who: string | null; how: string | null }[] };
  agencyVisits: number;
  officeVisits: number;
}
interface Report { day: string; today: string; isToday: boolean; people: Person[] }

const position = (p: string) => p.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const meetingLine = (m: Person['meetings'][number]) =>
  `${m.time ?? 'No time'} ${m.title}${m.detail ? ` (${m.detail})` : ''}${m.reported === false ? ', no report yet' : m.reported ? ', report written' : ''}`;

/** Each person as one row of the printed page. Its cells are one line each, so the items are joined with ";". */
function printed(r: Report) {
  const columns = ['Manager', ...(r.isToday ? ['Now'] : []), 'Tasks of the day', 'Meetings', 'Calls', 'Texts', 'Visits'];
  const rows = r.people.map((p) => [
    `${p.name}${p.position ? `, ${position(p.position)}` : ''}`,
    ...(r.isToday ? [[
      p.now?.atAgency ? `At ${p.now.atAgency.agency ?? 'an agency'} since ${p.now.atAgency.since}` : '',
      ...(p.now?.working ?? []).map((w) => `Working on: ${w.title}`),
      p.app.last ? `Last in the app ${p.app.last}` : 'Not in the app today',
    ].filter(Boolean).join('; ')] : []),
    p.tasks.map((t) => `${t.title} (${t.marks.map((m) => m.label).join(', ')})`).join('; ') || 'None',
    p.meetings.map(meetingLine).join('; ') || 'None',
    p.calls.total ? `${p.calls.total} (${p.calls.outgoing} out, ${p.calls.incoming} in, ${p.calls.answered} answered, ${p.calls.minutes} min): ${p.calls.rows.map((c) => `${c.time ?? ''} ${c.who ?? 'unknown'}`).join('; ')}` : 'None',
    p.texts.total ? `${p.texts.total}: ${p.texts.rows.map((t) => `${t.time ?? ''} ${t.who ?? ''}${t.how ? ` by ${t.how}` : ''}`).join('; ')}` : 'None',
    `${p.agencyVisits} at an agency, ${p.officeVisits} at the office`,
  ]);
  return { columns, rows };
}

export default function DailyReportPage() {
  const [sp, setSp] = useSearchParams();
  const today = businessToday();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('day') ?? '') ? sp.get('day')! : today;
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    api.get<Report>('/management/daily-report', { params: { day } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) { setData(null); setError(errMsg(e)); } });
    return () => { live = false; };
  }, [day, again]);

  const print = () => {
    if (!data) return;
    const { columns, rows } = printed(data);
    const res = openDataReport(`Managers' daily report, ${data.day}`, columns, rows);
    if (!res.ok) toast.error(res.reason === 'popup' ? 'Allow pop-ups for this site to print the report.' : 'There is nothing to print.');
  };
  const btn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageBreadcrumbs items={[{ label: 'Management', to: '/management' }, { label: "Managers' daily report" }]} />
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} mb={2}>
        <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>Managers&apos; daily report</Typography>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <TextField type="date" label="Day" value={day} InputLabelProps={{ shrink: true }} inputProps={{ max: today, 'aria-label': 'Day of the report' }}
            onChange={(e) => setSp(e.target.value && e.target.value !== today ? { day: e.target.value } : {}, { replace: true })} />
          <ExportOnly><Button variant="contained" startIcon={<PrintRoundedIcon />} disabled={!data?.people.length} onClick={print} sx={{ ...btn, px: 3 }}>Print / Save as PDF</Button></ExportOnly>
        </Stack>
      </Stack>
      <Typography color="text.secondary" sx={{ fontSize: 16, mb: 2 }}>
        The Management team of the Team page. Tasks are those of the Management board; calls, texts and visits are counted as on the Dashboard.
        {data && !data.isToday && ' What each person is doing now is shown for today only.'}
      </Typography>

      {error && <LoadError what="the report" error={error} onRetry={() => setAgain((n) => n + 1)} />}
      {!data && !error && <Paper><ListSkeleton rows={4} /></Paper>}
      {data && data.people.length === 0 && <Paper sx={{ p: 3 }}><Typography sx={{ fontSize: BIG.body }}>Nobody is in the Management team yet.</Typography></Paper>}
      <Stack spacing={2}>
        {data?.people.map((p) => <PersonDay key={p.employeeId} p={p} isToday={data.isToday} onChanged={() => setAgain((n) => n + 1)} />)}
      </Stack>
    </Box>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box>
      <Typography sx={{ fontSize: 15, fontWeight: 800, color: 'text.secondary', mb: 0.5 }}>{title}</Typography>
      {children}
    </Box>
  );
}
const None = () => <Typography sx={{ fontSize: 16 }} color="text.secondary">None</Typography>;

function PersonDay({ p, isToday, onChanged }: { p: Person; isToday: boolean; onChanged: () => void }) {
  return (
    <Paper sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
        <Face name={p.name} photoUrl={p.photoUrl} size={52} />
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: 20, fontWeight: 800 }}>{p.name}</Typography>
          {p.position && <Typography color="text.secondary">{position(p.position)}</Typography>}
        </Box>
      </Stack>
      <Grid container spacing={2.5}>
        {isToday && p.now && (
          <Grid item xs={12} md={4}>
            <Section title="Now">
              {p.now.atAgency && <Typography sx={{ fontSize: 16, fontWeight: 700 }}>At {p.now.atAgency.agency ?? 'an agency'} since {p.now.atAgency.since}</Typography>}
              {p.now.working.map((w) => (
                <Typography key={w.id} sx={{ fontSize: 16 }}>Working on <Link component={RouterLink} to={`/management/tasks/${w.id}`}>{w.title}</Link></Typography>
              ))}
              <Typography sx={{ fontSize: 16 }} color="text.secondary">
                {p.app.last ? `Last in the app at ${p.app.last} (${p.app.actions} action${p.app.actions === 1 ? '' : 's'} today)` : 'Not in the app today'}
              </Typography>
            </Section>
          </Grid>
        )}
        <Grid item xs={12} md={isToday ? 8 : 12}>
          <Section title={`Tasks of the day${p.taskCount > p.tasks.length ? ` (${p.tasks.length} of ${p.taskCount})` : ''}`}>
            {p.tasks.length === 0 ? <None /> : (
              <Stack spacing={0.75}>
                {p.tasks.map((t) => (
                  <Stack key={t.id} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                    <Link component={RouterLink} to={`/management/tasks/${t.id}`} sx={{ fontSize: 16, fontWeight: 700 }}>{t.title}</Link>
                    {t.marks.map((m) => <Chip key={m.key} size="small" label={m.label} color={m.key === 'done' ? 'success' : m.key === 'due' ? 'warning' : 'default'} />)}
                    {t.late > 0 && <Typography component="span" sx={{ fontSize: 14, fontWeight: 800, color: LATE_TEXT }}>{delayText(t.late)}</Typography>}
                    <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />
                  </Stack>
                ))}
              </Stack>
            )}
          </Section>
        </Grid>
        <Grid item xs={12} md={4}>
          <Section title="Meetings">
            {p.meetings.length === 0 ? <None /> : p.meetings.map((m) => (
              <Typography key={`${m.kind}-${m.id}`} sx={{ fontSize: 16 }}>
                <b>{m.time ?? 'No time'}</b> <Link component={RouterLink} to={m.link}>{m.title}</Link>
                {m.detail ? ` (${m.detail})` : ''}
                {m.reported === false && <Box component="span" sx={{ color: LATE_TEXT, fontWeight: 700 }}>, no report yet</Box>}
              </Typography>
            ))}
          </Section>
        </Grid>
        <Grid item xs={12} md={4}>
          <Section title={`Calls: ${p.calls.total}`}>
            {p.calls.total === 0 ? <None /> : (
              <>
                <Typography sx={{ fontSize: 16 }}>{p.calls.outgoing} out, {p.calls.incoming} in, {p.calls.answered} answered, {p.calls.minutes} min</Typography>
                {p.calls.rows.map((c, i) => <Typography key={i} variant="body2" color="text.secondary">{c.time} {c.who ?? 'Unknown number'} · {c.line}</Typography>)}
              </>
            )}
          </Section>
        </Grid>
        <Grid item xs={12} md={4}>
          <Section title={`Texts: ${p.texts.total}`}>
            {p.texts.total === 0 ? <None /> : p.texts.rows.map((t, i) => (
              <Typography key={i} variant="body2" color="text.secondary">{t.time} {t.who ?? ''}{t.how ? ` by ${t.how}` : ''}</Typography>
            ))}
          </Section>
          <Box sx={{ mt: 1.5 }}>
            <Section title="Visits">
              <Typography sx={{ fontSize: 16 }}>{p.agencyVisits} at an agency, {p.officeVisits} at the office</Typography>
            </Section>
          </Box>
        </Grid>
      </Grid>
    </Paper>
  );
}
