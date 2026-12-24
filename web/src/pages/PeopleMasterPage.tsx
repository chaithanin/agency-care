import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, IconButton, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton,
  ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';

type Kind = 'departments' | 'positions' | 'zones' | 'teams';
const TABS: { k: Kind; label: string }[] = [
  { k: 'departments', label: 'Departments' },
  { k: 'positions', label: 'Positions' },
  { k: 'zones', label: 'Zones' },
  { k: 'teams', label: 'Teams' },
];

interface Row {
  id: string; code: string; name: string; sortOrder?: number; isActive?: boolean;
  departmentId?: string | null;
  department?: { id: string; name: string } | null;
  _count?: { employees?: number; positions?: number; members?: number };
}

/**
 * People master data — Department / Position / Zone / Team
 * แยกจาก System Role โดยสิ้นเชิง (role = สิทธิ์เข้าระบบ ไม่ใช่ตำแหน่งงาน)
 */
export default function PeopleMasterPage() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Kind) || 'departments';
  // Pushes: Back returns to the tab you were on, not out of the page
  const setTab = (k: Kind) => { const n = new URLSearchParams(sp); n.set('tab', k); setSp(n); };

  const [rows, setRows] = useState<Row[] | null>(null);
  // Departments and zones stay short, but a company's Position list runs to dozens, and this is
  // the page where someone goes to check whether a title already exists before adding a duplicate.
  const { query, setQuery, filter, active: searching } = useTextFilter<Row>(
    (r) => [r.name, r.code, r.department?.name], '', 'people.q',
  );
  const shown = filter(rows ?? []);
  const [depts, setDepts] = useState<Row[]>([]);
  const [err, setErr] = useState('');
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setRows(null); setLoadError('');
    api.get<Row[]>(`/people/${tab}`).then((r) => setRows(r.data)).catch((e) => { setLoadError(errMsg(e)); setRows([]); });
  }, [tab]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get<Row[]>('/people/departments').then((r) => setDepts(r.data)).catch(() => {}); }, []);

  const editable = tab !== 'teams'; // Team มีหน้าจัดการของตัวเองอยู่แล้ว

  const add = async () => {
    if (!newName.trim()) return;
    setBusy(true); setErr('');
    try {
      await api.post(`/people/${tab}`, {
        name: newName.trim(),
        ...(tab === 'positions' && newDept ? { departmentId: newDept } : {}),
      });
      setNewName(''); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const patch = async (id: string, body: Record<string, unknown>) => {
    try { await api.patch(`/people/${tab}/${id}`, body); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  const del = async (id: string) => {
    const noun = tab.replace(/s$/, '');
    if (!(await confirmAction({ title: `Delete this ${noun}?`, message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/people/${tab}/${id}`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  const usedCount = (r: Row) =>
    tab === 'teams' ? r._count?.members ?? 0 : r._count?.employees ?? 0;

  return (
    <Box>
      <Typography variant="h5" fontWeight={800}>People — Master Data</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Department is where someone belongs, Position is their job title, and System Role is what they
        may do in the app. Keep the three separate — a person can be Sales / Closer / Manager at once.
      </Typography>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <ToggleButtonGroup exclusive size="small" value={tab} onChange={(_, v) => v && setTab(v)}>
          {TABS.map((t) => <ToggleButton key={t.k} value={t.k} sx={{ px: 2.5, fontWeight: 700 }}>{t.label}</ToggleButton>)}
        </ToggleButtonGroup>
        <Box flexGrow={1} />
        <SearchField value={query} onChange={setQuery} placeholder="Search name, code or department" />
        {searching && (
          <Typography variant="caption" color="text.secondary">
            {shown.length} of {(rows ?? []).length}
          </Typography>
        )}
      </Stack>

      {editable && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" sx={{ flex: 1 }} value={newName} onChange={(e) => setNewName(e.target.value)}
              label={`Add a new ${tab.replace(/s$/, '')}`} />
            {tab === 'positions' && (
              <TextField select size="small" sx={{ minWidth: 200 }} label="Department"
                value={newDept} onChange={(e) => setNewDept(e.target.value)}>
                <MenuItem value="">— None —</MenuItem>
                {depts.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
            )}
            <Button variant="contained" startIcon={<AddIcon />} onClick={add} disabled={busy || !newName.trim()}>Add</Button>
          </Stack>
        </Paper>
      )}

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {loadError ? <Box sx={{ px: 2, py: 0.5 }}><LoadError what={tab} error={loadError} onRetry={load} /></Box> : (
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell>Name</TableCell>
                <TableCell>Code</TableCell>
                {tab === 'positions' && <TableCell>Department</TableCell>}
                <TableCell align="center">People</TableCell>
                <TableCell align="center">Status</TableCell>
                {editable && <TableCell align="right" />}
              </TableRow>
            </TableHead>
            <TableBody>
              {!rows && <TableSkeleton cols={(tab === 'positions' ? 5 : 4) + (editable ? 1 : 0)} rows={5} />}
              {shown.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    {editable ? (
                      <TextField size="small" variant="standard" defaultValue={r.name} inputProps={{ 'aria-label': `Name (${r.code})` }}
                        onBlur={(e) => e.target.value !== r.name && patch(r.id, { name: e.target.value })} />
                    ) : <Typography variant="body2" fontWeight={600}>{r.name}</Typography>}
                  </TableCell>
                  <TableCell><Chip size="small" variant="outlined" label={r.code} /></TableCell>
                  {tab === 'positions' && (
                    <TableCell>
                      <TextField select size="small" variant="standard" sx={{ minWidth: 150 }}
                        SelectProps={{ inputProps: { 'aria-label': `Department for ${r.name}` } }}
                        value={r.departmentId ?? ''}
                        onChange={(e) => patch(r.id, { name: r.name, departmentId: e.target.value })}>
                        <MenuItem value="">— None —</MenuItem>
                        {depts.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                      </TextField>
                    </TableCell>
                  )}
                  <TableCell align="center">{usedCount(r)}</TableCell>
                  <TableCell align="center">
                    <Chip size="small" color={r.isActive === false ? 'default' : 'success'}
                      label={r.isActive === false ? 'Inactive' : 'Active'} />
                  </TableCell>
                  {editable && (
                    <TableCell align="right">
                      <Tooltip title={usedCount(r) > 0 ? 'In use — cannot delete' : 'Delete'}>
                        <span>
                          <IconButton size="small" aria-label={usedCount(r) > 0 ? `${r.name} is in use and cannot be deleted` : `Delete ${r.name}`} disabled={usedCount(r) > 0} onClick={() => del(r.id)}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {rows && rows.length === 0 && (
                <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                  <EmptyState title={`No ${tab} yet`}
                    message={editable ? `Add a new ${tab.replace(/s$/, '')} with the field above.` : 'Teams are managed from the Employees page (Manage Teams).'} />
                </TableCell></TableRow>
              )}
              {rows && rows.length > 0 && shown.length === 0 && (
                <NoMatchRow query={query} cols={(tab === 'positions' ? 5 : 4) + (editable ? 1 : 0)}
                  what={tab.replace(/s$/, '')} onClear={() => setQuery('')} />
              )}
            </TableBody>
          </Table>
        )}
      </Paper>
    </Box>
  );
}
