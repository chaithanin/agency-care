import { api } from './client';

/**
 * The tag vocabulary, shared by the leads list, the deal board and both pickers.
 *
 * Before this, the lead form offered a free-text Autocomplete with `options={[]}` — no suggestions —
 * the leads list drew each tag as an anonymous 3px bar, and the deal cards coloured five names from
 * a hard-coded map in DealsPage.tsx and everything else grey. One list, one colour per tag.
 */

export type TagScope = 'lead' | 'deal' | 'both';

export interface Tag {
  id: string;
  key: string;
  label: string;
  color: string;
  scope: TagScope;
  isActive: boolean;
  sortOrder: number;
  leadCount: number;
  dealCount: number;
}

export interface TagOrphan {
  label: string;
  kind: 'lead' | 'deal';
  count: number;
}

export const tagsApi = {
  list: (scope?: TagScope, all?: boolean) =>
    api
      .get<Tag[]>('/tags', { params: { ...(scope ? { scope } : {}), ...(all ? { all: '1' } : {}) } })
      .then((r) => r.data),
  orphans: () => api.get<TagOrphan[]>('/tags/orphans').then((r) => r.data),
  adoptOrphans: () => api.post<{ adopted: number }>('/tags/adopt-orphans', {}).then((r) => r.data),
  create: (body: { label: string; color?: string; scope?: TagScope }) =>
    api.post<Tag>('/tags', body).then((r) => r.data),
  update: (id: string, body: { label?: string; color?: string; scope?: TagScope; isActive?: boolean; sortOrder?: number }) =>
    api.patch<Tag>(`/tags/${id}`, body).then((r) => r.data),
  remove: (id: string, force?: boolean) =>
    api.delete(`/tags/${id}`, { params: force ? { force: '1' } : {} }).then((r) => r.data),
};

/** Grey, for a name on a record that has no definition yet. */
export const UNKNOWN_TAG_COLOR = '#9CA3AF';

/**
 * Looks a tag's colour up by name, ignoring capitalisation and extra spaces — the same fold the
 * server keys on, so a record saved before the registry existed still gets its colour.
 *
 * Answers `undefined` for a name with no definition rather than grey, so the chip can say as much
 * on hover instead of quietly looking like a tag whose colour nobody got round to choosing.
 */
export function tagColorMap(tags: Tag[]): (name: string) => string | undefined {
  const byKey = new Map(tags.map((t) => [t.key, t.color]));
  return (name: string) => byKey.get(String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase());
}

/** Readable text on a given chip colour — dark chips take white, light chips take near-black. */
export function tagTextColor(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex ?? '');
  if (!m) return '#111827';
  const n = parseInt(m[1], 16);
  // Rec. 601 luma: the eye weights green far above blue, so a plain average mislabels #1877F2.
  const luma = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return luma > 0.6 ? '#111827' : '#FFFFFF';
}
