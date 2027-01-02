import { useMemo, type ReactNode } from 'react';
import {
  Box, Button, ButtonBase, Chip, Dialog, DialogActions, DialogContent, IconButton, Stack, Typography, useMediaQuery,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import PostAddRoundedIcon from '@mui/icons-material/PostAddRounded';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import { KIND_ICON, Picture } from './ContentFiles';
import { boardEntries, type BoardGroup } from './boardGroups';
import {
  NO_COLOR, SHORT_STATUS, STATUS_COLOR, longDay, todayBkk, type CardFile, type CategoryOption, type ContentItem, type PlannedDay, type Status,
} from './contentPlanner';
import {
  chosenOf, dayChips, dayPlan, daySummary, dayWhen, rowFiles, shownOf, uploadOf, type DueMark, type DueRow, type ItemRow, type PlannedRow,
} from './dayPlan';

/** Why a repeat plan cannot start on a day gone by (as the day's menu said). */
export const REPEAT_FROM_TODAY = 'A repeat plan starts today or later';

/** Long names wrap to two lines, then "…": nothing runs off the side of a phone. */
const TWO_LINES = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' } as const;

/** What a file tile says it is. */
const tileWord = (f: CardFile) => (f.kind === 'video' ? 'Video' : f.kind === 'pdf' ? 'PDF' : f.type || 'File');

/**
 * A line's files as pictures (owner: "attached file show it visual"): each photo small, a video or
 * PDF as a tile saying what it is, "+N" for the rest; "No file yet" when there is none.
 */
function LineFiles({ it }: { it: ContentItem }) {
  const f = rowFiles(it);
  const size = { xs: 48, sm: 56 };
  const tile = {
    width: size, height: size, borderRadius: 1.5, flexShrink: 0, overflow: 'hidden', border: 1, borderColor: 'divider', bgcolor: 'action.hover',
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0.25, color: 'text.secondary',
  } as const;
  if (f.none) {
    return (
      <Box sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, flexShrink: 0, px: 1, py: 0.5, borderRadius: 1, border: '1px dashed', borderColor: 'divider' }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>No file yet</Typography>
      </Box>
    );
  }
  return (
    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ flexShrink: 0, alignSelf: { xs: 'flex-start', sm: 'center' } }}>
      {f.tiles.map((x) => (x.kind === 'image' ? (
        <Box key={x.id} sx={{ ...tile, border: 0 }}><Picture id={x.id} alt={x.name} /></Box>
      ) : (
        <Box key={x.id} sx={{ ...tile, '& svg': { fontSize: 22 } }}>
          {KIND_ICON[x.kind]}
          <Typography component="span" sx={{ fontSize: 10.5, fontWeight: 800, lineHeight: 1, maxWidth: '90%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tileWord(x)}</Typography>
        </Box>
      )))}
      {f.more > 0 && (
        <Box sx={{ ...tile, ...(f.tiles.length ? {} : { width: 'auto', px: 1 }) }}>
          <Typography component="span" sx={{ fontWeight: 800, fontSize: 15, color: 'text.primary' }}>
            {f.tiles.length ? `+${f.more}` : `${f.more} file${f.more === 1 ? '' : 's'}`}
          </Typography>
        </Box>
      )}
      {f.canva && (
        <Box sx={{ ...tile, bgcolor: 'rgba(0,196,204,.12)', borderColor: 'rgba(0,196,204,.4)' }}>
          <PaletteRoundedIcon sx={{ fontSize: 22, color: '#00C4CC' }} />
          <Typography component="span" sx={{ fontSize: 10.5, fontWeight: 800, lineHeight: 1 }}>Canva</Typography>
        </Box>
      )}
    </Stack>
  );
}

/** What a screen reader says of a line's files. */
function filesWords(it: ContentItem) {
  const f = rowFiles(it);
  return f.count ? `${f.count} file${f.count === 1 ? '' : 's'}` : f.canva ? 'a Canva design' : 'no file yet';
}

