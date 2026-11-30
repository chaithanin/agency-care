import { readFileSync } from 'fs';
import { join } from 'path';
import { filterTimelineEvents, timelineSearchFields, type TimelineEvent } from '../../../web/src/utils/timelineEvents';
import { textMatches } from '../../../web/src/utils/textMatch';

/**
 * A keyword search on the agency's History / Timeline (owner, 2026-11-30, from a screenshot of the
 * agency profile's Activity tab: "so we can search the activities inside the agency data").
 *
 * What was wrong: the timeline could be narrowed by date, responsible person, project and kind,
 * but not by what an entry SAYS - finding the visit where somebody noted a unit number, or the
 * booking for one customer, meant reading the whole history.
 *
 * Where the search runs, and why (checked, as asked): `GET /agencies/:id/timeline` is NOT paged.
 * It reads the newest rows of each of its sources, merges them and returns all of it; its own
 * date / type / responsible / project filters run in memory over that same merged list. So the
 * list on screen IS the whole answer, and a server-side search would search exactly the same rows
 * at the cost of thirteen queries per word typed. The search therefore filters the loaded list,
 * with the matching rule every other search box here uses. The last block below pins that the
 * endpoint still returns its whole merged list - if it is ever paged, this search must move.
 *
 * What these prove: the text searched is what the entry shows plus the words it carries
 * (project, unit, customer, notes, people), every word must match, ids are not searched, an empty
 * box changes nothing, and the page shows and counts the searched list.
 */

const ev = (type: string, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({
  type, date: '2026-11-20T03:00:00.000Z', ...extra,
});

const booking = ev('booking', {
  description: 'Booking [reserved] · Olympus · Unit A-1203 · Customer Somchai',
  metadata: { status: 'reserved', project: 'Olympus', unit: 'A-1203', customer: 'Somchai' },
});
const visit = ev('visit', {
  actor: 'Anna',
  metadata: {
    status: 'done', summary: 'Owner wants the Harmonia price list', planId: 'clxyz123abc',
    participants: ['Anna', 'Bee'], plannedPurpose: ['present_project'],
    photos: [{ id: 'p1', url: 'https://storage/visit-photo-zz9.jpg' }],
  },
});
const task = ev('task', { actor: 'Bee', metadata: { status: 'open', title: 'Send brochure', tag: 'follow_up' } });
const conversation = ev('conversation', { metadata: { id: 'conv-77', topic: 'Commission', result: 'Agreed 3%', nextAction: 'Call Monday' } });
const ALL = [booking, visit, task, conversation];

describe('what an entry is searched by', () => {
  it('the unit number, project and customer of a booking', () => {
    expect(filterTimelineEvents(ALL, 'A-1203')).toEqual([booking]);
    expect(filterTimelineEvents(ALL, 'olympus')).toEqual([booking]);
    expect(filterTimelineEvents(ALL, 'somchai')).toEqual([booking]);
  });

  it('a visit\'s summary, its people and the person on it', () => {
    expect(filterTimelineEvents(ALL, 'harmonia')).toEqual([visit]);
    expect(filterTimelineEvents(ALL, 'anna')).toEqual([visit]);
    // a participant who is not the actor
    expect(filterTimelineEvents([visit, task], 'bee')).toEqual([visit, task]);
  });

  it('a task\'s title and a conversation\'s topic, result and next step', () => {
    expect(filterTimelineEvents(ALL, 'brochure')).toEqual([task]);
    expect(filterTimelineEvents(ALL, 'commission')).toEqual([conversation]);
    expect(filterTimelineEvents(ALL, 'monday')).toEqual([conversation]);
  });

  it('the kind\'s own label, as the chips name it', () => {
    expect(filterTimelineEvents(ALL, 'site visit')).toEqual([visit]);
  });
});

describe('how it matches', () => {
  it('every word must match, in any order and any field', () => {
    expect(filterTimelineEvents(ALL, 'somchai olympus')).toEqual([booking]);
    expect(filterTimelineEvents(ALL, 'unit somchai 1203')).toEqual([booking]);
    // NEGATIVE - one word that matches nothing removes the entry
    expect(filterTimelineEvents(ALL, 'somchai harmonia')).toEqual([]);
  });

  it('is not case-sensitive', () => {
    expect(filterTimelineEvents(ALL, 'SOMCHAI')).toEqual([booking]);
  });

  it('NEGATIVE - ids and photo urls are not searched, so nothing turns up for no visible reason', () => {
    expect(filterTimelineEvents(ALL, 'clxyz123abc')).toEqual([]);
    expect(filterTimelineEvents(ALL, 'conv-77')).toEqual([]);
    expect(filterTimelineEvents(ALL, 'zz9')).toEqual([]);
    const fields = timelineSearchFields(visit).map(String).join(' ');
    expect(fields).not.toContain('clxyz123abc');
    expect(fields).toContain('Harmonia');
  });

  it('an empty or blank box changes nothing - the same list comes back', () => {
    expect(filterTimelineEvents(ALL, '')).toBe(ALL);
    expect(filterTimelineEvents(ALL, '   ')).toBe(ALL);
  });

  it('an entry with no metadata is still searchable by what it shows', () => {
    expect(filterTimelineEvents([ev('created')], 'agency created')).toHaveLength(1);
  });

  it('is the same rule as every other search box (textMatches, used by useTextFilter)', () => {
    expect(textMatches(['Anna', 'Bangkok'], 'bkk')).toBe(false);
    expect(textMatches(['Anna', 'Bangkok'], 'bang anna')).toBe(true);
    expect(textMatches([null, undefined, ''], 'x')).toBe(false);
    const field = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'SearchField.tsx'), 'utf8');
    expect(field).toContain('rows.filter((row) => textMatches(fields(row), query))');
  });
});

describe('the timeline page', () => {
  const ui = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'AgencyTimeline.tsx'), 'utf8').replace(/\r\n/g, '\n');

  it('has the search box among the filters', () => {
    const filters = ui.slice(ui.indexOf('{/* Filters */}'), ui.indexOf('label="Responsible"'));
    expect(filters).toContain('<SearchField value={query} onChange={setQuery}');
  });

  it('lists and COUNTS the searched list, on top of the other filters (AND)', () => {
    expect(ui).toContain('const shown = useMemo(() => filterTimelineEvents(events, query), [events, query]);');
    expect(ui).toContain('{shown.map((e, i) => {');
    expect(ui).toContain('`${shown.length} of ${events.length} events`');
    // NEGATIVE - the full list is no longer what is drawn
    expect(ui).not.toContain('{events.map((e, i) => {');
  });

  it('says so when nothing matches, and Clear clears the search too', () => {
    expect(ui).toContain('title="No event matches"');
    expect(ui).toContain("setProject(''); setQuery(''); };");
  });

  it('the endpoint still returns its whole merged list - not paged, so a search of it misses nothing it has', () => {
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
    const start = svc.indexOf('async getTimeline(');
    const body = svc.slice(start, svc.indexOf('\n  }\n', start));
    expect(body).toContain('events: out,');
    expect(body).not.toMatch(/out\s*=\s*out\.slice\(/);
    expect(body).not.toMatch(/events: out\.slice\(/);
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');
    const route = ctl.slice(ctl.indexOf("@Get(':id/timeline')"), ctl.indexOf("@Get(':id/timeline')") + 500);
    expect(route).not.toMatch(/@Query\('(page|limit|offset|cursor)'\)/);
  });
});
