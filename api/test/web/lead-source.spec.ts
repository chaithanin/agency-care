import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { channelInText, leadSourceOf, leadSourceText } from '../../../web/src/utils/leadSource';

/**
 * Dashboard -> New Customers Registered: where each customer came from, as an icon (owner, 2026-12-12,
 * with a screenshot of the list: "add icon from here this leads coming from, from facebook leads,
 * whatsapp or instegram ads, or anything else").
 *
 * The TYPE column said "Online · Facebook" or "Online · other" in words only, and nothing said whether
 * a Facebook customer came from a Lead Ads form, a Messenger chat or a Zoho import.
 *
 * What this proves:
 *  - Meta's own imports name the exact kind (Lead Ads form, WhatsApp, Facebook or Instagram message);
 *  - a Zoho lead shows the channel it began on, says it came via Zoho, and keeps Zoho's own words
 *    (which form) only when they say more than the channel's name;
 *  - Zoho's 'other' is read again from its Lead_Source text, and "Online" is never taken for LINE;
 *  - walk-in, call and agency customers get their own icons, and a lead with nothing recorded says so;
 *  - an older server that sends only the words still gets an icon;
 *  - every key is one the existing LeadSourceIcon draws, so a source looks the same on every page;
 *  - the dialog draws it, searches it, and shows it on the customer's own panel.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe("Meta's own imports say exactly what the customer came from", () => {
  it('a Lead Ads form, on Facebook or on Instagram', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'facebook', dataSource: 'meta_lead_ads' }))
      .toEqual({ key: 'facebook', label: 'Facebook Lead Ads', kind: 'Online', via: null, detail: null });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'instagram', dataSource: 'meta_lead_ads' }))
      .toMatchObject({ key: 'instagram', label: 'Instagram Lead Ads' });
  });

  it('a WhatsApp chat, and a Facebook or Instagram message', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'whatsapp', dataSource: 'meta_whatsapp' })).toMatchObject({ key: 'whatsapp', label: 'WhatsApp', via: null });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'facebook', dataSource: 'meta_message' })).toMatchObject({ key: 'facebook', label: 'Facebook message' });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'instagram', dataSource: 'meta_message' })).toMatchObject({ key: 'instagram', label: 'Instagram message' });
  });
});

describe('a Zoho lead shows the channel it began on, and that it came via Zoho', () => {
  it("keeps Zoho's own words when they name the form", () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'facebook', dataSource: 'zoho_import', leadSource: 'Facebook : LOVE it form' }))
      .toEqual({ key: 'facebook', label: 'Facebook', kind: 'Online', via: 'via Zoho', detail: 'Facebook : LOVE it form' });
  });

  it('NEGATIVE - drops them when they only repeat the channel', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'facebook', dataSource: 'zoho_import', leadSource: 'Facebook' }).detail).toBeNull();
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'whatsapp', dataSource: 'zoho_import', leadSource: 'whatsapp' }).detail).toBeNull();
  });

  it("reads Zoho's 'other' again from its Lead_Source text", () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'other', dataSource: 'zoho_import', leadSource: 'Website Visit' }))
      .toMatchObject({ key: 'website', label: 'Website', via: 'via Zoho', detail: 'Website Visit' });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'other', dataSource: 'zoho_import', leadSource: 'Live Chat' })).toMatchObject({ key: 'website' });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'other', dataSource: 'zoho_import', leadSource: 'Referral from a friend' }))
      .toEqual({ key: 'other', label: 'Referral from a friend', kind: 'Online', via: 'via Zoho', detail: null });
  });

  it('LINE OA and Google Ads keep their own icons', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'line_official', dataSource: 'zoho_import', leadSource: 'LINE OA - Lumpini' }))
      .toMatchObject({ key: 'line_official', label: 'LINE Official', detail: 'LINE OA - Lumpini' });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'google_ads', dataSource: 'zoho_import', leadSource: 'Google Ads' }))
      .toMatchObject({ key: 'google_ads', label: 'Google Ads', detail: null });
  });
});

describe('the words of a free-text source', () => {
  it.each([
    ['Facebook : LOVE it form', 'facebook'], ['FB: Lead form', 'facebook'], ['Messenger', 'facebook'],
    ['Instagram Ads', 'instagram'], ['IG: story', 'instagram'], ['WhatsApp Business', 'whatsapp'], ['Whats App', 'whatsapp'],
    ['Line OA', 'line'], ['TikTok Ads', 'tiktok'], ['Telegram group', 'telegram'], ['Google Adwords', 'google_ads'],
    ['Website Visit', 'website'], ['Email campaign', 'email'], ['Walk-in', 'walk_in'], ['Direct Call', 'call'],
  ])('%s -> %s', (text, key) => {
    expect(channelInText(text)?.key).toBe(key);
  });

  it('NEGATIVE - "Online" is not LINE, and words naming no channel name none', () => {
    expect(channelInText('Online')).toBeNull();
    expect(channelInText('Offline event')).toBeNull();
    expect(channelInText('Referral')).toBeNull();
    expect(channelInText('')).toBeNull();
    expect(channelInText(null)).toBeNull();
  });
});

describe('customers who did not come in online', () => {
  it('walk-in, call and agency each have their own icon, and no "Online" under them', () => {
    expect(leadSourceOf({ leadType: 'walk_in', onlineChannel: null, dataSource: 'system' })).toEqual({ key: 'walk_in', label: 'Walk-in', kind: null, via: null, detail: null });
    expect(leadSourceOf({ leadType: 'call', onlineChannel: null })).toMatchObject({ key: 'call', label: 'Call', kind: null });
    expect(leadSourceOf({ leadType: 'agency', onlineChannel: null, dataSource: 'venio_import' })).toMatchObject({ key: 'agency', label: 'Agency', via: 'via Venio' });
  });

  it('a direct call recorded as an online channel is a call', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'direct_call' })).toMatchObject({ key: 'call', label: 'Direct call', kind: 'Online' });
  });

  it('a free-text channel is shown in its own words', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'Agoda' })).toMatchObject({ key: 'other', label: 'Agoda' });
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'Our website' })).toMatchObject({ key: 'website', label: 'Website', detail: null });
  });

  it('NEGATIVE - nothing recorded says so, and never claims a channel', () => {
    expect(leadSourceOf({ leadType: 'online', onlineChannel: 'other' })).toEqual({ key: 'other', label: 'Source not recorded', kind: 'Online', via: null, detail: null });
    expect(leadSourceOf({ leadType: null, onlineChannel: null, dataSource: null, leadSource: null })).toMatchObject({ key: 'other', label: 'Source not recorded', kind: null });
  });
});

describe('an older server that sends only the words', () => {
  it('still gets an icon', () => {
    expect(leadSourceOf({ type: 'Online · Facebook' })).toMatchObject({ key: 'facebook', label: 'Facebook', kind: 'Online' });
    expect(leadSourceOf({ type: 'Online · Telegram' })).toMatchObject({ key: 'telegram' });
    expect(leadSourceOf({ type: 'Online' })).toMatchObject({ key: 'other', label: 'Source not recorded', kind: 'Online' });
    expect(leadSourceOf({ type: 'Walk-in' })).toMatchObject({ key: 'walk_in' });
    expect(leadSourceOf({ type: 'Agency' })).toMatchObject({ key: 'agency' });
  });

  it('NEGATIVE - the words are not read when the fields are there', () => {
    expect(leadSourceOf({ type: 'Online · Facebook', leadType: 'walk_in' })).toMatchObject({ key: 'walk_in' });
  });
});

describe('one line for search and a screen reader', () => {
  it('says the source, the kind, the system in between and the form', () => {
    expect(leadSourceText(leadSourceOf({ leadType: 'online', onlineChannel: 'facebook', dataSource: 'zoho_import', leadSource: 'Facebook : LOVE it form' })))
      .toBe('Facebook · Online · via Zoho · Facebook : LOVE it form');
    expect(leadSourceText(leadSourceOf({ leadType: 'walk_in' }))).toBe('Walk-in');
  });
});

describe('the icon is the one every other page draws', () => {
  const icon = WEB('components', 'LeadSourceIcon.tsx');

  it('every key leadSourceOf can give is one LeadSourceIcon knows (only "other" falls to its chat bubble)', () => {
    const keys = ['facebook', 'instagram', 'whatsapp', 'line', 'line_official', 'tiktok', 'telegram', 'google_ads', 'website', 'email', 'call', 'walk_in', 'agency'];
    for (const k of keys) expect([k, new RegExp(`\\n  ${k}: \\{`).test(icon)]).toEqual([k, true]);
    expect(WEB('utils', 'leadSource.ts')).toMatch(/\| 'email' \| 'call' \| 'walk_in' \| 'agency' \| 'other';/);
  });
});

describe('the New Customers Registered list draws it', () => {
  const page = WEB('components', 'dashboard', 'NewCustomersDialog.tsx');

  it('in the Type column, above the date', () => {
    expect(page).toMatch(/<TableCell><SourceCell s=\{leadSourceOf\(r\)\} \/><Typography[^>]*>\{formatDate\(r\.registered\)\}/);
    // the cell moved to its own file (2026-12-15) so Lead Registration draws it the same way
    expect(page).toMatch(/import SourceCell from '\.\.\/LeadSourceCell';/);
    expect(WEB('components', 'LeadSourceCell.tsx')).toMatch(/<LeadSourceIcon source=\{s\.key\} title="Came from" \/>/);
  });

  it('the search box finds a customer by where they came from', () => {
    expect(page).toMatch(/r\.name, r\.type, leadSourceText\(leadSourceOf\(r\)\)/);
  });

  it("and on the customer's own panel", () => {
    expect(page).toMatch(/\['Came from', \(/);
  });
});
