/**
 * Google Drive links on a construction update, and the monthly history (AC-05).
 *
 * The module already stored photos as `[{ url, name }]` on `ConstructionRoundItem`, so a Drive URL
 * could always be put there. Two things were missing.
 *
 * ── 1. Nothing checked the link ───────────────────────────────────────────────
 *
 * This family of requirements is explicit about it: "Missing or invalid Drive links are clearly
 * indicated; the system does not silently display a broken link as valid." A typed-in link that is
 * not a link at all, or a bare file id, or a Drive URL with no id in it, would have been stored and
 * rendered as if it worked - and nobody finds out until they click it, months later, looking for
 * the photos of a month that has already been signed off.
 *
 * So a link is CLASSIFIED rather than accepted or rejected. A good Drive link is marked as one; a
 * non-Drive URL is still a link and is kept as one; anything that is not a usable URL is kept with
 * the text the person typed and flagged, because deleting what somebody entered is worse than
 * showing it as unusable.
 *
 * ── 2. There was no monthly history ──────────────────────────────────────────
 *
 * Rounds are separate rows, so nothing was ever overwritten - that half of the acceptance was
 * already true. What did not exist was a way to read a project's updates grouped by month and in
 * order, which is what the page needs to show.
 */

export type LinkKind = 'drive_file' | 'drive_folder' | 'drive_other' | 'link' | 'unusable';

export type RawPhoto = { url?: unknown; name?: unknown };

export type CheckedLink = {
  url: string;
  name: string | null;
  kind: LinkKind;
  /** A Drive id when one could be read from the URL - useful for de-duplicating the same folder. */
  driveId: string | null;
  usable: boolean;
  /** Said on screen beside an unusable link, so the person who typed it can fix it. */
  problem: string | null;
};

const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com']);

/**
 * Pull a Drive id out of the shapes Drive actually produces.
 *
 *   /file/d/<id>/view      a shared file
 *   /drive/folders/<id>    a shared folder
 *   /open?id=<id>          the old open link
 *   /uc?id=<id>            a direct-download link
 *   ?id=<id>               usercontent
 */
export function driveIdOf(url: string): { id: string | null; kind: LinkKind } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { id: null, kind: 'unusable' };
  }
  if (!DRIVE_HOSTS.has(u.hostname.toLowerCase())) return { id: null, kind: 'link' };

  const file = u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
  if (file) return { id: file[1], kind: 'drive_file' };

  const folder = u.pathname.match(/\/(?:drive\/)?folders\/([A-Za-z0-9_-]+)/);
  if (folder) return { id: folder[1], kind: 'drive_folder' };

  const q = u.searchParams.get('id');
  if (q && /^[A-Za-z0-9_-]+$/.test(q)) return { id: q, kind: 'drive_file' };

  const docs = u.pathname.match(/\/d\/([A-Za-z0-9_-]+)/);
  if (docs) return { id: docs[1], kind: 'drive_file' };

  // A Drive host with nothing identifiable in it - the Drive home page, or a truncated paste.
  return { id: null, kind: 'drive_other' };
}

/**
 * Classify one entry. Never throws, never discards what was typed.
 *
 * `http`/`https` only: a `javascript:` or `data:` URL parses fine as a URL and must not be rendered
 * as something to click.
 */
export function checkLink(raw: RawPhoto): CheckedLink {
  const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
  const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : null;

  if (!url) {
    return { url: '', name, kind: 'unusable', driveId: null, usable: false, problem: 'No link was given' };
  }

  let scheme = '';
  try {
    scheme = new URL(url).protocol.toLowerCase();
  } catch {
    return {
      url, name, kind: 'unusable', driveId: null, usable: false,
      problem: 'This is not a web address - paste the Drive link from the browser bar',
    };
  }
  if (scheme !== 'http:' && scheme !== 'https:') {
    return { url, name, kind: 'unusable', driveId: null, usable: false, problem: `${scheme} links are not allowed here` };
  }

  const { id, kind } = driveIdOf(url);
  if (kind === 'drive_other') {
    return {
      url, name, kind, driveId: null, usable: false,
      problem: 'A Google Drive address with no file or folder in it - open the file or folder and copy the link from there',
    };
  }
  return { url, name, kind, driveId: id, usable: true, problem: null };
}

