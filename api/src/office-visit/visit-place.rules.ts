/**
 * Where a visit happened, said on the deal card with a map pin (owner, 2026-12-30): "Plus add Show
 * the location of meeting example marina office or loveit showroom or agency office location. Or
 * projects location. Pin. So we can see we was also there".
 *
 * Asked, the owner chose the place the seller picked on the visit, with a pin that opens the map
 * ("Picked place + pin") - no phone GPS, so every visit already saved says where it was too - and
 * Love It Showroom as a place to pick ("Add Love It showroom"). Then: "Its need to be easy not
 * complicated and fast adding" - one tap on the form, Marina Office already chosen.
 *
 * Nothing here is stored: the place is worked out each time from what the visit already keeps.
 */

/** The places a seller can pick on a visit, in the order the form offers them. */
export const VISIT_PLACES = ['office', 'showroom', 'agency', 'project'] as const;
export type VisitPlacePick = (typeof VISIT_PLACES)[number];

export const VISIT_PLACE_LABEL: Record<VisitPlacePick, string> = {
  office: 'Marina Office',
  showroom: 'Love It Showroom',
  agency: 'Agency office',
  project: 'Project',
};

export type VisitPlaceKind = VisitPlacePick | 'online';

export interface VisitPlace {
  kind: VisitPlaceKind;
  /** What the card says after the pin: "Marina Office", "The Title Rawai", "Agency 033 Realty office". */
  label: string;
  /** Google Maps for the pin, or null when there is no place to point at (yet). */
  mapUrl: string | null;
}

/**
 * Our own two places, each with the Google Maps link the owner sent on 2026-12-31 (a link is real data
 * from the owner, never a guess). Love It Showroom is inside Marina Golden Bay, so both open the same
 * pin; the card still names which of the two the visit was at. Null would mean "nothing to open".
 */
const MARINA_GOLDEN_BAY_MAP = 'https://maps.app.goo.gl/EFQZZA6zUpg585B17';
export const OWN_PLACE_MAP: Record<'office' | 'showroom', string | null> = {
  office: MARINA_GOLDEN_BAY_MAP,
  showroom: MARINA_GOLDEN_BAY_MAP,
};

export interface PlaceVisit {
  location?: string | null;
  locationDetail?: string | null;
  meetingMode?: string | null;
}

export interface PlaceAgency {
  name: string;
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
}

export interface PlaceProject {
  name: string;
  /** The project's area as typed on the project ("Rawai", "Bang Tao"), which helps the map find it. */
  location?: string | null;
}

const clean = (s?: string | null): string | null => (s && s.trim() ? s.trim() : null);

export const mapsSearch = (query: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The agency's saved map position first; its name and address only when no position was saved. */
export function agencyMapUrl(a: PlaceAgency | null | undefined): string | null {
  if (!a) return null;
  if (isNum(a.latitude) && isNum(a.longitude) && !(a.latitude === 0 && a.longitude === 0)) {
    return mapsSearch(`${a.latitude},${a.longitude}`);
  }
  const address = clean(a.address);
  return address ? mapsSearch(`${a.name} ${address}`) : null;
}

export function projectMapUrl(p: PlaceProject | null | undefined): string | null {
  const name = clean(p?.name);
  if (!name) return null;
  return mapsSearch([name, clean(p?.location)].filter(Boolean).join(' '));
}

/**
 * The place of one visit.
 * - An online meeting has no place, and says so.
 * - Love It Showroom and Marina Office are ours: their own links.
 * - Agency office: the visit's agency, at its saved position.
 * - Project: the projects visited (names from the projects list, else the one typed on the old form).
 * - Anything else was at Marina Office - the default every visit has had since the column existed,
 *   and what the reports already count it as (crm360.lanes `meetingModeOf`).
 */
export function visitPlaceOf(
  v: PlaceVisit,
  ctx: { agency?: PlaceAgency | null; projects?: PlaceProject[] } = {},
): VisitPlace {
  if (v.meetingMode === 'online_meeting') return { kind: 'online', label: 'Online meeting', mapUrl: null };
  if (v.location === 'showroom') return { kind: 'showroom', label: VISIT_PLACE_LABEL.showroom, mapUrl: OWN_PLACE_MAP.showroom };
  if (v.location === 'agency') {
    const name = clean(ctx.agency?.name);
    return { kind: 'agency', label: name ? `${name} office` : VISIT_PLACE_LABEL.agency, mapUrl: agencyMapUrl(ctx.agency) };
  }
  if (v.location === 'project' || v.meetingMode === 'project_visit') {
    const projects = (ctx.projects ?? []).filter((p) => clean(p.name));
    const typed = clean(v.locationDetail);
    const names = projects.length ? projects.map((p) => p.name.trim()) : typed ? [typed] : [];
    const first: PlaceProject | null = projects[0] ?? (typed ? { name: typed } : null);
    return { kind: 'project', label: names.length ? names.join(', ') : VISIT_PLACE_LABEL.project, mapUrl: projectMapUrl(first) };
  }
  return { kind: 'office', label: VISIT_PLACE_LABEL.office, mapUrl: OWN_PLACE_MAP.office };
}
