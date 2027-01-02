import { useState, type MouseEvent } from 'react';
import { DragDropContext, Draggable, Droppable, type DragStart, type DropResult } from 'react-beautiful-dnd';
import {
  Box, Button, Chip, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, ListItemIcon, ListItemText, Menu, MenuItem,
  Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AlternateEmailRoundedIcon from '@mui/icons-material/AlternateEmailRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import { api, errMsg } from '../../api/client';
import { usePageState } from '../../hooks/usePageState';
import StaffName from '../../components/StaffName';
import { confirmAction } from '../../components/confirm';
import { toast } from '../../components/toast';
import { FileRows, FileViewer, ItemCover, ItemFiles } from './ContentFiles';
import { BoxMoveAsk, BoxUploadDialog, DayBox, type BoxAsk } from './ContentDayBox';
import { boardEntries, boxMove, boxMoveWords, groupDragId, groupKeyOfDrag, type BoardGroup } from './boardGroups';
import {
  MIN_DELAY_REASON, SHORT_STATUS, STATUS_COLOR, anyLate, backToDraftWarning, baht, cardMedia, cardPeople, dropOutcome, lateWords, linkCount, longDay, needsLink, seeMoreRows, shortDay, whenShort,
  type ContentItem, type PersonRef, type Status,
} from './contentPlanner';

/** A row that scrolls sideways by finger, without a scroll bar under it. */
const SWIPE = { overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } } as const;
/** A button inside a card: it does its own thing, and does not open the item too. */
const own = (fn: (e: MouseEvent<HTMLElement>) => void) => (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); fn(e); };

/** One line on a card: what this item needs next, and whether that is late. */
function nextLine(it: ContentItem): { text: string; late: boolean } | null {
  switch (it.status) {
    case 'draft': return { text: it.copyDueOn ? `Copy due ${shortDay(it.copyDueOn)}` : 'Copy: no due day yet', late: it.late.copy };
    case 'copy_ready': return { text: it.designDueOn ? `Design due ${shortDay(it.designDueOn)}` : 'Design: no due day yet', late: it.late.design };
    // with no approver chosen, any manager decides it (owner, 2027-01-02)
    case 'design_ready': return { text: it.approver ? 'Ready to send for approval' : 'Ready to send: a manager approves it', late: it.late.publish };
    case 'waiting_approval': return { text: 'Waiting for the approver', late: it.late.publish };
    case 'changes_asked': return { text: 'Changes asked: see the note', late: it.late.copy || it.late.design || it.late.publish };
    case 'approved': return { text: it.publishDay ? 'Approved: ready to go out' : 'Approved: choose the day it goes out', late: it.late.publish };
    default: return null;
  }
}

export function Face({ p, title }: { p: PersonRef | null; title: string }) {
  if (!p) return null;
  return <StaffName dense name={p.name} userId={p.id} photoUrl={p.photoUrl} size={24} title={title} />;
}

