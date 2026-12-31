import { createContext } from 'react';

/**
 * True inside a task card's bottom row (TaskCard): TaskQuick's buttons then sit in that row beside the
 * card's Open - Start and Done side by side, Comment and Attach next - instead of one full-width button
 * under another (owner, 2026-12-29). Elsewhere (the board's small cards, TaskPipeline) they stay stacked.
 */
export const QuickRow = createContext(false);

/** One size for every button of that row. */
export const ROW_BUTTON = { minHeight: 44, fontSize: 15, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2, px: 1.5, whiteSpace: 'nowrap' as const,
  // never narrower than its words: a button that does not fit goes to the next line instead of spilling over
  minWidth: 'auto' };
