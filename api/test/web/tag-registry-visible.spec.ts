import * as fs from 'fs';
import * as path from 'path';

/**
 * The tag vocabulary has to be reachable, and the same list everywhere.
 *
 * Before this, nothing held the list of tags: `customer_leads.tags` was written through an
 * Autocomplete with `options={[]}`, `bookings.labels` was coloured from a hard-coded map of five
 * names in `DealsPage.tsx`, and no screen could tell you what tags existed or what they were used
 * on. These check that the registry is wired end to end — table, endpoints, page and link — and that
 * the two careful bits are in place: a rename reaches the records, and a GIN index backs the filters.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const RULES = fs.readFileSync(api('tag', 'tag.rules.ts'), 'utf8');
const SERVICE = fs.readFileSync(api('tag', 'tag.service.ts'), 'utf8');
const CONTROLLER = fs.readFileSync(api('tag', 'tag.controller.ts'), 'utf8');
const MODULE = fs.readFileSync(api('tag', 'tag.module.ts'), 'utf8');
const APP_MODULE = fs.readFileSync(api('app.module.ts'), 'utf8');
const MIGRATIONS = fs.readFileSync(api('prisma', 'prisma.service.ts'), 'utf8');
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
const PAGE = fs.readFileSync(web('pages', 'TagsPage.tsx'), 'utf8');
const CLIENT = fs.readFileSync(web('api', 'tags.ts'), 'utf8');
const CHIP = fs.readFileSync(web('components', 'TagChip.tsx'), 'utf8');
const SETTINGS = fs.readFileSync(web('pages', 'SettingsPage.tsx'), 'utf8');
const APP = fs.readFileSync(web('App.tsx'), 'utf8');

describe('the vocabulary has somewhere to live', () => {
  it('there is a table for it', () => {
    expect(SCHEMA).toMatch(/model Tag \{/);
    expect(MIGRATIONS).toMatch(/CREATE TABLE IF NOT EXISTS "tags"/);
  });

  it('the key is unique, which is what prevents two spellings of one tag', () => {
    expect(SCHEMA).toMatch(/key\s+String\s+@unique/);
    expect(MIGRATIONS).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "tags_key_key"/);
  });

  it('the migration prints a line, so a deploy can be checked', () => {
    expect(MIGRATIONS).toMatch(/Tag registry ready/);
  });

  it('the module is registered, or none of the endpoints exist', () => {
    expect(APP_MODULE).toMatch(/TagModule/);
    expect(MODULE).toMatch(/exports: \[TagService\]/);
  });
});

describe('filtering by tag can survive production-sized data', () => {
  it('both record arrays are indexed for it', () => {
    // `tags hasSome [...]` is `&&` on a text array: without a GIN index the planner reads every row
    expect(MIGRATIONS).toMatch(/"customer_leads_tags_gin" ON "customer_leads" USING GIN \("tags"\)/);
    expect(MIGRATIONS).toMatch(/"bookings_labels_gin" ON "bookings" USING GIN \("labels"\)/);
  });

  it('usage counts are two queries, not one per tag', () => {
    expect(SERVICE).toMatch(/unnest\("\$\{column\}"\)|unnest\("\${column}"\)/);
    expect(SERVICE).not.toMatch(/for \(const t of rows\) \{[\s\S]{0,200}count\(/);
  });
});

describe('the endpoints', () => {
  it('reading the vocabulary is open to anyone signed in — every chip needs the colours', () => {
    const head = CONTROLLER.slice(CONTROLLER.indexOf("@Controller('tags')"), CONTROLLER.indexOf("@Get()") + 10);
    expect(head).not.toMatch(/@Roles\(/);
  });

  it('changing it is not', () => {
    for (const marker of ['@Post()', '@Patch(\':id\')', '@Delete(\':id\')', "@Get('orphans')", "@Post('adopt-orphans')"]) {
      const at = CONTROLLER.indexOf(marker);
      expect(at).toBeGreaterThan(-1);
      expect(CONTROLLER.slice(Math.max(0, at - 140), at)).toMatch(/@Roles\('admin', 'manager'\)/); // manager named, 2026-11-30
    }
  });

  it('a delete has to be asked for explicitly before it strips records', () => {
    expect(CONTROLLER).toMatch(/force === '1'/);
    expect(SERVICE).toMatch(/code: 'TAG_IN_USE'/);
  });
});

describe('a rename reaches the records', () => {
  it('because the records store the name, not a key', () => {
    expect(RULES).toMatch(/records keep storing the \*\*label\*\*|keep storing the label/);
  });

  it('so it rewrites both arrays in the same transaction as the definition', () => {
    const rename = SERVICE.slice(SERVICE.indexOf('const renamed ='), SERVICE.indexOf('void this.audit.log(userId, \'update\', \'tag\''));
    expect(rename).toMatch(/\$transaction\(\[/);
    expect(rename).toMatch(/renameInArray\('customer_leads', 'tags'/);
    expect(rename).toMatch(/renameInArray\('bookings', 'labels'/);
  });

  it('with the names bound as parameters rather than built into the SQL', () => {
    expect(SERVICE).toMatch(/array_replace\("\$\{column\}", \$1, \$2\)|array_replace\("\${column}", \$1, \$2\)/);
  });
});

describe('a screen actually manages it', () => {
  it('the page reads and writes the vocabulary', () => {
    expect(PAGE).toMatch(/tagsApi\.list/);
    expect(PAGE).toMatch(/tagsApi\.create/);
    expect(PAGE).toMatch(/tagsApi\.update/);
    expect(PAGE).toMatch(/tagsApi\.remove/);
  });

  it('it is routed and reachable without knowing the URL', () => {
    expect(APP).toMatch(/path="\/settings\/tags"/);
    expect(SETTINGS).toMatch(/href="\/settings\/tags"/);
  });

  it('it warns that a rename changes the records too', () => {
    expect(PAGE).toMatch(/Renaming also rewrites/);
  });

  it('it offers deactivating as the alternative to deleting', () => {
    expect(PAGE).toMatch(/switch it off instead/);
  });

  it('it surfaces the names already in use that are not in the list', () => {
    expect(PAGE).toMatch(/tagsApi\.orphans/);
    expect(PAGE).toMatch(/tagsApi\.adoptOrphans/);
  });
});

describe('one tag looks the same everywhere', () => {
  it('there is a single chip component for it', () => {
    expect(CHIP).toMatch(/export default function TagChip/);
    expect(PAGE).toMatch(/import TagChip from '\.\.\/components\/TagChip'/);
  });

  it('the colour is looked up with the same fold the server keys on', () => {
    expect(CLIENT).toMatch(/replace\(\/\\s\+\/g, ' '\)\.trim\(\)\.toLowerCase\(\)/);
  });

  it('a name with no definition is drawn grey rather than hidden', () => {
    expect(CLIENT).toMatch(/UNKNOWN_TAG_COLOR/);
    expect(CHIP).toMatch(/is not in the tag list yet/);
  });

  it('the text colour follows the chip colour, so a dark chip is still readable', () => {
    expect(CLIENT).toMatch(/export function tagTextColor/);
    expect(CLIENT).toMatch(/0\.299|0\.587|0\.114/);
  });
});
