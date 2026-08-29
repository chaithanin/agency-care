import { api } from './client';

export interface LeadPhoto {
  id: string;                 // record id
  createdAt: string;
  data: { path: string; name?: string; type?: string; size?: number; uploadedByName?: string };
}

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB per photo
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';
const OK_TYPE = /^image\/(jpe?g|png|webp)$/i;

/** Client-side guard mirroring the server (type + 2 MB). Returns an error string, or null if OK. */
export function validatePhoto(file: File): string | null {
  if (!OK_TYPE.test(file.type)) return `${file.name}: only JPG, PNG or WEBP images are allowed`;
  if (file.size > MAX_PHOTO_BYTES) return `${file.name}: exceeds the 2 MB limit`;
  return null;
}

/** Upload one image to the private bucket → returns the stored object descriptor. */
export async function uploadLeadPhoto(file: File): Promise<{ path: string; name: string; type: string; size: number }> {
  const fd = new FormData();
  fd.append('file', file);
  const { data } = await api.post('/customer-leads/photo-upload', fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

/** Persist an uploaded photo as a `photo` record on a lead. */
export async function createLeadPhotoRecord(
  leadId: string,
  data: { path: string; name?: string; type?: string; size?: number; uploadedByName?: string },
): Promise<LeadPhoto> {
  const res = await api.post(`/customer-leads/${leadId}/records`, { kind: 'photo', data });
  return res.data;
}

export async function listLeadPhotos(leadId: string): Promise<LeadPhoto[]> {
  const { data } = await api.get<LeadPhoto[]>(`/customer-leads/${leadId}/records`, { params: { kind: 'photo' } });
  return data ?? [];
}

export async function deleteLeadPhoto(recordId: string): Promise<void> {
  await api.delete(`/customer-leads/records/${recordId}`);
}

/** Authenticated fetch of a photo's bytes → object URL (private objects can't load via a bare <img src>). */
export async function fetchLeadPhotoObjectUrl(recordId: string): Promise<string> {
  const res = await api.get(`/customer-leads/records/${recordId}/photo`, { responseType: 'blob' });
  return URL.createObjectURL(res.data as Blob);
}
