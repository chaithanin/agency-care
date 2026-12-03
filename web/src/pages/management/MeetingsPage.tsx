import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, InputAdornment, Paper, Stack, TextField, Typography } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MgmtNav from './MgmtNav';
import { BIG, MEETING_TYPES, canManageRecords, dayText, meetingTypeMeta } from './mgmt';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { toast } from '../../components/toast';
import MeetingFormDialog, { type MeetingFormValue, useEmployeeOptions } from './MeetingFormDialog';
import { uploadPending } from '../../components/PendingAttachments';

/**
 * Meetings (owner, 2026-11-30): the morning meeting, the weekly meeting and any other - agenda,
 * minutes, attendees, files and action items. This page is the list; one meeting is
 * /management/meetings/:id (MeetingDetailPage), where action items become Management tasks.
 *
 * Everybody signed in reads. Creating is for management (the server's rule in
 * api/src/common/mgmt-records-access.ts; `canManageRecords` only hides the button).
 */

interface MeetingRow {
  id: string; type: string; title: string; meetingDate: string | null; startTime: string | null;
  attendeeCount: number; actionItemCount: number; linkedTaskCount: number;
}
interface ListResult { rows: MeetingRow[]; capped: boolean; cap: number }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export default function MeetingsPage() {
  const { user } = useAuth();
  const canManage = canManageRecords(user);
  const nav = useNavigate();
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<ListResult | null>(null);
  const [loadError, setLoadError] = useState('');
  const [creating, setCreating] = useState(false);
  const { options: employees } = useEmployeeOptions(canManage && creating);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(() => {
    setLoadError('');
    api.get<ListResult>('/meetings', { params: { type: type || undefined, search: query || undefined } })
      .then((r) => setData(r.data))
      .catch((e) => { setData({ rows: [], capped: false, cap: 0 }); setLoadError(errMsg(e)); });
  }, [type, query]);
  useEffect(() => { load(); }, [load]);

  const create = async (v: MeetingFormValue, files: File[]) => {
    const { data: m } = await api.post<{ id: string }>('/meetings', v);
    // The meeting exists now, so the files chosen on the form have an id to hang off (2026-12-03).
    // uploadPending says how many went up and names any that failed; a failed one can be attached
    // again from the meeting's own page, which is where this goes next.
    if (files.length) await uploadPending('meeting', m.id, files);
    else toast.success('Meeting created');
    setCreating(false);
    nav(`/management/meetings/${m.id}`);
  };

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Typography sx={{ fontSize: BIG.title, fontWeight: 800, mb: 2 }}>Meetings</Typography>
      <MgmtNav />

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <TextField
          value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search title, agenda or minutes" sx={{ flex: 1, minWidth: 240 }}
          inputProps={{ 'aria-label': 'Search meetings', style: { fontSize: BIG.body } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon /></InputAdornment> }}
        />
        {canManage && (
          <Button variant="contained" sx={{ ...bigBtn, px: 3 }} onClick={() => setCreating(true)}>New meeting</Button>
        )}
      </Stack>

      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap', rowGap: 1 }} role="group" aria-label="Meeting type">
        {[{ key: '', label: 'All', color: '#374151' }, ...MEETING_TYPES].map((t) => (
          <Chip
            key={t.key || 'all'} label={t.label} clickable onClick={() => setType(t.key)}
            variant={type === t.key ? 'filled' : 'outlined'} aria-pressed={type === t.key}
            sx={{
              fontSize: 16, fontWeight: 700, height: 40, px: 1,
              ...(type === t.key ? { bgcolor: t.color, color: '#fff', '&:hover': { bgcolor: t.color } } : { borderColor: t.color, color: t.color }),
            }}
          />
        ))}
      </Stack>

      {loadError ? <LoadError what="the meetings" error={loadError} onRetry={load} />
        : !data ? <ListSkeleton rows={5} />
        : data.rows.length === 0 ? (
          <Paper>
            <EmptyState
              icon={<GroupsRoundedIcon />}
              title={query || type ? 'No meetings match' : 'No meetings recorded yet'}
              message={query || type ? 'Try another word or type.' : canManage ? 'Record this morning\'s meeting to get started.' : 'Meetings recorded by management will appear here.'}
              onCreate={canManage && !query && !type ? () => setCreating(true) : undefined}
              createLabel="New meeting"
            />
          </Paper>
        ) : (
          <Stack spacing={1.5}>
            {data.capped && (
              <Typography color="warning.main" sx={{ fontSize: 16 }}>
                Showing the latest {data.cap} meetings. Search or pick a type to find older ones.
              </Typography>
            )}
            {data.rows.map((m) => {
              const t = meetingTypeMeta(m.type);
              return (
                <Paper
                  key={m.id} component="button" type="button" onClick={() => nav(`/management/meetings/${m.id}`)}
                  sx={{
                    p: 2.5, borderRadius: 2, borderLeft: `8px solid ${t.color}`, textAlign: 'left', width: '100%',
                    border: 'none', cursor: 'pointer', font: 'inherit', color: 'inherit',
                    '&:hover': { boxShadow: 4 }, '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main' },
                  }}
                >
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <Box sx={{ display: 'inline-block', px: 1.5, py: 0.4, borderRadius: 2, bgcolor: t.color, color: '#fff', alignSelf: 'flex-start' }}>
                      <Typography sx={{ fontSize: 15, fontWeight: 800 }}>{t.label}</Typography>
                    </Box>
                    <Typography sx={{ fontSize: 20, fontWeight: 800, flex: 1 }}>{m.title}</Typography>
                    <Typography sx={{ fontSize: 17 }} color="text.secondary">
                      {dayText(m.meetingDate)}{m.startTime ? ` · ${m.startTime}` : ''}
                    </Typography>
                  </Stack>
                  <Typography sx={{ fontSize: 16, mt: 1 }} color="text.secondary">
                    {plural(m.attendeeCount, 'attendee')} · {plural(m.actionItemCount, 'action item')}
                    {m.actionItemCount > 0 ? ` · ${m.linkedTaskCount} made into tasks` : ''}
                  </Typography>
                </Paper>
              );
            })}
          </Stack>
        )}

      {creating && (
        <MeetingFormDialog employees={employees} onClose={() => setCreating(false)} onSave={create} />
      )}
    </Box>
  );
}
