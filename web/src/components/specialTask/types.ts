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
  lastEmployeeId: string | null; lastEmployeeName: string | null; lastRemark: string | null;
  mayRecord: boolean;
}

export interface TaskCall {
  id: string; at: string; customerKey: string; targetId: string | null;
  customerName: string; phone: string | null; customerLeadId: string | null; agencyId: string | null;
  employeeId: string | null; employeeName: string | null; employeeCode: string | null;
  employeeUserId: string | null; employeePhotoUrl: string | null;
  callStatus: string | null; result: string | null; remark: string | null;
  source: 'recorded' | 'phone'; createdById: string | null; createdByName: string | null;
  createdAt: string; updatedAt: string; mayEdit: boolean;
}

export interface TaskReport {
  campaign: Omit<CallCampaign, 'calls'>;
  access: { level: 'admin' | 'all' | 'team' | 'own'; mayManage: boolean; mayRecord: boolean; note: string | null };
  totals: Figures;
  people: TaskPerson[];
  customers: TaskCustomer[];
  calls: TaskCall[];
  capped: boolean;
}

export interface EmpOption { id: string; name: string; code: string | null }

export const empLabel = (e: { name: string; code?: string | null }) => (e.code ? `${e.name} (${e.code})` : e.name);
