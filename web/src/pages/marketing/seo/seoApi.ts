/** The SEO report's calls to the server (api/src/seo-ranking/seo-ranking.controller.ts). */
import { api } from '../../../api/client';
import type { Keyword, SeoMeta, Sheet, WeekResult } from './seoRanking';

export const seoApi = {
  meta: () => api.get<SeoMeta>('/seo-ranking/meta').then((r) => r.data),
  week: (weekTo: string) => api.get<WeekResult>(`/seo-ranking/weeks/${weekTo}`).then((r) => r.data),
  sheet: (weekTo: string) => api.get<{ name: string; sheet: Sheet }>(`/seo-ranking/weeks/${weekTo}/sheet`).then((r) => r.data),
  /** The file and the name the server gave it (Content-Disposition). */
  excel: (weekTo: string) => api.get<Blob>(`/seo-ranking/weeks/${weekTo}/excel`, { responseType: 'blob' }).then((r) => {
    const cd = String(r.headers?.['content-disposition'] ?? '');
    return { blob: r.data, name: /filename="([^"]+)"/.exec(cd)?.[1] ?? `seo-ranking-${weekTo}.xlsx` };
  }),
  run: (weekTo?: string) => api.post<{ status: string; weekTo: string; error?: string }>('/seo-ranking/run', weekTo ? { weekTo } : {}).then((r) => r.data),
  keywords: () => api.get<Keyword[]>('/seo-ranking/keywords').then((r) => r.data),
  addKeyword: (keyword: string) => api.post<Keyword>('/seo-ranking/keywords', { keyword }).then((r) => r.data),
  removeKeyword: (id: string) => api.delete(`/seo-ranking/keywords/${id}`).then((r) => r.data),
};