/** Its stage, in the Board's colour. */
const StageChip = ({ status }: { status: Status }) => (
  <Chip size="small" label={SHORT_STATUS[status]} sx={{ bgcolor: STATUS_COLOR[status], color: '#fff', fontWeight: 700, height: 24 }} />
);
const TimeMark = ({ time }: { time: string }) => (
  <Stack direction="row" alignItems="center" spacing={0.25} sx={{ color: 'text.secondary' }}>
    <ScheduleRoundedIcon sx={{ fontSize: 16 }} />
    <Typography variant="body2" sx={{ fontWeight: 700 }}>{time}</Typography>
  </Stack>
);

/** One line of the day: one big place to press, that opens what it is. */
function Line({ color, dashed, head, sub, meta, files, label, onClick }: {
  color: string; dashed?: boolean; head: string; sub?: string | null; meta: ReactNode; files?: ReactNode; label: string; onClick: () => void;
}) {
  return (
    <ButtonBase component="div" onClick={onClick} aria-label={label} sx={{
      display: 'flex', alignItems: 'stretch', justifyContent: 'flex-start', width: '100%', textAlign: 'left', borderRadius: 2, overflow: 'hidden',
      border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', fontFamily: 'inherit',
      ...(dashed ? { border: '2px dashed', borderColor: color, bgcolor: alpha(color, 0.06) } : {}),
      transition: 'background-color .12s', '&:hover': { bgcolor: dashed ? alpha(color, 0.12) : 'action.hover' },
      '&.Mui-focusVisible, &:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
    }}>
      {!dashed && <Box aria-hidden sx={{ width: 6, flexShrink: 0, bgcolor: color }} />}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { sm: 'center' }, gap: { xs: 1, sm: 1.5 }, py: 1.25, pl: 1.25, pr: 0.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="div" sx={{ fontWeight: 800, fontSize: { xs: 17, sm: 16 }, lineHeight: 1.3, ...TWO_LINES }}>{head}</Typography>
          {sub && <Typography component="div" color="text.secondary" sx={{ mt: 0.25, fontSize: { xs: 15, sm: 14 }, lineHeight: 1.35, ...TWO_LINES }}>{sub}</Typography>}
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>{meta}</Stack>
        </Box>
        {files}
      </Box>
      <Box aria-hidden sx={{ display: 'flex', alignItems: 'center', pr: 0.5, color: 'text.disabled' }}><ChevronRightRoundedIcon /></Box>
    </ButtonBase>
  );
}

function ItemLine({ row, color, onOpen }: { row: ItemRow<ContentItem>; color: string; onOpen: (id: string) => void }) {
  const it = row.item;
  return (
    <Line color={color} head={row.head} sub={row.title} onClick={() => onOpen(it.id)}
      label={`${row.head}${row.title ? `, ${row.title}` : ''}: ${SHORT_STATUS[row.status]}${row.time ? ` at ${row.time}` : ''}${row.late ? ', late' : ''}, ${filesWords(it)}. Open it`}
      meta={<>
        <StageChip status={row.status} />
        {row.time && <TimeMark time={row.time} />}
        {row.late && <Chip size="small" color="error" label="Late" sx={{ fontWeight: 800, height: 24 }} />}
      </>}
      files={<LineFiles it={it} />} />
  );
}

function PlannedLine({ row, color, onPlan }: { row: PlannedRow; color: string; onPlan: (planId: string) => void }) {
  return (
    <Line color={color} dashed head={row.head} onClick={() => onPlan(row.planId)}
      label={`${row.head}: planned ${row.time}, card not made yet. Open its repeat plan`}
      meta={<>
        <Chip size="small" variant="outlined" icon={<RepeatRoundedIcon />} label="planned · card not made yet"
          sx={{ borderStyle: 'dashed', borderColor: color, fontWeight: 700, height: 24, bgcolor: 'background.paper' }} />
        {row.time && <TimeMark time={row.time} />}
      </>} />
  );
}

function DueLine({ row, onOpen }: { row: DueRow<ContentItem>; onOpen: (id: string) => void }) {
  const what = row.what === 'copy' ? 'Copy' : 'Design';
  const goes = row.goesOut ? `Goes out ${longDay(row.goesOut)}` : 'No day to go out yet';
  return (
    <Line color={row.color} head={row.head} sub={row.title} onClick={() => onOpen(row.item.id)}
      label={`${what} ${row.late ? 'late' : 'due'}: ${row.head}${row.title ? `, ${row.title}` : ''}, ${SHORT_STATUS[row.item.status]}. ${goes}. Open it`}
      meta={<>
        <Chip size="small" icon={<EditNoteRoundedIcon />} label={`${what} ${row.late ? 'late' : 'due'}`} color={row.late ? 'error' : 'default'}
          variant={row.late ? 'filled' : 'outlined'} sx={{ fontWeight: 800, height: 24 }} />
        <StageChip status={row.item.status} />
        <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>{goes}</Typography>
      </>}
      files={<LineFiles it={row.item} />} />
  );
}

