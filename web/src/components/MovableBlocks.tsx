import { useMemo, type ReactNode } from 'react';
import { Box, Button, Stack, Typography, useTheme } from '@mui/material';
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import { useDragOrder } from '../hooks/useDragOrder';
import { usePref } from '../hooks/usePref';
import { isMoved, moveTo, savedOrder } from '../utils/boxOrder';
import { MoveGrip, MoveMenu } from './MoveHandle';

/** One part of a page the reader can move: `render` puts the grip and the Move menu (`handle`) where the part has room for them. */
export interface MovableBlock<K extends string> {
  key: K;
  title: string;
  render: (handle: ReactNode) => ReactNode;
}

/**
 * The parts of a page in the reader's own order (owner, 2026-12-26, of the period box on Agency
 * Report & Score: "Make this also movable now we cannot drag it and move it"; they chose every part
 * of the report). Each part has a grip to drag it by and a Move menu, as the chart boxes do; the
 * order is kept in this browser like a table's columns, and Reset order puts the parts back.
 *
 * The parts carry `data-block-key`, not the chart boxes' `data-drag-key`, so a part carried over the
 * charts is not taken for one of their boxes, and a chart box stays inside its own part.
 */
export default function MovableBlocks<K extends string>({ blocks, pref, what = 'part of the report' }: {
  blocks: readonly MovableBlock<K>[];
  /** Where the order is kept (usePref). */
  pref: string;
  what?: string;
}) {
  const theme = useTheme();
  const sig = blocks.map((b) => b.key).join('|');
  const keys = useMemo(() => sig.split('|') as K[], [sig]);
  const [saved, setSaved] = usePref<string[]>(pref, []);
  const order = useMemo(() => savedOrder<K>(keys, saved), [keys, saved]);
  const drag = useDragOrder<K>({ order, onDone: setSaved, attr: 'data-block-key' });
  const byKey = new Map(blocks.map((b) => [b.key, b]));
  const move = (key: K, to: number) => setSaved(moveTo(order, key, to));
  return (
    <>
      <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1} sx={{ mb: 1 }}>
        <Typography variant="caption" color="text.secondary" sx={{ '& svg': { fontSize: 16, verticalAlign: 'text-bottom' } }}>
          Move a {what} up or down by dragging its <DragIndicatorRoundedIcon aria-hidden />, or with its <MoreVertRoundedIcon aria-hidden /> menu. The order is kept in this browser.
        </Typography>
        {isMoved(keys, order) && (
          <Button size="small" startIcon={<RestartAltRoundedIcon />} onClick={() => setSaved([])}>Reset order</Button>
        )}
      </Stack>
      {drag.order.map((k, i) => {
        const b = byKey.get(k);
        if (!b) return null;
        const held = drag.dragging === k;
        const handle = (
          <Stack direction="row" alignItems="center" sx={{ flexShrink: 0, ml: -0.75, mt: -0.25 }}>
            <MoveGrip label={b.title} noun="part" place={i} count={drag.order.length} dragging={held}
              onGrab={(e) => drag.start(k, e)} onMove={(to) => move(k, to)} />
            <MoveMenu label={b.title} place={i} count={drag.order.length} onMove={(to) => move(k, to)} />
          </Stack>
        );
        return (
          <Box key={k} data-block-key={k}
            sx={held ? {
              // the held part is solid, so what it passes over does not show through it
              position: 'relative', zIndex: 3, borderRadius: 2, bgcolor: 'background.default',
              outline: `2px solid ${theme.palette.primary.main}`, boxShadow: theme.shadows[8],
            } : undefined}>
            {b.render(handle)}
          </Box>
        );
      })}
    </>
  );
}
