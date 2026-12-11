import {
  CLOSED_STAGES, EDITABLE_STAGES, ISSUABLE_STAGES, MAX_LINES, RESERVING_STAGES, STAGES, STAGE_LABEL,
  agencyActions, approvalLevelAt, availabilityOf, canDo, checkIdempotencyKey, checkPortalDraft, draftFingerprint, isStage,
  lineProblem, requestTypeOf, separationProblem, stageAfter, stageAfterIssue, Action, PortalDraftInput, Stage,
  checkIssueLines, issueFingerprint, paymentBlock, checkPaymentInput, paymentProblem,
} from './requisition.rules';

const good = { projectCode: 'LOVEIT', fulfilmentMethod: 'PICKUP', neededBy: '2026-12-20', purpose: 'Booth', items: [{ materialId: 'm1', qty: 10 }] };

describe('stages', () => {
  it('every stage has a label, and the lists only name real stages', () => {
    for (const s of STAGES) expect(STAGE_LABEL[s]).toBeTruthy();
    for (const list of [RESERVING_STAGES, CLOSED_STAGES, EDITABLE_STAGES, ISSUABLE_STAGES]) for (const s of list) expect(isStage(s)).toBe(true);
    expect(isStage('delivered')).toBe(false); // a legacy stage is not a flow-2 stage
    expect(isStage(undefined)).toBe(false);
  });

  it('what is reserved is exactly what can still be handed out, and a closed request holds nothing', () => {
    expect([...RESERVING_STAGES].sort()).toEqual([...ISSUABLE_STAGES].sort());
    for (const s of CLOSED_STAGES) { expect(RESERVING_STAGES).not.toContain(s); expect(canDo('issue', s)).toBe(false); }
    expect(RESERVING_STAGES).not.toContain('issued'); // everything is out: nothing left to promise
  });
});

describe('who may do what, from which stage', () => {
  const matrix: Record<Action, Stage[]> = {
    edit: ['draft', 'revision_requested'], submit: ['draft', 'revision_requested'],
    cancel: ['draft', 'pending_l1', 'pending_l2', 'revision_requested', 'approved'], copy: ['rejected'], receive: ['issued'],
    approve: ['pending_l1', 'pending_l2'], reject: ['pending_l1', 'pending_l2'], return: ['pending_l1', 'pending_l2'],
    prepare: ['approved'], ready: ['approved', 'preparing'], issue: ['approved', 'preparing', 'ready', 'partially_issued'],
  };
  it.each(Object.entries(matrix))('%s is allowed exactly from its stages', (action, allowed) => {
    for (const s of STAGES) expect(canDo(action as Action, s)).toBe(allowed.includes(s));
  });
  it('an unknown stage allows nothing', () => {
    for (const a of Object.keys(matrix)) expect(canDo(a as Action, 'delivered')).toBe(false);
  });
  it('once stock has been handed out the agency can no longer cancel', () => {
    for (const s of ['preparing', 'ready', 'partially_issued', 'issued', 'completed'] as Stage[]) expect(canDo('cancel', s)).toBe(false);
  });
  it('the agency is offered only what its own screen can do', () => {
    expect(agencyActions('draft')).toEqual(['edit', 'submit', 'cancel']);
    expect(agencyActions('revision_requested')).toEqual(['edit', 'submit', 'cancel']);
    expect(agencyActions('pending_l1')).toEqual(['cancel']);
    expect(agencyActions('rejected')).toEqual(['copy']);
    expect(agencyActions('issued')).toEqual(['receive']);
    expect(agencyActions('completed')).toEqual([]);
    expect(agencyActions('preparing')).toEqual([]);
  });
  it('the level being decided follows the stage', () => {
    expect(approvalLevelAt('pending_l1')).toBe(1);
    expect(approvalLevelAt('pending_l2')).toBe(2);
    expect(approvalLevelAt('approved')).toBeNull();
  });
});

