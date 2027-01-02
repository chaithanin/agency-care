import { useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Stack, Typography, Chip, Dialog, DialogTitle,
  DialogContent, IconButton, Divider, Grid, Alert,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { officeVisitsApi, OfficeVisit, purposeLabel, purposeEmoji, channelLabel } from '../api/officeVisits';
import { customerPurposesText, followUpText, isOldCustomerVisit, visitTypeText } from '../api/officeVisits';
import { errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import { formatDate as fmtDate, formatDateTime as fmtDateTime } from '../utils/format';
import { ListSkeleton } from './Skeletons';
import EmptyState from './EmptyState';
import LoadError from './LoadError';
import PersonChip from './PersonChip';
import StaffName from './StaffName';
import SearchField, { useTextFilter } from './SearchField';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import { usePageState } from '../hooks/usePageState';
import { PROJECTS_PRESENTED, presentedProjects } from '../utils/projectsPresented';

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

/** The same read-only row as `Field`, for people: the label, then a face per person. */
function PeopleField({ label, people, photos }: {
  label: string;
  people: { name?: string | null; id?: string | null }[];
  photos: { byUser: Record<string, string> };
}) {
  const list = people.filter((p) => !!p.name?.trim());
  if (!list.length) return null;
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{label}</Typography>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
        {list.map((p, i) => (
          <PersonChip key={`${p.id ?? p.name}-${i}`} name={p.name}
            photoUrl={p.id ? photos.byUser[p.id] : undefined} />
        ))}
      </Stack>
    </Box>
  );
}

const reportFields = (r: OfficeVisit) => [
  fmtDate(r.visitAt), r.visitNo, visitTypeText(r), r.saleName, ...(r.saleNames ?? []), r.agencyName, r.note, r.result, r.nextAction, ...(r.discussionTopics ?? []),
];

/**
 * Customer 360 → "Office Visit Reports" tab. Lists every office-visit report logged for this lead
 * (matched by leadId, company-wide visibility). Click a card → read-only detail. Soft-deleted visits
 * are shown, marked with their delete reason.
 */
export default function OfficeVisitReportsTab({ leadId }: { leadId: string }) {
  const { query, setQuery, filter, active } = useTextFilter<OfficeVisit>(reportFields, '', 'officeVisitReports.q');
  const [rows, setRows] = useState<OfficeVisit[]>([]);
  const [loading, setLoading] = useState(true);
  // the visit opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been"). Only its id is kept.
  const [selId, setSelId] = usePageState<string | null>('officeVisitReports.open', null, { step: true });
  const sel = selId ? rows.find((r) => r.id === selId) ?? null : null;
  const setSel = (r: OfficeVisit | null) => setSelId(r?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // Above the early returns below — this component returns before its JSX on load, error and empty.
  // The ids here are USER ids (the service resolves sales through `user.findMany`), so the lookup is
  // byUser, not byEmployee.
  const photos = useStaffPhotos();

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

  const shown = filter(rows);
  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Office Visit Reports ({active ? `${shown.length} of ${rows.length}` : rows.length})</Typography>
        <SearchField value={query} onChange={setQuery} placeholder="Search seller or report" width="min(260px, 100%)" />
      </Stack>
      {!shown.length && <EmptyState title={`Nothing matches “${query}”`} message="Try fewer words, or clear the search." />}
      <Stack spacing={1.25}>
        {shown.map((r) => {
          const deleted = !!r.deletedAt;
          // Pair each name with the id at the same position so a visit logged for two sellers shows
          // two faces rather than one face and a comma-joined string.
          const saleIds = r.saleIds && r.saleIds.length ? r.saleIds : (r.saleId ? [r.saleId] : []);
          const saleNames = r.saleNames && r.saleNames.length ? r.saleNames : (r.saleName ? [r.saleName] : []);
          const salePeople = saleNames.map((n, i) => ({ name: n, id: saleIds[i] }));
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
                      {purposeEmoji(r.purpose)} {visitTypeText(r) || '—'}
                    </Typography>
                    {r.purchasedUnit && (
                      <Typography variant="caption" color="text.secondary" display="block">🏠 {r.purchasedUnit.label}</Typography>
                    )}
                    {salePeople.length > 0 && (
                      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
                        <Typography variant="caption" color="text.secondary">Sales:</Typography>
                        {salePeople.map((pp, i) => (
                          <PersonChip key={`${pp.id ?? pp.name}-${i}`} name={pp.name} size={20}
                            photoUrl={pp.id ? photos.byUser[pp.id] : undefined} />
                        ))}
                      </Stack>
                    )}
                  </Box>
                  <Stack alignItems="flex-end" gap={0.5}>
                    <StatusChip v={r.status} />
                    {!!r.photoCount && <Typography variant="caption" color="text.disabled">📷 {r.photoCount}</Typography>}
                  </Stack>
                </Stack>
                {(r.discussionTopics?.length || r.note || r.result || r.nextVisitDate) && (
                  <Box sx={{ mt: 0.75 }}>
                    {r.discussionTopics && r.discussionTopics.length > 0 ? (
                      <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{ mb: 0.5 }}>
                        {r.discussionTopics.map((d) => <Chip key={d} size="small" label={d} sx={{ height: 20 }} />)}
                      </Stack>
                    ) : r.note ? (
                      // same reason as the detail panel below: the typed topics live in `note`
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.25 }}>{r.note}</Typography>
                    ) : null}
                    {r.result && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.25 }}>Result: {r.result}</Typography>}
                    {r.nextVisitDate && <Typography variant="caption" color="text.secondary" display="block">Next appointment: {fmtDate(r.nextVisitDate)}</Typography>}
                  </Box>
                )}
                {deleted && (
                  <Typography variant="caption" color="error" display="block" sx={{ mt: 0.5 }}>
                    Deleted{r.deletedByName && <> by <StaffName name={r.deletedByName} inline variant="caption" size={18} /></>}{r.deleteReason ? ` — ${r.deleteReason}` : ''}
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
                  Deleted{sel.deletedByName && <> by <StaffName name={sel.deletedByName} inline size={20} /></>}{sel.deleteReason ? ` — ${sel.deleteReason}` : ''}
                </Alert>
              )}
              <Divider />
              <Grid container spacing={1.5}>
                <Grid item xs={6}><Field label="Customer Phone" value={sel.customerPhone} /></Grid>
                <Grid item xs={6}><PeopleField label="Sales" photos={photos}
                  people={(sel.saleNames && sel.saleNames.length ? sel.saleNames : (sel.saleName ? [sel.saleName] : []))
                    .map((n, i) => ({ name: n, id: (sel.saleIds && sel.saleIds.length ? sel.saleIds : (sel.saleId ? [sel.saleId] : []))[i] }))} /></Grid>
                <Grid item xs={6}><Field label="Agency" value={sel.agencyName ? `${sel.agencyName}${sel.agencyCode ? ` (${sel.agencyCode})` : ''}` : (sel.newAgencyName ?? null)} /></Grid>
                <Grid item xs={6}><Field label="Location" value={[sel.location, sel.locationDetail].filter(Boolean).join(' · ')} /></Grid>
                <Grid item xs={12}><Field label="Purpose of Visit" value={purposeLabel(sel.purpose)} /></Grid>
                {/* Old Customer report (2026-12-03) — the visit report itself is `note`, shown below */}
                {isOldCustomerVisit(sel) && (<>
                  <Grid item xs={12}><Field label="Purchased Unit"
                    value={sel.purchasedUnit ? `${sel.purchasedUnit.label} (${sel.purchasedUnit.bookingNo})` : 'Not linked'} /></Grid>
                  <Grid item xs={12}><Field label="Old Customer — Purpose of Visit" value={customerPurposesText(sel)} /></Grid>
                  <Grid item xs={12}><Field label="Follow-up"
                    value={[followUpText(sel), sel.followUpRequired && sel.nextAction ? sel.nextAction : null,
                      sel.followUpRequired && sel.nextVisitDate ? `Due ${fmtDate(sel.nextVisitDate)}` : null].filter(Boolean).join(' — ')} /></Grid>
                </>)}
                {/* The dialog's own "Discussion Topics" box is stored in `note` — the column called
                    `discussionTopics` is only ever written by the older Visit Records form. Reading
                    the column alone left this field permanently blank for everything typed on
                    My Day or /plans, while the text sat under "Notes" where nobody looked for it
                    (owner, 2026-10-27). Three other readers already fall back to `note`; this was
                    the one that did not. Exactly one of the two rows shows `note`, so nothing is
                    duplicated and nothing is lost on legacy rows that really do have both. */}
                <Grid item xs={12}><Field label="Discussion Topics" value={sel.discussionTopics?.length ? sel.discussionTopics.join(', ') : sel.note} /></Grid>
                <Grid item xs={12}><Field label="Notes" value={sel.discussionTopics?.length ? sel.note : null} /></Grid>
                <Grid item xs={12}><Field label="Result" value={sel.result} /></Grid>
                <Grid item xs={6}><Field label={`${PROJECTS_PRESENTED}${presentedProjects(sel).length ? ` (${presentedProjects(sel).length})` : ''}`} value={presentedProjects(sel).join(', ')} /></Grid>
                <Grid item xs={6}><Field label="Interested Quota" value={sel.interestedQuota} /></Grid>
                <Grid item xs={6}><Field label="Online Channel" value={channelLabel(sel.onlineChannel)} /></Grid>
                <Grid item xs={6}><Field label="Next Appointment" value={sel.nextVisitDate ? fmtDate(sel.nextVisitDate) : null} /></Grid>
                <Grid item xs={12}><PeopleField label="Logged By" photos={photos}
                  people={sel.createdByName ? [{ name: sel.createdByName, id: sel.createdById }] : []} /></Grid>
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
