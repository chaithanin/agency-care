import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, Paper, Skeleton, Stack, Typography } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import EventAvailableRoundedIcon from '@mui/icons-material/EventAvailableRounded';
import { visitsApi, type LastVisit } from '../api/visits';
import { formatDate } from '../utils/format';
import AddVisitDialog from './AddVisitDialog';

// Phase 4 — Last Visit, computed on every read as MAX(office_visits.visit_at,
// visit_checkins.checkin_at). **There is deliberately no field to type it into.**
//
// `agencies.last_visit_at` still exists — it is the date someone recorded before the system did —
// so it is shown only when nothing has been logged, and it is labelled as exactly that, never
// dressed up as a visit that happened in the system.

const SOURCE_LABEL: Record<LastVisit['source'], string> = {
  office_visit: 'From the visit record',
  checkin: 'From a check-in on a planned visit',
  recorded_before_the_system: 'Recorded before the system — no visit has been logged yet',
};

export default function AgencyLastVisitCard({ agencyId }: { agencyId: string }) {
  const [last, setLast] = useState<LastVisit | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    visitsApi.lastVisit(agencyId)
      .then((r) => setLast(r.lastVisit))
      .catch(() => setLast(null))
      .finally(() => setLoading(false));
  }, [agencyId]);

  useEffect(() => { load(); }, [load]);

  const Row = ({ label, value }: { label: string; value?: string | null }) =>
    !value ? null : (
      <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
        <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>{value}</Typography>
      </Stack>
    );

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <EventAvailableRoundedIcon fontSize="small" color="action" />
        <Typography variant="subtitle2" fontWeight={700}>Last Visit</Typography>
        <Chip size="small" variant="outlined" label="computed · not editable" />
        <Box sx={{ flexGrow: 1 }} />
        <Button size="small" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>Add information</Button>
      </Stack>

      {loading ? (
        <Skeleton variant="rectangular" height={88} />
      ) : !last ? (
        <Typography variant="body2" color="text.secondary">
          No visit has been logged for this agency yet.
        </Typography>
      ) : (
        <Box>
          <Typography variant="h6" fontWeight={800}>{formatDate(last.at)}</Typography>
          <Typography variant="caption" color="text.secondary">{SOURCE_LABEL[last.source]}</Typography>
          <Box sx={{ mt: 1 }}>
            <Row label="Visited by" value={last.by} />
            <Row label="Discussed" value={last.discussed} />
            <Row label="Agency feedback" value={last.feedback} />
            <Row label="Next action" value={last.nextAction} />
            <Row label="Follow-up" value={last.followUpAt ? formatDate(last.followUpAt) : null} />
          </Box>
        </Box>
      )}

      <AddVisitDialog
        open={adding} agencyId={agencyId}
        onCancel={() => setAdding(false)}
        onSaved={() => { setAdding(false); load(); }}
      />
    </Paper>
  );
}
