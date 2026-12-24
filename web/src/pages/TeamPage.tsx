import { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Avatar, Table, TableHead, TableRow, TableCell, TableBody,
  Grid, Chip, TextField, InputAdornment,
  Select, MenuItem, FormControl, InputLabel, Button, Divider, useMediaQuery,
  Alert, Tooltip, Link,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import SearchIcon from '@mui/icons-material/Search';
import GroupsIcon from '@mui/icons-material/Groups';
import { api, errMsg } from '../api/client';
import SellerCard from '../components/SellerCard';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { toast } from '../components/toast';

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
    try {
      await api.put(`/scheduling/teams/${teamId}`, { leaderId: leaderId || null });
      setMsg('Team leader saved'); load();
    } catch (e) { toast.error(errMsg(e)); }
  };
  const addTeam = async () => {
    if (!newName.trim()) return;
    try {
      await api.post('/scheduling/teams', { name: newName.trim() });
      setNewName(''); setMsg('Team created'); load();
    } catch (e) { toast.error(errMsg(e)); }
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
interface Resp {
  summary: {
    prospectPendingDeal: number; overdueActivity: number; overdueTask: number;
    overdueDeal: number | null;
    /** Which date the figure counted, printed under the tile. */
    overdueDealBasis?: string;
  };
  rows: Row[];
}

/** AC-08 - what `GET /home/teams-overview` answers. */
interface TeamMetricsRow {
  team: { id: string; code: string; name: string } | null;
  sellers: number;
  agencies: number;
  agencyVisits: number;
  officeVisits: number;
  tasksPending: number;
  tasksCompleted: number;
  unitsSold: number;
  unitsHolding: number;
  planVisitTarget: number;
  planWorkDayTarget: number;
  planNewAgencyTarget: number;
}
interface Overview {
  rows: TeamMetricsRow[];
  totals: { teams: number; sellers: number; agencies: number; agencyVisits: number; officeVisits: number; tasksPending: number; tasksCompleted: number; unitsSold: number; unitsHolding: number };
  soldUnitsDefinition: string;
  period: { label: string };
}

const num = (n: number) => (n ? <Typography variant="body2" fontWeight={700}>{n}</Typography> : <Typography variant="caption" color="text.disabled">–</Typography>);

export default function TeamPage() {
  const [sellerFor, setSellerFor] = useState<string | null>(null);
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  /**
   * AC-08 - the real role, not `activeRole`.
   *
   * `activeRole` is the UI's role switcher: an admin viewing as sales, or anyone whose switcher
   * happens to say manager. It is not a permission, and this page was gating on it. The server
   * now refuses non-admins outright, so reading the switcher here would only produce a page that
   * renders and then fails every request.
   */
  /**
   * The same list the server checks - TEAMS_OVERVIEW_ROLES in home/teams-overview.rules.ts.
   * Managers are included by the owner's decision (2026-10-13); the written request said
   * admin-only, and they had access before. If these two lists ever disagree, the page either
   * renders and then 403s, or hides something the server would have served.
   */
  const canSeeOverview = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  const isManager = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [ovErr, setOvErr] = useState('');
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = usePageState('team.q', '', { url: 'q' });
  const [loadError, setLoadError] = useState('');

  const load = () => {
    setLoading(true); setLoadError('');
    api.get<Resp>('/home/team').then((r) => setData(r.data)).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!canSeeOverview) return;   // the server refuses anyway; no point asking for a 403
    api.get<Overview>('/home/teams-overview')
      .then((r) => setOverview(r.data))
      .catch((e) => setOvErr(errMsg(e)));
  }, [canSeeOverview]);

  const rows = useMemo(
    () => (data?.rows ?? []).filter((r) => !search || `${r.name} ${r.position ?? ''}`.toLowerCase().includes(search.toLowerCase())),
    [data, search],
  );
  const pg = usePagination(rows, 'team.members');
  const teamEmpty = search && (data?.rows.length ?? 0) > 0
    ? <EmptyState title="No matching employees" message="Nobody matches this search. Clear it to see the whole team." />
    : <EmptyState title="No team members yet" message="Employees in your team will appear here once they are assigned." />;
  const cards = data ? [
    { l: 'Prospect Pending Deal', v: data.summary.prospectPendingDeal, c: '#6366f1' },
    { l: 'Overdue Activity', v: data.summary.overdueActivity, c: '#f59e0b' },
    { l: 'Overdue Task', v: data.summary.overdueTask, c: '#ef4444' },
    // The basis travels with the number. The deals board has no expected-close date, so the
    // owner chose the follow-up date as the stand-in - a reader who does not know that would
    // take this for something else.
    {
      l: data.summary.overdueDealBasis
        ? `Overdue Deal (${data.summary.overdueDealBasis})`
        : 'Overdue Deal',
      v: data.summary.overdueDeal ?? '—',
      c: '#ec4899',
      hint: data.summary.overdueDeal == null
        ? 'Not measured yet — what makes a deal overdue has not been agreed'
        : 'An open deal whose follow-up date has passed. The board has no expected-close date.',
    },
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
              <Tooltip title={(c as { hint?: string }).hint ?? ''}>
                <Paper sx={{ p: 1, textAlign: 'center', borderTop: `3px solid ${c.c}` }}>
                  <Typography variant="h6" fontWeight={800}>{c.v}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>{c.l}</Typography>
                </Paper>
              </Tooltip>
            </Grid>
          ))}
        </Grid>
      </Stack>

      {/*
        These four figures cover the people on this page, and this page lists the staff who are
        still here. An open deal left behind by somebody who has gone is therefore in none of them,
        however late it gets - so the page says so rather than letting the tiles read as complete.
      */}
      {canSeeOverview && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
          These figures cover people who are still here. Open deals left behind by somebody who has
          gone are counted nowhere —{' '}
          <Link component={RouterLink} to="/deals/departed" underline="hover">hand them to somebody who is here</Link>.
        </Typography>
      )}

      {/* AC-08 - per-team metrics. Admin only, and the server enforces it too. */}
      {canSeeOverview && ovErr && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setOvErr('')}>
          Could not load the team metrics - {ovErr}
        </Alert>
      )}
      {canSeeOverview && overview && (
        <Paper sx={{ mb: 2, overflowX: 'auto' }}>
          <Box sx={{ px: 2, pt: 1.5 }}>
            <Typography variant="subtitle1" fontWeight={800}>Teams overview</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {overview.totals.teams} team(s) · {overview.totals.sellers} seller(s) · period: {overview.period.label}
            </Typography>
            {/* The count never appears bare - same rule as the agency pages. */}
            <Typography variant="caption" color="text.secondary" display="block">
              Units sold: {overview.soldUnitsDefinition}
            </Typography>
          </Box>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Team</TableCell>
                <TableCell align="right">Sellers</TableCell>
                <TableCell align="right">Agencies</TableCell>
                <TableCell align="right">Agency visits</TableCell>
                <TableCell align="right">Visited us</TableCell>
                <TableCell align="right">Tasks pending</TableCell>
                <TableCell align="right">Tasks done</TableCell>
                <TableCell align="right">Units sold</TableCell>
                <TableCell align="right">Units holding</TableCell>
                <TableCell align="right">Plan: visits</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {overview.rows.map((r) => (
                <TableRow key={r.team?.id ?? '__none__'} hover>
                  <TableCell>
                    {r.team
                      ? <Typography variant="body2" fontWeight={700}>{r.team.name}</Typography>
                      /* Sellers nobody put in a team still sell units; dropping them would make
                         these totals disagree with every other report. */
                      : <Typography variant="body2" color="text.secondary">No team assigned</Typography>}
                  </TableCell>
                  <TableCell align="right">{num(r.sellers)}</TableCell>
                  <TableCell align="right">{num(r.agencies)}</TableCell>
                  <TableCell align="right">{num(r.agencyVisits)}</TableCell>
                  <TableCell align="right">{num(r.officeVisits)}</TableCell>
                  <TableCell align="right">{num(r.tasksPending)}</TableCell>
                  <TableCell align="right">{num(r.tasksCompleted)}</TableCell>
                  <TableCell align="right">{num(r.unitsSold)}</TableCell>
                  <TableCell align="right">{num(r.unitsHolding)}</TableCell>
                  <TableCell align="right">{num(r.planVisitTarget)}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell><Typography variant="caption" fontWeight={800}>Total</Typography></TableCell>
                <TableCell align="right">{num(overview.totals.sellers)}</TableCell>
                <TableCell align="right">{num(overview.totals.agencies)}</TableCell>
                <TableCell align="right">{num(overview.totals.agencyVisits)}</TableCell>
                <TableCell align="right">{num(overview.totals.officeVisits)}</TableCell>
                <TableCell align="right">{num(overview.totals.tasksPending)}</TableCell>
                <TableCell align="right">{num(overview.totals.tasksCompleted)}</TableCell>
                <TableCell align="right">{num(overview.totals.unitsSold)}</TableCell>
                <TableCell align="right">{num(overview.totals.unitsHolding)}</TableCell>
                <TableCell align="right">{num(overview.totals.teams ? overview.rows.reduce((n, r) => n + r.planVisitTarget, 0) : 0)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Paper>
      )}

      {isManager && <TeamLeaderManager />}

      <Paper sx={{ p: 1.5, mb: 2 }}>
        <TextField size="small" placeholder="Search employee / position" value={search} onChange={(e) => setSearch(e.target.value)}
          sx={{ minWidth: 280 }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
      </Paper>

      <Paper sx={{ overflowX: 'auto' }}>
        {loadError ? <Box sx={{ px: 2, py: 0.5 }}><LoadError what="your team" error={loadError} onRetry={load} /></Box>
          : loading ? (isMobile ? <ListSkeleton rows={5} /> : <Table size="small"><TableBody><TableSkeleton cols={10} rows={6} /></TableBody></Table>)
          : isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {rows.length === 0 && teamEmpty}
            {pg.pageRows.map((r) => (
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
            <TablePager {...pg.pager} />
          </Stack>
        ) : (
          <>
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
              {rows.length === 0 && <TableRow><TableCell colSpan={10} sx={{ p: 0 }}>{teamEmpty}</TableCell></TableRow>}
              {pg.pageRows.map((r) => (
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
          <TablePager {...pg.pager} />
          </>
        )}
      </Paper>

      <SellerCard employeeId={sellerFor} onClose={() => setSellerFor(null)} />
    </Box>
  );
}
