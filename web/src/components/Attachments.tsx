import { useCallback, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, IconButton, Link, Stack, Tooltip, Typography } from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import { confirmAction } from './confirm';
import StaffName from './StaffName';

/**
 * Files on a record (owner, 2026-10-02 — stage 2 of management's 137 requests).
 *
 * "Attach a photo or a file" is asked for on seventeen different screens, and the system had eight
 * separate ways of doing it. This is the shared one: drop it on any page and that record can carry
 * files. Everything is private — a file opens through the server with your token, never a public
 * link — so nothing here can be reached by guessing a URL.
 *
 *   <Attachments entity="visit_plan" id={plan.id} />
 */

/**
 * Must match ATTACHABLE in api/src/attachments/attachments.rules.ts. The server is the authority —
 * it refuses a kind it does not know, and each kind there says who may read the record — so a name
 * added here and not there simply fails, which is the safe direction for the two to disagree in.
 */
export type AttachEntity =
  | 'visit_plan' | 'agency_promotion' | 'promotion_template' | 'task' | 'conversation_log'
  | 'expense' | 'document' | 'notification_template' | 'booking'
  | 'advertising_request'
  // FRS 2026-10-19 FR-05: the evidence behind a rating. A help request keeps its own uploader.
  | 'sale_assessment'
  // A reusable set of terms — beside `promotion_template`, which is the set of offers.
  | 'promotion_terms_template'
  // A marketing material request: the agency's letter, and the proof it was handed over.
  | 'material_request'
  // An approval request and a leave request (2026-11-18) - see ATTACHABLE on the server.
  | 'approval_request'
  | 'leave_request'
  // Marketing Center phase 3 (2026-11-27): the image each ad in a draft will show.
  | 'ad_draft'
  // A creative in the Marketing library (2026-11-27): its images and videos.
  | 'creative_asset'
  // Company Documents and Meetings on the Management page (2026-11-30).
  | 'company_document'
  | 'meeting'
  // Materials inventory (#34, 2026-12-15): item photos, asset photos, damage photos.
  | 'posm_item'
  | 'inventory_asset'
  | 'inventory_damage'
  // A Content Planner item (2026-12-30): its photos and design files.
  | 'marketing_content';

interface AttachmentRow {
  id: string;
  name: string;
  contentType?: string | null;
  size: number;
  uploadedById?: string | null;
  uploadedByName?: string | null;
  createdAt: string;
}

const MAX_MB = 20;
const prettySize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

export default function Attachments({
  entity, id, readOnly = false, label = 'Files', dense = false, onChanged,
}: {
  entity: AttachEntity;
  id: string;
  /** View only — no upload or delete button. */
  readOnly?: boolean;
  label?: string;
  dense?: boolean;
  /** Called after a file is added or removed - for a page that shows a count somewhere else. */
  onChanged?: () => void;
}) {
  const [rows, setRows] = useState<AttachmentRow[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) { setRows([]); return; }
    setErr('');
    api.get<AttachmentRow[]>(`/attachments/${entity}/${id}`)
      .then((r) => setRows(r.data ?? []))
      .catch((e) => { setRows([]); setErr(errMsg(e)); });
  }, [entity, id]);
  useEffect(load, [load]);

  const upload = async (f: File) => {
    if (f.size > MAX_MB * 1024 * 1024) { toast.error(`Each file must be under ${MAX_MB} MB`); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      await api.post(`/attachments/${entity}/${id}`, fd);
      load(); onChanged?.();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  /** Fetched with your token and opened as a blob, so the stored file is never a public link. */
  const open = async (row: AttachmentRow) => {
    try {
      const r = await api.get(`/attachments/file/${row.id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data as Blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast.error(errMsg(e)); }
  };

  const remove = async (row: AttachmentRow) => {
    const ok = await confirmAction({
      title: `Remove ${row.name}?`,
      message: 'It will no longer be listed on this record.',
      confirmLabel: 'Remove', destructive: true,
    });
    if (!ok) return;
    try { await api.delete(`/attachments/file/${row.id}`); load(); onChanged?.(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: dense ? 0.5 : 1 }}>
        <Typography variant={dense ? 'caption' : 'subtitle2'} fontWeight={700}>
          {label}{rows ? ` (${rows.length})` : ''}
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        {!readOnly && id && (
          <Button component="label" size="small" variant="outlined" startIcon={<AttachFileIcon />} disabled={busy}>
            {busy ? 'Adding…' : 'Attach'}
            <input hidden type="file" onChange={(e) => {
              const f = e.target.files?.[0]; e.target.value = '';
              if (f) upload(f);
            }} />
          </Button>
        )}
      </Stack>

      {rows === null ? (
        <CircularProgress size={16} />
      ) : err ? (
        <Typography variant="caption" color="error">{err}</Typography>
      ) : rows.length === 0 ? (
        <Typography variant="caption" color="text.disabled">
          {readOnly ? 'No files' : 'No files yet'}
        </Typography>
      ) : (
        <Stack spacing={0.25}>
          {rows.map((r) => (
            <Stack key={r.id} direction="row" alignItems="center" spacing={1}>
              <Link component="button" type="button" underline="hover" onClick={() => open(r)} sx={{ textAlign: 'left' }}>
                <Typography variant="body2" component="span">{r.name}</Typography>
              </Link>
              <Typography variant="caption" color="text.disabled">
                {prettySize(r.size)}{r.uploadedByName ? <> · <StaffName name={r.uploadedByName} userId={r.uploadedById} inline variant="caption" color="text.disabled" size={16} /></> : ''}
              </Typography>
              <Box sx={{ flexGrow: 1 }} />
              {!readOnly && (
                <Tooltip title="Remove this file">
                  <IconButton size="small" aria-label={`Remove ${r.name}`} onClick={() => remove(r)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          ))}
        </Stack>
      )}
    </Box>
  );
}
