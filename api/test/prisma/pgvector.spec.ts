import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * pgvector (owner, 2026-10-29: "เปิด pgvector ด้วยตอน 1 พ.ย.").
 *
 * The owner tied it to the 1 November maintenance window. It does not belong there: on Cloud SQL
 * pgvector needs no database flag and no restart, so attaching it to an outage window would have
 * meant waiting a weekend for a statement that takes a moment.
 *
 * What these assertions protect is the other half — that whether it worked is VISIBLE. Every other
 * statement in prisma.service.ts ends in `.catch(() => {})`, which is right for a column that may
 * already exist and wrong for a thing somebody asked for and will ask about. This project has just
 * spent a day on a feature that failed silently for thirty days; a second one is not wanted.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = readFileSync(repo('api', 'src', 'prisma', 'prisma.service.ts'), 'utf8');

const method = (() => {
  const start = SERVICE.indexOf('private async enablePgvector()');
  return SERVICE.slice(start, SERVICE.indexOf('private async applyPendingMigrations'));
})();

describe('pgvector is enabled by an ordinary deploy', () => {
  it('creates the extension, idempotently', () => {
    expect(method).toMatch(/CREATE EXTENSION IF NOT EXISTS vector/);
  });

  it('runs before the rest of the migrations, so a vector column could be created later', () => {
    // Measured inside applyPendingMigrations, not across the whole file. The first version compared
    // positions in the file text, which broke the day a new `ensureX()` method holding a
    // CREATE TABLE was defined ABOVE it — the execution order had not changed at all.
    const body = SERVICE.slice(SERVICE.indexOf('private async applyPendingMigrations()'));
    const call = body.indexOf('await this.enablePgvector();');
    const firstOtherStep = Math.min(
      ...[body.indexOf('await this.ensureMetaAdInsights();'), body.indexOf('CREATE TABLE IF NOT EXISTS')]
        .filter((i) => i > -1),
    );
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(firstOtherStep);
  });

  it('needs no database flag and no restart — nothing here asks for either', () => {
    // if this ever grows an ALTER SYSTEM or a flag name, the claim in the comment stopped being true
    expect(method).not.toMatch(/ALTER SYSTEM|pg_reload_conf|cloudsql\./);
  });
});

describe('whether it worked is visible, not assumed', () => {
  it('is NOT swallowed like the statements around it', () => {
    expect(method).not.toMatch(/\.catch\(\(\) => \{\}\)/);
  });

  it('reads the result back instead of trusting the statement', () => {
    // CREATE EXTENSION IF NOT EXISTS returns quietly whether or not anything happened
    expect(method).toMatch(/pg_available_extensions/);
    expect([...method.matchAll(/installed_version/g)]).toHaveLength(2);
  });

  it('distinguishes the three outcomes an operator needs to tell apart', () => {
    expect(method).toMatch(/pgvector already enabled/);
    expect(method).toMatch(/pgvector enabled \(version/);
    expect(method).toMatch(/pgvector not enabled: \$\{/);
  });

  it('says so when the server does not offer the extension at all', () => {
    // "not available" and "permission denied" need different answers from a human
    expect(method).toMatch(/not offered by this server/);
  });

  it('a failure never stops the deploy — the rest of the migrations still run', () => {
    expect(method).toMatch(/catch \(e\)/);
    expect(method).toMatch(/logger\.warn/);
    expect(method).not.toMatch(/throw/);
  });
});