export function checkLinks(raws: RawPhoto[] | null | undefined): CheckedLink[] {
  return (Array.isArray(raws) ? raws : []).map((r) => checkLink(r));
}

/** The message `addItem` refuses with, naming every bad entry so one save fixes them all. */
export function linkError(links: CheckedLink[]): string | null {
  const bad = links.filter((l) => !l.usable);
  if (!bad.length) return null;
  const shown = bad.slice(0, 3).map((l) => `${l.url || '(blank)'} - ${l.problem}`);
  const more = bad.length > 3 ? ` and ${bad.length - 3} more` : '';
  return `${bad.length} link(s) cannot be used: ${shown.join('; ')}${more}`;
}

/** `YYYY-MM` for grouping, from a date-only or timestamp column. */
export function monthKey(d: Date | string): string {
  const v = d instanceof Date ? d : new Date(d);
  return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 7);
}

export type HistoryRound = {
  id: string;
  dueDate: Date | string;
  reviewStatus: string;
  submittedAt?: Date | string | null;
  note?: string | null;
  items: { id: string; content: string; progressPct: number; photos: unknown }[];
};

export type HistoryMonth = {
  month: string;
  rounds: {
    id: string;
    dueDate: string;
    reviewStatus: string;
    submittedAt: string | null;
    note: string | null;
    progressPct: number | null;
    updates: { id: string; content: string; progressPct: number; links: CheckedLink[] }[];
  }[];
  updates: number;
  links: number;
  unusableLinks: number;
};

/**
 * Group a project's rounds by the month they were due, newest month first and newest round first
 * inside it (AC-05: "show the history in chronological order").
 *
 * Nothing is merged or replaced: every round and every update keeps its own row, which is what
 * "adding a new month's record does not overwrite earlier records" means in a read.
 *
 * A round whose due date cannot be read is grouped under `unknown` rather than dropped - it is
 * still a record of work, and losing it silently is the failure this requirement is about.
 */
export function groupByMonth(rounds: HistoryRound[]): HistoryMonth[] {
  const out = new Map<string, HistoryMonth>();
  for (const r of rounds ?? []) {
    const key = monthKey(r.dueDate) || 'unknown';
    if (!out.has(key)) out.set(key, { month: key, rounds: [], updates: 0, links: 0, unusableLinks: 0 });
    const m = out.get(key)!;
    const updates = (r.items ?? []).map((it) => {
      const links = checkLinks(Array.isArray(it.photos) ? (it.photos as RawPhoto[]) : []);
      m.links += links.length;
      m.unusableLinks += links.filter((l) => !l.usable).length;
      return { id: it.id, content: it.content, progressPct: it.progressPct ?? 0, links };
    });
    m.updates += updates.length;
    // The round's own progress is the highest its updates reported; null when none did.
    const pcts = updates.map((u) => u.progressPct).filter((n) => typeof n === 'number');
    m.rounds.push({
      id: r.id,
      dueDate: String(r.dueDate instanceof Date ? r.dueDate.toISOString() : r.dueDate),
      reviewStatus: r.reviewStatus,
      submittedAt: r.submittedAt ? String(r.submittedAt instanceof Date ? r.submittedAt.toISOString() : r.submittedAt) : null,
      note: r.note ?? null,
      progressPct: pcts.length ? Math.max(...pcts) : null,
      updates,
    });
  }
  const months = [...out.values()];
  for (const m of months) m.rounds.sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  // `unknown` last, whatever it sorts as against a date string.
  return months.sort((a, b) => {
    if (a.month === 'unknown') return 1;
    if (b.month === 'unknown') return -1;
    return b.month.localeCompare(a.month);
  });
}
