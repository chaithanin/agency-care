import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { KNOWLEDGE, KNOWLEDGE_TOKENS } from '../../src/assistant/knowledge.generated';

/**
 * The assistant's reference must not go stale (owner, 2026-10-27).
 *
 * It is generated from `docs/module-data.js` — the same list the Module Reference and the role
 * manuals are built from — and committed into `api/src` because `docs/` is in `.dockerignore` and
 * the container has no manuals to read.
 *
 * That means there are two copies of the truth in the repository: the data, and this rendering of
 * it. The whole reason the manuals went 757 commits out of date was a copy nobody checked, so the
 * first test here regenerates the file and fails if it differs.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const OUT = repo('api', 'src', 'assistant', 'knowledge.generated.ts');

describe('the reference is in step with the menu data', () => {
  it('regenerating it changes nothing', () => {
    const before = fs.readFileSync(OUT, 'utf8');
    try {
      execFileSync(process.execPath, [repo('docs', 'build-assistant-knowledge.js')], { cwd: repo() });
    } catch (e) {
      throw new Error(`the generator failed to run: ${(e as Error).message}`);
    }
    const after = fs.readFileSync(OUT, 'utf8');
    if (before !== after) {
      fs.writeFileSync(OUT, before, 'utf8');   // leave the tree as it was found
      throw new Error('knowledge.generated.ts is stale — run `node docs/build-assistant-knowledge.js` and commit it');
    }
    expect(after).toBe(before);
  });
});

describe('what the reference contains', () => {
  it('every screen the Module Reference describes', () => {
    // Comment lines are skipped: the file's own docstring shows the tuple shape as
    // `['Label', '/path', 'description', ...]`, and a first version of this test dutifully
    // reported `/path` as a missing screen.
    const data = fs.readFileSync(repo('docs', 'module-data.js'), 'utf8')
      .split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    const paths = [...data.matchAll(/\['[^']+', '(\/[^']+)',/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(80);
    const missing = [...new Set(paths)].filter((p) => !KNOWLEDGE.includes(`(${p})`));
    expect(missing).toEqual([]);
  });

  it('the access model, which is what most "why can I not see X" questions need', () => {
    expect(KNOWLEDGE).toMatch(/How access is decided/);
    expect(KNOWLEDGE).toMatch(/Active role is the role switcher/);
    expect(KNOWLEDGE).toMatch(/agency_user is an account outside the company/);
  });

  it('who each screen is on the menu for', () => {
    expect(KNOWLEDGE).toMatch(/On the menu for: /);
    expect(KNOWLEDGE).toMatch(/administrators only/);
  });

  it('and nothing that could leak: no names, no figures, no records', () => {
    // it is rendered from screen descriptions and a menu; there is no business data in the input
    expect(KNOWLEDGE).not.toMatch(/@[\w-]+\.[\w.]+/);        // no e-mail addresses
    expect(KNOWLEDGE).not.toMatch(/\b0\d{8,}\b/);            // no phone numbers
  });

  it('is small enough to send whole, which is why there is no retrieval', () => {
    expect(KNOWLEDGE_TOKENS).toBeLessThan(40_000);
  });
});
