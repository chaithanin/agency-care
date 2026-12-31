import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The server compile has room to finish (2026-12-30): `nest build` ran out of Node's default heap
 * (about 2 GB on Cloud Build's default machine) on 2 of 4 builds that night, and each failed build
 * cost a full rebuild. The extra heap is for that one build step, never for the running app.
 */
const dockerfile = readFileSync(join(__dirname, '../../../Dockerfile'), 'utf8');
const stages = dockerfile.split(/^FROM /m);
const build = stages.find((s) => s.includes(' AS build')) ?? '';
const runtime = stages.find((s) => s.includes(' AS runtime')) ?? '';

describe('Dockerfile: memory for the server compile', () => {
  it('the api build step runs with a 4 GB heap', () => {
    expect(build).toContain('RUN NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter ./api build');
  });

  it('there is exactly one api build step, so the plain one did not stay behind', () => {
    expect(dockerfile.match(/pnpm --filter \.\/api build/g)).toHaveLength(1);
  });

  it('NEGATIVE: the heap is not set for the whole image or the running app', () => {
    expect(dockerfile).not.toMatch(/^\s*ENV\s+NODE_OPTIONS/m);
    expect(runtime).not.toContain('max-old-space-size');
  });
});
