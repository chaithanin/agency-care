import * as fs from 'fs';
import * as path from 'path';
import { geminiModel, DEFAULT_GEMINI_MODEL, LEGACY_GEMINI_MODEL } from '../../src/common/gemini-model';

/**
 * Which Gemini model this application calls (owner, 2026-10-27: "ปัก GEMINI_MODEL เลย").
 *
 * The id used to be written out in three services, so it could be changed in one of them and left
 * stale in the other two. These tests hold the id in one place and prove the three call sites use
 * it — pinning the environment variable alone would have left the literals behind.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const SITES = [
  ['analytics', 'api/src/analytics/analytics.service.ts'],
  ['conversation log', 'api/src/conversation-log/conversation-log.service.ts'],
  ['social assistant', 'api/src/social/social-ai.service.ts'],
] as const;

describe('resolving the model', () => {
  it('falls back to the pinned default when nothing is set', () => {
    expect(geminiModel({})).toBe(DEFAULT_GEMINI_MODEL);
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.8-flash');
  });

  it('takes GEMINI_MODEL from a plain env object', () => {
    expect(geminiModel({ GEMINI_MODEL: 'gemini-3.5-flash-lite' })).toBe('gemini-3.5-flash-lite');
  });

  it('takes it from a Nest ConfigService too', () => {
    // two of the three call sites have the service injected; one reads process.env directly
    expect(geminiModel({ get: (k: string) => (k === 'GEMINI_MODEL' ? 'gemini-4-argon' : undefined) }))
      .toBe('gemini-4-argon');
  });

  it('treats blank and whitespace as unset rather than calling a model named ""', () => {
    // an env var set to an empty string is a real deployment accident, and `|| default` would have
    // handled it while `?? default` - which one of the three call sites used - would not
    for (const blank of ['', '   ', undefined]) {
      expect(geminiModel({ GEMINI_MODEL: blank as string })).toBe(DEFAULT_GEMINI_MODEL);
    }
  });

  it('is read at call time, so a running instance picks up a change', () => {
    const src = fs.readFileSync(repo('api', 'src', 'common', 'gemini-model.ts'), 'utf8');
    // a module-level `const MODEL = process.env.GEMINI_MODEL ?? ...` would freeze it at import
    expect(src).toMatch(/export function geminiModel\(source: Getter = process\.env\)/);
  });
});

describe('the id lives in one place', () => {
  for (const [name, file] of SITES) {
    it(`${name} asks the helper instead of spelling the id out`, () => {
      const src = fs.readFileSync(repo(file), 'utf8');
      expect(src).toMatch(/geminiModel\(/);
      expect(src).not.toContain(LEGACY_GEMINI_MODEL);
      expect(src).not.toContain(DEFAULT_GEMINI_MODEL);
    });
  }

  it('and no service anywhere still hard-codes a model id', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!e.name.endsWith('.ts') || e.name.includes('.spec.')) continue;
        if (p.endsWith(path.join('common', 'gemini-model.ts'))) continue;   // the id lives here
        if (/['"]gemini-[\d.]+[a-z-]*['"]/.test(fs.readFileSync(p, 'utf8'))) {
          offenders.push(path.relative(repo('api', 'src'), p));
        }
      }
    };
    walk(repo('api', 'src'));
    expect(offenders).toEqual([]);
  });
});

describe('production is pinned, and pinned where a deploy cannot drop it', () => {
  const deploy = fs.readFileSync(repo('deploy.ps1'), 'utf8');

  it('deploy.ps1 sets GEMINI_MODEL', () => {
    // --set-env-vars REPLACES the whole set, so a value set by hand is dropped by the next deploy
    expect(deploy).toMatch(/GEMINI_MODEL=gemini-[\d.]+[a-z-]*/);
  });

  it('to the same id the code defaults to, so the two cannot disagree', () => {
    const pinned = /GEMINI_MODEL=(gemini-[\d.]+[a-z-]*)/.exec(deploy)?.[1];
    expect(pinned).toBe(DEFAULT_GEMINI_MODEL);
  });

  it('and still sends the API key, not Vertex credentials', () => {
    // the Vertex branch in analytics.service.ts is dead configuration: GEMINI_VERTEX is never SET.
    // The audit once read the Vertex retirement date as if it applied here, and it does not.
    //
    // Asserted on the assignments, not on the word: a first version forbade the string anywhere in
    // the file and was tripped by the comment explaining this very point - a guard matching its own
    // prose, which this session has now met three times.
    expect(deploy).toMatch(/"GEMINI_API_KEY"\s*=\s*@\("agency-gemini-key"\)/);
    const assignments = [...deploy.matchAll(/^\$ENV_VARS\s*\+?=\s*(.+)$/gm)].map((m) => m[1]).join('\n');
    expect(assignments).not.toMatch(/GEMINI_VERTEX/);
    expect(assignments).toMatch(/GEMINI_MODEL=/);
  });
});
