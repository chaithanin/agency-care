import { useState } from 'react';
import { usePageState } from '../../hooks/usePageState';
import { useNavigate } from 'react-router-dom';
import { Box, Dialog, DialogContent, DialogTitle, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Tooltip, Divider } from '@mui/material';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import AssignmentIndRoundedIcon from '@mui/icons-material/AssignmentIndRounded';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import StickyNote2RoundedIcon from '@mui/icons-material/StickyNote2Rounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PersonSearchRoundedIcon from '@mui/icons-material/PersonSearchRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import RecordChat from '../RecordChat';
import AgencyQuickActions from '../agency/AgencyQuickActions';
import AgencyNotesCard from '../agency/AgencyNotesCard';
import AgencyTimeline from '../AgencyTimeline';
import AddTaskDialog from '../AddTaskDialog';
import OfficeVisitDialog from '../OfficeVisitDialog';
import type { IntelRow } from '../../api/intelligence';

/**
 * Acting on a record without leaving the report (owner, 2026-12-24: "take action directly from the
 * report"). The existing actions, each opening its own form and saving nothing until it is saved:
 *
 *   on a row with an agency - add a task, record a visit, call (AgencyQuickActions); record a
 *     showroom visit; add a communication note; assign a follow-up to the salesperson, with a
 *     deadline; read the communication history;
 *   on a customer - assign a follow-up on the customer, open the customer;
 *   on a deal - assign a follow-up on the deal, open the deal;
 *   on a task - open it (it is completed there, with its report);
 *   on a record with a chat (a seller's visit, call or message, a showroom visit, a task) - the chat
 *     on it (owner, 2026-12-25: "i can communicate from here on the activities"): tag people, it
 *     rings them, and a message can become a task or a reminder (components/RecordChat.tsx).
 *
 * `onDone` runs after anything was saved, so the list and the page's figures are read again.
 */
type Open = null | 'follow' | 'office' | 'note' | 'history' | 'chat';

const OPEN_WORD: Record<IntelRow['entity'], string> = {
  communication: 'Open the communication', visit: 'Open the visit', office_visit: 'Open the showroom visit', customer: 'Open the customer',
  deal: 'Open the deal', mango: 'Open the sale', task: 'Open the task', agency: 'Open the agency', seller: 'Open the salesperson', project: 'Open the project',
};

