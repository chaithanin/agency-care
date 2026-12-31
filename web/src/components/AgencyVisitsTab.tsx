import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Link as RouterLink } from 'react-router-dom';
import { errMsg } from '../api/client';
import { visitsApi, type VisitRecord } from '../api/visits';
import { useAuth } from '../auth/AuthContext';
import { usePageState } from '../hooks/usePageState';
import AddVisitDialog from './AddVisitDialog';
import VisitTypeChip from './VisitTypeChip';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import PhotoLightbox, { PhotoPill } from './PhotoLightbox';
import SearchField, { NoMatchRow, useTextFilter } from './SearchField';
import { TableSkeletonBlock } from './Skeletons';
import WrittenReport from './WrittenReport';
import { formatDate } from '../utils/format';

// Phase 4 — the agency's own visits, from the same record set as the Visits page: office visits
// with planned visits folded in. No separate tab for Site Visit Report, Visit Summary or Follow-up,
// because all three read these same records.

const visitFields = (r: VisitRecord) => [formatDate(r.at), r.visitTypeLabel, r.by, r.agentName, r.customerName, r.written, ...r.discussionTopics];

export default function AgencyVisitsTab({ agencyId }: { agencyId: string }) {
  const { user } = useAuth();
  const canDownload = ['manager', 'admin', 'super_admin'].includes(String(user?.role));
  const [rows, setRows] = useState<VisitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  // The visit whose photos are open: a step of the history (owner, 2026-12-26: "if we click click and
  // then want to go back send us to the back page we been"). Only its id is kept; the row is today's.
  const [viewingId, setViewingId] = usePageState<string | null>('agencyVisits.photos', null, { step: true });
  const viewing = viewingId ? rows.find((r) => r.id === viewingId) ?? null : null;

  const { query, setQuery, filter } = useTextFilter<VisitRecord>(visitFields, '', 'agencyVisits.q');
  const shown = filter(rows);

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
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Visits</Typography>
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
          {rows.length > 0 && <SearchField value={query} onChange={setQuery} placeholder="Search person or report" width="min(240px, 100%)" />}
          <Button
            size="small" endIcon={<OpenInNewIcon />} component={RouterLink}
            to={`/visits?agencyId=${agencyId}`}
          >
            All visits
          </Button>
          <Button size="small" variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>
            Add information
          </Button>
        </Stack>
      </Stack>

      {!rows.length ? (
        <EmptyState
          title="No visits yet"
          message="Office visits and planned agency visits both appear here once they are recorded."
          onCreate={() => setAdding(true)} createLabel="Add information"
        />
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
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
              {!shown.length && <NoMatchRow query={query} cols={5} what="visit" onClear={() => setQuery('')} />}
              {shown.map((r) => (
                <TableRow key={`${r.source}-${r.id}`} hover>
                  <TableCell>{formatDate(r.at)}</TableCell>
                  <TableCell>
                    <VisitTypeChip record={r} />
                  </TableCell>
                  <TableCell>{r.by ?? '—'}{r.agentName ? ` · met ${r.agentName}` : ''}</TableCell>
                  <TableCell sx={{ width: '45%', minWidth: 220 }}>
                    {r.discussionTopics.length > 0 && <Typography variant="caption" color="text.secondary" display="block">{r.discussionTopics.join(', ')}</Typography>}
                    {(r.written || !r.discussionTopics.length) && <WrittenReport text={r.written} query={query} empty="—" />}
                  </TableCell>
                  <TableCell><PhotoPill count={r.photoCount} onClick={() => setViewingId(r.id)} /></TableCell>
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
        onClose={() => setViewingId(null)}
      />
    </Box>
  );
}