describe('where an action leads', () => {
  it('walks the happy path', () => {
    let s: Stage = 'draft';
    s = stageAfter('submit', s); expect(s).toBe('pending_l1');
    s = stageAfter('approve', s); expect(s).toBe('pending_l2');
    s = stageAfter('approve', s); expect(s).toBe('approved');
    s = stageAfter('prepare', s); expect(s).toBe('preparing');
    s = stageAfter('ready', s); expect(s).toBe('ready');
    expect(stageAfter('receive', 'issued')).toBe('completed');
  });
  it('a return goes back to the agency from either level; a rejection ends it', () => {
    expect(stageAfter('return', 'pending_l1')).toBe('revision_requested');
    expect(stageAfter('return', 'pending_l2')).toBe('revision_requested');
    expect(stageAfter('reject', 'pending_l2')).toBe('rejected');
    expect(stageAfter('submit', 'revision_requested')).toBe('pending_l1'); // always back to level 1
  });
  it('handing over is partial until every line is out in full', () => {
    expect(stageAfterIssue([{ approvedQty: 10, issuedQty: 10 }, { approvedQty: 5, issuedQty: 5 }])).toBe('issued');
    expect(stageAfterIssue([{ approvedQty: 10, issuedQty: 10 }, { approvedQty: 5, issuedQty: 4 }])).toBe('partially_issued');
    expect(stageAfterIssue([{ approvedQty: 10, issuedQty: 0 }])).toBe('partially_issued');
    expect(stageAfterIssue([])).toBe('partially_issued');
  });
});

describe('checkPortalDraft', () => {
  it('accepts a good draft and returns only the fields it reads', () => {
    const r = checkPortalDraft({ ...good, agencyId: 'someone-else', grandTotal: 1, stage: 'approved', items: [{ materialId: 'm1', qty: 10, unitPrice: 0 }] });
    expect(r).toEqual({ ok: true, value: { projectCode: 'LOVEIT', fulfilmentMethod: 'PICKUP', deliveryAddress: null, neededBy: '2026-12-20', purpose: 'Booth', note: null, lines: [{ materialId: 'm1', qty: 10 }] } });
    expect(JSON.stringify(r)).not.toMatch(/agencyId|grandTotal|stage|unitPrice/);
  });
  it.each([
    ['no project', { ...good, projectCode: ' ' }],
    ['no items', { ...good, items: [] }],
    ['items not a list', { ...good, items: 'x' }],
    ['too many items', { ...good, items: Array.from({ length: MAX_LINES + 1 }, (_, i) => ({ materialId: `m${i}`, qty: 1 })) }],
    ['the same item twice', { ...good, items: [{ materialId: 'm1', qty: 1 }, { materialId: 'm1', qty: 2 }] }],
    ['zero quantity', { ...good, items: [{ materialId: 'm1', qty: 0 }] }],
    ['fractional quantity', { ...good, items: [{ materialId: 'm1', qty: 1.5 }] }],
    ['text quantity', { ...good, items: [{ materialId: 'm1', qty: '5' }] }],
    ['huge quantity', { ...good, items: [{ materialId: 'm1', qty: 100_001 }] }],
    ['no item id', { ...good, items: [{ qty: 1 }] }],
    ['unknown fulfilment', { ...good, fulfilmentMethod: 'DRONE' }],
    ['delivery without address', { ...good, fulfilmentMethod: 'DELIVERY' }],
    ['not a date', { ...good, neededBy: '2026-13-40' }],
    ['purpose not text', { ...good, purpose: 5 }],
    ['purpose too long', { ...good, purpose: 'x'.repeat(501) }],
    ['control characters', { ...good, note: 'a\u0000b' }],
  ])('refuses %s', (_n, body) => expect(checkPortalDraft(body).ok).toBe(false));
  it('delivery with an address is fine, and blanks become null', () => {
    const r = checkPortalDraft({ ...good, fulfilmentMethod: 'DELIVERY', deliveryAddress: ' 1 Road ', purpose: '  ', note: '' }) as { ok: true; value: { deliveryAddress: string; purpose: null; note: null } };
    expect(r.ok).toBe(true);
    expect(r.value).toMatchObject({ deliveryAddress: '1 Road', purpose: null, note: null });
  });
  it('copes with a missing or non-object body', () => {
    for (const b of [undefined, null, 'x', 5]) expect(checkPortalDraft(b).ok).toBe(false);
  });
});

