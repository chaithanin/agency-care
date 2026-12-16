import { readFileSync } from 'fs';
import { join } from 'path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AgencyPromotionService } from '../../src/agency-promotion/agency-promotion.service';
import { AudienceDto } from '../../src/agency-promotion/dto';
import {
  AUDIENCE_CAP, AUDIENCE_KINDS, audienceGroupWhere, describeAudience, isAudienceGroup, planAudience,
} from '../../src/agency-promotion/audience.rules';

/**
 * Who a promotion goes to (owner's feedback of 15 Dec 2026, #16: "all / online / freelance / a
 * selected list"; the online flag on an agency approved the same day).
 *
 * The two new choices are WORDS the server resolves from the master list, exactly like 'all' - the
 * page's own agency picker stops at 50, so a list built there would silently mean "the first fifty".
 * The cap of 500 and its refusal (never a quiet trim) are unchanged.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const MGR = { id: 'u-mgr', name: 'Mgr', role: 'manager' };
const refs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, code: `C${i}`, name: `Agency ${i}` }));

describe('the audience words', () => {
  it('are the four the owner named', () => {
    expect([...AUDIENCE_KINDS]).toEqual(['all', 'online', 'freelance', 'selected']);
  });

  it('online and freelance are groups of the master list; all and selected are not', () => {
    expect(isAudienceGroup('online')).toBe(true);
    expect(isAudienceGroup('freelance')).toBe(true);
    expect(isAudienceGroup('all')).toBe(false);
    expect(isAudienceGroup('selected')).toBe(false);
    expect(isAudienceGroup('company')).toBe(false);
  });

  it('online is the flag on the agency; freelance is its type', () => {
    expect(audienceGroupWhere('online')).toEqual({ isOnline: true });
    expect(audienceGroupWhere('freelance')).toEqual({ agencyType: 'freelance' });
  });

  it('the sentence says which group was counted, and says so when it is empty', () => {
    expect(describeAudience(planAudience('online', refs(3)))).toBe('3 promotions, one for every active online agency in the master list.');
    expect(describeAudience(planAudience('freelance', refs(1)))).toBe('1 promotion, one for every active freelance agency in the master list.');
    expect(describeAudience(planAudience('online', []))).toBe('No active online agencies in the master list, so there is nothing to issue.');
    // controls: the old wording is untouched
    expect(describeAudience(planAudience('all', refs(2)))).toBe('2 promotions, one for every active agency in the master list.');
    expect(describeAudience(planAudience('selected', []))).toBe('No agencies selected, so there is nothing to issue.');
  });

  it('a group over the cap is over the cap, like any other audience', () => {
    expect(planAudience('online', refs(AUDIENCE_CAP)).overCap).toBe(false);
    expect(planAudience('online', refs(AUDIENCE_CAP + 1)).overCap).toBe(true);
  });
});

describe('the DTO takes the new words and nothing else', () => {
  const check = (body: object) => validateSync(plainToInstance(AudienceDto, body)).map((e) => e.property);

  it.each(['all', 'online', 'freelance', 'selected'])('%s is accepted', (audience) => {
    expect(check({ audience })).toEqual([]);
  });

  it.each(['company', 'one', '', 'ONLINE'])('%p is refused', (audience) => {
    expect(check({ audience })).toContain('audience');
  });
});

describe('the server resolves a group itself', () => {
  function svc(rows: { id: string; code: string; name: string }[]) {
    const findMany = jest.fn().mockResolvedValue(rows);
    const prisma = { agency: { findMany } };
    return { s: new AgencyPromotionService(prisma as never), findMany };
  }

  it('online: every ACTIVE agency marked online - ids sent along are ignored', async () => {
    const { s, findMany } = svc(refs(2));
    const res = await s.previewAudience({ audience: 'online', agencyIds: ['x1', 'x2', 'x3'] }, MGR);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({ status: 'active', isOnline: true });
    expect(res.audience).toBe('online');
    expect(res.count).toBe(2);
    expect(res.summary).toContain('every active online agency');
  });

  it('freelance: every ACTIVE agency whose type is freelance', async () => {
    const { s, findMany } = svc(refs(4));
    const res = await s.previewAudience({ audience: 'freelance' }, MGR);
    expect(findMany.mock.calls[0][0].where).toEqual({ status: 'active', agencyType: 'freelance' });
    expect(res.count).toBe(4);
  });

  it('over 500 is refused in the preview, as it is for all', async () => {
    const { s } = svc(refs(AUDIENCE_CAP + 1));
    const res = await s.previewAudience({ audience: 'online' }, MGR);
    expect(res.overCap).toBe(true);
    expect(res.cap).toBe(AUDIENCE_CAP);
  });

  it('only the approver roles may issue to a group, as for any audience of more than one', async () => {
    const { s, findMany } = svc(refs(2));
    await expect(s.previewAudience({ audience: 'online' }, { id: 'u-s', role: 'sales' })).rejects.toThrow(/Manager or above/);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('the group branch sits after the unchanged all branch, in the one resolver', () => {
    const svcSrc = SRC('agency-promotion', 'agency-promotion.service.ts');
    const all = svcSrc.indexOf("if (kind === 'all') {");
    const group = svcSrc.indexOf('if (isAudienceGroup(kind)) {');
    expect(all).toBeGreaterThan(-1);
    expect(group).toBeGreaterThan(all);
    expect(svcSrc).toContain("where: { status: 'active', ...audienceGroupWhere(kind) },");
    // still one resolver for the preview and the create
    expect(svcSrc.split('this.resolveAudience(').length - 1).toBe(2);
  });
});

describe('the agency carries the online flag', () => {
  it('in the schema, defaulting to not online', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    const i = schema.indexOf('model Agency {');
    const body = schema.slice(i, schema.indexOf('\n}', i));
    expect(body).toMatch(/isOnline\s+Boolean\s+@default\(false\)\s+@map\("is_online"\)/);
  });

  it('and the agency form may send it', () => {
    const dto = SRC('agency', 'dto', 'agency.dto.ts');
    expect(dto).toMatch(/@IsOptional\(\)\s+@IsBoolean\(\)\s+isOnline\?: boolean;/);
  });
});
