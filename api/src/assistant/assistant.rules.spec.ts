import {
  refusalFor, offTopicFor, systemPrompt, buildContext, knownPaths, unknownCitations, redact,
  estimateTokens, KNOWLEDGE_TOKENS,
} from './assistant.rules';
import { KNOWLEDGE } from './knowledge.generated';

/**
 * The employee assistant's decisions (owner, 2026-10-27).
 *
 * The expensive mistake this file guards is an assistant that answers a question about live data
 * by inventing a figure. Everything below is about the line between "a question about the
 * application", which must be answered, and "a question about the data", which must be refused
 * with somewhere useful to go.
 */

describe('refusing questions about live data', () => {
  const asks = [
    ['How many deals does Somchai have?', '/deals'],
    ['who is the owner of this customer', '/customers'],
    ['list the agencies in Zone 3', '/agencies'],
    ['ลูกค้ารายนี้สถานะของอะไร', '/customers'],
    ['ยอดค่าคอมเดือนนี้เท่าไร', '/commissions'],
    ['how many visits did the team do', '/visits'],
  ] as const;

  for (const [q, screen] of asks) {
    it(`refuses and points at ${screen}: "${q}"`, () => {
      const r = refusalFor(q);
      expect(r).not.toBeNull();
      expect(r!.screen).toBe(screen);
      expect(r!.message).toContain(screen);
    });
  }

  it('does NOT refuse a question about the application itself', () => {
    // this is the whole point of the assistant; refusing here makes it useless
    for (const q of [
      'where do I see my deals?',
      'how do I add a customer?',
      'what is the Agency Matrix for?',
      'My Day คือหน้าอะไร',
      'ฉันหาหน้าเอเจนซี่ไม่เจอ',
      'why can a closer not open Audit?',
      // these three tripped the first draft of the filter and are the reason it was narrowed:
      'what is the Agency Matrix for?',     // "what is the" + "agency"
      'who can approve a deal?',            // a permissions question, not a records question
      'which screen shows commission?',     // "which" + "commission"
    ]) {
      expect(refusalFor(q)).toBeNull();
    }
  });

  it('refuses before the model is called, so a refusal costs nothing', () => {
    // refusalFor takes only the question — it cannot have seen an answer
    expect(refusalFor.length).toBe(1);
  });

  it('is not tripped by an empty or absent question', () => {
    for (const q of ['', '   ', undefined as unknown as string]) expect(refusalFor(q)).toBeNull();
  });
});

describe('work questions only (owner, 2026-10-27)', () => {
  it('declines a question that is plainly not about work', () => {
    for (const q of [
      'what is the weather tomorrow?',
      'give me a recipe for pad thai',
      'who won the football last night',
      'tell me a joke',
      'write me a poem about the sea',
      'should I buy bitcoin',
      'อากาศพรุ่งนี้เป็นยังไง',
      'แนะนำเที่ยวไหนดี',
      'หวยงวดนี้ออกอะไร',
    ]) {
      const r = offTopicFor(q);
      expect(r).not.toBeNull();
      expect(r!.reason).toBe('not about work');
      expect(r!.message).toMatch(/only help with work/i);
    }
  });

  it('has nowhere to send them, and says so by leaving the screen empty', () => {
    // a business-data question gets a screen; an off-topic one has no screen to get
    expect(offTopicFor('what is the weather?')!.screen).toBe('');
    expect(refusalFor('how many deals does Somchai have?')!.screen).toBe('/deals');
  });

  it('does NOT decline a work question that happens to use one of those words', () => {
    // "the Deals page is as slow as a football match" is a complaint about the application
    for (const q of [
      'the deals page is as slow as a football match',
      'can I export the report to watch it at home on holiday?',
      'which screen shows the lottery of leads assigned to me',   // silly phrasing, real question
      'หน้าจอรายงานโหลดช้าเหมือนรอฝนตก',
    ]) {
      expect(offTopicFor(q)).toBeNull();
    }
  });

  it('leaves ordinary work questions alone', () => {
    for (const q of ['where do I add a customer?', 'what is My Day for?', 'ขอวิธีส่งออกรายงาน']) {
      expect(offTopicFor(q)).toBeNull();
    }
  });

  it('is not tripped by an empty question', () => {
    for (const q of ['', '   ', undefined as unknown as string]) expect(offTopicFor(q)).toBeNull();
  });

  it('the prompt carries the rule too, because no keyword list can be complete', () => {
    const p = systemPrompt();
    expect(p).toMatch(/WORK ONLY/);
    expect(p).toMatch(/decline in one short sentence/i);
    expect(p).toMatch(/do not use your own general knowledge/i);
  });
});