describe('lineProblem and requestTypeOf', () => {
  const item = { name: 'Leaflet', isActive: true, agencyVisible: true, pricingType: 'FREE' as const, unitPrice: null, maxPerRequest: null };
  it('refuses an item that is off, hidden, unpriced, or over its limit', () => {
    expect(lineProblem(item, 5)).toBeNull();
    expect(lineProblem({ ...item, isActive: false }, 1)).toMatch(/not available/);
    expect(lineProblem({ ...item, agencyVisible: false }, 1)).toMatch(/not available/);
    expect(lineProblem({ ...item, pricingType: 'PAID' }, 1)).toMatch(/no price/);
    expect(lineProblem({ ...item, pricingType: 'PAID', unitPrice: 0 }, 1)).toMatch(/no price/);
    expect(lineProblem({ ...item, pricingType: 'PAID', unitPrice: 100 }, 1)).toBeNull();
    expect(lineProblem({ ...item, maxPerRequest: 10 }, 11)).toMatch(/at most 10/);
    expect(lineProblem({ ...item, maxPerRequest: 10 }, 10)).toBeNull();
  });
  it('one request is all Free or all Paid', () => {
    expect(requestTypeOf(['FREE', 'FREE'])).toEqual({ ok: true, type: 'FREE' });
    expect(requestTypeOf(['PAID'])).toEqual({ ok: true, type: 'PAID' });
    expect(requestTypeOf(['FREE', 'PAID']).ok).toBe(false);
    expect(requestTypeOf([]).ok).toBe(false);
  });
});

describe('availabilityOf', () => {
  it('says out, low or available, never a number', () => {
    expect(availabilityOf(0, 10)).toBe('out');
    expect(availabilityOf(-3, 10)).toBe('out');
    expect(availabilityOf(10, 10)).toBe('low');
    expect(availabilityOf(11, 10)).toBe('available');
    expect(availabilityOf(1, null)).toBe('available');
    expect(availabilityOf(1, 0)).toBe('available');
  });
});

describe('idempotency', () => {
  it('needs a key that looks generated', () => {
    expect(checkIdempotencyKey('6f1c0e7a-1234-4abc-9def-000000000001')).toEqual({ ok: true, key: '6f1c0e7a-1234-4abc-9def-000000000001' });
    for (const bad of [undefined, '', '   ', 'short', 'has space in it ok', 'x'.repeat(101), 'bad/slash/chars']) expect(checkIdempotencyKey(bad).ok).toBe(false);
  });
  it('the same request hashes the same whatever the order of its items or its spacing; a change changes it', () => {
    const a = checkPortalDraft({ ...good, items: [{ materialId: 'a', qty: 1 }, { materialId: 'b', qty: 2 }] }) as unknown as { value: PortalDraftInput };
    const b = checkPortalDraft({ ...good, purpose: ' Booth ', items: [{ materialId: 'b', qty: 2 }, { materialId: 'a', qty: 1 }] }) as unknown as { value: PortalDraftInput };
    const c = checkPortalDraft({ ...good, items: [{ materialId: 'a', qty: 1 }, { materialId: 'b', qty: 3 }] }) as unknown as { value: PortalDraftInput };
    expect(draftFingerprint(a.value)).toBe(draftFingerprint(b.value));
    expect(draftFingerprint(a.value)).not.toBe(draftFingerprint(c.value));
  });
});

describe('separationProblem', () => {
  it('nobody approves their own request', () => {
    expect(separationProblem({ level: 1, requesterUserId: 'u1', approverUserId: 'u1', level1ApproverThisRound: null })).toMatch(/you made/);
    expect(separationProblem({ level: 1, requesterUserId: 'u1', approverUserId: 'u2', level1ApproverThisRound: null })).toBeNull();
  });
  it('one person cannot approve both levels of the same round', () => {
    expect(separationProblem({ level: 2, requesterUserId: 'u1', approverUserId: 'u2', level1ApproverThisRound: 'u2' })).toMatch(/someone other/);
    expect(separationProblem({ level: 2, requesterUserId: 'u1', approverUserId: 'u3', level1ApproverThisRound: 'u2' })).toBeNull();
    expect(separationProblem({ level: 2, requesterUserId: null, approverUserId: 'u3', level1ApproverThisRound: null })).toBeNull();
  });
});

