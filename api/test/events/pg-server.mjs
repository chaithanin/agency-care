// Test-only Postgres: PGlite (real Postgres engine, WASM) exposed over the wire protocol so Prisma can talk to it.
// Single connection at a time (matches Agency Care's connection_limit=1). Usage: node pg-server.mjs <port>
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
const port = Number(process.argv[2] ?? 54329);
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
await server.start();
console.log('READY ' + port);
process.on('SIGTERM', async () => { await server.stop(); await db.close(); process.exit(0); });