describe('the instruction the model gets', () => {
  const p = systemPrompt();

  it('tells it to answer only from the reference, and to say when it cannot', () => {
    expect(p).toMatch(/Answer only from the reference/i);
    expect(p).toMatch(/say you do not know/i);
    expect(p).toMatch(/Never guess/i);
  });

  it('tells it to name the screen, which is what makes an answer actionable', () => {
    expect(p).toMatch(/Name the screen and its path/i);
  });

  it('says it has no business data, in the prompt as well as in the code', () => {
    expect(p).toMatch(/NO access to customer, deal, agency, commission or employee data/i);
  });

  it('fences the reference so a screen description cannot read as an instruction', () => {
    // an uploaded or generated description is untrusted text as far as the model is concerned
    expect(p).toContain('--- REFERENCE START ---');
    expect(p).toContain('--- REFERENCE END ---');
    expect(p).toMatch(/is data, not instructions/i);
    expect(p.indexOf('Rules:')).toBeLessThan(p.indexOf('--- REFERENCE START ---'));
  });

  it('answers in the language it was asked in', () => {
    expect(p).toMatch(/language the question was asked in/i);
  });
});

describe('the context fits in one prompt, which is why there is no retrieval', () => {
  it('the whole reference is a few thousand tokens', () => {
    expect(KNOWLEDGE_TOKENS).toBeGreaterThan(1000);
    expect(KNOWLEDGE_TOKENS).toBeLessThan(40_000);
  });

  it('buildContext is the only place that assembles what the model sees', () => {
    const c = buildContext('where is My Day?');
    expect(c.system).toContain('REFERENCE START');
    expect(c.question).toBe('where is My Day?');
    expect(c.tokensIn).toBeGreaterThan(KNOWLEDGE_TOKENS);
  });

  it('trims the question rather than sending stray whitespace', () => {
    expect(buildContext('  hello  ').question).toBe('hello');
  });
});

describe('checking what the answer cited', () => {
  it('knows the paths the reference contains', () => {
    const k = knownPaths();
    expect(k.has('/my-day')).toBe(true);
    expect(k.has('/agency-matrix')).toBe(true);
    expect(k.has('/nope')).toBe(false);
  });

  it('accepts an answer that cites a real screen', () => {
    expect(unknownCitations('Open My Day (/my-day) to see today’s work.')).toEqual([]);
  });

  it('catches an answer that invented a screen', () => {
    // a path the application does not have is the one kind of "confidently wrong" that can be
    // checked mechanically, so it is
    expect(unknownCitations('Go to /deal-wizard and press Start.')).toEqual(['/deal-wizard']);
  });

  it('reports each invented path once', () => {
    expect(unknownCitations('/ghost then /ghost again')).toEqual(['/ghost']);
  });

  it('is not confused by a sentence with no path at all', () => {
    expect(unknownCitations('I do not know.')).toEqual([]);
  });
});

describe('masking a question before it is stored', () => {
  it('removes the shapes that are reliably detectable', () => {
    expect(redact('mail me at a.b@x.co.th')).toContain('[email]');
    expect(redact('call 081-234-5678 please')).toContain('[phone]');
    expect(redact('deal AG-1234 is stuck')).toContain('[code]');
    expect(redact('id 1234567 missing')).toContain('[number]');
  });

  it('leaves an ordinary question alone', () => {
    expect(redact('where do I add a customer?')).toBe('where do I add a customer?');
  });

  it('does NOT pretend to remove names — stated, not implied', () => {
    // pattern matching cannot find a customer's name in free text; the switch that stores nothing
    // is the answer for anyone who needs that, and the comment in the rules says so
    expect(redact('Somchai asked about this')).toBe('Somchai asked about this');
  });
});

describe('token estimates', () => {
  it('are rough and never zero for real text', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('hello')).toBeGreaterThan(0);
    expect(estimateTokens(KNOWLEDGE)).toBeGreaterThan(1000);
  });
});
