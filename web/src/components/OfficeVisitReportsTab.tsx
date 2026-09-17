import { useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Stack, Typography, Chip, Dialog, DialogTitle,
  DialogContent, IconButton, Divider, Grid, Alert,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { officeVisitsApi, OfficeVisit, purposeLabel, purposeEmoji, channelLabel } from '../api/officeVisits';
import { errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import { formatDate as fmtDate, formatDateTime as fmtDateTime } from '../utils/format';
import { ListSkeleton } from './Skeletons';
import EmptyState from './EmptyState';
import LoadError from './LoadError';

function StatusChip({ v }: { v: string }) {
  // office-visit reports are either completed or still pending
  const done = v === 'completed';
  return <Chip size="small" label={done ? '✓ Completed' : 'Pending'} color={statusColor(done ? 'completed' : 'pending')} variant="outlined" />;
}

/** Read-only detail row */
function Field({ label, value }: { label: string; value?: string | null }) {
  if (!value || !String(value).trim()) return null;
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{label}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
    </Box>
  );
}

/**
 * Customer 360 → "Office Visit Reports" tab. Lists every office-visit report logged for this lead
 * (matched by leadId, company-wide visibility). Click a card → read-only detail. Soft-deleted visits
 * are shown, marked with their delete reason.
 */
export default function OfficeVisitReportsTab({ leadId }: { leadId: string }) {
  const [rows, setRows] = useState<OfficeVisit[]>([]);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState<OfficeVisit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null);
    officeVisitsApi.list({ leadId })
      .then((data) => { if (alive) setRows(data ?? []); })
      .catch((e) => { if (alive) { setRows([]); setError(errMsg(e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [leadId, reload]);

  if (loading) return <ListSkeleton rows={3} />;

  if (error) return <LoadError what="office-visit reports" error={error} onRetry={() => setReload((n) => n + 1)} />;

  if (rows.length === 0) {
    return <EmptyState title="No office-visit reports yet" message="Office visits logged for this customer will appear here." />;
  }

  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={700} gutterBottom>Office Visit Reports ({rows.length})</Typography>
      <Stack spacing={1.25}>
        {rows.map((r) => {
          const deleted = !!r.deletedAt;
          const sales = (r.saleNames && r.saleNames.length ? r.saleNames : (r.saleName ? [r.saleName] : [])).join(', ');
          return (
            <Card key={r.id} variant="outlined"
              onClick={() => setSel(r)}
              sx={{ cursor: 'pointer', opacity: deleted ? 0.6 : 1, '&:hover': { boxShadow: 3 } }}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} flexWrap="wrap">
                  <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap">
                      <Typography variant="body2" fontWeight={700}>{fmtDateTime(r.visitAt)}</Typography>
                      <Typography variant="caption" color="text.disabled">{r.visitNo}</Typography>
                      {deleted && <Chip size="small" color="error" variant="outlined" label="Deleted" />}
                    </Stack>
                    <Typography variant="body2" sx={{ mt: 0.25 }}>
                      {purposeEmoji(r.purpose)} {purposeLabel(r.purpose) || '—'}
                    </Typography>
                    {sales && <Typography variant="caption" color="text.secondary">Sales: {sales}</Typography>}
                  </Box>
                  <Stack alignItems="flex-end" gap={0.5}>
                    <StatusChip v={r.status} />
                    {!!r.photoCount && <Typography variant="caption" color="text.disabled">📷 {r.photoCount}</Typography>}
                  </Stack>
                </Stack>
                {(r.discussionTopics?.length || r.result || r.nextVisitDate) && (
                  <Box sx={{ mt: 0.75 }}>
                    {r.discussionTopics && r.discussionTopics.length > 0 && (
                      <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{ mb: 0.5 }}>
                        {r.discussionTopics.map((d) => <Chip key={d} size="small" label={d} sx={{ height: 20 }} />)}
                      </Stack>
                    )}
                    {r.result && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.25 }}>Result: {r.result}</Typography>}
                    {r.nextVisitDate && <Typography variant="caption" color="text.secondary" display="block">Next appointment: {fmtDate(r.nextVisitDate)}</Typography>}
                  </Box>
                )}
                {deleted && (
                  <Typography variant="caption" color="error" display="block" sx={{ mt: 0.5 }}>
                    Deleted{r.deletedByName ? ` by ${r.deletedByName}` : ''}{r.deleteReason ? ` — ${r.deleteReason}` : ''}
                  </Typography>
                )}
              </CardContent>
            </Card>
          );
        })}
      </Stack>

      {/* Read-only detail */}
      <Dialog open={!!sel} onClose={() => setSel(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography fontWeight={700}>Office Visit Report</Typography>
            <IconButton aria-label="Close" onClick={() => setSel(null)}><CloseRoundedIcon /></IconButton>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          {sel && (
            <Stack spacing={1.5}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
                <Box>
                  <Typography variant="h6" fontWeight={800}>{sel.customerName}</Typography>
                  <Typography variant="caption" color="text.secondary">{sel.visitNo} · {fmtDateTime(sel.visitAt)}</Typography>
                </Box>
                <StatusChip v={sel.status} />
              </Stack>
              {sel.deletedAt && (
                <Alert severity="error" sx={{ py: 0.5 }}>
                  Deleted{sel.deletedByName ? ` by ${sel.deletedByName}` : ''}{sel.deleteReason ? ` — ${sel.deleteReason}` : ''}
                </Alert>
              )}
              <Divider />
              <Grid container spacing={1.5}>
                <Grid item xs={6}><Field label="Customer Phone" value={sel.customerPhone} /></Grid>
                <Grid item xs={6}><Field label="Sales" value={(sel.saleNames && sel.saleNames.length ? sel.saleNames : (sel.saleName ? [sel.saleName] : [])).join(', ')} /></Grid>
                <Grid item xs={6}><Field label="Agency" value={sel.agencyName ? `${sel.agencyName}${sel.agencyCode ? ` (${sel.agencyCode})` : ''}` : (sel.newAgencyName ?? null)} /></Grid>
                <Grid item xs={6}><Field label="Location" value={[sel.location, sel.locationDetail].filter(Boolean).join(' · ')} /></Grid>
                <Grid item xs={12}><Field label="Purpose of Visit" value={purposeLabel(sel.purpose)} /></Grid>
                <Grid item xs={12}><Field label="Discussion Topics" value={sel.discussionTopics?.join(', ')} /></Grid>
                <Grid item xs={12}><Field label="Notes" value={sel.note} /></Grid>
                <Grid item xs={12}><Field label="Result" value={sel.result} /></Grid>
                <Grid item xs={6}><Field label="Interested Project" value={sel.interestedProjects?.join(', ')} /></Grid>
                <Grid item xs={6}><Field label="Interested Quota" value={sel.interestedQuota} /></Grid>
                <Grid item xs={6}><Field label="Online Channel" value={channelLabel(sel.onlineChannel)} /></Grid>
                <Grid item xs={6}><Field label="Next Appointment" value={sel.nextVisitDate ? fmtDate(sel.nextVisitDate) : null} /></Grid>
                <Grid item xs={12}><Field label="Logged By" value={sel.createdByName} /></Grid>
              </Grid>
              {sel.photos && sel.photos.length > 0 && (
                <Box>
                  <Typography variant="caption" color="text.secondary" fontWeight={700} display="block" sx={{ mb: 0.5 }}>Photos ({sel.photos.length})</Typography>
                  <Stack direction="row" gap={1} flexWrap="wrap">
                    {sel.photos.map((ph, i) => (
                      <Box key={i} component="a" href={ph.url} target="_blank" rel="noreferrer">
                        <Box component="img" src={ph.url} alt={ph.name ?? `photo ${i + 1}`}
                          sx={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 1, border: '1px solid', borderColor: 'divider' }} />
                      </Box>
                    ))}
                  </Stack>
                </Box>
              )}
            </Stack>
          )}
        </DialogContent>
      </Dialog>
    </Box>
  );
}