/** The newest chat line or change on the item, who and when. */
function LatestUpdate({ u }: { u: NonNullable<ContentItem['update']> }) {
  return (
    <Box sx={{ mt: 0.75, px: 0.75, py: 0.5, borderRadius: 1.5, bgcolor: 'action.hover', display: 'flex', gap: 0.5, alignItems: 'flex-start' }}>
      <Box sx={{ color: 'text.secondary', display: 'flex', pt: 0.25 }}>
        {u.kind === 'chat' ? <ChatBubbleOutlineRoundedIcon sx={{ fontSize: 14 }} /> : <HistoryRoundedIcon sx={{ fontSize: 14 }} />}
      </Box>
      <Typography variant="caption" component="div" sx={{ flex: 1, minWidth: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
        {u.by && <StaffName inline bold name={u.by.name} userId={u.by.id} photoUrl={u.by.photoUrl} size={16} variant="caption" />}
        {u.by ? (u.kind === 'chat' ? ': ' : ' ') : ''}{u.text}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{whenShort(u.at)}</Typography>
    </Box>
  );
}

// an open position's places show the position, not the Marketing manager they are stored on (2027-01-02)
const PEOPLE = (it: ContentItem): [string, PersonRef | null][] => {
  const p = cardPeople(it);
  return [['Writes the copy', p.owner], ['Makes the design', p.designer ?? p.owner], ['Approves it', p.approver]];
};

/** The people tagged on a card (owner, 2026-12-31): their faces after the item's own people, three and "+n". */
function TaggedFaces({ people }: { people: PersonRef[] }) {
  if (!people.length) return null;
  const more = people.length - 3;
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} aria-label={`Tagged: ${people.map((p) => p.name).join(', ')}`}
      sx={{ pl: 0.5, ml: 0.25, borderLeft: 1, borderColor: 'divider' }}>
      <AlternateEmailRoundedIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
      {people.slice(0, 3).map((p) => <Face key={p.id} p={p} title="Tagged" />)}
      {more > 0 && <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>+{more}</Typography>}
    </Stack>
  );
}

/** What "Move to…" says under a column it may go to, when the drop asks something first. */
function asksLine(it: ContentItem, to: Status, asks: string | null, late = 0): string | null {
  // a late step asks why first (owner, 2026-12-31: "Required before it moves on"), as its button does
  const why = late > 0 ? `${lateWords(late)}: asks why` : null;
  if (asks === 'note') return why ? `${why}, and what needs to change` : 'Asks what needs to change';
  if (asks === 'url') return why ? `${why}, and the link to the post` : 'Asks for the link to the post';
  // back from a decision: what it undoes (to Draft or, owner 2027-01-02, to any stage of its making)
  if (asks === 'confirm') return to !== 'cancelled' ? `Asks first: ${it.status === 'approved' ? 'it needs approving again' : 'the approval request is taken back'}${why ? `; ${why}` : ''}` : 'Asks first';
  return why;
}

