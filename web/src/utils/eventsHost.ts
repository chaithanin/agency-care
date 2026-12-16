/**
 * The public address of Events (owner, 2026-12-16): event.chaithanin.com. It reaches the same service
 * as the staff app, so the web app decides by the host name what its front door shows.
 *
 * The links sent to guests come from the server (EVENTS_PUBLIC_URL, api/src/events/messages.ts).
 * Plain functions, no React: the API's jest specs run them (api/test/web/events-host.spec.ts).
 */
export const EVENTS_HOST = 'event.chaithanin.com';
export const EVENTS_ORIGIN = `https://${EVENTS_HOST}`;

/** The pages a guest opens without signing in. On the Events address the front door is one of them. */
export function isPublicEventsPath(path: string, host = ''): boolean {
  return path === '/events' || path.startsWith('/events/') || path === '/my-tickets'
    || (path === '/' && host === EVENTS_HOST);
}

/** The one event open for registration, when there is exactly one: the front door goes straight to it. */
export function onlyOpenEvent<E extends { slug: string; status: string }>(events: readonly E[]): E | null {
  const open = events.filter((e) => e.status === 'published');
  return open.length === 1 ? open[0] : null;
}
