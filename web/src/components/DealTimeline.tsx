import { useEffect, useState } from 'react';
import { Box, Typography, Stack, Chip } from '@mui/material';
import PersonAddRoundedIcon from '@mui/icons-material/PersonAddRounded';
import HandshakeRoundedIcon from '@mui/icons-material/HandshakeRounded';
import AssignmentIndRoundedIcon from '@mui/icons-material/AssignmentIndRounded';
import CallRoundedIcon from '@mui/icons-material/CallRounded';
import ChatRoundedIcon from '@mui/icons-material/ChatRounded';
import EmailRoundedIcon from '@mui/icons-material/EmailRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import CancelRoundedIcon from '@mui/icons-material/CancelRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import { ListSkeleton } from './Skeletons';
import LoadError from './LoadError';

interface TL {
  id: string; entity: string; entityId: string; type: string; message: string;
  actorName?: string | null; createdAt: string;
}

// type → icon + color (append-only timeline events จาก Workflow Engine)
const META: Record<string, { icon: React.ElementType; color: string }> = {
  lead_created: { icon: PersonAddRoundedIcon, color: '#2563eb' },
  deal_created: { icon: HandshakeRoundedIcon, color: '#059669' },
  assigned: { icon: AssignmentIndRoundedIcon, color: '#7c3aed' },
  call: { icon: CallRoundedIcon, color: '#0891b2' },
  line: { icon: ChatRoundedIcon, color: '#06C755' },
  email: { icon: EmailRoundedIcon, color: '#d97706' },
  visit: { icon: EventRoundedIcon, color: '#2563eb' },
  meeting: { icon: EventRoundedIcon, color: '#4f46e5' },
  status_changed: { icon: SwapHorizRoundedIcon, color: '#6b7890' },
  closed_lost: { icon: CancelRoundedIcon, color: '#dc2626' },
  reopened: { icon: ReplayRoundedIcon, color: '#059669' },
};

export default function DealTimeline({ entity, entityId }: { entity: 'lead' | 'deal'; entityId: string }) {
  const [rows, setRows] = useState<TL[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.get<TL[]>('/automation/timeline', { params: { entity, id: entityId } })
      .then((r) => { if (alive) setRows(r.data ?? []); })
      .catch((e) => { if (alive) { setRows([]); setError(errMsg(e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entity, entityId, reload]);

  return (
    <Box sx={{ mt: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <HistoryRoundedIcon fontSize="small" color="action" />
        <Typography variant="subtitle2" fontWeight={700}>Timeline</Typography>
        <Chip size="small" variant="outlined" label="Append-only" sx={{ height: 18, fontSize: 10 }} />
      </Stack>

      {loading ? (
        <ListSkeleton rows={3} />
      ) : error ? (
        <LoadError compact what="the timeline" error={error} onRetry={() => setReload((n) => n + 1)} />
      ) : rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No timeline events yet — created automatically as the lead progresses.</Typography>
      ) : (
        <Box sx={{ position: 'relative', pl: 0.5 }}>
          {rows.map((r, i) => {
            const m = META[r.type] ?? { icon: HistoryRoundedIcon, color: '#6b7890' };
            const Icon = m.icon;
            const last = i === rows.length - 1;
            return (
              <Stack key={r.id} direction="row" spacing={1.5} sx={{ position: 'relative' }}>
                {/* rail */}
                <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <Box sx={{ width: 30, height: 30, borderRadius: '50%', flex: 'none', display: 'grid', placeItems: 'center',
                    bgcolor: `${m.color}1A`, color: m.color, border: '1px solid', borderColor: `${m.color}55` }}>
                    <Icon sx={{ fontSize: 17 }} />
                  </Box>
                  {!last && <Box sx={{ width: 2, flex: 1, minHeight: 14, bgcolor: 'divider', my: 0.3 }} />}
                </Box>
                {/* content */}
                <Box sx={{ pb: last ? 0 : 1.6, pt: 0.4, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600} sx={{ lineHeight: 1.35 }}>{r.message}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {formatDateTime(r.createdAt)}{r.actorName ? ` · ${r.actorName}` : ''}
                  </Typography>
                </Box>
              </Stack>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
