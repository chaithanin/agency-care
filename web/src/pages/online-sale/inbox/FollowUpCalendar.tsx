import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Paper, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { api, errMsg } from '../../../api/client';
import EmptyState from '../../../components/EmptyState';
import LoadError from '../../../components/LoadError';
import StaffName from '../../../components/StaffName';
import { businessMonth, businessToday } from '../../../utils/today';
import { dayLabel, monthWeeks, shiftMonth, spaceParams, type Channel, type InboxSpace } from '../../../utils/inbox';
import { ChannelIcon } from './ChannelAvatar';
import { useInboxRefresh } from './useInboxRefresh';

interface Due { id: string; name: string; channel: Channel; on: string; overdue: boolean; assignee: string | null; lastText: string | null; status: string }
const FITS = 3;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The follow-ups of a month. A press opens the chat; on a phone it is a list, day by day. */
export default function FollowUpCalendar({ space, onOpenChat }: { space: InboxSpace; onOpenChat: (id: string) => void }) {
  const [sp, setSp] = useSearchParams();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const asMonth = sp.get('month') ?? '';
  const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(asMonth) ? asMonth : businessMonth();
  const [items, setItems] = useState<Due[] | null>(null);
  const [error, setError] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const asked = useRef(0);

  const load = useCallback(() => {
    const mine = ++asked.current;
    api.get<Due[]>('/online-sale/inbox/calendar', { params: { month, ...spaceParams(space) } })
      .then((r) => { if (mine === asked.current) { setItems(r.data); setError(''); } }).catch((e) => { if (mine === asked.current) setError(errMsg(e)); });
  }, [month, space]);
  useEffect(() => { setItems(null); load(); }, [load]);
  useInboxRefresh(load);

  const go = (m: string) => { const n = new URLSearchParams(sp); if (m === businessMonth()) n.delete('month'); else n.set('month', m); setSp(n, { replace: true }); };
  const byDay = useMemo(() => { const out = new Map<string, Due[]>(); for (const i of items ?? []) out.set(i.on, [...(out.get(i.on) ?? []), i]); return out; }, [items]);
  const today = businessToday();
  const weeks = monthWeeks(month);
  const days = weeks.flat().filter((d) => d.startsWith(month) && byDay.has(d));

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={0.5} mb={1.5}>
        <IconButton onClick={() => go(shiftMonth(month, -1))} aria-label="Month before"><ChevronLeftRoundedIcon /></IconButton>
        <Typography variant="h6" component="h2" fontWeight={800} sx={{ minWidth: 170, textAlign: 'center' }} aria-live="polite">{dayLabel(`${month}-01`, { month: 'long', year: 'numeric' })}</Typography>
        <IconButton onClick={() => go(shiftMonth(month, 1))} aria-label="Month after"><ChevronRightRoundedIcon /></IconButton>
        <Button size="small" variant="outlined" onClick={() => go(businessMonth())} disabled={month === businessMonth()} sx={{ ml: 1 }}>Today</Button>
      </Stack>
      {error && <LoadError what="the follow-ups" error={error} onRetry={load} />}
      <Box sx={{ height: 4 }}>{!items && !error && <LinearProgress aria-label="Loading the follow-ups" />}</Box>
      {narrow ? (
        <Stack gap={2}>
          {items && !days.length && <EmptyState title="No follow-ups this month" message="Set one in a chat with Follow up on." />}
          {days.map((d) => (
            <Box key={d}>
              <Typography fontWeight={800} color={d === today ? 'primary' : undefined} mb={0.5}>{dayLabel(d, { weekday: 'long', day: 'numeric', month: 'short' })}{d === today ? ', today' : ''}</Typography>
              <Paper variant="outlined">{byDay.get(d)!.map((i) => <DueRow key={i.id} item={i} onOpen={onOpenChat} />)}</Paper>
            </Box>
          ))}
        </Stack>
      ) : (
        <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', borderBottom: '1px solid', borderColor: 'divider' }} aria-hidden>
            {WEEKDAYS.map((w) => <Typography key={w} variant="body2" color="text.secondary" fontWeight={700} textAlign="center" py={0.75}>{w}</Typography>)}
          </Box>
          {weeks.map((week) => (
            <Box key={week[0]} sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', '&:not(:last-of-type)': { borderBottom: '1px solid', borderColor: 'divider' } }}>
              {week.map((d, n) => {
                const here = byDay.get(d) ?? [];
                const room = here.length > FITS ? FITS - 1 : FITS;
                return (
                  <Box key={d} sx={{ minHeight: 116, p: 0.75, borderLeft: n ? '1px solid' : undefined, borderColor: 'divider', bgcolor: d.startsWith(month) ? undefined : 'action.hover' }}>
                    <Typography variant="body2" fontWeight={d === today ? 800 : 500} color={d.startsWith(month) ? 'text.primary' : 'text.secondary'} aria-label={`${dayLabel(d)}${d === today ? ', today' : ''}`}
                      sx={{ width: 26, height: 26, lineHeight: '26px', textAlign: 'center', borderRadius: '50%', ...(d === today ? { bgcolor: 'primary.main', color: 'primary.contrastText' } : {}) }}>{Number(d.slice(8))}</Typography>
                    <Stack gap={0.5} mt={0.5}>
                      {here.slice(0, room).map((i) => (
                        <ButtonBase key={i.id} onClick={() => onOpenChat(i.id)} title={`${i.name}${i.assignee ? `, ${i.assignee}` : ''}`} aria-label={`${i.name}${i.overdue ? ', overdue' : ''}. Open the chat`}
                          sx={{ justifyContent: 'flex-start', gap: 0.5, px: 0.75, py: 0.25, borderRadius: 1, width: '100%', bgcolor: 'action.selected', color: i.overdue ? 'error.main' : 'text.primary', '&:hover': { bgcolor: 'action.focus' } }}>
                          <ChannelIcon channel={i.channel} size={14} />
                          <Typography variant="body2" noWrap fontWeight={600} fontSize={13}>{i.name}</Typography>
                        </ButtonBase>
                      ))}
                      {here.length > room && <Button size="small" onClick={() => setDay(d)} sx={{ justifyContent: 'flex-start', py: 0, px: 0.75, textTransform: 'none' }}>+{here.length - room} more</Button>}
                    </Stack>
                  </Box>
                );
              })}
            </Box>
          ))}
        </Paper>
      )}
      {day && (
        <Dialog open onClose={() => setDay(null)} fullWidth maxWidth="xs">
          <DialogTitle>Follow up {dayLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}</DialogTitle>
          <DialogContent sx={{ px: 1 }}>{(byDay.get(day) ?? []).map((i) => <DueRow key={i.id} item={i} onOpen={onOpenChat} />)}</DialogContent>
        </Dialog>
      )}
    </Box>
  );
}

function DueRow({ item: i, onOpen }: { item: Due; onOpen: (id: string) => void }) {
  return (
    <ButtonBase onClick={() => onOpen(i.id)} sx={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, px: 1.5, py: 1, '&:hover': { bgcolor: 'action.hover' } }}>
      <ChannelIcon channel={i.channel} size={20} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography noWrap fontWeight={700}>{i.name}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>
          {i.assignee ? <StaffName inline name={i.assignee} size={18} color="text.secondary" /> : 'Nobody assigned'}{i.lastText ? `: ${i.lastText}` : ''}
        </Typography>
      </Box>
      {i.overdue && <Typography variant="body2" color="error" fontWeight={700}>Overdue</Typography>}
    </ButtonBase>
  );
}
