import { type ReactNode, useEffect, useState } from 'react';
import { Box, Button, ButtonBase, Grid, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { featureOn, useAuth } from '../../auth/AuthContext';
import { ADMIN_ROLES, can } from '../../auth/roleAccess';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import WrittenReport from '../../components/WrittenReport';
import { formatDate } from '../../utils/format';
import { BIG, DOCUMENT_CATEGORIES, dayText, meetingTypeMeta, tasksOf, type TaskRow } from './mgmt';
import { carrySearch, pagesFound, picksParams, type MgmtSearch, type PickCounts } from './mgmtSearch';
import TaskCard, { Face } from './TaskCard';
import TaskQuick from './TaskQuick';

interface Group<T> { total: number; rows: T[] }
interface Found {
  /** `chips`: how many tasks each chip above would show (api task-topic.rules.ts `chipCounts`). */
  tasks: Group<TaskRow> & { chips?: PickCounts };
  people: Group<{ employeeId: string; name: string; nickname: string | null; position: string | null; photoUrl: string | null }>;
  documents: Group<{ id: string; title: string; category: string; categoryLabel: string; description: string | null; uploadedAt: string; uploadedByName: string | null; uploadedByPhoto: string | null }>;
  meetings: Group<{ id: string; title: string; type: string; typeLabel: string; meetingDate: string; startTime: string | null; minutes: string | null; attendees: { id: string; name: string; photoUrl: string | null }[] }>;
}

/**
 * What the search finds anywhere in Management, on Home (owner, 2026-12-08: "search anything in this
 * page and any page in management and section of managements and reports"). Every result opens, and
 * each group leads to its page with the same search on, where all of them are.
 *
 * The chips picked (owner, 2026-12-29) narrow the tasks found, on the server; `onCounts` hands their
 * counts to the page, whose search bar shows them.
 */
export default function MgmtResults({ search, onCounts }: { search: MgmtSearch; onCounts?: (c: PickCounts | null) => void }) {
  const nav = useNavigate();
  const { user } = useAuth();
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [again, setAgain] = useState(0);
  const { q, from, to, topic, kind } = search;
  useEffect(() => {
    let live = true;
    setBusy(true); setError('');
    api.get<Found>('/management/search', { params: { q: q || undefined, from: from || undefined, to: to || undefined, ...picksParams({ topic, kind }) } })
      .then((r) => { if (live) { setFound(r.data); setBusy(false); } })
      .catch((e) => { if (live) { setFound(null); setError(errMsg(e)); setBusy(false); } });
    return () => { live = false; };
  }, [q, from, to, topic, kind, again]);
  useEffect(() => { onCounts?.(found?.tasks.chips ?? null); }, [found, onCounts]);

  const pages = pagesFound(q, user?.role, (k) => featureOn(user, k));
  // a team leader's board holds only the tasks they are on themselves; their people's are under Sellers' tasks
  const person = (p: { employeeId: string; name: string }) => (can(user, ADMIN_ROLES) ? tasksOf(p, 'all')
    : `/management/tasks?${new URLSearchParams({ filter: 'sellers', period: 'this_month', person: p.employeeId, show: 'total' })}`);
  const all = (path: string) => () => nav(carrySearch(path, search));
  const card = {
    p: 2, borderRadius: 2, width: '100%', height: '100%', display: 'block', textAlign: 'left' as const, bgcolor: 'background.paper', boxShadow: 1,
    '&:hover': { boxShadow: 5 }, '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main' },
  };
  const none = !!found && !found.tasks.total && !found.people.total && !found.documents.total && !found.meetings.total && !pages.length;

  return (
    <Stack spacing={3} aria-busy={busy} sx={{ mb: 4, opacity: busy && found ? 0.6 : 1 }}>
      {pages.length > 0 && (
        <Section title="Pages and reports" total={pages.length}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {pages.map((p) => (
              <Button key={p.to} variant="outlined" onClick={() => nav(p.to)} sx={{ minHeight: 48, fontSize: 17, fontWeight: 700, textTransform: 'none', borderRadius: 2 }}>
                {p.label}<Box component="span" sx={{ ml: 1, fontWeight: 400, color: 'text.secondary' }}>{p.where}</Box>
              </Button>
            ))}
          </Stack>
        </Section>
      )}

      {error ? <LoadError what="the results" error={error} onRetry={() => setAgain((n) => n + 1)} />
        : !found ? <Paper><ListSkeleton rows={6} /></Paper>
          : none ? <Paper><EmptyState title="Nothing found" message="No task, person, document, meeting or page has all these words in these days. Try fewer words, or clear the dates." /></Paper> : (<>
            {found.people.total > 0 && (
              <Section title="People" total={found.people.total}>
                <Grid container spacing={1.5}>
                  {found.people.rows.map((p) => (
                    <Grid item xs={12} sm={6} md={4} lg={3} key={p.employeeId}>
                      <ButtonBase onClick={() => nav(person(p))} aria-label={`Open the tasks of ${p.name}`} sx={card}>
                        <Stack direction="row" spacing={1.5} alignItems="center">
                          <Face name={p.name} photoUrl={p.photoUrl} size={52} />
                          <Box sx={{ minWidth: 0 }}>
                            <Typography sx={{ fontSize: BIG.body, fontWeight: 800, overflowWrap: 'anywhere' }}>{p.name}{p.nickname ? ` (${p.nickname})` : ''}</Typography>
                            <Typography sx={{ fontSize: 15 }} color="text.secondary">{p.position ?? ''}</Typography>
                          </Box>
                        </Stack>
                      </ButtonBase>
                    </Grid>
                  ))}
                </Grid>
                {found.people.total > found.people.rows.length && (
                  <Typography sx={{ mt: 1, fontSize: 16 }} color="text.secondary">Showing {found.people.rows.length} of {found.people.total}. Type more of the name to find the others.</Typography>
                )}
              </Section>
            )}

            {found.tasks.total > 0 && (
              <Section title="Tasks" total={found.tasks.total} shown={found.tasks.rows.length} seeAll={all('/management/tasks')}>
                <Stack spacing={1.5}>{found.tasks.rows.map((t) => <TaskCard key={t.id} t={t} query={q} extra={<TaskQuick t={t} onChanged={() => setAgain((n) => n + 1)} />} onChanged={() => setAgain((n) => n + 1)} />)}</Stack>
              </Section>
            )}

            {found.meetings.total > 0 && (
              <Section title="Meetings" total={found.meetings.total} shown={found.meetings.rows.length} seeAll={all('/management/meetings')}>
                <Grid container spacing={1.5}>
                  {found.meetings.rows.map((m) => (
                    <Grid item xs={12} md={6} key={m.id}>
                      <ButtonBase component="div" onClick={() => nav(`/management/meetings/${m.id}`)} aria-label={`Open the meeting ${m.title}`} sx={{ ...card, borderLeft: `8px solid ${meetingTypeMeta(m.type).color}` }}>
                        <Typography sx={{ fontSize: 19, fontWeight: 800, overflowWrap: 'anywhere' }}>{m.title}</Typography>
                        <Typography sx={{ fontSize: 16 }} color="text.secondary">{m.typeLabel} · {dayText(m.meetingDate)}{m.startTime ? `, ${m.startTime}` : ''}</Typography>
                        {m.minutes && <Box sx={{ mt: 1 }}><WrittenReport text={m.minutes} query={q} fontSize={16} /></Box>}
                        {m.attendees.length > 0 && (
                          <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }}>
                            {m.attendees.slice(0, 5).map((p) => <Face key={p.id} name={p.name} photoUrl={p.photoUrl} size={32} />)}
                            <Typography variant="body2" color="text.secondary">{m.attendees.slice(0, 5).map((p) => p.name).join(', ')}{m.attendees.length > 5 ? ` and ${m.attendees.length - 5} more` : ''}</Typography>
                          </Stack>
                        )}
                      </ButtonBase>
                    </Grid>
                  ))}
                </Grid>
              </Section>
            )}

            {found.documents.total > 0 && (
              <Section title="Documents" total={found.documents.total} shown={found.documents.rows.length} seeAll={all('/management/documents')}>
                <Grid container spacing={1.5}>
                  {found.documents.rows.map((d) => (
                    <Grid item xs={12} md={6} key={d.id}>
                      <ButtonBase component="div" onClick={() => nav(carrySearch(`/management/documents?open=${d.id}`, search))} aria-label={`Open the document ${d.title}`}
                        sx={{ ...card, borderLeft: `8px solid ${DOCUMENT_CATEGORIES.find((c) => c.key === d.category)?.color ?? '#6B7280'}` }}>
                        <Typography sx={{ fontSize: 19, fontWeight: 800, overflowWrap: 'anywhere' }}>{d.title}</Typography>
                        <Typography sx={{ fontSize: 16 }} color="text.secondary">{d.categoryLabel}</Typography>
                        {d.description && <Box sx={{ mt: 1 }}><WrittenReport text={d.description} query={q} fontSize={16} /></Box>}
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                          {d.uploadedByName && <Face name={d.uploadedByName} photoUrl={d.uploadedByPhoto} size={28} />}
                          <Typography variant="body2" color="text.secondary">Uploaded{d.uploadedByName ? ` by ${d.uploadedByName}` : ''} on {formatDate(d.uploadedAt)}</Typography>
                        </Stack>
                      </ButtonBase>
                    </Grid>
                  ))}
                </Grid>
              </Section>
            )}
          </>)}
    </Stack>
  );
}

function Section({ title, total, shown = total, seeAll, children }: {
  title: string; total: number; shown?: number; seeAll?: () => void; children: ReactNode;
}) {
  return (
    <Box component="section" aria-label={title}>
      <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1 }}>
        <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800 }}>{title} ({total})</Typography>
        {seeAll && total > shown && <Button onClick={seeAll} sx={{ fontSize: 16, fontWeight: 700, textTransform: 'none' }}>See all {total}</Button>}
      </Stack>
      {children}
    </Box>
  );
}
