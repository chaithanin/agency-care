import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuditService } from '../audit/audit.service';
import { WorkVisibilityService } from '../common/work-visibility';
import { CustomerSightService, agencySightWhere } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
import { haversineMeters, nameSimilarity, statusFromDistance } from './geocode.util';

export interface GeocodeCandidate {
  latitude: number;
  longitude: number;
  formattedAddress: string;
  placeId: string;
  placeName: string;
  query: string;
  confidence: number;
  nameSimilarity: number;
  distanceMeters: number | null;
  googleMapUrl: string;
}

@Injectable()
export class AgencyLocationService {
  private readonly logger = new Logger(AgencyLocationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
  ) {}

  /** Built here rather than injected, so a test that constructs this service by hand still can. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * The agencies whose address and pin this person may see (owner, 2026-12-10): a manager every
   * agency, anybody else their own - assigned to them, on a deal of theirs, or their team's if they
   * lead it. `null` = no limit. Goes into an `AND`, so a search's `OR` cannot replace it.
   */
  private async scopeFor(user?: RequestUser): Promise<Record<string, unknown> | null> {
    if (!user) return null; // internal callers
    return agencySightWhere(await this.sight.sightFor(user)) as Record<string, unknown> | null;
  }

  private get mapsKey(): string {
    return this.config.get<string>('GOOGLE_MAPS_API_KEY') ?? '';
  }

  private mapUrl(lat: number, lng: number): string {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }

  private lastGeoDebug = '';
  get geoDebug(): string { return this.lastGeoDebug; }

