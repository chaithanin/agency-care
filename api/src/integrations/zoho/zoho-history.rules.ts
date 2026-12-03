/**
 * Stages 3 and 4 of the Zoho → Online Lead plan (owner, 2026-11-27: "do Zoho stages 3 and 4"),
 * the rules. No I/O.
 *
 *  - Stage 3: Zoho's calls, meetings, tasks, notes and deals are COPIED into `zoho_activities` and
 *    shown read-only on the customer. Never turned into Agency Care tasks (10,367 of them would
 *    flood My Day) or deals (Agency Care and Mango own deals) — plan section 2.
 *  - Stage 4: every 30 minutes, the leads, contacts and activities Zoho changed since the last run
 *    are read and applied with the SAME rules as the import (decision 5: one way; nothing is ever
 *    sent back to Zoho; the token cannot write).
 *
 * Zoho facts used (COQL docs re-read 27 Nov): Calls, Events, Tasks and Deals are COQL modules,
 * Notes is not (read through the list API instead); an activity's lead is `'What_Id->Leads.id'`,
 * one module per query; a lookup comes back as its id only; paging by `id > last` is allowed; a
 * DateTime filter takes ISO 8601 with an offset.
 */

export type HistoryModule = 'Calls' | 'Events' | 'Tasks' | 'Deals' | 'Notes';
export const HISTORY_MODULES: readonly HistoryModule[] = ['Calls', 'Events', 'Tasks', 'Deals', 'Notes'];
/** The COQL ones; Notes goes through the list API. */
export type CoqlHistoryModule = Exclude<HistoryModule, 'Notes'>;

/** What the customer page calls each one (Zoho's "Events" are its meetings). */
export const MODULE_LABEL: Record<HistoryModule, string> = {
  Calls: 'Call', Events: 'Meeting', Tasks: 'Task', Deals: 'Zoho deal', Notes: 'Note',
};

/**
 * The fields read per module — only what the customer page shows. `optional` ones are dropped
 * when the module does not have them (read from Zoho's field list first) or when Zoho refuses the
 * query with them, so one missing field cannot stop the whole history.
 */
export const HISTORY_FIELDS: Record<CoqlHistoryModule, { fields: string[]; optional: string[] }> = {
  Calls: {
    fields: ['Subject', 'Call_Type', 'Call_Start_Time', 'Call_Duration', 'Call_Duration_in_seconds', 'Call_Result', 'Description', 'Owner', 'Created_Time', 'Modified_Time'],
    optional: ['Call_Duration', 'Call_Duration_in_seconds', 'Call_Result', 'Description'],
  },
  Events: {
    fields: ['Event_Title', 'Start_DateTime', 'End_DateTime', 'Venue', 'Description', 'Owner', 'Created_Time', 'Modified_Time'],
    optional: ['End_DateTime', 'Venue', 'Description'],
  },
  Tasks: {
    fields: ['Subject', 'Due_Date', 'Status', 'Priority', 'Description', 'Owner', 'Created_Time', 'Modified_Time'],
    optional: ['Priority', 'Description'],
  },
  Deals: {
    fields: ['Deal_Name', 'Stage', 'Amount', 'Closing_Date', 'Contact_Name', 'Description', 'Owner', 'Created_Time', 'Modified_Time'],
    optional: ['Amount', 'Closing_Date', 'Description'],
  },
};
export const NOTE_FIELDS = ['Note_Title', 'Note_Content', 'Parent_Id', 'Owner', 'Created_Time', 'Modified_Time'] as const;

/**
 * Which parent each COQL module is read through. An activity belongs to a lead through What_Id,
 * to a contact (a converted lead) through Who_Id; a deal names its contact.
 */
export const LINKS: Record<CoqlHistoryModule, ('Leads' | 'Contacts')[]> = {
  Calls: ['Contacts', 'Leads'],
  Events: ['Contacts', 'Leads'],
  Tasks: ['Contacts', 'Leads'],
  Deals: ['Contacts'],
};

/** The select column and the "has one" condition for a module's parent link. */
export function linkColumn(module: CoqlHistoryModule, via: 'Leads' | 'Contacts'): string {
  if (module === 'Deals') return 'Contact_Name';
  return via === 'Leads' ? `'What_Id->Leads.id'` : 'Who_Id';
}

