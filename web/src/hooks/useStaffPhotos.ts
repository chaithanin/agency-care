import { useEffect, useState } from 'react';
import { api } from '../api/client';

/**
 * The staff photo directory, fetched once (owner, 2026-10-02 — stage 2).
 *
 * Management asked for the staff face beside the name in every report. The report tables live in
 * separate components inside one very large page, so the alternative was either prop-drilling a map
 * through every tab or one request per table. This fetches it once per page load and hands the same
 * object to every caller.
 *
 * It never throws and never blocks: a report that renders before the directory arrives, or when the
 * request fails, shows initials — which is what it showed before this existed. A photo is a nicety;
 * a report that will not load because of one is not.
 *
 *   const photos = useStaffPhotos();
 *   <PersonChip name={r.name} sub={r.code} photoUrl={photos.byEmployee[r.id]} />
 */

import { type StaffPhotos } from '../utils/staffPhotos';

export { type StaffPhotos, staffNameKey, staffPhotoFor } from '../utils/staffPhotos';

const EMPTY: StaffPhotos = { byEmployee: {}, byUser: {}, byName: {} };

/** Module-level so several tables on one page share a single request. */
let cache: StaffPhotos | null = null;
let inFlight: Promise<StaffPhotos> | null = null;

function load(): Promise<StaffPhotos> {
  if (cache) return Promise.resolve(cache);
  if (!inFlight) {
    // The controller prefix is `reports`, plural. I wrote it singular first; the build passed, the
    // typechecker passed, and the directory 404'd silently because the catch below swallows it into
    // initials. Caught by probing the live route, which is the only check that could have caught it.
    inFlight = api.get<StaffPhotos>('/reports/staff-photos')
      .then((r) => {
        cache = {
          byEmployee: r.data?.byEmployee ?? {},
          byUser: r.data?.byUser ?? {},
          byName: r.data?.byName ?? {},
        };
        return cache;
      })
      .catch(() => EMPTY)       // initials are a perfectly good fallback
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

export function useStaffPhotos(): StaffPhotos {
  const [photos, setPhotos] = useState<StaffPhotos>(cache ?? EMPTY);
  useEffect(() => {
    let alive = true;
    load().then((p) => { if (alive) setPhotos(p); });
    return () => { alive = false; };
  }, []);
  return photos;
}

/** For tests, and for a page that wants the next mount to fetch again. */
export function clearStaffPhotoCache() {
  cache = null;
  inFlight = null;
}
