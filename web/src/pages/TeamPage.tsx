import { useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Avatar, Table, TableHead, TableRow, TableCell, TableBody,
  CircularProgress, Grid, Chip, TextField, InputAdornment,
  Select, MenuItem, FormControl, InputLabel, Button, Divider, useMediaQuery,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import GroupsIcon from '@mui/icons-material/Groups';
import { api } from '../api/client';
import SellerCard from '../components/SellerCard';
import { useAuth } from '../auth/AuthContext';

interface TeamMember { id: string; name: string; code: string; position?: string }
interface TeamRow { id: string; name: string; code?: string; leaderId?: string | null; members: TeamMember[] }

// Manage teams + set team leaders — manager/super_admin/admin only
function TeamLeaderManager() {
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [newName, setNewName] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api.get<TeamRow[]>('/scheduling/teams').then((r) => setTeams(r.data)).catch(() => {});
  useEffect(() => { load(); }, []);
  const setLeader = async (teamId: string, leaderId: string) => {
    await api.put(`/scheduling/teams/${teamId}`, { leaderId: leaderId || null });
    setMsg('Team leader saved'); load();
  };
  const addTeam = async () => {
    if (!newName.trim()) return;
    await api.post('/scheduling/teams', { name: newName.trim() });
    setNewName(''); setMsg('Team created'); load();
  };
  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1.5} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <GroupsIcon fontSize="small" color="primary" /> Manage Teams & Team Leaders
      </Typography>
      <Stack spacing={1.5}>
        {teams.map((t) => (
          <Stack key={t.id} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}
            sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.5 }}>
            <Box sx={{ minWidth: 150 }}>
              <Typography fontWeight={700}><span className="notranslate" translate="no">{t.name}</span></Typography>
              <Typography variant="caption" color="text.secondary">{t.members.length} members</Typography>
            </Box>
            <FormControl size="small" sx={{ minWidth: 240 }}>
              <InputLabel>Team Leader</InputLabel>
              <Select label="Team Leader" value={t.leaderId ?? ''} onChange={(e) => setLeader(t.id, e.target.value)}>
                <MenuItem value=""><em>— None —</em></MenuItem>
                {t.members.map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    <span className="notranslate" translate="no">{m.name}</span>&nbsp;· {m.position}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            {t.leaderId && (
              <Chip size="small" color="primary" className="notranslate"
                label={`Leader: ${t.members.find((m) => m.id === t.leaderId)?.name ?? '—'}`} />
            )}
          </Stack>
        ))}
        {teams.length === 0 && <Typography variant="caption" color="text.secondary">No teams yet — create a new team below</Typography>}
        <Divider />
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" placeholder="New team name (e.g. Team A)" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <Button variant="outlined" size="small" onClick={addTeam} disabled={!newName.trim()}>+ Create team</Button>
          {msg && <Typography variant="caption" color="success.main">{msg}</Typography>}
        </Stack>
      </Stack>
    </Paper>
  );
}

interface Row {
  id: string; name: string; code: string; position?: string; photoUrl?: string | null;
  lead: number; prospect: number; customer: number;
  activity: number; task: number; deal: number; chat: number; quotation: number; salesOrder: number;
}
interface Resp { summary: { prospectPendingDeal: number; overdueActivity: number; overdueTask: number; overdueDeal: number }; rows: Row[] }

const num = (n: number) => (n ? <Typography variant="body2" fontWeight={700}>{n}</Typography> : <Typography variant="caption" color="text.disabled">–</Typography>);

