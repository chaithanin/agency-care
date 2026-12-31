import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import WrittenReport from '../../components/WrittenReport';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { formatDateTime } from '../../utils/format';
import { withoutEmptyFields } from '../../utils/shownValue';

/** One entry of the customer's story, as `GET /online-sale/leads/:id/history` sends it (api lead-journey.ts). */
interface Entry { at: string; how: string; by: string | null; text: string | null; kind: 'contact' | 'note' | 'chat' | 'appointment' | 'assigned' | 'arrived' }
interface History { max: number; origin: string; entries: Entry[] }

const KIND: Record<Entry['kind'], { label: string; color: 'primary' | 'default' | 'success' | 'info' | 'secondary' | 'warning' }> = {
  contact: { label: 'Contact', color: 'primary' },
  note: { label: 'Note', color: 'default' },
  chat: { label: 'Chat', color: 'info' },
  appointment: { label: 'Appointment', color: 'success' },
  assigned: { label: 'Seller', color: 'secondary' },
  arrived: { label: 'Arrived', color: 'warning' },
};

/**
 * Everything that happened with one online customer, newest first (2026-12-10): every call, visit, note
 * and Zoho entry, each day of chat in WhatsApp, the Unified Inbox and respond.io, the appointments and
 * every change of seller. The customer page has the full texts and the conversations themselves.
 */
export default function LeadHistoryDialog({ lead, onClose }: { lead: { id: string; name: string } | null; onClose: () => void }) {
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!lead) return;
    let live = true;
    setData(null); setError(null);
    api.get<History>(`/online-sale/leads/${encodeURIComponent(lead.id)}/history`)
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(e); });
    return () => { live = false; };
  }, [lead, tick]);

  return (
    <Dialog open={!!lead} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle>History of {lead?.name}</DialogTitle>
      <DialogContent dividers>
        {error ? <LoadError what="the history" error={errMsg(error)} onRetry={() => setTick((t) => t + 1)} />
          : !data ? <ListSkeleton rows={5} />
            : (
              <Stack gap={1.5}>
                {data.entries.length >= data.max && (
                  <Typography variant="body2" color="text.secondary">The newest {data.max} entries are shown; the customer page has all of them.</Typography>
                )}
                {data.entries.map((e, i) => (
                  <Box key={`${e.at}-${i}`} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '150px 1fr' }, gap: 1, pb: 1.5, borderBottom: 1, borderColor: 'divider' }}>
                    <Box>
                      <Typography variant="body2" fontWeight={600}>{formatDateTime(e.at)}</Typography>
                      <Chip size="small" variant="outlined" color={KIND[e.kind].color} label={KIND[e.kind].label} sx={{ mt: 0.25 }} />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body1" fontWeight={700}>{e.how}{e.by ? <Typography component="span" variant="body2" color="text.secondary"> · {e.by}</Typography> : null}</Typography>
                      {/* without the "Buyer type: null." respond.io's AI Agent leaves in a note (2026-12-29) */}
                      {withoutEmptyFields(e.text) && <WrittenReport text={withoutEmptyFields(e.text)} fontSize={15} lines={4} />}
                    </Box>
                  </Box>
                ))}
              </Stack>
            )}
      </DialogContent>
      <DialogActions>
        {lead && <Button component={RouterLink} to={`/customers/${lead.id}`}>Open the customer</Button>}
        <Button variant="contained" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
