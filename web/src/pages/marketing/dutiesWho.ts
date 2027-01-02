import { textMatches } from '../../utils/textMatch';

/**
 * "Whose duties" on My duties (owner, 2027-01-02, a screenshot of the picker marked: "Here add option to
 * add all or team or marketing team or me or task that is assignment someone"). The owner chose:
 *   All · Team · Marketing team · Me · one person, searched by typing a name;
 *   Team is "People I lead" (the teams whose leader is set to them);
 *   the three groups are for "Managers + leaders" - whoever may pick another person's duties.
 * No React here, so the rules can be tested on their own.
 *
 * The choice is one text, kept in the planner's page state: '' is me, a person's id is theirs, and a
 * group is '@all', '@team' or '@marketing' (a person's id never starts with '@').
 */

export type WhoGroup = 'all' | 'team' | 'marketing';

export const WHO_GROUPS: readonly { key: WhoGroup; label: string; sub: string }[] = [
  { key: 'all', label: 'All', sub: 'Everyone with marketing work, managers too' },
  { key: 'team', label: 'Team', sub: 'The people you lead' },
  { key: 'marketing', label: 'Marketing team', sub: 'Everyone in marketing' },
];

/** The group a choice is, or null for a person (or me). */
export function groupOfWho(who: string | null | undefined): WhoGroup | null {
  const g = who?.startsWith('@') ? who.slice(1) : null;
  return g === 'all' || g === 'team' || g === 'marketing' ? g : null;
}
export const whoOfGroup = (g: WhoGroup) => `@${g}`;

/** What the duties route is asked: a group's, or one person's. */
export const dutiesParams = (who: string, meId: string): { who: WhoGroup } | { userId: string } => {
  const g = groupOfWho(who);
  return g ? { who: g } : { userId: who || meId };
};

export interface WhoPerson { id: string; name: string; photoUrl: string | null; team?: boolean }
export interface WhoOption {
  /** The choice as kept: '' me, an id, '@all'. */
  value: string;
  kind: 'group' | 'me' | 'person';
  label: string;
  sub?: string;
  person?: WhoPerson;
}

/**
 * The choices, in the owner's order: All, Team, Marketing team (only for those who may see a group),
 * Me, then each person - the marketing team first, then the managers, as the list was.
 */
export function whoOptions(people: readonly WhoPerson[], meId: string, groups: boolean): WhoOption[] {
  const me = people.find((p) => p.id === meId);
  const others = [...people.filter((p) => p.team && p.id !== meId), ...people.filter((p) => !p.team && p.id !== meId)];
  return [
    ...(groups ? WHO_GROUPS.map((g): WhoOption => ({ value: whoOfGroup(g.key), kind: 'group', label: g.label, sub: g.sub })) : []),
    { value: '', kind: 'me', label: 'Me', sub: me?.name, person: me ?? { id: meId, name: 'Me', photoUrl: null } },
    ...others.map((p): WhoOption => ({ value: p.id, kind: 'person', label: p.name, sub: p.team ? 'Marketing' : 'Manager', person: p })),
  ];
}

/** The choices a search keeps: every word typed found in the name or the words under it, in any order. */
export const whoFilter = (options: readonly WhoOption[], input: string): WhoOption[] =>
  options.filter((o) => textMatches([o.label, o.sub], input));

/**
 * The choice on screen. A person the planner's list does not have (sent here from the Team tab) is
 * named as the duties reply names them; a group someone may not choose reads as Me.
 */
export function whoValue(options: readonly WhoOption[], who: string, named?: WhoPerson | null): WhoOption {
  const found = options.find((o) => o.value === who);
  if (found) return found;
  if (who && !groupOfWho(who)) return { value: who, kind: 'person', label: named?.name ?? 'Someone', person: named ?? { id: who, name: 'Someone', photoUrl: null } };
  return options.find((o) => o.kind === 'me')!;
}
