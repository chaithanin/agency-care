import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip, type SxProps, type Theme } from '@mui/material';
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import VerticalAlignTopRoundedIcon from '@mui/icons-material/VerticalAlignTopRounded';
import VerticalAlignBottomRoundedIcon from '@mui/icons-material/VerticalAlignBottomRounded';

/**
 * The grip a box is dragged by, and its Move menu (owner, 2026-12-26: "we can drag them from their
 * location to rearrange"; the same day, of the period box: "Make this also movable"). One pair for
 * every list a reader orders - the chart boxes, and the parts of Agency Report & Score - so they all
 * move the same way: drag the grip (mouse, pen or finger, hooks/useDragOrder.ts), press its arrow
 * keys, or pick up, down, to the top or to the bottom from the menu.
 *
 * `place` is where the box stands among `count`; `onMove(to)` moves it to place `to`.
 */
interface Where {
  /** The box's name, for the screen reader: "Move Calls and messages". */
  label: string;
  place: number;
  count: number;
  onMove: (to: number) => void;
  sx?: SxProps<Theme>;
}

export function MoveGrip({ label, noun = 'box', place, count, dragging, onGrab, onMove, sx }: Where & {
  /** What is moved, in the tooltip: "Drag to move this box". */
  noun?: string;
  dragging: boolean;
  onGrab: (e: PointerEvent<HTMLElement>) => void;
}) {
  const grip = useRef<HTMLButtonElement>(null);
  const last = count - 1;
  // the grip moves the box with the arrow keys too, for a keyboard
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const to = { ArrowUp: place - 1, ArrowLeft: place - 1, ArrowDown: place + 1, ArrowRight: place + 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0 || to > last || to === place) return;
    onMove(to);
    // the box was moved on the page: the grip keeps the keyboard, so the next arrow moves it again
    setTimeout(() => grip.current?.focus(), 0);
  };
  return (
    <Tooltip title={`Drag to move this ${noun} (or press the arrow keys)`}>
      <IconButton ref={grip} size="small" aria-label={`Move ${label}: drag it, or press the arrow keys`}
        onPointerDown={onGrab} onKeyDown={onKey}
        sx={[{ cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', color: 'text.secondary' }, ...(Array.isArray(sx) ? sx : [sx])]}>
        <DragIndicatorRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

export function MoveMenu({ label, place, count, onMove, sx }: Where) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const last = count - 1;
  const go = (to: number) => { setMenu(null); onMove(to); };
  return (
    <>
      <IconButton size="small" aria-label={`Move ${label}`} aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)}
        sx={[{ color: 'text.secondary' }, ...(Array.isArray(sx) ? sx : [sx])]}>
        <MoreVertRoundedIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem disabled={place === 0} onClick={() => go(place - 1)}>
          <ListItemIcon><ArrowUpwardRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move up</ListItemText>
        </MenuItem>
        <MenuItem disabled={place === last} onClick={() => go(place + 1)}>
          <ListItemIcon><ArrowDownwardRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move down</ListItemText>
        </MenuItem>
        <MenuItem disabled={place === 0} onClick={() => go(0)}>
          <ListItemIcon><VerticalAlignTopRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move to the top</ListItemText>
        </MenuItem>
        <MenuItem disabled={place === last} onClick={() => go(last)}>
          <ListItemIcon><VerticalAlignBottomRoundedIcon fontSize="small" /></ListItemIcon><ListItemText>Move to the bottom</ListItemText>
        </MenuItem>
      </Menu>
    </>
  );
}
