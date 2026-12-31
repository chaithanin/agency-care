import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Box, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, type Theme, Typography, useMediaQuery } from '@mui/material';
import { DragDropContext, Draggable, Droppable, type DropResult } from 'react-beautiful-dnd';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import FormatColorResetRoundedIcon from '@mui/icons-material/FormatColorResetRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import {
  MENU_COLORS, type MenuPrefs, isPinned, nudgePin, pinPage, setPageColor, unpinPage,
} from '../utils/menuPrefs';
import { toast } from './toast';

/**
 * Pinned pages and page colours in the left menu (owner, 2026-12-28). The rules and the storage are
 * in utils/menuPrefs.ts and hooks/useMenuPrefs.ts; this is what they look like:
 *
 *   - every page in the menu has a "⋮" at its end: shown on hover or keyboard focus on a computer,
 *     always on a phone, where there is no hover. It opens the page's options: Pin to top / Unpin,
 *     Move up / Move down (for pinned pages; the keyboard and touch way of dragging), and the text
 *     colour.
 *   - pinned pages show under "Pinned" at the top of the menu, as many as the person pins, in the
 *     order they drag them into. They stay in their own group too, so the groups read as before.
 *
 * The browser's own right-click and long-press on a page are left alone: "Open in new tab" stays.
 */

const MORE_CLASS = 'menu-page-more';

/** One menu row: the page's link with its "⋮" laid over the row's end. */
export const NAV_ROW_SX = {
  position: 'relative',
  [`& .${MORE_CLASS}`]: { opacity: 0 },
  // room for the "⋮" only while it shows, so a page's name is not cut short for nothing. Keyboard
  // focus shows it too, but not the focus a closed menu hands back after a mouse click.
  [`&:hover > .MuiListItemButton-root, &:has(:focus-visible) > .MuiListItemButton-root`]: { pr: 4.5 },
  [`&:hover .${MORE_CLASS}, &:has(:focus-visible) .${MORE_CLASS}, & .${MORE_CLASS}[aria-expanded="true"]`]: { opacity: 1 },
  // a phone has no hover: the "⋮" is always there
  '@media (hover: none)': {
    [`& .${MORE_CLASS}`]: { opacity: 1 },
    '& > .MuiListItemButton-root': { pr: 4.5 },
  },
} as const;

/** The "⋮" of one page. It sits beside the link, never inside it, so pressing it does not open the page. */
export function NavMoreButton({ label, open, onOpen }: { label: string; open: boolean; onOpen: (el: HTMLElement) => void }) {
  return (
    <IconButton
      className={MORE_CLASS}
      size="small"
      aria-label={`${label}: pin and colour`}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpen(e.currentTarget); }}
      sx={{
        position: 'absolute', right: 4, top: 'calc(50% - 2px)', transform: 'translateY(-50%)',
        width: 30, height: 30, color: 'text.secondary',
        '&:hover': { bgcolor: 'action.selected', color: 'text.primary' },
      }}
    >
      <MoreVertRoundedIcon fontSize="small" />
    </IconButton>
  );
}

export interface MenuPageTarget { to: string; label: string; anchor: HTMLElement }

