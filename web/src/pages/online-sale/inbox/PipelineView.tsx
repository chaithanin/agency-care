import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, ButtonBase, Chip, IconButton, InputAdornment, MenuItem, Paper, Skeleton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { DragDropContext, Draggable, Droppable, type DropResult } from 'react-beautiful-dnd';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ViewColumnRoundedIcon from '@mui/icons-material/ViewColumnRounded';
import { api, errMsg } from '../../../api/client';
import LoadError from '../../../components/LoadError';
import StaffName from '../../../components/StaffName';
import { confirmAction } from '../../../components/confirm';
import { toast } from '../../../components/toast';
import { businessToday } from '../../../utils/today';
import { dayLabel, listTime, spaceParams, type Channel, type InboxSpace, type Pipeline } from '../../../utils/inbox';
import { useSeesOnlineSale } from '../../../auth/onlineSaleAccess';
import { usePageState } from '../../../hooks/usePageState';
import { ChannelIcon } from './ChannelAvatar';
import AddCardDialog from './AddCardDialog';
import PipelineTemplates from './PipelineTemplates';
import { useInboxRefresh } from './useInboxRefresh';

interface Card {
  id: string; stageId: string; stageAt: string; name: string; phone: string | null; email: string | null; customerId: string | null; chatId: string | null;
  channel: Channel | null; lastText: string | null; lastAt: string | null; seller: string | null; followUpOn: string | null;
}
interface Board { pipeline: Pipeline; more: boolean; cards: Card[] }

/**
 * Pipeline: the team's own board of conversations. People are put on it by hand and dragged from stage to
 * stage, or moved with the card's own menu on a phone or by keyboard. It changes no deal and no customer.
 *
 * The Agency Inbox (2026-12-10) shows the same templates with the cards of its own chats; the templates
 * are kept by Online Sale and managers, so an agency's seller is not offered to change them.
 */
