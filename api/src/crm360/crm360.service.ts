import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { ReadTally } from '../common/partial-read';
import { bangkokToday, businessInstantRange, endOfDayExclusive, parseDayUTC } from '../common/day-range';
import { bucketForStage, RS_TO_STAGE, subStatusForReportStatus } from '../common/report-status-stage';
import { KANBAN_STAGES } from '../common/kanban-stages';
import { broughtACustomer, broughtNoCustomer } from '../common/agency-brought';
import {
  DirectLane, KindTally, MEETING_MODES, ModeTally, countKind, directLaneOf, emptyKind, emptyModes,
  kindKeyOf, meetingModeOf, withAppointment,
} from './crm360.lanes';
import { officeVisitProgress } from '../common/office-visit-progress';
import { OFFICE_VISIT_WRITTEN_SELECT, officeVisitWritten, shortWritten } from '../common/written-report';
import { DRILL_PHOTO_MAX, DRILL_WRITTEN_MAX, DrillTags, DrillVisit, TAG, officeVisitPhotoKeys } from './drill.rules';
import {
  HOLDING_DEAL_SELECT, HOLDING_STAGE_KEYS, HoldingRow, holdingRow, holdingSummary, sortHoldingRows,
} from '../deals/holding-bucket.rules';
import { loadHoldingExtras } from '../deals/holding-extras';
import { buildDemand, projectsOf } from './demand';
import { ActivityRow, agentOf, sortActivityRows, visitTimeLabel } from './activity-rows';
import { openDeals, openStageKeys } from './opportunities';
import { splitValues } from '../deals/deal-kind';
import { sumMoney } from '../common/money';
import { CustomerSightService, leadSightWhere } from '../common/customer-sight';
import { dealSightWhere, officeVisitSightWhere, sightIds, sightService } from '../common/sight-ids';

/**
 * The Purpose-of-Visit chips, as the words people picked. Stored on a visit as tokens, so every place
 * a person reads a purpose — the chips, the Top purpose figure, the Purpose x PIC table — maps through here.
 */
const PURPOSE_LABELS: Record<string, string> = {
  buy_condo: 'Buy condo', payment_condo: 'Payment for condo', buy_villa: 'Buy villa', payment_villa: 'Payment for villa',
  video_call: 'Video call with Customer', orientation: 'Project Orientation', request_materials: 'Request for Marketing Materials',
  request_advertising: 'Request for Advertising Support', sign_agreement: 'Sign agency agreement', sign_vip: 'Sign VIP Offer',
  sign_reservation: 'Sign Reservation', sign_contract: 'Sign Contract', sign_transfer: 'Sign documents for Transfer Ownership',
  sign_other: 'Sign other Documents', collect_docs: 'Collect Signed Documents', meet_management: 'Meet Management',
  collect_cheque: 'Collect Cheque', submit_commission_docs: 'Submit Documents for Commission',
  make_media_project: 'Make Photo/Video for Project', collect_receipt: 'Collect Receipt',
  walk_in_viewing: 'Walk-in: just viewing units, not buying yet',
};
const purposeLabel = (t: string): string => PURPOSE_LABELS[t] ?? t;

/**
 * The purpose tokens on a visit, without the entry type.
 *
 * `office_visits.purpose` is a comma string whose FIRST token is the entry type — `online`,
 * `walk_in`, `agency_appointment`, `new_agency` — followed by the purposes the person picked. The
 * entry type is read elsewhere by position (see `isNewAgencyEntry`), which is what gave it away.
 *
 * Counting the raw tokens therefore counted the entry type as if it were a reason for the visit, so
 * "Top purpose" could read `agency_appointment` — a figure about how someone arrived, printed under
 * a heading about why. Worse, EVERY visit contributes exactly one entry token, so the denominator of
 * "% of talk" was inflated by one per visit and every purpose's share was understated.
 *
 * Only known purposes count. An unrecognised token is not a purpose: it is either an entry type or a
 * value this list has not been taught, and in both cases guessing is worse than leaving it out.
 */
