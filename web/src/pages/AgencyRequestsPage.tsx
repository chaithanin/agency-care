import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, Typography,
} from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CampaignIcon from '@mui/icons-material/CampaignRounded';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { materialRequestsApi } from '../api/materialRequests';
import { teamRequestsApi, type TeamRequest } from '../api/teamRequests';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import AgencyRequestDialog from '../components/agency/AgencyRequestDialog';
import TeamRequestsList, { useTeamRequests } from '../components/agency/TeamRequestsList';
import {
  KIND_LABEL, REQUEST_TABS, SUPPORT_CAP, SUPPORT_CATEGORY, materialStageTone, mergeRequests, monitorLine, pathForRequest, pathForTab, tabForPath,
  type AdvertisingListRow, type AnyRequestRow, type MaterialListRow, type RequestTab, type SupportListRow,
} from '../utils/agencyRequests';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import AdvertisingRequestsPage from './AdvertisingRequestsPage';
import MaterialRequestsPanel from './MaterialRequestsPanel';
import GeneralSupportPanel from './GeneralSupportPanel';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

/**
 * Agency Requests (2026-11-18) - everything asked for on an agency's behalf, in one place.
 *
 * The page that was "Advertising Support Requests" is now one tab of five. It was asked for by
 * somebody monitoring requests, who had one kind on a page of its own and the other kind nowhere
 * at all: "so we can add up here all requests for agency for monitoring".
 *
 *   All                       every kind in one list, newest first - the monitoring view
 *   Team Requests             asked of staff with "New request" (2026-12-08) - done when each has finished
 *   Advertising Support       the page as it was, unchanged underneath
 *   Marketing Materials       the new kind, built to read the same way
 *   General Request Support   anything else (2026-12-05) - help requests of that category
 *
 * The tab is the URL (`tabForPath`), not a piece of state: `/advertising/:id` and
 * `/material-requests/:id` are what notifications link to, and each has to land on its own tab
 * with its request open.
 */
export default function AgencyRequestsPage() {
  const loc = useLocation();
  const nav = useNavigate();
  const tab = tabForPath(loc.pathname, loc.search);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <CampaignIcon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Agency Requests</Typography>
          <Typography variant="body2" color="text.secondary">
            Requests to your team, advertising support, marketing materials and anything else asked for on an agency&apos;s behalf.
          </Typography>
        </Box>
        <Box sx={{ flex: 1 }} />
        <PageHistoryButton />
      </Stack>
      <Tabs value={tab} onChange={(_, v: RequestTab) => nav(pathForTab(v))} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {REQUEST_TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
      </Tabs>
      {tab === 'all' && <AllRequests />}
      {tab === 'team' && <TeamRequests onlyId={new URLSearchParams(loc.search).get('request')} />}
      {tab === 'advertising' && <AdvertisingRequestsPage embedded />}
      {tab === 'materials' && <MaterialRequestsPanel />}
      {tab === 'support' && <GeneralSupportPanel />}
    </Box>
  );
}

/** The requests sent to staff. Sent from here too, by the people who may give others a task. */
function TeamRequests({ onlyId }: { onlyId: string | null }) {
  const nav = useNavigate();
  const { user } = useAuth();
  const maySend = can(user, [...ADMIN_ROLES, 'closer']);
  const requests = useTeamRequests();
  const [sending, setSending] = useState(false);
  const [sends, setSends] = useState(0);
  const showAll = () => nav(pathForTab('team'), { replace: true });
  return (
    <Box>
      {maySend && (
        <Button size="small" variant="contained" startIcon={<AddTaskRoundedIcon />} onClick={() => setSending(true)} sx={{ mb: 1.5 }}>New request</Button>
      )}
      <TeamRequestsList key={sends} rows={requests.rows} error={requests.error} onRetry={requests.reload}
        onNew={maySend ? () => setSending(true) : undefined} onlyId={onlyId} onShowAll={showAll} />
      <AgencyRequestDialog open={sending} onClose={() => setSending(false)}
        onCreated={() => { showAll(); setSends((n) => n + 1); requests.reload(); }} />
    </Box>
  );
}

const COLS = ['Type', 'Request No.', 'Agency', 'Request', 'Stage', 'Documents', 'Date'];
const chipColor = (r: AnyRequestRow) => (r.kind === 'materials'
  ? statusColor(materialStageTone(r.stage))
  : r.kind === 'support' || r.kind === 'team' ? statusColor(r.stage)
  // the advertising page's own mapping: every approval step is "waiting", running is in progress
  : statusColor(['marketing', 'agency_support', 'cmo', 'ceo'].includes(r.stage) ? 'pending_approval' : r.stage === 'running' ? 'in_progress' : r.stage));

