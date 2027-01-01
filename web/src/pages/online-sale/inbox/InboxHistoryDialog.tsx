import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, LinearProgress, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api, errMsg } from '../../../api/client';
import LoadError from '../../../components/LoadError';
import StaffName from '../../../components/StaffName';
import { toast } from '../../../components/toast';
import { saveAuthedFile } from '../../../utils/download';
import { INBOX_PAGE, bangkokTime, spaceParams, type InboxSpace } from '../../../utils/inbox';
import DayField from './DayField';
import { ExportOnly } from '../../../auth/exportAccess';

interface Item { id: string; at: string; staff: string; activity: string; record: string; details: string }
interface Page { total: number; capped: boolean; page: number; size: number; items: Item[] }

/** Activity History of the Inbox: who changed what, with the old value and the new one. */
export default function InboxHistoryDialog({ space, onClose }: { space: InboxSpace; onClose: () => void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const asked = useRef(0);

  useEffect(() => { const t = window.setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 400); return () => window.clearTimeout(t); }, [typed]);
  const load = useCallback(() => {
    const mine = ++asked.current;
    setLoading(true); setError('');
    api.get<Page>('/online-sale/inbox/history', { params: { from: from || undefined, to: to || undefined, search: search || undefined, page, size, ...spaceParams(space) } })
      .then((r) => { if (mine === asked.current) setData(r.data); }).catch((e) => { if (mine === asked.current) setError(errMsg(e)); }).finally(() => { if (mine === asked.current) setLoading(false); });
  }, [from, to, search, page, size, space]);
  useEffect(load, [load]);

  const excel = async () => {
    setSaving(true);
    try { await saveAuthedFile('/online-sale/inbox/history/excel', INBOX_PAGE[space].history, Object.fromEntries(Object.entries({ from, to, search, ...spaceParams(space) }).filter(([, v]) => v))); } catch (e) { toast.error(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" fullScreen={narrow} PaperProps={{ sx: { height: { md: '88vh' } } }}>
      <DialogTitle>Activity History</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', pb: 0 }}>
        <Stack direction="row" gap={1.25} flexWrap="wrap" alignItems="center" pt={0.75} pb={1.5}>
          <DayField size="small" label="From" value={from} inputProps={{ max: to || undefined }} onDay={(d) => { setFrom(d); setPage(1); }} />
          <DayField size="small" label="To" value={to} inputProps={{ min: from || undefined }} onDay={(d) => { setTo(d); setPage(1); }} />
          <TextField size="small" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Staff, customer or change" inputProps={{ 'aria-label': 'Search the history' }} sx={{ flex: '1 1 200px', maxWidth: 340 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }} />
          <Box sx={{ flex: 1 }} />
          <ExportOnly><Button variant="outlined" startIcon={<FileDownloadOutlinedIcon />} onClick={excel} disabled={saving || !data?.total}>{saving ? 'Exporting…' : 'Export Excel'}</Button></ExportOnly>
        </Stack>
        <Box sx={{ height: 4 }}>{loading && <LinearProgress aria-label="Loading the history" />}</Box>
        {error && <LoadError what="the history" error={error} onRetry={load} compact />}
        {data?.capped && <Alert severity="info" sx={{ mb: 1 }}>Only the newest 5,000 changes are searched. Choose dates to look further back.</Alert>}
        <TableContainer sx={{ flex: 1, minHeight: 0 }}>
          <Table stickyHeader size="small">
            <TableHead><TableRow>{['Date & time', 'Staff', 'Activity', 'Record', 'Details'].map((h) => <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {data?.items.map((r) => (
                <TableRow key={r.id} sx={{ '& td': { verticalAlign: 'top' } }}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{bangkokTime(r.at)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.staff === 'System' ? 'System' : <StaffName name={r.staff} size={26} />}</TableCell>
                  <TableCell>{r.activity}</TableCell>
                  <TableCell sx={{ minWidth: 180, overflowWrap: 'anywhere' }}>{r.record}</TableCell>
                  <TableCell sx={{ minWidth: 240, overflowWrap: 'anywhere' }}>{r.details}</TableCell>
                </TableRow>
              ))}
              {data && !data.items.length && !loading && <TableRow><TableCell colSpan={5}><Typography color="text.secondary" textAlign="center" py={4}>{from || to || search ? 'No changes match.' : 'No changes yet.'}</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={data?.total ?? 0} page={data?.total ? Math.min(page, Math.ceil(data.total / size)) - 1 : 0} rowsPerPage={size} rowsPerPageOptions={[10, 25, 50, 100]}
          onPageChange={(_, p) => setPage(p + 1)} onRowsPerPageChange={(e) => { setSize(Number(e.target.value)); setPage(1); }} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
