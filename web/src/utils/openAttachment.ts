import { api, errMsg } from '../api/client';
import { toast } from '../components/toast';

/** Fetched with your token and opened as a blob - the stored file is never a public link. */
export async function openAttachment(f: { id: string }) {
  try {
    const r = await api.get(`/attachments/file/${f.id}`, { responseType: 'blob' });
    const url = URL.createObjectURL(r.data as Blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { toast.error(errMsg(e)); }
}
