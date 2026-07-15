import { api } from './client';

export interface AgencyLoc {
  id: string;
  code: string;
  name: string;
  province?: string | null;
  zone?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationLink?: string | null;
  geocodeSource?: string | null;
  verificationStatus?: string | null;
  lastVerifiedAt?: string | null;
  verifiedById?: string | null;
  verifiedByName?: string | null;
  verificationRemark?: string | null;
  isDuplicate?: boolean;
  googleMapUrl?: string | null;
}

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

export interface VerifyResult {
  agency: { id: string; code: string; name: string; latitude?: number | null; longitude?: number | null; googleMapUrl?: string | null };
  candidate: GeocodeCandidate | null;
  suggestedStatus: string;
}

export interface DuplicateCluster {
  latitude: number;
  longitude: number;
  count: number;
  googleMapUrl: string;
  agencies: { id: string; code: string; name: string; province?: string | null; zone?: string | null }[];
}

export interface SuspiciousRow {
  id: string; code: string; name: string;
  province?: string | null; zone?: string | null; address?: string | null;
  latitude?: number | null; longitude?: number | null;
  googleMapUrl?: string | null;
  geocodeSource?: string | null; verificationStatus?: string | null;
  /** shared_coordinate | checkin_far | auto_geocoded | no_coordinate */
  reasons: string[];
  sharedWith: number;
  visits: number;
  checkins: number;
  medianDistanceMeters: number | null;
  maxDistanceMeters: number | null;
  lastVisit?: string | null;
  score: number;
}
export interface SuspiciousResult {
  summary: { sharedCoordPoints: number; agenciesOnSharedCoords: number; biggestCluster: number; suspicious: number };
  rows: SuspiciousRow[];
}

export interface LocHistory {
  id: string; agencyId: string; action: string;
  oldLatitude?: number | null; oldLongitude?: number | null;
  newLatitude?: number | null; newLongitude?: number | null;
  distanceMeters?: number | null; status?: string | null; reason?: string | null;
  updatedByName?: string | null; createdAt: string;
}

export const STATUS_META: Record<string, { label: string; color: string }> = {
  not_verified: { label: 'Not verified', color: '#94A3B8' },
  verified: { label: 'Verified', color: '#16A34A' },
  need_review: { label: 'Needs review', color: '#D97706' },
  incorrect: { label: 'Incorrect', color: '#DC2626' },
  updated: { label: 'Updated', color: '#2563EB' },
  not_found: { label: 'Not found', color: '#B91C1C' },
};

export const agencyLocationApi = {
  list: (params: Record<string, string>) =>
    api.get<{ total: number; page: number; pageSize: number; items: AgencyLoc[] }>('/agency-locations', { params }).then((r) => r.data),
  verify: (id: string) => api.post<VerifyResult>('/agency-locations/verify', { id }).then((r) => r.data),
  accept: (dto: { id: string; latitude: number; longitude: number; googleMapUrl?: string; formattedAddress?: string }) =>
    api.post<AgencyLoc>('/agency-locations/accept', dto).then((r) => r.data),
  reject: (id: string, remark?: string) => api.post<AgencyLoc>('/agency-locations/reject', { id, remark }).then((r) => r.data),
  update: (dto: { id: string; latitude: number; longitude: number; remark?: string }) =>
    api.post<AgencyLoc>('/agency-locations/update', dto).then((r) => r.data),
  bulkVerify: (ids: string[]) =>
    api.post<{ total: number; verified: number; needReview: number; incorrect: number; notFound: number; results: any[] }>('/agency-locations/bulk-verify', { ids }).then((r) => r.data),
  duplicates: () => api.get<DuplicateCluster[]>('/agency-locations/duplicates').then((r) => r.data),
  suspicious: (limit = 100) =>
    api.get<SuspiciousResult>('/agency-locations/suspicious', { params: { limit } }).then((r) => r.data),
  history: (id: string) => api.get<LocHistory[]>(`/agency-locations/history/${id}`).then((r) => r.data),
  exportUrl: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return `/api/agency-locations/export${qs ? '?' + qs : ''}`;
  },
};
