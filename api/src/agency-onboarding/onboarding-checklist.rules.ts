/**
 * The Onboarding checklist topics, as managers keep them (owner, 2026-12-15, #44: "editable checklist
 * topics"). No I/O here: the service reads the rows, these decide what they mean.
 *
 * The topics used to be fixed in code (onboarding-catalogue.ts CHECKLIST_ITEMS). They now live in
 * `onboarding_checklist_topics`, seeded from that list with the SAME keys. A tick is stored on the
 * onboarding under the topic's key (`agency_onboarding_phases.checklist`), so:
 *
 *   rename    changes the label, never the key: every tick stays on its topic
 *   reorder   changes `sort_order` only
 *   retire    hides the topic and takes it out of the mandatory count; its ticks are left where they
 *             are, and restoring it brings them back
 *   add       gets a new key; nobody has ticked it yet
 *
 * Nothing here, or anywhere else, rewrites an onboarding's ticks.
 *
 * While the table is missing or empty (the first boot, before the migration has run) the fixed list
 * is used, so the page never loses its checklist.
 */
import { randomBytes } from 'crypto';
import { CHECKLIST_ITEMS, ChecklistItem, ONBOARDING_PHASES } from './onboarding-catalogue';

/** A row of `onboarding_checklist_topics`, as read. */
export interface ChecklistTopicRow {
  id: string;
  key: string;
  label: string;
  phase: number;
  section: string | null;
  mandatory: boolean;
  sortOrder: number;
  retiredAt: Date | string | null;
}

/** The phases a topic can be on: all seven. The fixed list only had 2-6. */
export const TOPIC_PHASES = ONBOARDING_PHASES.map((p) => p.no);
export const MAX_LABEL = 160;
export const MAX_SECTION = 80;

/** The seeded order: ten apart, so the fixed list keeps its order and a topic can go between two. */
export const SEED_ORDER_STEP = 10;

const byPlace = (a: ChecklistTopicRow, b: ChecklistTopicRow) =>
  a.phase - b.phase || a.sortOrder - b.sortOrder || a.label.localeCompare(b.label);

/**
 * The topics an onboarding is checked against: the live ones, by phase then order. No rows at all (the
 * table is not there yet, or a test double has none) is the fixed list. Retiring every topic still
 * leaves rows, so it is not mistaken for that.
 */
export function activeTopics(rows: ChecklistTopicRow[] | null | undefined): ChecklistItem[] {
  if (!Array.isArray(rows) || rows.length === 0) return CHECKLIST_ITEMS;
  return [...rows]
    .filter((r) => !r.retiredAt)
    .sort(byPlace)
    .map((r) => ({
      key: r.key, label: r.label, phase: r.phase, mandatory: !!r.mandatory,
      ...(r.section ? { section: r.section } : {}),
    }));
}

/** Every topic, retired ones too, as the editor lists them. */
export function editorRows(rows: ChecklistTopicRow[]) {
  return [...rows].sort(byPlace).map((r) => ({
    id: r.id, key: r.key, label: r.label, phase: r.phase, section: r.section ?? null,
    mandatory: !!r.mandatory, sortOrder: r.sortOrder, retired: !!r.retiredAt,
  }));
}

/** A key for a new topic. Never shown; it only has to be unique and stay the same. */
export const newTopicKey = () => `topic_${randomBytes(6).toString('hex')}`;

export interface TopicPatch {
  label?: string;
  phase?: number;
  section?: string | null;
  mandatory?: boolean;
  retired?: boolean;
}

const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/**
 * What a create or an edit may change, checked. Returns the clean patch, or the reason it is refused
 * in a sentence a manager can act on. A create needs a label and a phase; an edit only what it sends.
 */
export function cleanTopicInput(body: unknown, creating: boolean): { patch: TopicPatch } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const patch: TopicPatch = {};
  if (creating || b.label !== undefined) {
    const label = text(b.label);
    if (!label) return { error: 'Give the topic a name' };
    if (label.length > MAX_LABEL) return { error: `Keep the name under ${MAX_LABEL} characters` };
    patch.label = label;
  }
  if (creating || b.phase !== undefined) {
    const phase = Number(b.phase);
    if (!TOPIC_PHASES.includes(phase)) return { error: 'Choose a phase from 1 to 7' };
    patch.phase = phase;
  }
  if (b.section !== undefined) {
    const section = text(b.section);
    if (section.length > MAX_SECTION) return { error: `Keep the section under ${MAX_SECTION} characters` };
    patch.section = section || null;
  }
  if (b.mandatory !== undefined) patch.mandatory = b.mandatory === true;
  if (!creating && b.retired !== undefined) patch.retired = b.retired === true;
  if (!creating && Object.keys(patch).length === 0) return { error: 'Nothing to change' };
  return { patch };
}

/**
 * The new order of one phase's topics. `ids` must be every topic of that phase, each once - a partial
 * list would leave the others where they were and two topics on the same place.
 */
export function orderPlan(
  rows: { id: string; phase: number }[], phase: number, ids: unknown,
): { order: { id: string; sortOrder: number }[] } | { error: string } {
  if (!TOPIC_PHASES.includes(phase)) return { error: 'Choose a phase from 1 to 7' };
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const inPhase = rows.filter((r) => r.phase === phase).map((r) => r.id);
  const same = list.length === inPhase.length && new Set(list).size === list.length && list.every((id) => inPhase.includes(id));
  if (!same) return { error: 'The list has changed since it was opened. Close it and try again' };
  return { order: list.map((id, i) => ({ id, sortOrder: (i + 1) * SEED_ORDER_STEP })) };
}

/** The place at the end of a phase, for a new topic or one moved there. */
export function endOf(rows: { phase: number; sortOrder: number }[], phase: number): number {
  const last = rows.filter((r) => r.phase === phase).reduce((m, r) => Math.max(m, r.sortOrder), 0);
  return last + SEED_ORDER_STEP;
}

/** What a change did, in the words the History shows: one line per field that moved. */
export function topicChanges(before: ChecklistTopicRow, patch: TopicPatch): { field: string; before: unknown; after: unknown }[] {
  const out: { field: string; before: unknown; after: unknown }[] = [];
  if (patch.label !== undefined && patch.label !== before.label) out.push({ field: 'Name', before: before.label, after: patch.label });
  if (patch.phase !== undefined && patch.phase !== before.phase) out.push({ field: 'Phase', before: before.phase, after: patch.phase });
  if (patch.section !== undefined && (patch.section ?? null) !== (before.section ?? null)) {
    out.push({ field: 'Section', before: before.section ?? null, after: patch.section ?? null });
  }
  if (patch.mandatory !== undefined && patch.mandatory !== !!before.mandatory) {
    out.push({ field: 'Required', before: before.mandatory ? 'Yes' : 'No', after: patch.mandatory ? 'Yes' : 'No' });
  }
  if (patch.retired !== undefined && patch.retired !== !!before.retiredAt) {
    out.push({ field: 'Status', before: before.retiredAt ? 'Retired' : 'In use', after: patch.retired ? 'Retired' : 'In use' });
  }
  return out;
}
