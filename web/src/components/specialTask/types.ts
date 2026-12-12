import type { CallCampaign } from '../../utils/callCampaigns';

/** The special task report, as `GET /calls/campaigns/:id/report` returns it (special-task.service.ts report()). */

export interface Figures {
  assigned: number; contacted: number; attempts: number; successful: number;
  confirmed: number; interested: number; declined: number; pending: number;
  notContacted: number; unlisted: number; completionPct: number;
}

export interface TaskPerson extends Figures {
  employeeId: string | null; name: string; code: string | null; userId: string | null; photoUrl: string | null;
}

export interface TaskCustomer {
  key: string; targetId: string | null; listed: boolean;
  name: string; phone: string | null; customerLeadId: string | null; agencyId: string | null;
  assignedEmployeeId: string | null; assignedName: string | null;
  attempts: number; firstAt: string | null; lastAt: string | null;
  lastStatus: string | null; result: string | null; answered: boolean; pendingFollowUp: boolean;
  /** The newest headcount recorded for this customer; it counts as people coming only while Confirmed. */
  guests: number | null;
  lastEmployeeId: string | null; lastEmployeeName: string | null; lastRemark: string | null;
  mayRecord: boolean;
}

export interface TaskCall {
  id: string; at: string; customerKey: string; targetId: string | null;
  customerName: string; phone: string | null; customerLeadId: string | null; agencyId: string | null;
  employeeId: string | null; employeeName: string | null; employeeCode: string | null;
  employeeUserId: string | null; employeePhotoUrl: string | null;
  callStatus: string | null; result: string | null; guestCount: number | null; remark: string | null;
  source: 'recorded' | 'phone'; createdById: string | null; createdByName: string | null;
  createdAt: string; updatedAt: string; mayEdit: boolean;
}

/** Where the invitations under one agency stand (special-task.rules.ts foldByAgency). */
export interface AgencyInvitationFigures {
  invited: number; listed: number;
  confirmed: number; interested: number; declined: number; pending: number; notReached: number;
  guests: number; possibleGuests: number; confirmedWithoutCount: number;
}

export interface AgencyInvitationRow extends AgencyInvitationFigures {
  /** `a:<agency id>`, `n:<typed name>` or `none` (customers with no agency). */
  key: string; agencyId: string | null; name: string | null;
}

export interface TaskReport {
  campaign: Omit<CallCampaign, 'calls'>;
  access: { level: 'admin' | 'all' | 'team' | 'own'; mayManage: boolean; mayRecord: boolean; note: string | null };
  totals: Figures;
  byAgency: { agencies: number; rows: AgencyInvitationRow[]; totals: AgencyInvitationFigures };
  people: TaskPerson[];
  customers: TaskCustomer[];
  calls: TaskCall[];
  capped: boolean;
}

/**
 * How many people are coming: a whole number, the invitee included, beside a Confirmed or Interested
 * result only. The server checks the same (call-campaign.rules.ts readGuestCount).
 */
export const GUEST_COUNT_MAX = 500;
export const takesGuestCount = (result: string | null | undefined) => result === 'confirmed' || result === 'interested';

export interface EmpOption { id: string; name: string; code: string | null }

export const empLabel = (e: { name: string; code?: string | null }) => (e.code ? `${e.name} (${e.code})` : e.name);
