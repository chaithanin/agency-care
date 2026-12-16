/**
 * Who a promotion goes out to (FR15).
 *
 * FR15's first acceptance clause is a warning about one specific bug: "All agencies cannot
 * accidentally mean only the currently visible search page." That is not a hypothetical here. The
 * agency picker this feature uses is `agencies(search)`, and it ends with `take: 50`. A screen that
 * offered "select all" over what it had loaded would issue 50 promotions, report success, and leave
 * every agency past the fiftieth with nothing — with no error anywhere to say so.
 *
 * So `all` is a WORD the client sends, never a list it assembles. The server resolves it against
 * the master list itself, and these rules decide the rest.
 */

/**
 * The most promotions one request may issue.
 *
 * Over the cap the request is REFUSED with the real count, never trimmed to fit. Trimming is the
 * failure FR15 names: the caller asked for everyone, got some, and was told it worked.
 */
export const AUDIENCE_CAP = 500;

/**
 * `online` and `freelance` (owner, 2026-12-15: "all / online / freelance / a selected list") are
 * words like `all`: a GROUP of the master list, resolved on the server with the same `status:
 * 'active'` filter, never a list the client assembled. Same cap, same refusal over it.
 */
export const AUDIENCE_KINDS = ['all', 'online', 'freelance', 'selected'] as const;
export type AudienceKind = (typeof AUDIENCE_KINDS)[number];
export type AudienceGroup = Exclude<AudienceKind, 'all' | 'selected'>;

export function isAudienceGroup(kind: unknown): kind is AudienceGroup {
  return kind === 'online' || kind === 'freelance';
}

/**
 * The master-list filter for a group, added to `status: 'active'`.
 *
 * Online is the agency's own flag (`isOnline`), set on the agency form. Freelance is its
 * `agencyType`; an agency whose type was never set is in neither group - only in `all`.
 */
export function audienceGroupWhere(kind: AudienceGroup): { isOnline: true } | { agencyType: 'freelance' } {
  return kind === 'online' ? { isOnline: true } : { agencyType: 'freelance' };
}

/** How each word reads in a sentence: "every active <online> agency". */
const GROUP_WORD: Record<AudienceGroup, string> = { online: 'online', freelance: 'freelance' };

export type AgencyRef = { id: string; code: string; name: string };

/** Trim, drop blanks, de-duplicate, keep the order the caller asked in. */
export function normaliseAgencyIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const id = String(raw ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Which of the asked-for agencies exist in the master list, and which do not.
 *
 * `missing` is returned rather than ignored: an id that resolves to nothing means the caller's
 * screen is out of step with the master list — an agency disabled or merged since the page loaded —
 * and issuing 9 promotions when 10 were chosen is exactly the silent shortfall FR15 is about.
 */
export function partitionSelection(
  asked: string[],
  known: AgencyRef[],
): { resolved: AgencyRef[]; missing: string[] } {
  const byId = new Map(known.map((a) => [a.id, a]));
  const resolved: AgencyRef[] = [];
  const missing: string[] = [];
  for (const id of asked) {
    const hit = byId.get(id);
    if (hit) resolved.push(hit);
    else missing.push(id);
  }
  return { resolved, missing };
}

export type AudiencePlan = {
  kind: AudienceKind;
  agencies: AgencyRef[];
  count: number;
  missing: string[];
  overCap: boolean;
  cap: number;
};

/**
 * Turn a resolved agency list into the plan the preview shows and the create obeys.
 *
 * The preview and the create call THIS, so the number somebody reads before pressing Save and the
 * number of promotions that get issued come from one piece of code. Two code paths for "who is in
 * the audience" is how a preview starts lying.
 */
export function planAudience(kind: AudienceKind, agencies: AgencyRef[], missing: string[] = []): AudiencePlan {
  return {
    kind,
    agencies,
    count: agencies.length,
    missing,
    overCap: agencies.length > AUDIENCE_CAP,
    cap: AUDIENCE_CAP,
  };
}

/**
 * One sentence a person can check before they commit.
 *
 * It always states the number, and for `all` it says what "all" was taken to mean, because the
 * whole point of the clause is that "all" is the word people trust without checking.
 */
export function describeAudience(plan: AudiencePlan): string {
  if (plan.count === 0) {
    if (isAudienceGroup(plan.kind)) {
      return `No active ${GROUP_WORD[plan.kind]} agencies in the master list, so there is nothing to issue.`;
    }
    return plan.kind === 'all'
      ? 'No active agencies in the master list, so there is nothing to issue.'
      : 'No agencies selected, so there is nothing to issue.';
  }
  const noun = plan.count === 1 ? 'promotion' : 'promotions';
  const head = isAudienceGroup(plan.kind)
    ? `${plan.count} ${noun}, one for every active ${GROUP_WORD[plan.kind]} agency in the master list`
    : plan.kind === 'all'
    ? `${plan.count} ${noun}, one for every active agency in the master list`
    : `${plan.count} ${noun}, one for each agency you selected`;
  const tail = plan.missing.length
    ? ` ${plan.missing.length} selected ${plan.missing.length === 1 ? 'agency is' : 'agencies are'} no longer in the master list and ${plan.missing.length === 1 ? 'was' : 'were'} left out.`
    : '';
  return `${head}.${tail}`;
}

/** Split the work so one request does not hold a single long transaction open. */
export function chunk<T>(items: T[], size: number): T[][] {
  if (size < 1) throw new Error('chunk size must be at least 1');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
