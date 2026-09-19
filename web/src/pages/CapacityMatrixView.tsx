import { useEffect, useState, useCallback } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, LinearProgress,
  Chip, IconButton, TextField, Stack, Tooltip,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import EditIcon from '@mui/icons-material/Edit';
import CheckIcon from '@mui/icons-material/Check';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';

interface Row {
  employeeId: string; name: string; code: string; position: string; inTraining: boolean;
  capacity: number; assigned: number; remaining: number; pct: number;
  status: 'ok' | 'high' | 'full' | 'over';
}

const STATUS = {
  ok:   { color: '#157A5B', label: 'Available' },
  high: { color: '#B87A15', label: 'Near full' },
  full: { color: '#E4762B', label: 'Full' },
  over: { color: '#B04A38', label: 'Over' },
};

export default function CapacityMatrixView() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editVal, setEditVal] = useState('');

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get<Row[]>('/assignments/capacity')
      .then((r) => setRows(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const saveCap = async (id: string) => {
    const v = Number(editVal);
    if (!Number.isFinite(v) || v < 0) { setError('Capacity must be 0 or more'); return; }
    try { await api.post(`/assignments/capacity/${id}`, { capacity: v }); setEditId(null); load(); }
    catch (e) { setError(errMsg(e)); }
  };

  const totalCap = rows.reduce((s, r) => s + r.capacity, 0);
  const totalAsg = rows.reduce((s, r) => s + r.assigned, 0);

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1.5} flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h6" fontWeight={800}>Capacity Matrix</Typography>
          <Typography variant="body2" color="text.secondary">
            How many each sales rep can take · how many already assigned · how many remain — total {totalAsg.toLocaleString()} / {totalCap.toLocaleString()}
          </Typography>
        </Box>
        <Tooltip title="Refresh">
          <span><IconButton onClick={load} disabled={loading} aria-label="Refresh"><RefreshIcon /></IconButton></span>
        </Tooltip>
      </Stack>

      {error && rows.length > 0 && <Typography color="error" mb={1}>{error}</Typography>}

      <Paper variant="outlined" sx={{ overflowX: 'auto', borderRadius: 2 }}>
        {error && rows.length === 0 && !loading ? (
          <Box sx={{ px: 2 }}><LoadError what="the capacity matrix" error={error} onRetry={load} /></Box>
        ) : (
          <Table size="small" sx={{ minWidth: 620 }}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                <TableCell>Agent</TableCell>
                <TableCell align="right">Capacity</TableCell>
                <TableCell align="right">Assigned</TableCell>
                <TableCell align="right">Remaining</TableCell>
                <TableCell sx={{ width: 200 }}>Load</TableCell>
                <TableCell align="center">Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && rows.length === 0 && <TableSkeleton cols={6} />}
              {rows.map((r) => {
                const st = STATUS[r.status];
                return (
                  <TableRow key={r.employeeId} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {r.code}{r.inTraining ? ' · training' : ''}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      {editId === r.employeeId ? (
                        <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="flex-end">
                          <TextField size="small" type="number" value={editVal} autoFocus inputProps={{ min: 0, 'aria-label': 'Capacity' }}
                            onChange={(e) => setEditVal(e.target.value)} sx={{ width: 74 }}
                            onKeyDown={(e) => e.key === 'Enter' && saveCap(r.employeeId)} />
                          <Tooltip title="Save capacity">
                            <IconButton size="small" color="primary" aria-label="Save capacity" onClick={() => saveCap(r.employeeId)}><CheckIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        </Stack>
                      ) : (
                        <Stack direction="row" spacing={0.3} alignItems="center" justifyContent="flex-end">
                          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{r.capacity}</span>
                          <Tooltip title="Edit capacity">
                            <IconButton size="small" aria-label={`Edit capacity for ${r.name}`} onClick={() => { setEditId(r.employeeId); setEditVal(String(r.capacity)); }}>
                              <EditIcon sx={{ fontSize: 14 }} />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{r.assigned}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: r.remaining < 0 ? 'error.main' : 'text.primary', fontWeight: 700 }}>{r.remaining}</TableCell>
                    <TableCell>
                      <LinearProgress variant="determinate" value={Math.min(100, r.pct)}
                        sx={{ height: 8, borderRadius: 4, bgcolor: 'action.hover',
                          '& .MuiLinearProgress-bar': { bgcolor: st.color } }} />
                      <Typography variant="caption" color="text.secondary">{r.pct}%</Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Chip size="small" label={st.label} sx={{ bgcolor: st.color, color: '#fff', fontWeight: 700 }} />
                    </TableCell>
                  </TableRow>
                );
              })}
              {rows.length === 0 && !loading && (
                <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                  <EmptyState title="No sales reps yet" message="Capacity appears here once sales reps are set up as employees." />
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </Paper>
      <Typography variant="caption" color="text.secondary" mt={1} display="block">
        Default capacity 100/person — click the edit icon to adjust per person · Assigned = agencies currently managed (active)
      </Typography>
    </Box>
  );
}
