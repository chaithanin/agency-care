import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Avatar, Box, Paper, Stack, Typography, TextField, Chip, Collapse,
  FormControl, InputLabel, Select, MenuItem, Button,
} from '@mui/material';
import HistoryIcon from '@mui/icons-material/History';
import RefreshIcon from '@mui/icons-material/Refresh';
import EventIcon from '@mui/icons-material/Event';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import { api, errMsg } from '../api/client';
import { formatDate, formatDateTime } from '../utils/format';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import { ListSkeleton } from './Skeletons';
import { Link as RouterLink } from 'react-router-dom';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import {
  eventLabel, eventHref, plannedVsActual, filterTimelineEvents, timelineAuthor, upcomingHeading, maskedLabelOf, TIMELINE_TYPES, type TimelineEvent,
} from '../utils/timelineEvents';
import AuthImg from './AuthImg';
import SearchField from './SearchField';
import { initialsOf } from './PersonChip';
import { ActivityFacts, ActivityFrom, factsNotShown } from './ActivityFacts';
import { staffPhotoFor, useStaffPhotos, type StaffPhotos } from '../hooks/useStaffPhotos';

/** The face and name of who did it (2026-12-12), initials when there is no photo. */
function Author({ e, faces }: { e: TimelineEvent; faces: StaffPhotos }) {
  const who = timelineAuthor(e);
  if (!who) return null;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="flex-end">
      <Avatar src={staffPhotoFor(faces, who)} alt="" sx={{ width: 18, height: 18, fontSize: 9 }}>{initialsOf(who.name)}</Avatar>
      <Typography variant="caption" color="text.disabled">{who.name}</Typography>
    </Stack>
  );
}

interface Emp { id: string; name: string }

