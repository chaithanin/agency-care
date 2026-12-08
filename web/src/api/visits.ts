import { api } from './client';

/**
 * Phase 4 · Visit — the combined record set, the computed Last Visit, and private photo access.
 * Read-only: the existing /office-visits endpoints still own writing a visit.
 */

/** The types stored on an office visit. Add Visit offers the first five; the last three are earlier ones. */
export const VISIT_TYPES = [
  'new_customer_by_agency', 'old_customer', 'agency_visit', 'orientation', 'new_agency',
  'site_visit', 'customer_visit', 'other',
] as const;
export type VisitType = (typeof VISIT_TYPES)[number];

/** Types Add Visit offered until 2026-12-08. No longer offered; the visits that have them keep them. */
export const EARLIER_VISIT_TYPES: readonly VisitType[] = ['site_visit', 'customer_visit', 'other'];

export const VISIT_TYPE_LABEL: Record<VisitType, string> = {
  new_customer_by_agency: 'New Customer by Agency',
  old_customer: 'Old Customer',
  orientation: 'Orientation',
  new_agency: 'New Agency',
  agency_visit: 'Agency Visits Us',
  site_visit: 'Site Visit',
  customer_visit: 'Customer Visit',
  other: 'Other',
};

export type VisitField = 'agencyId' | 'agencyStaffId' | 'customerName' | 'projectId' | 'unitNo' | 'discussionTopics' | 'newAgencyName';

export const FIELD_LABEL: Record<VisitField, string> = {
  agencyId: 'Agency',
  agencyStaffId: 'Agent',
  customerName: 'Customer',
  projectId: 'Project',
  unitNo: 'Unit',
  discussionTopics: 'Discussion topic',
  newAgencyName: 'New agency name',
};

/**
 * The same table the server enforces (`api/src/office-visit/visit-fields.rules.ts`). The form uses
 * it to decide what to show — and to CLEAR what it hides, so what is on screen and what is sent
 * always agree. The server applies it again regardless; this copy is for the person, not for safety.
 */
export const TYPE_RULES: Record<VisitType, { required: VisitField[]; hidden: VisitField[] }> = {
  new_customer_by_agency: { required: ['agencyId', 'customerName'], hidden: [] },
  old_customer: { required: ['customerName'], hidden: [] },
  orientation: { required: ['agencyId'], hidden: ['customerName', 'unitNo'] },
  new_agency: { required: ['newAgencyName'], hidden: ['customerName', 'unitNo'] },
  agency_visit: { required: ['agencyId'], hidden: ['customerName', 'unitNo'] },
  site_visit: { required: ['customerName', 'projectId'], hidden: ['agencyStaffId'] },
  customer_visit: { required: ['customerName'], hidden: ['unitNo'] },
  other: { required: ['discussionTopics'], hidden: ['agencyId', 'customerName', 'projectId'] },
};

/** A hidden Agency takes its Agent with it — an agent without an agency means nothing. */
export function hiddenFor(type: VisitType): VisitField[] {
  const hidden = [...TYPE_RULES[type].hidden];
  if (hidden.includes('agencyId') && !hidden.includes('agencyStaffId')) hidden.push('agencyStaffId');
  return hidden;
}

export function isHidden(type: VisitType, field: VisitField): boolean {
  return hiddenFor(type).includes(field);
}

export function isRequired(type: VisitType, field: VisitField): boolean {
  return TYPE_RULES[type].required.includes(field);
}

export interface VisitPhoto {
  /** New photos: a private object path served through the API. */
  path?: string;
  /** Photos uploaded before this phase: a public URL that keeps working. */
  url?: string;
  name?: string;
  caption?: string | null;
  type?: string;
  size?: number;
}

export interface VisitRecord {
  id: string;
  source: 'office_visit' | 'visit_plan';
  at: string;
  visitNo?: string | null;
  visitType?: VisitType | string | null;
  visitTypeLabel: string;
  status: string;
  by?: string | null;
  agencyId?: string | null;
  agencyName?: string | null;
  agentName?: string | null;
  customerName?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  unitNo?: string | null;
  note?: string | null;
  feedback?: string | null;
  nextAction?: string | null;
  nextVisitDate?: string | null;
  discussionTopics: string[];
  photos: VisitPhoto[];
  photoCount: number;
  bookingId?: string | null;
  /** What was written about it, in one text (api/src/common/written-report.ts). */
  written?: string | null;
}

export interface LastVisit {
  at: string;
  source: 'office_visit' | 'checkin' | 'recorded_before_the_system';
  by?: string | null;
  discussed?: string | null;
  feedback?: string | null;
  nextAction?: string | null;
  followUpAt?: string | null;
  visitId?: string | null;
}

export const visitsApi = {
  list: (params: {
    search?: string; visitType?: string; saleId?: string; agencyId?: string;
    projectId?: string; from?: string; to?: string; includePlanned?: string; limit?: number;
  } = {}) =>
    api
      .get<{ rows: VisitRecord[]; counts: { total: number; logged: number; planned: number; withPhotos: number } }>(
        '/visit-records', { params },
      )
      .then((r) => r.data),

  lastVisit: (agencyId: string) =>
    api
      .get<{ agencyId: string; lastVisit: LastVisit | null; computed: boolean }>(
        `/visit-records/agency/${agencyId}/last-visit`,
      )
      .then((r) => r.data),

  /** Photos go to the PRIVATE bucket; only the object path comes back, never a public URL. */
  uploadPhoto: (file: File, caption?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (caption) form.append('caption', caption);
    return api.post<VisitPhoto>('/visit-records/photos', form).then((r) => r.data);
  },

  /**
   * One photo, fetched with the token and handed back as a blob URL. A photo from before this phase
   * carries a public `url` and is used as it is; a private one is never directly reachable.
   */
  photoUrl: async (visitId: string, photo: VisitPhoto, download = false): Promise<string> => {
    if (!photo.path) return photo.url ?? '';
    const res = await api.get(`/visit-records/${visitId}/photo`, {
      params: { path: photo.path, ...(download ? { download: '1' } : {}) },
      responseType: 'blob',
    });
    return URL.createObjectURL(res.data as Blob);
  },
};
