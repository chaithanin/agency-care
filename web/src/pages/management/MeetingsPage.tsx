import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MgmtNav from './MgmtNav';
import { BIG, MEETING_TYPES, canManageRecords, dayText, meetingTypeMeta } from './mgmt';
import { useMgmtSearch } from './MgmtSearchBar';
import StaffName from '../../components/StaffName';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { toast } from '../../components/toast';
import MeetingFormDialog, { type MeetingFormValue, useEmployeeOptions } from './MeetingFormDialog';
import { uploadPending } from '../../components/PendingAttachments';
import { usePageState } from '../../hooks/usePageState';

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
  attendees?: { id: string; name: string | null }[];
}
interface ListResult { rows: MeetingRow[]; capped: boolean; cap: number }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export default function MeetingsPage() {
  const { user } = useAuth();
  const canManage = canManageRecords(user);
  const nav = useNavigate();
  const [type, setType] = usePageState('meetings.type', '', { url: 'type' });
  const { search, on } = useMgmtSearch(); // the box and the dates above the page
  const { q, from, to } = search;
  const [data, setData] = useState<ListResult | null>(null);
  const [loadError, setLoadError] = useState('');
  const [creating, setCreating] = useState(false);
  const { options: employees } = useEmployeeOptions(canManage && creating);

  // A slow answer to an earlier word must not replace the answer to the last one.
  const load = useCallback(() => {
    let live = true;
    setLoadError('');
    api.get<ListResult>('/meetings', { params: { type: type || undefined, search: q || undefined, from: from || undefined, to: to || undefined } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) { setData({ rows: [], capped: false, cap: 0 }); setLoadError(errMsg(e)); } });
    return () => { live = false; };
  }, [type, q, from, to]);
  useEffect(() => load(), [load]);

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
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2} flexWrap="wrap" sx={{ mb: 2 }}>
        <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>Meetings</Typography>
        {canManage && (
          <Button variant="contained" sx={{ ...bigBtn, px: 3 }} onClick={() => setCreating(true)}>New meeting</Button>
        )}
      </Stack>
      <MgmtNav />

      <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 3, flexWrap: 'wrap' }} role="group" aria-label="Meeting type">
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
              title={on || type ? 'No meetings match' : 'No meetings recorded yet'}
              message={on || type ? 'Try another word, other days or another type.' : canManage ? 'Record this morning\'s meeting to get started.' : 'Meetings recorded by management will appear here.'}
              onCreate={canManage && !on && !type ? () => setCreating(true) : undefined}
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
                  {!!m.attendees?.length && (
                    <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }}>
                      {m.attendees.slice(0, 6).map((p) => <StaffName key={p.id} name={p.name} employeeId={p.id} inline size={32} variant="body1" />)}
                      {m.attendees.length > 6 && <Typography sx={{ fontSize: 16 }} color="text.secondary">and {m.attendees.length - 6} more</Typography>}
                    </Stack>
                  )}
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
