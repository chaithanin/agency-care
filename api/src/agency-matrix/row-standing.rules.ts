import { sellerRoles, type SellerRole, type SellerRow } from '../assignment/agency-sellers.rules';

/**
 * Whose agency each row of a seller's Agency Matrix is (owner, 2026-12-27: sales asked why their
 * Matrix shows agencies that are not on their list - "show that this agency is not under their list
 * but mention what they should follow").
 *
 * A seller's grid lists the agencies they look after (main seller or co-seller), and then every
 * agency that has a task for them in these days (owner, 2026-12-05: a task under an agency shows on
 * the Matrix of everybody on it) - for instance the follow-up after an office visit the seller was
 * part of, at an agency another seller looks after. Those rows looked like the seller's own. Now each
 * row says where it stands:
 *
 * - `own`    on the seller's list (they are its main seller, or hold its row in some other way);
 * - `co`     on the seller's list as a co-seller (an agency can have several, 2026-12-28) - the
 *            main seller plans the visits;
 * - `follow` NOT on the seller's list: another seller looks after it (or nobody does), and it is on
 *            the grid only because of work for this seller to follow up: the tasks in `follow`, and/or
 *            an onboarding they run or took part in (`onboarding`, 2026-12-10: their onboardings show
 *            on their Matrix, even at an agency that is not theirs).
 *
 * `sellers` is who looks after the agency, main seller first, then every co-seller, each once, with
 * ids so the page can draw faces.
 * It is left out when the sellers could not be read (the grid still opens), and is empty when the
 * agency really has no seller.
 *
 * No I/O: the service reads the rows and hands them here.
 */

export type RowStanding = 'own' | 'co' | 'follow';

export interface RowSeller {
  employeeId: string;
  name: string;
  seat: SellerRole;
}

/** A task that brings an agency that is not the seller's own onto their grid. `dueDate` is yyyy-mm-dd. */
export interface FollowTask {
  taskId: string;
  title: string;
  dueDate: string;
  customerName: string | null;
  done: boolean;
}

export interface RowInfo {
  standing: RowStanding;
  sellers?: RowSeller[];
  follow?: FollowTask[];
  /** A `follow` row only: the seller runs, or took part in, this agency's onboarding. */
  onboarding?: true;
}

/** When the name of a seller is not known. */
export const SELLER_UNKNOWN_NAME = 'Unknown seller';

/**
 * Each grid row's standing.
 *
 * `listed` holds the agencies on the viewer's own list (their active assignment rows); every other
 * agency on the grid is a `follow` row. `sellerRows` are the active assignment rows of the agencies
 * on the grid, or null when they could not be read. `tasks` are the viewer's tasks in the window;
 * only those of `follow` rows are kept, each once, soonest first. `onboarding` holds the agencies of
 * the seller's onboardings.
 */
export function rowStandings<T extends SellerRow & { agencyId: string }>(input: {
  viewerId: string;
  agencyIds: readonly string[];
  listed: ReadonlySet<string>;
  sellerRows: readonly T[] | null;
  names: ReadonlyMap<string, string>;
  tasks: readonly (FollowTask & { agencyId: string })[];
  onboarding?: ReadonlySet<string>;
}): Map<string, RowInfo> {
  const byAgency = new Map<string, T[]>();
  for (const r of input.sellerRows ?? []) byAgency.set(r.agencyId, [...(byAgency.get(r.agencyId) ?? []), r]);
  const out = new Map<string, RowInfo>();
  for (const agencyId of input.agencyIds) {
    if (out.has(agencyId)) continue;
    const { main, cos } = sellerRoles(byAgency.get(agencyId) ?? []);
    const sellers: RowSeller[] = [];
    const named = new Set<string>();
    for (const [r, seat] of [[main, 'main'] as const, ...cos.map((c) => [c, 'co'] as const)]) {
      if (!r || named.has(r.employeeId)) continue;
      named.add(r.employeeId);
      sellers.push({ employeeId: r.employeeId, name: input.names.get(r.employeeId)?.trim() || SELLER_UNKNOWN_NAME, seat });
    }
    const known = input.sellerRows ? { sellers } : {};
    if (input.listed.has(agencyId)) {
      const viewerIsCo = main?.employeeId !== input.viewerId && cos.some((c) => c.employeeId === input.viewerId);
      out.set(agencyId, { standing: viewerIsCo ? 'co' : 'own', ...known });
      continue;
    }
    const seen = new Set<string>();
    const follow = input.tasks
      .filter((t) => t.agencyId === agencyId && !seen.has(t.taskId) && seen.add(t.taskId))
      .map(({ taskId, title, dueDate, customerName, done }) => ({ taskId, title, dueDate, customerName, done }))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
    out.set(agencyId, { standing: 'follow', ...known, follow, ...(input.onboarding?.has(agencyId) ? { onboarding: true as const } : {}) });
  }
  return out;
}
