// ── Geo utilities (haversine + name similarity) — ไม่พึ่ง lib ภายนอก ────────────

export function haversineMeters(
  lat1: number, lng1: number, lat2: number, lng2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

const norm = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/co\.?,?\s*ltd\.?|company|limited|จำกัด|บริษัท|\(.*?\)/g, ' ')
    .replace(/[^a-z0-9฀-๿]+/g, ' ')
    .trim();

// token-set similarity 0..1 (คล้าย fuzzy token ratio แบบเบา)
export function nameSimilarity(a: string, b: string): number {
  const ta = new Set(norm(a).split(' ').filter(Boolean));
  const tb = new Set(norm(b).split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / new Set([...ta, ...tb]).size; // Jaccard
}

// สถานะที่แนะนำจากระยะห่าง (เมตร)
export function statusFromDistance(distance: number | null): string {
  if (distance == null) return 'need_review';
  if (distance < 30) return 'verified';
  if (distance <= 100) return 'need_review';
  return 'incorrect';
}
