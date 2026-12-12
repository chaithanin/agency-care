/** Local-only: the real Events controllers on an in-memory Postgres (PGlite) with header-free fake login, for browser smoke tests. Never deployed. */
import { startApp, startPg } from './harness';

(async () => {
  const { srv, prisma } = await startPg(55999);
  await prisma.$executeRawUnsafe(`INSERT INTO users VALUES ('u-admin','Admin Demo') ON CONFLICT DO NOTHING`);
  const role = process.env.DEV_ROLE ?? 'admin';
  const user = { id: 'u-admin', email: 'admin@demo', name: 'Admin Demo', role, activeRole: role, additionalRoles: [], employee: null };
  const { app } = await startApp(prisma, 3000, (a) => {
    const http = a.getHttpAdapter().getInstance();
    http.use((req: any, _res: any, next: any) => { if (!req.headers['x-test-user']) req.headers['x-test-user'] = JSON.stringify(user); next(); });
    http.get('/api/auth/me', (_req: any, res: any) => res.json(user));
  });
  console.log('DEV_READY http://127.0.0.1:3000/api');
  process.on('SIGTERM', async () => { await app.close(); srv.kill(); process.exit(0); });
})();
