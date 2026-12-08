import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Alert, Avatar, Box, Button, Link, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useDebounced } from '../../hooks/useDebounced';
import { MEETING_TYPES, dayText, meetingTypeMeta } from '../../pages/management/mgmt';
import { openAttachment } from '../../utils/openAttachment';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { initialsOf } from '../PersonChip';
import SearchField from '../SearchField';
import { ListSkeleton } from '../Skeletons';
import WrittenReport from '../WrittenReport';

interface Person { id: string; name: string; position: string | null; photoUrl: string | null }
interface Meeting {
  id: string; title: string; type: string; typeLabel: string; meetingDate: string | null; startTime: string | null;
  agenda: string | null; minutes: string | null; attendees: Person[];
  topics: { id: string; text: string; topicLabel: string; agencyName: string | null; byName: string; byPhoto: string | null }[];
  actionItems: { id: string; text: string; dueDate: string | null; responsible: Person | null }[];
  files: { id: string; name: string }[];
}
interface Feed { total: number; page: number; everyMeeting: boolean; rows: Meeting[] }

/**
 * The sales team's meetings on Company News (owner, 2026-12-08: "if we click we can see feeds of our
 * meetings of sales"): who was there, what was talked about, what was decided and who does what by
 * when. Newest first. Which meetings a person gets is the server's rule
 * (api/src/meetings/meeting-feed.rules.ts): management all of them, anybody else those they attend.
 */
export default function MeetingFeed() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';
  const type = sp.get('type') ?? '';
  const set = (change: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(change)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  };
  const [text, setText] = useState(q);
  const settled = useDebounced(text.trim(), 350);
  useEffect(() => { if (settled !== q) set({ q: settled }); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps

  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const asked = useRef(0);
  const load = (page: number) => {
    // an answer to an earlier search must not join the list of this one
    const mine = ++asked.current;
    setBusy(true); setError('');
    api.get<Feed>('/meetings/feed', { params: { page, search: q || undefined, from: from || undefined, to: to || undefined, type: type || undefined } })
      .then((r) => {
        if (mine !== asked.current) return;
        setFeed((old) => {
          if (!page || !old) return r.data;
          const have = new Set(old.rows.map((m) => m.id)); // a meeting added meanwhile moves the pages
          return { ...r.data, rows: [...old.rows, ...r.data.rows.filter((m) => !have.has(m.id))] };
        });
        setBusy(false);
      })
      .catch((e) => { if (mine === asked.current) { setError(errMsg(e)); setBusy(false); if (!page) setFeed(null); } });
  };
  useEffect(() => { load(0); }, [q, from, to, type]); // eslint-disable-line react-hooks/exhaustive-deps

  const on = !!(q || from || to || type);
  const clear = () => { setText(''); set({ q: '', from: '', to: '', type: '' }); };
  const date = (k: 'from' | 'to', value: string) => {
    const next = { from, to, [k]: value };
    // the other end follows, so the range is never the wrong way round
    if (next.from && next.to && next.from > next.to) next[k === 'from' ? 'to' : 'from'] = value;
    set(next);
  };
  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ mb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0, '& .MuiTextField-root': { width: '100%', minWidth: 0 } }}>
          <SearchField value={text} onChange={setText} placeholder="Search meetings: title, people, agenda, decisions, action items" />
        </Box>
        <Stack direction="row" spacing={1}>
          {(['from', 'to'] as const).map((k) => (
            <TextField key={k} size="small" type="date" label={k === 'from' ? 'From' : 'To'} value={k === 'from' ? from : to} InputLabelProps={{ shrink: true }}
              inputProps={{ 'aria-label': k === 'from' ? 'From date' : 'To date' }} onChange={(e) => date(k, e.target.value)} sx={{ flex: 1, minWidth: { xs: 0, md: 150 } }} />
          ))}
        </Stack>
        <TextField select size="small" label="Type" value={type} onChange={(e) => set({ type: e.target.value })} sx={{ minWidth: 120 }}>
          <MenuItem value="">All</MenuItem>
          {MEETING_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
        </TextField>
      </Stack>
      {feed && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1.5 }}>
          <Typography variant="body1" aria-live="polite">
            {feed.total} meeting{feed.total === 1 ? '' : 's'}, the newest first.{feed.everyMeeting ? '' : ' These are the meetings you attend.'}
          </Typography>
          {on && <Button size="small" onClick={clear} sx={{ textTransform: 'none', fontWeight: 700 }}>Clear the search</Button>}
        </Stack>
      )}

      {error && !feed ? <LoadError what="the meetings" error={error} onRetry={() => load(0)} />
        : !feed ? <Paper><ListSkeleton rows={5} /></Paper>
          : feed.total === 0 ? (
            <Paper>
              <EmptyState icon={<GroupsRoundedIcon />} title={on ? 'No meetings match' : 'No meetings yet'}
                message={on ? 'Try another word or other days.' : feed.everyMeeting ? 'Meetings recorded in Management show here.' : 'A meeting shows here when you are one of its attendees.'} />
            </Paper>
          ) : (
            <Stack spacing={2} aria-busy={busy}>
              {feed.rows.map((m) => <MeetingPost key={m.id} m={m} query={q} />)}
              {error && <Alert severity="error">{error}</Alert>}
              {feed.rows.length < feed.total && (
                <Button variant="outlined" disabled={busy} onClick={() => load(feed.page + 1)} sx={{ minHeight: 48, fontSize: 16, fontWeight: 700, textTransform: 'none' }}>
                  {busy ? 'Loading…' : `Show more (${feed.total - feed.rows.length} left)`}
                </Button>
              )}
            </Stack>
          )}
    </Box>
  );
}

