/** The SEO report's calls to the server (api/src/seo-ranking/seo-ranking.controller.ts). */
import { api } from '../../../api/client';
import type { ImportPreview, ImportSaved, ImportSpans, Keyword, SeoMeta, Sheet, WeekResult } from './seoRanking';

/** The report file and, when typed, the two spans, as the import route takes them. */
function importForm(file: File, spans?: Partial<ImportSpans>, dryRun = false) {
  const fd = new FormData();
  fd.append('file', file);
  if (dryRun) fd.append('dryRun', '1');
  for (const [k, v] of Object.entries(spans ?? {})) if (v) fd.append(k, v);
  return fd;
}
const multipart = { headers: { 'Content-Type': 'multipart/form-data' } };

export const seoApi = {
  meta: () => api.get<SeoMeta>('/seo-ranking/meta').then((r) => r.data),
  week: (weekTo: string) => api.get<WeekResult>(`/seo-ranking/weeks/${weekTo}`).then((r) => r.data),
  sheet: (weekTo: string) => api.get<{ name: string; sheet: Sheet }>(`/seo-ranking/weeks/${weekTo}/sheet`).then((r) => r.data),
  /** The file and the name the server gave it (Content-Disposition). */
  excel: (weekTo: string) => api.get<Blob>(`/seo-ranking/weeks/${weekTo}/excel`, { responseType: 'blob' }).then((r) => {
    const cd = String(r.headers?.['content-disposition'] ?? '');
    return { blob: r.data, name: /filename="([^"]+)"/.exec(cd)?.[1] ?? `seo-ranking-${weekTo}.xlsx` };
  }),
  /** Reads the report file and says what it found; nothing is saved. */
  previewImport: (file: File, spans?: Partial<ImportSpans>) =>
    api.post<ImportPreview>('/seo-ranking/import', importForm(file, spans, true), multipart).then((r) => r.data),
  /** Saves the report as its week, marked Imported. */
  saveImport: (file: File, spans: ImportSpans) =>
    api.post<ImportSaved>('/seo-ranking/import', importForm(file, spans), multipart).then((r) => r.data),
  run: (weekTo?: string) => api.post<{ status: string; weekTo: string; error?: string }>('/seo-ranking/run', weekTo ? { weekTo } : {}).then((r) => r.data),
  keywords: () => api.get<Keyword[]>('/seo-ranking/keywords').then((r) => r.data),
  addKeyword: (keyword: string) => api.post<Keyword>('/seo-ranking/keywords', { keyword }).then((r) => r.data),
  removeKeyword: (id: string) => api.delete(`/seo-ranking/keywords/${id}`).then((r) => r.data),
};
