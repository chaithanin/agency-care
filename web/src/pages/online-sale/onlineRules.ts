/**
 * The online-lead rules as the pages see them (2026-12-10). The rules themselves, and what each word
 * means, are on the server: api/src/online-sale/lead-rules.rules.ts.
 */
export type RulesMode = 'off' | 'propose' | 'auto';
export type GroupKey = 'thai' | 'russian' | 'foreign' | 'unknown';

export interface LeadRules { mode: RulesMode; team: string[]; targets: Record<GroupKey, string | null> }

export interface RulesPerson { id: string; name: string; position: string }

export interface RulesState {
  rules: LeadRules;
  /** False: nothing saved yet; what is shown is a suggestion, and the rules are off. */
  saved: boolean;
  version: string;
  updatedAt: string | null;
  updatedBy: string | null;
  canEdit: boolean;
  /** Everybody who may be given leads now: active Sales, Closer or Online Sale with a login. */
  people: RulesPerson[];
  /** People the saved rules name who cannot be given leads now. */
  unavailable: { id: string; name: string | null; why: string }[];
  /** What is shown chosen only as a suggestion: 'team', 'russian'. */
  suggested: string[];
  groups: { key: GroupKey; label: string }[];
  loadDays: number;
}

export const MODES: { key: RulesMode; label: string; about: string }[] = [
  { key: 'off', label: 'Off', about: 'Nobody is given a lead by the rules. Leads wait in "No seller yet" for a person to assign them, as before.' },
  { key: 'propose', label: 'Propose only', about: 'A manager opens "Propose sellers", sees whom each lead without a seller would go to, unticks any, and applies.' },
  { key: 'auto', label: 'Automatic on arrival', about: 'Every new online lead without a seller is given by the rules the moment it arrives. "Propose sellers" still works for the older ones.' },
];
export const modeLabel = (m: RulesMode): string => MODES.find((x) => x.key === m)?.label ?? m;

export const POSITION_LABEL: Record<string, string> = { sales: 'Sales', closer: 'Closer', online_sale: 'Online Sale' };

/** What the rules decided for one lead without a seller. Nothing is written until a manager applies it. */
export interface ProposalRow {
  id: string; name: string; arrivedAt: string; origin: string;
  group: GroupKey; groupLabel: string; why: string;
  employeeId: string | null; employeeName: string | null;
  shared: boolean; note: string | null; rule: string;
}
export interface Proposal {
  version: string; mode: RulesMode; kind: 'lead' | 'message';
  /** All leads without a seller now, in this section. */
  waiting: number;
  /** Closed ones among those read: left out. */
  closed: number;
  /** More are waiting than one proposal holds; apply, then propose again. */
  capped: boolean;
  loadDays: number;
  rows: ProposalRow[];
  load: { id: string; name: string; before: number }[];
}
export interface ApplyResult { assigned: number; changed: number; taken: number; bySeller: { id: string; name: string; assigned: number; told: boolean }[] }

/** One apply at a time; the server takes at most 500. */
export const APPLY_CHUNK = 200;

export function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}