/** The fields a module will be asked for: wanted ∩ what Zoho says the module has (all, when unknown). */
export function pickFields(module: CoqlHistoryModule, available: Set<string> | null, drop: Set<string> = new Set()): string[] {
  const { fields, optional } = HISTORY_FIELDS[module];
  return fields.filter((f) => !drop.has(f) && (!available || available.has(f) || !optional.includes(f)));
}

/**
 * COQL `where` with every condition joined by AND. Zoho needs brackets once there are more than
 * two (found 26 Nov: `a and b and c` is refused), so they nest pairwise: `((a and b) and c)`.
 */
export function coqlWhere(conds: string[]): string {
  const c = conds.filter(Boolean);
  if (c.length <= 2) return c.join(' and ');
  return c.slice(1).reduce((acc, x) => `(${acc} and ${x})`, c[0]);
}

/** A Date as the literal COQL wants, in Bangkok time: '2026-11-27T10:00:00+07:00'. */
export function zohoDateTime(d: Date): string {
  const shifted = new Date(d.getTime() + 7 * 3600_000);
  return `${shifted.toISOString().slice(0, 19)}+07:00`;
}

/** Re-read a little before the last run: a record saved while the last read was running is not missed. */
export const SYNC_OVERLAP_MS = 10 * 60_000;
export function readSince(cursor: Date): Date {
  return new Date(cursor.getTime() - SYNC_OVERLAP_MS);
}

/**
 * Where the first sync starts: the last completed import, less an hour (the import read Zoho before
 * it wrote its batch row). Re-reading a record the import already has is harmless — it is
 * recognised by its Zoho id and only fills blanks.
 */
export function firstCursor(lastImportAt: Date | null): Date | null {
  return lastImportAt ? new Date(lastImportAt.getTime() - 3600_000) : null;
}

export interface ActivityRow {
  module: HistoryModule;
  zohoId: string;
  /** `zoho:Leads:<id>`, `zoho:Contacts:<id>` or `zoho:Deals:<id>` (a note on a deal). */
  parentRef: string | null;
  title: string | null;
  body: string | null;
  kind: string | null;
  status: string | null;
  occurredAt: Date | null;
  durationSec: number | null;
  amount: number | null;
  zohoOwner: string | null;
  zohoCreatedAt: Date | null;
  zohoModifiedAt: Date | null;
}

type Raw = Record<string, unknown>;
const TITLE_MAX = 300;
const BODY_MAX = 4000;

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function idOf(v: unknown): string | null {
  if (typeof v === 'string' || typeof v === 'number') return /^\d+$/.test(String(v)) ? String(v) : null;
  if (v && typeof v === 'object' && 'id' in v) return idOf((v as Raw).id);
  return null;
}

