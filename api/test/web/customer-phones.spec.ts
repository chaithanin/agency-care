import { readFileSync } from 'fs';
import { join } from 'path';
import {
  kindLabel, offersWhatsApp, phoneCaption, phonesText, sourceText, telHref, waHref, type CustomerPhone,
} from '../../../web/src/utils/customerPhones';

/**
 * #11 Several phone numbers per customer, including WhatsApp (owner, 2026-12-15), as the web shows them:
 * the Phones section on the customer page, the Lead Registration list's contact cell and its export.
 * The words and links are run; the pages are read only for what nothing else can say.
 */
// a JSX comment `{/* … */}` goes whole, so what is around it reads as written
const strip = (t: string) => t.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const web = (...p: string[]) => strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8'));

const phone = (p: Partial<CustomerPhone> = {}): CustomerPhone => ({
  id: 'p1', number: '081 234 5678', normalized: '+66812345678', kind: 'whatsapp', label: null, isPrimary: false, source: 'manual', ...p,
});

describe('#11 the words and the links', () => {
  it('a call uses the number with its country code; WhatsApp opens wa.me with the digits', () => {
    expect(telHref(phone())).toBe('tel:+66812345678');
    expect(telHref(phone({ normalized: '' }))).toBe('tel:0812345678');
    expect(waHref(phone())).toBe('https://wa.me/66812345678');
    expect(waHref(phone({ normalized: '' }))).toBeNull();
  });

  it('WhatsApp is offered for a WhatsApp number and a mobile, not for a landline, LINE or other', () => {
    expect(['whatsapp', 'mobile', 'phone', 'line', 'other'].map((kind) => offersWhatsApp({ kind }))).toEqual([true, true, false, false, false]);
  });

  it('what a number is, under it, and where it came from', () => {
    expect(phoneCaption(phone({ label: ' Work ', isPrimary: true }))).toBe('WhatsApp · Work · primary');
    expect(phoneCaption(phone({ kind: 'phone' }))).toBe('Telephone');
    expect(kindLabel('fax')).toBe('Other');
    expect(sourceText('zoho')).toBe('from Zoho');
    expect(sourceText('manual')).toBe('added by hand');
  });

  it('the export writes each with its kind and label', () => {
    expect(phonesText([phone({ label: 'Work' }), phone({ number: '+7 916 123 4567', kind: 'mobile' })])).toBe('081 234 5678 (WhatsApp, Work); +7 916 123 4567 (Mobile)');
    expect(phonesText(null)).toBe('');
  });
});

describe('#11 the customer page', () => {
  const page = web('pages', 'CustomerDetailPage.tsx');
  const section = web('components', 'CustomerPhonesSection.tsx');

  it('the Phones section sits under Telephone, Mobile and Email, with the server\'s own edit rule', () => {
    expect(page).toMatch(/<InfoRow label="Email" value=\{c\.email \|\| foundElsewhere\('email'\)\} \/>\s*<CustomerPhonesSection customerId=\{c\.id\} phones=\{c\.phones\} editable=\{!!c\.phonesEditable\} \/>/);
    // Telephone and Mobile are shown as they were
    expect(page).toContain('<InfoRow label="Telephone" value={c.phone || foundElsewhere(\'phone\')} />');
    expect(page).toContain('<InfoRow label="Mobile" value={c.mobile} />');
  });

  it('add, edit, mark primary and remove go to the phones routes; the buttons only for an editor', () => {
    expect(section).toContain('const base = `/customer-leads/${customerId}/phones`;');
    expect(section).toMatch(/api\.post\(base, v\)/);
    expect(section).toMatch(/api\.patch\(`\$\{base\}\/\$\{editing\.id\}`, v\)/);
    expect(section).toMatch(/api\.patch\(`\$\{base\}\/\$\{p\.id\}`, \{ isPrimary: true \}\)/);
    expect(section).toMatch(/api\.delete\(`\$\{base\}\/\$\{p\.id\}`\)/);
    expect(section).toMatch(/\{editable && list && \(\s*<Button/);
    expect(section).toMatch(/\{editable && \(\s*<>/);
    // removing asks first, and says Telephone and Mobile stay
    expect(section).toMatch(/confirmAction\(\{[\s\S]*Telephone and Mobile are not changed\.[\s\S]*destructive: true/);
  });

  it('every number can be called, and a WhatsApp number or a mobile opened in WhatsApp', () => {
    expect(section).toMatch(/<IconButton size="small" component="a" href=\{telHref\(p\)\}/);
    expect(section).toMatch(/const wa = offersWhatsApp\(p\) \? waHref\(p\) : null;/);
    expect(section).toMatch(/href=\{wa\} target="_blank" rel="noopener noreferrer"/);
  });

  it('a list that could not be read says so; an older server shows nothing', () => {
    expect(section).toContain('The other numbers could not be read just now.');
    expect(section).toMatch(/if \(phones === undefined\) return null;/);
  });
});

describe('#11 the Lead Registration list', () => {
  const cell = web('components', 'LeadContactCell.tsx');
  const page = web('pages', 'CustomerManagementPage.tsx');

  it('the contact cell writes out the further numbers after Telephone and Mobile, each calling', () => {
    expect(cell).toMatch(/\{mobile && line\([^\n]+\n\s*\{more\.map\(\(p\) => \(/);
    expect(cell).toMatch(/line\(icon\(p\.kind === 'whatsapp' \? WhatsAppIcon : p\.kind === 'phone' \? PhoneIcon : SmartphoneIcon\), p\.number, telHref\(p\), `Call \$\{p\.number\}`\)/);
    expect(cell).toMatch(/\{phoneCaption\(p\)\}/);
    expect(cell).toMatch(/!phone && !mobile && !email && !found\.length && !more\.length/);
  });

  it('the export has them in their own column', () => {
    expect(page).toMatch(/'Name', 'Phone', 'Mobile', 'Other numbers', 'Email'/);
    expect(page).toMatch(/l\.name, l\.phone, l\.mobile, phonesText\(l\.phones\), l\.email,/);
  });
});