describe('checkIssueLines', () => {
  const lines = [{ itemId: 'a', name: 'Alpha', approvedQty: 10, issuedQty: 4 }, { itemId: 'b', name: 'Beta', approvedQty: 5, issuedQty: 5 }, { itemId: 'c', name: 'Gamma', approvedQty: null, issuedQty: 0 }];
  it('accepts up to what is left, and reads only item and quantity', () => {
    expect(checkIssueLines({ lines: [{ materialId: 'a', qty: 6, issuedQty: 99, locationId: 'x' }], note: 'x' }, lines)).toEqual({ ok: true, lines: [{ materialId: 'a', qty: 6 }] });
  });
  it.each([
    ['nothing', {}, /Say which items/],
    ['an empty list', { lines: [] }, /Say which items/],
    ['an item not in the request', { lines: [{ materialId: 'zzz', qty: 1 }] }, /not part of this request/],
    ['the same item twice', { lines: [{ materialId: 'a', qty: 1 }, { materialId: 'a', qty: 1 }] }, /twice/],
    ['zero', { lines: [{ materialId: 'a', qty: 0 }] }, /at least 1/],
    ['a fraction', { lines: [{ materialId: 'a', qty: 1.5 }] }, /whole number/],
    ['text', { lines: [{ materialId: 'a', qty: '2' }] }, /whole number/],
    ['more than is left', { lines: [{ materialId: 'a', qty: 7 }] }, /only 6 left/],
    ['an item that is all out', { lines: [{ materialId: 'b', qty: 1 }] }, /already been handed over/],
    ['an item that was never approved', { lines: [{ materialId: 'c', qty: 1 }] }, /already been handed over/],
  ])('refuses %s', (_n, body, msg) => {
    const r = checkIssueLines(body, lines);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(msg);
  });
  it('the same hand-over hashes the same in any order; a different one does not', () => {
    const a = issueFingerprint([{ materialId: 'a', qty: 1 }, { materialId: 'b', qty: 2 }], null);
    expect(issueFingerprint([{ materialId: 'b', qty: 2 }, { materialId: 'a', qty: 1 }], null)).toBe(a);
    expect(issueFingerprint([{ materialId: 'a', qty: 1 }, { materialId: 'b', qty: 3 }], null)).not.toBe(a);
    expect(issueFingerprint([{ materialId: 'a', qty: 1 }, { materialId: 'b', qty: 2 }], 'note')).not.toBe(a);
  });
});

describe('paymentBlock', () => {
  it('only a Paid request that is not fully paid is held back, and only while the rule is on', () => {
    expect(paymentBlock('PAID', 'UNPAID', true)).toMatch(/has to be paid/);
    expect(paymentBlock('PAID', 'PARTIAL', true)).toMatch(/has to be paid/);
    expect(paymentBlock('PAID', 'REFUNDED', true)).toMatch(/has to be paid/);
    expect(paymentBlock('PAID', 'PAID', true)).toBeNull();
    expect(paymentBlock('PAID', 'UNPAID', false)).toBeNull();
    expect(paymentBlock('FREE', 'NA', true)).toBeNull();
  });
});

describe('checkPaymentInput', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  it('reads a payment, with the sign carried by the kind', () => {
    expect(checkPaymentInput({ kind: 'payment', amount: '1070.50', method: 'transfer', reference: ' R1 ', paidAt: '2026-12-09T08:00:00Z', note: 'slip', evidenceAttachmentId: 'att1', junk: 1 }, now)).toEqual({
      ok: true, value: { kind: 'payment', amountSatang: 107050, method: 'transfer', reference: 'R1', paidAt: new Date('2026-12-09T08:00:00Z'), note: 'slip', evidenceAttachmentId: 'att1' },
    });
    expect(checkPaymentInput({ kind: 'refund', amount: 5 }, now)).toMatchObject({ ok: true, value: { kind: 'refund', amountSatang: 500, paidAt: now } });
  });
  it.each([
    [{}], [{ kind: 'gift', amount: 1 }], [{ kind: 'payment' }], [{ kind: 'payment', amount: 0 }], [{ kind: 'payment', amount: -5 }], [{ kind: 'payment', amount: '1.234' }],
    [{ kind: 'payment', amount: 'abc' }], [{ kind: 'payment', amount: 1, method: 'crypto' }], [{ kind: 'payment', amount: 1, reference: 'x'.repeat(101) }],
    [{ kind: 'payment', amount: 1, note: 'a\u0000b' }], [{ kind: 'payment', amount: 1, paidAt: 'yesterday' }], [{ kind: 'payment', amount: 1, paidAt: '2027-01-01' }], [{ kind: 'payment', amount: 1, paidAt: '1999-01-01' }],
    [null], ['x'],
  ])('refuses %p', (b) => expect(checkPaymentInput(b, now).ok).toBe(false));
});

