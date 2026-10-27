import * as fs from 'fs';
import * as path from 'path';

/**
 * Every Gemini feature goes through the relay (owner, 2026-10-27: "ต่อ relay ให้ฟีเจอร์ AI เดิม 3 ตัวด้วย").
 *
 * Four features call a model: the assistant, analytics insights, conversation-log summaries and the
 * social content assistant. The three older ones each built their own client, each with its own
 * copy of a Vertex-or-key decision — and all three were broken in the same way, for the same
 * reason, for as long as they had existed: the application runs in Hong Kong, which the Gemini API
 * refuses. Nobody knew because all three logged only on failure.
 *
 * So these assertions cover the two halves of that:
 *   - the decision about WHERE a call is made lives in one file, not four;
 *   - every feature says so in the log when it SUCCEEDS, so silence can never again be mistaken for
 *     thirty days of quiet success.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => fs.readFileSync(repo(...p), 'utf8');

const RELAY = read('services', 'gemini-relay', 'index.js');
const CALL = read('api', 'src', 'assistant', 'gemini-call.ts');

/** The three features that used to own their own client, and the log line each must now print. */
const FEATURES: { name: string; file: string[]; okLog: RegExp }[] = [
  {
    name: 'analytics insights',
    file: ['api', 'src', 'analytics', 'analytics.service.ts'],
    okLog: /analytics insights ok with \$\{model\}/,
  },
  {
    name: 'conversation-log summary',
    file: ['api', 'src', 'conversation-log', 'conversation-log.service.ts'],
    okLog: /conversation summary ok with \$\{model\}/,
  },
  {
    name: 'social content assistant',
    file: ['api', 'src', 'social', 'social-ai.service.ts'],
    okLog: /social AI ok with \$\{model\}/,
  },
];

describe('one place decides how a call reaches Gemini', () => {
  it.each(FEATURES)('$name calls the shared helper', ({ file }) => {
    const src = read(...file);
    expect(src).toMatch(/import \{ generate \} from '[^']*assistant\/gemini-call'/);
    expect(src).toMatch(/await generate\(\{/);
  });

  it.each(FEATURES)('$name does not build a client of its own', ({ file }) => {
    const src = read(...file);
    // the bug was three copies of this decision; a fourth copy is the same bug
    expect(src).not.toMatch(/new GoogleGenAI/);
    expect(src).not.toMatch(/vertexai:\s*true/);
  });

  it('and the helper is the only file in api/src that constructs a Gemini client', () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts') && /new GoogleGenAI/.test(fs.readFileSync(p, 'utf8'))) {
          hits.push(path.relative(repo('api', 'src'), p).replace(/\\/g, '/'));
        }
      }
    };
    walk(repo('api', 'src'));
    // the assistant keeps its own direct path for a developer machine; everything else goes through
    // the helper. If this list grows, a fourth copy of the decision has appeared.
    expect(hits.sort()).toEqual(['assistant/assistant.service.ts', 'assistant/gemini-call.ts']);
  });
});

describe('a working model is visible in the log, not inferred from silence', () => {
  it.each(FEATURES)('$name logs the model and the timing on SUCCESS', ({ file, okLog }) => {
    const src = read(...file);
    expect(src).toMatch(okLog);
  });

  it.each(FEATURES)('$name still logs the failure text too', ({ file }) => {
    const src = read(...file);
    expect(src).toMatch(/logger\.(warn|error)\(/);
  });
});

describe('a feature that needs structured output asks for it, and the relay passes just that', () => {
  it('analytics asks for JSON', () => {
    expect(read('api', 'src', 'analytics', 'analytics.service.ts')).toMatch(/json:\s*true/);
  });

  it('the helper forwards the flag rather than a config object', () => {
    expect(CALL).toMatch(/json\?: boolean/);
    expect(CALL).toMatch(/responseMimeType: 'application\/json'/);
  });

  it('the relay turns the flag into the one setting it allows, and forwards no other', () => {
    expect(RELAY).toMatch(/body\.json === true \? \{ generationConfig: \{ responseMimeType: 'application\/json' \} \}/);
    // forwarding a caller's whole generationConfig would make this a proxy for whatever the Gemini
    // API grows next, which is the thing it is deliberately not
    expect(RELAY).not.toMatch(/body\.generationConfig/);
    expect(RELAY).not.toMatch(/body\.(safetySettings|tools|cachedContent)/);
  });
});

describe('a relay on its own is enough to count as configured', () => {
  // the relay holds the API key; requiring the application to hold one as well would leave these
  // features reporting "not configured" while the relay sat there working
  it.each([
    ['analytics', ['api', 'src', 'analytics', 'analytics.service.ts'], /if \(!relayUrl && !apiKey\) return null;/],
    ['conversation-log', ['api', 'src', 'conversation-log', 'conversation-log.service.ts'], /if \(!apiKey && !relayUrl\)/],
    ['social', ['api', 'src', 'social', 'social-ai.service.ts'], /GEMINI_API_KEY'\) \|\| !!this\.config\.get\('GEMINI_RELAY_URL'\)/],
  ] as const)('%s treats GEMINI_RELAY_URL as configuration', (_name, file, guard) => {
    expect(read(...file)).toMatch(guard);
  });

  it('and no feature gates itself on the Vertex flag any more', () => {
    for (const { file } of FEATURES) {
      expect(read(...file)).not.toMatch(/GEMINI_VERTEX/);
    }
  });
});