export default function RowActions({ row, onDone }: { row: IntelRow; onDone: () => void }) {
  const nav = useNavigate();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  // The box opened from a row is a step of the history (owner, 2026-12-26), so Back from a page opened
  // out of it finds it open. One box at a time on the page, so one value names the row it belongs to.
  const [opened, setOpened] = usePageState<{ id: string; what: Exclude<Open, null> } | null>('rowActions.open', null, { step: true });
  const open: Open = opened && opened.id === row.id ? opened.what : null;
  const setOpen = (o: Open) => setOpened(o ? { id: row.id, what: o } : null);
  const agency = row.agencyId ? { id: row.agencyId, name: row.agencyName || 'the agency' } : null;
  const customer = typeof row.cells.customer === 'string' ? row.cells.customer : typeof row.cells.name === 'string' && row.entity === 'customer' ? row.cells.name : null;
  // the most particular record the follow-up can hang on: the deal, else the customer, else the agency
  const follow = row.dealId ? { dealId: row.dealId } : row.leadId ? { customerLeadId: row.leadId } : row.agencyId ? { agencyId: row.agencyId } : null;
  const about = customer || row.agencyName || (row.dealId ? 'the deal' : 'this record');
  const close = () => setOpen(null);
  const done = () => { setOpen(null); onDone(); };
  const pick = (o: Open | (() => void)) => () => { setMenu(null); if (typeof o === 'function') o(); else setOpen(o); };
  const go = (to: string) => pick(() => nav(to));

  const items = [
    row.to && { key: 'open', icon: <OpenInNewRoundedIcon fontSize="small" />, text: OPEN_WORD[row.entity], on: go(row.to) },
    row.chat && { key: 'chat', icon: <ForumRoundedIcon fontSize="small" />, text: 'Chat on this record', on: pick('chat') },
    follow && { key: 'follow', icon: <AssignmentIndRoundedIcon fontSize="small" />, text: row.sellerId ? 'Send a task or reminder to the salesperson' : 'Send a task or reminder', on: pick('follow') },
    agency && { key: 'office', icon: <StorefrontRoundedIcon fontSize="small" />, text: 'Record a showroom visit', on: pick('office') },
    agency && { key: 'note', icon: <StickyNote2RoundedIcon fontSize="small" />, text: 'Add a communication note', on: pick('note') },
    agency && { key: 'history', icon: <HistoryRoundedIcon fontSize="small" />, text: 'Communication history', on: pick('history') },
    agency && row.entity !== 'agency' && { key: 'agency', icon: <ApartmentRoundedIcon fontSize="small" />, text: 'Open the agency', on: go(`/agencies/${agency.id}`) },
    row.leadId && row.entity !== 'customer' && { key: 'lead', icon: <PersonSearchRoundedIcon fontSize="small" />, text: 'Open the customer', on: go(`/customers/${row.leadId}`) },
    row.taskId && row.entity !== 'task' && { key: 'task', icon: <TaskAltRoundedIcon fontSize="small" />, text: 'Open the task', on: go(`/management/tasks/${row.taskId}`) },
  ].filter(Boolean) as { key: string; icon: JSX.Element; text: string; on: () => void }[];

  if (!items.length && !agency) return null;
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} onClick={(e) => e.stopPropagation()} sx={{ justifyContent: 'flex-end' }}>
      {agency && <AgencyQuickActions agency={agency} onDone={onDone} />}
      {items.length > 0 && (
        <Tooltip title="More actions">
          <IconButton size="small" aria-label={`More actions on ${about}`} aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)}>
            <MoreVertRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} onClick={(e) => e.stopPropagation()}>
        {items.map((i, idx) => [
          idx === 1 && items[0].key === 'open' ? <Divider key="d" /> : null,
          <MenuItem key={i.key} onClick={i.on}><ListItemIcon>{i.icon}</ListItemIcon><ListItemText>{i.text}</ListItemText></MenuItem>,
        ])}
      </Menu>

      {open === 'follow' && follow && (
        <AddTaskDialog open onClose={close} onCreated={done} {...follow}
          defaultTitle={`Follow up ${about}`} defaultAssignedToId={row.sellerId ?? undefined}
          originLabel={row.agencyName ?? customer ?? undefined} />
      )}
      {open === 'office' && agency && <OfficeVisitDialog open onClose={close} onSaved={done} presetAgencyId={agency.id} />}
      {open === 'chat' && row.chat && (
        <Dialog open onClose={done} maxWidth="sm" fullWidth onClick={(e) => e.stopPropagation()}>
          <DialogTitle sx={{ pr: 6 }}>Chat: {about}
            <IconButton aria-label="Close" onClick={done} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
          </DialogTitle>
          <DialogContent dividers><RecordChat type={row.chat.type} id={row.chat.id} maxHeight={420} /></DialogContent>
        </Dialog>
      )}
      {open === 'note' && agency && (
        <Dialog open onClose={done} maxWidth="sm" fullWidth onClick={(e) => e.stopPropagation()}>
          <DialogTitle sx={{ pr: 6 }}>Communication note: {agency.name}
            <IconButton aria-label="Close" onClick={done} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
          </DialogTitle>
          <DialogContent dividers><AgencyNotesCard agencyId={agency.id} /></DialogContent>
        </Dialog>
      )}
      {open === 'history' && agency && (
        <Dialog open onClose={close} maxWidth="md" fullWidth onClick={(e) => e.stopPropagation()}>
          <DialogTitle sx={{ pr: 6 }}>Communication history: {agency.name}
            <IconButton aria-label="Close" onClick={close} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
          </DialogTitle>
          <DialogContent dividers><Box sx={{ minHeight: 240 }}><AgencyTimeline agencyId={agency.id} /></Box></DialogContent>
        </Dialog>
      )}
    </Stack>
  );
}
