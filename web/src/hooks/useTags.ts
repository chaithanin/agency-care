import { useEffect, useMemo, useState } from 'react';
import { tagsApi, tagColorMap, type Tag, type TagScope } from '../api/tags';

/**
 * The shared tag vocabulary, for any screen that shows or offers tags.
 *
 * Fetched once per mount and cached for the session: the list is small, changes rarely, and three
 * screens want it (the lead form, the leads list and the deal board). A failure is not an error
 * worth showing — the page simply draws the names it already has, in grey — because a tag colour is
 * never the reason somebody opened the page.
 */

const cache = new Map<string, Tag[]>();

export function useTagVocabulary(scope?: TagScope) {
  const key = scope ?? 'all';
  const [tags, setTags] = useState<Tag[]>(() => cache.get(key) ?? []);

  useEffect(() => {
    let alive = true;
    tagsApi
      .list(scope)
      .then((rows) => {
        cache.set(key, rows);
        if (alive) setTags(rows);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [key, scope]);

  const tagColor = useMemo(() => tagColorMap(tags), [tags]);
  return { tags, tagColor };
}

/** Drops the session cache, so a screen opened after the Tags page shows the new list. */
export function clearTagCache() {
  cache.clear();
}