export function purposeTokens(purpose: string | null | undefined): string[] {
  return String(purpose ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((t) => t in PURPOSE_LABELS);
}

/** Why they came, in words, each once: what every list of visits prints. */
export const purposeLabels = (purpose: string | null | undefined): string[] =>
  [...new Set(purposeTokens(purpose).map(purposeLabel))].sort();

export type Crm360Filters = {
  /** Gallery Appointments: marina_office | online_meeting | project_visit — blank counts all three */
  mode?: string;
  dateFrom?: string;
  dateTo?: string;
  project?: string;
  teamId?: string;
  ownerId?: string;
  agencyId?: string;
  source?: string;
  all?: string; // '1' when the "All time" preset is selected → no date bound
};

/**
 * CRM 360° daily dashboard aggregation — read-only.
 *
 * Sources: OfficeVisit (visitor flow, KPIs, purpose, demand) + Booking (holding/reservation, lead
 * stages, pipeline). Every panel on the page is fed from here; the fields this comment once listed
 * as "no backing field yet" all exist now (quota category, online-vs-walk-in, new-vs-existing), and
 * the page has no sample placeholder left to fall back to. An empty period returns real zeros, and
 * the page says "no data" rather than drawing something believable.
 */
@Injectable()
export class Crm360Service {
  private readonly logger = new Logger(Crm360Service.name);
  constructor(private prisma: PrismaService) {}

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.prisma));
  }

  private topN<T>(entries: [string, number][], n: number): [string, number][] {
    return [...entries].sort((a, b) => b[1] - a[1]).slice(0, n);
  }

  async daily(user: RequestUser, f: Crm360Filters) {
    // Every read below is allowed to fail without blanking a dashboard somebody is reading —
    // but it is recorded, so the response can say the figures are short. They used to fail
    // into an empty list, which became a zero on screen and in the PDF and CSV exports, under
    // a page header that says every figure on it is live.
    const reads = new ReadTally(this.logger, 'CRM 360');
    // The caller's sight (owner, 2026-12-10 — common/customer-sight.ts). A manager reads the whole
    // company, as before. Anyone else reads the visits, deals and customers in their own sight: their
    // own work, their customers and agencies, their team's if they lead one, and those of their deals.
    // It used to read every office visit, customer and deal in the company for anybody signed in, with
    // the customers' and agencies' names on every row. The header filters still apply, on top.
    const sight = await this.sight.sightFor(user);
    const ids = await sightIds(this.prisma, sight);
    const visitsInSight = officeVisitSightWhere(ids);
    const dealsInSight = dealSightWhere(ids);
    const leadsInSight = leadSightWhere(sight);
    // "All time" (explicit preset) → unbounded window over all history. Otherwise default to today.
    const allTime = f.all === '1' || f.all === 'true';
    const fromStr = allTime ? '' : (f.dateFrom || bangkokToday());
    const toStr = allTime ? '' : (f.dateTo || fromStr);
    /**
     * One definition of a day range, the same one `/reports/*` uses: midnight UTC, half-open.
     *
     * This was `new Date(`${toStr}T23:59:59`)`. Two things were wrong with it. Without a `Z` the
     * string is parsed in the server's local time, so the window would move the day anybody set a
     * timezone on the container — and `common/day-range.ts` says in as many words that these
     * boundaries are midnight UTC "deliberately and consistently". And `23:59:59` is a second short
     * of the day, so an office visit or a stage change recorded in that last second fell out of the
     * report, while the same range in `/reports/*` kept it. Half-open has no last second to miss.
     */
    // Today is the Bangkok day (owner, 2026-11-19), like the default above.
    const todayStr = bangkokToday();
    const rangeFrom = parseDayUTC(fromStr) ?? parseDayUTC(todayStr)!;
    const rangeToExcl = endOfDayExclusive(toStr) ?? endOfDayExclusive(todayStr)!;
    const range = allTime
      ? { gte: new Date('2000-01-01T00:00:00.000Z'), lt: endOfDayExclusive(todayStr)! }
      : { gte: rangeFrom, lt: rangeToExcl };
    // `range` is date KEYS, right for `bookingDate` (@db.Date). `visitAt` and `stageChangedAt` are
    // timestamps and take the Bangkok instants the same days span.
    const instants = businessInstantRange(range);

    // team filter → resolve the set of User ids in that team (bookings/visits store User ids in saleId)
    let teamUserIds: Set<string> | null = null;
    if (f.teamId) {
      const emps = await this.prisma.employee.findMany({ where: { teamId: f.teamId }, select: { userId: true } }).catch(reads.emptyOn("the team's members"));
      teamUserIds = new Set(emps.map((e) => e.userId).filter(Boolean) as string[]);
    }

    // ── office visits in range ──────────────────────────────────────────────
    const ovWhere: Record<string, unknown> = { visitAt: instants, deletedAt: null };
    if (f.agencyId) ovWhere.agencyId = f.agencyId;
    if (f.ownerId) ovWhere.saleId = f.ownerId;
    if (visitsInSight) ovWhere.AND = [visitsInSight];
    let visits = await this.prisma.officeVisit.findMany({
      where: ovWhere,
      select: { id: true, agencyId: true, saleId: true, saleIds: true, purpose: true, customerName: true, customerKind: true, broughtCustomer: true, onlineChannel: true, newAgencyName: true, visitAt: true, status: true, interestedProjects: true, interestedQuota: true, appointmentId: true, meetingMode: true, location: true, leadId: true, agencyStaffId: true, photos: true, ...OFFICE_VISIT_WRITTEN_SELECT },
      take: 5000,
    }).catch(reads.emptyOn('office visits'));

    // resolve names for every assignee (primary saleId + all multi-assignee saleIds) so the Agency Branch
    // PIC column can list co-sales, not just the primary handler.
    const saleIds = [...new Set(visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? [])]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(visits.map((v) => v.agencyId).filter(Boolean))] as string[];
    const [users, agencies, emps] = await Promise.all([
      saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      saleIds.length ? this.prisma.employee.findMany({ where: { userId: { in: saleIds } }, select: { userId: true, teamId: true } }) : [],
    ]);
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const aName = new Map(agencies.map((a) => [a.id, a.name]));
    // The agency's person who came, for the AGENT column of the PIC · PURPOSE rows (owner, 2026-11-30):
    // the agent picked on the visit, else the contact on the appointment it came from (activity-rows.ts).
    const staffIds = [...new Set(visits.map((v) => (v.agencyId ? v.agencyStaffId : null)).filter(Boolean))] as string[];
    const apptIds = [...new Set(visits.map((v) => (v.agencyId && !v.agencyStaffId ? v.appointmentId : null)).filter(Boolean))] as string[];
    const [staffRows, apptRows] = await Promise.all([
      staffIds.length ? this.prisma.agencyStaff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the agents met')) : [],
      apptIds.length ? this.prisma.appointment.findMany({ where: { id: { in: apptIds } }, select: { id: true, contactPerson: true } }).catch(reads.emptyOn('the agents met')) : [],
    ]);
    const staffName = new Map(staffRows.map((x) => [x.id, x.name]));
    const apptContact = new Map(apptRows.map((x) => [x.id, x.contactPerson]));
    // "14:30" on a one-day report; the day goes in front when the range spans several
    const multiDay = allTime || fromStr !== toStr;
    const userTeam = new Map(emps.map((e) => [e.userId as string, e.teamId]));
    const teamIds = [...new Set([...userTeam.values()].filter(Boolean))] as string[];
    const teamRows = teamIds.length ? await this.prisma.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } }) : [];
    const tName = new Map(teamRows.map((t) => [t.id, t.name]));
    if (teamUserIds) visits = visits.filter((v) => v.saleId && teamUserIds!.has(v.saleId));
    // Meeting type filter (Gallery Appointments). All three are counted by default; this narrows the
    // whole visitor flow to one of them. Older visits read as Marina Office, or Project Visit when
    // their location was a project.
    const modeFilter = (MEETING_MODES as string[]).includes(f.mode ?? '') ? f.mode : null;
    if (modeFilter) visits = visits.filter((v) => meetingModeOf(v) === modeFilter);

    // New Agency Visits (prospective agencies, no master agencyId) are tracked in their OWN table and are
    // deliberately kept OUT of the hero counters and every other visitor-flow branch. Capture them first,
    // then strip them from `visits` so all downstream aggregations exclude them.
    const isNewAgencyEntry = (v: (typeof visits)[number]) => String(v.purpose ?? '').split(',')[0]?.trim() === 'new_agency';
    const newAgencyVisits = visits.filter(isNewAgencyEntry);
    visits = visits.filter((v) => !isNewAgencyEntry(v));

    const totalVisitors = visits.length;
    const agencyVisitors = visits.filter((v) => v.agencyId).length;

    // Everybody the visit is assigned to, with a name, and their user ids in the same order: the
    // names are the PIC cell, the ids put each face beside its name.
    const picOf = (v: (typeof visits)[number]) => {
      const ids = (v.saleIds?.length ? v.saleIds : (v.saleId ? [v.saleId] : [])).filter((id) => !!uName.get(id));
      return { ids, names: ids.map((id) => uName.get(id)!) };
    };

    // The visits behind every figure (see drill.rules.ts): tagged at the line that counts them.
    const drill = new DrillTags();
    const refs = new Map<string, DrillVisit>();
    const ref = (v: (typeof visits)[number]): DrillVisit => {
      let r = refs.get(v.id);
      if (!r) {
        const { names, ids } = picOf(v);
        const labels = purposeLabels(v.purpose);
        // every photo, counted; the first few travel with the row (drill.rules.ts DRILL_PHOTO_MAX)
        const shots = officeVisitPhotoKeys(v.photos);
        r = {
          id: v.id, date: v.visitAt, customer: v.customerName, status: v.status,
          agencyId: v.agencyId ?? null,
          agency: v.agencyId ? (aName.get(v.agencyId) ?? null) : ((v.newAgencyName ?? '').trim() || null),
          leadId: v.leadId ?? null,
          pic: names.length ? names.join(', ') : '—',
          picIds: ids,
          purpose: labels.length ? labels.join(', ') : '—',
          written: shortWritten(officeVisitWritten(v), DRILL_WRITTEN_MAX),
          ...officeVisitProgress(v),
          ...(shots.length ? { photos: shots.slice(0, DRILL_PHOTO_MAX), photoCount: shots.length } : {}),
        };
        refs.set(v.id, r);
      }
      return r;
    };
    for (const v of visits) drill.tag(ref(v), TAG.all, v.agencyId ? TAG.agency : TAG.direct);

    const tally = (getKey: (v: (typeof visits)[number]) => string | null | undefined): [string, number][] => {
      const m = new Map<string, number>();
      for (const v of visits) { const k = getKey(v); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
      return [...m.entries()];
    };
    const topAgency = this.topN(tally((v) => (v.agencyId ? aName.get(v.agencyId) : null)), 1)[0];
    const topOwner = this.topN(tally((v) => (v.saleId ? uName.get(v.saleId) : null)), 1)[0];
    const topTeam = this.topN(tally((v) => { const t = v.saleId ? userTeam.get(v.saleId) : null; return t ? tName.get(t) : null; }), 1)[0];

    // purpose → counts + top + purpose×PIC matrix. `purposeTokens` drops the entry type that leads
    // the stored string, so "Top purpose" is a purpose and "% of talk" is a share of purposes.
    const purposeCount = new Map<string, number>();
    const picCount = new Map<string, number>();
    const purposePicMap = new Map<string, Map<string, number>>();
    for (const v of visits) {
      const pic = v.saleId ? uName.get(v.saleId) ?? '—' : '—';
      if (v.saleId) picCount.set(pic, (picCount.get(pic) ?? 0) + 1);
      for (const raw of purposeTokens(v.purpose)) {
        purposeCount.set(raw, (purposeCount.get(raw) ?? 0) + 1);
        if (!purposePicMap.has(raw)) purposePicMap.set(raw, new Map());
        const inner = purposePicMap.get(raw)!;
        inner.set(pic, (inner.get(pic) ?? 0) + 1);
      }
    }
    const topPurpose = this.topN([...purposeCount.entries()], 1)[0];
    const totalPurposeHits = [...purposeCount.values()].reduce((s, n) => s + n, 0) || 1;
    const topPics = this.topN([...picCount.entries()], 3).map(([name]) => name);
    const topPurposes = this.topN([...purposeCount.entries()], 4).map(([name]) => name);
    const purposePic = topPics.length
      ? {
          pics: topPics,
          rows: topPurposes.map((p) => ({ name: purposeLabel(p), values: topPics.map((pic) => purposePicMap.get(p)?.get(pic) ?? 0) })),
        }
      : null;

    // agency visits by name (brought-customer vs not) — strictly the explicit "Did the agency bring a
    // customer?" field. Blanks are NOT inferred (the visitor name is mandatory, so it can't be a proxy);
    // an unanswered visit is counted in neither column. Keeps this table reconciled with the branch donuts.
    //
    // The predicate now lives in `common/agency-brought` because the Sales Dashboard asks the same
    // question, and the two screens answering it differently is the bug this repo keeps repeating.
    const avMap = new Map<string, { withCustomer: number; withoutCustomer: number }>();
    for (const v of visits) {
      if (!v.agencyId) continue;
      const name = aName.get(v.agencyId) ?? '—';
      const row = avMap.get(name) ?? { withCustomer: 0, withoutCustomer: 0 };
      drill.tag(ref(v), TAG.agencyName(name));
      if (broughtACustomer(v)) { row.withCustomer++; drill.tag(ref(v), TAG.agencyName(name, 'with')); }
      else if (broughtNoCustomer(v)) { row.withoutCustomer++; drill.tag(ref(v), TAG.agencyName(name, 'without')); }
      avMap.set(name, row);
    }
    const agencyVisits = [...avMap.entries()]
      .map(([name, r]) => ({ name, ...r }))
      .sort((a, b) => (b.withCustomer + b.withoutCustomer) - (a.withCustomer + a.withoutCustomer))
      .slice(0, 8);

    // ── bookings (deals) in range ───────────────────────────────────────────
    const and: Record<string, unknown>[] = [{ OR: [{ bookingDate: range }, { stageChangedAt: instants }] }];
    if (dealsInSight) and.push(dealsInSight);
    if (f.project) and.push({ OR: [{ projectName: f.project }, { interestedProjects: { has: f.project } }] });
    const bWhere: Record<string, unknown> = { deletedAt: null, dataScope: { not: 'legacy' }, AND: and };
    if (f.agencyId) bWhere.agencyId = f.agencyId;
    if (f.ownerId) bWhere.saleId = f.ownerId;
    if (teamUserIds) bWhere.saleId = { in: [...teamUserIds] };
    let bookings = await this.prisma.booking.findMany({
      where: bWhere,
      select: {
        id: true, status: true, agencyId: true, agentName: true, customerName: true,
        projectName: true, interestedProjects: true, unit: true, sellingPrice: true, discount: true,
        saleId: true, unitCount: true, quotaCategory: true, leadId: true, customerSource: true,
        // A2 — a lease is reported beside the pipeline figure, never inside it
        dealType: true, rentMonthly: true, rentMonths: true,
      },
      take: 5000,
    }).catch(reads.emptyOn('deals'));
    void bookings; // (typed above; reassigned only if further narrowing is added)

    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } }).catch(reads.emptyOn('the deal stages'));
    const openKeys = openStageKeys(stages);

    // pipeline $ stays booking-based (it's a value metric); holding/reservation/online-lead-stage below
    // are LIVE SNAPSHOTS sourced from each lead's current stage (not date-filtered).
    //
    // `opportunities` is the COUNT of this same array and `pipelineValue` is its total — one filter,
    // held in one variable, so the two figures on the panel cannot describe different sets. See
    // crm360/opportunities.ts for why that was the only defensible definition.
    //
    // A2 — `pipelineValue` is a SALES figure, so a lease is counted beside it rather than inside
    // it (deals/deal-kind.ts). The opportunity COUNT still includes rentals: they are real open
    // deals, and leaving them out of the count while showing their value would be the same
    // mismatch between a count and a total that opportunities.ts exists to prevent.
    const openDealRows = openDeals(bookings, openKeys);
    const opportunities = openDealRows.length;
    const openSplit = splitValues(openDealRows);
    const pipelineValue = openSplit.salesValue;
    const rentalPipelineValue = openSplit.rentalValue;
    const rentalOpportunities = openSplit.rentalDeals;

    // ── Live snapshot of leads by their CURRENT stage ──────────────────────────
    //  current stage = the lead's linked deal Booking.status if it has one (matches the Lead Status
    //  Kanban), else its own reportStatus/dealStages — so imported/booking-less leads are still counted.
    const leadWhere: Record<string, unknown> = { status: 'active', dataScope: { not: 'legacy' } };
    if (f.agencyId) leadWhere.agencyId = f.agencyId;
    const scopeEmpIds: string[] = [];
    if (f.ownerId) {
      const oe = await this.prisma.employee.findFirst({ where: { userId: f.ownerId }, select: { id: true } }).catch(reads.nullOn("the salesperson's record"));
      scopeEmpIds.push(...(oe ? [oe.id, f.ownerId] : [f.ownerId]));
    }
    if (f.teamId) {
      const te = await this.prisma.employee.findMany({ where: { teamId: f.teamId }, select: { id: true } }).catch(reads.emptyOn("the team's members"));
      scopeEmpIds.push(...te.map((e) => e.id));
    }
    if (scopeEmpIds.length) leadWhere.ownerIds = { hasSome: scopeEmpIds };
    if (leadsInSight) leadWhere.AND = [leadsInSight];

    const snapLeads = await this.prisma.customerLead.findMany({
      where: leadWhere,
      select: { id: true, name: true, agencyId: true, agencyName: true, leadType: true, reportStatus: true, dealStages: true, dealValue: true },
      take: 20000,
    }).catch(reads.emptyOn('customers'));
    const snapLeadIds = snapLeads.map((l) => l.id);
    const snapBk = snapLeadIds.length ? await this.prisma.booking.findMany({
      where: { leadId: { in: snapLeadIds }, deletedAt: null },
      select: { leadId: true, status: true, subStatus: true, projectName: true, interestedProjects: true, unit: true, sellingPrice: true, discount: true, customerName: true, agentName: true },
      orderBy: { stageChangedAt: 'desc' },
    }).catch(reads.emptyOn('the deals of those customers')) : [];
    const bkByLead = new Map<string, (typeof snapBk)[number]>();
    for (const b of snapBk) { if (b.leadId && !bkByLead.has(b.leadId)) bkByLead.set(b.leadId, b); } // latest deal per lead (orderBy desc)
    const wonKeys = new Set(stages.filter((s) => s.isWon).map((s) => s.key));
    const wonLeadSet = new Set(snapBk.filter((b) => wonKeys.has(b.status)).map((b) => b.leadId).filter(Boolean) as string[]);

    const LABEL_TO_KEY = new Map(KANBAN_STAGES.map((s) => [s.label, s.key]));
    const stageOfLead = (l: (typeof snapLeads)[number]): string | null => {
      const bk = bkByLead.get(l.id);
      if (bk) return bk.status;
      if (l.reportStatus && RS_TO_STAGE[l.reportStatus]) return RS_TO_STAGE[l.reportStatus];
      const lbl = (l.dealStages ?? [])[0];
      return lbl ? (LABEL_TO_KEY.get(lbl) ?? null) : null;
    };
    // Lead Source "Call" (added with Gallery Appointments) is its own source, not a walk-in
    const sourceOfLead = (l: (typeof snapLeads)[number]): 'agency' | 'walkin' | 'online' | 'call' =>
      l.agencyId ? 'agency' : l.leadType === 'online' ? 'online' : l.leadType === 'call' ? 'call' : 'walkin';
    const rowOfLead = (l: (typeof snapLeads)[number]) => {
      const bk = bkByLead.get(l.id);
      return {
        agency: l.agencyId ? (l.agencyName ?? '—') : (bk?.agentName || '—'),
        customer: bk?.customerName || l.name || '—',
        project: bk?.projectName || bk?.interestedProjects?.[0] || '—',
        room: bk?.unit || '—',
        value: bk ? ((bk.sellingPrice ?? 0) - (bk.discount ?? 0)) : (l.dealValue ?? 0),
      };
    };

    // ── Holding / Reservation: the DEALS in that column of the board (owner, 2026-11-26) ──────────
    // This used to count customers by their latest deal or their report status, which missed every
    // deal with no linked customer (2 of the 8 on the board that day) and counted customers marked
    // "holding" who had no deal. The bucket is decided in deals/holding-bucket.rules.ts, which the
    // report strip reads too, so the two can no longer disagree.
    const hrAnd: Record<string, unknown>[] = dealsInSight ? [dealsInSight] : [];
    if (f.project) hrAnd.push({ OR: [{ projectName: f.project }, { interestedProjects: { has: f.project } }] });
    if (f.ownerId) hrAnd.push({ OR: [{ saleId: f.ownerId }, { closerId: f.ownerId }] });
    if (teamUserIds) hrAnd.push({ OR: [{ saleId: { in: [...teamUserIds] } }, { closerId: { in: [...teamUserIds] } }] });
    const hrDeals = await this.prisma.booking.findMany({
      where: {
        deletedAt: null, dataScope: { not: 'legacy' }, status: { in: HOLDING_STAGE_KEYS },
        ...(f.agencyId ? { agencyId: f.agencyId } : {}),
        ...(hrAnd.length ? { AND: hrAnd } : {}),
      },
      select: HOLDING_DEAL_SELECT,
      take: 2000,
    }).catch(reads.emptyOn('the deals on hold'));
    const hrUserIds = [...new Set(hrDeals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const hrAgencyIds = [...new Set(hrDeals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const [hrUsers, hrAgencies] = await Promise.all([
      hrUserIds.length ? this.prisma.user.findMany({ where: { id: { in: hrUserIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the sellers on hold deals')) : [],
      hrAgencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: hrAgencyIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the agencies on hold deals')) : [],
    ]);
    const leadTypeOf = new Map(snapLeads.map((l) => [l.id, l.leadType ?? null]));
    const hrExtras = await loadHoldingExtras(this.prisma as never, hrDeals);
    const hrAll: HoldingRow[] = sortHoldingRows(hrDeals
      .map((d) => holdingRow(d, {
        user: new Map(hrUsers.map((u) => [u.id, u.name])),
        agency: new Map(hrAgencies.map((a) => [a.id, a.name])),
        leadType: leadTypeOf,
        ...hrExtras,
      }))
      .filter((r): r is HoldingRow => !!r));
    const hrSum = holdingSummary(hrAll, instants.gte, instants.lt);
    const holdingOnly = hrAll.filter((r) => r.side !== 'reservation');
    const reserveOnly = hrAll.filter((r) => r.side === 'reservation');
    const reservationValue = sumMoney(reserveOnly.map((r) => r.value));
    const hrValue = sumMoney(hrAll.map((r) => r.value));
    const hrSource: Record<'agency' | 'walkin' | 'online' | 'call', number> = { agency: 0, walkin: 0, online: 0, call: 0 };
    const hrKind = { new: 0, existing: 0 };
    for (const r of hrAll) {
      hrSource[r.source]++;
      if (r.leadId && wonLeadSet.has(r.leadId)) hrKind.existing++; else hrKind.new++;
    }
    // Every row, not the top 16 — the table is the drill-down for the figures above it.
    const hrRows = hrAll.map((r) => ({ ...r, kind: r.leadId && wonLeadSet.has(r.leadId) ? 'existing' : 'new' }));

    const holdingSplit = { agency: { new: 0, existing: 0 }, direct: { new: 0, existing: 0 } };
    for (const r of holdingOnly) {
      const lane = r.agencyId ? 'agency' : 'direct';
      if (r.leadId && wonLeadSet.has(r.leadId)) holdingSplit[lane].existing++; else holdingSplit[lane].new++;
    }
    const reservationSplit = { kind: { new: 0, existing: 0 }, source: { agency: 0, walkin: 0, online: 0, call: 0 } };
    for (const r of reserveOnly) {
      if (r.leadId && wonLeadSet.has(r.leadId)) reservationSplit.kind.existing++; else reservationSplit.kind.new++;
      reservationSplit.source[r.source]++;
    }
    const oldRow = (r: HoldingRow) => ({ agency: r.agency, customer: r.customer, project: r.project, room: r.room, value: r.value });

    // Online Lead Stage — ONLINE leads only, by current stage bucket (live snapshot). The leads are
    // returned with the bucket each one was counted in, so a bar opens exactly its own customers.
    const buckets: Record<string, number> = {};
    const onlineLeads: { id: string; name: string; bucket: string; agency: string | null }[] = [];
    for (const l of snapLeads) {
      if (l.leadType !== 'online') continue;
      // the merged stage needs the sub status, which a lead carries as its reportStatus
      const bk = bucketForStage(stageOfLead(l), subStatusForReportStatus(l.reportStatus));
      if (bk) {
        buckets[bk] = (buckets[bk] ?? 0) + 1;
        onlineLeads.push({ id: l.id, name: l.name ?? '—', bucket: bk, agency: l.agencyName ?? null });
      }
    }

    // demand — interested project × quota category, sourced from OFFICE VISITS (where Sales actually
    // record "Interested Project" + "Interested Quota"), not bookings whose quotaCategory is rarely set.
    // The categories, their bar order and the "Not specified" bucket all live in ./demand now, so the
    // legend reads the same list the bars are indexed by instead of a second copy of it.
    const demand = buildDemand(visits);
    for (const v of visits) for (const name of projectsOf(v)) drill.tag(ref(v), TAG.project(name));

    // discussion insight — the categorised Purpose-of-Visit chips actually selected (label counts)
    const purposeChipCount = new Map<string, number>();
    for (const v of visits) {
      for (const label of purposeTokens(v.purpose).map(purposeLabel)) {
        purposeChipCount.set(label, (purposeChipCount.get(label) ?? 0) + 1);
        drill.tag(ref(v), TAG.purpose(label));
      }
    }
    const discussion: [string, number][] | null = purposeChipCount.size ? this.topN([...purposeChipCount.entries()], 10) : null;

    // visitor flow — driven by the restructured Visit-Type sub-choices:
    //   entry type (first purpose token) → online vs walk-in, and agency with vs without appointment
    //   broughtCustomer (agency) → brought vs not brought · customerKind (Customer visit) → new vs old
    //   Gallery Appointments: a visit that came from an appointment is "with appointment" on either
    //   branch, and the Direct branch has three lanes — Online / Call / Walk-in (see crm360.lanes.ts).
    const vf = {
      appt: { withAppt: 0, withoutAppt: 0 },
      agencyBrought: { yes: 0, no: 0 },
      customers: { walkin: 0, online: 0, call: 0 },
      walkinKind: { old: 0, new: 0 },
    };
    for (const v of visits) {
      if (v.agencyId) {
        if (withAppointment(v)) vf.appt.withAppt++;
        else vf.appt.withoutAppt++;
        if (broughtACustomer(v)) vf.agencyBrought.yes++;
        else if (broughtNoCustomer(v)) vf.agencyBrought.no++;
      } else {
        const lane = directLaneOf(v);
        drill.tag(ref(v), TAG.directLane(lane));
        if (lane !== 'walkin') vf.customers[lane]++;
        else {
          vf.customers.walkin++;
          // Old/New strictly from the manual customerKind (Decision 1a). Unanswered walk-ins are
          // left uncounted rather than inferred — consistent with the Agency table's blank rule.
          if (v.customerKind === 'new') vf.walkinKind.new++;
          else if (v.customerKind === 'existing') vf.walkinKind.old++;
          drill.tag(ref(v), TAG.walkinKind(kindKeyOf(v.customerKind)));
        }
      }
    }
    // Always return the real figures (even all-zero) so the UI shows honest data / empty states —
    // no more null → frontend sample-placeholder fallback.
    const visitorFlow = vf;

    // ── Agency Branch detail: appointment status × brought-customer, plus PIC·purpose scoped per lane ──
    //    Appt status from the visit-type entry token; brought/not strictly from broughtCustomer (blanks
    //    excluded from the donuts). PIC·purpose lists every agency visit (customer = yes/no/null) so no
    //    handler/purpose is dropped; purposes use the friendly labels (entry tokens excluded).
    // One row per visit (owner, 2026-11-30: agency, agent and time on every line — see
    // activity-rows.ts for why an aggregate row could not carry them). Each row is pushed at the
    // line that counts its visit into the card figure, so a lane's rows are exactly its count.
    const activityRow = (v: (typeof visits)[number]): ActivityRow => {
      const { names, ids } = picOf(v);
      const labels = purposeLabels(v.purpose);
      return {
        id: v.id,
        pic: names.length ? names.join(', ') : '—',
        picIds: ids,
        agency: v.agencyId ? (aName.get(v.agencyId) ?? '—') : ((v.newAgencyName ?? '').trim() || null),
        agent: agentOf(v, staffName, apptContact),
        customerName: v.customerName ?? null,
        time: visitTimeLabel(v.visitAt, multiDay),
        at: v.visitAt,
        status: v.status,
        // the whole purpose-SET (sorted), as before
        purpose: labels.length ? labels.join(', ') : '—',
        count: 1,
        visits: [ref(v)],
      };
    };
    type ABRow = ActivityRow & { customer: 'yes' | 'no' | null };
    const abAppt = { with: 0, without: 0 };
    // yes/no counted in the donut; blank = "not recorded" (shown as a note, not a slice)
    const abBrought = { with: { yes: 0, no: 0, blank: 0 }, without: { yes: 0, no: 0, blank: 0 } };
    const abPP: { with: ABRow[]; without: ABRow[] } = { with: [], without: [] };
    // the customer an agency brought: new or existing (only counted where a customer came)
    const abBroughtKind: { with: KindTally; without: KindTally } = { with: emptyKind(), without: emptyKind() };
    for (const v of visits) {
      if (!v.agencyId) continue;
      const lane: 'with' | 'without' = withAppointment(v) ? 'with' : 'without';
      abAppt[lane]++;
      const customer: 'yes' | 'no' | null = broughtACustomer(v) ? 'yes' : broughtNoCustomer(v) ? 'no' : null;
      if (customer === 'yes') countKind(abBroughtKind[lane], v.customerKind);
      if (customer === 'yes') abBrought[lane].yes++;
      else if (customer === 'no') abBrought[lane].no++;
      else abBrought[lane].blank++;
      drill.tag(ref(v), TAG.apptLane(lane), TAG.brought(lane, customer ?? 'blank'));
      if (customer === 'yes') drill.tag(ref(v), TAG.broughtKind(lane, kindKeyOf(v.customerKind)));
      // every assigned salesperson (multi-assignee) is in the PIC cell, not just the primary
      abPP[lane].push({ ...activityRow(v), customer });
    }
    const abRows = (rows: ABRow[]) => sortActivityRows(rows, multiDay);
    const agencyBranch = {
      appt: abAppt,
      brought: abBrought,
      broughtKind: abBroughtKind,
      picPurpose: { with: abRows(abPP.with), without: abRows(abPP.without) },
    };

    // ── Customer Branch: PIC·Purpose scoped to walk-in vs online customer visits (labels, all PICs) ──
    //    One row per visit, the agency column empty (a direct customer came without one) and the
    //    customer's name shown in its place on the page.
    const cpp: Record<DirectLane, ActivityRow[]> = { walkin: [], online: [], call: [] };
    for (const v of visits) {
      if (v.agencyId) continue; // customer branch = came without an agency
      cpp[directLaneOf(v)].push(activityRow(v));
    }
    const cpRows = (rows: ActivityRow[]) => sortActivityRows(rows, multiDay);
    const customerBranch = { picPurpose: { walkin: cpRows(cpp.walkin), online: cpRows(cpp.online), call: cpRows(cpp.call) } };

    // ── Direct Customer lanes (Gallery Appointments) — laid out like the Agency branch:
    //    Online and Call each split With / Without Appointment, each of those New / Existing;
    //    Walk-in has no appointment, so it is New / Existing only.
    type ApptLane = { appt: { with: number; without: number }; kind: { with: KindTally; without: KindTally } };
    const apptLane = (): ApptLane => ({ appt: { with: 0, without: 0 }, kind: { with: emptyKind(), without: emptyKind() } });
    const directBranch = { online: apptLane(), call: apptLane(), walkin: { total: 0, kind: emptyKind() } };
    // Meeting type — all three are counted in the flow; this is how they split, overall and per lane
    const byMode: { all: ModeTally; agency: ModeTally } & Record<DirectLane, ModeTally> = {
      all: emptyModes(), agency: emptyModes(), online: emptyModes(), call: emptyModes(), walkin: emptyModes(),
    };
    for (const v of visits) {
      const mode = meetingModeOf(v);
      byMode.all[mode]++;
      drill.tag(ref(v), TAG.mode('all', mode));
      if (v.agencyId) { byMode.agency[mode]++; drill.tag(ref(v), TAG.mode('agency', mode)); continue; }
      const lane = directLaneOf(v);
      byMode[lane][mode]++;
      drill.tag(ref(v), TAG.mode(lane, mode), TAG.mode('direct', mode));
      if (lane === 'walkin') {
        directBranch.walkin.total++;
        countKind(directBranch.walkin.kind, v.customerKind);
      } else {
        const side: 'with' | 'without' = withAppointment(v) ? 'with' : 'without';
        directBranch[lane].appt[side]++;
        countKind(directBranch[lane].kind[side], v.customerKind);
        drill.tag(ref(v), TAG.directSide(lane, side), TAG.directKind(lane, side, kindKeyOf(v.customerKind)));
      }
    }

    // ── New Agency Branch: PIC · New Agency · Purpose · Qty (pending/completed via visit.status) ──
    //    Prospective agencies visiting for the first time — its own table under "Agency visits by name".
    //    One row per visit, with its time, like the PIC · PURPOSE tables (owner, 2026-11-30).
    const naRows: (ActivityRow & { agency: string })[] = [];
    for (const v of newAgencyVisits) {
      drill.tag(ref(v), TAG.newAgency);
      const row = activityRow(v);
      naRows.push({ ...row, agency: row.agency ?? '—' });
    }
    const newAgencyBranch = { picPurpose: sortActivityRows(naRows, multiDay) };

    // ── Online Lead Channels — online CUSTOMER VISITS (not registrations), by the platform captured
    //    on the visit. Same population as the "Online" slice of the Direct Customers donut: office
    //    visits with no agency and Visit Type = Online. Unknown/legacy → "Other"; missing → "Not specified".
    //    "Direct Call" is not an online channel any more — those visits are in the Call lane (see
    //    crm360.lanes.ts), so they are neither listed here nor counted as "Other".
    const CH_KNOWN: [string, string][] = [
      ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['google_ads', 'Google Ads (Website)'],
      ['whatsapp', 'WhatsApp'], ['line', 'LINE'],
      ['line_official', 'LINE Official'], ['tiktok', 'Tiktok'], ['telegram', 'Telegram'],
    ];
    const CH_KEYS = new Set(CH_KNOWN.map(([k]) => k));
    const chCount = new Map<string, number>([...CH_KNOWN.map(([k]) => [k, 0] as [string, number]), ['other', 0], ['unspecified', 0]]);
    for (const v of visits) {
      if (v.agencyId || directLaneOf(v) !== 'online') continue; // online customer visits only
      const raw = (v.onlineChannel ?? '').trim();
      const key = !raw ? 'unspecified' : CH_KEYS.has(raw) ? raw : 'other';
      chCount.set(key, (chCount.get(key) ?? 0) + 1);
      drill.tag(ref(v), TAG.channel(key));
    }
    const labelOf = (k: string) =>
      k === 'other' ? 'Other' : k === 'unspecified' ? 'Not specified' : (CH_KNOWN.find(([kk]) => kk === k)?.[1] ?? k);
    // Known channels first (by count desc), then Other, then Not specified — so the tail buckets read last.
    const known = [...chCount.entries()].filter(([k]) => CH_KEYS.has(k)).sort((a, b) => b[1] - a[1]);
    const tail = (['other', 'unspecified'] as const).map((k) => [k, chCount.get(k) ?? 0] as [string, number]);
    const chItems = [...known, ...tail]
      .filter(([, v]) => v > 0)
      .map(([k, v]) => ({ key: k, label: labelOf(k), count: v }));
    const chTotal = chItems.reduce((s, i) => s + i.count, 0);
    const onlineChannels = chTotal > 0 ? { total: chTotal, items: chItems } : null;

    return {
      range: { from: fromStr, to: toStr, all: allTime },
      // `incomplete` means at least one source read failed, so every figure derived from it is
      // short. `missing` names those parts the way the page names them.
      ...reads.status,
      kpis: {
        totalVisitors,
        agencyVisitors,
        topAgency: topAgency?.[0] ?? null,
        topAgencyCount: topAgency?.[1] ?? 0,
        topSalesOwner: topOwner?.[0] ?? null,
        topTeam: topTeam?.[0] ?? null,
        topTeamCount: topTeam?.[1] ?? 0,
        topPurpose: topPurpose ? purposeLabel(topPurpose[0]) : null,
        topPurposePct: topPurpose ? Math.round((topPurpose[1] / totalPurposeHits) * 100) : 0,
        reservations: reserveOnly.length,
        // the count and the value of the SAME open-deal array — never filtered apart
        opportunities,
        pipelineValue,
        // A2 — a lease sits beside the sales pipeline, not inside it
        rentalPipelineValue,
        rentalOpportunities,
      },
      visitorSplit: { agency: agencyVisitors, customer: Math.max(0, totalVisitors - agencyVisitors), total: totalVisitors },
      agencyVisits,
      purposePic,
      onlineLeadStage: buckets,
      onlineLeads,
      roomStatus: {
        holdingTotal: holdingOnly.length,
        holdingAgency: holdingOnly.filter((r) => r.agencyId).length,
        holdingDirect: holdingOnly.filter((r) => !r.agencyId).length,
        reservationCount: reserveOnly.length,
        reservationValue,
        opportunities,
        pipelineValue,
        rentalPipelineValue,
        rentalOpportunities,
        holdingSplit,
        reservationSplit,
        holdingRows: holdingOnly.slice(0, 12).map(oldRow),
        reservationRows: reserveOnly.slice(0, 12).map(oldRow),
        // the merged view (2026-09-28); deal-based since 2026-11-26
        hrTotal: hrSum.total,
        hrHolding: hrSum.holding + hrSum.unsorted,
        hrReservation: hrSum.reservation,
        hrValue,
        hrSource,
        hrKind,
        hrRows,
      },
      drill: drill.toJSON(),
      demand,
      discussion,
      visitorFlow,
      agencyBranch,
      customerBranch,
      directBranch,
      meetingModes: { filter: modeFilter, ...byMode },
      newAgencyBranch,
      onlineChannels,
    };
  }
}