describe('paymentProblem', () => {
  const r = (over: Record<string, unknown> = {}) => ({ requestType: 'PAID' as const, stage: 'approved', grandTotal: 100000, paidNet: 0, ...over });
  it('takes money up to what is owed, and says how much is left', () => {
    expect(paymentProblem({ kind: 'payment', amountSatang: 100000 }, r())).toBeNull();
    expect(paymentProblem({ kind: 'payment', amountSatang: 100001 }, r())).toMatch(/1000\.00 is still to pay/);
    expect(paymentProblem({ kind: 'payment', amountSatang: 60000 }, r({ paidNet: 50000 }))).toMatch(/500\.00 is still to pay/);
    expect(paymentProblem({ kind: 'payment', amountSatang: 50000 }, r({ paidNet: 50000 }))).toBeNull();
  });
  it('only after approval, and never on a free request', () => {
    for (const stage of ['draft', 'pending_l1', 'pending_l2', 'revision_requested', 'rejected', 'cancelled']) expect(paymentProblem({ kind: 'payment', amountSatang: 1 }, r({ stage }))).toMatch(/once the request has been approved/);
    for (const stage of ['approved', 'preparing', 'ready', 'partially_issued', 'issued', 'completed']) expect(paymentProblem({ kind: 'payment', amountSatang: 1 }, r({ stage }))).toBeNull();
    expect(paymentProblem({ kind: 'payment', amountSatang: 1 }, r({ requestType: 'FREE' }))).toMatch(/nothing to pay/);
  });
  it('a refund cannot exceed what was received, and may follow a cancellation', () => {
    expect(paymentProblem({ kind: 'refund', amountSatang: 50000 }, r({ paidNet: 50000, stage: 'cancelled' }))).toBeNull();
    expect(paymentProblem({ kind: 'refund', amountSatang: 50001 }, r({ paidNet: 50000 }))).toMatch(/500\.00 has been received/);
    expect(paymentProblem({ kind: 'refund', amountSatang: 1 }, r({ paidNet: 0 }))).toMatch(/0\.00 has been received/);
    expect(paymentProblem({ kind: 'refund', amountSatang: 1 }, r({ paidNet: 100, stage: 'rejected' }))).toMatch(/once the request has been approved/);
  });
});

describe('proof of hand-over', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { checkEvidence, issueBodyOf, EVIDENCE_MAX_FILES } = require('./requisition.rules');
  const ok = (m?: string) => ['image/jpeg', 'application/pdf'].includes(m ?? '');
  const f = (name = 'a.jpg', mimetype = 'image/jpeg', size = 10) => ({ originalname: name, mimetype, size });
  it('required: no file is refused, one file passes', () => {
    expect(checkEvidence([], true, ok).ok).toBe(false);
    expect(checkEvidence([f()], true, ok).ok).toBe(true);
  });
  it('not required: no file passes', () => { expect(checkEvidence([], false, ok).ok).toBe(true); });
  it('refuses other types, empty files, huge files and too many', () => {
    expect(checkEvidence([f('a.exe', 'application/x-msdownload')], false, ok).ok).toBe(false);
    expect(checkEvidence([f('a.jpg', 'image/jpeg', 0)], false, ok).ok).toBe(false);
    expect(checkEvidence([f('a.jpg', 'image/jpeg', 21 * 1024 * 1024)], false, ok).ok).toBe(false);
    expect(checkEvidence(Array.from({ length: EVIDENCE_MAX_FILES + 1 }, () => f()), false, ok).ok).toBe(false);
    expect(checkEvidence(Array.from({ length: EVIDENCE_MAX_FILES }, () => f()), false, ok).ok).toBe(true);
  });
  it('issueBodyOf reads a form\'s JSON text and leaves bad text for the line check to refuse', () => {
    expect(issueBodyOf({ lines: '[{"materialId":"a","qty":1}]' })).toEqual({ lines: [{ materialId: 'a', qty: 1 }] });
    expect((issueBodyOf({ lines: '{oops' }) as { lines?: unknown }).lines).toBeUndefined();
    expect(issueBodyOf({ lines: [{ materialId: 'a', qty: 1 }] })).toEqual({ lines: [{ materialId: 'a', qty: 1 }] });
    expect(issueBodyOf(null)).toEqual({});
  });
});
