import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert, Box, Button, ButtonBase, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton,
  InputAdornment, MenuItem, Paper, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import BrushRoundedIcon from '@mui/icons-material/BrushRounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import { api, errMsg } from '../../api/client';
import Attachments from '../../components/Attachments';
import ContentGallery from './ContentGallery';
import { Picture } from './ContentFiles';
import RecordChat from '../../components/RecordChat';
import StaffName from '../../components/StaffName';
import { confirmAction } from '../../components/confirm';
import { toast } from '../../components/toast';
import {
  ACTION_LABEL, GUIDE_HINT, MAX_ESTIMATE_HOURS, STATUS_COLOR, STEPS, backToDraftWarning, baht, cardMedia, categoryLook, hoursOfMinutes, linkCount, linksOf, longDay,
  heldPlaces, minutesOfHours, needsLink, openName, shortDay, stepIndex,
  type Action, type ContentItem, type PersonRef, type PlannerMeta, type PlannerPerson,
} from './contentPlanner';
import MarketingChatBar from '../../components/marketing-chat/MarketingChatBar';
import { pickFill } from '../../components/marketing-chat/MarketingChatPanel';
import type { FillHandler } from '../../components/marketing-chat/marketingChat';

/** The form: what can be typed into an item. Dates as the inputs hold them (Bangkok wall clock). */
export interface Form {
  title: string; category: string; approach: string; channels: string[]; project: string;
  /** its type of work (owner, 2026-12-31); '' = not chosen yet */
  section: string;
  publishAt: string; copyDueOn: string; designDueOn: string;
  ownerId: string; designerId: string; approverId: string;
  /** The people tagged on it, saved with the item (owner, 2026-12-31). */
  taggedIds: string[];
  copyText: string; hashtags: string; visualGuide: string; canvaUrl: string;
  budget: string; budgetNote: string; marketingBudgetId: string;
  /** How long its work takes, in hours as typed ("1.5"); sent in minutes (owner, 2026-12-31). */
  estimateHours: string;
}

export const formOf = (it: ContentItem | null, meId: string, seed?: Partial<Form>): Form => ({
  title: it?.title ?? '', category: it?.category ?? '', approach: it?.approach ?? 'organic', channels: it?.channels ?? [],
  project: it?.project ?? '', section: it?.section ?? '', publishAt: it?.publishDay && it.publishTime ? `${it.publishDay}T${it.publishTime}` : '',
  copyDueOn: it?.copyDueOn ?? '', designDueOn: it?.designDueOn ?? '',
  ownerId: it?.owner?.id ?? meId, designerId: it?.designer?.id ?? '', approverId: it?.approver?.id ?? '',
  taggedIds: (it?.tagged ?? []).map((p) => p.id),
  copyText: it?.copyText ?? '', hashtags: it?.hashtags ?? '', visualGuide: it?.visualGuide ?? '', canvaUrl: it?.canvaUrl ?? '',
  budget: it?.budget == null ? '' : String(it.budget), budgetNote: it?.budgetNote ?? '', marketingBudgetId: it?.marketingBudgetId ?? '',
  estimateHours: hoursOfMinutes(it?.estimateMinutes),
  ...seed,
});

const CONTENT: (keyof Form)[] = ['copyText', 'hashtags', 'visualGuide', 'canvaUrl'];

/**
 * Has anything been typed? A draft saves with any one thing in it (owner, 2026-12-31), the same rule
 * as the server's cleanItem: the writer and the approach are filled in for everyone, so they do not count.
 */
export const typedAnything = (x: Form) => !!(
  x.title.trim() || x.category || x.section || x.channels.length || x.project.trim() || x.publishAt || x.copyDueOn || x.designDueOn
  || x.designerId || x.approverId || x.taggedIds.length || x.copyText.trim() || x.hashtags.trim() || x.visualGuide.trim() || x.canvaUrl.trim()
  || x.budget.trim() || x.budgetNote.trim() || x.marketingBudgetId || x.estimateHours.trim()
);

/**
 * Every link of a published card (owner, 2027-01-01: "Stories – project pages · 11" has eleven), one
 * line each; a long list shows its first few until "Show all" is pressed.
 */
function PublishedLinks({ links }: { links: string[] }) {
  const [all, setAll] = useState(links.length <= 5);
  const shown = all ? links : links.slice(0, 4);
  return (
    <Box sx={{ mt: 0.5, minWidth: 0 }}>
      <Box component="ol" sx={{ m: 0, pl: 2.5 }}>
        {shown.map((l) => (
          <Box component="li" key={l} sx={{ fontSize: 13, lineHeight: 1.6, minWidth: 0 }}>
            <Box component="a" href={l} target="_blank" rel="noopener noreferrer"
              sx={{ color: 'inherit', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.replace(/^https:\/\/(www\.)?/, '')}</Box>
          </Box>
        ))}
      </Box>
      {!all && <Button size="small" color="inherit" onClick={() => setAll(true)} sx={{ textTransform: 'none', fontWeight: 700, px: 0.5, mt: 0.25 }}>Show all {links.length} links</Button>}
    </Box>
  );
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <Box sx={{ mt: 2 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 0.75 }}>
        <Typography variant="overline" sx={{ fontWeight: 800, letterSpacing: 0.8, color: 'text.secondary', flex: 1, lineHeight: 1.6 }}>{title}</Typography>
        {right}
      </Stack>
      {children}
    </Box>
  );
}

