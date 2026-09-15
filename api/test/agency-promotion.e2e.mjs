/**
 * สโมคเทสต์โมดูล Agency Promotion — ยิงของจริงผ่าน HTTP
 *
 *   API_BASE=http://localhost:3000/api \
 *   TEST_MANAGER=manager@example.com TEST_SALES=sales@example.com TEST_PASSWORD=... \
 *   node api/test/agency-promotion.e2e.mjs
 *
 * ต้องมีผู้ใช้สองบัญชี (role manager และ sales), agency อย่างน้อยหนึ่งราย และ project อย่างน้อยหนึ่งโครงการ
 */
const BASE = process.env.API_BASE ?? 'http://localhost:3000/api';
const MANAGER = process.env.TEST_MANAGER ?? 'manager@test.local';
const SALES = process.env.TEST_SALES ?? 'sales@test.local';
const PASSWORD = process.env.TEST_PASSWORD ?? 'Test1234!';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

async function call(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

const login = async (email) => {
  const r = await call('POST', '/auth/login', { body: { email, password: PASSWORD } });
  if (r.status !== 200 && r.status !== 201) throw new Error(`login ${email} failed ${r.status} ${JSON.stringify(r.json).slice(0,200)}`);
  return r.json.accessToken ?? r.json.access_token ?? r.json.token;
};

const iso = (d) => d.toISOString().slice(0, 10);
const today = new Date();
const plus = (n) => iso(new Date(today.getTime() + n * 864e5));

console.log('\n1) เข้าสู่ระบบ');
const manager = await login(MANAGER);
const sales = await login(SALES);
ok('manager และ sales ล็อกอินได้', Boolean(manager && sales));

console.log('\n2) ข้อมูลประกอบฟอร์ม');
const projects = await call('GET', '/agency-promotions/meta/projects', { token: sales });
const agencies = await call('GET', '/agency-promotions/meta/agencies', { token: sales });
const terms = await call('GET', '/agency-promotions/meta/default-terms', { token: sales });
const branding = await call('GET', '/agency-promotions/meta/branding', { token: sales });
ok('โครงการดึงจากตาราง projects จริง', (projects.json?.length ?? 0) > 0, JSON.stringify(projects.json)?.slice(0, 80));
ok('เอเจนซี่ดึงมาได้', (agencies.json?.length ?? 0) >= 2);
ok('เงื่อนไขมาตรฐานถูก seed ไว้', typeof terms.json?.body === 'string' && terms.json.body.includes('valid'));
ok('branding มีค่า default', branding.json?.brandPrimaryColor === '#1F3864');

console.log('\n3) ไม่มี token ต้องโดนปฏิเสธ');
const noAuth = await call('GET', '/agency-promotions');
ok('401 เมื่อไม่ส่ง token', noAuth.status === 401, `ได้ ${noAuth.status}`);

console.log('\n4) validation');
const tlj = agencies.json[0];
const other = agencies.json[1] ?? agencies.json[0];
const agencyId = tlj.id;
const badDates = await call('POST', '/agency-promotions', {
  token: sales,
  body: {
    agencyId, title: 'Bad dates', promotionType: 'cash_bonus',
    startDate: plus(10), endDate: plus(1),
    offers: [{ offerType: 'cash_bonus', offerValue: 1000, offerUnit: 'THB' }],
    projects: [{ projectId: projects.json[0].id, projectName: projects.json[0].name }],
  },
});
ok('วันสิ้นสุดก่อนวันเริ่ม → 400', badDates.status === 400, JSON.stringify(badDates.json)?.slice(0, 120));

const noOffer = await call('POST', '/agency-promotions', {
  token: sales,
  body: {
    agencyId, title: 'No offer', promotionType: 'cash_bonus',
    startDate: plus(0), endDate: plus(30), offers: [],
    projects: [{ projectId: projects.json[0].id, projectName: projects.json[0].name }],
  },
});
ok('ไม่มีข้อเสนอ → 400', noOffer.status === 400);

const negative = await call('POST', '/agency-promotions', {
  token: sales,
  body: {
    agencyId, title: 'Negative', promotionType: 'cash_bonus',
    startDate: plus(0), endDate: plus(30),
    offers: [{ offerType: 'cash_bonus', offerValue: -5, offerUnit: 'THB' }],
    projects: [{ projectId: projects.json[0].id, projectName: projects.json[0].name }],
  },
});
ok('มูลค่าติดลบ → 400', negative.status === 400);

console.log('\n5) สร้างโปรโมชัน (sales → ร่าง)');
const created = await call('POST', '/agency-promotions', {
  token: sales,
  body: {
    agencyId,
    title: 'Joint Venture As Vip Promotion',
    subtitle: 'Special Promotion Offer',
    promotionType: 'cash_bonus',
    startDate: plus(0), endDate: plus(107),
    offers: [
      { offerType: 'cash_bonus', offerValue: 100000, offerUnit: 'THB', currency: 'THB', description: 'Per transferred unit' },
      { offerType: 'additional_commission', offerValue: 1, offerUnit: '%' },
      { offerType: 'custom', offerUnit: 'text', description: 'Special incentive for selected units' },
    ],
    projects: projects.json.map((p) => ({ projectId: p.id, projectName: p.name }))
      .concat([{ projectId: null, projectName: 'Other Completed Projects of Global Top Group' }]),
  },
});
const promo = created.json;
ok('สร้างสำเร็จ', created.status === 201 || created.status === 200, JSON.stringify(created.json)?.slice(0, 200));
ok('เลขที่เอกสารรูปแบบ AGP-YYYY-NNNN', /^AGP-\d{4}-\d{4}$/.test(promo?.promotionNumber ?? ''), promo?.promotionNumber);
ok('สถานะเริ่มต้นเป็น draft', promo?.status === 'draft');
ok('ข้อเสนอ 3 รายการ', promo?.offers?.length === 3);
ok('โครงการถูกบันทึกครบ', (promo?.projects?.length ?? 0) === projects.json.length + 1);
ok('ข้อความข้อเสนอถูกประกอบให้', promo?.offers?.[0]?.displayText === 'THB 100,000 Cash Bonus', promo?.offers?.[0]?.displayText);
ok('เงื่อนไขมาตรฐานถูกเติมอัตโนมัติ', (promo?.terms ?? '').includes('valid'));
ok('เติมผู้ติดต่อจาก agency ให้', Boolean(promo?.contactPhone));

console.log('\n6) สิทธิ์');
const salesApprove = await call('POST', `/agency-promotions/${promo.id}/approve`, { token: sales, body: {} });
ok('sales อนุมัติเองไม่ได้ → 403', salesApprove.status === 403, `ได้ ${salesApprove.status}`);

console.log('\n7) workflow');
const submitted = await call('POST', `/agency-promotions/${promo.id}/submit`, { token: sales });
ok('ส่งขออนุมัติได้', submitted.json?.status === 'pending_approval', submitted.json?.status);
const approved = await call('POST', `/agency-promotions/${promo.id}/approve`, { token: manager, body: { note: 'Q4 campaign' } });
ok('manager อนุมัติแล้วสถานะเป็น active', approved.json?.status === 'active', approved.json?.status);
ok('บันทึกผู้อนุมัติ', Boolean(approved.json?.approvedById));

console.log('\n8) แก้ไข + audit log');
const edited = await call('PUT', `/agency-promotions/${promo.id}`, {
  token: manager,
  body: {
    agencyId, title: 'Joint Venture As Vip Promotion (2026)',
    subtitle: 'Special Promotion Offer', promotionType: 'cash_bonus',
    startDate: plus(0), endDate: plus(120),
    offers: promo.offers.map((o) => ({
      offerType: o.offerType, offerValue: o.offerValue ?? undefined,
      offerUnit: o.offerUnit, currency: o.currency, description: o.description ?? undefined,
    })),
    projects: promo.projects.map((p) => ({ projectId: p.projectId, projectName: p.projectName })),
  },
});
ok('แก้ไขได้', edited.status === 200, JSON.stringify(edited.json)?.slice(0, 150));
ok('แก้ไขแล้วผู้ติดต่อไม่ถูกล้าง', edited.json?.contactPhone === promo.contactPhone,
   `ก่อน ${promo.contactPhone} หลัง ${edited.json?.contactPhone}`);
const detail = await call('GET', `/agency-promotions/${promo.id}`, { token: manager });
const logs = detail.json?.auditLogs ?? [];
ok('มี audit log ครบทุกขั้น', ['created', 'submitted', 'approved', 'updated'].every((a) => logs.some((l) => l.action === a)),
   logs.map((l) => l.action).join(','));
ok('audit log บันทึกค่าก่อน→หลังของ endDate', logs.some((l) => l.fieldName === 'endDate' && l.oldValue && l.newValue));
ok('ไม่บันทึกการเปลี่ยนแปลงหลอกของ terms (ไม่ได้ส่งมาในคำขอ)', !logs.some((l) => l.fieldName === 'terms'),
   logs.filter((l) => l.fieldName === 'terms').map((l) => `${l.oldValue}→${l.newValue}`).join('|'));

console.log('\n9) รายการและสถิติ');
const list = await call('GET', '/agency-promotions?limit=10', { token: sales });
ok('รายการคืน total/rows', typeof list.json?.total === 'number' && Array.isArray(list.json?.rows));
const search = await call('GET', `/agency-promotions?search=${encodeURIComponent(tlj.name.slice(0, 4))}`, { token: sales });
ok('ค้นหาด้วยชื่อ agency ได้', (search.json?.rows ?? []).length >= 1);
const byProject = await call('GET', `/agency-promotions?projectId=${projects.json[0].id}`, { token: sales });
ok('กรองด้วยโครงการได้', (byProject.json?.rows ?? []).length >= 1);
const stats = await call('GET', '/agency-promotions/stats', { token: sales });
ok('สถิติมีใบที่ active', (stats.json?.active ?? 0) >= 1, JSON.stringify(stats.json));

console.log('\n10) ทำซ้ำ');
const dup = await call('POST', `/agency-promotions/${promo.id}/duplicate`, {
  token: manager,
  body: { agencyId: other.id, startDate: plus(200), endDate: plus(260) },
});
ok('ทำซ้ำได้และได้เลขใหม่', dup.json?.promotionNumber && dup.json.promotionNumber !== promo.promotionNumber, dup.json?.promotionNumber);
ok('ใบที่ทำซ้ำเป็นร่าง ไม่ติดการอนุมัติเดิม', dup.json?.status === 'draft' && !dup.json?.approvedById);
ok('คัดลอกข้อเสนอและโครงการมาครบ', dup.json?.offers?.length === 3 && dup.json?.projects?.length === promo.projects.length);
ok('สถานะของใบใหม่เป็นอนาคต', new Date(dup.json?.startDate) > today);

console.log('\n11) ประวัติในโปรไฟล์ Agency');
const byAgency = await call('GET', `/agencies/${agencyId}/promotions`, { token: sales });
ok('ดึงประวัติของเอเจนซี่ได้', (byAgency.json ?? []).length >= 1);

console.log('\n12) พิมพ์/ดาวน์โหลด ถูกบันทึก');
await call('POST', `/agency-promotions/${promo.id}/track/printed`, { token: manager });
await call('POST', `/agency-promotions/${promo.id}/track/pdf_downloaded`, { token: manager });
const detail2 = await call('GET', `/agency-promotions/${promo.id}`, { token: manager });
ok('audit log มี printed และ pdf_downloaded',
   ['printed', 'pdf_downloaded'].every((a) => (detail2.json?.auditLogs ?? []).some((l) => l.action === a)));

console.log('\n13) ยกเลิก');
const cancelled = await call('PATCH', `/agency-promotions/${dup.json.id}/cancel`, { token: manager, body: { reason: 'ทดสอบ' } });
ok('ยกเลิกได้', cancelled.json?.status === 'cancelled');
const editCancelled = await call('PUT', `/agency-promotions/${dup.json.id}`, {
  token: manager,
  body: {
    agencyId, title: 'Edit after cancel', promotionType: 'cash_bonus', startDate: plus(0), endDate: plus(5),
    offers: [{ offerType: 'cash_bonus', offerValue: 1, offerUnit: 'THB' }],
    projects: [{ projectId: projects.json[0].id, projectName: projects.json[0].name }],
  },
});
ok('ใบที่ยกเลิกแล้วแก้ไม่ได้ → 403', editCancelled.status === 403, `ได้ ${editCancelled.status}`);
ok('ไม่มี endpoint DELETE', (await call('DELETE', `/agency-promotions/${dup.json.id}`, { token: manager })).status === 404);

console.log(`\nสรุป: ผ่าน ${pass} / ล้มเหลว ${fail}`);
process.exit(fail ? 1 : 0);
