import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, CircularProgress, Divider, Rating, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Typography,
} from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { formatDate } from '../../utils/format';
import { openComplaints, ratingText } from '../../utils/agencyProfile';
import LoadError from '../LoadError';

interface Assessment {
  id: string; category: string; rating: number; comments?: string | null;
  assessedAt: string; status: string; saleOwnerName?: string | null; reviewedByName?: string | null;
}
interface Complaint {
  id: string; requestNo?: string | null; subject: string; priority: string;
  status: string; createdAt: string; completedAt?: string | null; slaDueAt?: string | null;
}
interface History {
  assessments: Assessment[];
  complaints: Complaint[];
  average: number | null;
  count: number;
  byCategory: { category: string; average: number | null; count: number }[];
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', submitted: 'Submitted', under_review: 'Being reviewed', reviewed: 'Reviewed',
};

/**
 * How this agency has been rated, and what has been complained about.
 *
 * Every average is printed with the number of ratings behind it, and an agency nobody has
 * rated says so rather than showing 0 — a zero reads as a bad score, not as no score.
 */
export default function AgencyAssessmentsTab({ agencyId, agencyName }: { agencyId: string; agencyName?: string }) {
  const navigate = useNavigate();
  const [data, setData] = useState<History | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setErr('');
    api.get<History>(`/sale-assessments/history/agency/${agencyId}`)
      .then((r) => setData(r.data))
      .catch((e) => setErr(errMsg(e)));
  }, [agencyId]);
  useEffect(() => { load(); }, [load]);

  if (err) return <LoadError compact what="the assessments" error={err} onRetry={load} />;
  if (!data) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>;

  const stillOpen = openComplaints(data.complaints ?? []);

  return (
    <Stack spacing={3}>
      <Box>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          {data.average != null && <Rating value={data.average} precision={0.1} readOnly size="small" />}
          <Typography variant="h6" fontWeight={800}>{ratingText(data.average, data.count)}</Typography>
          <Button size="small" startIcon={<OpenInNewIcon />} onClick={() => navigate(`/sale-assessments?agencyId=${encodeURIComponent(agencyId)}&name=${encodeURIComponent(agencyName ?? '')}`)}>
            Rate this agency
          </Button>
        </Stack>

        {(data.byCategory ?? []).length > 0 && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.2 }}>
            {data.byCategory.map((c) => (
              <Chip key={c.category} size="small" variant="outlined"
                label={`${c.category}: ${ratingText(c.average, c.count)}`} />
            ))}
          </Stack>
        )}
      </Box>

      <Divider />

      <Box>
        <Typography variant="subtitle2" fontWeight={700} gutterBottom>Ratings</Typography>
        {!data.assessments?.length
          ? <Typography variant="body2" color="text.secondary">Nobody has rated this agency yet.</Typography>
          : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Date</TableCell>
                    <TableCell>Heading</TableCell>
                    <TableCell>Rating</TableCell>
                    <TableCell>Comments</TableCell>
                    <TableCell>Rated by</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.assessments.map((a) => (
                    <TableRow key={a.id} hover>
                      <TableCell>{formatDate(a.assessedAt)}</TableCell>
                      <TableCell>{a.category}</TableCell>
                      <TableCell><Rating value={a.rating} readOnly size="small" /></TableCell>
                      <TableCell sx={{ maxWidth: 320 }}>
                        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{a.comments ?? '—'}</Typography>
                      </TableCell>
                      <TableCell>{a.saleOwnerName ?? '—'}</TableCell>
                      <TableCell>
                        <Chip size="small" variant={a.status === 'draft' ? 'outlined' : 'filled'}
                          color={a.status === 'reviewed' ? 'success' : 'default'}
                          label={STATUS_LABEL[a.status] ?? a.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
      </Box>

      <Box>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
          <Typography variant="subtitle2" fontWeight={700}>Complaints</Typography>
          {stillOpen.length > 0 && <Chip size="small" color="error" label={`${stillOpen.length} still open`} />}
        </Stack>
        {!data.complaints?.length
          ? <Typography variant="body2" color="text.secondary">No complaints have been raised about this agency.</Typography>
          : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Raised</TableCell>
                    <TableCell>No.</TableCell>
                    <TableCell>Subject</TableCell>
                    <TableCell>Priority</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.complaints.map((c) => (
                    <TableRow key={c.id} hover sx={{ cursor: 'pointer' }}
                      onClick={() => navigate('/help-requests?category=complaint')}>
                      <TableCell>{formatDate(c.createdAt)}</TableCell>
                      <TableCell>{c.requestNo ?? '—'}</TableCell>
                      <TableCell sx={{ maxWidth: 360 }}>
                        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{c.subject}</Typography>
                      </TableCell>
                      <TableCell>{c.priority}</TableCell>
                      <TableCell>
                        <Chip size="small" color={c.completedAt ? 'success' : 'warning'} label={c.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
      </Box>
    </Stack>
  );
}