export default function TeamPage() {
  const [sellerFor, setSellerFor] = useState<string | null>(null);
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  const isManager = ['manager', 'super_admin', 'admin'].includes(user?.activeRole ?? user?.role ?? '');
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    api.get<Resp>('/home/team').then((r) => setData(r.data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const rows = (data?.rows ?? []).filter((r) => !search || `${r.name} ${r.position ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const cards = data ? [
    { l: 'Prospect Pending Deal', v: data.summary.prospectPendingDeal, c: '#6366f1' },
    { l: 'Overdue Activity', v: data.summary.overdueActivity, c: '#f59e0b' },
    { l: 'Overdue Task', v: data.summary.overdueTask, c: '#ef4444' },
    { l: 'Overdue Deal', v: data.summary.overdueDeal, c: '#ec4899' },
  ] : [];

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
        <Stack direction="row" alignItems="center" spacing={1}>
          <GroupsIcon color="primary" /><Typography variant="h5" fontWeight={800}>Team</Typography>
        </Stack>
        <Grid container spacing={1} sx={{ maxWidth: 520 }}>
          {cards.map((c) => (
            <Grid item xs={6} sm={3} key={c.l}>
              <Paper sx={{ p: 1, textAlign: 'center', borderTop: `3px solid ${c.c}` }}>
                <Typography variant="h6" fontWeight={800}>{c.v}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>{c.l}</Typography>
              </Paper>
            </Grid>
          ))}
        </Grid>
      </Stack>

      {isManager && <TeamLeaderManager />}

      <Paper sx={{ p: 1.5, mb: 2 }}>
        <TextField size="small" placeholder="Search employee / position" value={search} onChange={(e) => setSearch(e.target.value)}
          sx={{ minWidth: 280 }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {rows.length === 0 && <Typography align="center" color="text.secondary" sx={{ py: 5 }}>No employees found</Typography>}
            {rows.map((r) => (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Avatar src={r.photoUrl || undefined} sx={{ width: 30, height: 30, fontSize: 12 }}>{r.name.slice(0, 2).toUpperCase()}</Avatar>
                  <Box>
                    <Typography variant="body2" fontWeight={600} onClick={() => setSellerFor(r.id)}
                          sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{r.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.position ?? ''}</Typography>
                  </Box>
                </Stack>
                <Grid container spacing={1} mt={0.5}>
                  {[
                    { l: 'Lead', v: r.lead },
                    { l: 'Prospect', v: r.prospect },
                    { l: 'Customer', v: r.customer },
                    { l: 'Activity', v: r.activity },
                    { l: 'Task', v: r.task },
                    { l: 'Deal', v: r.deal },
                    { l: 'Chat', v: r.chat },
                    { l: 'Quotation', v: r.quotation },
                    { l: 'Sales Order', v: r.salesOrder },
                  ].map((m) => (
                    <Grid item xs={4} key={m.l}>
                      <Typography variant="caption" color="text.secondary" display="block">{m.l}</Typography>
                      {num(m.v)}
                    </Grid>
                  ))}
                </Grid>
              </Paper>
            ))}
          </Stack>
        ) : (
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap' } }}>
                <TableCell>Employee</TableCell>
                <TableCell align="center">Lead</TableCell><TableCell align="center">Prospect</TableCell><TableCell align="center">Customer</TableCell>
                <TableCell align="center" colSpan={6} sx={{ borderBottom: 'none' }}>Ongoing</TableCell>
              </TableRow>
              <TableRow sx={{ '& th': { fontWeight: 600, fontSize: 11, color: 'text.secondary' } }}>
                <TableCell /><TableCell /><TableCell /><TableCell />
                <TableCell align="center">Activity</TableCell><TableCell align="center">Task</TableCell><TableCell align="center">Deal</TableCell>
                <TableCell align="center">Chat</TableCell><TableCell align="center">Quotation</TableCell><TableCell align="center">Sales Order</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={10} align="center" sx={{ py: 5, color: 'text.secondary' }}>No employees found</TableCell></TableRow>}
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Avatar src={r.photoUrl || undefined} sx={{ width: 30, height: 30, fontSize: 12 }}>{r.name.slice(0, 2).toUpperCase()}</Avatar>
                      <Box><Typography variant="body2" fontWeight={600} onClick={() => setSellerFor(r.id)}
                          sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.position ?? ''}</Typography></Box>
                    </Stack>
                  </TableCell>
                  <TableCell align="center">{num(r.lead)}</TableCell>
                  <TableCell align="center">{r.prospect ? <Chip size="small" color="warning" label={r.prospect} /> : num(0)}</TableCell>
                  <TableCell align="center">{num(r.customer)}</TableCell>
                  <TableCell align="center">{num(r.activity)}</TableCell>
                  <TableCell align="center">{num(r.task)}</TableCell>
                  <TableCell align="center">{num(r.deal)}</TableCell>
                  <TableCell align="center">{num(r.chat)}</TableCell>
                  <TableCell align="center">{num(r.quotation)}</TableCell>
                  <TableCell align="center">{num(r.salesOrder)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>

      <SellerCard employeeId={sellerFor} onClose={() => setSellerFor(null)} />
    </Box>
  );
}
