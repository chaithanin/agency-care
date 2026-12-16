import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AUDIENCE_CAP, chunk, describeAudience, normaliseAgencyIds, partitionSelection, planAudience,
} from '../../src/agency-promotion/audience.rules';

/**
 * FR15, item 1 - issue a promotion to All agencies or to a selection (2026-10-13).
 *
 * Acceptance: "All agencies cannot accidentally mean only the currently visible search page.
 * Selected audience is previewed and saved."
 *
 * ── Why that clause is about this codebase specifically ───────────────────────
 *
 * The agency picker this screen uses is `agencies(search)` in the promotion service, and it ends
 * with `take: 50`. A screen offering "select all" over what it had loaded would issue 50
 * promotions, report success, and leave every agency past the fiftieth with nothing - no error
 * anywhere. So `all` is a WORD the client sends and the server resolves against the master list;
 * it is never a list the client assembles.
 *
 * ── What was already there, and what the data model already settled ───────────
 *
 * Search by promotion number, title, agency name, agency code or project: already built.
 * `PromotionTemplate` separate from the issued record: already built. Saving not claiming a send:
 * already built, because sends are their own rows in `PromotionMessageSend`.
 *
 * An earlier note said FR15 was blocked on deciding whether "all agencies" meant one promotion
 * with many recipients or many promotions. It was not a decision to make: `AgencyPromotion.agencyId`
 * is a single required column with no recipient table anywhere, so a promotion belongs to exactly
 * one agency and an audience of N is N records. The note was wrong and nobody needed to be asked.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const ag = (id: string, code = id.toUpperCase(), name = `Agency ${id}`) => ({ id, code, name });

describe('"all" is never a list the client sent', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('the server queries the master list for it', () => {
    expect(svc).toContain("if (kind === 'all') {");
    expect(svc).toContain("where: { status: 'active' },");
  });

  it('and ignores any ids that came with it', () => {
    // `normaliseAgencyIds` is reached only on the 'selected' branch, below the early return.
    const allAt = svc.indexOf("if (kind === 'all') {");
    const idsAt = svc.indexOf('const asked = normaliseAgencyIds(agencyIds);');
    expect(allAt).toBeGreaterThan(-1);
    expect(idsAt).toBeGreaterThan(allAt);
  });

  it('the picker that stops at 50 is still there, and is not what resolves "all"', () => {
    // If this ever stops being true the comment explaining the clause goes stale, but the code
    // stays correct - the resolver does not call the picker at all.
    expect(svc).toContain('take: 50,');
    expect(svc).not.toContain('planAudience(\'all\', await this.agencies(');
  });
});

describe('a selection is checked against the master list', () => {
  it('ids that resolve are kept in the order they were asked for', () => {
    const { resolved, missing } = partitionSelection(['b', 'a'], [ag('a'), ag('b')]);
    expect(resolved.map((r) => r.id)).toEqual(['b', 'a']);
    expect(missing).toEqual([]);
  });

  it('ids that resolve to nothing are REPORTED, not dropped quietly', () => {
    // An id that matches nothing means the screen is out of step with the master list - an agency
    // disabled or merged since the page loaded. Issuing 1 when 2 were chosen, silently, is the
    // shortfall this whole item is about.
    const { resolved, missing } = partitionSelection(['a', 'ghost'], [ag('a')]);
    expect(resolved.map((r) => r.id)).toEqual(['a']);
    expect(missing).toEqual(['ghost']);
  });

  it('blanks and duplicates are cleaned up first', () => {
    expect(normaliseAgencyIds([' a ', 'a', '', '   ', 'b', null, undefined])).toEqual(['a', 'b']);
  });

  it('a non-array is not a selection', () => {
    expect(normaliseAgencyIds('a,b')).toEqual([]);
    expect(normaliseAgencyIds(null)).toEqual([]);
    expect(normaliseAgencyIds(undefined)).toEqual([]);
  });

  it('the service only resolves active agencies for a selection too', () => {
    expect(SRC('agency-promotion', 'agency-promotion.service.ts'))
      .toContain("where: { id: { in: asked }, status: 'active' },");
  });
});

describe('over the cap it refuses, it does not trim', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('the plan says so rather than silently shortening', () => {
    const plan = planAudience('all', Array.from({ length: AUDIENCE_CAP + 1 }, (_, i) => ag(`a${i}`)));
    expect(plan.count).toBe(AUDIENCE_CAP + 1);
    expect(plan.overCap).toBe(true);
    expect(plan.agencies.length).toBe(AUDIENCE_CAP + 1); // not cut down to the cap
  });

  it('exactly at the cap is allowed', () => {
    expect(planAudience('all', Array.from({ length: AUDIENCE_CAP }, (_, i) => ag(`a${i}`))).overCap).toBe(false);
  });

  it('the create throws with the real count and says nothing was issued', () => {
    expect(svc).toContain('if (plan.overCap) {');
    expect(svc).toContain('over the ${plan.cap} limit for one request.');
    expect(svc).toContain('Nothing was issued');
  });

  it('an empty audience is refused rather than reported as a successful nothing', () => {
    expect(svc).toContain('if (plan.count === 0) throw new BadRequestException(describeAudience(plan));');
  });
});

describe('the preview and the create cannot disagree', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('both call the same resolver', () => {
    const calls = svc.match(/this\.resolveAudience\(/g) ?? [];
    expect(calls.length).toBe(2); // previewAudience and createBulk, and nowhere else
  });

  it('both describe the audience with the same sentence builder', () => {
    expect(svc).toContain('summary: describeAudience(plan),');
  });

  it('the preview returns a count, a cap and a sample', () => {
    expect(svc).toContain('count: plan.count,');
    expect(svc).toContain('cap: plan.cap,');
    expect(svc).toContain('sample: plan.agencies.slice(0, 20)');
  });
});

describe('what the person reads before committing', () => {
  it('"all" says what all was taken to mean', () => {
    const s = describeAudience(planAudience('all', [ag('a'), ag('b')]));
    expect(s).toContain('2 promotions');
    expect(s).toContain('every active agency in the master list');
  });

  it('a selection says it is what they picked', () => {
    expect(describeAudience(planAudience('selected', [ag('a')]))).toContain('one for each agency you selected');
  });

  it('one agency is not called "1 promotions"', () => {
    expect(describeAudience(planAudience('selected', [ag('a')]))).toContain('1 promotion,');
  });

  it('a shortfall is stated in the same sentence', () => {
    const s = describeAudience(planAudience('selected', [ag('a')], ['ghost', 'gone']));
    expect(s).toContain('2 selected agencies are no longer in the master list');
    expect(s).toContain('were left out');
  });

  it('one missing agency reads as singular', () => {
    expect(describeAudience(planAudience('selected', [ag('a')], ['ghost'])))
      .toContain('1 selected agency is no longer in the master list');
  });

  it('nothing to issue says which kind of nothing it is', () => {
    expect(describeAudience(planAudience('all', []))).toContain('No active agencies in the master list');
    expect(describeAudience(planAudience('selected', []))).toContain('No agencies selected');
  });
});

describe('document numbers for a whole audience', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('the block is reserved once, before anything is written', () => {
    // Calling the single-number allocator N times would open N transactions on one row, and
    // calling it from inside the create's transaction would wait on a row that transaction holds.
    expect(svc).toContain('private async reservePromotionNumbers(n: number): Promise<string[]>');
    expect(svc).toContain('const numbers = await this.reservePromotionNumbers(plan.count);');
  });

  it('there is ONE allocator, not two', () => {
    // Two places minting document numbers is how two promotions end up with the same number.
    expect(svc).toContain('const [one] = await this.reservePromotionNumbers(1);');
    const upserts = svc.match(/agencyPromotionSequence\.upsert/g) ?? [];
    expect(upserts.length).toBe(1);
  });

  it('it bumps the sequence by the whole block', () => {
    expect(svc).toContain('update: { lastSeq: base + n, year },');
  });

  it('a new year restarts the count', () => {
    expect(svc).toContain('const base = cur?.year === year ? cur.lastSeq : 0;');
  });

  it('asking for none takes no numbers', () => {
    expect(svc).toContain('if (n < 1) return [];');
  });
});

describe('the writes are batched, and the batching is honest about it', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('split into chunks rather than one transaction over the audience', () => {
    expect(svc).toContain('for (const batch of chunk(plan.agencies, 25)) {');
  });

  it('chunk splits evenly and keeps everything', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([1, 2], 5)).toEqual([[1, 2]]);
    expect(chunk([], 3)).toEqual([]);
  });

  it('a nonsense chunk size throws instead of looping forever', () => {
    expect(() => chunk([1], 0)).toThrow('chunk size must be at least 1');
  });

  it('the response says how many were actually written', () => {
    // `requested` and `created` are both returned, so a partial run cannot read as a full one.
    expect(svc).toContain('requested: plan.count,');
    expect(svc).toContain('created: created.length,');
  });
});

describe('each promotion is a real, complete record', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('contact details are that agency\'s own, not the first one\'s', () => {
    expect(svc).toContain('const contactById = new Map(full.map((a) => [a.id, a]));');
    expect(svc).toContain('contactPerson: dto.contactPerson ?? c?.ownerName ?? null,');
  });

  it('every one gets its own audit entry', () => {
    expect(svc).toContain("await this.log(promo.id, actor, 'created', [{ newValue: promo.promotionNumber }], tx);");
  });

  it('offers and projects are attached to each', () => {
    expect(svc).toContain('offers: { create: offers },');
    expect(svc).toContain('projects: { create: projects },');
  });

  it('the no-stacking default still applies (A6)', () => {
    expect(svc).toContain('stackable: dto.stackable === true,');
  });
});

describe('who may do it', () => {
  const svc = SRC('agency-promotion', 'agency-promotion.service.ts');

  it('a whole audience is a management action', () => {
    expect(svc).toContain('private assertCanBulkIssue(actor: Actor) {');
    expect(svc).toContain('if (!this.isApprover(actor.role)) {');
  });

  it('both the create and the preview are gated', () => {
    // A preview that works and a save that refuses teaches people the feature is broken.
    const gates = svc.match(/this\.assertCanBulkIssue\(actor\);/g) ?? [];
    expect(gates.length).toBe(2);
  });

  it('issuing to one agency is unchanged - still ordinary work', () => {
    const createAt = svc.indexOf('async create(dto: CreatePromotionDto, actor: Actor) {');
    const body = svc.slice(createAt, svc.indexOf('async previewAudience', createAt));
    expect(body).not.toContain('assertCanBulkIssue');
  });
});

describe('the routes are reachable', () => {
  const ctrl = SRC('agency-promotion', 'agency-promotion.controller.ts');

  it('both are declared', () => {
    expect(ctrl).toContain("@Post('audience/preview')");
    expect(ctrl).toContain("@Post('bulk')");
  });

  it('and declared above the parameterised POST routes', () => {
    /**
     * Nest matches in declaration order, so a literal path declared after a parameterised one is a
     * route that silently never runs. But shadowing happens WITHIN one HTTP method: `@Get(':id')`
     * is declared above these and cannot shadow a POST.
     *
     * My first version of this test compared against any parameterised route of any method and
     * failed on correct code. Narrowing it to POST is the actual rule, not a loosening.
     *
     * Matched at line starts, so a doc comment mentioning a decorator cannot be what satisfies it -
     * that exact mistake has been made in this repo's tests before.
     */
    const lineIndex = (re: RegExp) => {
      const m = ctrl.match(re);
      return m && m.index !== undefined ? m.index : -1;
    };
    const bulkAt = lineIndex(/^\s*@Post\('bulk'\)$/m);
    const previewAt = lineIndex(/^\s*@Post\('audience\/preview'\)$/m);
    const firstParamPost = lineIndex(/^\s*@Post\(':id/m);
    expect(bulkAt).toBeGreaterThan(-1);
    expect(previewAt).toBeGreaterThan(-1);
    expect(firstParamPost).toBeGreaterThan(-1); // there is one, so the ordering matters
    expect(firstParamPost).toBeGreaterThan(bulkAt);
    expect(firstParamPost).toBeGreaterThan(previewAt);
  });
});

describe('the payload shape', () => {
  const dto = SRC('agency-promotion', 'dto.ts');

  it('audience is a word, with only the values the rules know', () => {
    // 'online' and 'freelance' joined 'all' and 'selected' on 2026-12-15 (owner's feedback #16);
    // each is a word the server resolves, never a list sent by the page.
    expect(dto).toContain("@IsString() @IsIn(['all', 'online', 'freelance', 'selected']");
  });

  it('the bulk DTO does not inherit the single-agency requirement', () => {
    // CreatePromotionDto requires `agencyId`; extending it would force every bulk caller to send a
    // dummy value, and a required field nobody means is a field nobody checks.
    expect(dto).toContain('export class BulkCreatePromotionDto extends AudienceDto {');
    const start = dto.indexOf('export class BulkCreatePromotionDto');
    const body = dto.slice(start, dto.indexOf('export class ApprovePromotionDto'));
    expect(body).not.toContain('agencyId!');
  });

  it('agencyIds is optional, because "all" sends none', () => {
    expect(dto).toContain('@IsOptional() @IsArray() @IsString({ each: true })\n  agencyIds?: string[];');
  });
});
