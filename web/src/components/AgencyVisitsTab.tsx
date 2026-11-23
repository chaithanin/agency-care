import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Link as RouterLink } from 'react-router-dom';
import { errMsg } from '../api/client';
import { visitsApi, type VisitRecord } from '../api/visits';
import { useAuth } from '../auth/AuthContext';
import AddVisitDialog from './AddVisitDialog';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import PhotoLightbox, { PhotoPill } from './PhotoLightbox';
import { TableSkeletonBlock } from './Skeletons';
import { formatDate } from '../utils/format';

// Phase 4 — the agency's own visits, from the same record set as the Visits page: office visits
// with planned visits folded in. No separate tab for Site Visit Report, Visit Summary or Follow-up,
// because all three read these same records.

export default function AgencyVisitsTab({ agencyId }: { agencyId: string }) {
  const { user } = useAuth();
  const canDownload = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const [rows, setRows] = useState<VisitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<VisitRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await visitsApi.list({ agencyId, limit: 200 });
      setRows(out.rows);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [agencyId]);

  useEffect(() => { void load(); }, [load]);

  if (error) return <LoadError what="this agency's visits" error={error} onRetry={load} />;
  if (loading) return <TableSkeletonBlock rows={4} cols={5} />;

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Visits</Typography>
        <Stack direction="row" spacing={1}>
          <Button
            size="small" endIcon={<OpenInNewIcon />} component={RouterLink}
            to={`/visits?agencyId=${agencyId}`}
          >
            All visits
          </Button>
          <Button size="small" variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>
            Add Visit
          </Button>
        </Stack>
      </Stack>

      {!rows.length ? (
        <EmptyState
          title="No visits yet"
          message="Office visits and planned agency visits both appear here once they are recorded."
          onCreate={() => setAdding(true)} createLabel="Add Visit"
        />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Visited by</TableCell>
                <TableCell>Discussed</TableCell>
                <TableCell>Photos</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.source}-${r.id}`} hover>
                  <TableCell>{formatDate(r.at)}</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      variant={r.source === 'visit_plan' ? 'outlined' : 'filled'}
                      color={r.source === 'visit_plan' ? 'default' : 'primary'}
                      label={r.source === 'visit_plan' ? `${r.status} visit` : r.visitTypeLabel}
                    />
                  </TableCell>
                  <TableCell>{r.by ?? '—'}{r.agentName ? ` · met ${r.agentName}` : ''}</TableCell>
                  <TableCell sx={{ maxWidth: 280 }}>
                    <Typography variant="body2" noWrap>
                      {r.discussionTopics.join(', ') || r.note || '—'}
                    </Typography>
                    {r.feedback && <Typography variant="caption" color="text.secondary" noWrap display="block">{r.feedback}</Typography>}
                  </TableCell>
                  <TableCell><PhotoPill count={r.photoCount} onClick={() => setViewing(r)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <AddVisitDialog open={adding} agencyId={agencyId} onCancel={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} />
      <PhotoLightbox
        open={!!viewing} visitId={viewing?.id ?? ''} photos={viewing?.photos ?? []}
        canDownload={canDownload} title={viewing ? `${viewing.visitTypeLabel} · ${formatDate(viewing.at)}` : undefined}
        onClose={() => setViewing(null)}
      />
    </Box>
  );
}
