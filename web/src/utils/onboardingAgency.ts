import { toUrl } from './agencyLinks';

/**
 * The agency's side of an onboarding (owner, 2026-12-15, #44): its chats, and giving it materials.
 * Pure, so api/test/web can check it.
 */

export type ChatKind = 'line' | 'lineOa' | 'lineGroup' | 'whatsapp';

export interface ChatLink {
  kind: ChatKind;
  label: string;
  /** What was stored, for a tooltip. */
  value: string;
  url: string;
  /** The channel the agency page logs an opened chat under (`POST /agencies/:id/log-communication`). */
  channel: 'line' | 'whatsapp';
}

/** The digits wa.me wants, the way the agency page builds its WhatsApp link. */
export const whatsappUrl = (v?: string | null): string | null => {
  const digits = String(v ?? '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
};

/**
 * The agency's LINE and WhatsApp, as links: its personal LINE, its LINE Official Account, its group
 * chat (the agency's own field, else the LINE group link recorded in Phase 2 of the onboarding), and its
 * WhatsApp. Only http(s) links: a stored value that cannot be made into one is left out (agencyLinks).
 */
export function agencyChatLinks(
  agency: Record<string, unknown> | null | undefined,
  onboardingGroupLink?: unknown,
): ChatLink[] {
  if (!agency) return [];
  const out: ChatLink[] = [];
  const add = (kind: ChatKind, label: string, raw: unknown, url: string | null, channel: ChatLink['channel']) => {
    const value = String(raw ?? '').trim();
    if (value && url) out.push({ kind, label, value, url, channel });
  };
  add('line', 'LINE', agency.lineId, toUrl('lineId', agency.lineId as string), 'line');
  add('lineOa', 'LINE OA', agency.lineOa, toUrl('lineOa', agency.lineOa as string), 'line');
  const group = String(agency.groupChatLink ?? '').trim() || String(onboardingGroupLink ?? '').trim();
  add('lineGroup', 'Group chat', group, toUrl('groupChat', group), 'line');
  add('whatsapp', 'WhatsApp', agency.whatsapp, whatsappUrl(agency.whatsapp as string), 'whatsapp');
  return out;
}

/**
 * "Give materials" (#44): the existing Marketing Material Request form, opened for this agency - the
 * request, its approval and its hand-over are that flow's, which writes the distribution log.
 * `?new=1&agency=<id>` opens the form; the agency's name rides in the navigation state, not the address.
 */
export const MATERIALS_PATH = '/material-requests';
export const giveMaterialsPath = (agencyId: string) => `${MATERIALS_PATH}?new=1&agency=${encodeURIComponent(agencyId)}`;

export interface MaterialPreset {
  agency: { id: string; name: string; code: string | null };
  purpose: string;
}

/** What the material request page was asked to open, from its address and navigation state. */
export function materialPresetFrom(search: string, state: unknown): { agencyId: string; preset: MaterialPreset | null } | null {
  const q = new URLSearchParams(search);
  const agencyId = (q.get('agency') ?? '').trim();
  if (q.get('new') !== '1' || !agencyId) return null;
  const s = (state && typeof state === 'object' ? state : {}) as { materials?: Partial<MaterialPreset> };
  const a = s.materials?.agency;
  const preset = a && a.id === agencyId && a.name
    ? { agency: { id: a.id, name: String(a.name), code: a.code ?? null }, purpose: String(s.materials?.purpose ?? '') }
    : null;
  return { agencyId, preset };
}
