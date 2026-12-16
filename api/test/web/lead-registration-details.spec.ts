import { readFileSync } from 'fs';
import { join } from 'path';
import { formatDateTime } from '../../../web/src/utils/format';
import { arrivalOf } from '../../../web/src/utils/origin';
import { assignedChip, contactLines } from '../../../web/src/utils/leadBrief';
import {
  countryHintText, fallbacksFor, lastContactedOf, lastContactedText, officeVisitPrefillOf, zohoSentNothing,
} from '../../../web/src/utils/leadDetails';

/**
 * Lead Registration and the customer page, as the web shows them (Nina, 2026-12-12). The rules are run;
 * the pages are read only for what nothing else can say (that they use the rules).
 */
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const web = (...p: string[]) => strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8'));

describe('when the lead arrived', () => {
  it('the source\'s own time, with both times in the tooltip when they differ', () => {
    const a = arrivalOf({ createdAt: '2026-12-12T02:35:00Z', originalCreatedAt: '2026-12-12T02:14:00Z', dataSource: 'zoho_import' });
    expect(a.at).toBe('2026-12-12T02:14:00Z');
    expect(a.note).toBe(`Arrived in Zoho ${formatDateTime('2026-12-12T02:14:00Z')} · added here ${formatDateTime('2026-12-12T02:35:00Z')}`);
    expect(arrivalOf({ createdAt: 'x', originalCreatedAt: '2026-12-01T00:00:00Z', dataSource: 'meta_lead_ads', onlineChannel: 'instagram' }).note)
      .toMatch(/^Arrived in Instagram Lead Ads /);
  });

  it('one time, no tooltip: typed here, or the two are the same minute', () => {
    expect(arrivalOf({ createdAt: '2026-12-12T02:35:00Z' })).toEqual({ at: '2026-12-12T02:35:00Z', note: null });
    expect(arrivalOf({ createdAt: '2026-12-12T02:35:20Z', originalCreatedAt: '2026-12-12T02:35:05Z', dataSource: 'zoho_import' }).note).toBeNull();
  });

  it('the list shows it with the time', () => {
    const page = web('pages', 'CustomerManagementPage.tsx');
    expect(page).toMatch(/const a = arrivalOf\(r\);/);
    expect(page).toMatch(/formatDateTime\(a\.at\)/);
    expect(page).not.toMatch(/formatDate\(r\.createdAt\)/);
  });
});

