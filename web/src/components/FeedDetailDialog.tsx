import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, Stack, Tooltip, Typography,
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
  actor?: string; actorPhoto?: string | null; occurredAt?: string;
  changes?: Change[]; context?: Record<string, string>;
  link?: string | null; remark?: string | null;
  photos?: string[];
}

const ENTITY_LABEL: Record<string, string> = {
  visit_plan: 'Site Visit plan', agency: 'Agency', booking: 'Booking', appointment: 'Appointment',
  customer_lead: 'Customer', office_visit: 'Office visit', agency_location: 'Agency location',
};
const ACTION_COLOR: Record<string, any> = { create: 'success', update: 'info', delete: 'error' };

const fmtDT = (d?: string) => formatDateTime(d);

/**
 * รายละเอียดของรายการใน Activity Feed
 * feed บอกแค่ "Changed: outcome" — ตรงนี้โชว์ว่าเปลี่ยนจากอะไรเป็นอะไร พร้อมบริบทของงาน
 */
export default function FeedDetailDialog({ feedId, onClose }: { feedId: string | null; onClose: () => void }) {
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
  const context = Object.entries(data?.context ?? {});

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
                        <Typography variant="body2" sx={{ color: 'text.disabled', textDecoration: 'line-through' }}>
                          {c.before}
                        </Typography>
                        <ArrowForwardIcon sx={{ fontSize: 15, color: 'text.disabled' }} />
                        <Typography variant="body2" fontWeight={700}>{c.after}</Typography>
                      </Stack>
                    </Box>
                  ))}
                </Stack>
              </>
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

            {changes.length === 0 && context.length === 0 && !data.remark && (
              <Typography variant="body2" color="text.secondary">No further detail was recorded for this entry.</Typography>
            )}
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        {data?.link && (
          <Button startIcon={<OpenInNewIcon />} sx={{ mr: 'auto' }}
            onClick={() => { navigate(data.link!); onClose(); }}>
            Open
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
