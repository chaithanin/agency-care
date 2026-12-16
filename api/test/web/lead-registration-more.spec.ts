import { readFileSync } from 'fs';
import { join } from 'path';
import { formatDate } from '../../../web/src/utils/format';
import { appointmentLine, assignedChip, leadBriefText, type LeadBrief } from '../../../web/src/utils/leadBrief';

/**
 * Lead Registration, as the web shows it (owner's feedback, 2026-12-15):
 *   #10  the phone, email and nationality, with what was found elsewhere, and where the lead came from;
 *   #35  the seller's report (and a way to correct it), the deal, yesterday's and today's appointments;
 *   #36  the Manual mark names who gave the seller.
 * The rules are run; the pages are read only for what nothing else can say.
 */
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const web = (...p: string[]) => strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8'));

describe('#10 the list writes out the phone and email, and what was found elsewhere', () => {
  const page = web('pages', 'CustomerManagementPage.tsx');
  const cell = web('components', 'LeadContactCell.tsx');

  it('the contact cell: each number opens the phone or the mail app; the found ones say where from', () => {
    expect(cell).toMatch(/line\(icon\(PhoneIcon\), phone, `tel:\$\{phone\}`/);
    expect(cell).toMatch(/line\(icon\(SmartphoneIcon\), mobile, `sms:\$\{mobile\}`/);
    expect(cell).toMatch(/line\(icon\(EmailIcon\), email, `mailto:\$\{email\}`/);
    expect(cell).toMatch(/const found = \[\.\.\.fallbacksFor\(c, 'phone'\), \.\.\.fallbacksFor\(c, 'email'\)\];/);
    expect(cell).toMatch(/<FoundElsewhere found=\{found\} linked \/>/);
    expect(cell).toMatch(/zohoSentNothing\(c\) \? 'Zoho sent no phone or email' : 'No phone or email'/);
  });

  it('the desktop table and the phone cards both use it, with the nationality or the country, and the source icon', () => {
    expect(page.match(/<LeadContactCell c=\{r\} \/>/g)).toHaveLength(2);
    expect(page.match(/<LeadNationality nationality=\{r\.nationality\} countryHint=\{r\.countryHint\} \/>/g)).toHaveLength(2);
    expect(page.match(/<LeadSourceCell s=\{sourceOf\(r\)\} \/>/g)).toHaveLength(2);
    expect(web('components', 'LeadNationality.tsx')).toMatch(/Country from \$\{countryHint\.from\}\. The nationality is not recorded\./);
  });

  it('the same source cell as the Dashboard\'s New Customers list (PR #587), not a copy', () => {
    expect(web('components', 'dashboard', 'NewCustomersDialog.tsx')).toMatch(/import SourceCell from '\.\.\/LeadSourceCell';/);
    expect(page).toMatch(/import LeadSourceCell from '\.\.\/components\/LeadSourceCell';/);
    expect(web('components', 'dashboard', 'NewCustomersDialog.tsx')).not.toMatch(/function SourceCell/);
  });

  it('the export carries them too', () => {
    expect(page).toMatch(/'Name', 'Phone', 'Mobile', 'Other numbers', 'Email', 'Found elsewhere', 'Nationality', 'Lead Type', 'Source', 'Came from'/);
    expect(page).toMatch(/'Deal', 'Seller report', 'Photos'/);
  });
});

describe('#35 more on each lead', () => {
  const page = web('pages', 'CustomerManagementPage.tsx');

  it('the new columns are on by default and can be hidden like the others', () => {
    expect(page).toMatch(/\{ k: 'contact', l: 'Contact' \}, \{ k: 'nationality', l: 'Nationality' \}, \{ k: 'source', l: 'Source' \},\s*\{ k: 'report', l: 'Seller report' \}, \{ k: 'deal', l: 'Deal' \}, \{ k: 'appointments', l: 'Appointments' \},/);
    for (const k of ['nationality', 'source', 'report', 'deal', 'appointments']) expect(page).toContain(`show('${k}') && <TableCell`);
  });

  it('the seller\'s report: the newest talks, and the General Note tab to write or correct one', () => {
    expect(page).toMatch(/<LeadDiscussed brief=\{b\} lines=\{3\} \/>/);
    expect(page).toMatch(/navigate\(`\/customers\/\$\{r\.id\}\?tab=\$\{encodeURIComponent\('General Note'\)\}`\)/);
    expect(page).toMatch(/b\.discussed\.length \? 'Open or edit the notes' : 'Write a note'/);
    // a customer the viewer may not read has no button
    expect(page).toMatch(/\{!b\.restricted && \(\s*<Button/);
  });

  it('sold or holding: the deal and its stage; the appointments of yesterday and today, then the next step', () => {
    expect(page).toMatch(/show\('deal'\) && <TableCell>\{briefCell\(r, \(b\) => <LeadPipeline brief=\{b\} \/>\)\}<\/TableCell>/);
    expect(page).toMatch(/<LeadAppointments brief=\{b\} \/>/);
    expect(page).toMatch(/<LeadNext brief=\{b\} \/>/);
    const view = web('components', 'LeadBriefView.tsx');
    expect(view).toMatch(/if \(b\.restricted\) return <Quiet>\{KEPT_BACK\}<\/Quiet>;\s*const list = b\.appointments \?\? \[\];/);
    expect(view).toMatch(/None yesterday or today/);
    expect(web('pages', 'CustomerDetailPage.tsx')).toMatch(/part\("Yesterday's and today's appointments", <LeadAppointments brief=\{b\} \/>, true\)/);
  });

  it('an appointment line: the day in words, the time, what, status and seller', () => {
    const a = { id: 'a', date: '2026-12-15', time: '14:00', status: 'confirmed', what: 'Appointment: Online', who: 'Kim' };
    expect(appointmentLine(a, '2026-12-15', (s) => s.toUpperCase())).toBe('Today 14:00 · Appointment: Online · CONFIRMED · Kim');
    expect(appointmentLine({ ...a, date: '2026-12-14', time: null, who: null }, '2026-12-15', (s) => s)).toBe('Yesterday · Appointment: Online · confirmed');
    expect(appointmentLine({ ...a, date: '2026-12-01' }, '2026-12-15', (s) => s)).toBe(`${formatDate('2026-12-01')} 14:00 · Appointment: Online · confirmed · Kim`);
  });

  it('the search box finds a lead by its appointment too; an older server with no appointments is fine', () => {
    const base = { restricted: false, nationality: null, purpose: null, assigned: { how: 'nobody', by: null, at: null }, contact: null, discussed: [], discussedTotal: 0, next: null, deal: null } as unknown as LeadBrief;
    expect(leadBriefText({ ...base, appointments: [{ id: 'a', date: '2026-12-15', time: '14:00', status: 'confirmed', what: 'Appointment', who: 'Kim' }] }).join(' ')).toMatch(/Kim/);
    expect(() => leadBriefText(base)).not.toThrow();
  });
});

describe('#36 Manual names who gave the seller, from History', () => {
  it('Manual · the person, Registered · the person; without a name, the plain mark', () => {
    expect(assignedChip({ how: 'by_person', by: 'Nina', at: null })!.label).toBe('Manual · Nina');
    expect(assignedChip({ how: 'by_person', by: null, at: null })!.label).toBe('Manual');
    expect(assignedChip({ how: 'registration', by: 'Kim', at: null })!.label).toBe('Registered · Kim');
    expect(assignedChip({ how: 'registration', by: null, at: null })!.label).toBe('Registered');
  });

  it('nothing in History: no mark at all, never a guess', () => {
    expect(assignedChip({ how: 'not_recorded', by: null, at: null })).toBeNull();
    expect(assignedChip(null)).toBeNull();
  });

  it('the list shows it beside the seller, on the table and the phone cards', () => {
    const page = web('pages', 'CustomerManagementPage.tsx');
    expect(page).toMatch(/assignedChip\(\{ how: r\.assignedHow, by: r\.assignedByName \?\? null, at: r\.assignedAt \?\? null, rule: r\.assignedRule \?\? undefined \}\)/);
    expect(page.match(/\{assignedMark\(r\)\}/g)).toHaveLength(2);
  });
});
