/**
 * The agency's own side of an onboarding (owner, 2026-12-15, #44): "the agency's info and activities"
 * and "a link to its chats". The info and the activities are the agency page's own components and
 * endpoints, shown on the onboarding (web/src/components/onboarding/OnboardingAgencyPanel.tsx); this
 * file only turns the agency's Inbox chats into links. No I/O here.
 *
 * Where a chat opens is the Inbox's own rule (inbox.rules.ts `chatSpace`): a chat with an agency is in
 * the Agency Inbox, anything else in the Unified Inbox. Both open one chat with `?chat=<id>`, and both
 * ask again, when it opens, whether this person may read it.
 */
import { chatSpace } from '../inbox/inbox.rules';

export const AGENCY_INBOX_PATH = '/agency-inbox';
export const UNIFIED_INBOX_PATH = '/online-sale/inbox';

export interface InboxChatRow {
  id: string;
  channel: string;
  name: string | null;
  contactType: string;
  lastAt: Date | string;
  groupKind?: string | null;
}

export interface AgencyChatLink {
  id: string;
  channel: string;
  name: string | null;
  lastAt: Date | string;
  /** A LINE group or chat room rather than one person. */
  group: boolean;
  space: 'agency' | 'online';
  path: string;
}

/** The agency's chats, newest first as read, each with the page it opens on. */
export function agencyChatLinks(rows: InboxChatRow[] | null | undefined): AgencyChatLink[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    const space = chatSpace(r);
    const base = space === 'agency' ? AGENCY_INBOX_PATH : UNIFIED_INBOX_PATH;
    return {
      id: r.id, channel: r.channel, name: r.name ?? null, lastAt: r.lastAt, group: !!r.groupKind, space,
      path: `${base}?chat=${encodeURIComponent(r.id)}`,
    };
  });
}
