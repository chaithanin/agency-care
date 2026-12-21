import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FX, PG_URL, resetAndSeed, teardown } from './pg-fixture';
import { PortalActor, PortalService } from './portal.service';
import { RequisitionRepo } from './requisition.repo';
import { StaffRequisitionService } from './staff.service';
import { flow2Ids, isFlow2 } from './flow2.shared';

/**
 * The agency's API against a REAL PostgreSQL. Skipped unless MATERIALS_PG_URL points at a throwaway
 * database holding the current schema; it rebuilds the P1 tables and removes its own `fx-…` rows.
 *
 *   MATERIALS_PG_URL=postgresql://postgres@127.0.0.1:54329/agency_p3 npx jest portal.pg
 */
const d = PG_URL ? describe : describe.skip;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = PG_URL ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

d('agency portal on PostgreSQL', () => {
  const db = PG_URL ? new PrismaService() : (null as any);
  const repo = new RequisitionRepo(db);
  const svc = new PortalService(repo, new StaffRequisitionService(repo, { createInAppFor: async () => undefined } as never));
  const rows = <T = Record<string, any>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);

  let u1: PortalActor; let u2: PortalActor; let other: PortalActor;
  const draft = (over: Record<string, unknown> = {}) => ({ projectCode: 'FXONE', fulfilmentMethod: 'PICKUP', neededBy: '2026-12-31', purpose: 'Booth', items: [{ materialId: FX.free, qty: 10 }], ...over });
  let n = 0;
  const key = () => `key-${Date.now()}-${++n}-abcdef`;

  beforeAll(async () => {
    await resetAndSeed(db);
    u1 = await svc.actor(FX.a1u1); u2 = await svc.actor(FX.a1u2); other = await svc.actor(FX.a2u1);
  });
  afterAll(async () => { await teardown(db); await db.$disconnect(); });

  describe('who may use it', () => {
    it('an active agency account that belongs to an agency and a Booking login', () => {
      expect(u1).toMatchObject({ userId: FX.a1u1, agencyId: FX.ag1, agencyCode: FX.code1, bookingUserId: FX.bk1 });
    });
    it('not staff, not an unknown id, not a switched-off account, not one without an agency', async () => {
      await expect(svc.actor(FX.staffPlain)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.actor('nobody')).rejects.toBeInstanceOf(ForbiddenException);
      await exec(`UPDATE users SET is_active = false WHERE id = '${FX.a2u1}'`);
      await expect(svc.actor(FX.a2u1)).rejects.toBeInstanceOf(ForbiddenException);
      await exec(`UPDATE users SET is_active = true WHERE id = '${FX.a2u1}'`);
      await exec(`UPDATE users SET agency_id = NULL WHERE id = '${FX.a2u1}'`);
      await expect(svc.actor(FX.a2u1)).rejects.toBeInstanceOf(ForbiddenException);
      await exec(`UPDATE users SET agency_id = '${FX.ag2}' WHERE id = '${FX.a2u1}'`);
    });
  });

  describe('browsing', () => {
    it('lists only the projects the account may work in AND that are linked here, saying whether a request can be made', async () => {
      expect(await svc.projects(u1)).toEqual([
        { code: 'FXONE', name: 'FX Project One', canRequest: true },
        { code: 'FXTWO', name: 'FX Project Two', canRequest: false }, // linked, but no stock room yet
      ]); // FXTHREE is not linked to a project here, so it is not offered
      expect(await svc.projects(u2)).toEqual([{ code: 'FXONE', name: 'FX Project One', canRequest: true }]);
    });

    it('shows only what the company opened to agencies, and stock as a word — never a number, a location or a hidden item', async () => {
      const list = await svc.catalogue(u1, 'FXONE');
      const names = list.map((i) => i.name);
      expect(names).toEqual(expect.arrayContaining(['Free leaflet', 'Paid banner', 'Empty item', 'Low item']));
      expect(names).not.toContain('Hidden item');
      const byName = Object.fromEntries(list.map((i) => [i.name, i]));
      expect(byName['Free leaflet'].availability).toBe('available');
      expect(byName['Empty item'].availability).toBe('out');
      expect(byName['Low item'].availability).toBe('low'); // 15 on hand, threshold 20
      const text = JSON.stringify(list);
      expect(text).not.toMatch(/"qty"|"stockQty"|"onHand"|locationId|Warehouse|fx-loc/);
      expect(byName['Free leaflet'].unitPrice).toBeNull(); // Free carries no price
      expect(byName['Paid banner']).toMatchObject({ pricingType: 'PAID', unitPrice: '1070.00', priceIncludesVat: true });
    });

    it('without a project there is no availability (it depends on the stock room)', async () => {
      expect((await svc.catalogue(u1))[0].availability).toBeNull();
    });

    it('a project the account is not allowed in is "not found"', async () => {
      await expect(svc.catalogue(u2, 'FXTWO')).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.catalogue(u1, 'NOPE')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('promised stock comes off what is shown as free', async () => {
      // 100 leaflets; promise 95 to an approved request → 5 free, threshold none → still "available"; promise all → out
      await exec(`INSERT INTO material_requests (id, request_no, agency_id, items, stage, updated_at, flow_version, location_id) VALUES ('fx-hold','FX-HOLD','${FX.ag2}','[]'::jsonb,'approved', now(), 2,'${FX.loc1}')`);
      await exec(`INSERT INTO material_request_items (id, request_id, item_id, code, name, unit, pricing_type, requested_qty, approved_qty, issued_qty) VALUES ('fx-hold-i','fx-hold','${FX.free}','c','n','u','FREE',100,100,0)`);
      expect((await svc.catalogue(u1, 'FXONE')).find((i) => i.id === FX.free)!.availability).toBe('out');
      await exec(`UPDATE material_request_items SET issued_qty = 100 WHERE id = 'fx-hold-i'`);
      expect((await svc.catalogue(u1, 'FXONE')).find((i) => i.id === FX.free)!.availability).toBe('available');
      await exec(`DELETE FROM material_request_items WHERE id = 'fx-hold-i'`);
      await exec(`DELETE FROM material_requests WHERE id = 'fx-hold'`);
    });
  });

  describe('making a draft', () => {
    it('creates a numbered draft in the account\'s own agency, whatever the body says', async () => {
      const { created, request } = await svc.create(u1, { ...draft(), agencyId: FX.ag2, stage: 'approved', grandTotal: '1', items: [{ materialId: FX.free, qty: 10, unitPrice: 0 }] }, key());
      expect(created).toBe(true);
      expect(request).toMatchObject({ stage: 'draft', requestType: 'FREE', project: { code: 'FXONE' }, money: null, actions: ['edit', 'submit', 'cancel'] });
      expect(request.requestNo).toMatch(/^MR-\d{8}-\d{2}$/);
      const row = (await rows(`SELECT agency_id, created_by_id, requester_user_id, flow_version, stage FROM material_requests WHERE id = '${request.id}'`))[0];
      expect(row).toEqual({ agency_id: FX.ag1, created_by_id: FX.a1u1, requester_user_id: FX.a1u1, flow_version: 2, stage: 'draft' });
    });

    it('prices a Paid request on the server: VAT taken out of a price that includes it, snapshot rate kept', async () => {
      const { request } = await svc.create(u1, draft({ items: [{ materialId: FX.paid, qty: 3 }] }), key());
      // 1070.00 incl 7% = 1000.00 + 70.00 per unit → ×3
      expect(request.money).toMatchObject({ vatRate: '7.00', subtotalExVat: '3000.00', vatAmount: '210.00', grandTotal: '3210.00', paid: '0.00', balanceDue: '3210.00', paymentStatus: 'UNPAID' });
      expect(request.lines[0]).toMatchObject({ unitPriceExVat: '1000.00', lineExVat: '3000.00', lineVat: '210.00' });
    });

    it('an item marked no-VAT carries none', async () => {
      const { request } = await svc.create(u1, draft({ items: [{ materialId: FX.nov, qty: 2 }] }), key());
      expect(request.money).toMatchObject({ subtotalExVat: '1000.00', vatAmount: '0.00', grandTotal: '1000.00' });
    });

    it('the rate in force when it was saved is the one kept: changing the setting later does not reprice it', async () => {
      const { request } = await svc.create(u1, draft({ items: [{ materialId: FX.paid, qty: 1 }] }), key());
      await exec(`UPDATE material_settings SET value = '10.00' WHERE key = 'vat_rate_default'`);
      const later = await svc.get(u1, request.id);
      expect(later.money).toMatchObject({ vatRate: '7.00', vatAmount: '70.00' });
      const fresh = (await svc.create(u1, draft({ items: [{ materialId: FX.paid, qty: 1 }] }), key())).request;
      expect(fresh.money).toMatchObject({ vatRate: '10.00' }); // 1070 incl 10% → 972.73 + 97.27
      await exec(`UPDATE material_settings SET value = '7.00' WHERE key = 'vat_rate_default'`);
    });

    it.each([
      ['a hidden item', { items: [{ materialId: FX.hidden, qty: 1 }] }, /not available/],
      ['a paid item with no price', { items: [{ materialId: FX.noprice, qty: 1 }] }, /no price/],
      ['more than the per-request limit', { items: [{ materialId: FX.max, qty: 11 }] }, /at most 10/],
      ['an item that does not exist', { items: [{ materialId: 'fx-nope', qty: 1 }] }, /could not be found/],
      ['free and paid mixed', { items: [{ materialId: FX.free, qty: 1 }, { materialId: FX.paid, qty: 1 }] }, /separately/],
      ['a project the account is not in', { projectCode: 'FXTHREE' }, /not available to your account/],
      ['a project that does not exist', { projectCode: 'NOPE' }, /not available to your account/],
    ])('refuses %s', async (_n, over, msg) => {
      await expect(svc.create(u1, draft(over), key())).rejects.toThrow(msg);
    });

    it('refuses a request with no Idempotency-Key, or a malformed one', async () => {
      await expect(svc.create(u1, draft(), undefined)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.create(u1, draft(), 'short')).rejects.toBeInstanceOf(BadRequestException);
    });

    describe('Idempotency-Key', () => {
      it('the same key and the same request give back the first one, not a second', async () => {
        const k = key();
        const a = await svc.create(u1, draft(), k);
        const b = await svc.create(u1, draft({ purpose: '  Booth ' }), k); // the same, said with different spacing
        expect(a.created).toBe(true);
        expect(b.created).toBe(false);
        expect(b.request.id).toBe(a.request.id);
        expect((await rows(`SELECT count(*)::int AS n FROM material_requests WHERE idempotency_key = '${k}'`))[0].n).toBe(1);
      });

      it('the same key for a DIFFERENT request is refused', async () => {
        const k = key();
        await svc.create(u1, draft(), k);
        await expect(svc.create(u1, draft({ items: [{ materialId: FX.free, qty: 11 }] }), k)).rejects.toBeInstanceOf(ConflictException);
      });

      it('ten copies sent at the same moment make one request', async () => {
        const k = key();
        const out = await Promise.allSettled(Array.from({ length: 10 }, () => svc.create(u1, draft({ purpose: 'race' }), k)));
        expect(out.filter((o) => o.status === 'rejected')).toEqual([]);
        const ids = new Set(out.map((o) => (o as PromiseFulfilledResult<any>).value.request.id));
        expect(ids.size).toBe(1);
        expect(out.filter((o) => (o as PromiseFulfilledResult<any>).value.created)).toHaveLength(1);
        expect((await rows(`SELECT count(*)::int AS n FROM material_requests WHERE idempotency_key = '${k}'`))[0].n).toBe(1);
      });

      it('another agency may use the same key text for its own request', async () => {
        const k = key();
        const a = await svc.create(u1, draft(), k);
        const b = await svc.create(other, draft(), k);
        expect(a.request.id).not.toBe(b.request.id);
      });

      it('requests created at the same moment get different numbers', async () => {
        const out = await Promise.all(Array.from({ length: 6 }, () => svc.create(u1, draft({ purpose: 'numbers' }), key())));
        expect(new Set(out.map((o) => o.request.requestNo)).size).toBe(6);
      });
    });
  });

  describe('one agency cannot see or touch another\'s', () => {
    it('is "not found", the same as a request that does not exist', async () => {
      const mine = (await svc.create(u1, draft(), key())).request;
      for (const act of [() => svc.get(other, mine.id), () => svc.update(other, mine.id, draft()), () => svc.submit(other, mine.id), () => svc.cancel(other, mine.id), () => svc.receive(other, mine.id), () => svc.copy(other, mine.id)]) {
        await expect(act()).rejects.toBeInstanceOf(NotFoundException);
      }
      await expect(svc.get(u1, 'fx-does-not-exist')).rejects.toBeInstanceOf(NotFoundException);
      expect((await svc.list(other)).map((r) => r.id)).not.toContain(mine.id);
    });
    it('two accounts of the same agency share its requests', async () => {
      const mine = (await svc.create(u1, draft(), key())).request;
      expect((await svc.get(u2, mine.id)).id).toBe(mine.id);
      expect((await svc.list(u2)).map((r) => r.id)).toContain(mine.id);
    });
    it('a request of the old kind is invisible and untouchable here', async () => {
      await exec(`INSERT INTO material_requests (id, request_no, agency_id, items, stage, updated_at) VALUES ('fx-legacy','FX-LEGACY','${FX.ag1}','[]'::jsonb,'approved', now())`);
      await expect(svc.get(u1, 'fx-legacy')).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.cancel(u1, 'fx-legacy')).rejects.toBeInstanceOf(NotFoundException);
      expect((await svc.list(u1)).map((r) => r.id)).not.toContain('fx-legacy');
    });
  });

  describe('the old screens keep their hands off flow-2', () => {
    it('knows which requests are flow 2, and says nothing is when the column is missing', async () => {
      const mine = (await svc.create(u1, draft(), key())).request;
      expect(await isFlow2(db, mine.id)).toBe(true);
      expect(await isFlow2(db, 'fx-legacy')).toBe(false);
      expect(await flow2Ids(db)).toContain(mine.id);
      expect(await flow2Ids(db)).not.toContain('fx-legacy');
      expect(await isFlow2({ $queryRaw: async () => { throw new Error('column "flow_version" does not exist'); } } as never, 'x')).toBe(false);
      expect(await flow2Ids({ $queryRaw: async () => { throw new Error('column "flow_version" does not exist'); } } as never)).toEqual([]);
    });
  });

  describe('editing and sending', () => {
    it('a draft can be rewritten: the items, the totals and the project follow', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      const edited = await svc.update(u1, r.id, draft({ items: [{ materialId: FX.paid, qty: 2 }], purpose: 'new' }));
      expect(edited).toMatchObject({ requestType: 'PAID', purpose: 'new' });
      expect(edited.lines).toHaveLength(1);
      expect(edited.money).toMatchObject({ grandTotal: '2140.00' });
      expect((await rows(`SELECT count(*)::int AS n FROM material_request_items WHERE request_id = '${r.id}'`))[0].n).toBe(1);
    });

    it('sending puts it with the level-1 approver, counts the round, and freezes it', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      const sent = await svc.submit(u1, r.id);
      expect(sent).toMatchObject({ stage: 'pending_l1', actions: ['cancel'] });
      expect((await rows(`SELECT submit_round, location_id FROM material_requests WHERE id = '${r.id}'`))[0]).toEqual({ submit_round: 1, location_id: null });
      await expect(svc.update(u1, r.id, draft())).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.submit(u1, r.id)).rejects.toBeInstanceOf(ConflictException); // a second press
    });

    it('two presses of "send" at once send it once', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      const out = await Promise.allSettled([svc.submit(u1, r.id), svc.submit(u1, r.id), svc.submit(u1, r.id)]);
      expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect((await rows(`SELECT submit_round FROM material_requests WHERE id = '${r.id}'`))[0].submit_round).toBe(1);
    });

    it('refuses to send when the project has no stock room, or an item has since been taken off the list', async () => {
      const noRoom = (await svc.create(u1, draft({ projectCode: 'FXTWO' }), key())).request;
      await expect(svc.submit(u1, noRoom.id)).rejects.toThrow(/no stock room/);
      const r = (await svc.create(u1, draft({ items: [{ materialId: FX.max, qty: 5 }] }), key())).request;
      await exec(`UPDATE posm_items SET agency_visible = false WHERE id = '${FX.max}'`);
      await expect(svc.submit(u1, r.id)).rejects.toThrow(/not available/);
      await exec(`UPDATE posm_items SET agency_visible = true WHERE id = '${FX.max}'`);
    });

    it('prices at the moment of sending, with the prices then', async () => {
      const r = (await svc.create(u1, draft({ items: [{ materialId: FX.paid, qty: 1 }] }), key())).request;
      await exec(`UPDATE posm_items SET unit_price = 2140.00 WHERE id = '${FX.paid}'`);
      const sent = await svc.submit(u1, r.id);
      expect(sent.money).toMatchObject({ grandTotal: '2140.00' });
      await exec(`UPDATE posm_items SET unit_price = 1070.00 WHERE id = '${FX.paid}'`);
    });

    it('a request sent back can be edited and sent again (round 2) and starts at level 1', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      await svc.submit(u1, r.id);
      await exec(`UPDATE material_requests SET stage = 'revision_requested', returned_level = 2, returned_note = 'please add the date' WHERE id = '${r.id}'`);
      const back = await svc.get(u1, r.id);
      expect(back).toMatchObject({ stage: 'revision_requested', returned: { by: 'Marketing', note: 'please add the date' }, actions: ['edit', 'submit', 'cancel'] });
      await svc.update(u1, r.id, draft({ purpose: 'with date' }));
      const again = await svc.submit(u1, r.id);
      expect(again).toMatchObject({ stage: 'pending_l1', returned: null });
      expect((await rows(`SELECT submit_round FROM material_requests WHERE id = '${r.id}'`))[0].submit_round).toBe(2);
    });
  });

  describe('after it is sent', () => {
    it('can be cancelled until stock starts to move, and only once', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      await svc.submit(u1, r.id);
      expect((await svc.cancel(u1, r.id)).stage).toBe('cancelled');
      await expect(svc.cancel(u1, r.id)).rejects.toBeInstanceOf(ConflictException);
      const p = (await svc.create(u1, draft(), key())).request;
      await exec(`UPDATE material_requests SET stage = 'preparing' WHERE id = '${p.id}'`);
      await expect(svc.cancel(u1, p.id)).rejects.toThrow(/no longer be cancelled/);
    });

    it('confirming receipt is possible only once everything has been handed over, and completes it once', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      await expect(svc.receive(u1, r.id)).rejects.toBeInstanceOf(ConflictException);
      await exec(`UPDATE material_requests SET stage = 'partially_issued' WHERE id = '${r.id}'`);
      await expect(svc.receive(u1, r.id)).rejects.toBeInstanceOf(ConflictException);
      await exec(`UPDATE material_requests SET stage = 'issued' WHERE id = '${r.id}'`);
      const out = await Promise.allSettled([svc.receive(u1, r.id), svc.receive(u1, r.id)]);
      expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      const done = (await rows(`SELECT stage, received_by_user_id, received_at IS NOT NULL AS has_at, completed_at IS NOT NULL AS has_done FROM material_requests WHERE id = '${r.id}'`))[0];
      expect(done).toEqual({ stage: 'completed', received_by_user_id: FX.a1u1, has_at: true, has_done: true });
    });

    it('a rejected request can be copied into a new draft, and only a rejected one', async () => {
      const r = (await svc.create(u1, draft({ purpose: 'again' }), key())).request;
      await expect(svc.copy(u1, r.id)).rejects.toBeInstanceOf(ConflictException);
      await exec(`UPDATE material_requests SET stage = 'rejected' WHERE id = '${r.id}'`);
      const copy = await svc.copy(u1, r.id);
      expect(copy).toMatchObject({ stage: 'draft', purpose: 'again' });
      expect(copy.id).not.toBe(r.id);
      expect(copy.lines.map((l) => [l.materialId, l.requestedQty])).toEqual([[FX.free, 10]]);
    });

    it('the agency sees which level decided and why — never who', async () => {
      const r = (await svc.create(u1, draft(), key())).request;
      await exec(`INSERT INTO material_request_approvals (id, request_id, round, level, action, by_user_id, by_name, note) VALUES
        ('fx-ap1','${r.id}',1,1,'approve','${FX.staffL1}','Secret Name','internal remark'), ('fx-ap2','${r.id}',1,2,'return','${FX.staffL2}','Other Secret','please add the date')`);
      const v = await svc.get(u1, r.id);
      expect(v.history).toEqual([
        expect.objectContaining({ level: 1, by: 'Agency manager', action: 'approve', note: null }),
        expect.objectContaining({ level: 2, by: 'Marketing', action: 'return', note: 'please add the date' }),
      ]);
      expect(JSON.stringify(v)).not.toMatch(/Secret|fx-s-|internal remark/);
    });

    it('lists newest first, filters by stage, and rejects an unknown stage', async () => {
      const all = await svc.list(u1);
      expect(all.length).toBeGreaterThan(3);
      const cancelled = await svc.list(u1, 'cancelled');
      expect(cancelled.every((r) => r.stage === 'cancelled')).toBe(true);
      await expect(svc.list(u1, 'delivered')).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
