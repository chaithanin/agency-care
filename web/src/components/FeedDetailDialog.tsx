import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import PhotoStrip from './PhotoStrip';
import { photoCountLabel } from '../utils/photoStrip';

interface Change { field: string; label: string; before: string; after: string }
interface Detail {
  kind: string; action?: string; entity?: string; title?: string;
  /** The page it came in on, as the feed card says it (api home/feed-facts.rules.ts). */
  from?: string | null;
  actor?: string; actorPhoto?: string | null; occurredAt?: string;
  changes?: Change[]; context?: Record<string, string>;
  /** Fields the edit changed with no value kept: named, never printed as "— → —" (api home/feed-detail.rules.ts). */
  changedFields?: string[];
  link?: string | null; remark?: string | null;
  photos?: string[];
}

const ENTITY_LABEL: Record<string, string> = {
  visit_plan: 'Site Visit plan', agency: 'Agency', booking: 'Booking', appointment: 'Appointment',
  customer_lead: 'Customer', office_visit: 'Office visit', agency_location: 'Agency location', agency_matrix: 'Agency Matrix',
};
const ACTION_COLOR: Record<string, any> = { create: 'success', update: 'info', delete: 'error' };

const fmtDT = (d?: string) => formatDateTime(d);

/**
 * รายละเอียดของรายการใน Activity Feed
 * feed บอกแค่ "Changed: outcome" — ตรงนี้โชว์ว่าเปลี่ยนจากอะไรเป็นอะไร พร้อมบริบทของงาน
 */
