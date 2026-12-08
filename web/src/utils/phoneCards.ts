import type { SxProps } from '@mui/material';

/**
 * Table styles for a phone: each row is a card. A wide table keeps what the seller wrote outside a
 * phone's screen, and that text is what the row is opened for (2026-12-08).
 *
 * `title` is the column shown first on a line of its own, `text` the one that gets the full width
 * below the rest; both count from 1. Use it under a breakpoint: `[t.breakpoints.down('sm')]`.
 */
export const phoneCards = (title: number, text: number) => ({
  display: 'block', minWidth: 0,
  '& thead': { display: 'none' },
  '& tbody': { display: 'block' },
  '& tbody tr': { display: 'flex', flexWrap: 'wrap', columnGap: 1, py: 1, borderBottom: 1, borderColor: 'divider' },
  '& tbody td': { display: 'block', border: 0, px: 0.5, py: 0.25, width: 'auto', minWidth: 0 },
  [`& tbody td:nth-of-type(${title})`]: { order: -1, flexBasis: '100%', fontWeight: 600 },
  [`& tbody td:nth-of-type(${text})`]: { order: 1, flexBasis: '100%' },
  // "nothing here" is one cell over the whole table
  '& tbody td:only-of-type': { flexBasis: '100%' },
}) satisfies SxProps;
