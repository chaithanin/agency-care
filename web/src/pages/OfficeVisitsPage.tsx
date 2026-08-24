import { useCallback, useEffect, useState } from 'react';
import {
  Box, Typography, Stack, TextField, MenuItem, Button, Paper, Chip, LinearProgress,
  Table, TableHead, TableBody, TableRow, TableCell, Dialog, DialogTitle, DialogContent,
  DialogActions, IconButton, Grid, Autocomplete, Divider, useMediaQuery,
} from '@mui/material';
import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api } from '../api/client';
import AgencyCard from '../components/AgencyCard';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import { officeVisitsApi, OfficeVisit, PURPOSES, purposeEmoji, purposeLabel } from '../api/officeVisits';

const monthStart = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1).toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);

interface UserOpt { id: string; name: string }

export default function OfficeVisitsPage() {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const { user } = useAuth();
  const isAdmin = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  // แก้ Office Visit ได้: Agency Support Manager ขึ้นไป (หรือเจ้าของ/ผู้บันทึก visit นั้น)
  const canEditVisits = isAdmin || ['agency_support_manager', 'businessman'].includes(user?.employee?.position ?? '');
  const isMobile = useMediaQuery('(max-width:600px)');

  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [purpose, setPurpose] = useState('');
  const [search, setSearch] = useState('');
  const [saleId, setSaleId] = useState<UserOpt | null>(null);
  const [userOpts, setUserOpts] = useState<UserOpt[]>([]);

  const [rows, setRows] = useState<OfficeVisit[] | null>(null);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [detail, setDetail] = useState<OfficeVisit | null>(null);
  const [editFor, setEditFor] = useState<OfficeVisit | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    api.get<UserOpt[] | { users: UserOpt[] }>('/users?limit=200')
      .then((r) => { const d = r.data as any; setUserOpts(Array.isArray(d) ? d : d?.users ?? []); })
      .catch(() => {});
  }, [isAdmin]);

  const load = useCallback(() => {
    setRows(null);
    const params: Record<string, string> = { from, to };
    if (purpose) params.purpose = purpose;
    if (search.trim()) params.search = search.trim();
    if (isAdmin && saleId) params.saleId = saleId.id;
    officeVisitsApi.list(params).then(setRows).catch(() => setRows([]));
  }, [from, to, purpose, search, saleId, isAdmin]);

  useEffect(() => { load(); }, [load]);

  const totalPhotos = rows?.reduce((s, r) => s + (r.photoCount ?? r.photos?.length ?? 0), 0) ?? 0;

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>🏢 Office Visits</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="contained" color="secondary" startIcon={<AddBusinessRoundedIcon />} onClick={() => setWalkInOpen(true)}>
            Create
          </Button>
          <ExportPdfButton tableId="office-visits-table" filename="office-visits" title="Office Visits Report" variant="outlined" />
        </Stack>
      </Stack>

      {/* Filters */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          <Grid item xs={6} sm={3}>
            <TextField label="From" type="date" size="small" fullWidth value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField label="To" type="date" size="small" fullWidth value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField label="Type" select size="small" fullWidth value={purpose} onChange={(e) => setPurpose(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {PURPOSES.map((p) => <MenuItem key={p.key} value={p.key}>{p.emoji} {p.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField label="Search (customer/number/note)" size="small" fullWidth value={search} onChange={(e) => setSearch(e.target.value)} />
          </Grid>
          {isAdmin && (
            <Grid item xs={12} sm={4}>
              <Autocomplete
                options={userOpts} value={saleId} onChange={(_, v) => setSaleId(v)}
                getOptionLabel={(o) => o.name} isOptionEqualToValue={(o, v) => o.id === v.id}
                renderInput={(p) => <TextField {...p} label="Sales" size="small" />}
              />
            </Grid>
          )}
        </Grid>
      </Paper>

      {/* Summary */}
      <Stack direction="row" spacing={1} mb={2} flexWrap="wrap">
        <Chip color="primary" label={`Total ${rows?.length ?? 0} records`} />
        <Chip variant="outlined" icon={<PhotoCameraRoundedIcon />} label={`${totalPhotos} photos`} />
      </Stack>

      {rows === null && <LinearProgress />}
      {rows?.length === 0 && <Typography color="text.secondary" textAlign="center" py={4}>No records found in the selected period</Typography>}

      {!!rows?.length && (isMobile ? (
        <Stack spacing={1}>
          {rows.map((r) => (
            <Paper key={r.id} variant="outlined" sx={{ p: 1.5, cursor: 'pointer' }} onClick={() => setDetail(r)}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Typography variant="body2" fontWeight={700}>{r.customerName}</Typography>
                <Chip size="small" variant="filled" color={r.status === 'completed' ? 'success' : 'warning'}
                  label={r.status === 'completed' ? '✓ Completed' : '● Pending'} sx={{ fontWeight: 700 }} />
              </Stack>
              <Stack spacing={0.5} mt={1}>
                <Typography variant="caption" color="text.secondary">Date/Time: {new Date(r.visitAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</Typography>
                <Typography variant="caption" color="text.secondary">Type: {purposeEmoji(r.purpose)} {purposeLabel(r.purpose)}</Typography>
                <Typography variant="caption" color="text.secondary">Agency: {r.agencyName ?? '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Sales: {r.saleName ?? '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Photos: {(r.photoCount ?? r.photos?.length ?? 0) > 0 ? `📷 ${r.photoCount ?? r.photos.length}` : '-'}</Typography>
              </Stack>
            </Paper>
          ))}
        </Stack>
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table id="office-visits-table" size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date/Time</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Discussion Topics</TableCell>
                <TableCell>Result</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Sales</TableCell>
                <TableCell align="center">Photos</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setDetail(r)}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{new Date(r.visitAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</TableCell>
                  <TableCell>{r.customerName}</TableCell>
                  <TableCell>{purposeEmoji(r.purpose)} {purposeLabel(r.purpose)}</TableCell>
                  <TableCell sx={{ maxWidth: 240, whiteSpace: 'pre-wrap' }}>{r.note || '-'}</TableCell>
                  <TableCell sx={{ maxWidth: 240, whiteSpace: 'pre-wrap' }}>{r.result || '-'}</TableCell>
                  <TableCell>
                    {r.agencyName && (r as any).agencyId ? (
                      <Typography variant="body2" onClick={() => setCardFor((r as any).agencyId)}
                        sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>
                        {r.agencyName}
                      </Typography>
                    ) : (r.agencyName ?? '-')}
                  </TableCell>
                  <TableCell>{r.saleNames?.length ? r.saleNames.join(', ') : (r.saleName ?? '-')}</TableCell>
                  <TableCell align="center">{(r.photoCount ?? r.photos?.length ?? 0) > 0 ? `📷 ${r.photoCount ?? r.photos.length}` : '-'}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="filled" color={r.status === 'completed' ? 'success' : 'warning'}
                  label={r.status === 'completed' ? '✓ Completed' : '● Pending'} sx={{ fontWeight: 700 }} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      ))}

      <OfficeVisitDialog open={walkInOpen} onClose={() => setWalkInOpen(false)} onSaved={load} />
      <OfficeVisitDialog open={!!editFor} editFor={editFor} onClose={() => setEditFor(null)} onSaved={() => { setEditFor(null); load(); }} />

      {/* Detail */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="sm" fullWidth>
        {detail && (
          <>
            <DialogTitle sx={{ pr: 6 }}>
              {purposeEmoji(detail.purpose)} {detail.customerName}
              <Chip size="small" label={purposeLabel(detail.purpose)} sx={{ ml: 1 }} variant="outlined" />
              <IconButton onClick={() => setDetail(null)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={1}>
                <Typography variant="body2" color="text.secondary">{detail.visitNo} · {new Date(detail.visitAt).toLocaleString('en-GB')}</Typography>
                {detail.agencyName && <Typography variant="body2">🏢 {detail.agencyName}</Typography>}
                {detail.saleName && <Typography variant="body2">👤 Sales: {detail.saleName}</Typography>}
                {detail.customerPhone && <Typography variant="body2">📞 {detail.customerPhone}</Typography>}
                {detail.note && <Typography variant="body2">📝 {detail.note}</Typography>}
                {detail.result && <Typography variant="body2">✅ Result: {detail.result}</Typography>}
                {detail.nextAction && <Typography variant="body2">➡️ Next appointment: {detail.nextAction}</Typography>}
                <Typography variant="body2" color="text.secondary">Recorded by: {detail.createdByName ?? '-'}</Typography>
                {detail.photos?.length > 0 && (
                  <>
                    <Divider sx={{ my: 1 }} />
                    <Typography variant="subtitle2">📷 Photos ({detail.photos.length})</Typography>
                    <Grid container spacing={1}>
                      {detail.photos.map((ph, i) => (
                        <Grid item xs={6} sm={4} key={i}>
                          <Box component="a" href={ph.url} target="_blank" rel="noreferrer"
                            sx={{ display: 'block', position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                            <Box component="img" src={ph.url} alt={ph.name}
                              sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                          </Box>
                        </Grid>
                      ))}
                    </Grid>
                  </>
                )}
              </Stack>
            </DialogContent>
            <DialogActions>
              {(canEditVisits || detail.createdById === user?.id || detail.saleId === user?.id) && (
                <Button variant="contained" onClick={() => { setEditFor(detail); setDetail(null); }}>Edit</Button>
              )}
              <Button onClick={() => setDetail(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} />
    </Box>
  );
}
