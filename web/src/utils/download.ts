import { api } from '../api/client';

/**
 * Opening a file that the API protects.
 *
 * The app authenticates with a bearer header, so a plain `<a href="/api/...">` sends no
 * token and the browser gets a 401 with no way to show it. Every protected file has to be
 * fetched with the client and handed to the browser as a blob.
 */

/** Revoking straight away races the browser's own fetch of the blob in Safari and Firefox. */
const REVOKE_AFTER_MS = 60_000;

function handOver(blob: Blob, filename: string | undefined, mode: 'open' | 'save') {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  if (mode === 'save') a.download = filename || 'download';
  else { a.target = '_blank'; a.rel = 'noreferrer'; }
  // the anchor must be in the document for the click to count in Firefox
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

/** Open a protected file in a new tab. `path` is an API path, e.g. `/agencies/x/file`. */
export async function openAuthedFile(path: string, params?: Record<string, string>) {
  const r = await api.get(path, { params, responseType: 'blob' });
  handOver(r.data as Blob, undefined, 'open');
}

/** Download a protected file under a name of our choosing. */
export async function saveAuthedFile(path: string, filename: string, params?: Record<string, string>) {
  const r = await api.get(path, { params, responseType: 'blob' });
  handOver(r.data as Blob, filename, 'save');
}
