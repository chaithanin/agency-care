import { useEffect, useState } from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { respondio } from '../api/respondio';
import { formatDateTime } from '../utils/format';
import { ListSkeleton } from './Skeletons';

/** Lead 360 "Conversations" tab — respond.io messages for contacts matched to this lead. Manager-only. */
export default function LeadConversationsTab({ leadId }: { leadId: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof respondio.leadConversations>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    respondio.leadConversations(leadId)
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setErr(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [leadId]);

  if (loading) return <ListSkeleton rows={4} />;
  if (err) return <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>Conversations are available to managers only.</Typography>;
  if (!data || data.contacts.length === 0) {
    return <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>No respond.io conversations matched to this customer yet.</Typography>;
  }

  return (
    <Box>
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mb={1.5}>
        {data.contacts.map((c) => (
          <Chip key={c.id} size="small" label={`${c.name}${c.sources.length ? ` · ${c.sources.join('/')}` : ''}`}
            color={c.status === 'open' ? 'success' : 'default'} variant="outlined" />
        ))}
      </Stack>
      {data.total > data.messages.length && (
        <Typography variant="body2" color="text.secondary" mb={1}>The newest {data.messages.length.toLocaleString('en-US')} of {data.total.toLocaleString('en-US')} messages.</Typography>
      )}
      <Stack spacing={0.75} sx={{ maxHeight: 480, overflowY: 'auto' }}>
        {data.messages.map((m) => (
          <Box key={m.id} sx={{ alignSelf: m.traffic === 'outgoing' ? 'flex-end' : 'flex-start', maxWidth: '85%',
            p: 1, borderRadius: 1.5, bgcolor: m.traffic === 'outgoing' ? 'primary.light' : 'action.selected' }}>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{m.text || `[${m.type ?? 'message'}]`}</Typography>
            <Typography variant="caption" color="text.secondary">{formatDateTime(m.sentAt)}</Typography>
          </Box>
        ))}
        {data.messages.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No messages synced.</Typography>}
      </Stack>
    </Box>
  );
}
