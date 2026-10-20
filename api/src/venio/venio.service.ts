import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  missingVenioConfig, venioAuthError, venioConfigError, venioConfigured,
} from './venio.rules';
import { planCustomerImport, planSummary } from './venio-import.rules';

// Venio CRM (GoFive) API — OAuth2 client credentials + Azure APIM subscription key
const TOKEN_URL = process.env.VENIO_TOKEN_URL || 'https://login.gofive.co.th/connect/token';
const API_BASE = process.env.VENIO_API_BASE || 'https://portal.veniocrm.com/api/V4';

interface VenioCustomer {
  customerId: number;
  customerCode: string;
  customerName: string;
  customerType?: string | null;
  pictureUrl?: string | null;
}

export interface NormalizedDeal {
  no: string;
  name: string;
  value: number;
  customerName: string;   // the Venio customer = the referring AGENCY
  customerCode: string;   // agency code (maps to Agency.code) — deal→agency linkage
  seller: string;         // assigned Venio user (sales rep)
  stage: string;
  expectedCloseDate: string | null;
  probability: number;
  notes: string;
  interest?: string | null;  // โครงการที่สนใจ (จาก Booking ที่ import)
  unit?: string | null;      // เลขห้อง/ยูนิต (จาก Booking ที่ import)
}

export interface NormalizedExpense {
  no: string;
  name: string;
  position: string;
  subject: string;
  transactionDate: string | null;
  description: string;
  total: number;
  status: string;
}

@Injectable()
export class VenioService {
  private logger = new Logger(VenioService.name);

  constructor(private prisma: PrismaService) {}

  private get subKey() {
    return process.env.VENIO_SUBSCRIPTION_KEY || '';
  }

  /** Whether the server has the three values Venio needs, for the status endpoint. */
  status() {
    const missing = missingVenioConfig(process.env);
    return { configured: !missing.length, missing, message: venioConfigError(missing) };
  }

