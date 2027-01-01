import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Typography, TextField, MenuItem, Button, Chip, IconButton,
  Table, TableHead, TableBody, TableRow, TableCell, Checkbox, LinearProgress,
  Dialog, DialogTitle, DialogContent, DialogActions, Alert, Tooltip, Divider,
  CircularProgress, Pagination, Snackbar, TableContainer,
} from '@mui/material';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import HistoryIcon from '@mui/icons-material/History';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import PriorityHighIcon from '@mui/icons-material/PriorityHigh';
import RefreshIcon from '@mui/icons-material/Refresh';
import DownloadIcon from '@mui/icons-material/Download';
import { useAuth } from '../auth/AuthContext';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import LocationMap from '../components/LocationMap';
import { TableSkeleton } from '../components/Skeletons';
import { formatDateTime } from '../utils/format';
import { usePageState } from '../hooks/usePageState';
import {
  agencyLocationApi, AgencyLoc, GeocodeCandidate, DuplicateCluster, LocHistory, SuspiciousResult, STATUS_META,
} from '../api/agencyLocation';
import { ExportOnly } from '../auth/exportAccess';

const STATUS_OPTIONS = ['', 'not_verified', 'verified', 'need_review', 'incorrect', 'updated', 'not_found'];
const FILTER_OPTIONS = [
  { v: '', l: 'All' },
  { v: 'missing', l: 'No coordinates' },
  { v: 'duplicate', l: 'Duplicate coordinates' },
  { v: 'verified', l: 'Verified' },
  { v: 'not_verified', l: 'Not verified' },
];

const REASON_LABEL: Record<string, string> = {
  shared_coordinate: 'Shared coordinate (auto-geocoded)',
  checkin_far: 'Check-ins land far away',
  auto_geocoded: 'Never verified by a human',
  no_coordinate: 'No coordinate at all',
};

function StatusChip({ s }: { s?: string | null }) {
  const m = STATUS_META[s ?? 'not_verified'] ?? STATUS_META.not_verified;
  return <Chip size="small" label={m.label} sx={{ bgcolor: m.color, color: '#fff', fontWeight: 600, height: 20 }} />;
}

