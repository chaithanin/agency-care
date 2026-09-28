import { api } from '../api/client';

/**
 * Agency coordinates, in one place (2026-09-28).
 *
 * People paste whatever they have: "13.7563, 100.5018", a full Google Maps URL with @lat,long, or a
 * short maps.app.goo.gl link. The first two are read here; a short link has to be opened, which only
 * the server can do (`POST /agencies/resolve-link`).
 */

export interface LatLng { lat: number; lng: number }

const valid = (lat: number, lng: number) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Coordinates written in the text, or null. Handles "@lat,lng", "?q=lat,lng" and a plain pair. */
export function parseCoords(text: string): LatLng | null {
  const tr = (text ?? '').trim();
  if (!tr) return null;
  const m = tr.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
    || tr.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/)
    || tr.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return valid(lat, lng) ? { lat, lng } : null;
}

/** True for a link that has to be opened to find its coordinates (no @lat,lng in the text). */
export function needsServerResolve(text: string): boolean {
  const tr = (text ?? '').trim();
  return !!tr && !parseCoords(tr) && /^https?:\/\//i.test(tr);
}

/** Asks the server to open a Google Maps link and read the coordinates out of where it lands. */
export async function resolveMapLink(url: string): Promise<LatLng> {
  const { data } = await api.post<{ latitude: number; longitude: number }>('/agencies/resolve-link', { url });
  if (!valid(data?.latitude, data?.longitude)) throw new Error('No coordinates found in that link');
  return { lat: data.latitude, lng: data.longitude };
}

/**
 * Coordinates from whatever was pasted: read from the text when they are in it, otherwise by asking
 * the server to open the link. Returns null when the text holds neither.
 */
export async function coordsFrom(text: string): Promise<LatLng | null> {
  const direct = parseCoords(text);
  if (direct) return direct;
  if (!needsServerResolve(text)) return null;
  return resolveMapLink(text);
}

export const formatCoords = (lat?: number | string | null, lng?: number | string | null): string =>
  lat == null || lng == null || lat === '' || lng === '' ? '' : `${lat}, ${lng}`;
