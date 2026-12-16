import { readFileSync } from 'fs';
import { join } from 'path';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAgencyDto, UpdateAgencyDto } from '../../src/agency/dto/agency.dto';
import { AGENCY_WECHAT_MIGRATION_STATEMENTS, applyAgencyWechatMigrations } from '../../src/agency/agency-wechat.migrations';
import { auditSnapshot } from '../../src/audit/audit-record';

/**
 * The agency's WeChat (owner, 2026-12-15: "Activity Plan: a column for the agency's chat channel,
 * LINE group, WhatsApp, WeChat"). One nullable column, set on the agency form.
 */

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');

describe('the column', () => {
  it('is one nullable column, added only if missing, mirroring the schema', () => {
    expect(AGENCY_WECHAT_MIGRATION_STATEMENTS).toEqual(['ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "wechat" TEXT']);
    const model = read('api', 'prisma', 'schema.prisma').match(/model Agency \{[\s\S]*?\n\}/)![0];
    expect(model).toMatch(/\n\s+wechat\s+String\?\s/);
    expect(model).toContain('@@map("agencies")');
  });

  it('says how to undo it, and is run last at start-up with its own log line', async () => {
    expect(read('api', 'src', 'agency', 'agency-wechat.migrations.ts')).toContain('ALTER TABLE "agencies" DROP COLUMN IF EXISTS "wechat";');
    const prisma = read('api', 'src', 'prisma', 'prisma.service.ts');
    const line = prisma.split('\n').find((l) => l.includes('applyAgencyWechatMigrations(this)'))!;
    expect(line).toContain(".then(() => this.logger.log('Agency WeChat column ready'))");
    expect(line).toContain('.catch((e) => this.logger.error(');
    expect(prisma.indexOf('applyAgencyWechatMigrations(this)')).toBeGreaterThan(prisma.indexOf('applyAgencyRequestTypesMigrations(this)'));
    const ran: string[] = [];
    await applyAgencyWechatMigrations({ $executeRawUnsafe: async (sql: string) => { ran.push(sql); } });
    expect(ran).toEqual([...AGENCY_WECHAT_MIGRATION_STATEMENTS]);
  });
});

describe('the agency form saves it', () => {
  const problems = async (cls: typeof CreateAgencyDto | typeof UpdateAgencyDto, body: object) =>
    (await validate(plainToInstance(cls, body) as object, { skipMissingProperties: true })).filter((e) => e.property === 'wechat');

  it('an id or a link is taken; empty is fine; too long or not text is refused', async () => {
    expect(await problems(CreateAgencyDto, { name: 'A', wechat: 'wxid_abc123' })).toEqual([]);
    expect(await problems(UpdateAgencyDto, { wechat: 'https://u.wechat.com/abc' })).toEqual([]);
    expect(await problems(UpdateAgencyDto, { wechat: null })).toEqual([]);
    expect(await problems(UpdateAgencyDto, { wechat: 'x'.repeat(201) })).toHaveLength(1);
    expect(await problems(UpdateAgencyDto, { wechat: 42 })).toHaveLength(1);
  });

  it('the form has the field, sends it, and can clear it; WeChat is a preferred channel', () => {
    const form = read('web', 'src', 'components', 'AddAgencyDialog.tsx');
    expect(form).toContain("wechat: (editFor as any).wechat ?? ''");
    expect(form).toContain('wechat: clearable(form.wechat)');
    expect(form).toMatch(/<TextField label="WeChat" value=\{form\.wechat\}/);
    expect(form).toContain("['Phone', 'LINE', 'WhatsApp', 'WeChat', 'Email']");
  });

  it('the agency page shows it', () => {
    expect(read('web', 'src', 'pages', 'AgencyDetailPage.tsx')).toContain('<Row label="WeChat" value={(a as any).wechat} />');
  });

  it('like a LINE id, it is not copied into History', () => {
    expect(auditSnapshot({ name: 'World Class', wechat: 'wxid_abc123' }, ['name', 'wechat'])).toEqual({ name: 'World Class' });
  });
});

describe('the Activity Plan reads the chat channels with each plan', () => {
  it('the plan list selects them on the agency', () => {
    const svc = read('api', 'src', 'visit', 'visit.service.ts');
    expect(svc).toContain('groupChatLink: true, lineOa: true, lineId: true, whatsapp: true, wechat: true,');
  });
});