export default function PipelineView({ space, onOpenChat }: { space: InboxSpace; onOpenChat: (id: string) => void }) {
  const [sp, setSp] = useSearchParams();
  const editsTemplates = useSeesOnlineSale();
  const agency = space === 'agency';
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = usePageState('inboxBoard.q', '');
  const [templates, setTemplates] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const dragging = useRef(false);
  const asked = useRef(0);
  const wanted = sp.get('board');
  const current = pipelines?.find((p) => p.id === wanted) ?? pipelines?.[0] ?? null;
  const id = current?.id ?? null;

  const loadPipelines = useCallback(() => api.get<Pipeline[]>('/online-sale/inbox/pipelines', { params: spaceParams(space) }).then((r) => { setPipelines(r.data); setError(''); }).catch((e) => setError(errMsg(e))), [space]);
  useEffect(() => { void loadPipelines(); }, [loadPipelines]);
  const load = useCallback(() => {
    if (!id) return;
    const mine = ++asked.current;
    api.get<Board>(`/online-sale/inbox/pipelines/${id}/cards`, { params: spaceParams(space) })
      // a card in somebody's hand is not moved under them
      .then((r) => { if (mine === asked.current && !dragging.current) { setBoard(r.data); setError(''); } })
      .catch((e) => { if (mine === asked.current) setError(errMsg(e)); });
  }, [id, space]);
  useEffect(() => { setBoard(null); load(); }, [load]);
  useInboxRefresh(load);

  const choose = (p: string) => { const n = new URLSearchParams(sp); n.set('board', p); setSp(n, { replace: true }); };
  const move = async (card: Card, stageId: string) => {
    if (card.stageId === stageId) return;
    asked.current += 1;
    setBoard((b) => b && { ...b, cards: [{ ...card, stageId, stageAt: new Date().toISOString() }, ...b.cards.filter((c) => c.id !== card.id)] });
    try { await api.patch(`/online-sale/inbox/cards/${card.id}`, { stageId }); } catch (e) { toast.error(errMsg(e)); }
    load();
  };
  const drop = (r: DropResult) => {
    dragging.current = false;
    const card = board?.cards.find((c) => c.id === r.draggableId);
    if (card && r.destination && r.destination.droppableId !== card.stageId) void move(card, r.destination.droppableId);
    else load(); // what came in while the card was held
  };
  const takeOff = async (card: Card) => {
    if (!(await confirmAction({ title: `Take ${card.name} off this board?`, message: 'The customer and their chat stay as they are.', confirmLabel: 'Take off', destructive: true }))) return;
    try { await api.delete(`/online-sale/inbox/cards/${card.id}`); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  const s = search.trim().toLowerCase();
  const cards = useMemo(() => (board?.cards ?? []).filter((c) => !s || [c.name, c.phone, c.email, c.seller].some((v) => v?.toLowerCase().includes(s))), [board, s]);
  const stages = board?.pipeline.stages ?? [];

  return (
    <Box>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={1.5}>
        <TextField select size="small" label="Template" value={id ?? ''} onChange={(e) => choose(e.target.value)} sx={{ minWidth: 190 }} disabled={!pipelines}>
          {(pipelines ?? []).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={agency ? 'Search a chat' : 'Search a customer'} inputProps={{ 'aria-label': agency ? 'Search a chat on this board' : 'Search a customer on this board' }} sx={{ flex: '1 1 200px', maxWidth: 360 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
        <Box sx={{ flex: 1 }} />
        {editsTemplates && <Button variant="outlined" startIcon={<ViewColumnRoundedIcon />} disabled={!pipelines} onClick={() => void loadPipelines().then(() => setTemplates(true))}>Templates</Button>}
        <Button variant="contained" startIcon={<AddRoundedIcon />} disabled={!board} onClick={() => setAdding(stages[0]?.id ?? '')}>{agency ? 'Add Chat' : 'Add Customer'}</Button>
      </Stack>
      {error && <LoadError what="the board" error={error} onRetry={() => { void loadPipelines(); load(); }} />}
      {board?.more && <Alert severity="info" sx={{ mb: 1.5 }}>Only the 1,000 people moved most recently are shown.</Alert>}
      {board && !!s && <Typography variant="body2" color="text.secondary" mb={1} role="status">{cards.length === 1 ? '1 person' : `${cards.length} people`} found</Typography>}
      {!board && !error && <Stack direction="row" gap={1.5}>{[1, 2, 3, 4].map((i) => <Skeleton key={i} variant="rounded" width={280} height={360} />)}</Stack>}
      {board && (
        <DragDropContext onBeforeCapture={() => { dragging.current = true; }} onDragEnd={drop}>
          <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1.5, alignItems: 'flex-start' }}>
            {stages.map((stage) => {
              const here = cards.filter((c) => c.stageId === stage.id);
              return (
                <Droppable key={stage.id} droppableId={stage.id}>
                  {(drop$, over) => (
                    // not a Paper: the theme's blur on one would hold the dragged card away from the pointer
                    <Box component="section" aria-label={stage.name} sx={{ flex: '1 0 260px', maxWidth: 340, minWidth: 0, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: over.isDraggingOver ? 'action.selected' : 'action.hover' }}>
                      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
                        <Typography component="h2" fontWeight={800} fontSize={15} sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{stage.name}</Typography>
                        <Typography variant="body2" color="text.secondary" fontWeight={700}>{here.length}</Typography>
                        <Tooltip title={`Add ${agency ? 'a chat' : 'a customer'} to ${stage.name}`}><IconButton size="small" aria-label={`Add ${agency ? 'a chat' : 'a customer'} to ${stage.name}`} onClick={() => setAdding(stage.id)}><AddRoundedIcon fontSize="small" /></IconButton></Tooltip>
                      </Stack>
                      <Box ref={drop$.innerRef} {...drop$.droppableProps} sx={{ p: 1, minHeight: 120 }}>
                        {here.map((c, i) => (
                          <Draggable key={c.id} draggableId={c.id} index={i}>
                            {(drag, held) => (
                              <Paper ref={drag.innerRef} {...drag.draggableProps} {...drag.dragHandleProps} variant="outlined" aria-label={`${c.name}. Press space to pick up, arrows to move, space to drop`}
                                sx={{ mb: 1, p: 1.25, boxShadow: held.isDragging ? 4 : 0, cursor: 'grab' }}>
                                <BoardPerson card={c} stages={stages} onOpenChat={onOpenChat} onMove={move} onTakeOff={takeOff} />
                              </Paper>
                            )}
                          </Draggable>
                        ))}
                        {drop$.placeholder}
                        {!here.length && !over.isDraggingOver && <Typography variant="body2" color="text.secondary" textAlign="center" py={3}>{s ? 'Nobody matches' : 'Nobody here yet'}</Typography>}
                      </Box>
                    </Box>
                  )}
                </Droppable>
              );
            })}
          </Box>
        </DragDropContext>
      )}
      {templates && pipelines && editsTemplates && <PipelineTemplates pipelines={pipelines} startId={id} onClose={() => setTemplates(false)} onChanged={async (pick) => { await loadPipelines(); if (pick) choose(pick); load(); }} />}
      {adding !== null && board && <AddCardDialog space={space} pipeline={board.pipeline} stageId={adding} onClose={() => setAdding(null)} onAdded={load} />}
    </Box>
  );
}

function BoardPerson({ card: c, stages, onOpenChat, onMove, onTakeOff }: {
  card: Card; stages: { id: string; name: string }[]; onOpenChat: (id: string) => void; onMove: (c: Card, stageId: string) => void; onTakeOff: (c: Card) => void;
}) {
  const late = !!c.followUpOn && c.followUpOn < businessToday();
  return (
    <>
      <Stack direction="row" alignItems="flex-start" gap={0.75}>
        {c.channel && <Box pt={0.25}><ChannelIcon channel={c.channel} /></Box>}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={700} sx={{ overflowWrap: 'anywhere', lineHeight: 1.3 }}>{c.name}</Typography>
          {(c.phone || c.email) && <Typography variant="body2" color="text.secondary" noWrap>{c.phone ?? c.email}</Typography>}
        </Box>
        <Tooltip title="Take off this board"><IconButton size="small" aria-label={`Take ${c.name} off this board`} onClick={() => onTakeOff(c)} sx={{ mt: -0.5, mr: -0.5 }}><CloseRoundedIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
      </Stack>
      {c.lastText && (
        <Typography variant="body2" color="text.secondary" mt={0.5} sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
          {c.lastAt ? `${listTime(c.lastAt)}: ` : ''}{c.lastText}
        </Typography>
      )}
      <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap" mt={1}>
        {c.seller ? <StaffName name={c.seller} size={26} /> : <Typography variant="body2" color="text.secondary">Nobody assigned</Typography>}
        {c.followUpOn && <Chip size="small" variant="outlined" color={late ? 'error' : 'default'} icon={<EventRoundedIcon />} label={dayLabel(c.followUpOn, { day: 'numeric', month: 'short' })} aria-label={`Follow up ${dayLabel(c.followUpOn)}`} sx={{ height: 22 }} />}
      </Stack>
      <Stack direction="row" alignItems="center" gap={1} mt={1}>
        <TextField select size="small" variant="standard" value={c.stageId} onChange={(e) => onMove(c, e.target.value)} inputProps={{ 'aria-label': `Move ${c.name} to` }} InputProps={{ disableUnderline: true }} SelectProps={{ native: true }} // the browser's own: a space on it opens it and does not pick up the card
          sx={{ flex: 1, minWidth: 0, '& .MuiNativeSelect-select': { fontSize: 13, color: 'text.secondary', py: 0.25 } }}>
          {!stages.some((x) => x.id === c.stageId) && <option value={c.stageId} disabled>Removed stage</option>}
          {stages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </TextField>
        {c.chatId ? <ButtonBase onClick={() => onOpenChat(c.chatId!)} aria-label={`Open the chat with ${c.name}`} sx={{ color: 'primary.main', fontSize: 13, fontWeight: 700, px: 0.5, py: 0.25, borderRadius: 1 }}>Open chat</ButtonBase>
          : c.customerId && <ButtonBase component={RouterLink} to={`/customers/${c.customerId}`} sx={{ color: 'primary.main', fontSize: 13, fontWeight: 700, px: 0.5, py: 0.25, borderRadius: 1 }}>Open customer</ButtonBase>}
      </Stack>
    </>
  );
}