/** A part of the list: its colour, its name and how many, then its lines. */
function Part({ color, ink, name, n, label, children }: { color: string; ink: string; name: string; n: number; label: string; children: ReactNode }) {
  return (
    <Box component="section" aria-label={label}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1, pb: 0.75, borderBottom: '3px solid', borderColor: color }}>
        <Box aria-hidden sx={{ width: 14, height: 14, borderRadius: '4px', bgcolor: color, flexShrink: 0 }} />
        <Typography sx={{ fontWeight: 800, fontSize: { xs: 18, sm: 17 }, flex: 1, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.25 }}>{name}</Typography>
        <Chip size="small" label={n} sx={{ bgcolor: color, color: ink, fontWeight: 800, height: 24, minWidth: 32 }} />
      </Stack>
      <Stack spacing={1}>{children}</Stack>
    </Box>
  );
}

/**
 * A Calendar day as one clear list (owner, 2027-01-02: "in the all day view as list clear easy list
 * ... if I press on the all it show me all day plan list clear simple easy ... I can click on the
 * data and it will open that item"). At the top All and one chip a colour, each with how many: a day
 * pressed opens on All, a colour bar pressed on its colour. Each piece is one line that opens it,
 * with its files drawn; the repeat plans' days not made yet are dashed and open their plan; the copy
 * and design due that day come last. Full screen on a phone; a large window on a larger screen.
 */
