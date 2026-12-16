/**
 * The Home feed's "Online leads" view (owner, 2026-12-15): the five places online leads talk to us.
 * The keys are the server's (api/src/home/feed-online.rules.ts ONLINE_SOURCES; a test keeps the two
 * the same). respond.io is a managers' feature and is offered only to them, and only while it is shown.
 */
export const ONLINE_FEED_FILTER = 'Online leads';

export const ONLINE_FEED_SOURCES = [
  { key: 'zoho', label: 'Zoho' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'respondio', label: 'respond.io' },
] as const;

/** The source chips this person gets: respond.io only when they may open it. */
export function onlineSourceChoices(showRespondIo: boolean): { key: string; label: string }[] {
  return ONLINE_FEED_SOURCES.filter((s) => s.key !== 'respondio' || showRespondIo);
}

/** The feed's `type` for a filter label: "General Note" is the `conversation` record, "Online leads" the `online` view. */
export function feedTypeOf(filter: string): string {
  if (filter === 'General Note') return 'conversation';
  if (filter === ONLINE_FEED_FILTER) return 'online';
  return filter.toLowerCase();
}