/** A Zoho date-time or date. A bare date ('2026-11-20') is that day at Bangkok midnight. */
export function when(v: unknown): Date | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00+07:00`) : new Date(s);
  return Number.isFinite(d.getTime()) ? d : null;
}

/** Zoho writes call length as "mm:ss" or "hh:mm:ss", and sometimes as a number of seconds. */
export function durationSeconds(seconds: unknown, clock: unknown): number | null {
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds);
  if (typeof seconds === 'string' && /^\d+$/.test(seconds.trim())) return Number(seconds.trim());
  if (typeof clock !== 'string') return null;
  const parts = clock.trim().split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  return parts.map(Number).reduce((acc, p) => acc * 60 + p, 0);
}

/** The parent of a row read through COQL, by the link it was read through. */
export function coqlParentRef(module: CoqlHistoryModule, via: 'Leads' | 'Contacts', d: Raw): string | null {
  let id: string | null;
  if (module === 'Deals') id = idOf(d.Contact_Name);
  else if (via === 'Leads') id = idOf(d["What_Id->Leads.id"]) ?? idOf(d["What_Id->Leads"]) ?? idOf(d.What_Id);
  else id = idOf(d.Who_Id);
  return id ? `zoho:${via}:${id}` : null;
}

/**
 * The parent of a note from the list API: `$se_module` names its module (older answers), or
 * Parent_Id.module does. When neither comes back (27 Nov 2026: the first load joined 0 of 1,538
 * notes to a customer — asking for named `fields` leaves `$se_module` out), the parent's id alone
 * is kept as `zoho:*:<id>`; Zoho record ids are unique across modules, so the relink matches it
 * against leads, contacts and deals.
 */
export const ANY_MODULE = '*';
export function noteParentRef(d: Raw): string | null {
  const parent = (d.Parent_Id ?? null) as Raw | null;
  const mod = typeof d.$se_module === 'string' ? d.$se_module
    : typeof (parent?.module as Raw | undefined)?.api_name === 'string' ? String((parent!.module as Raw).api_name) : null;
  const id = idOf(parent);
  if (!id) return null;
  return mod && /^[A-Za-z_]+$/.test(mod) ? `zoho:${mod}:${id}` : `zoho:${ANY_MODULE}:${id}`;
}

export function toActivityRow(module: HistoryModule, d: Raw, parentRef: string | null, names: Map<string, string>): ActivityRow | null {
  const zohoId = idOf(d.id);
  if (!zohoId) return null;
  const owner = (d.Owner ?? null) as Raw | null;
  const ownerId = idOf(owner);
  const base = {
    module, zohoId, parentRef,
    zohoOwner: typeof owner?.name === 'string' ? owner.name : ownerId ? names.get(ownerId) ?? null : null,
    zohoCreatedAt: when(d.Created_Time),
    zohoModifiedAt: when(d.Modified_Time),
    durationSec: null as number | null,
    amount: null as number | null,
  };
  switch (module) {
    case 'Calls':
      return {
        ...base, title: text(d.Subject, TITLE_MAX), body: text(d.Description, BODY_MAX),
        kind: text(d.Call_Type, 40), status: text(d.Call_Result, 80),
        occurredAt: when(d.Call_Start_Time) ?? base.zohoCreatedAt,
        durationSec: durationSeconds(d.Call_Duration_in_seconds, d.Call_Duration),
      };
    case 'Events': {
      const start = when(d.Start_DateTime);
      const end = when(d.End_DateTime);
      return {
        ...base, title: text(d.Event_Title, TITLE_MAX), body: text(d.Description, BODY_MAX),
        kind: text(d.Venue, 120), status: null,
        occurredAt: start ?? base.zohoCreatedAt,
        durationSec: start && end && end > start ? Math.round((end.getTime() - start.getTime()) / 1000) : null,
      };
    }
    case 'Tasks':
      return {
        ...base, title: text(d.Subject, TITLE_MAX), body: text(d.Description, BODY_MAX),
        kind: text(d.Priority, 40), status: text(d.Status, 60),
        occurredAt: when(d.Due_Date) ?? base.zohoCreatedAt,
      };
    case 'Deals': {
      const amount = typeof d.Amount === 'number' && Number.isFinite(d.Amount) ? d.Amount : null;
      return {
        ...base, title: text(d.Deal_Name, TITLE_MAX), body: text(d.Description, BODY_MAX),
        kind: null, status: text(d.Stage, 80), amount,
        occurredAt: when(d.Closing_Date) ?? base.zohoCreatedAt,
      };
    }
    case 'Notes':
      return {
        ...base, title: text(d.Note_Title, TITLE_MAX), body: text(d.Note_Content, BODY_MAX),
        kind: null, status: null, occurredAt: base.zohoCreatedAt,
      };
  }
}

/** What one sync run did — the counts shown on the Zoho page. */
export interface SyncResult {
  /** `webhook`: one record Zoho pushed (2026-12-03); it never becomes the page's "last run" */
  trigger: 'cron' | 'manual' | 'webhook';
  startedAt: string;
  finishedAt?: string;
  since: string;
  leads: { read: number; created: number; linked: number; updated: number; review: number; skippedDuplicated: number };
  activities: Record<string, number>;
  batchId: string | null;
  ok: boolean;
  error?: string;
  warnings: string[];
}

export function emptyResult(trigger: SyncResult['trigger'], startedAt: Date, since: Date): SyncResult {
  return {
    trigger, startedAt: startedAt.toISOString(), since: since.toISOString(),
    leads: { read: 0, created: 0, linked: 0, updated: 0, review: 0, skippedDuplicated: 0 },
    activities: {}, batchId: null, ok: false, warnings: [],
  };
}