export default function FeedDetailDialog({ feedId, onClose, fallbackLink }: {
  feedId: string | null;
  onClose: () => void;
  /** Where "Open the record" goes when the server knows no page for it (the history drawer's map). */
  fallbackLink?: string | null;
}) {
  const navigate = useNavigate();
  const [data, setData] = useState<Detail | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    if (!feedId) { setData(null); setErr(''); return; }
    setLoading(true); setErr(''); setData(null);
    api.get<Detail>(`/home/feed/${feedId}`)
      .then((r) => setData(r.data))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [feedId]);
  useEffect(() => { load(); }, [load]);

  if (!feedId) return null;
  const changes = data?.changes ?? [];
  const changedFields = data?.changedFields ?? [];
  const context = Object.entries(data?.context ?? {});
  const openTo = data?.link || fallbackLink || null;

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', pb: 1 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
          <Avatar src={data?.actorPhoto || undefined} sx={{ width: 40, height: 40 }}>
            {(data?.actor ?? '?').slice(0, 2).toUpperCase()}
          </Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Typography fontWeight={800} noWrap>
              {data?.title || `${data?.action ?? ''} ${ENTITY_LABEL[data?.entity ?? ''] ?? data?.entity ?? ''}`.trim() || 'Activity'}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {data?.actor ?? '—'} · {fmtDT(data?.occurredAt)}
            </Typography>
            {data?.from && (
              <Typography variant="caption" color="text.secondary" display="block">From {data.from}</Typography>
            )}
          </Box>
        </Stack>
        <Tooltip title="Close"><IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton></Tooltip>
      </DialogTitle>

      <DialogContent dividers>
        {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}><CircularProgress /></Box>}
        {err && <LoadError compact what="this activity" error={err} onRetry={load} />}

        {data && (
          <>
            {data.action && (
              <Chip size="small" sx={{ mb: 1.5, fontWeight: 700, textTransform: 'capitalize' }}
                color={ACTION_COLOR[data.action] ?? 'default'} label={data.action} />
            )}

            {/* สิ่งที่เปลี่ยน — หัวใจของ popup นี้ */}
            {changes.length > 0 && (
              <>
                <Typography variant="caption" color="text.secondary" fontWeight={700} display="block" sx={{ mb: 0.75 }}>
                  What changed
                </Typography>
                <Stack spacing={1} sx={{ mb: 2 }}>
                  {changes.map((c) => (
                    <Box key={c.field} sx={{ p: 1.25, borderRadius: 2, bgcolor: 'action.hover' }}>
                      <Typography variant="caption" fontWeight={800} color="text.secondary" display="block">
                        {c.label}
                      </Typography>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.4, flexWrap: 'wrap' }}>
                        {/* a field filled in for the first time is just its new value */}
                        {c.before !== '—' && (
                          <>
                            <Typography variant="body2" sx={{ color: 'text.disabled', textDecoration: 'line-through', overflowWrap: 'anywhere' }}>
                              {c.before}
                            </Typography>
                            <ArrowForwardIcon sx={{ fontSize: 15, color: 'text.disabled' }} />
                          </>
                        )}
                        <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{c.after}</Typography>
                      </Stack>
                    </Box>
                  ))}
                </Stack>
              </>
            )}

            {/* changed, but the record kept no value: say which fields, not "— → —" for each */}
            {changedFields.length > 0 && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700} display="block" sx={{ mb: 0.75 }}>
                  {changes.length ? 'Also updated' : 'Fields updated'}
                </Typography>
                <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.75}>
                  {changedFields.map((f) => <Chip key={f} size="small" variant="outlined" label={f} />)}
                </Stack>
              </Box>
            )}

            {data.remark && <Alert severity="info" sx={{ mb: 2 }}>{data.remark}</Alert>}

            {/* The photos themselves, not a count of them */}
            {!!data.photos?.length && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">
                  {photoCountLabel(data.photos.length)}
                </Typography>
                <PhotoStrip photos={data.photos} size={72} limit={8} label={data.title} />
              </Box>
            )}

            {/* บริบทของงาน */}
            {context.length > 0 && (
              <>
                <Divider sx={{ mb: 1.5 }}>
                  <Typography variant="caption" color="text.secondary">Details</Typography>
                </Divider>
                <Stack spacing={0.6}>
                  {context.map(([k, v]) => (
                    <Stack key={k} direction="row" spacing={1.5} alignItems="flex-start">
                      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 108, flexShrink: 0, pt: 0.2 }}>
                        {k}
                      </Typography>
                      <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{v}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </>
            )}

            {changes.length === 0 && changedFields.length === 0 && context.length === 0 && !data.remark && (
              <Typography variant="body2" color="text.secondary">No further detail was recorded for this entry.</Typography>
            )}

            <Divider sx={{ my: 2 }} />
            <FeedComments feedId={feedId} />
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        {data && openTo && (
          <Button startIcon={<OpenInNewIcon />} sx={{ mr: 'auto' }}
            onClick={() => { navigate(openTo); onClose(); }}>
            Open the record
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

interface Comment {
  id: string; message: string; createdAt: string;
  userId: string | null; userName: string; userPhoto: string | null;
}

/**
 * Comments on one feed item, and the box to add one (owner, 2026-11-10).
 *
 * ── Why the result of posting is shown, not assumed ─────────────────────────
 *
 * The point of this feature is that the person whose work it is finds out. There are three
 * ordinary reasons nobody is told — you commented on your own item, the item has no person on the
 * record (a deposit carries none), or an administrator has the notification switched off — and all
 * three are invisible from here. So the server returns `notified` and this says which happened.
 * Showing "Sent" regardless would be a claim the reader cannot check and is sometimes false.
 */
export function FeedComments({ feedId }: { feedId: string }) {
  const [rows, setRows] = useState<Comment[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    setErr(null);
    api.get<Comment[]>(`/home/feed/${feedId}/comments`)
      .then((r) => setRows(r.data))
      .catch((e) => setErr(errMsg(e)));
  }, [feedId]);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    const msg = text.trim();
    if (!msg) return;
    setBusy(true); setNote(null);
    try {
      const { data } = await api.post<{ id: string; notified: boolean; others?: number }>(
        `/home/feed/${feedId}/comments`, { message: msg },
      );
      setText('');
      // the others are the people already in this conversation: they hear the reply too
      const others = data.others ?? 0;
      const andOthers = others ? ` and ${others} ${others === 1 ? 'person' : 'people'} in this conversation` : '';
      setNote(data.notified
        ? `Posted — the owner of this activity has been notified${andOthers}.`
        : others
          ? `Posted —${andOthers.replace(/^ and/, '')} told. The owner was not: this is your own activity, it has no owner on record, or the notification is switched off.`
          : 'Posted. Nobody was notified: this is your own activity, it has no owner on record, or the notification is switched off.');
      load();
    } catch (e) { setErr(errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <Box>
      <Typography variant="caption" fontWeight={700} color="text.secondary" letterSpacing={0.4}>
        COMMENTS{rows ? ` (${rows.length})` : ''}
      </Typography>

      {err ? <LoadError compact what="the comments" error={err} onRetry={load} />
        : !rows ? <Box sx={{ py: 1 }}><CircularProgress size={18} /></Box>
        : (
          <Stack spacing={1.25} sx={{ mt: 1 }}>
            {rows.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                No comments yet. Ask or answer here: the person who did this is told, and so is
                everybody who writes in this conversation after you.
              </Typography>
            )}
            {rows.map((c) => (
              <Stack key={c.id} direction="row" spacing={1.25} alignItems="flex-start">
                <Avatar src={c.userPhoto ?? undefined} sx={{ width: 28, height: 28, fontSize: 13 }}>
                  {c.userName.slice(0, 1)}
                </Avatar>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600} component="span">{c.userName}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{fmtDT(c.createdAt)}</Typography>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{c.message}</Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        )}

      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="flex-start">
        <TextField
          size="small" fullWidth multiline maxRows={4} placeholder="Write a comment…"
          value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
          // Enter sends, Shift+Enter makes a new line — the shape every chat box in this app uses.
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
        />
        <Button variant="contained" onClick={() => void send()} disabled={busy || !text.trim()}>Send</Button>
      </Stack>
      {note && <Alert severity={note.startsWith('Posted —') ? 'success' : 'info'} sx={{ mt: 1 }} onClose={() => setNote(null)}>{note}</Alert>}
    </Box>
  );
}