/** What is inside a card. "See more" opens the rest of it in place; pressing the card opens the item. */
function ItemCard({ it, channels, columns, onMoveTo, onView }: {
  it: ContentItem; channels: Map<string, string>; columns: Status[]; onMoveTo: (it: ContentItem, to: Status) => void;
  /** Opens the item's files full size, at this one (owner, 2026-12-31: every uploaded file shows on the card). */
  onView: (it: ContentItem, index: number) => void;
}) {
  const [more, setMore] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const next = nextLine(it);
  const late = anyLate(it);
  const people = cardPeople(it);
  const rows = more ? seeMoreRows(it, (c) => channels.get(c) ?? c) : [];
  const targets = columns.filter((s) => s !== it.status);
  return (
    <>
      <ItemCover it={it} onView={(i) => onView(it, i)} />
      <ItemFiles it={it} onView={(i) => onView(it, i)} />
      <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
        <Chip size="small" label={it.categoryName} variant={it.category ? 'filled' : 'outlined'}
          sx={{ height: 20, fontSize: 11, fontWeight: it.category ? 700 : 500, ...(it.category && it.categoryColor ? { bgcolor: it.categoryColor, color: it.categoryInk ?? '#fff' } : {}) }} />
        {it.approach !== 'organic' && <Chip size="small" variant="outlined" label={it.approachLabel} sx={{ height: 20, fontSize: 11 }} />}
        {it.planId && <Tooltip title="From a repeat plan"><RepeatRoundedIcon sx={{ fontSize: 16, color: 'text.secondary' }} /></Tooltip>}
        <Box sx={{ flex: 1 }} />
        {late && <Chip size="small" color="error" label="Late" sx={{ height: 20, fontSize: 11, fontWeight: 800 }} />}
      </Stack>
      <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{it.title}</Typography>
      {(it.project || it.channels.length > 0) && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
          {[it.project, it.channels.map((c) => channels.get(c) ?? c).join(' · ')].filter(Boolean).join(' · ')}
        </Typography>
      )}
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.75 }}>
        <EventRoundedIcon sx={{ fontSize: 15 }} color={it.late.publish && it.status !== 'published' ? 'error' : 'action'} />
        <Typography variant="caption" sx={{ fontWeight: 700 }} color={it.late.publish && it.status !== 'published' ? 'error' : 'text.primary'}>
          {it.publishDay ? `${longDay(it.publishDay)}${it.publishTime ? ` · ${it.publishTime}` : ''}` : 'No day to go out yet'}
        </Typography>
      </Stack>
      {next && <Typography variant="caption" display="block" sx={{ color: next.late ? 'error.main' : 'text.secondary', fontWeight: next.late ? 700 : 400 }}>{next.text}</Typography>}
      {/* keyed by when: a newer update is a new element, swapped whole, so a translating phone never runs the two together */}
      {it.update && <LatestUpdate key={it.update.at} u={it.update} />}
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 1 }}>
        <Face p={people.owner} title="Writes the copy" />
        {people.designer && people.designer.id !== people.owner?.id && <Face p={people.designer} title="Makes the design" />}
        <Face p={people.approver} title="Approves it" />
        <TaggedFaces people={it.tagged ?? []} />
        <Box sx={{ flex: 1 }} />
        {it.files > 0 && (
          <Tooltip title={`${it.files} photo${it.files === 1 ? '' : 's'} / file${it.files === 1 ? '' : 's'}`}>
            <Stack direction="row" alignItems="center" sx={{ color: 'text.secondary' }}><AttachFileRoundedIcon sx={{ fontSize: 15 }} /><Typography variant="caption">{it.files}</Typography></Stack>
          </Tooltip>
        )}
        {it.canvaUrl && <Tooltip title="Has a Canva design"><PaletteRoundedIcon sx={{ fontSize: 16, color: '#00C4CC' }} /></Tooltip>}
        {it.budget != null && <Typography variant="caption" sx={{ fontWeight: 800, color: 'secondary.main' }}>{baht(it.budget)}</Typography>}
      </Stack>

      <Collapse in={more} unmountOnExit>
        <Stack spacing={0.75} sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: 'divider' }} aria-label={`More about ${it.title}`}>
          {rows.map((r) => (
            <Box key={r.label}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block' }}>{r.label}</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: r.label === 'Copy' ? 8 : 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.text}</Typography>
            </Box>
          ))}
          <Stack spacing={0.5}>
            {PEOPLE(it).map(([label, p]) => (
              <Stack key={label} direction="row" alignItems="center" spacing={1}>
                <Typography variant="caption" color="text.secondary" sx={{ width: 104, flexShrink: 0, fontWeight: 700 }}>{label}</Typography>
                {p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} /> : <Typography variant="caption" color="text.secondary">Nobody chosen yet</Typography>}
              </Stack>
            ))}
            {(it.tagged ?? []).length > 0 && (
              <Stack direction="row" alignItems="flex-start" spacing={1}>
                <Typography variant="caption" color="text.secondary" sx={{ width: 104, flexShrink: 0, fontWeight: 700, pt: 0.25 }}>Tagged</Typography>
                <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                  {it.tagged.map((p) => <StaffName key={p.id} name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} />)}
                </Stack>
              </Stack>
            )}
          </Stack>
          <FileRows it={it} onView={(i) => onView(it, i)} />
          {it.canvaUrl && (
            <Button size="small" href={it.canvaUrl} target="_blank" rel="noopener noreferrer" onClick={own(() => undefined)} startIcon={<PaletteRoundedIcon sx={{ color: '#00C4CC' }} />}
              sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 700 }}>Open in Canva</Button>
          )}
        </Stack>
      </Collapse>

      <Stack direction="row" alignItems="center" sx={{ mt: 0.75, mx: -0.75, mb: -0.5 }}>
        <Button size="small" onClick={own(() => setMore(!more))} aria-expanded={more} endIcon={more ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
          sx={{ textTransform: 'none', fontWeight: 700, minHeight: 32 }}>{more ? 'See less' : 'See more'}</Button>
        <Box sx={{ flex: 1 }} />
        {targets.length > 0 && (
          <Button size="small" onClick={own((e) => setMenu(e.currentTarget))} startIcon={<SwapHorizRoundedIcon />}
            aria-haspopup="menu" aria-label={`Move ${it.title} to another column`} sx={{ textTransform: 'none', fontWeight: 700, minHeight: 32 }}>Move to…</Button>
        )}
      </Stack>
      {/* a portal: its clicks and keys still reach the card in React, so they stop here */}
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
        MenuListProps={{ dense: true, 'aria-label': `Move ${it.title} to` }}>
        {targets.map((s) => {
          const o = dropOutcome(it, s);
          const why = o && 'refused' in o ? o.refused : null;
          const asks = o && 'asks' in o ? o.asks : null;
          const late = o && 'late' in o ? o.late : 0;
          return (
            <MenuItem key={s} disabled={!!why} onClick={() => { setMenu(null); onMoveTo(it, s); }}
              sx={{ alignItems: 'flex-start', whiteSpace: 'normal', maxWidth: 320, '&.Mui-disabled': { opacity: 1 } }}>
              <ListItemIcon sx={{ minWidth: 22, mt: 0.9 }}><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: STATUS_COLOR[s], opacity: why ? 0.4 : 1 }} /></ListItemIcon>
              <ListItemText primary={SHORT_STATUS[s]} primaryTypographyProps={{ fontWeight: 700, color: why ? 'text.disabled' : 'text.primary' }}
                secondary={why ?? asksLine(it, s, asks, late)}
                secondaryTypographyProps={{ variant: 'caption', color: why ? 'text.secondary' : late > 0 ? 'error.main' : 'primary.main' }} />
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}

/** A drop that asks first: what needs to change, the link, and (a late step) why it is late. */
type Asking = { it: ContentItem; to: Status; kind: 'note' | 'url' | null; text: string; late: number; due: string | null; reason: string };

/**
 * The Board as a pipeline (owner, 2026-12-31: "similar to pipline that we can drag it to next step
 * and inside the box we can see the visual and updates see more option and data"). A card is dragged
 * to another column - held a moment first on a phone - or moved with its "Move to…" menu. Where it may
 * go, and why not, is the server's (`moves`): while a card is held, the columns it may go to are
 * outlined, and one it may not shows the reason; dropped there, it goes back with that reason.
 */
export function BoardView({ items, statuses, channels, onOpen, phone, onLocal, onSaved, onReload }: {
  items: ContentItem[]; statuses: Status[]; channels: Map<string, string>; onOpen: (id: string) => void; phone: boolean;
  /** Show the card where it was dropped (or back where it was) before the server answers. */
  onLocal: (it: ContentItem) => void;
  /** The item as the server has it after the move. */
  onSaved: (it: ContentItem) => void;
  /** Read every card again: files were added to a day box's cards. */
  onReload?: () => void;
}) {
  // the card held, or every card of the day box held (owner, 2027-01-02: one box per day and category)
  const [held, setHeld] = useState<ContentItem[] | null>(null);
  const [ask, setAsk] = useState<Asking | null>(null);
  const [boxAsk, setBoxAsk] = useState<BoxAsk | null>(null);
  const [uploadFor, setUploadFor] = useState<BoardGroup<ContentItem> | null>(null);
  // one viewer for the board, outside the cards: nothing pressed in it reaches a card or opens the item.
  // Opening it is a step: Back closes it (a phone's Back too), Forward opens it again. Only the item's id
  // and the file's place are kept; the item is looked up, so a viewer brought back shows today's files.
  const [filesOf, setFilesOf] = usePageState<{ id: string; at: number } | null>('content.files', null, { step: true });
  const viewed = filesOf ? items.find((i) => i.id === filesOf.id) ?? null : null;
  const jump = (s: Status) => document.getElementById(`content-col-${s}`)?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });

  const commit = async (it: ContentItem, to: Status, extra: { note?: string; url?: string; reason?: string }) => {
    onLocal({ ...it, status: to, statusLabel: SHORT_STATUS[to] });
    try {
      const r = await api.patch<ContentItem>(`/marketing-content/items/${it.id}/stage`, { to, ...extra });
      onSaved(r.data);
      toast.success(`Moved to ${SHORT_STATUS[r.data.status] ?? r.data.statusLabel}`);
    } catch (e) {
      onLocal(it); // back where it was: nothing moved
      toast.error(errMsg(e));
    }
  };

  const moveTo = async (it: ContentItem, to: Status) => {
    const o = dropOutcome(it, to);
    if (!o) return;
    if ('refused' in o) { toast.error(o.refused); return; }
    if (o.asks === 'confirm') {
      // a move back asks first when it undoes the approval or the request (owner, 2027-01-02: forward or back)
      const yes = to === 'cancelled'
        ? await confirmAction({ title: `Cancel “${it.title}”?`, message: 'It leaves the board and the reminders stop. It can be reopened later.', confirmLabel: 'Cancel item', destructive: true })
        : await confirmAction({
          title: `Back to ${SHORT_STATUS[to]}: “${it.title}”?`, message: backToDraftWarning(it.status) ?? `It goes back to ${SHORT_STATUS[to]}.`, confirmLabel: `Back to ${SHORT_STATUS[to]}`,
        });
      if (!yes) return;
      // back into its making, a step there may be late: its reason is asked, as on any move
      if (o.late > 0 && to !== 'cancelled') { setAsk({ it, to, kind: null, text: '', late: o.late, due: o.due, reason: '' }); return; }
      void commit(it, to, {});
      return;
    }
    const kind = o.asks === 'note' || o.asks === 'url' ? o.asks : null;
    if (kind || o.late > 0) { setAsk({ it, to, kind, text: '', late: o.late, due: o.due, reason: '' }); return; }
    void commit(it, to, {});
  };

  // ── a whole day box at once ──
  const commitBox = async (go: ContentItem[], to: Status, extra: { note?: string; reason?: string }, of: number, skipped: { why: string }[]) => {
    for (const it of go) onLocal({ ...it, status: to, statusLabel: SHORT_STATUS[to] });
    let moved = 0;
    let failed = 0;
    // one after another: the server checks each move as it checks one card's
    for (const it of go) {
      try {
        const r = await api.patch<ContentItem>(`/marketing-content/items/${it.id}/stage`, { to, ...extra });
        onSaved(r.data);
        moved += 1;
      } catch {
        onLocal(it);
        failed += 1;
      }
    }
    const words = boxMoveWords(moved, of, skipped, failed);
    if (failed || !moved) toast.error(words); else toast.success(words);
  };
  const moveBox = async (box: ContentItem[], to: Status) => {
    const m = boxMove(box, to);
    if (!m.go.length) { toast.error(m.skipped[0]?.why ?? 'They cannot go there'); return; }
    if (m.asks.confirm) {
      const yes = to === 'cancelled'
        ? await confirmAction({ title: `Cancel all ${m.go.length}?`, message: 'They leave the board and the reminders stop. Each can be reopened later.', confirmLabel: `Cancel ${m.go.length}`, destructive: true })
        : await confirmAction({ title: `Back to ${SHORT_STATUS[to]}: ${m.go.length} cards?`, message: backToDraftWarning(box[0].status) ?? `They go back to ${SHORT_STATUS[to]}.`, confirmLabel: `Back to ${SHORT_STATUS[to]}` });
      if (!yes) return;
    }
    if (m.asks.note || (m.asks.late > 0 && to !== 'cancelled')) {
      setBoxAsk({ items: m.go, to, note: m.asks.note, late: to === 'cancelled' ? 0 : m.asks.late, due: m.asks.due });
      return;
    }
    void commitBox(m.go, to, {}, box.length, m.skipped);
  };
  const boxOf = (key: string, status: string) => items.filter((i) => i.status === status && `${i.publishDay ?? 'none'}|${i.category}` === key);

  const start = (s: DragStart) => {
    const key = groupKeyOfDrag(s.draggableId);
    if (key) { setHeld(boxOf(key, s.source.droppableId)); return; }
    const it = items.find((i) => i.id === s.draggableId);
    setHeld(it ? [it] : null);
  };
  const drop = (r: DropResult) => {
    setHeld(null);
    if (!r.destination || r.destination.droppableId === r.source.droppableId) return;
    const key = groupKeyOfDrag(r.draggableId);
    if (key) { void moveBox(boxOf(key, r.source.droppableId), r.destination.droppableId as Status); return; }
    const it = items.find((i) => i.id === r.draggableId);
    if (!it || r.destination.droppableId === it.status) return;
    void moveTo(it, r.destination.droppableId as Status);
  };
  /** Whether what is held may go to column `s`, and why not: for a box, when at least one of its cards may. */
  const heldVerdict = (s: Status): { refused: string } | 'ok' | null => {
    if (!held?.length || held[0].status === s) return null;
    if (held.length === 1) {
      const o = dropOutcome(held[0], s);
      return !o ? null : 'refused' in o ? o : 'ok';
    }
    const m = boxMove(held, s);
    return m.go.length ? 'ok' : { refused: m.skipped[0]?.why ?? 'They cannot go there' };
  };

  return (
    <>
      {phone && statuses.length > 1 && (
        <Stack direction="row" spacing={0.75} sx={{ ...SWIPE, pb: 1, mb: 0.5 }} aria-label="Go to a column">
          {statuses.map((s) => {
            const n = items.filter((i) => i.status === s).length;
            return <Chip key={s} size="small" onClick={() => jump(s)} label={`${SHORT_STATUS[s]} ${n}`}
              sx={{ fontWeight: 700, flexShrink: 0, bgcolor: n ? STATUS_COLOR[s] : undefined, color: n ? '#fff' : undefined }} variant={n ? 'filled' : 'outlined'} />;
          })}
        </Stack>
      )}
      {statuses.length > 1 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          {phone ? 'Hold a card, then drag it to another column. Or tap Move to… on the card.' : 'Drag a card to another column, or use Move to… on the card.'}
        </Typography>
      )}
      <DragDropContext onDragStart={start} onDragEnd={drop}>
        {/* no snapping while a card is held: the board scrolls under it as it nears the edge */}
        <Box sx={{ display: 'flex', gap: 1.5, pb: 1.5, scrollSnapType: held ? 'none' : 'x mandatory', alignItems: 'flex-start', ...(phone ? SWIPE : { overflowX: 'auto' }) }}>
          {statuses.map((s) => {
            const list = items.filter((i) => i.status === s);
            const entries = boardEntries(list);
            const verdict = heldVerdict(s);
            const refused = verdict && verdict !== 'ok' ? verdict.refused : null;
            return (
              <Droppable key={s} droppableId={s}>
                {(dp, over) => (
                  // not a Paper: the theme's blur on one would hold the dragged card away from the finger
                  <Box id={`content-col-${s}`} component="section" aria-label={`${SHORT_STATUS[s]}: ${list.length}`}
                    sx={{
                      flex: phone ? '0 0 86%' : '0 0 272px', scrollSnapAlign: 'start', borderRadius: 2, p: 1, transition: 'background-color .15s, opacity .15s',
                      bgcolor: (t) => (over.isDraggingOver ? (refused ? alpha(t.palette.error.main, 0.1) : alpha(t.palette.primary.main, 0.12)) : t.palette.action.hover),
                      outline: held && verdict && !refused ? '2px dashed' : 'none', outlineColor: 'primary.light', outlineOffset: -2,
                      opacity: held && refused && !over.isDraggingOver ? 0.55 : 1,
                    }}>
                    <Stack direction="row" alignItems="center" spacing={0.75} sx={{ px: 0.5, mb: 1 }}>
                      <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: STATUS_COLOR[s] }} />
                      <Typography variant="subtitle2" sx={{ fontWeight: 800, flex: 1 }}>{SHORT_STATUS[s]}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{list.length}</Typography>
                    </Stack>
                    {over.isDraggingOver && refused && (
                      <Typography key={`why-${s}`} variant="caption" role="status" sx={{ display: 'block', px: 0.5, mb: 1, color: 'error.main', fontWeight: 700 }}>{refused}</Typography>
                    )}
                    <Box ref={dp.innerRef} {...dp.droppableProps} sx={{ minHeight: 72 }}>
                      {entries.map((e, idx) => (e.kind === 'group' ? (
                        <Draggable key={e.group.key} draggableId={groupDragId(e.group.key)} index={idx}>
                          {(dg, ds) => (
                            <Paper ref={dg.innerRef} {...dg.draggableProps} {...dg.dragHandleProps} variant="outlined" component="section"
                              aria-label={`${e.group.categoryName}, ${e.group.day ? shortDay(e.group.day) : 'no day'}: ${e.group.items.length} cards. Space picks the box up, arrows move it, space drops it.`}
                              sx={{
                                mb: 1, p: 1.25, borderRadius: 2, cursor: ds.isDragging ? 'grabbing' : 'grab', overflow: 'hidden',
                                borderLeft: 4, borderLeftColor: e.group.color ?? STATUS_COLOR[s], bgcolor: 'background.paper',
                                boxShadow: ds.isDragging ? 8 : undefined, transition: 'box-shadow .15s', '&:hover': { boxShadow: 3 }, '&:focus-visible': { outline: 2, outlineColor: 'primary.main' },
                              }}>
                              <DayBox group={e.group} columns={statuses} onOpen={onOpen} onMoveAll={(box, to) => void moveBox(box, to)} onUpload={setUploadFor} />
                            </Paper>
                          )}
                        </Draggable>
                      ) : ((it) => (
                        <Draggable key={it.id} draggableId={it.id} index={idx}>
                          {(dg, ds) => (
                            <Paper ref={dg.innerRef} {...dg.draggableProps} {...dg.dragHandleProps} variant="outlined"
                              aria-label={`${it.title}, ${it.statusLabel}. Enter opens it. Space picks it up, arrows move it, space drops it.`}
                              onClick={() => onOpen(it.id)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onOpen(it.id); } }}
                              sx={{
                                mb: 1, p: 1.25, borderRadius: 2, cursor: ds.isDragging ? 'grabbing' : 'pointer', overflow: 'hidden',
                                borderLeft: 4, borderLeftColor: STATUS_COLOR[it.status], bgcolor: 'background.paper',
                                boxShadow: ds.isDragging ? 8 : undefined, transition: 'box-shadow .15s', '&:hover': { boxShadow: 3 }, '&:focus-visible': { outline: 2, outlineColor: 'primary.main' },
                              }}>
                              <ItemCard it={it} channels={channels} columns={statuses} onMoveTo={(x, to) => void moveTo(x, to)} onView={(x, at) => setFilesOf({ id: x.id, at })} />
                            </Paper>
                          )}
                        </Draggable>
                      ))(e.item)))}
                      {dp.placeholder}
                      {!list.length && !over.isDraggingOver && <Typography variant="caption" color="text.disabled" sx={{ px: 0.5, py: 1, display: 'block' }}>Nothing here</Typography>}
                    </Box>
                  </Box>
                )}
              </Droppable>
            );
          })}
        </Box>
      </DragDropContext>

      {uploadFor && (
        <BoxUploadDialog group={uploadFor} phone={phone} onClose={() => setUploadFor(null)} onDone={() => onReload?.()} />
      )}
      {boxAsk && (
        <BoxMoveAsk ask={boxAsk} onClose={() => setBoxAsk(null)}
          onGo={(extra) => { const a = boxAsk; setBoxAsk(null); void commitBox(a.items, a.to, extra, a.items.length, []); }} />
      )}

      {/* the same order the card counts in, whatever order the files came in: the cover first */}
      {viewed && filesOf && cardMedia(viewed.attachments).order.length > 0 && (
        <FileViewer key={viewed.id} title={viewed.title} files={cardMedia(viewed.attachments).order} start={filesOf.at} onClose={() => setFilesOf(null)} />
      )}

      {ask && (() => {
        const reasonShort = ask.late > 0 && ask.reason.trim().length < MIN_DELAY_REASON;
        const textMissing = ask.kind === 'note' ? !ask.text.trim() : ask.kind === 'url' ? needsLink(ask.it.channels) && !ask.text.trim() : false;
        const verb = ask.kind === 'note' ? 'Ask for changes' : ask.kind === 'url' ? 'Mark published' : `Move to ${SHORT_STATUS[ask.to]}`;
        return (
          <Dialog open onClose={() => setAsk(null)} fullWidth maxWidth="xs" aria-labelledby="content-move-ask">
            <DialogTitle id="content-move-ask" sx={{ pb: 1 }}>{verb}</DialogTitle>
            <DialogContent>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{ask.it.title}</Typography>
              {ask.late > 0 && (
                <TextField autoFocus fullWidth size="small" multiline minRows={2} required sx={{ mb: ask.kind ? 1.5 : 0 }} inputProps={{ maxLength: 1000 }}
                  label={`Why is it late? (${lateWords(ask.late)}${ask.due ? `, due ${shortDay(ask.due)}` : ''})`}
                  helperText="Asked before a late step moves on. Kept with the step for the reports."
                  value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} />
              )}
              {ask.kind && (
                <TextField autoFocus={!ask.late} fullWidth size="small" multiline minRows={2} value={ask.text} onChange={(e) => setAsk({ ...ask, text: e.target.value })}
                  label={ask.kind === 'note' ? 'What needs to change?' : needsLink(ask.it.channels) ? 'Links to what was published' : 'Links (optional for print / offline)'}
                  placeholder={ask.kind === 'note' ? 'e.g. Bigger price, use the sea-view photo' : 'https://www.facebook.com/...\nhttps://www.instagram.com/...'}
                  helperText={ask.kind === 'url' ? `One per line: every post, story or page of this card${linkCount(ask.text) ? ` · ${linkCount(ask.text)} link${linkCount(ask.text) === 1 ? '' : 's'}` : ''}` : undefined} />
              )}
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
              <Button onClick={() => setAsk(null)} sx={{ textTransform: 'none' }}>Back</Button>
              <Button variant="contained" color={ask.kind === 'note' ? 'error' : 'primary'} sx={{ textTransform: 'none', fontWeight: 700 }}
                disabled={reasonShort || textMissing}
                onClick={() => {
                  const a = ask;
                  setAsk(null);
                  void commit(a.it, a.to, {
                    ...(a.kind === 'note' ? { note: a.text } : a.kind === 'url' ? { url: a.text.trim() } : {}),
                    ...(a.late > 0 ? { reason: a.reason.trim() } : {}),
                  });
                }}>
                {verb}
              </Button>
            </DialogActions>
          </Dialog>
        );
      })()}
    </>
  );
}
