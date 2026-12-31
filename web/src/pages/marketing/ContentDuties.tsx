import { useEffect, useState, type ReactElement } from 'react';
import { Box, Chip, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
import { api, errMsg } from '../../api/client';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { usePageState } from '../../hooks/usePageState';
import { SHORT_STATUS, STATUS_COLOR, WEEKDAYS, hoursText, longDay, shortDay, type Duty, type DutiesResult, type PlannerMeta, type TimeWindow } from './contentPlanner';

/**
 * My duties (owner, 2026-12-31): "Give them to option to see what they need to do today this week this
 * plan so they can also plan their work time smartly". Today, this week (Monday to Sunday) or this
 * plan (the month), late first in red, then by due day, each with its next step; how many, and which
 * days are the busiest.
 */

export const DUTY_ICON: Record<string, ReactElement> = {
  write_copy: <EditNoteRoundedIcon />, design: <PaletteRoundedIcon />, send_for_approval: <SendRoundedIcon />,
  fix_changes: <ReplayRoundedIcon />, approve: <FactCheckRoundedIcon />, publish: <PublishRoundedIcon />,
  // an item they are tagged on (owner, 2026-12-31): the @ of a chat tag
  tagged: <AlternateEmailRoundedIcon />,
};

export function DutyRow({ d, onOpen }: { d: Duty; onOpen: (id: string) => void }) {
  return (
    <Paper variant="outlined" role="button" tabIndex={0} onClick={() => onOpen(d.itemId)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(d.itemId); }}
      sx={{ p: 1.25, borderRadius: 2, cursor: 'pointer', display: 'flex', gap: 1.25, alignItems: 'center', borderLeft: 4, borderLeftColor: d.overdue ? 'error.main' : d.today ? 'primary.main' : 'divider', bgcolor: d.overdue ? 'rgba(211,47,47,0.04)' : undefined, '&:hover': { boxShadow: 2 } }}>
      <Box sx={{ color: d.overdue ? 'error.main' : 'primary.main', display: 'flex' }}>{DUTY_ICON[d.kind] ?? <ChecklistRoundedIcon />}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 800, color: d.overdue ? 'error.main' : undefined }}>{d.label}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>{d.title}</Typography>
      </Box>
      <Stack alignItems="flex-end" spacing={0.25} sx={{ flexShrink: 0 }}>
        <Typography variant="caption" sx={{ fontWeight: 700, color: d.overdue ? 'error.main' : 'text.primary' }}>
          {!d.due ? 'No due day' : d.overdue ? `Late · ${shortDay(d.due)}` : d.today ? 'Today' : longDay(d.due)}
          {d.minutes ? ` · ${hoursText(d.minutes)}` : ''}
        </Typography>
        <Chip size="small" label={SHORT_STATUS[d.status]} sx={{ height: 18, fontSize: 10, bgcolor: STATUS_COLOR[d.status], color: '#fff', fontWeight: 700 }} />
      </Stack>
    </Paper>
  );
}

