import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Badge, Box, Button, ButtonBase, Chip, Collapse, IconButton, InputAdornment, MenuItem, Pagination, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import EmptyState from '../../../components/EmptyState';
import LoadError from '../../../components/LoadError';
import { useOnChange } from '../../../hooks/useOnChange';
import { statusLabel } from '../../../utils/status';
import { businessToday } from '../../../utils/today';
import { CONTACTS, DEPARTMENTS, STAGES, dayLabel, departmentLabel, listTime, stageLabel, stateOf, type ChatItem, type ChatPage, type InboxSpace, type Setup } from '../../../utils/inbox';
import ChannelAvatar from './ChannelAvatar';
import DayField from './DayField';
import LabelMenu from './LabelMenu';
import TaskQuickUpdate from '../../../components/task/TaskQuickUpdate';

/**
 * The filters of the list. Each is a word in the address, and the server reads the same words.
 * `section` is the older name of `department` (2026-12-15), kept so a link from before still filters.
 */
const PANEL_KEYS = ['assignee', 'contact', 'stage', 'label', 'department', 'section', 'from', 'to'];
export const FILTER_KEYS = ['channel', 'state', 'followUp', ...PANEL_KEYS, 'search', 'page'];

export default function ChatList({ space, setup, data, error, onRetry, params, onFilter, openId, onOpen, onChanged }: {
  space: InboxSpace; setup: Setup; data: ChatPage | null; error: string; onRetry: () => void; params: URLSearchParams; onFilter: (changes: Record<string, string>) => void;
  openId: string | null; onOpen: (id: string) => void; onChanged: () => void;
}) {
  const get = (k: string) => params.get(k) ?? '';
  const [search, setSearch] = useState(get('search'));
  // the Agency Inbox shows its department on the buttons above (2026-12-27), so the panel leaves it out there
  const buttons = space === 'agency';
  const active = PANEL_KEYS.filter((k) => get(k) && !(buttons && (k === 'department' || k === 'section'))).length;
  const [panel, setPanel] = useState(active > 0);
  const [labelsOf, setLabelsOf] = useState<{ chat: ChatItem; anchor: HTMLElement } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const typed = search.trim();
  const inUse = get('search');
  const asked = useRef(inUse);
  useEffect(() => {
    if (typed === asked.current) return undefined;
    const t = window.setTimeout(() => { asked.current = typed; onFilter({ search: typed }); }, 400);
    return () => window.clearTimeout(t);
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  // the address changed by another way, such as the browser's Back: the box says what the list shows
  useEffect(() => { if (inUse !== asked.current) { asked.current = inUse; setSearch(inUse); } }, [inUse]);
  const page = get('page');
  // not as the list appears: Back brings the list's own scroll position back (useOnChange)
  useOnChange(() => { scroller.current?.scrollTo({ top: 0 }); }, [page]);

  const filtered = FILTER_KEYS.some((k) => k !== 'page' && get(k));
  const clear = () => { asked.current = ''; setSearch(''); onFilter(Object.fromEntries(FILTER_KEYS.map((k) => [k, '']))); };
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  const field = { size: 'small' as const, fullWidth: true, InputLabelProps: { shrink: true }, SelectProps: { displayEmpty: true } };
  const department = get('department') || get('section');

  return (
    <Stack sx={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <Stack direction="row" gap={1} p={1.25} alignItems="center">
        <TextField size="small" fullWidth value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, number, label or words" inputProps={{ 'aria-label': 'Search chats' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
        <Tooltip title="More filters">
          <IconButton onClick={() => setPanel((o) => !o)} aria-expanded={panel} aria-label={`More filters${active ? `, ${active} in use` : ''}`}>
            <Badge badgeContent={active} color="primary"><TuneRoundedIcon /></Badge>
          </IconButton>
        </Tooltip>
      </Stack>
      <Collapse in={panel} sx={{ flexShrink: 0 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, px: 1.25, pt: 0.75, pb: 1.5 }}>
          <TextField {...field} select label="Assigned to" value={get('assignee')} onChange={(e) => onFilter({ assignee: e.target.value })}>
            <MenuItem value="">Everybody</MenuItem>
            {setup.me.employeeId && <MenuItem value="me">Me</MenuItem>}
            {setup.people.filter((p) => p.id !== setup.me.employeeId).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          {/* every chat of the Agency Inbox is with an agency, and none of the Unified Inbox's is */}
          {space === 'online' && (
            <TextField {...field} select label="Contact" value={get('contact')} onChange={(e) => onFilter({ contact: e.target.value })}>
              <MenuItem value="">Every contact</MenuItem>
              {CONTACTS.filter(([k]) => k !== 'agency').map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
          )}
          <TextField {...field} select label="Stage" value={get('stage')} onChange={(e) => onFilter({ stage: e.target.value })}>
            <MenuItem value="">Every stage</MenuItem>
            {STAGES.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <TextField {...field} select label="Label" value={setup.labels.includes(get('label')) ? get('label') : ''} onChange={(e) => onFilter({ label: e.target.value })} sx={{ gridColumn: buttons ? '1 / -1' : undefined }}>
            <MenuItem value="">Every label</MenuItem>
            {setup.labels.map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
          </TextField>
          {!buttons && <TextField {...field} select label="Department" value={departmentLabel(department) ? department : ''} onChange={(e) => onFilter({ department: e.target.value, section: '' })}
            helperText={department ? 'Put in it by a manager, or on a LINE account of that section' : undefined} sx={{ gridColumn: space === 'online' ? '1 / -1' : undefined }}>
            <MenuItem value="">Every department</MenuItem>
            {DEPARTMENTS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>}
          <DayField size="small" fullWidth label="Messages from" value={get('from')} inputProps={{ max: get('to') || undefined }} onDay={(from) => onFilter({ from })} />
          <DayField size="small" fullWidth label="Messages to" value={get('to')} inputProps={{ min: get('from') || undefined }} onDay={(to) => onFilter({ to })} />
        </Box>
      </Collapse>

      <Box ref={scroller} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', borderTop: '1px solid', borderColor: 'divider' }}>
        {error && <Box px={1.25}><LoadError what="the chats" error={error} onRetry={onRetry} compact /></Box>}
        {!data && !error && Array.from({ length: 7 }, (_, i) => (
          <Stack key={i} direction="row" gap={1.25} p={1.5}><Skeleton variant="circular" width={40} height={40} /><Box flex={1}><Skeleton width="60%" /><Skeleton width="90%" /></Box></Stack>
        ))}
        {data && !data.items.length && (filtered
          ? <EmptyState title="No chats match" message="Change the filters, or clear them to see every chat."><Button onClick={clear}>Clear filters</Button></EmptyState>
          : <EmptyState title="No chats yet" message="A chat appears here when somebody writes to us on a connected channel." />)}
        <Box component="ul" aria-label="Chats" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {data?.items.map((c) => <Row key={c.id} chat={c} open={c.id === openId} onOpen={() => onOpen(c.id)} onLabels={(anchor) => setLabelsOf({ chat: c, anchor })} />)}
        </Box>
        {pages > 1 && (
          <Stack alignItems="center" py={1.5}>
            <Pagination size="small" count={pages} page={data?.page ?? 1} onChange={(_, p) => onFilter({ page: p > 1 ? String(p) : '' })} />
          </Stack>
        )}
      </Box>
      {labelsOf && <LabelMenu anchor={labelsOf.anchor} chatId={labelsOf.chat.id} labels={labelsOf.chat.labels} known={setup.labels} onClose={() => setLabelsOf(null)} onSaved={onChanged} />}
    </Stack>
  );
}

function Row({ chat: c, open, onOpen, onLabels }: { chat: ChatItem; open: boolean; onOpen: () => void; onLabels: (anchor: HTMLElement) => void }) {
  const state = stateOf(c);
  const late = !!c.followUpOn && c.followUpOn < businessToday();
  const small = { size: 'small' as const, variant: 'outlined' as const, sx: { height: 22, fontSize: 12, maxWidth: '100%' } };
  return (
    <Box component="li" sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: open ? 'action.selected' : undefined, '&:hover': { bgcolor: open ? 'action.selected' : 'action.hover' } }}>
      <ButtonBase onClick={onOpen} aria-current={open || undefined} focusRipple sx={{ width: '100%', textAlign: 'left', display: 'flex', alignItems: 'flex-start', gap: 1.25, px: 1.5, pt: 1.25, pb: 0.5 }}>
        <ChannelAvatar name={c.name} channel={c.channel} pictureUrl={c.pictureUrl} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" gap={1} alignItems="baseline">
            <Typography noWrap fontWeight={c.waiting === 'us' ? 800 : 600} sx={{ flex: 1 }}>{c.name}</Typography>
            <Typography variant="caption" color="text.secondary" flexShrink={0}>{listTime(c.lastAt)}</Typography>
          </Stack>
          <Typography variant="body2" noWrap color={c.waiting === 'us' ? 'text.primary' : 'text.secondary'}>{c.lastDirection === 'out' ? 'Us: ' : ''}{c.lastText || 'No text'}</Typography>
          <Typography variant="caption" noWrap component="p" color="text.secondary">
            {c.assignee ? c.assignee.name : 'Nobody assigned'}{c.agency?.name ? `, ${c.agency.name}` : ''}
          </Typography>
        </Box>
      </ButtonBase>
      <Stack direction="row" gap={0.5} flexWrap="wrap" alignItems="center" sx={{ pl: 7.75, pr: 1, pb: 1 }}>
        <Chip {...small} color={state.color} label={state.label} />
        {c.group && <Chip {...small} color="secondary" icon={<GroupsRoundedIcon />} label={c.group === 'room' ? 'Chat room' : 'Group'} />}
        {c.left && <Chip {...small} color="warning" label="We left" title="Our LINE account is no longer in this group" />}
        {c.account && <Chip {...small} label={c.account} title={c.account} />}
        {departmentLabel(c.department) && <Chip {...small} label={departmentLabel(c.department)} title={c.departmentChosen ? 'Department' : 'Department: the section of its LINE account'} />}
        {c.customer && <Chip {...small} label={stageLabel(c.customer.stage)} />}
        {!c.customer && c.contactType !== 'unknown' && <Chip {...small} label={c.contactType === 'staff' ? 'Our staff' : c.contactType === 'agency' ? 'Agency' : 'Customer'} />}
        {c.followUpOn && <Chip {...small} color={late ? 'error' : 'default'} icon={<EventRoundedIcon />} label={`Follow up ${dayLabel(c.followUpOn, { day: 'numeric', month: 'short' })}`} />}
        {c.labels.map((l) => <Chip key={l} {...small} variant="filled" label={l} />)}
        {c.tasks.slice(0, 1).map((t) => {
          const label = `Task: ${t.title}, ${statusLabel(t.status)}${c.taskCount > 1 ? ` (+${c.taskCount - 1})` : ''}`;
          return t.canOpen
            ? (
              <Box key={t.id} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                <Chip {...small} icon={<TaskAltRoundedIcon />} label={label} component={RouterLink} to={`/management/tasks/${t.id}`} clickable />
                <TaskQuickUpdate taskId={t.id} title={t.title} variant="icon" />
              </Box>
            )
            : <Chip key={t.id} {...small} icon={<TaskAltRoundedIcon />} label={label} />;
        })}
        <Tooltip title="Labels">
          <IconButton size="small" aria-label={`Labels of ${c.name}`} onClick={(e) => onLabels(e.currentTarget)} sx={{ p: 0.25 }}><AddRoundedIcon sx={{ fontSize: 18 }} /></IconButton>
        </Tooltip>
      </Stack>
    </Box>
  );
}