// Full, filterable Agency History / Sales Activity timeline (auto-recorded, read-only)
export default function AgencyTimeline({ agencyId, initialTypes }: { agencyId: string; initialTypes?: string[] }) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [types, setTypes] = useState<string[]>(initialTypes ?? []);
  const [employeeId, setEmployeeId] = useState('');
  const [employees, setEmployees] = useState<Emp[]>([]);
  // FR03 — narrow to one project. See the note beside the picker for what it can apply to.
  const [project, setProject] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  const [totalBeforeProject, setTotalBeforeProject] = useState(0);
  // What the Venio entries cover and what they cannot - sent by the server with every answer.
  const [venioBasis, setVenioBasis] = useState('');
  /**
   * Keyword search over the entries (owner, 2026-11-30: "search the activities inside the agency
   * data"). Combined with every filter above (AND): it narrows the list those filters returned.
   * Done here, over the list already loaded, because that list is the whole answer - the timeline
   * endpoint is not paged; see `filterTimelineEvents` for why the server would search the same rows.
   */
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterTimelineEvents(events, query), [events, query]);
  /**
   * Plans and appointments that have not happened yet (manager, 2026-12-12). They stood at the top
   * of the history, above everything that had happened; now they are kept apart, closed until asked
   * for, and the history below is what happened, newest first. The same filters and search apply.
   */
  const [upcoming, setUpcoming] = useState<TimelineEvent[]>([]);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const shownUpcoming = useMemo(() => filterTimelineEvents(upcoming, query), [upcoming, query]);
  const faces = useStaffPhotos();

  // names-only picker, callable by every signed-in user (`/employees` is admin/closer only)
  useEffect(() => { api.get<Emp[]>('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => {}); }, []);

  const load = useCallback(() => {
    if (!agencyId) return;
    setLoading(true); setErr('');
    const params: Record<string, string> = {};
    if (from) params.from = from;
    if (to) params.to = to;
    if (types.length) params.type = types.join(',');
    if (employeeId) params.employeeId = employeeId;
    if (project) params.project = project;
    api.get<{ events: TimelineEvent[]; upcoming?: TimelineEvent[]; projects?: string[]; totalBeforeProject?: number; venioBasis?: string }>(`/agencies/${agencyId}/timeline`, { params })
      .then((r) => {
        setEvents(r.data?.events ?? []);
        setUpcoming(r.data?.upcoming ?? []);
        setProjects(r.data?.projects ?? []);
        setVenioBasis(r.data?.venioBasis ?? '');
        setTotalBeforeProject(r.data?.totalBeforeProject ?? (r.data?.events?.length ?? 0));
      })
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [agencyId, from, to, types, employeeId, project]);
  useEffect(() => { load(); }, [load]);

  const toggleType = (k: string) => setTypes((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const reset = () => { setFrom(''); setTo(''); setTypes([]); setEmployeeId(''); setProject(''); setQuery(''); };
  const searching = !!query.trim();
  const filtered = !!(from || to || types.length || employeeId || project || searching);

  return (
    <Paper sx={{ p: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <HistoryIcon color="primary" />
          <Typography variant="h6" fontWeight={700}>Agency History / Timeline</Typography>
          {/* The count is of what is listed: the search narrows it like any other filter. */}
          <Chip size="small" label={searching ? `${shown.length} of ${events.length} events` : `${events.length} events`} />
        </Stack>
        <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      {/* Filters */}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} mb={1.5} flexWrap="wrap" useFlexGap alignItems={{ sm: 'center' }}>
        <SearchField value={query} onChange={setQuery} width={260}
          placeholder="Search history: name, project, unit, note" />
        <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>Responsible</InputLabel>
          <Select label="Responsible" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <MenuItem value="">All</MenuItem>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 170 }} disabled={!projects.length}>
          <InputLabel>Project</InputLabel>
          <Select label="Project" value={project} onChange={(e) => setProject(e.target.value)}>
            <MenuItem value="">All</MenuItem>
            {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
          </Select>
        </FormControl>
        <Button size="small" onClick={reset} disabled={!filtered}>Clear</Button>
      </Stack>
      {!!project && (
        /*
          Said out loud because it is surprising: only bookings, appointments and office visits
          carry a project. Visits, tasks, assignments and the rest have no project in the data, so
          choosing one legitimately removes them. Without this line the page looks broken.
        */
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          Showing {events.length} of {totalBeforeProject} events. Project applies to bookings,
          appointments, office visits and the notes and follow-ups on a deal; other entries have no project recorded.
        </Typography>
      )}
      <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap mb={2}>
        {TIMELINE_TYPES.map((t) => (
          <Chip key={t.key} size="small" label={t.label} variant={types.includes(t.key) ? 'filled' : 'outlined'}
            color={types.includes(t.key) ? 'primary' : 'default'} onClick={() => toggleType(t.key)} />
        ))}
      </Stack>
      {/* What "from Venio" covers, and what it cannot (owner, 2026-11-17). Always shown, not only
          when the list is empty: an agency with ten Venio deals and no Venio photos would otherwise
          look as though its photos had been lost in the move. */}
      {venioBasis && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          {venioBasis}
        </Typography>
      )}

      {!loading && !err && shownUpcoming.length > 0 && (
        <Paper variant="outlined" sx={{ mb: 2, borderStyle: 'dashed' }}>
          <Button fullWidth size="small" color="inherit" onClick={() => setShowUpcoming((v) => !v)}
            aria-expanded={showUpcoming} aria-controls="agency-upcoming"
            startIcon={<EventIcon fontSize="small" />} endIcon={showUpcoming ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            sx={{ justifyContent: 'flex-start', textTransform: 'none', fontWeight: 700, px: 1.5, py: 0.75 }}>
            {upcomingHeading(shownUpcoming.length)}
            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
              not happened yet · soonest first
            </Typography>
          </Button>
          <Collapse in={showUpcoming} unmountOnExit>
            <Stack id="agency-upcoming" spacing={0.75} sx={{ px: 1.5, pb: 1.25 }}>
              {shownUpcoming.map((e, i) => {
                const { title, detail, color } = eventLabel(e);
                const href = eventHref(e);
                return (
                  <Stack key={`u${i}`} direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between"
                    sx={{ borderLeft: `3px solid ${color}`, pl: 1, py: 0.25 }}>
                    <Box sx={{ minWidth: 0 }}>
                      {href ? (
                        <Typography component={RouterLink} to={href} variant="body2" fontWeight={600}
                          sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                          {title}
                        </Typography>
                      ) : (
                        <Typography variant="body2" fontWeight={600}>{title}</Typography>
                      )}
                      {detail && <Typography variant="caption" color="text.secondary" display="block">{detail}</Typography>}
                      <ActivityFrom from={e.from} />
                      <ActivityFacts size="caption" sx={{ mt: 0.25 }} facts={factsNotShown(e.facts, [title, detail])} />
                    </Box>
                    <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                      <Typography variant="caption" color="text.secondary" display="block">{formatDate(e.date)}</Typography>
                      <Author e={e} faces={faces} />
                    </Box>
                  </Stack>
                );
              })}
            </Stack>
          </Collapse>
        </Paper>
      )}

      {loading ? (
        <ListSkeleton rows={5} />
      ) : err ? (
        <LoadError what="agency history" error={err} onRetry={load} compact />
      ) : shown.length === 0 ? (
        searching && events.length > 0
          ? (
            <EmptyState icon={<HistoryIcon />} title="No event matches"
              message={`Nothing in this history matches “${query.trim()}”${from || to || types.length || employeeId || project ? ' with the filters above' : ''}.`}>
              <Button size="small" onClick={() => setQuery('')}>Clear search</Button>
            </EmptyState>
          )
          : filtered
          ? <EmptyState icon={<HistoryIcon />} title="No matching history" message="Try clearing the search, date, responsible or type filters." />
          : <EmptyState icon={<HistoryIcon />} title="No history yet" message="Visits, calls, tasks and changes for this agency are recorded here automatically." />
      ) : (
        <Box sx={{ position: 'relative', pl: 2, '&::before': { content: '""', position: 'absolute', left: 6, top: 0, bottom: 0, width: 2, bgcolor: 'divider' } }}>
          <Stack spacing={1.5}>
            {shown.map((e, i) => {
              const { title, detail, color } = eventLabel(e);
              /**
               * The photos taken on that visit (owner, 2026-10-05). They were being stored and
               * never shown here, which made the agency's own history the one place you could not
               * see what the visit looked like. Thumbnails only — the full picture opens in a tab,
               * because a history is for scanning, not for viewing one photo at a time.
               */
              const photos = (e.metadata?.photos ?? []) as { id: string; url: string; caption?: string | null }[];
              // Photos kept on a lead of this agency. They live in the private bucket, so there is
              // no url to put in an <img>: each is fetched through the auth-gated proxy, which
              // checks the reader may see that LEAD. Somebody who may see the agency and not the
              // lead gets a placeholder, which is the rule of the record the picture belongs to.
              const privatePhotos = (e.metadata?.privatePhotos ?? []) as { id: string; name?: string | null }[];
              // FR14 - the same record, reachable from here too. Null for the entry kinds that
              // have no detail view; those render exactly as they always have.
              const href = eventHref(e);
              const { planned, actual } = plannedVsActual(e);
              const participants = (e.metadata?.participants ?? []) as string[];
              /**
               * FR15 - the names of what is attached, not the files themselves. Promotion files
               * live in private storage behind an auth proxy; naming them is enough to see what a
               * promotion carried, and the entry opens the record where they can be opened.
               */
              const attachedNames = (e.metadata?.attachmentNames ?? []) as string[];
              const attachedCount = Number(e.metadata?.attachmentCount ?? 0);
              /**
               * Where it came in and what was keyed in (owner, 2026-12-26: "in every activities
               * everywhere ... from which page"; api agency/timeline-facts.rules.ts), less what this
               * entry already says in its line and the lines below it.
               */
              const facts = factsNotShown(e.facts, [title, detail, planned.join(', '), actual.join(', '), participants.join(', ')]);
              return (
                <Box key={i} sx={{ position: 'relative', pl: 2 }}>
                  <Box sx={{ position: 'absolute', left: -1.5, top: 4, width: 11, height: 11, borderRadius: '50%', bgcolor: color, border: '2px solid', borderColor: 'background.paper' }} />
                  <Paper variant="outlined" sx={{ p: 1.25, borderLeft: `4px solid ${color}` }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Box sx={{ minWidth: 0 }}>
                        {href ? (
                          <Typography
                            component={RouterLink}
                            to={href}
                            variant="body2"
                            fontWeight={700}
                            sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
                          >
                            {title}
                            <OpenInNewIcon sx={{ fontSize: 13, ml: 0.4, verticalAlign: 'middle' }} />
                          </Typography>
                        ) : (
                          <Typography variant="body2" fontWeight={700}>{title}</Typography>
                        )}
                        {detail && <Typography variant="caption" color="text.secondary">{detail}</Typography>}
                        <ActivityFrom from={e.from} />
                        <ActivityFacts size="caption" sx={{ mt: 0.25 }} facts={facts} />
                        {/* Another seller's customer (owner, 2026-12-10): the entry stays, its phone,
                            note, photos and link do not - as on the agency's Customers brought tab. */}
                        {e.metadata?.masked && (
                          <Box>
                            <Chip size="small" variant="outlined" label={maskedLabelOf(e)} sx={{ mt: 0.5, height: 20, fontSize: 11 }} />
                          </Box>
                        )}
                        {/* FR14 - planned purpose and what was reported are different claims and
                            are labelled as such. Planned shows even with no report yet, which is
                            the case this timeline used to render as "no purpose". */}
                        {planned.length > 0 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Planned purpose: {planned.join(', ')}
                          </Typography>
                        )}
                        {actual.length > 0 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Reported: {actual.join(', ')}
                          </Typography>
                        )}
                        {participants.length > 0 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Participants: {participants.join(', ')}
                          </Typography>
                        )}
                        {attachedNames.length > 0 && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Files: {attachedNames.join(', ')}
                            {attachedCount > attachedNames.length ? ` +${attachedCount - attachedNames.length} more` : ''}
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                        <Typography variant="caption" color="text.secondary" display="block">{formatDateTime(e.date)}</Typography>
                        <Author e={e} faces={faces} />
                      </Box>
                    </Stack>
                    {photos.length > 0 && (
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                        {photos.slice(0, 8).map((p) => (
                          <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer"
                            title={p.caption || 'Photo from this visit'}>
                            <Box component="img" src={p.url} alt={p.caption || 'Photo from this visit'} loading="lazy"
                              sx={{ width: 58, height: 58, objectFit: 'cover', borderRadius: 1, display: 'block', border: '1px solid', borderColor: 'divider' }} />
                          </a>
                        ))}
                        {photos.length > 8 && (
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                            +{photos.length - 8}
                          </Typography>
                        )}
                      </Stack>
                    )}
                    {privatePhotos.length > 0 && (
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                        {privatePhotos.slice(0, 8).map((ph) => (
                          <Box key={ph.id} title={ph.name || 'Photo from the customer record'}
                            sx={{ width: 58, height: 58, borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <AuthImg path={`/customer-leads/records/${ph.id}/photo`} alt={ph.name || 'Photo from the customer record'}
                              sx={{ width: 58, height: 58, objectFit: 'cover', display: 'block' }} />
                          </Box>
                        ))}
                        {privatePhotos.length > 8 && (
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                            +{privatePhotos.length - 8}
                          </Typography>
                        )}
                      </Stack>
                    )}
                  </Paper>
                </Box>
              );
            })}
          </Stack>
        </Box>
      )}
    </Paper>
  );
}
