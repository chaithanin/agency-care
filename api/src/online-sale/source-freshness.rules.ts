/**
 * "Now data is not synced" (2026-12-08). Nothing on the Online pages said when each source last
 * delivered, so an old list and a broken connection looked the same. For each source: when it was last
 * read, when something last came, how much it brought in seven days, and what is wrong, in plain words.
 * No I/O here.
 */
export type SourceState = 'ok' | 'warning' | 'error' | 'off';
export interface SourceFreshness {
  key: string; label: string; state: SourceState;
  /** The last time Agency Care read this source (null: it is not read, it sends by itself). */
  checkedAt: Date | null;
  /** The last lead or message that came from it. */
  deliveredAt: Date | null;
  /** New records in the last seven days; null when they could not be counted. */
  leads7: number | null; messages7: number | null;
  /** What the last read did, or how the source works. */
  note: string;
  problem: string | null;
}

export interface Brought { leads: number; messages: number; lastAt: Date | null }
const MIN = 60_000;

/** An error as the person reading the page can use it. The words of the service stay, shortened. */
export function plainProblem(source: string, error: string | null | undefined): string {
  const e = (error ?? '').replace(/\s+/g, ' ').trim();
  const detail = e ? ` (${e.length > 140 ? `${e.slice(0, 139)}…` : e})` : '';
  if (/\b(401|403)\b|auth|token|expired|invalid_(code|grant|client)|refresh|permission/i.test(e)) return `${source} refused the connection. An administrator has to connect it again in Settings.${detail}`;
  if (/\b429\b|rate.?limit|too many requests/i.test(e)) return `${source} was asked too often. The next run tries again by itself.${detail}`;
  if (/timeout|timed out|network|ECONN|ENOTFOUND|fetch failed|aborted|\b5\d\d\b/i.test(e)) return `${source} could not be reached. The next run tries again by itself.${detail}`;
  return `The last read of ${source} failed.${detail}`;
}

/** Longer without a run than three of its intervals: the schedule itself has stopped. */
const stalled = (last: Date | null, everyMinutes: number, now: Date) => !last || now.getTime() - last.getTime() > 3 * everyMinutes * MIN;

export interface ZohoInput {
  connected: boolean; status: string | null; lastError: string | null; syncEnabled: boolean; disabledOnServer: boolean; lastSyncAt: Date | null;
  result: { ok?: boolean; error?: string; leads?: { read?: number; created?: number; linked?: number; updated?: number; review?: number }; warnings?: string[] } | null;
}
export function zohoFreshness(z: ZohoInput, b: Brought | null, now: Date): SourceFreshness {
  const l = z.result?.leads;
  const base = {
    key: 'zoho', label: 'Zoho', checkedAt: z.lastSyncAt, deliveredAt: b?.lastAt ?? null, leads7: b?.leads ?? null, messages7: b?.messages ?? null,
    note: l && z.result?.ok ? `Last read: ${l.read ?? 0} changed, ${l.created ?? 0} new, ${l.linked ?? 0} joined to a customer${l.review ? `, ${l.review} to review` : ''}` : 'Read every 30 minutes',
  };
  if (!z.connected) return { ...base, state: 'off', problem: 'Zoho is not connected.' };
  if (z.disabledOnServer) return { ...base, state: 'off', problem: 'The Zoho sync is turned off on the server.' };
  if (z.status !== 'active') return { ...base, state: 'error', problem: plainProblem('Zoho', z.lastError) };
  if (!z.syncEnabled) return { ...base, state: 'off', problem: 'Zoho is connected, but its automatic sync is switched off.' };
  if (z.result && z.result.ok === false) return { ...base, state: 'error', problem: plainProblem('Zoho', z.result.error) };
  if (stalled(z.lastSyncAt, 30, now)) return { ...base, state: 'warning', problem: 'Zoho has not been read for over an hour and a half. It should be read every 30 minutes.' };
  const warned = z.result?.warnings ?? [];
  if (warned.length) return { ...base, state: 'warning', problem: `The last read of Zoho left something out: ${warned[0].slice(0, 140)}${warned.length > 1 ? ` (and ${warned.length - 1} more)` : ''}` };
  return { ...base, state: 'ok', problem: null };
}