export default function AgencyLocationVerificationPage() {
  const { user } = useAuth();
  const isAdmin = ['admin', 'super_admin'].includes(user?.role ?? '');

  const [items, setItems] = useState<AgencyLoc[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = usePageState('agencyLoc.page', 1);
  const pageSize = 50;
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = usePageState('agencyLoc.q', '', { url: 'q' });
  const [status, setStatus] = usePageState('agencyLoc.status', '', { url: 'status' });
  const [filter, setFilter] = usePageState('agencyLoc.filter', '', { url: 'filter' });

  const [selected, setSelected] = useState<AgencyLoc | null>(null);
  const [candidate, setCandidate] = useState<GeocodeCandidate | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
  const bulkCancel = useRef(false);

  const [dupOpen, setDupOpen] = useState(false);
  const [dups, setDups] = useState<DuplicateCluster[] | null>(null);
  const [susOpen, setSusOpen] = useState(false);
  const [sus, setSus] = useState<SuspiciousResult | null>(null);
  const [histOpen, setHistOpen] = useState(false);
  const [hist, setHist] = useState<LocHistory[] | null>(null);

  const load = useCallback(() => {
    setLoading(true); setLoadError(null);
    const params: Record<string, string> = { page: String(page), pageSize: String(pageSize) };
    if (search.trim()) params.search = search.trim();
    if (status) params.status = status;
    if (filter) params.filter = filter;
    agencyLocationApi.list(params)
      .then((d) => { setItems(d.items); setTotal(d.total); })
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [page, search, status, filter]);

  useEffect(() => { load(); }, [load]);

  const pickRow = (a: AgencyLoc) => { setSelected(a); setCandidate(null); setErr(''); };

  const doVerify = async (a: AgencyLoc) => {
    setSelected(a); setCandidate(null); setVerifying(true); setErr('');
    try {
      const r = await agencyLocationApi.verify(a.id);
      setCandidate(r.candidate);
      if (!r.candidate) setErr('Google could not find the location — try editing the name/address or drop the pin manually');
    } catch (e: any) { setErr(e?.response?.data?.message ?? 'Verification failed'); }
    finally { setVerifying(false); }
  };

  const doAccept = async () => {
    if (!selected || !candidate) return;
    setSaving(true); setErr('');
    try {
      await agencyLocationApi.accept({ id: selected.id, latitude: candidate.latitude, longitude: candidate.longitude, googleMapUrl: candidate.googleMapUrl, formattedAddress: candidate.formattedAddress });
      setMsg(`Updated coordinates for ${selected.name}`); setCandidate(null); load();
    } catch (e: any) { setErr(e?.response?.data?.message ?? 'Failed to save'); }
    finally { setSaving(false); }
  };

  const doReject = async () => {
    if (!selected) return;
    setSaving(true);
    try { await agencyLocationApi.reject(selected.id); setMsg('Marked as verified (kept existing coordinates)'); setCandidate(null); load(); }
    catch (e: any) { setErr(e?.response?.data?.message ?? 'Failed'); }
    finally { setSaving(false); }
  };

  const doDragUpdate = async (lat: number, lng: number) => {
    if (!selected || !isAdmin) return;
    setSaving(true);
    try { await agencyLocationApi.update({ id: selected.id, latitude: lat, longitude: lng, remark: 'Manual pin' }); setMsg('Updated coordinates (pin dragged)'); load(); }
    catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  const toggleCheck = (id: string) => setChecked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setChecked((s) => s.size === items.length ? new Set() : new Set(items.map((i) => i.id)));

  const runBulk = async (ids: string[]) => {
    if (!ids.length) return;
    setBulkRunning(true); bulkCancel.current = false;
    setBulkProgress({ done: 0, total: ids.length });
    const agg = { verified: 0, needReview: 0, incorrect: 0, notFound: 0 };
    for (let i = 0; i < ids.length && !bulkCancel.current; i += 20) {
      const chunk = ids.slice(i, i + 20);
      try {
        const r = await agencyLocationApi.bulkVerify(chunk);
        agg.verified += r.verified; agg.needReview += r.needReview; agg.incorrect += r.incorrect; agg.notFound += r.notFound;
      } catch { /* keep going */ }
      setBulkProgress({ done: Math.min(i + 20, ids.length), total: ids.length });
    }
    setBulkRunning(false); setChecked(new Set());
    setMsg(`Verification complete — ✅${agg.verified} · Needs review ${agg.needReview} · Incorrect ${agg.incorrect} · Not found ${agg.notFound}`);
    load();
  };

  const openDup = async () => { setDupOpen(true); setDups(null); try { setDups(await agencyLocationApi.duplicates()); } catch { setDups([]); } };
  const openSus = async () => {
    setSusOpen(true); setSus(null);
    try { setSus(await agencyLocationApi.suspicious(100)); } catch { setSus({ summary: { sharedCoordPoints: 0, agenciesOnSharedCoords: 0, biggestCluster: 0, suspicious: 0 }, rows: [] }); }
  };
  const openHist = async () => { if (!selected) return; setHistOpen(true); setHist(null); try { setHist(await agencyLocationApi.history(selected.id)); } catch { setHist([]); } };

  const exportCsv = async () => {
    const params: Record<string, string> = {};
    if (status) params.status = status;
    try {
      const r = await api.get(agencyLocationApi.exportUrl(params).replace('/api', ''), { responseType: 'blob' });
      const url = URL.createObjectURL(r.data as Blob);
      const a = document.createElement('a'); a.href = url; a.download = 'agency-locations.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setErr(errMsg(e)); }
  };

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const curLL = useMemo(() => selected?.latitude != null && selected?.longitude != null ? { lat: selected.latitude, lng: selected.longitude } : null, [selected]);
  const candLL = candidate ? { lat: candidate.latitude, lng: candidate.longitude } : null;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: { xs: 'auto', md: 'calc(100vh - 130px)' }, minHeight: { xs: 'calc(100vh - 120px)', md: 0 } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>📍 Agency Location Verification</Typography>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="contained" color="warning" startIcon={<PriorityHighIcon />} onClick={openSus}>Fix first</Button>
          <Button size="small" variant="outlined" startIcon={<ContentCopyIcon />} onClick={openDup}>Duplicate coordinates</Button>
          <ExportOnly><Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv}>Export</Button></ExportOnly>
        </Stack>
      </Stack>

      {/* filters */}
      <Paper variant="outlined" sx={{ p: 1, mb: 1 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
          <TextField size="small" placeholder="Search name/code" value={search}
            onChange={(e) => { setPage(1); setSearch(e.target.value); }} sx={{ minWidth: 200 }} />
          <TextField size="small" select label="Status" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} sx={{ minWidth: 140 }}>
            {STATUS_OPTIONS.map((s) => <MenuItem key={s} value={s}>{s ? (STATUS_META[s]?.label ?? s) : 'All'}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Filter" value={filter} onChange={(e) => { setPage(1); setFilter(e.target.value); }} sx={{ minWidth: 140 }}>
            {FILTER_OPTIONS.map((f) => <MenuItem key={f.v} value={f.v}>{f.l}</MenuItem>)}
          </TextField>
          <Tooltip title="Refresh"><IconButton size="small" aria-label="Refresh" onClick={load}><RefreshIcon /></IconButton></Tooltip>
          <Box flex={1} />
          {isAdmin && checked.size > 0 && (
            <Button size="small" variant="contained" color="secondary" disabled={bulkRunning}
              startIcon={bulkRunning ? <CircularProgress size={16} color="inherit" /> : <MyLocationIcon />}
              onClick={() => runBulk([...checked])}>
              Verify selected ({checked.size})
            </Button>
          )}
        </Stack>
        {bulkRunning && (
          <Box mt={1}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <LinearProgress variant="determinate" value={bulkProgress.total ? (bulkProgress.done / bulkProgress.total) * 100 : 0} sx={{ flex: 1, height: 8, borderRadius: 4 }} />
              <Typography variant="caption">{bulkProgress.done}/{bulkProgress.total}</Typography>
              <Button size="small" color="error" onClick={() => { bulkCancel.current = true; }}>Cancel</Button>
            </Stack>
          </Box>
        )}
      </Paper>

      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* split */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 1, flex: 1, minHeight: 0 }}>
        {/* LEFT: list */}
        <Paper variant="outlined" sx={{ flex: '1 1 55%', minHeight: { xs: 340, md: 0 }, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Box sx={{ overflow: 'auto', flex: 1 }}>
            {loading && items.length > 0 && <LinearProgress />}
            {loadError ? <Box sx={{ px: 1 }}><LoadError what="agency locations" error={loadError} onRetry={load} /></Box> : (
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  {isAdmin && <TableCell padding="checkbox"><Checkbox size="small" checked={items.length > 0 && checked.size === items.length} indeterminate={checked.size > 0 && checked.size < items.length} onChange={toggleAll} /></TableCell>}
                  <TableCell>Code/Name</TableCell>
                  <TableCell>Province/Zone</TableCell>
                  <TableCell>Coordinates</TableCell>
                  <TableCell>Status</TableCell>
                  {isAdmin && <TableCell align="right">Verify</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {loading && items.length === 0 && <TableSkeleton cols={isAdmin ? 6 : 4} />}
                {items.map((a) => (
                  <TableRow key={a.id} hover selected={selected?.id === a.id} sx={{ cursor: 'pointer' }} onClick={() => pickRow(a)}>
                    {isAdmin && <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}><Checkbox size="small" checked={checked.has(a.id)} onChange={() => toggleCheck(a.id)} /></TableCell>}
                    <TableCell>
                      <Typography variant="body2" fontWeight={600} noWrap>{a.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{a.code}{a.isDuplicate ? ' · ⚠️ Duplicate' : ''}</Typography>
                    </TableCell>
                    <TableCell><Typography variant="caption">{a.province ?? '-'}{a.zone ? ` · ${a.zone}` : ''}</Typography></TableCell>
                    <TableCell>
                      {a.latitude != null ? <Typography variant="caption">{a.latitude.toFixed(5)}, {a.longitude!.toFixed(5)}</Typography> : <Chip size="small" color="error" variant="outlined" label="None" />}
                    </TableCell>
                    <TableCell><StatusChip s={a.verificationStatus} /></TableCell>
                    {isAdmin && (
                      <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                        <Tooltip title="Verify with Google">
                          <IconButton size="small" color="primary" aria-label={`Verify ${a.name} with Google`} onClick={() => doVerify(a)}><MyLocationIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {!loading && items.length === 0 && (
                  <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                    {search.trim() || status || filter
                      ? <EmptyState icon={<MyLocationIcon />} title="No matching agencies" message="Try another search or clear the status and filter options." />
                      : <EmptyState icon={<MyLocationIcon />} title="No agencies yet" message="Agencies appear here once they are added to the Agency List." />}
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
            )}
          </Box>
          <Divider />
          <Stack direction="row" justifyContent="space-between" alignItems="center" p={1}>
            <Typography variant="caption" color="text.secondary">{total.toLocaleString()} total</Typography>
            <Pagination size="small" count={pageCount} page={page} onChange={(_, p) => setPage(p)} />
          </Stack>
        </Paper>

        {/* RIGHT: map + detail */}
        <Paper variant="outlined" sx={{ flex: '1 1 45%', minHeight: { xs: 380, md: 0 }, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {!selected ? (
            <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Typography color="text.secondary">Select an agency from the list to view the map</Typography>
            </Box>
          ) : (
            <>
              <Box sx={{ p: 1.5, pb: 1 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                  <Box minWidth={0}>
                    <Typography variant="subtitle1" fontWeight={700} noWrap>{selected.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{selected.code} · {selected.province ?? '-'}{selected.zone ? ` · ${selected.zone}` : ''}</Typography>
                  </Box>
                  <Stack direction="row" spacing={0.5}>
                    <Tooltip title="History"><IconButton size="small" aria-label="Coordinate change history" onClick={openHist}><HistoryIcon fontSize="small" /></IconButton></Tooltip>
                    {selected.googleMapUrl && <Tooltip title="Open Google Maps"><IconButton size="small" aria-label="Open Google Maps" component="a" href={selected.googleMapUrl} target="_blank"><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>}
                  </Stack>
                </Stack>
              </Box>
              <Box sx={{ flex: 1, minHeight: 200, px: 1.5 }}>
                <LocationMap current={curLL} candidate={candLL} onDragCurrent={isAdmin ? doDragUpdate : undefined} />
              </Box>
              <Box sx={{ p: 1.5 }}>
                {verifying && <LinearProgress sx={{ mb: 1 }} />}
                {candidate ? (
                  <Stack spacing={1}>
                    <Alert severity={candidate.distanceMeters != null && candidate.distanceMeters < 30 ? 'success' : candidate.distanceMeters != null && candidate.distanceMeters <= 100 ? 'warning' : 'error'} sx={{ py: 0.5 }}>
                      <Typography variant="body2"><b>{candidate.placeName}</b></Typography>
                      <Typography variant="caption" display="block">{candidate.formattedAddress}</Typography>
                      <Typography variant="caption" display="block">
                        Distance: {candidate.distanceMeters != null ? `${candidate.distanceMeters} m` : '—'} · Confidence {candidate.confidence}% · Name match {candidate.nameSimilarity}%
                      </Typography>
                    </Alert>
                    {isAdmin && (
                      <Stack direction="row" spacing={1}>
                        <Button fullWidth variant="contained" color="success" startIcon={<CheckIcon />} disabled={saving} onClick={doAccept}>Accept (use these coordinates)</Button>
                        <Button fullWidth variant="outlined" startIcon={<CloseIcon />} disabled={saving} onClick={doReject}>Reject (keep existing)</Button>
                      </Stack>
                    )}
                  </Stack>
                ) : isAdmin ? (
                  <Button fullWidth variant="contained" startIcon={<MyLocationIcon />} disabled={verifying} onClick={() => doVerify(selected)}>
                    Verify with Google Maps
                  </Button>
                ) : (
                  <Typography variant="caption" color="text.secondary">Coordinates: {selected.latitude != null ? `${selected.latitude.toFixed(6)}, ${selected.longitude!.toFixed(6)}` : 'None'} · {STATUS_META[selected.verificationStatus ?? 'not_verified']?.label}</Typography>
                )}
              </Box>
            </>
          )}
        </Paper>
      </Box>

      {/* Duplicate dialog */}
      <Dialog open={dupOpen} onClose={() => setDupOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Duplicate Coordinates</DialogTitle>
        <DialogContent dividers>
          {dups === null ? <LinearProgress /> : dups.length === 0 ? <Typography color="text.secondary">No duplicate coordinates found</Typography> : (
            <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Coordinates</TableCell><TableCell align="center">Count</TableCell><TableCell>Agency</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {dups.map((d, i) => (
                  <TableRow key={i}>
                    <TableCell><Typography variant="caption">{d.latitude.toFixed(6)}, {d.longitude.toFixed(6)}</Typography></TableCell>
                    <TableCell align="center"><Chip size="small" color="warning" label={d.count} /></TableCell>
                    <TableCell><Typography variant="caption">{d.agencies.slice(0, 4).map((a) => a.name).join(', ')}{d.agencies.length > 4 ? ` +${d.agencies.length - 4}` : ''}</Typography></TableCell>
                    <TableCell><Tooltip title="Open Google Maps"><IconButton size="small" aria-label="Open Google Maps" component="a" href={d.googleMapUrl} target="_blank"><OpenInNewIcon fontSize="small" /></IconButton></Tooltip></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </TableContainer>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setDupOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      {/* Fix-first dialog — พิกัดน่าสงสัย เรียงตามงานจริง */}
      <Dialog open={susOpen} onClose={() => setSusOpen(false)} maxWidth="lg" fullWidth>
        <DialogTitle>Fix These First</DialogTitle>
        <DialogContent dividers>
          {sus === null ? <LinearProgress /> : (
            <>
              <Alert severity="info" sx={{ mb: 1.5 }}>
                Only agencies the team actually visits are listed — verifying the rest is not worth the effort yet.
                {sus.summary.biggestCluster > 1 && (
                  <> <b>{sus.summary.agenciesOnSharedCoords}</b> agencies share just <b>{sus.summary.sharedCoordPoints}</b> coordinate points
                  (biggest: <b>{sus.summary.biggestCluster}</b> on one spot) — those came from automatic geocoding, not a real address.</>
                )}
              </Alert>
              {sus.rows.length === 0 ? (
                <Typography color="text.secondary">Nothing suspicious among the agencies with activity.</Typography>
              ) : (
                <TableContainer sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Agency</TableCell>
                      <TableCell align="center">Visits</TableCell>
                      <TableCell align="center">Check-ins</TableCell>
                      <TableCell align="center">Distance</TableCell>
                      <TableCell>Why suspicious</TableCell>
                      <TableCell align="right">Map</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sus.rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                          <Typography variant="caption" color="text.secondary">{r.code}{r.province ? ` · ${r.province}` : ''}</Typography>
                        </TableCell>
                        <TableCell align="center">{r.visits}</TableCell>
                        <TableCell align="center">{r.checkins || <Typography variant="caption" color="text.disabled">—</Typography>}</TableCell>
                        <TableCell align="center">
                          {r.medianDistanceMeters != null
                            ? <Chip size="small" color={r.medianDistanceMeters > 300 ? 'error' : 'default'}
                                label={`${r.medianDistanceMeters} m`} />
                            : <Typography variant="caption" color="text.disabled">no data</Typography>}
                        </TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                            {r.reasons.map((why) => (
                              <Chip key={why} size="small" variant="outlined"
                                color={why === 'checkin_far' || why === 'no_coordinate' ? 'error' : 'warning'}
                                label={REASON_LABEL[why] ?? why} />
                            ))}
                            {r.sharedWith > 1 && (
                              <Chip size="small" variant="outlined" color="warning" label={`${r.sharedWith} agencies on this spot`} />
                            )}
                          </Stack>
                        </TableCell>
                        <TableCell align="right">
                          {r.googleMapUrl && (
                            <Tooltip title="Open Google Maps">
                              <IconButton size="small" aria-label="Open Google Maps" component="a" href={r.googleMapUrl} target="_blank">
                                <OpenInNewIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </TableContainer>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setSusOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      {/* History dialog */}
      <Dialog open={histOpen} onClose={() => setHistOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Coordinate Change History — {selected?.name}</DialogTitle>
        <DialogContent dividers>
          {hist === null ? <LinearProgress /> : hist.length === 0 ? <Typography color="text.secondary">No history yet</Typography> : (
            <Stack spacing={1}>
              {hist.map((h) => (
                <Paper key={h.id} variant="outlined" sx={{ p: 1 }}>
                  <Typography variant="caption" color="text.secondary">{formatDateTime(h.createdAt)} · {h.action} · {h.updatedByName ?? '-'}</Typography>
                  <Typography variant="body2">
                    {h.oldLatitude != null ? `${h.oldLatitude.toFixed(5)},${h.oldLongitude?.toFixed(5)}` : '—'} → {h.newLatitude != null ? `${h.newLatitude.toFixed(5)},${h.newLongitude?.toFixed(5)}` : '—'}
                    {h.distanceMeters != null ? ` (${h.distanceMeters} m)` : ''}
                  </Typography>
                  {h.reason && <Typography variant="caption">{h.reason}</Typography>}
                </Paper>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setHistOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      <Snackbar open={!!msg} autoHideDuration={4000} onClose={() => setMsg('')} message={msg} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
    </Box>
  );
}