function AllRequests() {
  const nav = useNavigate();
  const [ads, setAds] = useState<AdvertisingListRow[]>([]);
  const [materials, setMaterials] = useState<MaterialListRow[]>([]);
  const [support, setSupport] = useState<SupportListRow[]>([]);
  const [team, setTeam] = useState<TeamRequest[]>([]);
  const [loading, setLoading] = useState(true);
  // One kind failing to load must not hide the other - and must not pass for "there are none".
  const [failed, setFailed] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api.get<AdvertisingListRow[]>('/advertising-requests').then((r) => r.data ?? []),
      materialRequestsApi.list(),
      api.get<SupportListRow[]>('/help-requests', { params: { category: SUPPORT_CATEGORY, limit: SUPPORT_CAP } }).then((r) => r.data ?? []),
      teamRequestsApi.list(),
    ]).then(([a, m, s, t]) => {
      if (cancelled) return;
      const bad: string[] = [];
      if (a.status === 'fulfilled') setAds(a.value); else bad.push(`advertising requests (${errMsg(a.reason)})`);
      if (m.status === 'fulfilled') setMaterials(m.value); else bad.push(`marketing material requests (${errMsg(m.reason)})`);
      if (s.status === 'fulfilled') setSupport(s.value); else bad.push(`general support requests (${errMsg(s.reason)})`);
      if (t.status === 'fulfilled') setTeam(t.value); else bad.push(`requests to the team (${errMsg(t.reason)})`);
      setFailed(bad);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const rows = useMemo(() => mergeRequests(ads, materials, support, team), [ads, materials, support, team]);
  const { query, setQuery, filter, active: searching } = useTextFilter<AnyRequestRow>(
    (r) => [r.requestNo, r.agencyName, r.agencyCode, r.what, r.stageLabel, r.stage, KIND_LABEL[r.kind]],
  );
  const shown = filter(rows);
  const pg = usePagination(shown, 'agency-requests-all');

  return (
    <Box>
      {failed.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          Could not load {failed.join(' or ')}. The list below is missing them - it is not the whole picture.
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery} placeholder="Search request no., agency, campaign, item or stage" width={360} />
        <Typography variant="caption" color="text.secondary">
          {searching ? `${shown.length} of ${rows.length}` : !loading ? monitorLine(rows, ads.length, materials.length, support.length) : ''}
        </Typography>
      </Stack>
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow>{COLS.map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {loading && <TableSkeleton rows={5} cols={COLS.length} />}
            {!loading && rows.length === 0 && failed.length === 0 && (
              <TableRow><TableCell colSpan={COLS.length} sx={{ p: 0 }}>
                <EmptyState icon={<CampaignIcon />} title="No requests yet"
                  message="Requests to your team, and for advertising support, marketing materials or general support, appear here. Create one from its own tab." />
              </TableCell></TableRow>
            )}
            {!loading && rows.length > 0 && shown.length === 0 && (
              <NoMatchRow query={query} cols={COLS.length} what="request" onClear={() => setQuery('')} />
            )}
            {pg.pageRows.map((r) => (
              <TableRow key={r.key} hover sx={{ cursor: 'pointer' }} onClick={() => nav(pathForRequest(r.kind, r.id))}>
                <TableCell><Chip size="small" variant="outlined" label={KIND_LABEL[r.kind]} /></TableCell>
                <TableCell><b>{r.requestNo || '—'}</b></TableCell>
                <TableCell>{r.agencyName || '—'}{r.agencyCode ? ` (${r.agencyCode})` : ''}</TableCell>
                <TableCell>{r.what || '—'}</TableCell>
                <TableCell><Chip size="small" color={chipColor(r)} label={r.stageLabel} /></TableCell>
                <TableCell>
                  {r.fileCount
                    ? <Chip size="small" variant="outlined" icon={<AttachFileIcon />} label={r.fileCount} aria-label={`${r.fileCount} ${r.fileCount === 1 ? 'document' : 'documents'}`} />
                    : <Typography variant="caption" color="text.disabled">None</Typography>}
                </TableCell>
                <TableCell>{formatDate(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </Paper>
    </Box>
  );
}