  // ── ค้นพิกัด: Places Text Search ก่อน, ถ้า key ไม่รองรับ → fallback Geocoding ──
  async geocodeAgency(agency: {
    name: string; province?: string | null; zone?: string | null; address?: string | null;
    latitude?: number | null; longitude?: number | null;
  }): Promise<GeocodeCandidate | null> {
    if (!this.mapsKey) throw new BadRequestException('GOOGLE_MAPS_API_KEY is not set');
    const name = (agency.name || '').trim();
    if (!name) { this.lastGeoDebug = 'empty-name'; return null; }

    const queries = [
      agency.zone ? `${name} ${agency.zone}` : null,
      agency.zone && agency.province ? `${name} ${agency.zone} ${agency.province}` : null,
      agency.province ? `${name} ${agency.province}` : null,
      agency.address ? `${name} ${agency.address}` : null,
      `${name} Thailand`,
      name,
    ].filter(Boolean) as string[];

    const build = (lat: number, lng: number, addr: string, placeId: string, placeName: string, q: string): GeocodeCandidate => {
      const sim = nameSimilarity(name, placeName);
      const provinceMatch = !!agency.province && (addr || '').toLowerCase().includes(agency.province.toLowerCase());
      const confidence = Math.max(0, Math.min(100, 50 + Math.round(sim * 40) + (provinceMatch ? 10 : 0)));
      const distanceMeters = agency.latitude != null && agency.longitude != null
        ? haversineMeters(agency.latitude, agency.longitude, lat, lng) : null;
      return { latitude: lat, longitude: lng, formattedAddress: addr, placeId, placeName, query: q, confidence, nameSimilarity: Math.round(sim * 100), distanceMeters, googleMapUrl: this.mapUrl(lat, lng) };
    };

    // 1) Places Text Search
    let placesDenied = false;
    for (const q of queries) {
      const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(q)}&region=th&language=en&key=${this.mapsKey}`;
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = (await res.json()) as { status: string; error_message?: string; results?: Array<{ name: string; formatted_address: string; place_id: string; geometry: { location: { lat: number; lng: number } } }> };
        if (data.status === 'REQUEST_DENIED') { placesDenied = true; this.lastGeoDebug = `places-denied:${data.error_message ?? ''}`.slice(0, 120); break; }
        const r = data.results?.[0];
        if (r) { this.lastGeoDebug = 'places-ok'; return build(r.geometry.location.lat, r.geometry.location.lng, r.formatted_address, r.place_id, r.name, q); }
      } catch (e) { this.logger.warn(`places "${q}": ${String(e).slice(0, 80)}`); }
    }

    // 2) Fallback: Geocoding API (key รองรับแน่ เพราะ geocodeMissing ใช้อยู่)
    for (const q of queries) {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&region=th&language=en&key=${this.mapsKey}`;
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = (await res.json()) as { status: string; error_message?: string; results?: Array<{ formatted_address: string; place_id: string; geometry: { location: { lat: number; lng: number }; location_type?: string } }> };
        if (data.status === 'REQUEST_DENIED') { this.lastGeoDebug = `geocode-denied:${data.error_message ?? ''}`.slice(0, 120); return null; }
        const r = data.results?.[0];
        // ข้ามผลกว้างเกิน (APPROXIMATE) เพื่อลด false positive
        if (r && r.geometry.location_type !== 'APPROXIMATE') {
          this.lastGeoDebug = placesDenied ? 'geocode-fallback-ok' : 'geocode-ok';
          return build(r.geometry.location.lat, r.geometry.location.lng, r.formatted_address, r.place_id, r.formatted_address, q);
        }
      } catch (e) { this.logger.warn(`geocode "${q}": ${String(e).slice(0, 80)}`); }
    }
    if (!this.lastGeoDebug || this.lastGeoDebug === 'places-ok') this.lastGeoDebug = placesDenied ? 'places-denied-no-geocode' : 'no-results';
    return null;
  }

  // ── List (server-side pagination + filters) ─────────────────────────────────
  async list(q: {
    page?: string; pageSize?: string; search?: string; province?: string; zone?: string;
    status?: string; filter?: string;
  }, user?: RequestUser) {
    const page = Math.max(1, parseInt(q.page || '1') || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(q.pageSize || '50') || 50));
    const where: any = {};
    if (q.search) {
      where.OR = [
        { name: { contains: q.search, mode: 'insensitive' } },
        { code: { contains: q.search, mode: 'insensitive' } },
      ];
    }
    if (q.province) where.province = q.province;
    if (q.zone) where.zone = q.zone;
    if (q.status) where.verificationStatus = q.status;
    if (q.filter === 'missing') where.OR = [{ latitude: null }, { longitude: null }];
    if (q.filter === 'verified') where.verificationStatus = { in: ['verified', 'updated'] };
    if (q.filter === 'not_verified') where.verificationStatus = { in: ['not_verified', null] as any };
    const scoped = await this.scopeFor(user);
    if (scoped) where.AND = [scoped];

    // duplicate filter: หา coordinate ที่ซ้ำก่อน แล้วกรอง
    let dupKeySet: Set<string> | null = null;
    if (q.filter === 'duplicate') {
      dupKeySet = await this.duplicateKeySet();
    }

    const [total, rowsRaw] = await Promise.all([
      this.prisma.agency.count({ where }),
      this.prisma.agency.findMany({
        where,
        orderBy: [{ verificationStatus: 'asc' }, { name: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true, code: true, name: true, province: true, zone: true, address: true,
          latitude: true, longitude: true, locationLink: true, geocodeSource: true,
          verificationStatus: true, lastVerifiedAt: true, verifiedById: true, verificationRemark: true,
        },
      }),
    ]);

    let rows = rowsRaw;
    if (dupKeySet) {
      rows = rows.filter((r) => r.latitude != null && r.longitude != null && dupKeySet!.has(this.coordKey(r.latitude, r.longitude)));
    }

    // resolve verifier names
    const verifierIds = [...new Set(rows.map((r) => r.verifiedById).filter(Boolean) as string[])];
    const verifiers = verifierIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: verifierIds } }, select: { id: true, name: true } })
      : [];
    const vMap = new Map(verifiers.map((v) => [v.id, v.name]));
    const dupAll = await this.duplicateKeySet();

    return {
      total: dupKeySet ? rows.length : total,
      page, pageSize,
      items: rows.map((r) => ({
        ...r,
        verifiedByName: r.verifiedById ? vMap.get(r.verifiedById) ?? null : null,
        isDuplicate: r.latitude != null && r.longitude != null && dupAll.has(this.coordKey(r.latitude, r.longitude)),
        googleMapUrl: r.latitude != null && r.longitude != null ? this.mapUrl(r.latitude, r.longitude) : null,
      })),
    };
  }

  private coordKey(lat: number, lng: number): string {
    return `${lat.toFixed(6)},${lng.toFixed(6)}`;
  }

  private async duplicateKeySet(): Promise<Set<string>> {
    const rows = await this.prisma.$queryRawUnsafe<Array<{ latitude: number; longitude: number; c: bigint }>>(
      `SELECT latitude, longitude, COUNT(*)::bigint AS c FROM "agencies"
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL
       GROUP BY latitude, longitude HAVING COUNT(*) > 1`,
    );
    return new Set(rows.map((r) => this.coordKey(r.latitude, r.longitude)));
  }

  // ── Duplicate clusters ──────────────────────────────────────────────────────
  // A non-manager sees the clusters that hold one of their own agencies, and only their own agencies
  // in them; `count` stays the cluster's real size - a number, with no other agency named (2026-12-10).
  async duplicates(user?: RequestUser) {
    const scoped = await this.scopeFor(user);
    const groups = await this.prisma.$queryRawUnsafe<Array<{ latitude: number; longitude: number; c: bigint }>>(
      `SELECT latitude, longitude, COUNT(*)::bigint AS c FROM "agencies"
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL
       GROUP BY latitude, longitude HAVING COUNT(*) > 1 ORDER BY COUNT(*) DESC LIMIT 200`,
    );
    const out = [];
    for (const g of groups) {
      const at = { latitude: g.latitude, longitude: g.longitude };
      const agencies = await this.prisma.agency.findMany({
        where: scoped ? { AND: [at, scoped] } : at,
        select: { id: true, code: true, name: true, province: true, zone: true },
        take: 1000,
      });
      if (scoped && !agencies.length) continue;
      out.push({
        latitude: g.latitude, longitude: g.longitude, count: Number(g.c),
        googleMapUrl: this.mapUrl(g.latitude, g.longitude), agencies,
      });
    }
    return out;
  }

  /**
   * "แก้ตัวไหนก่อน" — agency ที่พิกัดน่าสงสัย เรียงตามงานจริงที่เกิดขึ้น
   *
   * verify ทั้ง 1,500 รายไม่ไหวและไม่คุ้ม จึงจัดลำดับจาก agency ที่ทีมเยี่ยมจริง
   * หลักฐานที่ใช้:
   *  - shared_coordinate : ใช้พิกัดร่วมกับรายอื่น = geocoder คืนจุดกลางเมือง ไม่ใช่ที่อยู่จริง
   *  - checkin_far       : เช็คอินจริงห่างจากพิกัดที่บันทึกไว้มาก (คนไปถึงหน้างานแล้ว → พิกัดผิด ไม่ใช่คนผิด)
   *  - auto_geocoded     : พิกัดมาจาก google/venio ยังไม่มีใครยืนยัน
   */
  async suspicious(limit = 100, user?: RequestUser) {
    const scoped = await this.scopeFor(user);
    const clusters = await this.prisma.$queryRawUnsafe<Array<{ latitude: number; longitude: number; c: bigint }>>(
      `SELECT latitude, longitude, COUNT(*)::bigint AS c FROM "agencies"
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL
       GROUP BY latitude, longitude HAVING COUNT(*) > 1`,
    );
    const clusterSize = new Map(clusters.map((c) => [this.coordKey(c.latitude, c.longitude), Number(c.c)]));

    // เอาเฉพาะ agency ที่มีงานจริง — ที่ไม่เคยแตะ ไม่ต้องรีบ verify
    const plans = await this.prisma.visitPlan.findMany({
      select: {
        agencyId: true, planDate: true,
        checkin: { select: { distanceMeters: true, withinRadius: true } },
      },
      take: 5000,
    }).catch(() => [] as any[]);

    const activity = new Map<string, { visits: number; distances: number[]; lastVisit: Date | null }>();
    for (const p of plans as any[]) {
      if (!p.agencyId) continue;
      const a = activity.get(p.agencyId) ?? { visits: 0, distances: [], lastVisit: null };
      a.visits++;
      if (p.checkin?.distanceMeters != null) a.distances.push(p.checkin.distanceMeters);
      if (!a.lastVisit || new Date(p.planDate) > a.lastVisit) a.lastVisit = new Date(p.planDate);
      activity.set(p.agencyId, a);
    }
    if (!activity.size) return { summary: this.emptySummary(clusterSize), rows: [] };

    // the caller's own agencies only (2026-12-10); the summary above is counts, not agencies
    const ids = { id: { in: [...activity.keys()] } };
    const agencies = await this.prisma.agency.findMany({
      where: scoped ? { AND: [ids, scoped] } : ids,
      select: {
        id: true, code: true, name: true, province: true, zone: true, address: true,
        latitude: true, longitude: true, geocodeSource: true, verificationStatus: true,
      },
    });

    const rows = agencies.map((a) => {
      const act = activity.get(a.id)!;
      const key = a.latitude != null && a.longitude != null ? this.coordKey(a.latitude, a.longitude) : null;
      const shared = key ? (clusterSize.get(key) ?? 0) : 0;
      const dists = act.distances.slice().sort((x, y) => x - y);
      const median = dists.length ? dists[Math.floor(dists.length / 2)] : null;

      const reasons: string[] = [];
      if (shared > 1) reasons.push('shared_coordinate');
      if (median != null && median > 300) reasons.push('checkin_far');
      if (a.latitude == null) reasons.push('no_coordinate');
      else if (a.geocodeSource && a.geocodeSource !== 'manual') reasons.push('auto_geocoded');

      // เยี่ยมบ่อย + พิกัดยิ่งพัง = ยิ่งต้องแก้ก่อน
      const severity = (shared > 1 ? Math.min(3, Math.log10(shared) + 1) : 0)
        + (median != null && median > 300 ? 2 : 0)
        + (a.latitude == null ? 3 : 0);
      return {
        ...a,
        googleMapUrl: a.latitude != null && a.longitude != null ? this.mapUrl(a.latitude, a.longitude) : null,
        reasons,
        sharedWith: shared > 1 ? shared : 0,
        visits: act.visits,
        checkins: dists.length,
        medianDistanceMeters: median,
        maxDistanceMeters: dists.length ? dists[dists.length - 1] : null,
        lastVisit: act.lastVisit,
        score: Math.round(severity * act.visits * 10) / 10,
      };
    })
      .filter((r) => r.reasons.length && r.verificationStatus !== 'verified')
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return { summary: this.emptySummary(clusterSize, rows.length), rows };
  }

  private emptySummary(clusterSize: Map<string, number>, suspicious = 0) {
    let agenciesOnSharedCoords = 0;
    let biggestCluster = 0;
    for (const n of clusterSize.values()) {
      agenciesOnSharedCoords += n;
      if (n > biggestCluster) biggestCluster = n;
    }
    return { sharedCoordPoints: clusterSize.size, agenciesOnSharedCoords, biggestCluster, suspicious };
  }

  // ── Verify (เสนอพิกัดใหม่ — ไม่บันทึก) ───────────────────────────────────────
  async verify(id: string, userId: string) {
    const agency = await this.getAgency(id);
    const candidate = await this.geocodeAgency(agency);
    void this.audit.log(userId, 'update', 'agency_location', id, { action: 'verify', found: !!candidate });
    return {
      agency: this.pickAgency(agency),
      candidate,
      suggestedStatus: candidate ? statusFromDistance(candidate.distanceMeters) : 'not_found',
      debug: this.geoDebug,
    };
  }

  // ── Accept (บันทึกพิกัดใหม่) ─────────────────────────────────────────────────
  async accept(id: string, dto: { latitude: number; longitude: number; googleMapUrl?: string; formattedAddress?: string }, userId: string) {
    if (dto.latitude == null || dto.longitude == null) throw new BadRequestException('latitude/longitude are required');
    const agency = await this.getAgency(id);
    const distance = agency.latitude != null && agency.longitude != null
      ? haversineMeters(agency.latitude, agency.longitude, dto.latitude, dto.longitude) : null;
    await this.writeHistory(id, 'accept', agency, dto.latitude, dto.longitude, distance, 'updated', dto.formattedAddress, userId);
    const updated = await this.prisma.agency.update({
      where: { id },
      data: {
        latitude: dto.latitude, longitude: dto.longitude,
        locationLink: dto.googleMapUrl ?? this.mapUrl(dto.latitude, dto.longitude),
        geocodeSource: 'manual',
        verificationStatus: 'updated', lastVerifiedAt: new Date(), verifiedById: userId,
        verificationRemark: dto.formattedAddress ?? undefined,
      },
    });
    this.realtime.emitChange('matrix', { agencyId: id });
    void this.audit.log(userId, 'update', 'agency', id, { action: 'location_accept', latitude: dto.latitude, longitude: dto.longitude, distanceMeters: distance });
    return updated;
  }

  // ── Reject (เก็บพิกัดเดิม + ทำเครื่องหมายตรวจแล้ว) ──────────────────────────
  async reject(id: string, dto: { remark?: string }, userId: string) {
    const agency = await this.getAgency(id);
    await this.writeHistory(id, 'reject', agency, agency.latitude, agency.longitude, 0, 'verified', dto.remark, userId);
    const updated = await this.prisma.agency.update({
      where: { id },
      data: { verificationStatus: 'verified', lastVerifiedAt: new Date(), verifiedById: userId, verificationRemark: dto.remark ?? undefined },
    });
    void this.audit.log(userId, 'update', 'agency', id, { action: 'location_reject', remark: dto.remark });
    return updated;
  }

  // ── Update manual (ลากหมุด / กรอกเอง) ───────────────────────────────────────
  async updateManual(id: string, dto: { latitude: number; longitude: number; remark?: string }, userId: string) {
    if (dto.latitude == null || dto.longitude == null) throw new BadRequestException('latitude/longitude are required');
    const agency = await this.getAgency(id);
    const distance = agency.latitude != null && agency.longitude != null
      ? haversineMeters(agency.latitude, agency.longitude, dto.latitude, dto.longitude) : null;
    await this.writeHistory(id, 'update', agency, dto.latitude, dto.longitude, distance, 'updated', dto.remark, userId);
    const updated = await this.prisma.agency.update({
      where: { id },
      data: {
        latitude: dto.latitude, longitude: dto.longitude, geocodeSource: 'manual',
        locationLink: this.mapUrl(dto.latitude, dto.longitude),
        verificationStatus: 'updated', lastVerifiedAt: new Date(), verifiedById: userId,
        verificationRemark: dto.remark ?? undefined,
      },
    });
    this.realtime.emitChange('matrix', { agencyId: id });
    void this.audit.log(userId, 'update', 'agency', id, { action: 'location_update', latitude: dto.latitude, longitude: dto.longitude });
    return updated;
  }

  // ── Bulk verify (auto-accept ถ้า <30m) ──────────────────────────────────────
  async bulkVerify(ids: string[], userId: string) {
    if (!Array.isArray(ids) || !ids.length) throw new BadRequestException('Select at least 1 agency');
    const capped = ids.slice(0, 100);
    const results: Array<{ id: string; status: string; distanceMeters: number | null; confidence?: number }> = [];
    let verified = 0, needReview = 0, incorrect = 0, notFound = 0;
    for (const id of capped) {
      try {
        const agency = await this.getAgency(id);
        const candidate = await this.geocodeAgency(agency);
        if (!candidate) {
          await this.prisma.agency.update({ where: { id }, data: { verificationStatus: 'not_found', lastVerifiedAt: new Date(), verifiedById: userId } });
          notFound++; results.push({ id, status: 'not_found', distanceMeters: null });
          continue;
        }
        const status = statusFromDistance(candidate.distanceMeters);
        // auto-accept เฉพาะกรณีมั่นใจ (ระยะ < 30m)
        if (status === 'verified' && candidate.distanceMeters != null && candidate.distanceMeters < 30) {
          await this.writeHistory(id, 'bulk_verify', agency, candidate.latitude, candidate.longitude, candidate.distanceMeters, 'verified', 'auto <30m', userId);
          await this.prisma.agency.update({ where: { id }, data: { verificationStatus: 'verified', lastVerifiedAt: new Date(), verifiedById: userId } });
          verified++;
        } else if (status === 'need_review') { needReview++; } else { incorrect++; }
        if (status !== 'verified') {
          await this.prisma.agency.update({ where: { id }, data: { verificationStatus: status, lastVerifiedAt: new Date(), verifiedById: userId } });
        }
        results.push({ id, status, distanceMeters: candidate.distanceMeters, confidence: candidate.confidence });
      } catch (e) {
        results.push({ id, status: 'error', distanceMeters: null });
      }
    }
    void this.audit.log(userId, 'update', 'agency_location', undefined, { action: 'bulk_verify', total: capped.length, verified, needReview, incorrect, notFound });
    return { total: capped.length, verified, needReview, incorrect, notFound, results };
  }

  // ── History ─────────────────────────────────────────────────────────────────
  async history(agencyId: string, user?: RequestUser) {
    if (user) await this.sight.assertAgency(user, agencyId); // whoever may open the agency (2026-12-10)
    const rows = await this.prisma.agencyLocationHistory.findMany({
      where: { agencyId }, orderBy: { createdAt: 'desc' }, take: 200,
    });
    const uids = [...new Set(rows.map((r) => r.updatedById).filter(Boolean) as string[])];
    const users = uids.length ? await this.prisma.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } }) : [];
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ ...r, updatedByName: r.updatedById ? uMap.get(r.updatedById) ?? null : null }));
  }

  // ── Export CSV ──────────────────────────────────────────────────────────────
  async exportCsv(q: { status?: string; province?: string; zone?: string; filter?: string }) {
    const where: any = {};
    if (q.status) where.verificationStatus = q.status;
    if (q.province) where.province = q.province;
    if (q.zone) where.zone = q.zone;
    const rows = await this.prisma.agency.findMany({
      where, orderBy: { name: 'asc' }, take: 5000,
      select: { code: true, name: true, province: true, zone: true, latitude: true, longitude: true, verificationStatus: true, lastVerifiedAt: true, verificationRemark: true },
    });
    const esc = (v: any) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const header = ['code', 'name', 'province', 'zone', 'latitude', 'longitude', 'status', 'lastVerified', 'remark'];
    const lines = rows.map((r) => [r.code, r.name, r.province, r.zone, r.latitude, r.longitude, r.verificationStatus, r.lastVerifiedAt?.toISOString().slice(0, 10), r.verificationRemark].map(esc).join(','));
    return '﻿' + header.join(',') + '\n' + lines.join('\n');
  }

  // ── helpers ─────────────────────────────────────────────────────────────────
  private async getAgency(id: string) {
    const a = await this.prisma.agency.findUnique({
      where: { id },
      select: { id: true, code: true, name: true, province: true, zone: true, address: true, latitude: true, longitude: true, verificationStatus: true },
    });
    if (!a) throw new NotFoundException('Agency not found');
    return a;
  }

  private pickAgency(a: any) {
    return {
      id: a.id, code: a.code, name: a.name, province: a.province, zone: a.zone,
      latitude: a.latitude, longitude: a.longitude,
      googleMapUrl: a.latitude != null && a.longitude != null ? this.mapUrl(a.latitude, a.longitude) : null,
    };
  }

  private async writeHistory(agencyId: string, action: string, old: any, newLat: number | null, newLng: number | null, distance: number | null, status: string, reason: string | undefined, userId: string) {
    await this.prisma.agencyLocationHistory.create({
      data: {
        agencyId, action,
        oldLatitude: old.latitude ?? null, oldLongitude: old.longitude ?? null,
        newLatitude: newLat, newLongitude: newLng, distanceMeters: distance,
        status, reason: reason ?? null, updatedById: userId,
      },
    }).catch(() => {});
  }
}
