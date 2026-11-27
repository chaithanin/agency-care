import { readFileSync } from 'fs';
import { join } from 'path';
import { ORIGINS, originOf, originWhere } from '../../src/customer-lead/origin.rules';

/** "Came from" (owner, 2026-11-27): where a customer came from, from what every importer already stamps. */
describe('where a customer came from', () => {
  it('reads the system that brought it in, not the channel or the typed source', () => {
    expect(originOf('zoho_import', 'facebook')).toBe('zoho'); // a Zoho lead that began as a Facebook ad came from Zoho
    expect(originOf('meta_lead_ads', 'facebook')).toBe('fb_lead_ads');
    expect(originOf('meta_lead_ads', 'instagram')).toBe('ig_lead_ads');
    expect(originOf('meta_lead_ads', null)).toBe('fb_lead_ads');
    expect(originOf('meta_whatsapp', 'whatsapp')).toBe('whatsapp');
    expect(originOf('venio_import', null)).toBe('venio');
    expect(originOf('excel_import', null)).toBe('excel');
    expect(originOf('mango_sales_report', null)).toBe('mango');
    expect(originOf(null, 'facebook')).toBe('created');
    expect(originOf('system', null)).toBe('created');
  });

  it('filters by the same rules; Facebook Lead Ads keep rows with no channel; unknown keys are ignored', () => {
    expect(originWhere([])).toBeNull();
    expect(originWhere(['nonsense'])).toBeNull();
    expect(originWhere(['zoho'])).toEqual({ OR: [{ dataSource: 'zoho_import' }] });
    expect(originWhere(['fb_lead_ads'])).toEqual({ OR: [{ dataSource: 'meta_lead_ads', OR: [{ onlineChannel: null }, { onlineChannel: { not: 'instagram' } }] }] });
    const created = originWhere(['created'])!.OR![0] as any;
    expect(created.OR[0]).toEqual({ dataSource: null });
    expect(created.OR[1].dataSource.notIn).toEqual(expect.arrayContaining(['zoho_import', 'meta_lead_ads', 'meta_whatsapp', 'venio_import', 'excel_import', 'mango_sales_report']));
    expect(originWhere(['zoho', 'whatsapp', 'zoho'])!.OR).toHaveLength(2);
  });

  it('every origin the filter offers is one the rules know, and the web shows the same list', () => {
    for (const o of ORIGINS) expect(originWhere([o.key])).not.toBeNull();
    const web = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'utils', 'origin.ts'), 'utf8');
    for (const o of ORIGINS) expect(web).toContain(`{ key: '${o.key}', label: '${o.label}' }`);
  });

  it('the list takes the filter, beside the other filters, without replacing the search', () => {
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'customer-lead', 'customer-lead.service.ts'), 'utf8');
    expect(svc).toContain('const origin = originWhere(inList(params.origin) ?? []);');
    expect(svc).toMatch(/where\.AND = \[\.\.\.\(\(where\.AND as Prisma\.CustomerLeadWhereInput\[\] \| undefined\) \?\? \[\]\), origin\]/);
  });
});
