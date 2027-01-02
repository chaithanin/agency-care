import { useMemo, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import {
  Box, Button, ButtonBase, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress,
  ListItemIcon, ListItemText, Menu, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import ErrorRoundedIcon from '@mui/icons-material/ErrorRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import { CoverThumb } from './ContentFiles';
import { boxMove, matchFiles, takesFiles, type BoardGroup } from './boardGroups';
import { MIN_DELAY_REASON, SHORT_STATUS, STATUS_COLOR, anyLate, lateWords, longDay, shortDay, type ContentItem, type Status } from './contentPlanner';

/** A button inside the box: it does its own thing, and does not start a drag or open anything else. */
const own = (fn: (e: MouseEvent<HTMLElement>) => void) => (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); fn(e); };

/** The Attachments box's limit (components/Attachments.tsx), so a file refused there is refused here first. */
const MAX_MB = 20;

/**
 * One category's cards of one day, as one box (owner, 2027-01-02: "All story in box per day"): the
 * day, the category, one line per project with its cover and files, and "Upload for all" and
 * "Move all to…" for the whole box. A line opens that project's card.
 */
export function DayBox({ group, columns, onOpen, onMoveAll, onUpload }: {
  group: BoardGroup<ContentItem>; columns: Status[];
  onOpen: (id: string) => void;
  onMoveAll: (items: ContentItem[], to: Status) => void;
  onUpload: (group: BoardGroup<ContentItem>) => void;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const items = group.items;
  const status = items[0]?.status;
  const withFiles = items.filter((i) => i.files > 0).length;
  const late = items.filter(anyLate).length;
  const targets = columns.filter((s) => s !== status);
  const canUpload = items.some(takesFiles);
  return (
    <>
      <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 0.75 }}>
        <Chip size="small" label={group.categoryName}
          sx={{ height: 22, fontSize: 12, fontWeight: 800, ...(group.color ? { bgcolor: group.color, color: group.ink ?? '#fff' } : {}) }} />
        <Box sx={{ flex: 1 }} />
        {late > 0 && <Chip size="small" color="error" label={`${late} late`} sx={{ height: 20, fontSize: 11, fontWeight: 800 }} />}
        <Typography variant="caption" sx={{ fontWeight: 800 }} color="text.secondary">{items.length}</Typography>
      </Stack>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <EventRoundedIcon sx={{ fontSize: 16 }} color="action" />
        <Typography variant="body2" sx={{ fontWeight: 800 }}>
          {group.day ? longDay(group.day) : 'No day to go out yet'}{group.time ? ` · ${group.time}` : ''}
        </Typography>
      </Stack>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 0.5, mb: 1 }}>
        <LinearProgress variant="determinate" value={items.length ? (withFiles / items.length) * 100 : 0} aria-hidden
          sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: 'action.hover', '& .MuiLinearProgress-bar': { bgcolor: withFiles === items.length ? 'success.main' : 'primary.main' } }} />
        <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{withFiles} of {items.length} have files</Typography>
      </Stack>

      <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />} sx={{ borderRadius: 1.5, bgcolor: 'action.hover', overflow: 'hidden' }}
        aria-label={`${group.categoryName}, ${group.day ? shortDay(group.day) : 'no day'}: ${items.length} cards`}>
        {items.map((it) => (
          <ButtonBase key={it.id} onClick={own(() => onOpen(it.id))} aria-label={`Open ${it.title}`}
            sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.75, minHeight: 44, justifyContent: 'flex-start', textAlign: 'left', '&:hover': { bgcolor: 'action.selected' } }}>
            <CoverThumb it={it} size={32} />
            {!it.attachments?.length && !it.canvaUrl && (
              <Box sx={{ width: 32, height: 32, borderRadius: '6px', flexShrink: 0, border: 1, borderStyle: 'dashed', borderColor: 'divider' }} aria-hidden />
            )}
            <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 700, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{it.project || it.title}</Typography>
            {anyLate(it) && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'error.main', flexShrink: 0 }} aria-label="Late" />}
            {it.files > 0
              ? <Stack direction="row" alignItems="center" sx={{ color: 'success.main', flexShrink: 0 }}><CheckCircleRoundedIcon sx={{ fontSize: 16 }} /><Typography variant="caption" sx={{ fontWeight: 700, ml: 0.25 }}>{it.files}</Typography></Stack>
              : <Typography variant="caption" color="text.disabled" sx={{ flexShrink: 0 }}>No file</Typography>}
          </ButtonBase>
        ))}
      </Stack>

      <Stack direction="row" alignItems="center" sx={{ mt: 0.75, mx: -0.75, mb: -0.5 }}>
        {canUpload && (
          <Button size="small" onClick={own(() => onUpload(group))} startIcon={<CloudUploadRoundedIcon />}
            sx={{ textTransform: 'none', fontWeight: 700, minHeight: 32 }}>Upload for all</Button>
        )}
        <Box sx={{ flex: 1 }} />
        {targets.length > 0 && (
          <Button size="small" onClick={own((e) => setMenu(e.currentTarget))} startIcon={<SwapHorizRoundedIcon />} aria-haspopup="menu"
            aria-label={`Move all ${items.length} to another column`} sx={{ textTransform: 'none', fontWeight: 700, minHeight: 32 }}>Move all to…</Button>
        )}
      </Stack>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
        MenuListProps={{ dense: true, 'aria-label': `Move all ${items.length} to` }}>
        {targets.map((s) => {
          const m = boxMove(items, s);
          const none = m.go.length === 0;
          const why = none ? m.skipped[0]?.why ?? 'They cannot go there' : null;
          return (
            <MenuItem key={s} disabled={none} onClick={() => { setMenu(null); onMoveAll(items, s); }}
              sx={{ alignItems: 'flex-start', whiteSpace: 'normal', maxWidth: 320, '&.Mui-disabled': { opacity: 1 } }}>
              <ListItemIcon sx={{ minWidth: 22, mt: 0.9 }}><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: STATUS_COLOR[s], opacity: none ? 0.4 : 1 }} /></ListItemIcon>
              <ListItemText primary={SHORT_STATUS[s]} primaryTypographyProps={{ fontWeight: 700, color: none ? 'text.disabled' : 'text.primary' }}
                secondary={why ?? (m.skipped.length ? `${m.go.length} of ${items.length} can go` : `All ${items.length}`)}
                secondaryTypographyProps={{ variant: 'caption', color: none ? 'text.secondary' : 'primary.main' }} />
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}

/** What a box move asks once, for all its cards: a note for "Ask for changes", the reason a late step is late. */
export interface BoxAsk { items: ContentItem[]; to: Status; note: boolean; late: number; due: string | null }

export function BoxMoveAsk({ ask, onClose, onGo }: { ask: BoxAsk; onClose: () => void; onGo: (extra: { note?: string; reason?: string }) => void }) {
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const verb = ask.note ? `Ask for changes on ${ask.items.length}` : `Move ${ask.items.length} to ${SHORT_STATUS[ask.to]}`;
  const short = ask.late > 0 && reason.trim().length < MIN_DELAY_REASON;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="content-box-ask">
      <DialogTitle id="content-box-ask" sx={{ pb: 1 }}>{verb}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Said once, kept on every card.</Typography>
        {ask.late > 0 && (
          <TextField autoFocus fullWidth size="small" multiline minRows={2} required sx={{ mb: ask.note ? 1.5 : 0 }} inputProps={{ maxLength: 1000 }}
            label={`Why are they late? (up to ${lateWords(ask.late)}${ask.due ? `, due ${shortDay(ask.due)}` : ''})`}
            helperText="Asked before a late step moves on. Kept with the step for the reports." value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
        {ask.note && (
          <TextField autoFocus={!ask.late} fullWidth size="small" multiline minRows={2} label="What needs to change?" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Bigger price, use the sea-view photo" />
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Back</Button>
        <Button variant="contained" color={ask.note ? 'error' : 'primary'} sx={{ textTransform: 'none', fontWeight: 700 }} disabled={short || (ask.note && !note.trim())}
          onClick={() => onGo({ ...(ask.note ? { note: note.trim() } : {}), ...(ask.late > 0 ? { reason: reason.trim() } : {}) })}>
          {verb}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

type FilePick = { key: number; file: File; itemId: string | null; state: 'waiting' | 'sending' | 'done' | 'failed'; error?: string };

/**
 * Every project's files of one box in one go (owner, 2027-01-02: "you can upload in 1 time all of
 * them for all projects"). Pick them all at once: each file goes to the project its name says
 * ("Lumina story.jpg"), and the person chooses the project of any it could not tell. Or add files to
 * one project's line. They are sent one after another, each to its own card.
 */
export function BoxUploadDialog({ group, phone, onClose, onDone }: {
  group: BoardGroup<ContentItem>; phone: boolean; onClose: () => void;
  /** Files were added: the board should read the cards again. */
  onDone: () => void;
}) {
  const cards = useMemo(() => group.items.filter(takesFiles), [group]);
  const [picks, setPicks] = useState<FilePick[]>([]);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const allInput = useRef<HTMLInputElement | null>(null);
  const oneInput = useRef<HTMLInputElement | null>(null);
  const [oneFor, setOneFor] = useState<string | null>(null);

  const add = (files: File[], forId: string | null) => {
    const big = files.filter((f) => f.size > MAX_MB * 1024 * 1024);
    if (big.length) toast.error(`Each file must be under ${MAX_MB} MB: ${big.map((f) => f.name).join(', ')}`);
    const ok = files.filter((f) => f.size <= MAX_MB * 1024 * 1024);
    const to = forId ? ok.map(() => forId) : matchFiles(ok.map((f) => f.name), cards);
    setPicks((p) => [...p, ...ok.map((file, i) => ({ key: ++seq.current, file, itemId: to[i], state: 'waiting' as const }))]);
  };
  const chosen = (e: ChangeEvent<HTMLInputElement>, forId: string | null) => {
    add(Array.from(e.target.files ?? []), forId);
    e.target.value = '';
  };
  const setPick = (key: number, patch: Partial<FilePick>) => setPicks((p) => p.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const drop = (key: number) => setPicks((p) => p.filter((x) => x.key !== key));

  const ready = picks.filter((p) => p.itemId && p.state !== 'done');
  const unmatched = picks.filter((p) => !p.itemId);
  const sent = picks.filter((p) => p.state === 'done').length;

  const send = async () => {
    setBusy(true);
    let done = 0;
    let failed = 0;
    for (const p of ready) {
      setPick(p.key, { state: 'sending', error: undefined });
      try {
        const fd = new FormData();
        fd.append('file', p.file);
        await api.post(`/attachments/marketing_content/${p.itemId}`, fd);
        setPick(p.key, { state: 'done' });
        done += 1;
      } catch (e) {
        setPick(p.key, { state: 'failed', error: errMsg(e) });
        failed += 1;
      }
    }
    setBusy(false);
    if (done) onDone();
    const projects = new Set(ready.map((p) => p.itemId)).size;
    if (!failed) {
      toast.success(`${done} file${done === 1 ? '' : 's'} added to ${projects} card${projects === 1 ? '' : 's'}`);
      if (!unmatched.length) onClose();
    } else toast.error(`${done} added, ${failed} could not be sent - they are still listed`);
  };

  const icon = (p: FilePick) => (p.state === 'sending' ? <CircularProgress size={14} />
    : p.state === 'done' ? <CheckCircleRoundedIcon sx={{ fontSize: 16, color: 'success.main' }} />
      : p.state === 'failed' ? <Tooltip title={p.error ?? 'Not sent'}><ErrorRoundedIcon sx={{ fontSize: 16, color: 'error.main' }} /></Tooltip>
        : <AttachFileRoundedIcon sx={{ fontSize: 15 }} />);

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={phone} aria-labelledby="content-box-upload">
      <DialogTitle id="content-box-upload" sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 18 }}>Upload for all projects</Typography>
          <Typography variant="body2" color="text.secondary">{group.categoryName} · {group.day ? longDay(group.day) : 'No day yet'} · {cards.length} card{cards.length === 1 ? '' : 's'}</Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} disabled={busy}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <input ref={allInput} type="file" multiple hidden accept="image/*,video/*,application/pdf" onChange={(e) => chosen(e, null)} />
        <input ref={oneInput} type="file" multiple hidden accept="image/*,video/*,application/pdf" onChange={(e) => { chosen(e, oneFor); setOneFor(null); }} />
        <Button fullWidth variant="outlined" size="large" startIcon={<CloudUploadRoundedIcon />} disabled={busy} onClick={() => allInput.current?.click()}
          sx={{ textTransform: 'none', fontWeight: 800, py: 1.5, borderStyle: 'dashed', borderWidth: 2, '&:hover': { borderWidth: 2, borderStyle: 'dashed' } }}>
          Choose every project's files at once
        </Button>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75, mb: 2 }}>
          Each file goes to the project its name says, e.g. “Lumina story.jpg”. Choose the project for any it cannot tell, or use + on a project.
        </Typography>

        {unmatched.length > 0 && (
          <Box sx={{ mb: 2, p: 1.25, borderRadius: 1.5, bgcolor: 'warning.light', color: 'warning.contrastText' }}>
            <Typography variant="body2" sx={{ fontWeight: 800, mb: 1 }}>Which project is each of these for?</Typography>
            <Stack spacing={1}>
              {unmatched.map((p) => (
                <Stack key={p.key} direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{p.file.name}</Typography>
                  <TextField select size="small" label="Project" value="" onChange={(e) => setPick(p.key, { itemId: e.target.value })} sx={{ minWidth: 170, bgcolor: 'background.paper', borderRadius: 1 }}>
                    {cards.map((c) => <MenuItem key={c.id} value={c.id}>{c.project || c.title}</MenuItem>)}
                  </TextField>
                  <IconButton size="small" aria-label={`Leave out ${p.file.name}`} onClick={() => drop(p.key)}><CloseRoundedIcon fontSize="small" /></IconButton>
                </Stack>
              ))}
            </Stack>
          </Box>
        )}

        <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}>
          {cards.map((c) => {
            const mine = picks.filter((p) => p.itemId === c.id);
            return (
              <Box key={c.id} sx={{ px: 1.25, py: 1 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <CoverThumb it={c} size={36} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 800, overflowWrap: 'anywhere' }}>{c.project || c.title}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {c.files ? `${c.files} file${c.files === 1 ? '' : 's'} on the card` : 'No file yet'} · {SHORT_STATUS[c.status]}
                    </Typography>
                  </Box>
                  <Tooltip title={`Add files to ${c.project || c.title}`}>
                    <span><IconButton disabled={busy} aria-label={`Add files to ${c.project || c.title}`} onClick={() => { setOneFor(c.id); oneInput.current?.click(); }}>
                      <AddPhotoAlternateRoundedIcon />
                    </IconButton></span>
                  </Tooltip>
                </Stack>
                {mine.length > 0 && (
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.75, pl: 5.5 }}>
                    {mine.map((p) => (
                      <Chip key={p.key} size="small" icon={icon(p)} label={p.file.name} variant={p.state === 'done' ? 'filled' : 'outlined'}
                        color={p.state === 'failed' ? 'error' : p.state === 'done' ? 'success' : 'default'}
                        onDelete={p.state === 'waiting' || p.state === 'failed' ? () => drop(p.key) : undefined}
                        sx={{ maxWidth: '100%', '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' } }} />
                    ))}
                  </Stack>
                )}
              </Box>
            );
          })}
          {!cards.length && <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>These cards are published or cancelled: their files no longer change.</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        {sent > 0 && <Typography variant="caption" color="success.main" sx={{ flex: 1, fontWeight: 700 }}>{sent} sent</Typography>}
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>{sent ? 'Done' : 'Cancel'}</Button>
        <Button variant="contained" disabled={busy || !ready.length} onClick={() => void send()} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <CloudUploadRoundedIcon />}
          sx={{ textTransform: 'none', fontWeight: 800 }}>
          {busy ? 'Uploading…' : `Upload ${ready.length} file${ready.length === 1 ? '' : 's'}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
