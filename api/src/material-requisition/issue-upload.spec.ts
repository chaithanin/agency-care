import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StaffRequisitionController } from './staff.controller';
import { StaffRequisitionService } from './staff.service';
import { FulfilmentService } from './fulfilment.service';
import { PaymentsService } from './payments.service';
import { InventoryService } from '../inventory/inventory.service';

/**
 * The hand-over route over real HTTP: a browser form (files + `lines` as JSON text) must reach the service as
 * parsed files and a body, and plain JSON must still work. The service itself is faked here (it has its own PG spec).
 */
describe('POST /marketing-requisitions/:id/issue (multipart)', () => {
  let app: INestApplication; let base: string;
  const calls: { id: string; body: unknown; key?: string; files: { originalname: string; mimetype: string; size: number }[] }[] = [];
  beforeAll(async () => {
    @Module({
      controllers: [StaffRequisitionController],
      providers: [
        { provide: StaffRequisitionService, useValue: {} },
        { provide: PaymentsService, useValue: {} },
        { provide: InventoryService, useValue: { actorOf: async () => ({ role: 'manager', position: null }) } },
        { provide: FulfilmentService, useValue: { issue: async (_a: unknown, id: string, body: unknown, key: string | undefined, files: never[]) => { calls.push({ id, body, key, files }); return { replay: false, request: { id } }; } } },
      ],
    })
    class TestModule {}
    app = await NestFactory.create(TestModule, { logger: false });
    // the real internal-only guard runs; a signed-in staff member is put on the request the way the JWT guard would
    app.use((req: any, _res: unknown, next: () => void) => { req.user = { id: 'u1', name: 'U One', role: 'manager' }; next(); });
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterAll(async () => { await app.close(); });
  beforeEach(() => { calls.length = 0; });

  it('a form with two files and `lines` as text arrives parsed', async () => {
    const f = new FormData();
    f.append('lines', JSON.stringify([{ materialId: 'm1', qty: 2 }]));
    f.append('note', 'handed at counter');
    f.append('files', new Blob(['abc'], { type: 'image/jpeg' }), 'a.jpg');
    f.append('files', new Blob(['%PDF'], { type: 'application/pdf' }), 'b.pdf');
    const res = await fetch(`${base}/marketing-requisitions/r1/issue`, { method: 'POST', body: f, headers: { 'Idempotency-Key': 'key-12345678' } });
    expect(res.status).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0].key).toBe('key-12345678');
    expect(calls[0].body).toMatchObject({ lines: '[{"materialId":"m1","qty":2}]', note: 'handed at counter' });
    expect(calls[0].files.map((x) => [x.originalname, x.mimetype, x.size])).toEqual([['a.jpg', 'image/jpeg', 3], ['b.pdf', 'application/pdf', 4]]);
  });

  it('plain JSON still works, with no files', async () => {
    const res = await fetch(`${base}/marketing-requisitions/r1/issue`, { method: 'POST', body: JSON.stringify({ lines: [{ materialId: 'm1', qty: 1 }] }), headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key-12345678' } });
    expect(res.status).toBe(201);
    expect(calls[0].files).toEqual([]);
    expect(calls[0].body).toEqual({ lines: [{ materialId: 'm1', qty: 1 }] });
  });

  it('more than 10 files is refused at the door', async () => {
    const f = new FormData();
    f.append('lines', '[]');
    for (let i = 0; i < 11; i++) f.append('files', new Blob(['x'], { type: 'image/png' }), `f${i}.png`);
    const res = await fetch(`${base}/marketing-requisitions/r1/issue`, { method: 'POST', body: f });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});