const WINDOW_LABEL: Record<TimeWindow, string> = { today: 'Today', week: 'This week', plan: 'This plan' };
const isWindow = (v: unknown): v is TimeWindow => v === 'today' || v === 'week' || v === 'plan';
const MONTH = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The week's seven days as small bars: how much is due on each, the busiest darkest, and its hours under it. */
function WeekBars({ days, today }: { days: { day: string; count: number; minutes?: number }[]; today: string }) {
  const most = Math.max(1, ...days.map((d) => d.count));
  return (
    <Stack direction="row" spacing={0.75} aria-label="Due each day this week">
      {days.map((d) => {
        const wd = WEEKDAYS[new Date(`${d.day}T00:00:00Z`).getUTCDay()];
        return (
          <Tooltip key={d.day} title={`${longDay(d.day)}: ${d.count} due${d.minutes ? `, ${hoursText(d.minutes)}` : ''}`}>
            <Box sx={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
              <Box sx={{ height: 44, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', borderRadius: 1, bgcolor: 'action.hover' }}>
                <Box sx={{ width: '100%', height: `${d.count ? Math.max(18, (d.count / most) * 100) : 0}%`, borderRadius: 1, bgcolor: d.count === most && d.count > 0 ? 'primary.dark' : 'primary.light', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {d.count > 0 && <Typography variant="caption" sx={{ color: '#fff', fontWeight: 800, lineHeight: 1 }}>{d.count}</Typography>}
                </Box>
              </Box>
              <Typography variant="caption" sx={{ fontWeight: d.day === today ? 800 : 500, color: d.day === today ? 'primary.main' : 'text.secondary', fontSize: 11 }}>{wd}</Typography>
              {!!d.minutes && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 10, lineHeight: 1.2 }}>{hoursText(d.minutes).replace('≈ ', '')}</Typography>}
            </Box>
          </Tooltip>
        );
      })}
    </Stack>
  );
}

export default function DutiesView({ meta, meId, tick, onOpen, who, setWho }: {
  meta: PlannerMeta; meId: string; tick: number; onOpen: (id: string) => void; who: string; setWho: (v: string) => void;
}) {
  const uid = who || meId;
  const [rawWindow, setWindow] = usePageState<TimeWindow>('content.dutiesWindow', 'today');
  const win: TimeWindow = isWindow(rawWindow) ? rawWindow : 'today';
  const [data, setData] = useState<DutiesResult | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api.get<DutiesResult>('/marketing-content/duties', { params: { userId: uid, window: win } })
      .then((r) => { if (live) { setData(r.data); setErr(''); } })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [uid, win, tick]);
  const people = [...meta.people.filter((p) => p.team), ...meta.people.filter((p) => !p.team)];
  const mine = uid === meId;
  // managers and the Marketing manager pick anyone; a teammate sent here from the Team tab sees whose it is
  const canPick = !!data?.canPick || !!meta.viewerLeads || !!meta.viewerIsManager || !mine;
  const t = data?.time;
  const w = data?.window;
  const span = !w ? '' : w.kind === 'today' ? longDay(w.today) : w.kind === 'week' ? `${shortDay(w.from)} – ${shortDay(w.to)}` : MONTH(w.from);

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" sx={{ fontWeight: 800 }}>{mine ? 'My duties' : data?.person?.name ? `${data.person.name}'s duties` : 'Their duties'}{span ? ` · ${span}` : ''}</Typography>
          {t && (
            <Typography variant="body2" color="text.secondary">
              {t.count ? `${t.count} to do${t.late ? `, ${t.late} late` : ''}` : 'Nothing to do in this time.'}
              {/* the hours of it (owner, 2026-12-31): only what has a time; the rest is said, never guessed */}
              {t.count > 0 && !!t.minutes ? ` · ${hoursText(t.minutes)}${t.noTime ? ` (${t.noTime} without a time)` : ''}` : ''}
              {t.busiest.length > 0 && w?.kind !== 'today' ? ` · Busiest: ${t.busiest.map((b) => `${longDay(b.day)} (${b.count})`).join(', ')}` : ''}
            </Typography>
          )}
        </Box>
        {canPick && (
          <TextField select size="small" label="Whose duties" value={uid} onChange={(e) => setWho(e.target.value === meId ? '' : e.target.value)} sx={{ minWidth: 240 }}
            SelectProps={{ renderValue: (v) => { const p = meta.people.find((x) => x.id === v); return p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={22} /> : 'Me'; } }}>
            {!people.some((p) => p.id === meId) && <MenuItem value={meId}>Me</MenuItem>}
            {people.map((p) => <MenuItem key={p.id} value={p.id}><StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={24} sub={p.id === meId ? 'Me' : p.team ? 'Marketing' : 'Manager'} /></MenuItem>)}
          </TextField>
        )}
      </Stack>

      <ToggleButtonGroup exclusive size="small" value={win} onChange={(_, v) => { if (isWindow(v)) setWindow(v); }} aria-label="Which time" sx={{ alignSelf: 'flex-start', '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 2 } }}>
        {(['today', 'week', 'plan'] as TimeWindow[]).map((k) => <ToggleButton key={k} value={k}>{WINDOW_LABEL[k]}</ToggleButton>)}
      </ToggleButtonGroup>

      {err && <LoadError what="the duties" error={err} />}
      {!data && !err && <CardSkeleton count={3} height={64} />}
      {t && w?.kind === 'week' && t.days.length === 7 && <WeekBars days={t.days} today={w.today} />}
      {t && (!t.list.length && !t.undated.length ? (
        <EmptyState icon={<ChecklistRoundedIcon />} title={w?.kind === 'today' ? 'Nothing due today' : 'Nothing due in this time'}
          message="Items where this person writes, designs, approves or is tagged show here: late first, then by the day they are due." />
      ) : (
        <Stack spacing={1}>
          {t.list.map((d) => <DutyRow key={`${d.itemId}:${d.kind}`} d={d} onOpen={onOpen} />)}
          {t.undated.length > 0 && (
            <>
              <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', pt: 1 }}>No due day yet · {t.undated.length}</Typography>
              {t.undated.map((d) => <DutyRow key={`${d.itemId}:${d.kind}`} d={d} onOpen={onOpen} />)}
            </>
          )}
        </Stack>
      ))}
    </Stack>
  );
}