/** The options of one page: pin, order, colour. Each choice closes it and is saved at once. */
export function NavEntryMenu({ target, prefs, shownPins, mode, update, onClose }: {
  target: MenuPageTarget | null;
  prefs: MenuPrefs;
  /** The pinned pages as they show, in order, for Move up / Move down. */
  shownPins: string[];
  mode: 'light' | 'dark';
  update: (change: (p: MenuPrefs) => MenuPrefs) => void;
  onClose: () => void;
}) {
  const to = target?.to ?? '';
  const pinned = !!target && isPinned(prefs, to);
  const at = shownPins.indexOf(to);
  const chosen = prefs.colors[to] ?? null;
  // a computer: beside the menu, over the page, so the pages around this one stay in sight.
  // A phone has no room beside the menu, so it opens under the "⋮", inside the screen.
  const beside = useMediaQuery((t: Theme) => t.breakpoints.up('md'));
  const act = (change: (p: MenuPrefs) => MenuPrefs, said?: string) => {
    update(change);
    onClose();
    if (said) toast.success(said);
  };

  return (
    <Menu
      open={!!target}
      anchorEl={target?.anchor}
      onClose={onClose}
      anchorOrigin={beside ? { vertical: 'top', horizontal: 'right' } : { vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={beside ? { vertical: 'top', horizontal: 'left' } : { vertical: 'top', horizontal: 'right' }}
      // solid, not the theme's 86% glass: it opens over the menu's own page names, which read through it
      slotProps={{ paper: { sx: { bgcolor: 'background.paper', maxWidth: 'calc(100vw - 32px)' } } }}
      MenuListProps={{ dense: true, 'aria-label': target ? `${target.label} options` : undefined, sx: { width: 292, maxWidth: '100%', display: 'flex', flexWrap: 'wrap', px: 0.5, py: 0.5 } }}
    >
      {target && [
        <Typography key="title" variant="caption" color="text.secondary" noWrap
          sx={{ width: '100%', px: 2, pt: 0.5, pb: 0.75, fontWeight: 700 }}>
          {target.label}
        </Typography>,
        pinned ? (
          <MenuItem key="unpin" sx={{ width: '100%' }}
            onClick={() => act((p) => unpinPage(p, to), `"${target.label}" is no longer pinned`)}>
            <ListItemIcon><PushPinOutlinedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>Unpin</ListItemText>
          </MenuItem>
        ) : (
          <MenuItem key="pin" sx={{ width: '100%' }}
            onClick={() => act((p) => pinPage(p, to), `"${target.label}" is pinned to the top of the menu`)}>
            <ListItemIcon><PushPinRoundedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>Pin to top</ListItemText>
          </MenuItem>
        ),
        ...(pinned && shownPins.length > 1 ? [
          <MenuItem key="up" sx={{ width: '100%' }} disabled={at <= 0}
            onClick={() => act((p) => nudgePin(p, shownPins, to, -1))}>
            <ListItemIcon><ArrowUpwardRoundedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>Move up</ListItemText>
          </MenuItem>,
          <MenuItem key="down" sx={{ width: '100%' }} disabled={at < 0 || at >= shownPins.length - 1}
            onClick={() => act((p) => nudgePin(p, shownPins, to, 1))}>
            <ListItemIcon><ArrowDownwardRoundedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>Move down</ListItemText>
          </MenuItem>,
        ] : []),
        <Divider key="div" sx={{ width: '100%', my: 0.5 }} />,
        <Typography key="colour" variant="caption" color="text.secondary" sx={{ width: '100%', px: 2, pb: 0.5 }}>
          Text colour
        </Typography>,
        // the swatches are menu items themselves, so the arrow keys reach them like any other choice
        <MenuItem key="none" aria-label="Default colour" selected={!chosen} sx={SWATCH_SX}
          onClick={() => act((p) => setPageColor(p, to, null))}>
          <Box sx={{ ...DOT_SX, bgcolor: 'transparent', border: '1.5px solid', borderColor: 'text.disabled', color: 'text.secondary' }}>
            <FormatColorResetRoundedIcon sx={{ fontSize: 15 }} />
          </Box>
        </MenuItem>,
        ...MENU_COLORS.map((c) => (
          <MenuItem key={c.key} aria-label={c.name} selected={chosen === c.key} sx={SWATCH_SX}
            onClick={() => act((p) => setPageColor(p, to, c.key))}>
            <Box sx={{ ...DOT_SX, bgcolor: c[mode], color: mode === 'dark' ? '#111' : '#fff' }}>
              {chosen === c.key && <CheckRoundedIcon sx={{ fontSize: 16 }} />}
            </Box>
          </MenuItem>
        )),
      ]}
    </Menu>
  );
}

const SWATCH_SX = { minHeight: 0, p: 0.5, mx: 0.25, borderRadius: '50%', '&.Mui-selected': { bgcolor: 'action.selected' } } as const;
const DOT_SX = { width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center' } as const;

/**
 * The Droppable is drawn one frame after its DragDropContext. Under React's StrictMode (the
 * development build) the drag library loses its pages when effects run twice ("Unable to find
 * draggable"); waiting a frame is harmless in production.
 */
function useDragReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => { cancelAnimationFrame(id); setReady(false); };
  }, []);
  return ready;
}

/** "Pinned" at the top of the menu: the pinned pages in their order, dragged to reorder. */
export function PinnedGroup<T extends { to: string }>({ entries, render, onMove }: {
  entries: T[];
  render: (entry: T) => ReactNode;
  /** A page dragged from one place in the list to another. */
  onMove: (from: number, to: number) => void;
}) {
  const ready = useDragReady();
  const box = useRef<HTMLElement | null>(null);
  // a page just pinned is shown: the menu scrolls back to the top, where Pinned is. Without it the
  // browser keeps the menu where it was and a page pinned from far down lands out of sight.
  const seen = useRef(entries.length);
  useEffect(() => {
    if (entries.length > seen.current) box.current?.closest('ul')?.scrollTo({ top: 0, behavior: 'smooth' });
    seen.current = entries.length;
  }, [entries.length]);
  if (!entries.length) return null;
  const onDragEnd = (r: DropResult) => { if (r.destination) onMove(r.source.index, r.destination.index); };
  return (
    <Box component="section" ref={box} aria-label="Pinned pages" sx={{ mb: 0.5 }}>
      <Typography variant="caption" sx={{
        display: 'flex', alignItems: 'center', gap: 0.75, px: 2, pt: 0.6, pb: 0.4,
        fontSize: 13, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', color: 'text.secondary',
      }}>
        <PushPinRoundedIcon sx={{ fontSize: 15 }} /> Pinned
      </Typography>
      <DragDropContext onDragEnd={onDragEnd}>
        {!ready ? entries.map((e) => <Box key={e.to}>{render(e)}</Box>) : (
          <Droppable droppableId="menu-pinned-pages">
            {(drop) => (
              <Box ref={drop.innerRef} {...drop.droppableProps}>
                {entries.map((e, i) => (
                  <Draggable key={e.to} draggableId={e.to} index={i}>
                    {(drag, snap) => (
                      <Box
                        ref={drag.innerRef}
                        {...drag.draggableProps}
                        {...drag.dragHandleProps}
                        // the page's link is the keyboard stop; Move up / Move down are the keyboard's drag
                        tabIndex={-1}
                        sx={snap.isDragging ? { bgcolor: 'background.paper', borderRadius: 2, boxShadow: 4 } : undefined}
                      >
                        {render(e)}
                      </Box>
                    )}
                  </Draggable>
                ))}
                {drop.placeholder}
              </Box>
            )}
          </Droppable>
        )}
      </DragDropContext>
      <Divider sx={{ mt: 0.5, mx: 1 }} />
    </Box>
  );
}
