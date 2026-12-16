import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';

/** The one path that takes WebSocket connections: the live-sync gateway (realtime.gateway.ts). */
export const SOCKET_PATH = '/socket.io/';

const NOT_FOUND = 'HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';

/**
 * Answers 404, at once, to a WebSocket request on any other path.
 *
 * Without this the socket library waits a second and closes the connection with no answer. Cloud Run
 * reports that as a broken instance (503), and twice it then sent nothing more to the only instance
 * there is: production answered 429 to everyone for three minutes on 2026-12-16, and for about a
 * minute on 2026-11-26. Both began with an outside scanner asking for a WebSocket on `/ocpp/` or `/`.
 */
export function answerUnknownUpgrades(server: Pick<Server, 'on'>): void {
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    if ((req.url ?? '').startsWith(SOCKET_PATH)) return;
    socket.on('error', () => undefined); // the caller may hang up first; that must not stop the server
    socket.end(NOT_FOUND);
  });
}
