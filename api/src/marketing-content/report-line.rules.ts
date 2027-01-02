import { canvaLink, type KindedFile } from './marketing-content.rules';

/**
 * What one line of a Marketing report list shows, beyond its title and status (owner, 2027-01-02, on
 * the list a figure opens: "show some data list report to guide, and the photo if something is
 * attached - it needs to show the visual as we are doing creative. Need to look smart, view list easy
 * information").
 *
 * The kind of content and where it goes, a piece of its copy (or of its brief, while there is no copy
 * yet) so the reader knows what it is without opening it, how many files it has, and its cover: the
 * first photo, as on its Board card. Only the id and name of the cover travel; the photo itself is
 * fetched with the reader's own token, as every picture of the planner is.
 */
export interface ReportLineSource { category: string; channels: string[]; copyText: string; visualGuide: string; canvaUrl: string | null }

export const GUIDE_MAX = 140;

export function reportLineOf(i: ReportLineSource, files: readonly KindedFile[]) {
  const cover = files.find((f) => f.kind === 'image') ?? null;
  const copy = oneLine(i.copyText);
  const brief = oneLine(i.visualGuide);
  const text = copy || brief;
  return {
    category: i.category || null,
    channels: [...(i.channels ?? [])],
    guide: text ? cut(text) : null,
    guideIs: copy ? ('copy' as const) : brief ? ('brief' as const) : null,
    files: files.length,
    cover: cover ? { id: cover.id, name: cover.name || 'Photo' } : null,
    // a Canva design stands in for the visual while there is no photo yet
    canva: !!canvaLink(i.canvaUrl).url,
  };
}

const oneLine = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s: string) => ([...s].length > GUIDE_MAX ? `${[...s].slice(0, GUIDE_MAX - 1).join('').trimEnd()}…` : s);
