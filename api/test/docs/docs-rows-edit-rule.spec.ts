import { readFileSync } from 'fs';
import { join } from 'path';
import { DocsService } from '../../src/docs/docs.service';

/**
 * The rows of an MPA / SVA document follow the document's own edit rule (owner, 2026-12-01: "fix it,
 * the same rule as editing the document").
 *
 * What was wrong: PATCH / DELETE /docs/:id/rows/:rowId found the row by rowId alone - the document
 * id in the route was ignored - and neither they, POST /docs/:id/rows nor POST /docs/:id/generate-schedule
 * checked anything. Anybody signed in could change or delete the rows of any document, in any status,
 * including one already approved or signed.
 *
 * The rule now (DocsService.editableDoc, the one update() already used): a manager role at any time,
 * anybody else only while the document is a draft; and a row is changed only through its own document.
 */

type Row = Record<string, any>;

function make(doc: Row | null, rowDocId = 'doc1') {
  const written: string[] = [];
  const db = {
    documentRecord: { findUnique: jest.fn(async () => doc) },
    docRow: {
      count: jest.fn(async () => 0),
      create: jest.fn(async () => { written.push('create'); return { id: 'row-new' }; }),
      update: jest.fn(async () => { written.push('update'); return { id: 'r1' }; }),
      delete: jest.fn(async () => { written.push('delete'); return { id: 'r1' }; }),
      findFirst: jest.fn(async (a: Row) => (a.where.id === 'r1' && a.where.documentId === rowDocId ? { id: 'r1' } : null)),
    },
    docAuditLog: { create: jest.fn(async () => ({})) },
  };
  const audit = { log: jest.fn(async () => undefined) };
  return { svc: new DocsService(db as never, audit as never), written };
}

const DRAFT = { id: 'doc1', status: 'draft' };
const APPROVED = { id: 'doc1', status: 'approved' };

describe('rows of a document that is no longer a draft', () => {
  it.each([
    ['add', (s: DocsService) => s.addRow('doc1', { label: 'x' }, 'u-sales', 'sales')],
    ['edit', (s: DocsService) => s.updateRow('doc1', 'r1', { label: 'x' }, 'u-sales', 'sales')],
    ['delete', (s: DocsService) => s.deleteRow('doc1', 'r1', 'u-sales', 'sales')],
  ])('%s by a non-manager is refused and nothing is written', async (_n, run) => {
    const { svc, written } = make(APPROVED);
    await expect(run(svc)).rejects.toThrow('Cannot edit non-draft document');
    expect(written).toEqual([]);
  });

  it('a manager role may still change them (as on the document itself)', async () => {
    const { svc, written } = make(APPROVED);
    await svc.updateRow('doc1', 'r1', { label: 'x' }, 'u-boss', 'admin');
    await svc.deleteRow('doc1', 'r1', 'u-boss', 'closer');
    expect(written).toEqual(['update', 'delete']);
  });

  it('the generated schedule follows the same rule', async () => {
    const { svc, written } = make(APPROVED);
    await expect(svc.generateSvaSchedule('doc1', 'u-sales', { agencies: [] }, 'sales')).rejects.toThrow('Cannot edit non-draft document');
    expect(written).toEqual([]);
  });
});

describe('a draft', () => {
  it('anybody who can open it may add, edit and delete its rows - unchanged', async () => {
    const { svc, written } = make(DRAFT);
    await svc.addRow('doc1', { label: 'x' }, 'u-sales', 'sales');
    await svc.updateRow('doc1', 'r1', { label: 'y' }, 'u-sales', 'sales');
    await svc.deleteRow('doc1', 'r1', 'u-sales', 'sales');
    expect(written).toEqual(['create', 'update', 'delete']);
  });
});

describe('a row is changed only through its own document', () => {
  it('a draft\'s route cannot reach a row of another (approved) document', async () => {
    // the attack: PATCH /docs/<my draft>/rows/<a row of someone's approved document>
    const { svc, written } = make(DRAFT, 'doc-other');
    await expect(svc.updateRow('doc1', 'r1', { label: 'x' }, 'u-sales', 'sales')).rejects.toThrow('Row not found on this document');
    await expect(svc.deleteRow('doc1', 'r1', 'u-sales', 'sales')).rejects.toThrow('Row not found on this document');
    expect(written).toEqual([]);
  });

  it('a document that does not exist is a 404, nothing written', async () => {
    const { svc, written } = make(null);
    await expect(svc.addRow('nope', {}, 'u-boss', 'admin')).rejects.toThrow('Document not found');
    expect(written).toEqual([]);
  });
});

describe('the routes pass the caller\'s role', () => {
  const c = readFileSync(join(__dirname, '../../src/docs/docs.controller.ts'), 'utf8');
  it.each(['addRow(id, dto, req.user?.id, this.role(req))', 'updateRow(id, rowId, dto, req.user?.id, this.role(req))',
    'deleteRow(id, rowId, req.user?.id, this.role(req))', 'generateSvaSchedule(id, req.user.id, dto, this.role(req))'])('%s', (call) => {
    expect(c).toContain(call);
  });
});