export default function DayPlanSheet({
  day, only, onOnly, items, planned, due, categories, onClose, onOpen, onPlan, onNewItem, onNewPlan, onUpload,
}: {
  day: string;
  /** The colour chosen ('' is the cards with no category); null: All. */
  only: string | null;
  onOnly: (only: string | null) => void;
  items: ContentItem[]; planned: PlannedDay[]; due: readonly DueMark[]; categories: Map<string, CategoryOption>;
  onClose: () => void;
  onOpen: (id: string) => void; onPlan: (planId: string) => void;
  /** New content, or a new repeat plan, opened with this day filled in. */
  onNewItem: () => void; onNewPlan: () => void;
  /** One upload for every card of the colour chosen. */
  onUpload: (group: BoardGroup<ContentItem>) => void;
}) {
  const theme = useTheme();
  const full = useMediaQuery(theme.breakpoints.down('sm'));
  const plan = useMemo(() => dayPlan(items, planned, due, day, categories), [items, planned, due, day, categories]);
  const chosen = chosenOf(plan, only);
  const shown = shownOf(plan, chosen);
  const chips = dayChips(plan);
  const today = todayBkk();
  const past = day < today;
  const when = dayWhen(day, today);
  const upload = chosen != null ? uploadOf(shown.sections[0]) : null;
  const withFiles = upload ? upload.cards.filter((c) => c.files > 0).length : 0;
  const uploadAll = () => {
    const first = upload ? boardEntries(upload.cards, 1)[0] : undefined;
    if (first?.kind === 'group') onUpload(first.group);
  };
  const nothing = !shown.sections.length && !shown.due.length;

  return (
    <Dialog open onClose={onClose} fullScreen={full} fullWidth maxWidth="md" scroll="paper" aria-labelledby="content-day-title">
      <Box sx={{ position: 'relative', px: { xs: 2, sm: 3 }, pt: 2, pb: 1.25, pr: 7 }}>
        <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
          <Typography id="content-day-title" component="h2" sx={{ fontWeight: 800, fontSize: 22, lineHeight: 1.25 }}>{longDay(day)}</Typography>
          {when && <Chip size="small" label={when} color={when === 'Today' ? 'primary' : 'default'} sx={{ fontWeight: 700 }} />}
        </Stack>
        <Typography color="text.secondary" sx={{ fontSize: 15, mt: 0.25 }}>{daySummary(plan)}</Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 10 }}><CloseRoundedIcon /></IconButton>
      </Box>

      {plan.total > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="Show" sx={{ px: { xs: 2, sm: 3 }, pb: 1.5 }}>
          {chips.map((c) => {
            const on = c.key === chosen;
            const label = `${c.label} · ${c.n}`;
            const common = { height: 36, fontSize: 14, fontWeight: 800, borderRadius: 999, maxWidth: '100%', '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' } };
            if (c.key == null) {
              return (
                <Chip key="all" label={label} onClick={() => onOnly(null)} aria-pressed={on} icon={on ? <CheckRoundedIcon /> : undefined}
                  variant={on ? 'filled' : 'outlined'}
                  sx={{ ...common, ...(on ? { bgcolor: 'text.primary', color: 'background.paper', '& .MuiChip-icon': { color: 'inherit' }, '&:hover': { bgcolor: 'text.primary' } } : {}) }} />
              );
            }
            const key = c.key;
            const color = c.color ?? NO_COLOR;
            return (
              <Chip key={`c:${key}`} label={label} onClick={() => onOnly(key)} aria-pressed={on} icon={on ? <CheckRoundedIcon /> : undefined}
                sx={{
                  ...common, border: '2px solid', borderColor: color,
                  ...(on
                    ? { bgcolor: color, color: c.ink ?? '#fff', '& .MuiChip-icon': { color: 'inherit' }, '&:hover': { bgcolor: color, filter: 'brightness(0.94)' } }
                    : { bgcolor: alpha(color, 0.12), color: 'text.primary', '&:hover': { bgcolor: alpha(color, 0.22) } }),
                }} />
            );
          })}
        </Stack>
      )}

      <DialogContent dividers sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
        {upload && upload.open > 0 && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
            <Button variant="contained" startIcon={<CloudUploadRoundedIcon />} onClick={uploadAll} sx={{ textTransform: 'none', fontWeight: 800, minHeight: 44 }}>
              Upload files for all {upload.open}
            </Button>
            <Typography variant="body2" color="text.secondary">{withFiles} of {upload.cards.length} have files</Typography>
          </Stack>
        )}

        <Stack spacing={2.5}>
          {shown.sections.map((s) => (
            <Part key={`s:${s.category}`} color={s.color} ink={s.ink} name={s.name} n={s.n} label={`${s.name}: ${s.n}`}>
              {s.rows.map((r) => (r.kind === 'item'
                ? <ItemLine key={r.key} row={r} color={s.color} onOpen={onOpen} />
                : <PlannedLine key={r.key} row={r} color={s.color} onPlan={onPlan} />))}
            </Part>
          ))}
          {shown.due.length > 0 && (
            <Part color={theme.palette.text.secondary} ink={theme.palette.background.paper} name="Due this day" n={shown.due.length} label={`Due this day: ${shown.due.length}`}>
              {shown.due.map((r) => <DueLine key={r.key} row={r} onOpen={onOpen} />)}
            </Part>
          )}
          {nothing && (
            <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center', fontSize: 15 }}>
              Nothing goes out or falls due this day, and no repeat plan falls on it.
            </Typography>
          )}
        </Stack>
      </DialogContent>

      <DialogActions disableSpacing sx={{ px: { xs: 2, sm: 3 }, pt: 1.5, pb: full ? 'max(12px, env(safe-area-inset-bottom))' : 1.5, gap: 1, flexWrap: 'wrap', justifyContent: 'flex-start' }}>
        <Button variant="contained" startIcon={<PostAddRoundedIcon />} onClick={onNewItem}
          sx={{ textTransform: 'none', fontWeight: 700, minHeight: 44, flex: { xs: '1 1 100%', sm: '0 0 auto' } }}>New content on this day</Button>
        <Button variant="outlined" startIcon={<RepeatRoundedIcon />} onClick={onNewPlan} disabled={past}
          sx={{ textTransform: 'none', fontWeight: 700, minHeight: 44, flex: { xs: '1 1 100%', sm: '0 0 auto' } }}>New repeat plan from this day</Button>
        {past && <Typography variant="caption" color="text.secondary" sx={{ flexBasis: { xs: '100%', sm: 'auto' } }}>{REPEAT_FROM_TODAY}</Typography>}
      </DialogActions>
    </Dialog>
  );
}