  /**
   * Every Venio call passes through here, so this is the one place that has to be honest
   * about why Venio will not answer. It used to ask for a token with an empty client id and
   * let the raw failure become a 500 "Internal server error" on the page.
   */
  private async getToken(): Promise<string> {
    const missing = missingVenioConfig(process.env);
    if (missing.length) {
      this.logger.warn(`Venio not configured: ${missing.join(', ')} missing`);
      throw new ServiceUnavailableException(venioConfigError(missing));
    }
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Ocp-Apim-Subscription-Key': this.subKey,
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: process.env.VENIO_CLIENT_ID || '',
        client_secret: process.env.VENIO_CLIENT_SECRET || '',
      }),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      this.logger.error(`Venio token ${res.status}: ${body}`);
      throw new ServiceUnavailableException(venioAuthError(res.status, body));
    }
    const j = (await res.json()) as { access_token: string };
    return j.access_token;
  }

  // Auto-probe — ลองยิง candidate endpoint ของ conversation/activity เพื่อหา path จริง (docx 77)
  // คืน status + ตัวอย่าง response ของแต่ละ path ให้ดูว่าอันไหนใช้ได้
  async probeConversations() {
    const token = await this.getToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Ocp-Apim-Subscription-Key': this.subKey,
      'x-appname': 'venio',
      'Content-Type': 'application/json',
    };
    // candidate paths (เดาจาก pattern ของ Venio V4) — GET ก่อน; ถ้า 405 แปลว่า path มีแต่ต้องใช้ method อื่น
    const candidates = [
      'Activity', 'Activities', 'Activity/All', 'Conversation', 'Conversations',
      'Note', 'Notes', 'Timeline', 'CustomerActivity', 'CustomerActivities',
      'Customer/Activities', 'Deal/Activities', 'v2/Activity', 'v2/Activity/All',
      'Communication', 'Communications', 'ActivityLog', 'CallLog', 'Chat', 'Message', 'Messages',
    ];
    const results: { path: string; method: string; status: number; ok: boolean; sample?: string }[] = [];
    for (const path of candidates) {
      const url = `${API_BASE}/${path}`;
      for (const method of ['GET', 'POST'] as const) {
        try {
          const res = await fetch(url, {
            method,
            headers,
            ...(method === 'POST' ? { body: JSON.stringify({ skip: 0, take: 1, pagelength: 1 }) } : {}),
          });
          const status = res.status;
          // ข้าม 404/405 ที่ไม่มีความหมาย เว้นแต่ตอบ 2xx/400 (path มีจริง)
          if (status === 404) { results.push({ path, method, status, ok: false }); continue; }
          let sample: string | undefined;
          try { sample = (await res.text()).slice(0, 400); } catch { /* ignore */ }
          results.push({ path, method, status, ok: res.ok, sample });
        } catch (e) {
          results.push({ path, method, status: 0, ok: false, sample: String(e).slice(0, 120) });
        }
      }
    }
    // เรียงให้ path ที่ตอบ 2xx ขึ้นก่อน แล้วตามด้วยที่ไม่ใช่ 404
    const rank = (r: { status: number }) => (r.status >= 200 && r.status < 300 ? 0 : r.status === 404 || r.status === 0 ? 2 : 1);
    results.sort((a, b) => rank(a) - rank(b));
    return { apiBase: API_BASE, probed: results.length, hits: results.filter((r) => r.status && r.status !== 404), results };
  }

  // Deep probe — ยิง endpoint ที่เจอ (Conversations/Activity/All/Customer/Activities) ด้วย param จริง
  // เพื่อหา query shape ที่คืนข้อมูล (customerId / customerCode / date / pagination)
  async probeConversationsDeep() {
    const token = await this.getToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Ocp-Apim-Subscription-Key': this.subKey,
      'x-appname': 'venio',
      'Content-Type': 'application/json',
    };
    // หา customer ตัวอย่าง (id + code) มาใช้เป็น param
    let sampleId: number | null = null, sampleCode: string | null = null;
    try {
      const res = await fetch(`${API_BASE}/Customer?take=1&skip=0`, { headers });
      const j = (await res.json()) as { data?: { customers?: VenioCustomer[] } };
      const c = j?.data?.customers?.[0];
      if (c) { sampleId = c.customerId; sampleCode = c.customerCode; }
    } catch { /* ignore */ }

    const endpoints = ['Conversations', 'Activity/All', 'Customer/Activities'];
    const variants = (id: number | null, code: string | null): string[] => [
      id != null ? `customerId=${id}` : '',
      id != null ? `customerId=${id}&take=20&skip=0` : '',
      id != null ? `id=${id}&take=20&skip=0` : '',
      code ? `customerCode=${encodeURIComponent(code)}` : '',
      id != null ? `customerId=${id}&dateFrom=2015-01-01&dateTo=2027-12-31&take=20` : '',
      `take=20&skip=0`,
    ].filter(Boolean);

    const results: { path: string; query: string; status: number; totalRecords?: number; sample?: string }[] = [];
    for (const ep of endpoints) {
      for (const q of variants(sampleId, sampleCode)) {
        const url = `${API_BASE}/${ep}?${q}`;
        try {
          const res = await fetch(url, { headers });
          const status = res.status;
          let sample: string | undefined; let totalRecords: number | undefined;
          if (status !== 204) {
            const txt = await res.text();
            sample = txt.slice(0, 500);
            try { const j = JSON.parse(txt); totalRecords = j?.totalRecords ?? j?.data?.totalRecords; } catch { /* ignore */ }
          }
          results.push({ path: ep, query: q, status, totalRecords, sample });
        } catch (e) {
          results.push({ path: ep, query: q, status: 0, sample: String(e).slice(0, 120) });
        }
      }
    }
    const withData = results.filter((r) => (r.totalRecords ?? 0) > 0 || (r.status === 200 && r.sample && !/\[\]|"totalRecords":0/.test(r.sample)));
    return { sampleCustomer: { customerId: sampleId, customerCode: sampleCode }, withData, results };
  }

  // Scan — ยิง /Conversations ทีละ customer หลายราย เพื่อหาว่ามีใครมีแชตจริงไหม
  // (พิสูจน์ว่า endpoint ใช้ได้จริง ไม่ใช่ scope ปัญหา) + ลอง dealId ด้วย
  async probeConversationsScan(limit = 60) {
    const token = await this.getToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Ocp-Apim-Subscription-Key': this.subKey,
      'x-appname': 'venio',
      'Content-Type': 'application/json',
    };
    // ดึง customer หลายราย
    const custRes = await fetch(`${API_BASE}/Customer?take=${limit}&skip=0`, { headers });
    const custJson = (await custRes.json()) as { data?: { customers?: VenioCustomer[] } };
    const customers = custJson?.data?.customers ?? [];

    const nonEmpty: { customerId: number; customerCode: string; totalRecords: number; sample: string }[] = [];
    let scanned = 0;
    for (const c of customers) {
      scanned++;
      try {
        const res = await fetch(`${API_BASE}/Conversations?customerId=${c.customerId}`, { headers });
        if (res.status !== 200) continue;
        const txt = await res.text();
        let total = 0;
        try { const j = JSON.parse(txt); total = j?.totalRecords ?? j?.data?.totalRecords ?? 0; } catch { /* ignore */ }
        if (total > 0) nonEmpty.push({ customerId: c.customerId, customerCode: c.customerCode, totalRecords: total, sample: txt.slice(0, 600) });
        if (nonEmpty.length >= 5) break; // พอเจอ 5 รายก็หยุด
      } catch { /* ignore */ }
    }

    // ลอง dealId variants (conversation อาจผูกกับ deal ไม่ใช่ customer)
    const dealTries: { query: string; status: number; totalRecords?: number; sample?: string }[] = [];
    try {
      const deals = await this.fetchDeals().catch(() => [] as any[]);
      const d = Array.isArray(deals) ? deals[0] : null;
      const dealNo = d?.dealNo ?? d?.dealsName ?? null;
      for (const q of [dealNo ? `dealId=${encodeURIComponent(String(dealNo))}` : '', dealNo ? `dealNo=${encodeURIComponent(String(dealNo))}` : ''].filter(Boolean)) {
        const res = await fetch(`${API_BASE}/Conversations?${q}`, { headers });
        const txt = res.status === 204 ? '' : await res.text();
        let total: number | undefined; try { total = JSON.parse(txt)?.totalRecords; } catch { /* ignore */ }
        dealTries.push({ query: q, status: res.status, totalRecords: total, sample: txt.slice(0, 300) });
      }
    } catch { /* ignore */ }

    return { scanned, nonEmptyCount: nonEmpty.length, nonEmpty, dealTries };
  }

  // ดึงลูกค้าทั้งหมดจาก Venio (paginate ด้วย take/skip)
  async fetchAllCustomers(): Promise<VenioCustomer[]> {
    const token = await this.getToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Ocp-Apim-Subscription-Key': this.subKey,
    };
    const all: VenioCustomer[] = [];
    const pageSize = 100;
    let skip = 0;
    for (;;) {
      const res = await fetch(`${API_BASE}/Customer?take=${pageSize}&skip=${skip}`, { headers });
      if (!res.ok) throw new Error(`Venio /Customer ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const j = (await res.json()) as { data?: { customers?: VenioCustomer[] } };
      const batch = j?.data?.customers ?? [];
      all.push(...batch);
      if (batch.length < pageSize) break;
      skip += pageSize;
    }
    return all;
  }

  // ดึงรายการค่าใช้จ่าย (Expense) จาก Venio — normalize เป็นรูปแบบตารางของ agency-care
  // หมายเหตุ: endpoint นี้ scope ตาม CompanyId ใน token; client-credentials ปัจจุบันยังไม่มี
  // CompanyId → คืน 204 (scopeReady:false) จนกว่า Venio จะเปิดสิทธิ์ให้ integration
  async fetchExpenses(from?: string, to?: string) {
    const token = await this.getToken();
    const url = `${API_BASE}/v2/Expense/All/GroupExpensesWithTypeFilter?application=venio`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Ocp-Apim-Subscription-Key': this.subKey,
        'x-appname': 'venio',
        'Content-Type': 'application/json',
      },
      // typeFilter:4 = แท็บ "All"; ใช้ pagelength (ไม่ใช่ take); date null = ทั้งหมด
      body: JSON.stringify({
        statusId: null,
        skip: 0,
        pagelength: 1000,
        dateFrom: from ?? null,
        dateTo: to ?? null,
        companyIds: [],
        typeFilter: 4,
        statusIds: [],
      }),
    });
    if (res.status === 204) {
      return { scopeReady: false, expenses: [] as NormalizedExpense[] };
    }
    if (!res.ok) throw new Error(`Venio expenses ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    return { scopeReady: true, expenses: this.normalizeExpenses(j) };
  }

  // แปลงโครงสร้าง Venio (grouped/flat, field ไม่แน่นอน) → รูปแบบตารางมาตรฐาน แบบ best-effort
  private normalizeExpenses(j: any): NormalizedExpense[] {
    const items: any[] = [];
    const push = (arr: any) => Array.isArray(arr) && items.push(...arr);
    const root = j?.data ?? j;
    if (Array.isArray(root)) {
      for (const g of root) {
        if (g && (g.expenseNo || g.expenseId || g.no)) items.push(g);
        else push(g?.expense ?? g?.expenses ?? g?.items);
      }
    } else if (root && typeof root === 'object') {
      push(root.expenses ?? root.expense ?? root.items ?? root.list);
      push(root.groups?.flatMap?.((g: any) => g.expense ?? g.expenses ?? []));
    }
    const num = (v: any) => (v == null ? 0 : Number(v) || 0);
    // statusId → label (Venio expense statuses)
    const STATUS: Record<string, string> = {
      '300': 'Draft', '301': 'Pending', '302': 'Approved',
      '303': 'Paid', '304': 'Rejected', '305': 'Cancelled',
    };
    const statusLabel = (e: any) =>
      e.statusName ?? e.status ?? (e.statusId != null ? STATUS[String(e.statusId)] ?? `Status ${e.statusId}` : '');
    return items.map((e) => ({
      no: e.expenseNo ?? e.no ?? e.documentNo ?? e.code ?? '',
      name: e.staffName ?? e.staffNameEN ?? e.employeeName ?? e.userName ?? e.name ?? '',
      position: e.staffPosition ?? e.staffPositionEN ?? e.position ?? e.roleName ?? '',
      subject: e.subject ?? e.title ?? e.eventName ?? '',
      transactionDate: e.dateTransaction ?? e.transactionDate ?? e.dateCreated ?? e.date ?? null,
      description: e.remark ?? e.description ?? e.note ?? '',
      total: num(e.total ?? e.totalAmount ?? e.amount ?? e.grandTotal),
      status: statusLabel(e),
    }));
  }

  // ดึง Deals (Opportunity Management) จาก Venio → normalize
  async fetchDeals() {
    const token = await this.getToken();
    const boardId = Number(process.env.VENIO_DEAL_BOARD_ID || 658);
    const res = await fetch(`${API_BASE}/OM/DealTable`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Ocp-Apim-Subscription-Key': this.subKey,
        'x-appname': 'venio',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        skip: 0,
        take: 1000,
        id: 1,
        interest: [],
        labelIds: [],
        followUpStatus: [],
        probability: null,
        user: [],
        stage: [],
        viewType: 1,
        gridViewType: 1,
        orderBy: ['DealsIndex asc'],
        column: ['dealNo', 'dealsName', 'customerName', 'customerCode', 'dealsValue', 'dealStageName', 'statusName', 'assignToUser', 'expectedCloseDate', 'probability'],
        isSelectAllCustomers: true,
        boardId,
      }),
    });
    if (res.status === 204) return { scopeReady: false, deals: [] as NormalizedDeal[] };
    if (!res.ok) throw new Error(`Venio deals ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    const deals = this.normalizeDeals(j);
    await this.enrichWithBooking(deals); // เติม Interested(โครงการ) + Unit จาก Booking ที่ import ไว้
    return { scopeReady: true, deals };
  }

  // join Booking ตาม venioDealNo → เติมโครงการที่สนใจ + เลขห้อง (มีเฉพาะดีลที่ import เข้ามาแล้ว)
  private async enrichWithBooking(deals: NormalizedDeal[]) {
    const nos = [...new Set(deals.map((d) => d.no).filter(Boolean))];
    if (!nos.length) return;
    const bookings = await this.prisma.booking.findMany({
      where: { venioDealNo: { in: nos } },
      select: { venioDealNo: true, projectName: true, interestedProjects: true, unit: true },
    }).catch(() => [] as any[]);
    const map = new Map(bookings.map((b) => [b.venioDealNo, b]));
    for (const d of deals) {
      const b = map.get(d.no);
      d.interest = b ? (b.projectName || (b.interestedProjects ?? [])[0] || null) : null;
      d.unit = b?.unit ?? null;
    }
  }

  // debug — คืน raw sample ของ deal 2 รายการ (ดูโครงสร้าง assignToUser)
  async fetchDealsRawSample() {
    const token = await this.getToken();
    const boardId = Number(process.env.VENIO_DEAL_BOARD_ID || 658);
    const res = await fetch(`${API_BASE}/OM/DealTable`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Ocp-Apim-Subscription-Key': this.subKey, 'x-appname': 'venio', 'Content-Type': 'application/json' },
      body: JSON.stringify({ skip: 0, take: 2, id: 1, interest: [], labelIds: [], followUpStatus: [], probability: null, user: [], stage: [], viewType: 1, gridViewType: 1, orderBy: ['DealsIndex asc'], column: ['dealNo', 'dealsName', 'customerName', 'customerCode', 'dealsValue', 'dealStageName', 'statusName', 'assignToUser', 'expectedCloseDate', 'probability'], isSelectAllCustomers: true, boardId }),
    });
    if (!res.ok) return { status: res.status, body: (await res.text()).slice(0, 300) };
    const j: any = await res.json();
    const groups: any[] = Array.isArray(j) ? j : (j?.data ?? []);
    const g = groups[0] ?? {};
    return {
      topLevelKeys: Object.keys(g),
      assignToUser: g.assignToUser,
      assignToUserType: Array.isArray(g.assignToUser) ? 'array' : typeof g.assignToUser,
      nestedDealKeys: Object.keys((g?.dealInterests ?? [])[0]?.deal ?? {}),
      nestedAssignToUser: (g?.dealInterests ?? [])[0]?.deal?.assignToUser,
    };
  }

  // Import deals → DB (upsert by dealNo, resolve agencyId by code)
  async importDeals() {
    if (!venioConfigured(process.env)) {
      throw new ServiceUnavailableException(venioConfigError(missingVenioConfig(process.env)));
    }
    const { scopeReady, deals } = await this.fetchDeals();
    if (!scopeReady) throw new Error('Venio scope not ready (204) — check API permissions');
    this.logger.log(`Venio: importing ${deals.length} deals…`);

    // map agency code → id
    const codes = [...new Set(deals.map((d) => (d.customerCode || '').trim()).filter(Boolean))];
    const agencies = codes.length
      ? await this.prisma.agency.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } })
      : [];
    const codeToId = new Map(agencies.map((a) => [a.code, a.id]));

    let upserted = 0, linked = 0, skipped = 0;
    for (const d of deals) {
      const dealNo = (d.no || '').trim();
      if (!dealNo) { skipped++; continue; }
      const code = (d.customerCode || '').trim() || null;
      const agencyId = code ? codeToId.get(code) ?? null : null;
      if (agencyId) linked++;
      try {
        const data = {
          name: d.name || null, value: d.value || 0,
          agencyCode: code, agencyId, agencyName: d.customerName || null,
          seller: d.seller || null, stage: d.stage || null,
          expectedCloseDate: d.expectedCloseDate ? new Date(d.expectedCloseDate) : null,
          probability: d.probability || 0, notes: d.notes || null, syncedAt: new Date(),
        };
        await this.prisma.venioDeal.upsert({ where: { dealNo }, create: { dealNo, ...data }, update: data });
        upserted++;
      } catch (e) {
        this.logger.warn(`Venio deal upsert failed ${dealNo}: ${String(e).slice(0, 120)}`);
        skipped++;
      }
    }
    return { total: deals.length, upserted, linkedToAgency: linked, skipped };
  }

  // list deals จาก DB (ค้นย้อนหลัง)
  async listStoredDeals(q: { search?: string; stage?: string; agencyId?: string; limit?: string }) {
    const where: any = {};
    if (q.stage) where.stage = q.stage;
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.search) where.OR = [
      { dealNo: { contains: q.search, mode: 'insensitive' } },
      { name: { contains: q.search, mode: 'insensitive' } },
      { agencyName: { contains: q.search, mode: 'insensitive' } },
      { seller: { contains: q.search, mode: 'insensitive' } },
    ];
    const take = Math.min(parseInt(q.limit || '500') || 500, 2000);
    return this.prisma.venioDeal.findMany({ where, orderBy: { value: 'desc' }, take });
  }

  // Aggregate Venio deal value/count per agency code (deal.customer.customerCode → Agency.code).
  // Resilient: returns an empty map if Venio is unreachable so callers never fail.
  async dealAggByAgencyCode(): Promise<Map<string, { value: number; count: number }>> {
    const m = new Map<string, { value: number; count: number }>();
    try {
      const { deals } = await this.fetchDeals();
      for (const d of deals) {
        const code = (d.customerCode || '').trim();
        if (!code) continue;
        const cur = m.get(code) ?? { value: 0, count: 0 };
        cur.value += d.value || 0;
        cur.count += 1;
        m.set(code, cur);
      }
    } catch (e) {
      this.logger.warn(`dealAggByAgencyCode: Venio unavailable — ${(e as Error).message}`);
    }
    return m;
  }

  private normalizeDeals(j: any): NormalizedDeal[] {
    const groups: any[] = Array.isArray(j) ? j : (j?.data ?? []);
    const byId = new Map<number, NormalizedDeal>();
    const num = (v: any) => (v == null ? 0 : Number(v) || 0);
    // Each GROUP is a deal. customerName / dealStageName / customerCode live at the
    // group level; the nested dealInterests[].deal.customer / .dealStage carry them too.
    for (const g of groups) {
      const id = g?.dealsId ?? g?.dealId ?? 0;
      if (!id || byId.has(id)) continue;
      const nested = (g?.dealInterests ?? [])[0]?.deal ?? {};
      const cust = nested?.customer ?? {};
      const stageObj = nested?.dealStage ?? {};
      const pickName = (u: any): string => {
        if (!u) return '';
        if (typeof u === 'string') return u;
        return u.fullname || u.fullName || u.name || u.displayName || u.userDisplayName || u.userName
          || u.empName || u.employeeName || u.assignToUserName
          || [u.firstName, u.lastName].filter(Boolean).join(' ') || '';
      };
      const extractSeller = (v: any): string => {
        if (Array.isArray(v)) return v.map(pickName).filter(Boolean).join(', ');
        return pickName(v);
      };
      const seller = extractSeller(g.assignToUser)
        || extractSeller(nested.assignToUser)
        || extractSeller(g.assignToUserName)
        || extractSeller(g.ownerName ?? g.salePersonName ?? g.salesPersonName);
      byId.set(id, {
        no: g.dealNo ?? nested.dealNo ?? '',
        name: g.dealsName ?? nested.dealsName ?? '',
        value: num(g.dealsValue ?? nested.dealsValue),
        // the Venio "customer" of a deal = the referring AGENCY
        customerName: g.customerName || cust.customerName || '',
        customerCode: g.customerCode || cust.customerCode || '',
        seller,
        stage: g.dealStageName || g.statusName || stageObj.stageName || '',
        expectedCloseDate: g.expectedCloseDate ?? nested.expectedCloseDate ?? null,
        probability: num(g.probability ?? g.aiProbability ?? nested.probability),
        notes: g.followUpNotes ?? nested.followUpNotes ?? '',
      });
    }
    return [...byId.values()];
  }

  /**
   * Import Venio customers as agencies.
   *
   * It fills in what is empty and never writes over what a person put there. The version this
   * replaced stamped `remark` with `venioId:...` on every agency whose code matched, which on
   * production would have destroyed 191 hand-written notes and reset 91 real `source` values.
   * Venio's id goes in `venioCode`, the column that exists for it.
   *
   * `dryRun` returns the same plan without writing anything.
   */
  async importCustomers(dryRun = false) {
    if (!venioConfigured(process.env)) {
      throw new ServiceUnavailableException(venioConfigError(missingVenioConfig(process.env)));
    }
    const customers = await this.fetchAllCustomers();
    const agencies = await this.prisma.agency.findMany({
      select: { id: true, code: true, name: true, venioCode: true, source: true, remark: true },
    });
    const plan = planCustomerImport(customers, agencies);
    const summary = planSummary(plan);

    if (dryRun) {
      this.logger.log(`Venio customer import (dry run) — ${JSON.stringify(summary)}`);
      return { dryRun: true, ...summary, plan };
    }

    let created = 0, linked = 0, failed = 0;
    for (const row of plan.create) {
      try {
        await this.prisma.agency.create({
          data: {
            code: row.venioCode, name: row.venioName,
            source: 'venio', venioCode: row.venioCode,
          },
        });
        created++;
      } catch (e) {
        this.logger.warn(`Venio create failed for ${row.venioCode}: ${String(e).slice(0, 120)}`);
        failed++;
      }
    }
    for (const row of plan.link) {
      try {
        // the one field this import writes on an agency that already exists
        await this.prisma.agency.update({
          where: { id: row.agencyId }, data: { venioCode: row.venioCode },
        });
        linked++;
      } catch (e) {
        this.logger.warn(`Venio link failed for ${row.venioCode}: ${String(e).slice(0, 120)}`);
        failed++;
      }
    }

    const totalAgencies = await this.prisma.agency.count();
    this.logger.log(
      `Venio customer import — created ${created}, linked ${linked}, `
      + `already linked ${summary.alreadyLinked}, skipped ${summary.skipped}, failed ${failed}`,
    );
    return { dryRun: false, ...summary, created, linked, failed, totalAgencies };
  }
}
