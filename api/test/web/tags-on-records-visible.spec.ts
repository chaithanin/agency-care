import * as fs from 'fs';
import * as path from 'path';

/**
 * Tags people can actually set, read and search by.
 *
 * The lead form's Tags field was `options={[]}` — a free-text box that suggested nothing — and the
 * leads list drew each tag as three anonymous 3px bars, so a reader could tell a lead had tags but
 * never which. On the deal side it was worse: the server has accepted `labels` on a deal since the
 * field existed and **no screen ever sent them**, so the only way a deal got a tag was the Venio
 * import; the board coloured five names from a hard-coded map and everything else grey, and its
 * filter took one tag at a time.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const LEAD_SVC = fs.readFileSync(api('customer-lead', 'customer-lead.service.ts'), 'utf8');
const LEAD_CTL = fs.readFileSync(api('customer-lead', 'customer-lead.controller.ts'), 'utf8');
const DEALS_SVC = fs.readFileSync(api('deals', 'deals.service.ts'), 'utf8');
const DEALS_CTL = fs.readFileSync(api('deals', 'deals.controller.ts'), 'utf8');
const LEAD_MOD = fs.readFileSync(api('customer-lead', 'customer-lead.module.ts'), 'utf8');
const DEALS_MOD = fs.readFileSync(api('deals', 'deals.module.ts'), 'utf8');
const FORM = fs.readFileSync(web('components', 'CustomerFormDialog.tsx'), 'utf8');
const LEADS = fs.readFileSync(web('pages', 'CustomerManagementPage.tsx'), 'utf8');
const DEALS = fs.readFileSync(web('pages', 'DealsPage.tsx'), 'utf8');
const HOOK = fs.readFileSync(web('hooks', 'useTags.ts'), 'utf8');
const LEAD_DETAIL = fs.readFileSync(web('pages', 'CustomerDetailPage.tsx'), 'utf8');

describe('a person can put tags on a lead', () => {
  it('the form offers the shared vocabulary instead of nothing', () => {
    expect(FORM).toMatch(/options=\{tagOptions\.map\(\(t\) => t\.label\)\}/);
    expect(FORM).not.toMatch(/multiple freeSolo options=\{\[\]\}/);
  });

  it('with each tag in its own colour', () => {
    expect(FORM).toMatch(/<TagChip label=\{option\} color=\{tagColor\(option\)\}/);
  });

  it('and whatever is typed is folded to one canonical spelling on the server', () => {
    expect(LEAD_SVC).toMatch(/canonicaliseFor\('lead', d\.tags\)/);
    expect(LEAD_SVC).toMatch(/canonicaliseFor\('lead', dto\.tags\)/);
  });

  it('through the module that provides the vocabulary', () => {
    expect(LEAD_MOD).toMatch(/TagModule/);
  });
});

describe('a person can put tags on a deal', () => {
  it('there is a Tags field in the deal dialog at last', () => {
    expect(DEALS).toMatch(/options=\{dealTags\.map\(\(t\) => t\.label\)\}/);
    expect(DEALS).toMatch(/value=\{form\.labels \?\? \[\]\}/);
  });

  it('it is loaded and saved with the rest of the deal', () => {
    expect(DEALS).toMatch(/labels: d\.labels \?\? \[\]/);
    expect(DEALS).toMatch(/labels: form\.labels \?\? \[\]/);
  });

  it('and folded to one canonical spelling on the server', () => {
    expect(DEALS_SVC).toMatch(/canonicaliseFor\('deal', dto\.labels\)/);
    expect(DEALS_MOD).toMatch(/TagModule/);
  });

  it('saving a deal no longer reports an untouched array as changed', () => {
    // two arrays are never `!==`-equal, so `labels` and `interestedProjects` landed in the audit
    // log and the realtime event on every single save
    expect(DEALS_SVC).toMatch(/Array\.isArray\(prev\) && Array\.isArray\(v\)/);
  });
});

describe('a tag is readable wherever it is drawn', () => {
  it('the leads list shows named chips, not anonymous bars', () => {
    expect(LEADS).toMatch(/<TagChip key=\{tg\} label=\{tg\} color=\{tagColor\(tg\)\}/);
    expect(LEADS).not.toMatch(/height: 3, width: 16, borderRadius: 2, bgcolor: 'primary\.main'/);
  });

  it('the deal cards and the deal table use the same chip', () => {
    expect(DEALS).toMatch(/<TagChip key=\{l\} label=\{l\} color=\{tagColor\(l\)\} \/>/);
    expect(DEALS).toMatch(/<TagChip key=\{l\} label=\{l\} color=\{colorOf\(l\)\} \/>/);
  });

  it('the five hard-coded deal colours are gone, because they are in the registry now', () => {
    expect(DEALS).not.toMatch(/LABEL_COLOR/);
  });

  it('and so does the lead detail view, rather than plain grey chips', () => {
    expect(LEAD_DETAIL).toMatch(/<TagChip key=\{t\} label=\{t\} color=\{tagColor\(t\)\}/);
  });

  it('the vocabulary is fetched once and shared, not per chip', () => {
    expect(HOOK).toMatch(/const cache = new Map/);
    expect(HOOK).toMatch(/export function useTagVocabulary/);
  });
});

describe('searching by tag reaches every page', () => {
  it('the lead search resolves the term against the vocabulary and queries on it', () => {
    const block = LEAD_SVC.slice(LEAD_SVC.indexOf('if (params.search) {'), LEAD_SVC.indexOf('// Age (relationship length in months)'));
    expect(block).toMatch(/searchLabels\(q, 'lead'\)/);
    expect(block).toMatch(/tags: \{ hasSome: tagHits \}/);
  });

  it('the deal search does the same, per word', () => {
    // one definition of "search a deal", shared by the board and Closed Deals
    const block = DEALS_SVC.slice(DEALS_SVC.indexOf('private async searchTerms('), DEALS_SVC.indexOf('private async leadIdsByEmail('));
    expect(block).toMatch(/searchLabels\(t, 'deal'\)/);
    expect(block).toMatch(/labels: \{ hasSome: tagHits \}/);
  });

  it('and both searches use it, so a deal findable on one screen is findable on the other', () => {
    // the board's query is built in boardRows, which the board and its Calendar view both read through
    const board = DEALS_SVC.indexOf('async boardRows(');
    expect(DEALS_SVC.slice(board, DEALS_SVC.indexOf('async board(', board))).toMatch(/await this\.searchTerms\(f\.q\)/);
    const closed = DEALS_SVC.indexOf('async closedDeals(');
    expect(DEALS_SVC.slice(closed)).toMatch(/AND: await this\.searchTerms\(f\.q\)/);
  });

  it('neither adds an empty tag clause for a term that names no tag', () => {
    expect(LEAD_SVC).toMatch(/tagHits\.length \? \[\{ tags: \{ hasSome: tagHits \} \}\] : \[\]/);
    expect(DEALS_SVC).toMatch(/tagHits\.length \? \[\{ labels: \{ hasSome: tagHits \} \}\] : \[\]/);
  });

  it('the search box says a tag is one of the things it searches', () => {
    expect(LEADS).toMatch(/\/ tag"/);
  });
});

describe('filtering by tag', () => {
  it('the deal filter takes several tags, and OR is written down as the rule', () => {
    expect(DEALS_CTL).toMatch(/@Query\('labels'\) labels\?: string/);
    expect(DEALS_SVC).toMatch(/several tags selected mean OR/);
    expect(DEALS_SVC).toMatch(/where\.labels = \{ hasSome: picked \}/);
  });

  it('the older single-tag parameter still works, so saved links keep finding data', () => {
    expect(DEALS_SVC).toMatch(/else if \(f\.label && f\.label !== '__none__'\) where\.labels = \{ has: f\.label \}/);
  });

  it('the board sidebar toggles tags instead of replacing the selection', () => {
    expect(DEALS).toMatch(/labelSel\.includes\(l\) \? labelSel\.filter/);
  });

  it('a selected tag appears as its own clearable chip, and Clear Filters clears them all', () => {
    expect(DEALS).toMatch(/label: `Tag: \$\{l === '__none__' \? 'No tags' : l\}`/);
    expect(DEALS).toMatch(/setLabelSel\(\[\]\)/);
  });

  it('the lead tag filter offers the whole vocabulary, not only what is already in use', () => {
    expect(LEAD_CTL).toMatch(/this\.tags\.list\(\{ scope: 'lead' \}\)/);
    expect(LEAD_CTL).toMatch(/tags: uniq\(\[\.\.\.defined\.map\(\(t\) => t\.label\), \.\.\.rows\.flatMap\(\(r\) => r\.tags\)\]\)/);
  });

  it('and a tag still on old rows but no longer offered stays filterable, or those rows vanish', () => {
    expect(DEALS).toMatch(/\.\.\.meta\.tags\.map\(\(t\) => t\.label\), \.\.\.meta\.labels/);
  });
});
