/**
 * Is there a previous page to go back to, inside this application?
 *
 * React Router's `BrowserRouter` stores its position in `history.state.idx`, counting from 0 for
 * the entry the tab was opened on. At 0 there is nothing of OURS behind the current page, and
 * `navigate(-1)` would leave the application entirely — landing on whatever the person was looking
 * at before, or on a blank tab. A back button that does that is worse than one that is greyed out,
 * because it looks like it failed.
 *
 * Written as its own function because the interesting cases are the ones that are easy to get
 * wrong and impossible to see: `idx` missing entirely (a history entry this router did not create,
 * such as one pushed by `window.history` directly), and `idx` present but 0.
 */
export function canGoBack(state: unknown): boolean {
  const idx = (state as { idx?: unknown } | null | undefined)?.idx;
  return typeof idx === 'number' && Number.isFinite(idx) && idx > 0;
}
