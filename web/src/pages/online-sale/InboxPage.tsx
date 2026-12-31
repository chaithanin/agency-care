import { useCallback, useEffect, useState } from 'react';
import { usePageState } from '../../hooks/usePageState';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { Box, Button, Skeleton, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import ViewKanbanRoundedIcon from '@mui/icons-material/ViewKanbanRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import EventNoteRoundedIcon from '@mui/icons-material/EventNoteRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { ADMIN_ROLES, can } from '../../auth/roleAccess';
import LoadError from '../../components/LoadError';
import { INBOX_PAGE, spaceParams, type InboxSpace, type Setup } from '../../utils/inbox';
import ListView from './inbox/ListView';
import PipelineView from './inbox/PipelineView';
import FollowUpCalendar from './inbox/FollowUpCalendar';
import InboxHistoryDialog from './inbox/InboxHistoryDialog';
import AccountDepartmentsDialog from './inbox/AccountDepartmentsDialog';

/**
 * Online Sale → Unified Inbox (owner, 2026-12-08, from their own document). Every chat with customers
 * and our staff in one place: WhatsApp, Facebook, Instagram, LINE, and what is in respond.io. Answer
 * them, give them to somebody, set a follow-up, and make a message into a task.
 *
 * Agency → Agency Inbox (owner, 2026-12-10) is the same page for the chats with agencies (`space`):
 * the agencies' sellers see their own agencies' chats, managers every one. The server decides which.
 *
 * What is open is in the address (view, chat, filters), so a link from a notification lands on the
 * right chat and the browser's Back works.
 */
type View = 'list' | 'pipeline' | 'calendar';
const VIEWS: { key: View; label: string; icon: JSX.Element }[] = [
  { key: 'list', label: 'List', icon: <ViewListRoundedIcon fontSize="small" /> },
  { key: 'pipeline', label: 'Pipeline', icon: <ViewKanbanRoundedIcon fontSize="small" /> },
  { key: 'calendar', label: 'Calendar', icon: <CalendarMonthRoundedIcon fontSize="small" /> },
];

export default function InboxPage({ space = 'online' }: { space?: InboxSpace }) {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const view = (VIEWS.some((v) => v.key === sp.get('view')) ? sp.get('view') : 'list') as View;
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState('');
  // Activity History is a step of the history: Back from a chat opened in it comes back to it
  const [history, setHistory] = usePageState('inbox.history', false, { step: true });
  // Account departments (2026-12-27): managers give our accounts a department; the list is read again after
  const [accounts, setAccounts] = usePageState('inbox.accounts', false, { step: true });
  const [listKey, setListKey] = useState(0);

  const loadSetup = useCallback(() => {
    setError('');
    api.get<Setup>('/online-sale/inbox/setup', { params: spaceParams(space) }).then((r) => setSetup(r.data)).catch((e) => setError(errMsg(e)));
  }, [space]);
  useEffect(loadSetup, [loadSetup]);

  // the other views keep the list's filters, so coming back to it shows the same chats
  const show = (v: View) => { const n = new URLSearchParams(sp); if (v === 'list') n.delete('view'); else n.set('view', v); setSp(n); };
  const openChat = (id: string) => setSp(new URLSearchParams({ chat: id }));

  return (
    <Box>
      {/* on a phone an open chat has the whole page; its Back button returns here */}
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mb={1.5} sx={{ display: { xs: view === 'list' && sp.get('chat') ? 'none' : 'flex', md: 'flex' } }}>
        <ForumRoundedIcon color="primary" />
        <Typography variant="h5" component="h1" fontWeight={800}>{INBOX_PAGE[space].title}</Typography>
        <Box sx={{ flex: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && show(v)} aria-label="View">
          {VIEWS.map((v) => <ToggleButton key={v.key} value={v.key} sx={{ textTransform: 'none', fontWeight: 700, gap: 0.75, px: 1.5 }}>{v.icon}{v.label}</ToggleButton>)}
        </ToggleButtonGroup>
        <Button size="small" variant="outlined" startIcon={<EventNoteRoundedIcon />} component={RouterLink} to="/calendar">Task Calendar</Button>
        <Button size="small" variant="outlined" startIcon={<HistoryRoundedIcon />} onClick={() => setHistory(true)}>Activity History</Button>
        {/* the LINE accounts whose chats come here (2026-12-10): managers connect them */}
        {can(user, ADMIN_ROLES) && <Button size="small" variant="outlined" startIcon={<SettingsRoundedIcon />} component={RouterLink} to="/settings/integrations/line">LINE accounts</Button>}
        {/* the department of each of our accounts, for the department buttons (owner, 2026-12-27) */}
        {space === 'agency' && setup?.setsDepartment && <Button size="small" variant="outlined" startIcon={<AccountTreeRoundedIcon />} onClick={() => setAccounts(true)}>Account departments</Button>}
      </Stack>

      {error && <LoadError what="the inbox" error={error} onRetry={loadSetup} />}
      {!setup && !error && <Skeleton variant="rounded" height={480} aria-label="Loading the inbox" />}
      {setup && view === 'list' && <ListView key={listKey} space={space} setup={setup} onSetupChanged={loadSetup} />}
      {setup && view === 'pipeline' && <PipelineView space={space} onOpenChat={openChat} />}
      {setup && view === 'calendar' && <FollowUpCalendar space={space} onOpenChat={openChat} />}
      {history && <InboxHistoryDialog space={space} onClose={() => setHistory(false)} />}
      {accounts && <AccountDepartmentsDialog onClose={() => setAccounts(false)} onChanged={() => setListKey((k) => k + 1)} />}
    </Box>
  );
}
