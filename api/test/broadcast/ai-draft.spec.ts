import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BroadcastAiService } from '../../src/broadcast/broadcast-ai.service';
import { BroadcastController } from '../../src/broadcast/broadcast.controller';

/**
 * "Draft with AI" on the Broadcast page (owner, 2026-10-30: "ทำ /broadcasts/ai-draft เลย").
 *
 * The button called `POST /analytics/ai-chat`, which exists nowhere — the analytics controller
 * declares exactly one route, `POST insights`. So it had never worked. Worse than a plain failure:
 * its catch said *"AI is not available right now … try again later"*, which reads as a passing
 * outage, so anyone who pressed it would come back tomorrow to the same thing.
 *
 * ## Why not `/assistant/ask`
 *
 * That was the first plan, and it was wrong. The assistant is a help desk for the application and
 * its own prompt says so — "WORK ONLY", "answer only from the reference", "be brief, two or three
 * sentences". A 200-word announcement is off-topic by that prompt's rule and capped at three
 * sentences if it got through, and it would be charged against a token ceiling meant for help
 * queries. It also returns `{ answer, refused }` with the REFUSAL TEXT inside `answer`, so a
 * caller reading `answer` alone would paste "The assistant is not configured yet" into a
 * broadcast. Caught before it shipped; these tests exist so nobody re-points it there.
 *
 * ## What is actually being protected
 *
 * A broadcast goes out over LINE to real customers. A model that invents a discount or a date does
 * not produce an awkward caption — it produces a promise somebody has to honour.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = readFileSync(repo('api', 'src', 'broadcast', 'broadcast-ai.service.ts'), 'utf8');
const PAGE = readFileSync(repo('web', 'src', 'pages', 'BroadcastPage.tsx'), 'utf8');
const PAGE_CODE = PAGE.split('\n').filter((l) => {
  const t = l.trimStart();
  return !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('//') && !t.startsWith('{/*');
}).join('\n');

const cfg = (env: Record<string, string | undefined>) => ({ get: (k: string) => env[k] }) as any;
const ctrl = (ai: any) => new BroadcastController({} as any, {} as any, ai);

describe('the page calls a route that exists', () => {
  it('/broadcasts/ai-draft, and never the one that does not', () => {
    expect(PAGE_CODE).toMatch(/api\.post<\{ content: string \}>\('\/broadcasts\/ai-draft'/);
    expect(PAGE_CODE).not.toMatch(/analytics\/ai-chat/);
  });

  it('and never /assistant/ask, which would refuse this by its own rules', () => {
    expect(PAGE_CODE).not.toMatch(/assistant\/ask/);
  });

  it('the controller declares it', () => {
    const c = readFileSync(repo('api', 'src', 'broadcast', 'broadcast.controller.ts'), 'utf8');
    expect(c).toMatch(/@Post\('ai-draft'\)/);
  });

  it('and the service is registered, or the route 500s on a missing dependency', () => {
    const m = readFileSync(repo('api', 'src', 'broadcast', 'broadcast.module.ts'), 'utf8');
    expect(m).toMatch(/providers: \[[^\]]*BroadcastAiService[^\]]*\]/);
  });
});

describe('it refuses to produce a draft it cannot stand behind', () => {
  it('a missing title is rejected before any model is called', async () => {
    const ai = { draft: jest.fn(), isEnabled: () => true };
    await expect((ctrl(ai) as any).aiDraft({ title: '   ' })).rejects.toThrow(/title/i);
    expect(ai.draft).not.toHaveBeenCalled();
  });

  it('AI switched off says exactly that — not "try again later"', async () => {
    const ai = { draft: jest.fn().mockResolvedValue(null), isEnabled: () => false };
    await expect((ctrl(ai) as any).aiDraft({ title: 'Office closed Monday' }))
      .rejects.toThrow(/not configured/i);
  });

  it('a failed call says the call failed, which is a different thing', async () => {
    const ai = { draft: jest.fn().mockResolvedValue(null), isEnabled: () => true };
    await expect((ctrl(ai) as any).aiDraft({ title: 'Office closed Monday' }))
      .rejects.toThrow(/could not write a draft/i);
  });

  it('an empty draft is a failure, not an empty success', async () => {
    // Returning 200 with '' would wipe whatever the person had typed.
    const ai = { draft: jest.fn().mockResolvedValue(''), isEnabled: () => true };
    await expect((ctrl(ai) as any).aiDraft({ title: 'x' })).rejects.toThrow();
  });

  it('a real draft comes back as content', async () => {
    const ai = { draft: jest.fn().mockResolvedValue('The office is closed on Monday.'), isEnabled: () => true };
    await expect((ctrl(ai) as any).aiDraft({ title: 'Office closed Monday' }))
      .resolves.toEqual({ content: 'The office is closed on Monday.' });
  });
});

describe('it drafts only — it never sends', () => {
  it('the controller method touches no broadcast record', async () => {
    const db = { broadcast: { create: jest.fn(), update: jest.fn() } };
    const ai = { draft: jest.fn().mockResolvedValue('text'), isEnabled: () => true };
    await (new BroadcastController(db as any, {} as any, ai as any) as any).aiDraft({ title: 'x' });
    expect(db.broadcast.create).not.toHaveBeenCalled();
    expect(db.broadcast.update).not.toHaveBeenCalled();
  });

  it('and the service has no write path at all', () => {
    expect(SERVICE).not.toMatch(/prisma|PrismaService|\.create\(|\.update\(/);
  });
});

describe('the model may not invent what nobody promised', () => {
  it('the guard forbids inventing a price, a date or a quantity', () => {
    // Asserted on the prompt the service actually sends, since that IS the behaviour here.
    expect(SERVICE).toMatch(/Never invent a price, a discount, a promotion, a date/);
    expect(SERVICE).toMatch(/Use ONLY the facts given to you/);
  });

  it('a thin brief gets a refusal rather than an invented message', () => {
    expect(SERVICE).toMatch(/too thin to write from, say so in one line instead of inventing/);
  });

  it('the facts are assembled from the given fields, with nothing filled in for a missing one', async () => {
    const svc = new BroadcastAiService(cfg({ GEMINI_RELAY_URL: 'https://relay.example' }));
    const sent: any[] = [];
    jest.spyOn(require('../../src/assistant/gemini-call'), 'generate')
      .mockImplementation(async (o: any) => { sent.push(o); return 'draft'; });
    await svc.draft({ title: 'Songkran holiday' });
    expect(sent[0].prompt).toContain('Title: Songkran holiday');
    expect(sent[0].prompt).not.toMatch(/Kind of announcement|Who will receive|Points to include/);
    jest.restoreAllMocks();
  });
});

describe('it is inert until AI is configured', () => {
  it('no key and no relay means it does not even try', async () => {
    const svc = new BroadcastAiService(cfg({}));
    expect(svc.isEnabled()).toBe(false);
    expect(await svc.draft({ title: 'x' })).toBeNull();
  });

  it('a relay alone is enough — it holds the key', () => {
    expect(new BroadcastAiService(cfg({ GEMINI_RELAY_URL: 'https://relay.example' })).isEnabled()).toBe(true);
  });

  it('and it goes through the relay, because Hong Kong is not a supported Gemini region', () => {
    expect(SERVICE).toMatch(/relayUrl: this\.config\.get<string>\('GEMINI_RELAY_URL'\)/);
  });

  it('success is logged too, not only failure', () => {
    // Thirty days of a feature that never worked looked exactly like thirty days of nobody using it.
    expect(SERVICE).toMatch(/broadcast AI draft ok with/);
    expect(SERVICE).toMatch(/broadcast AI draft failed with/);
  });
});
