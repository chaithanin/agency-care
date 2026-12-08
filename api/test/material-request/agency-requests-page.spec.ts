import { readFileSync } from 'fs';
import { join } from 'path';
import {
  KIND_LABEL, LIST_CAP, REQUEST_TABS, approvalProblem, deliverProblem, isOpenRequest, itemOptionLabel, linesToItems, materialFormProblem, materialStageTone,
  mergeRequests, monitorLine, pathForRequest, pathForTab, tabForPath,
} from '../../../web/src/utils/agencyRequests';
import { MATERIAL_STAGES, proofRefusal } from '../../src/material-request/material-request.rules';

/**
 * Agency Requests - the one page (2026-11-18): "so we can add up here all requests for agency
 * for monitoring".
 *
 * The page that was Advertising Support Requests became one tab of three (four since 2026-12-05). The two things such a
 * page gets quietly wrong are both here: a link that lands on the wrong tab, and a combined list
 * whose rows open the wrong record or whose count reads as more than it is.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

describe('the tab is the URL', () => {
  it('five tabs, in this order', () => {
    // 2026-12-05: General Request Support added ("Add another topic data here as General request support")
    expect(REQUEST_TABS.map((t) => [t.key, t.label])).toEqual([
      // 2026-12-08: the requests sent to staff from Agency Approvals ("show the request ... also in agency request")
      ['all', 'All'], ['team', 'Team Requests'], ['advertising', 'Advertising Support'], ['materials', 'Marketing Materials'],
      ['support', 'General Request Support'],
    ]);
  });

  it('the menu entry shows everything', () => {
    expect(tabForPath('/advertising')).toBe('all');
    expect(tabForPath('/advertising/')).toBe('all');
    expect(tabForPath('/advertising', '?tab=nonsense')).toBe('all');
  });

  it('a link to one advertising request lands on the advertising tab - notifications carry these', () => {
    expect(tabForPath('/advertising/cmabc123')).toBe('advertising');
    // whatever the query says: the path names a request, and that request is an advertising one
    expect(tabForPath('/advertising/cmabc123', '?tab=materials')).toBe('advertising');
  });

  it('a link to one material request, or to the list of them, lands on the materials tab', () => {
    expect(tabForPath('/material-requests')).toBe('materials');
    expect(tabForPath('/material-requests/cmxyz789')).toBe('materials');
    // not a prefix match on the word: /material-requests-archive is not this page
    expect(tabForPath('/material-requests-archive')).toBe('all');
  });

  it('clicking a tab goes somewhere that comes back as that tab', () => {
    for (const t of REQUEST_TABS) {
      const [path, search = ''] = pathForTab(t.key).split('?');
      expect(tabForPath(path, search ? `?${search}` : '')).toBe(t.key);
    }
  });

  it('opening a request goes somewhere that comes back as its own tab', () => {
    expect(pathForRequest('advertising', 'a1')).toBe('/advertising/a1');
    expect(pathForRequest('materials', 'm1')).toBe('/material-requests/m1');
    expect(tabForPath(pathForRequest('advertising', 'a1'))).toBe('advertising');
    expect(tabForPath(pathForRequest('materials', 'm1'))).toBe('materials');
  });

  it('the application serves all four addresses with the one page', () => {
    const app = WEB('App.tsx');
    for (const path of ['/advertising', '/advertising/:id', '/material-requests', '/material-requests/:id']) {
      expect(app).toContain(`<Route path="${path}" element={<AgencyRequestsPage />} />`);
    }
    expect(app).not.toContain('<AdvertisingRequestsPage />');
  });

  it('the menu calls it what it now is', () => {
    const layout = WEB('components', 'Layout.tsx');
    expect(layout).toContain("{ to: '/advertising', label: 'Agency Requests'");
    expect(layout).not.toContain("label: 'Advertising Requests'");
  });
});

describe('both kinds as one list', () => {
  const ads = [
    { id: 'x1', requestNo: 'AD-1', campaignName: 'Year-end', stage: 'approved', stageLabel: 'Approved', agency: { name: 'World Class', code: 'C1' }, fileCount: 2, createdAt: '2026-11-10T03:00:00.000Z' },
    { id: 'x2', requestNo: 'AD-2', campaignName: null, stage: 'completed', agency: null, createdAt: '2026-11-18T03:00:00.000Z' },
  ];
  const mats = [
    { id: 'x1', requestNo: 'MR-1', summary: 'Brochure A x100', stage: 'pending', stageLabel: 'Waiting Approval', agency: { name: 'Baan Dee', code: null }, fileCount: 0, createdAt: '2026-11-15T03:00:00.000Z' },
    { id: 'y2', requestNo: 'MR-2', summary: '', purpose: 'Restock', stage: 'delivered', createdAt: '2026-11-18T03:00:00.000Z' },
  ];

  it('newest first, whichever kind', () => {
    expect(mergeRequests(ads, mats).map((r) => r.requestNo)).toEqual(['AD-2', 'MR-2', 'MR-1', 'AD-1']);
  });

  it('the same id in both kinds is two different rows - the two APIs number independently', () => {
    const rows = mergeRequests(ads, mats);
    expect(new Set(rows.map((r) => r.key)).size).toBe(4);
    // each key says which kind it is: an id alone is unique only until both kinds issue the same one
    expect(rows.map((r) => r.key)).toEqual(['advertising:x2', 'materials:y2', 'materials:x1', 'advertising:x1']);
    expect(rows.filter((r) => r.id === 'x1').map((r) => r.kind).sort()).toEqual(['advertising', 'materials']);
  });

  it('each row opens its own kind of request', () => {
    const rows = mergeRequests(ads, mats);
    const byNo = Object.fromEntries(rows.map((r) => [r.requestNo, pathForRequest(r.kind, r.id)]));
    expect(byNo).toEqual({ 'AD-1': '/advertising/x1', 'AD-2': '/advertising/x2', 'MR-1': '/material-requests/x1', 'MR-2': '/material-requests/y2' });
  });

  it('"what" is the campaign for one kind and the items for the other', () => {
    const what = Object.fromEntries(mergeRequests(ads, mats).map((r) => [r.requestNo, r.what]));
    expect(what).toEqual({ 'AD-1': 'Year-end', 'AD-2': '', 'MR-1': 'Brochure A x100', 'MR-2': 'Restock' });
  });

  it('missing pieces are blanks and zeros, not "undefined" on the screen', () => {
    const bare = mergeRequests(ads.slice(1), mats.slice(1));
    for (const r of bare) {
      expect(r.agencyName).toBe('');
      expect(r.agencyCode).toBe('');
      expect(r.fileCount).toBe(0);
      expect(r.stageLabel).toBe(r.stage);
    }
  });

  it('the order does not shuffle between loads when two were made in the same moment', () => {
    const a = mergeRequests(ads, mats).map((r) => r.key);
    const b = mergeRequests([...ads].reverse(), [...mats].reverse()).map((r) => r.key);
    expect(a).toEqual(b);
  });

  it('a kind has a short name for the Type column', () => {
    expect(KIND_LABEL).toEqual({ team: 'Team request', advertising: 'Advertising', materials: 'Materials', support: 'General support' });
  });
});

describe('is somebody still expected to do something?', () => {
  it('advertising: until it is completed or rejected', () => {
    for (const s of ['draft', 'marketing', 'agency_support', 'cmo', 'ceo', 'approved', 'running']) expect(isOpenRequest('advertising', s)).toBe(true);
    for (const s of ['completed', 'rejected']) expect(isOpenRequest('advertising', s)).toBe(false);
  });

  it('materials: until it is delivered, rejected or cancelled', () => {
    for (const s of ['draft', 'pending', 'approved']) expect(isOpenRequest('materials', s)).toBe(true);
    for (const s of ['delivered', 'rejected', 'cancelled']) expect(isOpenRequest('materials', s)).toBe(false);
  });

  it('every material stage the server has is one or the other', () => {
    const open = MATERIAL_STAGES.filter((s) => isOpenRequest('materials', s));
    expect(open).toEqual(['draft', 'pending', 'approved']);
  });

  it('a material stage is coloured with the shared status words', () => {
    expect(MATERIAL_STAGES.map((s) => materialStageTone(s))).toEqual(['draft', 'pending_approval', 'approved', 'rejected', 'completed', 'cancelled']);
  });
});

describe('the line above the combined list', () => {
  const row = (open: boolean) => ({ open }) as never;

  it('counts what was loaded and how many are still open', () => {
    expect(monitorLine([row(true), row(false), row(true)], 2, 1)).toBe('3 requests · 2 still open');
    expect(monitorLine([row(false)], 1, 0)).toBe('1 request · 0 still open');
    expect(monitorLine([], 0, 0)).toBe('0 requests · 0 still open');
  });

  it('says so when a list came back full - the count is then not the whole business', () => {
    expect(monitorLine([row(true)], LIST_CAP, 3)).toBe(`1 request · 1 still open · showing the newest ${LIST_CAP} of each kind`);
    expect(monitorLine([row(true)], 3, LIST_CAP)).toContain('showing the newest');
    expect(monitorLine([row(true)], LIST_CAP - 1, LIST_CAP - 1)).not.toContain('showing the newest');
  });

  it('the cap is the one the two APIs use', () => {
    expect(LIST_CAP).toBe(500);
    expect(readFileSync(join(__dirname, '../../src/material-request/material-request.service.ts'), 'utf8')).toContain("orderBy: { createdAt: 'desc' }, take: 500");
    expect(readFileSync(join(__dirname, '../../src/advertising/advertising.service.ts'), 'utf8')).toContain("orderBy: { createdAt: 'desc' }, take: 500");
  });
});

describe('the material request form', () => {
  const ok = { agencyId: 'ag1', lines: [{ itemId: 'i1', qty: '100' }] };

  it('can be saved with an agency and one whole line', () => {
    expect(materialFormProblem(ok)).toBe('');
  });

  it('needs an agency, and at least one item', () => {
    expect(materialFormProblem({ ...ok, agencyId: '' })).toBe('Choose the agency this request is for.');
    expect(materialFormProblem({ ...ok, lines: [] })).toBe('Add at least one item.');
    expect(materialFormProblem({ ...ok, lines: [{ itemId: '', qty: '' }] })).toBe('Add at least one item.');
  });

  it('a half-filled line is named, not silently dropped', () => {
    expect(materialFormProblem({ ...ok, lines: [{ itemId: '', qty: '5' }] })).toBe('Choose an item on every line, or remove the empty line.');
    for (const qty of ['', '0', '1.5', 'abc', '-2']) {
      expect(materialFormProblem({ ...ok, lines: [{ itemId: 'i1', qty }] })).toBe('Every quantity must be a whole number, 1 or more.');
    }
  });

  it('an untouched spare line at the end does not block the save, and is not sent', () => {
    const f = { agencyId: 'ag1', lines: [{ itemId: 'i1', qty: '100' }, { itemId: '', qty: '' }] };
    expect(materialFormProblem(f)).toBe('');
    expect(linesToItems(f.lines)).toEqual([{ itemId: 'i1', qty: 100 }]);
  });
});

describe('why Deliver cannot be pressed yet', () => {
  const ready = { locationId: 'loc', fileCount: 1, short: 0, checking: false };

  it('nothing, when there is proof, a location and enough stock', () => {
    expect(deliverProblem(ready)).toBe('');
  });

  it('proof first - and the page says it in the server\'s words', () => {
    const said = deliverProblem({ ...ready, fileCount: 0 });
    expect(said).toMatch(/^Attach the delivery proof first/);
    expect(said.replace(/\.$/, '')).toBe(proofRefusal(0));
  });

  it('then a location, then the stock check, then the shortage', () => {
    expect(deliverProblem({ ...ready, locationId: '' })).toBe('Choose the location the stock is leaving from.');
    expect(deliverProblem({ ...ready, checking: true })).toBe('Checking stock...');
    expect(deliverProblem({ ...ready, short: 2 })).toBe('This location does not have enough stock for every item.');
  });
});

describe('the pages', () => {
  const page = WEB('pages', 'AgencyRequestsPage.tsx');
  const panel = WEB('pages', 'MaterialRequestsPanel.tsx');
  const adv = WEB('pages', 'AdvertisingRequestsPage.tsx');

  it('the advertising tab is the advertising page itself, without a second title', () => {
    expect(page).toContain("{tab === 'advertising' && <AdvertisingRequestsPage embedded />}");
    expect(adv).toContain('{!embedded && <Typography variant="h5" fontWeight={800}>Advertising Support Requests</Typography>}');
  });

  it('the combined list survives one kind failing to load, and says which', () => {
    expect(page).toContain('Promise.allSettled([');
    expect(page).toContain('The list below is missing them - it is not the whole picture.');
    // and "no requests yet" is not shown over a list that failed to load
    expect(page).toContain('{!loading && rows.length === 0 && failed.length === 0 && (');
  });

  it('a row in the combined list opens the request through the one function', () => {
    expect(page).toContain('onClick={() => nav(pathForRequest(r.kind, r.id))}');
    expect(panel).toContain("onClick={() => nav(pathForRequest('materials', r.id))}");
  });

  it('the material request shows the buttons the SERVER says may be pressed', () => {
    for (const action of ['cancel', 'edit', 'submit', 'reject', 'approve', 'deliver']) expect(panel).toContain(`{req.can.${action} &&`);
    // and holds no copy of who may approve or deliver
    expect(panel).not.toContain('useAuth');
    expect(panel).not.toContain('.role');
  });

  it('documents are on the request at every stage, and the proof gate follows an upload', () => {
    const detail = panel.slice(panel.indexOf('function MaterialRequestDetail('), panel.indexOf('function DeliverDialog('));
    expect(detail).toContain('<Attachments entity="material_request" id={req.id} dense');
    expect(detail).toContain('onChanged={onChanged}');
    const at = detail.indexOf('<Attachments entity="material_request" id={req.id}');
    expect(detail.slice(detail.lastIndexOf('\n', at), at)).not.toContain('req.stage');
  });

  it('the deliver dialog shows the stock before the button, and the button waits for it', () => {
    const dialog = panel.slice(panel.indexOf('function DeliverDialog('));
    expect(dialog).toContain('materialRequestsApi.stock(req.id, locationId)');
    expect(dialog).toContain('disabled={busy || !!problem}');
    // only files attached since the approval count (review of 2026-11-18, finding 2)
    expect(dialog).toContain('fileCount: req.proofCount ?? 0');
    expect(dialog).not.toContain('fileCount: req.fileCount');
    // and the proof can be attached in the dialog itself, at the handover
    expect(dialog).toContain('<Attachments entity="material_request" id={req.id} dense label="Delivery proof - signed note or photo" onChanged={onFilesChanged} />');
  });

  it('the shared files component knows the new kind of record', () => {
    expect(WEB('components', 'Attachments.tsx')).toContain("| 'material_request'");
  });
});

// ─── stock that is already promised (2026-11-18) ──────────────────────────────

describe('what is free to ask for', () => {
  it('the item picker shows free stock, and says how much is promised', () => {
    expect(itemOptionLabel({ name: 'Brochure A', code: 'BRO-A', unit: 'pcs', stockQty: 300, promisedQty: 250, freeQty: 50 })).toBe('Brochure A (BRO-A) · 50 pcs free, 250 promised');
    expect(itemOptionLabel({ name: 'Tote bag', code: 'BAG', unit: 'pcs', stockQty: 50, promisedQty: 0, freeQty: 50 })).toBe('Tote bag (BAG) · 50 pcs free');
  });

  it('against an older server that sends no free figure, it falls back to the stock', () => {
    expect(itemOptionLabel({ name: 'Pen', stockQty: 12 })).toBe('Pen · 12 free');
  });

  it('Approve waits while a line is short, and says what would change it', () => {
    expect(approvalProblem([{ short: false }, { short: false }])).toBe('');
    expect(approvalProblem(null)).toBe('');
    expect(approvalProblem(undefined)).toBe('');
    expect(approvalProblem([{ short: true }, { short: false }])).toBe('Not enough free stock for 1 item. Receive stock, lower the quantity, or deliver or cancel another approved request first.');
    expect(approvalProblem([{ short: true }, { short: true }])).toMatch(/^Not enough free stock for 2 items\./);
  });

  it('the request page shows the free column, the reason, and holds the button', () => {
    const panel = readFileSync(join(__dirname, '../../../web/src/pages/MaterialRequestsPanel.tsx'), 'utf8');
    expect(panel).toContain('<MenuItem key={it.id} value={it.id}>{itemOptionLabel(it)}</MenuItem>');
    expect(panel).toContain('{freeOf.size > 0 && <TableCell align="right">Free stock</TableCell>}');
    expect(panel).toContain("const cannotApprove = req.can.approve ? approvalProblem(req.availability) : '';");
    expect(panel).toContain('disabled={busy || !!cannotApprove}');
    expect(panel).toContain('{cannotApprove && <Alert severity="warning"');
  });
});
