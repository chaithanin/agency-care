import { BadRequestException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DOCUMENT_CATEGORIES } from '../../src/company-documents/company-documents.service';
import { documentWhere } from '../../src/company-documents/document-search';
import { MgmtSearchService, SEARCH_ROWS } from '../../src/management/mgmt-search.service';
import { Row, matches, table } from './where';

/**
 * One search over Management (owner, 2026-12-08: "add search box that we can search anything in this
 * page and any page in management"). The box itself: mgmt-search-page.spec.ts.
 */
const person = (id: string, name: string, more: Row = {}): Row => ({ id: `e-${id}`, userId: `u-${id}`, name, isActive: true, photoUrl: null, user: null, ...more });
const EMPLOYEES = [
  person('ann', 'Ann Lagoon', { photoUrl: 'ann.jpg' }),
  person('ben', 'Ben', { jobPosition: { name: 'Lagoon seller' } }),
  person('old', 'Lagoon Leaver', { isActive: false }),
];
const doc = (id: string, at: string, m: Row = {}): Row => ({ id, title: id, description: null, category: 'sop', createdById: 'u-ann', createdAt: new Date(at), deletedAt: null, ...m });
const DOCS = [
  doc('training', '2026-12-01T03:00:00Z', { category: 'training', title: 'How to visit' }),
  // 00:30 on the 8th in Bangkok, still the 7th in UTC
  doc('midnight', '2026-12-07T17:30:00Z', { description: 'About the lagoon', createdById: 'u-ben' }),
  doc('file-only', '2026-12-02T03:00:00Z', { createdById: 'u-ben' }),
  doc('gone', '2026-12-02T03:00:00Z', { title: 'lagoon gone', deletedAt: new Date() }),
];
const FILES = [
  { entity: 'company_document', entityId: 'file-only', name: 'Lagoon-prices.xlsx' },
  // a file of something else with the same id
  { entity: 'task', entityId: 'training', name: 'zebra.pdf' },
];
const MEETINGS = [{
  id: 'm1', title: 'Lagoon weekly', type: 'weekly', meetingDate: new Date('2026-12-07T00:00:00Z'), startTime: null, agenda: 'a', minutes: null,
  attendeeIds: ['e-ann', 'e-none'], deletedAt: null, agendaItems: [], actionItems: [],
}];

function world(level = 'company', team: string[] | null = ['e-ben']) {
  const asked: unknown[][] = [];
  const prisma = {
    employee: table(EMPLOYEES),
    user: table(EMPLOYEES.map((e) => ({ id: e.userId, name: e.name, photoUrl: null }))),
    companyDocument: table(DOCS), attachment: table(FILES), meeting: table(MEETINGS), agency: table([]),
  };
  // the tasks, and who may see them, are the board's own rule: task-board.spec.ts
  const board = { found: async (...a: unknown[]) => { asked.push(a); return { total: 9, rows: [] }; } };
  const visibility = { levelFor: async () => level, teamEmployeeIds: async () => team };
  return { prisma, asked, svc: new MgmtSearchService(prisma as never, board as never, visibility as never) };
}
const ME = { id: 'u-me', role: 'manager' } as never;

describe('GET /management/search', () => {
  it('tasks, people, documents and meetings, each with its total', async () => {
    const { svc, asked } = world();
    const r = await svc.search(ME, { q: 'lagoon' });
    expect(r.people.rows.map((p) => p.name)).toEqual(['Ann Lagoon', 'Ben']); // by name, by position; nobody who left
    // the text, the name of a file, and who uploaded it
    expect([r.documents.total, r.documents.rows.map((x) => x.id)]).toEqual([3, ['midnight', 'file-only', 'training']]);
    expect(r.documents.rows[0]).toMatchObject({ categoryLabel: 'SOP', uploadedByName: 'Ben' });
    expect(r.meetings).toMatchObject({
      total: 1, rows: [{ id: 'm1', meetingDate: '2026-12-07', typeLabel: 'Weekly meeting', attendees: [{ id: 'e-ann', name: 'Ann Lagoon', photoUrl: 'ann.jpg' }] }],
    });
    // the tasks are asked for as the person searching
    expect(asked).toEqual([[ME, { q: 'lagoon' }, expect.any(Array), SEARCH_ROWS.tasks]]);
    expect(r.tasks.total).toBe(9);
  });

  it('a team leader finds their own team; with no team, nobody', async () => {
    expect((await world('team').svc.search(ME, { q: 'lagoon' })).people).toMatchObject({ total: 1, rows: [{ name: 'Ben' }] });
    expect((await world('team', null).svc.search(ME, { q: 'lagoon' })).people.total).toBe(0);
  });

  it('dates alone find no people: a person has no date', async () => {
    const r = await world().svc.search(ME, { from: '2026-12-07', to: '2026-12-08' });
    expect([r.people.total, r.documents.rows.map((x) => x.id), r.meetings.total]).toEqual([0, ['midnight'], 1]);
  });

  it('nothing typed and no date is refused, not answered with everything', async () => {
    await expect(world().svc.search(ME, { q: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(world().svc.search(ME, { from: '2026-13-01' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('finding a document', () => {
  const found = async (q: Row) => {
    const where = await documentWhere(world().prisma as never, q, DOCUMENT_CATEGORIES);
    return DOCS.filter((x) => matches(x, where as Row)).map((x) => x.id);
  };

  it('every word, in its text, its category, the name of a file or who uploaded it', async () => {
    expect(await found({ search: 'visit training' })).toEqual(['training']);
    expect(await found({ search: 'prices.xlsx' })).toEqual(['file-only']);
    expect(await found({ search: 'ben about' })).toEqual(['midnight']);
    expect(await found({ search: 'visit zebra' })).toEqual([]);
    expect(await found({})).not.toContain('gone');
  });

  it('by the Bangkok day it was uploaded, both ends included', async () => {
    expect(await found({ from: '2026-12-08', to: '2026-12-08' })).toEqual(['midnight']);
    expect(await found({ to: '2026-12-07' })).toEqual(['training', 'file-only']);
  });
});
