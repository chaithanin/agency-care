import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Chip, Paper, Stack, Tab, Tabs, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import { api, errMsg } from '../../../api/client';
import EmptyState from '../../../components/EmptyState';
import { FOLLOW_UPS, STATES, arrives, respondIoNote, spaceParams, withoutTab, type ChatPage, type InboxSpace, type Setup } from '../../../utils/inbox';
import { ChannelIcon } from './ChannelAvatar';
import ChatList, { FILTER_KEYS } from './ChatList';
import ChatPane from './ChatPane';
import DepartmentBar from './DepartmentBar';
import { useInboxRefresh } from './useInboxRefresh';

/**
 * List: the filters on top, the chats on the left, the open chat on the right. On a phone the chat
 * takes the whole page and Back returns to the list.
 */
export default function ListView({ space, setup, onSetupChanged }: { space: InboxSpace; setup: Setup; onSetupChanged: () => void }) {
  const [sp, setSp] = useSearchParams();
  const { state: step } = useLocation() as { state: { fromList?: boolean } | null };
  const navigate = useNavigate();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const chatId = sp.get('chat');
  const channel = sp.get('channel') ?? '';
  const state = sp.get('state') ?? '';
  const followUp = sp.get('followUp') ?? '';
  const [data, setData] = useState<ChatPage | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const asked = useRef(0);

  // the address and the filters of this moment: a save that began in another chat ends by asking about these
  const now = useRef(sp);
  now.current = sp;
  // the inbox is not a filter in the address: it is the page itself
  const query = new URLSearchParams([...sp].filter(([k, v]) => v && FILTER_KEYS.includes(k)).concat(Object.entries(spaceParams(space)))).toString();
  const latest = useRef(query);
  latest.current = query;
  const load = useCallback(() => {
    const mine = ++asked.current; // a slow answer to an older question is dropped
    api.get<ChatPage>(`/online-sale/inbox/conversations${latest.current ? `?${latest.current}` : ''}`)
      .then((r) => { if (mine === asked.current) { setData(r.data); setError(''); } })
      .catch((e) => { if (mine === asked.current) setError(errMsg(e)); });
  }, []);
  useEffect(() => { setData(null); load(); }, [load, query]);

  const refresh = useCallback(() => { load(); setTick((t) => t + 1); }, [load]);
  useInboxRefresh(refresh);

  // a channel's first chat came while the page was open: the tabs are read again, once for each such channel
  const noTab = data ? withoutTab(setup.channels, data.counts.channels).join(' ') : '';
  const askedFor = useRef('');
  useEffect(() => { if (noTab && noTab !== askedFor.current) { askedFor.current = noTab; onSetupChanged(); } }, [noTab, onSetupChanged]);

  const set = (changes: Record<string, string>) => {
    const n = new URLSearchParams(now.current);
    for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); }
    if (!('page' in changes)) n.delete('page');
    now.current = n;
    setSp(n, { replace: true, state: step });
  };
  // opening a chat is a step the Back button undoes, so closing it goes back instead of adding another
  const open = (id: string) => { const n = new URLSearchParams(now.current); const fromList = !n.get('chat'); n.delete('message'); n.set('chat', id); now.current = n; setSp(n, { state: { fromList } }); };
  const close = () => {
    if (step?.fromList) { navigate(-1); return; }
    const n = new URLSearchParams(now.current); n.delete('message'); n.delete('chat'); now.current = n; setSp(n, { replace: true });
  };
  const latestClose = useRef<(() => void) | null>(close);
  latestClose.current = close;
  useEffect(() => () => { latestClose.current = null; }, []);
  // the delete can end after the person went to another chat or another page: then nothing is closed
  const gone = (id: string) => { if (now.current.get('chat') === id) latestClose.current?.(); load(); };

  const picked = setup.channels.find((c) => c.key === channel);
  const n = (v: number | undefined) => (v === undefined ? '' : ` ${v.toLocaleString('en-US')}`);
  const showFilters = !narrow || !chatId;
  const missing = setup.channels.filter((c) => !arrives(c) && c.channel !== 'email');
  const fromRespondIo = respondIoNote(data?.respondIo ?? null);

  return (
    <Box>
      {showFilters && (
        <>
          {/* the Agency Inbox's department buttons (owner, 2026-12-27): All, or one department's chats */}
          {space === 'agency' && (
            <DepartmentBar value={sp.get('department') || sp.get('section') || ''} counts={data?.counts.departments} onPick={(d) => set({ department: d, section: '' })} />
          )}
          <Tabs value={picked ? channel : ''} onChange={(_, v) => set({ channel: v })} variant="scrollable" scrollButtons="auto" aria-label="Channel"
            sx={{ minHeight: 40, mb: 1, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 700, px: 1.5, gap: 0.75 } }}>
            <Tab value="" label={`All${n(data?.counts.channels.all ?? (data ? 0 : undefined))}`} />
            {setup.channels.map((c) => (
              <Tab key={c.key} value={c.key} iconPosition="start" icon={<ChannelIcon channel={c.channel} />}
                label={arrives(c) ? `${c.label}${n(data ? data.counts.channels[c.key] ?? 0 : undefined)}` : `${c.label}, not connected`}
                sx={arrives(c) ? undefined : { opacity: 0.65 }} />
            ))}
          </Tabs>
          <Stack direction="row" gap={0.75} mb={1.5} sx={{ overflowX: { xs: 'auto', md: 'visible' }, flexWrap: { md: 'wrap' }, pb: { xs: 0.5, md: 0 }, '& > *': { flexShrink: 0 } }} role="group" aria-label="Status and follow-up">
            {STATES.filter((s) => s.key !== 'blocked' || state === 'blocked' || (data?.counts.states.blocked ?? 0) > 0).map((s) => (
              <Chip key={s.key} clickable label={`${s.label}${n(data?.counts.states[s.key])}`} color={state === s.key ? 'primary' : 'default'} variant={state === s.key ? 'filled' : 'outlined'}
                aria-pressed={state === s.key} onClick={() => set({ state: state === s.key ? '' : s.key })} />
            ))}
            <Box sx={{ width: '1px', bgcolor: 'divider', mx: 0.5 }} aria-hidden />
            {FOLLOW_UPS.map((f) => (
              <Chip key={f.key} clickable label={`${f.label}${n(data?.counts.followUps[f.key])}`}
                color={followUp === f.key ? 'primary' : f.key === 'overdue' && (data?.counts.followUps.overdue ?? 0) > 0 ? 'error' : 'default'} variant={followUp === f.key ? 'filled' : 'outlined'}
                aria-pressed={followUp === f.key} onClick={() => set({ followUp: followUp === f.key ? '' : f.key })} />
            ))}
          </Stack>
          {picked && !arrives(picked) && <Alert severity="info" sx={{ mb: 1.5 }}>{picked.label}: {picked.note}</Alert>}
        </>
      )}

      <Paper variant="outlined" sx={{ display: 'flex', overflow: 'hidden', height: { xs: chatId ? 'calc(100dvh - 92px - var(--page-bar-bottom-h, 0px))' : 'calc(100dvh - 190px - var(--page-bar-bottom-h, 0px))', md: 'calc(100dvh - 305px)' }, minHeight: { xs: 460, md: 540 } }}>
        {/* on a phone the list is out of sight behind the open chat, and is found again where it was left */}
        <Box sx={{ width: { xs: '100%', md: 360, xl: 400 }, flexShrink: 0, borderRight: { md: '1px solid' }, borderColor: { md: 'divider' }, minHeight: 0, display: narrow && chatId ? 'none' : 'flex' }}>
          <ChatList space={space} setup={setup} data={data} error={error} onRetry={load} params={sp} onFilter={set} openId={chatId} onOpen={open} onChanged={() => { refresh(); onSetupChanged(); }} />
        </Box>
        {(!narrow || chatId) && (
          <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {chatId
              ? <ChatPane key={chatId} id={chatId} messageId={sp.get('message')} setup={setup} tick={tick} onBack={narrow ? close : undefined}
                  onChanged={load} onLabelsChanged={onSetupChanged} onGone={() => gone(chatId)} />
              : (
                <Box sx={{ m: 'auto' }}>
                  <EmptyState icon={<ForumOutlinedIcon />} title="Choose a chat" message="Open one from the list to read it, answer it, or make it into a task." />
                </Box>
              )}
          </Box>
        )}
      </Paper>
      {showFilters && fromRespondIo && <Typography variant="caption" color="text.secondary" component="p" mt={1}>{fromRespondIo}</Typography>}
      {showFilters && data && missing.length > 0 && (
        <Typography variant="caption" color="text.secondary" component="p" mt={fromRespondIo ? 0 : 1}>
          Not connected:{' '}
          {missing.map((c, i) => (
            <Tooltip key={c.key} title={c.note ?? ''}><span tabIndex={0}>{i ? ', ' : ''}{c.label}</span></Tooltip>
          ))}
          . Their messages do not arrive here yet.
        </Typography>
      )}
    </Box>
  );
}