describe('how the seller was given, beside the seller', () => {
  it('Auto, Manual or Registered, with the whole sentence on hover; nothing when unknown', () => {
    expect(assignedChip({ how: 'automatic', by: 'Zoho', at: null })).toEqual({ label: 'Auto', hint: 'Automatic, from Zoho' });
    expect(assignedChip({ how: 'automatic', by: null, at: null, rule: 'Russian-speaking' })!.hint).toBe('Automatic, by the online rules (Russian-speaking)');
    const manual = assignedChip({ how: 'by_person', by: 'Nina', at: '2026-12-10T03:00:00Z' })!;
    // who entered it, on the mark itself (owner, 2026-12-15, #36)
    expect(manual).toEqual({ label: 'Manual · Nina', hint: `Manual, by Nina · ${formatDateTime('2026-12-10T03:00:00Z')}` });
    expect(assignedChip({ how: 'registration', by: 'Kim', at: null })).toEqual({ label: 'Registered · Kim', hint: 'Manual, chosen by Kim who registered the customer' });
    expect(assignedChip({ how: 'nobody', by: null, at: null })).toBeNull();
    expect(assignedChip({ how: 'not_recorded', by: null, at: null })).toBeNull();
    expect(assignedChip(undefined)).toBeNull();
  });

  it('the list reads it from the row', () => {
    expect(web('pages', 'CustomerManagementPage.tsx')).toMatch(/assignedChip\(\{ how: r\.assignedHow/);
  });
});

describe('who contacted the customer', () => {
  it('the first and the last, each with the person when a record names one', () => {
    const a = '2026-12-02T03:05:00.000Z', b = '2026-12-07T09:40:00.000Z';
    expect(contactLines({ contacted: true, firstAt: a, lastAt: b, firstBy: 'Osman', lastBy: null }))
      .toEqual([`First ${formatDateTime(a)} · Osman`, `Last ${formatDateTime(b)}`]);
    expect(contactLines({ contacted: true, firstAt: a, lastAt: a, firstBy: 'Kaew', lastBy: 'Kaew' })).toEqual([`${formatDateTime(a)} · Kaew`]);
  });
});

describe('the customer page', () => {
  const found = [
    { kind: 'phone' as const, value: '+66 81 234 5678', from: 'Facebook lead form' },
    { kind: 'email' as const, value: 'ann@x.co', from: 'Facebook lead form' },
  ];

  it('a value found elsewhere stands in only for a blank field', () => {
    expect(fallbacksFor({ contactFallbacks: found }, 'phone')).toEqual([found[0]]);
    expect(fallbacksFor({ mobile: '0811111111', contactFallbacks: found }, 'phone')).toEqual([]);
    expect(fallbacksFor({ email: 'own@x.co', contactFallbacks: found }, 'email')).toEqual([]);
    expect(fallbacksFor({ contactFallbacks: null }, 'email')).toEqual([]);
  });

  it('"Zoho sent no phone or email" only for a Zoho lead with none anywhere, and only when the search was made', () => {
    expect(zohoSentNothing({ dataSource: 'zoho_import', contactFallbacks: [] })).toBe(true);
    expect(zohoSentNothing({ dataSource: 'zoho_import', contactFallbacks: found })).toBe(false);
    expect(zohoSentNothing({ dataSource: 'zoho_import', contactFallbacks: null })).toBe(false);
    expect(zohoSentNothing({ dataSource: 'zoho_import', email: 'a@b.co', contactFallbacks: [] })).toBe(false);
    expect(zohoSentNothing({ dataSource: 'meta_lead_ads', contactFallbacks: [] })).toBe(false);
  });

  it('Last Contacted: the newer of the contact and the customer\'s own stamp, with its kind', () => {
    const entry = { at: '2026-12-09T05:00:00.000Z', how: 'WhatsApp', by: 'Kaew' };
    expect(lastContactedOf({ lastContactedAt: '2026-12-05T00:00:00.000Z', lastContact: entry })).toEqual(entry);
    expect(lastContactedOf({ lastContactedAt: '2026-12-10T00:00:00.000Z', lastContact: entry })).toEqual({ at: '2026-12-10T00:00:00.000Z', how: null, by: null });
    expect(lastContactedOf({ lastContactedAt: null, lastContact: null })).toBeNull();
    expect(lastContactedText(lastContactedOf({ lastContact: entry }))).toBe(`${formatDateTime(entry.at)} · WhatsApp · Kaew`);
    expect(lastContactedText(null)).toBe('—');
  });

  it('a country is shown as a country, not as the nationality', () => {
    expect(countryHintText({ country: 'Thailand', from: 'Zoho' })).toBe('— (country: Thailand)');
  });

  it('the page shows them, and the card of who contacted the customer on Home', () => {
    const page = web('pages', 'CustomerDetailPage.tsx');
    expect(page).toMatch(/value=\{c\.phone \|\| foundElsewhere\('phone'\)\}/);
    expect(page).toMatch(/value=\{c\.email \|\| foundElsewhere\('email'\)\}/);
    expect(page).toMatch(/Zoho sent no phone or email for this lead/);
    // the value found elsewhere and the country are drawn by the components the list shares (2026-12-15)
    expect(page).toMatch(/<FoundElsewhere found=\{fallbacksFor\(c, kind\)\} \/>/);
    expect(page).toMatch(/<LeadNationality countryHint=\{c\.countryHint\} \/>/);
    expect(web('components', 'LeadNationality.tsx')).toMatch(/countryHintText\(countryHint\)/);
    expect(page).toMatch(/lastContactedText\(lastContactedOf\(c\)\)/);
    expect(page).toMatch(/Has anyone contacted this customer\?/);
  });
});

describe('"Customer visited the office" opens the form the customer page opens', () => {
  const lead = {
    id: 'l1', name: 'Ann Lee', phone: '', mobile: '0811111111', agency: { id: 'a1', name: 'Asset', code: 'C001' },
    interestedProjects: ['Harmonia'], owners: [{ userId: 'u1', name: 'Osman' }, { userId: 'u2', name: null }],
    leadType: 'online', onlineChannel: 'facebook',
  };

  it('prefilled with the customer, the agency, the sellers as users, and Online with its platform', () => {
    expect(officeVisitPrefillOf(lead)).toEqual({
      leadId: 'l1', customerName: 'Ann Lee', customerPhone: '0811111111',
      agencyId: 'a1', agencyName: 'Asset', agencyCode: 'C001', interestedProjects: ['Harmonia'],
      sales: [{ id: 'u1', name: 'Osman' }, { id: 'u2', name: '' }], leadType: 'online', onlineChannel: 'facebook',
    });
    expect(officeVisitPrefillOf({ id: 'l2', agencyId: 'a9', agencyName: 'Other' })).toMatchObject({ leadId: 'l2', agencyId: 'a9', agencyName: 'Other', sales: [] });
  });

  it('the customer page, the list and the new-lead form all use it', () => {
    expect(web('pages', 'CustomerDetailPage.tsx')).toMatch(/prefill=\{officeVisitPrefillOf\(c\)\}/);
    const list = web('pages', 'CustomerManagementPage.tsx');
    expect(list).toMatch(/Customer visited the office/);
    expect(list).toMatch(/setVisitFor\(officeVisitPrefillOf\(data\)\)/);
    const form = web('components', 'CustomerFormDialog.tsx');
    expect(form).toMatch(/The customer is at the office now/);
    expect(form).toMatch(/\{!editing && \(\s*<FormControlLabel/);
    expect(form).toMatch(/if \(!editing && atOffice && leadId\)/);
  });

  it('the customer form edits the nationality, from the deal dialog\'s list of countries', () => {
    const form = web('components', 'CustomerFormDialog.tsx');
    expect(form).toMatch(/import \{ COUNTRIES \} from '\.\.\/utils\/countries';/);
    expect(form).toMatch(/label="Nationality"/);
    expect(form).toMatch(/nationality: \(form\.nationality \?\? ''\)\.trim\(\) \|\| null/);
  });
});