const Face = ({ name, photoUrl, size = 36 }: { name: string; photoUrl: string | null; size?: number }) => (
  <Avatar src={photoUrl || undefined} alt="" sx={{ width: size, height: size, fontSize: Math.round(size * 0.4), flexShrink: 0, bgcolor: 'grey.300', color: 'text.secondary' }}>{initialsOf(name)}</Avatar>
);
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <Box sx={{ mt: 2 }}>
    <Typography component="h3" sx={{ fontSize: 16, fontWeight: 800, mb: 0.5 }}>{title}</Typography>
    {children}
  </Box>
);

function MeetingPost({ m, query }: { m: Meeting; query: string }) {
  const t = meetingTypeMeta(m.type);
  const to = `/management/meetings/${m.id}`;
  return (
    <Paper component="article" aria-label={m.title} sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 2, borderLeft: `8px solid ${t.color}` }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <Box component="span" sx={{ px: 1.25, py: 0.25, borderRadius: 1.5, border: '2px solid', borderColor: t.color, fontSize: 14, fontWeight: 800 }}>{m.typeLabel}</Box>
        <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{dayText(m.meetingDate)}{m.startTime ? `, ${m.startTime}` : ''}</Typography>
      </Stack>
      <Link component={RouterLink} to={to} underline="hover" color="text.primary" sx={{ display: 'block', mt: 0.5, fontSize: 22, fontWeight: 800, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{m.title}</Link>

      {m.attendees.length > 0 && (
        <Part title={`Who was there (${m.attendees.length})`}>
          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
            {m.attendees.map((p) => (
              <Stack key={p.id} direction="row" spacing={0.75} alignItems="center">
                <Face name={p.name} photoUrl={p.photoUrl} />
                <Typography variant="body1">{p.name}</Typography>
              </Stack>
            ))}
          </Stack>
        </Part>
      )}
      {(m.agenda || m.topics.length > 0) && (
        <Part title="Agenda">
          {m.agenda && <WrittenReport text={m.agenda} lines={6} query={query} fontSize={16} />}
          <Stack spacing={1} sx={{ mt: m.agenda ? 1 : 0 }}>
            {m.topics.map((a) => (
              <Stack key={a.id} direction="row" spacing={1}>
                <Face name={a.byName} photoUrl={a.byPhoto} size={30} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography variant="body2" color="text.secondary"><b>{a.topicLabel}</b>{a.agencyName ? `, ${a.agencyName}` : ''}, added by {a.byName}</Typography>
                  <WrittenReport text={a.text} lines={4} query={query} fontSize={16} />
                </Box>
              </Stack>
            ))}
          </Stack>
        </Part>
      )}
      {m.minutes && <Part title="Decisions and minutes"><WrittenReport text={m.minutes} lines={8} query={query} fontSize={17} /></Part>}
      {m.actionItems.length > 0 && (
        <Part title={`Action items (${m.actionItems.length})`}>
          <Stack spacing={1}>
            {m.actionItems.map((a) => (
              <Stack key={a.id} direction="row" spacing={1}>
                {a.responsible ? <Face name={a.responsible.name} photoUrl={a.responsible.photoUrl} /> : <Face name="?" photoUrl={null} />}
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 17, overflowWrap: 'anywhere' }}>{a.text}</Typography>
                  <Typography variant="body2" color="text.secondary">{a.responsible?.name ?? 'Nobody chosen'}{a.dueDate ? `, by ${dayText(a.dueDate)}` : ', no date'}</Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        </Part>
      )}
      {m.files.length > 0 && (
        <Part title="Files">
          <Stack spacing={0.5}>
            {m.files.map((f) => (
              <Stack key={f.id} direction="row" spacing={1} alignItems="center">
                <InsertDriveFileOutlinedIcon fontSize="small" color="action" />
                <Link component="button" type="button" onClick={() => openAttachment(f)} sx={{ fontSize: 16, textAlign: 'left', wordBreak: 'break-all' }}>{f.name}</Link>
              </Stack>
            ))}
          </Stack>
        </Part>
      )}
      {!m.agenda && !m.topics.length && !m.minutes && !m.actionItems.length && <Typography variant="body1" color="text.secondary" sx={{ mt: 1.5 }}>Nothing written about this meeting yet.</Typography>}
      <Button component={RouterLink} to={to} variant="outlined" aria-label={`Open the meeting ${m.title}`} sx={{ mt: 2, minHeight: 44, fontSize: 16, fontWeight: 700, textTransform: 'none' }}>Open the meeting</Button>
    </Paper>
  );
}