/** Two fields a row on a phone, four on a wider screen: the window asks less scrolling (owner, 2027-01-02: "Saving space"). */
const FIELDS = { display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' } } as const;
const WIDE = { gridColumn: 'span 2' } as const;
const ROW = { gridColumn: '1 / -1' } as const;

/** Takes the person to a field below, and opens its date picker where the browser has one. */
function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (el instanceof HTMLInputElement && !el.disabled) {
    el.focus({ preventScroll: true });
    try { (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* the browser said no: the field is in view and focused */ }
  }
}

/**
 * The top of an item (owner, 2027-01-02: "more easy view or professional, easy date of creativity
 * plan. With the photo of the front. Saving space and big wording"): its cover photo, its category
 * and project, and the plan's dates - copy, design, goes out - in big words, a late one in red. A
 * date takes the person to its field; the photo to the files.
 */
function PlanGlance({ item, f, meta, has }: { item: ContentItem | null; f: Form; meta: PlannerMeta; has: (k: string) => boolean }) {
  const cats = useMemo(() => new Map(meta.categories.map((c) => [c.code, c])), [meta.categories]);
  const look = f.category ? categoryLook(cats, f.category, item?.category === f.category ? { color: item.categoryColor, ink: item.categoryInk } : undefined) : null;
  const cover = item ? cardMedia(item.attachments).cover : null;
  const first = (id: string | null | undefined) => meta.people.find((p) => p.id === id)?.name.split(' ')[0] ?? null;
  // a place an open position holds shows the position, not the Marketing manager it is stored on (2027-01-02)
  const held = heldPlaces(f, meta);
  const position = (code: string) => meta.roles?.find((r) => r.code === code)?.name ?? null;
  const [outDay = '', outTime = ''] = f.publishAt ? f.publishAt.split('T') : [];
  const open = !!item && item.status !== 'published' && item.status !== 'cancelled';
  const approach = meta.approaches.find((a) => a.code === f.approach)?.name ?? '';
  const dates = [
    ...(has('write_copy') ? [{ key: 'copy', icon: <EditNoteRoundedIcon />, name: 'Copy', day: f.copyDueOn, sub: held.write ? position(held.write) : first(f.ownerId), late: open && !!item?.late.copy && f.copyDueOn === item.copyDueOn, field: 'ci-copy' }] : []),
    ...(has('design') ? [{ key: 'design', icon: <BrushRoundedIcon />, name: 'Design', day: f.designDueOn, sub: held.design ? position(held.design) : first(f.designerId || f.ownerId), late: open && !!item?.late.design && f.designDueOn === item.designDueOn, field: 'ci-design' }] : []),
    { key: 'out', icon: <CampaignRoundedIcon />, name: 'Goes out', day: outDay, sub: outTime || null, late: open && !!item?.late.publish && outDay === item.publishDay, field: 'ci-publish' },
  ];
  return (
    <Paper variant="outlined" aria-label="The plan at a glance" sx={{
      p: 1.25, mb: 1.5, borderRadius: 2.5, display: 'grid', columnGap: 1.5, rowGap: 1,
      gridTemplateColumns: { xs: '76px minmax(0, 1fr)', sm: '112px minmax(0, 1fr)' },
      gridTemplateAreas: { xs: '"photo head" "dates dates"', sm: '"photo head" "photo dates"' },
    }}>
      <ButtonBase onClick={() => jumpTo('ci-files')} aria-label={cover ? 'Its photos and files' : 'Add a photo'}
        sx={{
          gridArea: 'photo', width: '100%', aspectRatio: '1 / 1', alignSelf: 'start', borderRadius: 2, overflow: 'hidden', flexDirection: 'column', gap: 0.25,
          ...(cover ? {} : item?.canvaUrl ? { bgcolor: 'rgba(0,196,204,.12)' } : { border: '2px dashed', borderColor: 'divider', color: 'text.secondary', bgcolor: 'action.hover' }),
        }}>
        {cover ? <Picture id={cover.id} alt="" />
          : item?.canvaUrl ? <PaletteRoundedIcon sx={{ fontSize: 30, color: '#00C4CC' }} />
            : <><AddPhotoAlternateRoundedIcon sx={{ fontSize: 26 }} /><Typography sx={{ fontSize: 12, fontWeight: 700 }}>{item ? 'Add photo' : 'Photo'}</Typography></>}
      </ButtonBase>
      <Box sx={{ gridArea: 'head', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 0.5 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          {look && <Chip size="small" label={look.name} sx={{ bgcolor: look.color, color: look.ink, fontWeight: 800, height: 24 }} />}
          {approach && <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{approach}</Typography>}
          {item && item.files > 0 && <Typography variant="caption" color="text.secondary">· {item.files} file{item.files === 1 ? '' : 's'}</Typography>}
        </Stack>
        <Typography sx={{ fontSize: { xs: 17, sm: 19 }, fontWeight: 800, lineHeight: 1.25, overflowWrap: 'anywhere' }} color={f.project ? 'text.primary' : 'text.disabled'}>
          {f.project || 'No project yet'}
        </Typography>
      </Box>
      <Box sx={{ gridArea: 'dates', display: 'grid', gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))`, gap: 0.75 }}>
        {dates.map((d) => (
          <ButtonBase key={d.key} onClick={() => jumpTo(d.field)} aria-label={`${d.name}: ${d.day ? longDay(d.day) : 'no date yet'}${d.late ? ', late' : ''}. Change it`}
            sx={{
              flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', minWidth: 0, px: 1, py: 0.75, borderRadius: 1.5,
              bgcolor: (t) => (d.late ? alpha(t.palette.error.main, 0.1) : t.palette.action.hover), '&:hover': { bgcolor: 'action.selected' },
            }}>
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: d.late ? 'error.main' : 'text.secondary', '& svg': { fontSize: 16 } }}>
              {d.icon}<Typography sx={{ fontSize: 12, fontWeight: 700, lineHeight: 1.2 }}>{d.name}</Typography>
            </Stack>
            <Typography sx={{ fontSize: { xs: 15, sm: 17 }, fontWeight: 800, lineHeight: 1.25, mt: 0.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%', color: d.late ? 'error.main' : d.day ? 'text.primary' : 'text.disabled' }}>
              {d.day ? longDay(d.day) : 'Not set'}
            </Typography>
            <Typography sx={{ fontSize: 12, lineHeight: 1.3, maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: d.late ? 800 : 500 }} color={d.late ? 'error.main' : 'text.secondary'}>
              {d.late ? 'Late' : d.sub ?? '\u00a0'}
            </Typography>
          </ButtonBase>
        ))}
      </Box>
    </Paper>
  );
}

/**
 * A person picker with faces, for the item and the repeat plan. `openAs`: the open position this place
 * is read as (2027-01-02: "Video Creation (open)"), shown instead of the Marketing manager it is stored
 * on; the value stays as stored, and only a person picked here changes it.
 */
export function PersonPick({ label, value, onChange, people, disabled, helper, allowNone = true, openAs }: {
  label: string; value: string; onChange: (v: string) => void; people: PlannerPerson[]; disabled?: boolean; helper?: string; allowNone?: boolean;
  openAs?: string | null;
}) {
  return (
    <TextField select fullWidth size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} helperText={helper}
      SelectProps={{ renderValue: (v) => {
        if (openAs) return <Typography variant="body2" noWrap sx={{ fontWeight: 700, color: 'warning.dark' }}>{openAs}</Typography>;
        const p = people.find((x) => x.id === v);
        return p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={22} /> : <Typography variant="body2" color="text.secondary">Nobody yet</Typography>;
      }, displayEmpty: true }}
      InputLabelProps={{ shrink: true }}>
      {allowNone && <MenuItem value=""><em>Nobody yet</em></MenuItem>}
      {people.map((p) => (
        <MenuItem key={p.id} value={p.id}>
          <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={24} sub={p.team ? 'Marketing' : p.approver ? 'Manager' : null} />
        </MenuItem>
      ))}
    </TextField>
  );
}

/**
 * The people tagged on an item (owner, 2026-12-31: "can tag few people on 1 plan"): each hears of it
 * like a chat @tag, sees it in their duties and may move it along. Its writer, designer and approver
 * are on it already, so they are not offered.
 */
export function TagPick({ value, onChange, people, known, disabled }: {
  value: string[]; onChange: (v: string[]) => void; people: PlannerPerson[]; known: PersonRef[]; disabled?: boolean;
}) {
  const who = (id: string): PersonRef | undefined => people.find((p) => p.id === id) ?? known.find((p) => p.id === id);
  return (
    <TextField select fullWidth size="small" label="Tag people" value={value} disabled={disabled}
      onChange={(e) => { const v = e.target.value as unknown; onChange(typeof v === 'string' ? v.split(',') : (v as string[])); }}
      helperText="They are told, see it in their duties, and may move it along. Up to 10."
      InputLabelProps={{ shrink: true }}
      SelectProps={{
        multiple: true, displayEmpty: true,
        renderValue: (v) => {
          const ids = v as string[];
          if (!ids.length) return <Typography variant="body2" color="text.secondary">Nobody tagged</Typography>;
          return (
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {ids.map((id) => { const p = who(id); return p ? <StaffName key={id} name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} variant="caption" /> : null; })}
            </Stack>
          );
        },
      }}>
      {people.map((p) => (
        <MenuItem key={p.id} value={p.id} disabled={!value.includes(p.id) && value.length >= 10} sx={{ py: 0.25 }}>
          <Checkbox size="small" checked={value.includes(p.id)} sx={{ p: 0.5, mr: 0.5 }} tabIndex={-1} />
          <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={24} sub={p.team ? 'Marketing' : p.approver ? 'Manager' : null} />
        </MenuItem>
      ))}
    </TextField>
  );
}

/**
 * One piece of content: its plan, people, copy, visual guideline and Canva design, files, budget,
 * approval and chat (owner, 2026-12-30). On a phone it fills the screen. `id` null makes a new one.
 */
export default function ContentItemDialog({ id, meta, meId, onClose, onChanged, seed }: {
  id: string | null; meta: PlannerMeta; meId: string; onClose: () => void; onChanged: (it: ContentItem) => void; seed?: Partial<Form>;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const [item, setItem] = useState<ContentItem | null>(null);
  const [f, setF] = useState<Form>(() => formOf(null, meId, seed));
  const [loading, setLoading] = useState(!!id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // a note, a link or (for a late step) the reason it is late, asked before the press goes through
  const [ask, setAsk] = useState<null | { action: Action; text: string; late: number; due: string | null; reason: string }>(null);
  const [currentId, setCurrentId] = useState<string | null>(id);

  const load = useCallback(async (which: string) => {
    setLoading(true); setErr('');
    try {
      const r = await api.get<ContentItem>(`/marketing-content/items/${which}`);
      setItem(r.data); setF(formOf(r.data, meId));
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  }, [meId]);
  useEffect(() => { if (currentId) void load(currentId); }, [currentId, load]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const base = useMemo(() => formOf(item, meId, item ? undefined : seed), [item, meId, seed]);
  const dirtyKeys = (Object.keys(f) as (keyof Form)[]).filter((k) => JSON.stringify(f[k]) !== JSON.stringify(base[k]));
  /** saved: nothing to save · unsaved: something to save · empty: a new form with nothing in it yet */
  // a new item opened filled in (a calendar day, a position) has nothing to lose until something is changed
  const saveState: 'saved' | 'unsaved' | 'empty' = item ? (dirtyKeys.length ? 'unsaved' : 'saved')
    : seed ? (dirtyKeys.length ? 'unsaved' : 'empty') : typedAnything(f) ? 'unsaved' : 'empty';
  const status = item?.status ?? 'draft';
  const locked = status === 'published' || status === 'cancelled';
  const contentLocked = locked || status === 'waiting_approval';
  // the Marketing AI chat in the bottom bar (owner, 2027-01-02): it reads the form as it is now and fills
  // it in, visibly, with Undo; Save stays the person's. A new item not saved yet is filled the same way.
  const fillFromChat: FillHandler = (fields) => {
    const before: Partial<Form> = {};
    setF((x) => {
      for (const k of Object.keys(fields) as (keyof Form)[]) (before as Record<string, unknown>)[k] = x[k];
      return { ...x, ...(fields as unknown as Partial<Form>) };
    });
    return () => setF((x) => ({ ...x, ...before }));
  };
  const chatContext = () => ({ path: window.location.pathname, item: { id: currentId, status: item?.status ?? null, form: pickFill(f as unknown as Record<string, unknown>) } });
  const reapprove = status === 'approved' && dirtyKeys.some((k) => CONTENT.includes(k));

  const team = meta.people.filter((p) => p.team || p.id === f.ownerId || p.id === f.designerId);
  const staff = [...team, ...meta.people.filter((p) => !team.includes(p))];
  const approvers = meta.people.filter((p) => p.approver && p.id !== f.ownerId);
  // the places an open position holds (2027-01-02): shown as the position's; with no approver picked the
  // Marketing manager approves that work (marketing-team.rules.ts approverOf), never her own copy
  const held = heldPlaces(f, meta);
  const heldApprover = !f.approverId && held.managerId && (held.write || (held.design && f.ownerId !== held.managerId))
    ? meta.people.find((p) => p.id === held.managerId)?.name ?? 'The Marketing manager' : null;
  const heldHelper = (code: string | null) => (code ? `The position is open: ${meta.people.find((p) => p.id === held.managerId)?.name ?? 'the Marketing manager'} approves its work` : undefined);
  // anyone else may be tagged: not the item's own writer, designer or approver, who are on it already
  const taggable = staff.filter((p) => ![f.ownerId, f.designerId, f.approverId].includes(p.id));
  const shownTags = f.taggedIds.filter((t) => ![f.ownerId, f.designerId, f.approverId].includes(t));

  const payload = () => ({
    ...f, project: f.project || null, section: f.section || null, publishAt: f.publishAt || null, copyDueOn: f.copyDueOn || null, designDueOn: f.designDueOn || null,
    designerId: f.designerId || null, approverId: f.approverId || null, taggedIds: shownTags, hashtags: f.hashtags || null, canvaUrl: f.canvaUrl || null,
    budget: f.budget.trim() === '' ? null : f.budget, budgetNote: f.budgetNote || null, marketingBudgetId: f.marketingBudgetId || null,
    estimateHours: undefined, estimateMinutes: minutesOfHours(f.estimateHours),
  });

  const save = async (): Promise<ContentItem | null> => {
    if (reapprove && !(await confirmAction({ title: 'Send it back for approval?', message: 'It is approved. Changing its copy or design takes it back to Design ready, and it needs approval again.', confirmLabel: 'Save and send back' }))) return null;
    setBusy(true); setErr('');
    try {
      const r = item
        ? await api.patch<ContentItem>(`/marketing-content/items/${item.id}`, payload())
        : await api.post<ContentItem>('/marketing-content/items', payload());
      setItem(r.data); setF(formOf(r.data, meId)); setCurrentId(r.data.id);
      onChanged(r.data);
      toast.success('Saved');
      return r.data;
    } catch (e) { setErr(errMsg(e)); return null; } finally { setBusy(false); }
  };

  // what was typed is never lost by a stray tap outside the dialog or on Close
  const tryClose = async () => {
    if (saveState === 'unsaved' && !(await confirmAction({ title: 'Close without saving?', message: 'What you typed since the last save is lost. Save keeps it, even if the item is not finished.', confirmLabel: 'Close without saving', destructive: true }))) return;
    onClose();
  };

  const act = async (action: Action, extra: { note?: string; url?: string; reason?: string } = {}) => {
    let it = item;
    if (it && dirtyKeys.length) it = await save();
    if (!it) return;
    if (action === 'cancel' && !(await confirmAction({ title: 'Cancel this item?', message: 'It leaves the board and the reminders stop. It can be reopened later.', confirmLabel: 'Cancel item', destructive: true }))) return;
    const undoes = action === 'to_draft' ? backToDraftWarning(it.status) : null;
    if (undoes && !(await confirmAction({ title: 'Back to Draft?', message: undoes, confirmLabel: 'Back to Draft' }))) return;
    setBusy(true); setErr('');
    try {
      const r = await api.post<ContentItem>(`/marketing-content/items/${it.id}/${action}`, extra);
      setItem(r.data); setF(formOf(r.data, meId)); onChanged(r.data); setAsk(null);
      toast.success(`${ACTION_LABEL[action]}: done`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  // a late step moves on only with its reason (owner, 2026-12-31: "Required before it moves on")
  const press = (action: Action) => {
    const a = item?.actions.find((x) => x.action === action);
    const late = a?.late ?? 0;
    if (action === 'ask_changes' || action === 'publish' || late > 0) setAsk({ action, text: '', late, due: a?.due ?? null, reason: '' });
    else void act(action);
  };
  // a typed item's last step says what its people do ("Send the e-mail", "Mark it done")
  const actionLabel = (a: Action) => (a === 'publish' && item?.section ? label('publish', ACTION_LABEL.publish) : ACTION_LABEL[a]);
  const askText = ask && (ask.action === 'ask_changes' || ask.action === 'publish');
  const reasonShort = !!ask && ask.late > 0 && ask.reason.trim().length < 3;

  // the type's steps, as its people call them; no type: every step, as before
  const sectionInfo = meta.sections?.find((x) => x.code === f.section) ?? null;
  const flowSteps = item?.steps ?? sectionInfo?.steps ?? null;
  const has = (k: string) => !flowSteps || flowSteps.some((x) => x.kind === k);
  const label = (k: string, fallback: string) => flowSteps?.find((x) => x.kind === k)?.label ?? fallback;
  const strip = STEPS.filter((s) => s.status === 'draft' || s.status === 'published'
    || (s.status === 'copy_ready' && has('write_copy')) || (s.status === 'design_ready' && has('design'))
    || ((s.status === 'waiting_approval' || s.status === 'approved') && has('approve')));
  const stripAt = (st: string) => strip.findIndex((x) => x.status === (st === 'changes_asked' ? 'waiting_approval' : st));
  // picking a type on a new item gives it to whoever holds that role (the Marketing manager while it is open)
  const pickSection = (code: string) => {
    const route = meta.sections?.find((x) => x.code === code)?.routeTo;
    setF((x) => {
      const next = { ...x, section: code };
      if (!item && route) {
        if (route.as === 'write' && x.ownerId === meId && route.userId !== x.approverId) next.ownerId = route.userId;
        if (route.as === 'design' && !x.designerId && route.userId !== x.ownerId) next.designerId = route.userId;
      }
      return next;
    });
  };

  const step = stepIndex(status);
  const offlineOnly = f.channels.length > 0 && !needsLink(f.channels);
  const hoursSent = minutesOfHours(f.estimateHours);
  const hoursWrong = hoursSent !== null && (typeof hoursSent !== 'number' || hoursSent < 0 || hoursSent > MAX_ESTIMATE_HOURS * 60);

  return (
    <Dialog open onClose={() => void tryClose()} fullScreen={phone} fullWidth maxWidth="md" scroll="paper" aria-labelledby="content-item-title">
      <DialogTitle id="content-item-title" sx={{ pr: 6, pb: 1 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography component="span" variant="h6" sx={{ fontWeight: 800 }}>{item ? 'Content item' : 'New content item'}</Typography>
          {item && <Chip size="small" label={item.statusLabel} sx={{ bgcolor: STATUS_COLOR[item.status], color: '#fff', fontWeight: 700 }} />}
          {item?.planId && <Chip size="small" variant="outlined" icon={<ReplayRoundedIcon />} label="Repeat plan" />}
        </Stack>
        <IconButton aria-label="Close" onClick={() => void tryClose()} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2, md: 3 } }}>
        {loading ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
          <>
            <PlanGlance item={item} f={f} meta={meta} has={has} />
            {item && step >= 0 && (
              <Stack direction="row" spacing={0.5} sx={{ mb: 2, pb: 0.5, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }} aria-label="Where it is">
                {strip.map((s, i, all) => ({ s, i, step: stripAt(status), last: i === all.length - 1 })).map(({ s, i, step, last }) => (
                  <Box key={s.status} sx={{ flex: 1, minWidth: 46, '& .MuiTypography-root': { fontSize: 11, whiteSpace: 'nowrap' } }}>
                    <Box sx={{ height: 6, borderRadius: 3, bgcolor: i <= step ? (status === 'changes_asked' && i === step ? STATUS_COLOR.changes_asked : STATUS_COLOR[s.status]) : 'action.hover' }} />
                    <Typography variant="caption" sx={{ fontWeight: i === step ? 800 : 500, color: i <= step ? 'text.primary' : 'text.disabled' }}>
                      {status === 'changes_asked' && i === step ? 'Changes' : last && flowSteps && !has('approve') && !has('design') && !has('write_copy') ? 'Done' : s.label}
                    </Typography>
                  </Box>
                ))}
              </Stack>
            )}

            {item?.status === 'changes_asked' && item.decisionNote && (
              <Alert severity="error" sx={{ mb: 2 }}><b>{item.decidedBy?.name ?? 'The approver'} asked for changes:</b> {item.decisionNote}</Alert>
            )}
            {item?.status === 'waiting_approval' && (
              <Alert severity="warning" sx={{ mb: 2 }}>Waiting for {item.approver?.name ?? 'the approver'} since {shortDay(item.submittedAt?.slice(0, 10))}. The copy and design are locked until they decide.</Alert>
            )}
            {item?.status === 'published' && (() => {
              // every link of the card, one per line (owner, 2027-01-01: "Stories – project pages · 11" has eleven)
              const { links, note } = linksOf(item.publishedUrl);
              return (
                <Alert severity="success" sx={{ mb: 2, '& .MuiAlert-message': { minWidth: 0, flex: 1 } }} action={links.length === 1 ? <Button color="inherit" size="small" href={links[0]} target="_blank" rel="noopener noreferrer" endIcon={<OpenInNewRoundedIcon />}>Open</Button> : undefined}>
                  Published {shortDay(item.publishedAt?.slice(0, 10))}{links.length > 1 ? ` · ${links.length} links` : links.length ? '' : note ? ` · ${note}` : ' (no link: print or offline)'}
                  {links.length > 1 && <PublishedLinks links={links} />}
                </Alert>
              );
            })()}

            {item && item.actions.length > 0 && (
              <Paper variant="outlined" sx={{ p: 1, px: 1.25, mb: 1, borderRadius: 2, bgcolor: 'action.hover' }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 800, mr: 0.25 }}>Next step</Typography>
                  {item.actions.map((a) => {
                    const quiet = a.action === 'cancel' || a.action === 'ask_changes' || a.action === 'to_draft';
                    return (
                      <Tooltip key={a.action} title={a.missing ?? ''}>
                        <span>
                          <Button size="medium" variant={quiet ? 'outlined' : 'contained'} color={a.action === 'cancel' ? 'inherit' : a.action === 'ask_changes' ? 'error' : a.action === 'approve' ? 'success' : 'primary'}
                            disabled={busy || !!a.missing} onClick={() => press(a.action)} startIcon={a.action === 'approve' ? <CheckCircleRoundedIcon /> : undefined}
                            sx={{ textTransform: 'none', fontWeight: 700, minHeight: 40 }}>
                            {actionLabel(a.action)}{a.late ? ` · ${a.late} day${a.late === 1 ? '' : 's'} late` : ''}
                          </Button>
                        </span>
                      </Tooltip>
                    );
                  })}
                </Stack>
                {item.actions.filter((a) => a.missing).map((a) => <Typography key={a.action} variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{ACTION_LABEL[a.action]}: {a.missing}</Typography>)}
              </Paper>
            )}

            {ask && (
              <Paper variant="outlined" sx={{ p: 1.5, mb: 1, borderRadius: 2, borderColor: ask.action === 'ask_changes' || ask.late > 0 ? 'error.main' : 'success.main' }}>
                {ask.late > 0 && (
                  <TextField autoFocus fullWidth size="small" multiline minRows={2} required sx={{ mb: askText ? 1.5 : 0 }}
                    label={`Why is it late? (${ask.late} day${ask.late === 1 ? '' : 's'}${ask.due ? `, due ${shortDay(ask.due)}` : ''})`}
                    placeholder="e.g. Waited for the price list from the developer"
                    helperText="Needed before it moves on: it shows in the Reports with the person and the section."
                    value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} inputProps={{ maxLength: 1000 }} />
                )}
                {askText && (
                  <TextField autoFocus={!ask.late} fullWidth size="small" multiline minRows={2}
                    label={ask.action === 'ask_changes' ? 'What needs to change?' : offlineOnly ? 'Links (optional for print / offline)' : f.channels.length ? 'Links to what was published' : 'Links (optional)'}
                    placeholder={ask.action === 'ask_changes' ? 'e.g. Bigger price, use the sea-view photo' : 'https://www.facebook.com/...\nhttps://www.instagram.com/...'}
                    helperText={ask.action === 'publish' ? `One per line: every post, story or page of this card${linkCount(ask.text) ? ` · ${linkCount(ask.text)} link${linkCount(ask.text) === 1 ? '' : 's'}` : ''}` : undefined}
                    value={ask.text} onChange={(e) => setAsk({ ...ask, text: e.target.value })} />
                )}
                <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
                  <Button onClick={() => setAsk(null)} sx={{ textTransform: 'none' }}>Back</Button>
                  <Button variant="contained" color={ask.action === 'ask_changes' ? 'error' : 'primary'} disabled={busy || reasonShort}
                    onClick={() => act(ask.action, { ...(ask.action === 'ask_changes' ? { note: ask.text } : ask.action === 'publish' ? { url: ask.text } : {}), ...(ask.late > 0 ? { reason: ask.reason.trim() } : {}) })} sx={{ textTransform: 'none', fontWeight: 700 }}>
                    {actionLabel(ask.action)}
                  </Button>
                </Stack>
              </Paper>
            )}

            {err && <Alert severity="error" sx={{ my: 1 }} onClose={() => setErr('')}>{err}</Alert>}
            {reapprove && <Alert severity="info" sx={{ my: 1 }}>Saving this change to the copy or design takes it back to Design ready: it needs approval again.</Alert>}

            <TextField fullWidth label="Title" value={f.title} onChange={(e) => set('title', e.target.value)} disabled={locked}
              placeholder="e.g. Sea-view 2 bed promotion · January" sx={{ mt: 1 }} inputProps={{ maxLength: 160 }}
              helperText={!item ? 'Fill in what you have now and Save. The rest can be added later.' : undefined} />

            <Section title="Plan">
              <Box sx={FIELDS}>
                {!!meta.sections?.length && (
                  <TextField select fullWidth size="small" label="Type of work" value={f.section} onChange={(e) => pickSection(e.target.value)} disabled={locked} sx={WIDE}
                    // the steps show in the strip at the top once it is made: said here only while it is new
                    helperText={item ? undefined : sectionInfo ? `Steps: ${sectionInfo.steps.map((x) => x.label).join(' → ')}` : 'Post, design, video, SEO, website, e-mail, ads, a report or admin work'}>
                    <MenuItem value=""><em>Not chosen yet</em></MenuItem>
                    {meta.sections.map((x) => <MenuItem key={x.code} value={x.code}>{x.name}</MenuItem>)}
                  </TextField>
                )}
                <TextField select fullWidth size="small" label={sectionInfo && !sectionInfo.needsCategory ? 'Category (optional)' : 'Category'} value={f.category} onChange={(e) => set('category', e.target.value)} disabled={locked}>
                  <MenuItem value=""><em>Not chosen yet</em></MenuItem>
                  {meta.categories.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
                </TextField>
                <TextField select fullWidth size="small" label="Approach" value={f.approach} onChange={(e) => set('approach', e.target.value)} disabled={locked}>
                  {meta.approaches.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
                </TextField>
                <Box sx={ROW}>
                  <Typography variant="caption" color="text.secondary">Channels</Typography>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                    {meta.channels.map((c) => {
                      const on = f.channels.includes(c.code);
                      return <Chip key={c.code} size="small" label={c.name} clickable={!locked} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                        onClick={locked ? undefined : () => set('channels', on ? f.channels.filter((x) => x !== c.code) : [...f.channels, c.code])} sx={{ fontWeight: on ? 700 : 500, height: 30 }} />;
                    })}
                  </Stack>
                </Box>
                <TextField fullWidth size="small" label="Project" value={f.project} onChange={(e) => set('project', e.target.value)} disabled={locked} placeholder="e.g. The Panora Pattaya" sx={WIDE} />
                <TextField fullWidth size="small" type="datetime-local" label="Goes out (Bangkok)" value={f.publishAt} onChange={(e) => set('publishAt', e.target.value)} disabled={locked}
                  id="ci-publish" InputLabelProps={{ shrink: true }} sx={WIDE} error={!!item?.late.publish && item.status !== 'published' && item.status !== 'cancelled'} />
                <TextField fullWidth size="small" type="date" label="Copy due" value={f.copyDueOn} onChange={(e) => set('copyDueOn', e.target.value)} disabled={locked} InputLabelProps={{ shrink: true }}
                  id="ci-copy" error={!!item?.late.copy} helperText={item?.late.copy ? 'Late' : undefined} />
                <TextField fullWidth size="small" type="date" label="Design due" value={f.designDueOn} onChange={(e) => set('designDueOn', e.target.value)} disabled={locked} InputLabelProps={{ shrink: true }}
                  id="ci-design" error={!!item?.late.design} helperText={item?.late.design ? 'Late' : undefined} />
                {/* how long the work takes (owner, 2026-12-31): My duties adds it up per day and week */}
                <TextField fullWidth size="small" type="number" label="How long (hours)" value={f.estimateHours} onChange={(e) => set('estimateHours', e.target.value)} disabled={locked}
                  inputProps={{ min: 0, max: MAX_ESTIMATE_HOURS, step: 0.5, inputMode: 'decimal' }} sx={WIDE}
                  error={hoursWrong} helperText={hoursWrong ? `Between 0 and ${MAX_ESTIMATE_HOURS} hours (one week)` : undefined} />
              </Box>
            </Section>

            <Section title="People">
              <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))' } }}>
                <PersonPick label={has('write_copy') ? label('write_copy', 'Writes the copy') : 'Does it'} value={f.ownerId} onChange={(v) => set('ownerId', v)} people={staff} disabled={locked} allowNone={false}
                  openAs={held.write ? openName(meta, held.write) : null} helper={heldHelper(held.write)} />
                {has('design') && <PersonPick label={label('design', 'Makes the design')} value={f.designerId} onChange={(v) => set('designerId', v)} people={staff} disabled={locked}
                  openAs={held.design && f.designerId ? openName(meta, held.design) : null}
                  helper={f.designerId ? (held.write ? undefined : heldHelper(held.design)) : 'Nobody: the writer does it'} />}
                {has('approve') && (
                  <Box sx={{ gridColumn: { xs: has('design') ? 'span 2' : 'auto', sm: 'auto' }, minWidth: 0 }}>
                    <PersonPick label={has('design') ? 'Approves it' : label('approve', 'Approves it')} value={f.approverId} onChange={(v) => set('approverId', v)} people={approvers} disabled={locked}
                      helper={heldApprover ? `Nobody picked: ${heldApprover} approves it` : 'A manager, an admin or the super admin'} />
                  </Box>
                )}
              </Box>
              <Box sx={{ mt: 1.5 }}>
                <TagPick value={shownTags} onChange={(v) => set('taggedIds', v)} people={taggable} known={item?.tagged ?? []} disabled={status === 'cancelled'} />
              </Box>
            </Section>

            <Section title="Copy">
              <TextField fullWidth multiline minRows={4} label="Copy" value={f.copyText} onChange={(e) => set('copyText', e.target.value)} disabled={contentLocked}
                placeholder="The words that go out with the post" inputProps={{ maxLength: 10000 }} helperText={`${f.copyText.length} characters`} />
              <TextField fullWidth size="small" label="Hashtags" value={f.hashtags} onChange={(e) => set('hashtags', e.target.value)} disabled={contentLocked} sx={{ mt: 1.5 }} placeholder="#Pattaya #Condo" />
            </Section>

            <Section title="Design">
              <TextField fullWidth multiline minRows={4} label="Visual guideline: what the graphic must be" value={f.visualGuide} onChange={(e) => set('visualGuide', e.target.value)}
                disabled={contentLocked} placeholder={GUIDE_HINT} inputProps={{ maxLength: 4000 }} />
              <TextField fullWidth size="small" label="Canva design link" value={f.canvaUrl} onChange={(e) => set('canvaUrl', e.target.value)} disabled={contentLocked} sx={{ mt: 1.5 }}
                placeholder="https://www.canva.com/design/..."
                InputProps={{
                  startAdornment: <InputAdornment position="start"><PaletteRoundedIcon sx={{ color: '#00C4CC' }} /></InputAdornment>,
                  endAdornment: item?.canvaUrl ? <InputAdornment position="end"><Tooltip title="Open in Canva"><IconButton edge="end" href={item.canvaUrl} target="_blank" rel="noopener noreferrer" aria-label="Open in Canva"><OpenInNewRoundedIcon /></IconButton></Tooltip></InputAdornment> : undefined,
                }} />
              {item?.canvaEmbed && (
                <Box sx={{ mt: 1.5, borderRadius: 2, overflow: 'hidden', border: 1, borderColor: 'divider', position: 'relative', pt: '75%', bgcolor: 'action.hover' }}>
                  <Box component="iframe" src={item.canvaEmbed} title="Canva design preview" loading="lazy" allowFullScreen
                    sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }} />
                </Box>
              )}
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>{meta.canva.note}</Typography>
              {/* the visuals themselves, not only their names (owner, 2027-01-02) */}
              {item && (item.attachments?.length ?? 0) > 0 && (
                <Box sx={{ mt: 1.5 }}><ContentGallery itemId={item.id} title={item.title} files={item.attachments ?? []} /></Box>
              )}
              <Box sx={{ mt: 1.5, scrollMarginTop: 16 }} id="ci-files">
                {item ? <Attachments entity="marketing_content" id={item.id} label="Photos and design files" onChanged={() => void load(item.id)} readOnly={locked} />
                  : <Typography variant="body2" color="text.secondary">Photos and files can be added once the item is made.</Typography>}
              </Box>
            </Section>

            <Section title="Budget" right={item?.budget != null ? <Chip size="small" label={baht(item.budget)} color="secondary" /> : undefined}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField fullWidth size="small" label="Budget (baht)" value={f.budget} onChange={(e) => set('budget', e.target.value.replace(/[^\d.,]/g, ''))} disabled={status === 'cancelled'}
                  inputProps={{ inputMode: 'decimal' }} placeholder="Empty: no budget" InputProps={{ startAdornment: <InputAdornment position="start">฿</InputAdornment> }} />
                <TextField select fullWidth size="small" label="Counts toward Ad Budget" value={f.marketingBudgetId} onChange={(e) => set('marketingBudgetId', e.target.value)} disabled={status === 'cancelled'}>
                  <MenuItem value=""><em>None</em></MenuItem>
                  {meta.budgets.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}{b.approved != null ? ` · ${baht(b.approved)}` : ''}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField fullWidth size="small" label="What the budget is for" value={f.budgetNote} onChange={(e) => set('budgetNote', e.target.value)} disabled={status === 'cancelled'} sx={{ mt: 1.5 }} placeholder="e.g. Boost 7 days, Pattaya + Bangkok, 25-55" />
            </Section>

            {item && (item.decisions?.length ?? 0) > 0 && (
              <Section title="Approval history">
                <Stack spacing={1}>
                  {item.decisions!.map((d, i) => (
                    <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
                      <Box>
                        <Typography variant="body2" component="div">
                          <StaffName inline bold name={d.by.name} userId={d.by.id} photoUrl={d.by.photoUrl} size={22} /> {d.decision === 'approved' ? 'approved' : 'asked for changes'} · version {d.version}
                        </Typography>
                        {d.note && <Typography variant="body2" color="text.secondary">{d.note}</Typography>}
                        <Typography variant="caption" color="text.disabled">{new Date(d.at).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
              </Section>
            )}

            {item && (
              <Section title="Chat">
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>Type @ to tag someone. The writer, designer, approver and the people tagged hear about every message.</Typography>
                <RecordChat type="marketing_content" id={item.id} maxHeight={phone ? 360 : 300}
                  people={[item.owner, item.designer, item.approver, ...(item.tagged ?? [])].filter((p): p is NonNullable<typeof p> => !!p).map((p) => ({ id: p.id, name: p.name }))} />
              </Section>
            )}
          </>
        )}
      </DialogContent>
      <Divider />
      {/* the status on its own line on a phone; the chat box, Close and Save below it (owner, 2027-01-02) */}
      <DialogActions disableSpacing sx={{ px: 2, py: 1.25, gap: 1, flexWrap: { xs: 'wrap', md: 'nowrap' } }}>
        {/*
          What the footer says changes as the item is saved. Each wording is its own keyed element, swapped
          whole: a phone that translates the page wraps text in its own tags, and a text node React
          changed in place left the old words beside the new ones ("Make itemSave", 2026-12-31).
        */}
        <Box sx={{ flex: { xs: '1 0 100%', md: '0 1 auto' }, minWidth: 0, maxWidth: { md: 240 }, mr: { md: 'auto' } }} aria-live="polite">
          {saveState === 'saved' ? (
            <Typography key="saved" variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: 'success.main', fontWeight: 700 }}>
              <CheckCircleRoundedIcon sx={{ fontSize: 16 }} />Saved{item?.createdBy ? ` · made by ${item.createdBy.name}` : ''}
            </Typography>
          ) : saveState === 'unsaved' ? (
            <Typography key="unsaved" variant="caption" sx={{ color: 'warning.main', fontWeight: 700 }}>Not saved yet</Typography>
          ) : (
            <Typography key="empty" variant="caption" color="text.secondary">Type a title or anything to save</Typography>
          )}
        </Box>
        {/* the AI chat, always in the bar: a new item and a saved one alike */}
        <MarketingChatBar context={chatContext} onFill={fillFromChat} />
        <Button onClick={() => void tryClose()} sx={{ textTransform: 'none' }}>Close</Button>
        {(!item || (!locked || status === 'published')) && (
          // one Save, always called Save: the label never changes under a translating browser
          <Button variant="contained" onClick={() => void save()} disabled={busy || loading || saveState !== 'unsaved'}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
            className="notranslate" translate="no" sx={{ textTransform: 'none', fontWeight: 700, minWidth: 96 }}>
            Save
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
