/**
 * The order of boxes a reader arranges by dragging them (owner, 2026-12-26, the charts on Agency
 * Report & Score: "we can move the boxes of graph here up and down, we can drag them from their
 * location to rearrange the graph according to what we want to see"). The order is the reader's own,
 * kept in the browser (usePref) like a table's columns. Pure; hooks/useDragOrder.ts does the dragging.
 */

/**
 * The boxes in the reader's order: the saved keys that are still boxes, in that order, then every box
 * not in it (one added later, say) in the page's own order. A saved key that is no box any more is
 * dropped, so an old order never hides a box or leaves a gap.
 */
export function savedOrder<K extends string>(keys: readonly K[], saved: readonly string[] | null | undefined): K[] {
  const known = new Set<string>(keys);
  const first = [...new Set((Array.isArray(saved) ? saved : []).filter((k) => known.has(k)))] as K[];
  const placed = new Set<string>(first);
  return [...first, ...keys.filter((k) => !placed.has(k))];
}

/** `order` with `key` moved to place `to` (counted in `order`; past either end is that end). */
export function moveTo<K extends string>(order: readonly K[], key: K, to: number): K[] {
  if (!order.includes(key)) return [...order];
  const rest = order.filter((k) => k !== key);
  const at = Math.max(0, Math.min(rest.length, Math.round(to)));
  return [...rest.slice(0, at), key, ...rest.slice(at)];
}

/** `order` with `key` taking the place of `target`, as a box dragged onto another one does. */
export function moveOnto<K extends string>(order: readonly K[], key: K, target: K): K[] {
  const to = order.indexOf(target);
  return to < 0 || key === target ? [...order] : moveTo(order, key, to);
}

/** The boxes are not in the page's own order (so "Reset order" means something). */
export const isMoved = (keys: readonly string[], order: readonly string[]) => order.join('|') !== keys.join('|');