export interface MetaInput {
  connected: boolean; status: string | null; lastError: string | null; disabledOnServer: boolean;
  /** Pages switched on for Lead Ads; null when they could not be counted. */
  pages: number | null;
  checkedAt: Date | null;
  /** False when the time of the last read could not be looked up: then nothing is said about it. */
  checkedKnown: boolean;
}
export interface FormEvents { lastAt: Date | null; failed7: number; lastError: string | null }
export function leadAdsFreshness(which: 'facebook' | 'instagram', m: MetaInput, ev: FormEvents | null, b: Brought | null, now: Date): SourceFreshness {
  const label = which === 'facebook' ? 'Facebook Lead Ads' : 'Instagram Lead Ads';
  const base = {
    key: which === 'facebook' ? 'fb_lead_ads' : 'ig_lead_ads', label, checkedAt: m.checkedAt, deliveredAt: ev?.lastAt ?? null,
    leads7: b?.leads ?? null, messages7: b?.messages ?? null, note: 'Sent when a form is filled in, and read again every 15 minutes',
  };
  if (!m.connected) return { ...base, state: 'off', problem: 'Meta is not connected.' };
  if (m.disabledOnServer) return { ...base, state: 'off', problem: 'Lead Ads are turned off on the server.' };
  if (m.status !== 'active') return { ...base, state: 'error', problem: plainProblem('Meta', m.lastError) };
  if (m.pages === 0) return { ...base, state: 'off', problem: 'No Facebook Page is switched on for Lead Ads.' };
  if (ev?.failed7) return { ...base, state: 'error', problem: `${ev.failed7} ${ev.failed7 === 1 ? 'lead' : 'leads'} of the last 7 days could not be saved yet; each is tried again.${ev.lastError ? ` (${ev.lastError.slice(0, 140)})` : ''}` };
  if (m.checkedKnown && stalled(m.checkedAt, 15, now)) return { ...base, state: 'warning', problem: 'The forms have not been read for over 45 minutes. They should be read every 15 minutes.' };
  return { ...base, state: 'ok', problem: null };
}

export function whatsappFreshness(m: MetaInput & { numbers: number | null }, lastMessageAt: Date | null, messages7: number | null, b: Brought | null): SourceFreshness {
  const base = {
    key: 'whatsapp', label: 'WhatsApp', checkedAt: null, deliveredAt: lastMessageAt, leads7: b?.leads ?? null, messages7: b?.messages ?? null,
    note: messages7 === null ? 'WhatsApp sends each message by itself' : `${messages7.toLocaleString('en-US')} ${messages7 === 1 ? 'message' : 'messages'} from customers in 7 days`,
  };
  if (!m.connected) return { ...base, state: 'off', problem: 'Meta is not connected, so no WhatsApp message arrives.' };
  if (m.status !== 'active') return { ...base, state: 'error', problem: plainProblem('Meta', m.lastError) };
  if (m.numbers === 0) return { ...base, state: 'off', problem: 'No WhatsApp number is switched on.' };
  return { ...base, state: 'ok', problem: null };
}

export interface RespondIoInput {
  configured: boolean; disabledOnServer: boolean;
  /** Null: it never ran. Undefined: the runs could not be looked up. */
  lastRun: { startedAt: Date; finishedAt: Date | null; ok: boolean; error: string | null; contacts: number; messages: number } | null | undefined;
  lastMessageAt: Date | null; messages7: number | null; unread: number | null; everyMinutes: number;
}
export function respondIoFreshness(r: RespondIoInput, b: Brought | null, now: Date): SourceFreshness {
  const run = r.lastRun;
  const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
  const base = {
    key: 'respondio', label: 'respond.io', checkedAt: run?.startedAt ?? null, deliveredAt: r.lastMessageAt, leads7: b?.leads ?? null, messages7: b?.messages ?? null,
    note: [
      r.messages7 === null ? null : `${count(r.messages7, 'message')} in 7 days`,
      run?.ok ? `last read: ${count(run.contacts, 'contact')}, ${count(run.messages, 'message')} new or changed` : null,
      r.unread ? `the history of ${count(r.unread, 'contact')} is still being read` : null,
    ].filter(Boolean).join(' · ') || `Read every ${r.everyMinutes} minutes`,
  };
  if (!r.configured) return { ...base, state: 'off', problem: 'respond.io is not connected.' };
  if (r.disabledOnServer) return { ...base, state: 'off', problem: 'The respond.io sync is turned off on the server.' };
  if (run === undefined) return { ...base, state: 'ok', problem: null };
  if (run === null) return { ...base, state: 'warning', problem: 'respond.io is connected, but it has not been read yet.' };
  if (run.finishedAt && !run.ok) return { ...base, state: 'error', problem: plainProblem('respond.io', run.error) };
  if (stalled(run.startedAt, r.everyMinutes, now)) return { ...base, state: 'warning', problem: `respond.io has not been read for a while. It should be read every ${r.everyMinutes} minutes.` };
  return { ...base, state: 'ok', problem: null };
}
