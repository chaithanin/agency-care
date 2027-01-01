import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, LinearProgress, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import CategoryRoundedIcon from '@mui/icons-material/CategoryRounded';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CampaignIcon from '@mui/icons-material/CampaignRounded';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import { useLocation, useNavigate } from 'react-router-dom';
import { errMsg } from '../api/client';
import { agencyRequestsApi, type RequestType, type StatusFilter, type UnifiedList, type UnifiedRequest } from '../api/agencyRequests';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import AgencyRequestDialog from '../components/agency/AgencyRequestDialog';
import TeamRequestsList, { useTeamRequests } from '../components/agency/TeamRequestsList';
import { AgeCell, AnswerCell, AskedByCell, UrgencyCell } from '../components/agency/RequestCells';
import { RequestActivityDrawer } from '../components/agency/RequestActivity';
import {
  REQUEST_TABS, STATUS_FILTERS, UNIFIED_KIND_LABEL, contactText, listLine, matchesTypeFilter, pathForTab, requestTypeLabel, stageColor,
  tabForPath, telHref, typeFilterOptions, type RequestTab,
} from '../utils/agencyRequests';
import { formatDate } from '../utils/format';
import { bangkokDateTime } from '../utils/activityHistory';
import RequestTypesDialog from '../components/agency/RequestTypesDialog';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import SearchField from '../components/SearchField';
import { useRealtime } from '../realtime/realtime';
import AdvertisingRequestsPage from './AdvertisingRequestsPage';
import AgencyApprovalsPage from './AgencyApprovalsPage';
import MaterialRequestsPanel from './MaterialRequestsPanel';
import GeneralSupportPanel from './GeneralSupportPanel';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

/** What the server calls a request an agency made in Booking (api/src/sales-support/sales-support.rules.ts). */
const SALES_SUPPORT_TYPE = 'Sales support';

/**
 * Agency Requests (2026-11-18) - everything asked for on an agency's behalf, in one place. Since
 * 2026-12-10 the agencies waiting for approval too: the owner, "it is the same concept: put
 * together the activities, records and options".
 *
 * The page that was "Advertising Support Requests" is now one tab of six. It was asked for by
 * somebody monitoring requests, who had one kind on a page of its own and the other kind nowhere
 * at all: "so we can add up here all requests for agency for monitoring".
 *
 *   All                       every kind in one list - the monitoring view: who asked, who must
 *                             answer, how long it has waited, how urgent it is; open or closed;
 *                             searched with its history
 *   Agency Approvals          agencies waiting for management sign-off (2026-12-10) - was its own page
 *   Team Requests             asked of staff with "New request" (2026-12-08) - done when each has finished
 *   Advertising Support       the page as it was, unchanged underneath
 *   Marketing Materials       the new kind, built to read the same way
 *   General Request Support   anything else (2026-12-05) - help requests of that category
 *
 * Every row of All and Agency Approvals opens the same activity record (RequestActivityDrawer); the
 * actions stay where they were - approve and send back on the approvals tab, the stage buttons on
 * each request's own dialog.
 *
 * Request types (owner, 2026-12-15: "more categories ... custom types"): a manager adds and retires
 * them with the Request types button; a General Request Support request may carry one, and every
 * list calls it by that name. The five kinds above stay exactly as they were.
 *
 * The tab is the URL (`tabForPath`), not a piece of state: `/advertising/:id` and
 * `/material-requests/:id` are what notifications link to, and each has to land on its own tab
 * with its request open. The menu has two entries, Agency Requests and Agency Approvals, and both
 * land here: `/advertising` on All, `/agency-approvals` on the approvals tab.
 */
export default function AgencyRequestsPage() {
  const loc = useLocation();
  const nav = useNavigate();
  const tab = tabForPath(loc.pathname, loc.search);
  // the types managers add (2026-12-15): the All tab filters by them; a manager gets the button
  const [types, setTypes] = useState<RequestType[]>([]);
  const [canManageTypes, setCanManageTypes] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const loadTypes = useCallback(() => {
    agencyRequestsApi.types()
      .then((d) => { setTypes(d.types ?? []); setCanManageTypes(!!d.canManage); })
      .catch(() => { /* the list still works without them */ });
  }, []);
  useEffect(loadTypes, [loadTypes]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <CampaignIcon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Agency Requests &amp; Approvals</Typography>
          <Typography variant="body2" color="text.secondary">
            Agencies waiting for approval, requests to your team, advertising support, marketing materials and anything else asked for on an agency&apos;s behalf.
          </Typography>
        </Box>
        <Box sx={{ flex: 1 }} />
        {canManageTypes && (
          <Button size="small" variant="outlined" startIcon={<CategoryRoundedIcon />} onClick={() => setTypesOpen(true)}>Request types</Button>
        )}
        <PageHistoryButton />
      </Stack>
      <RequestTypesDialog open={typesOpen} onClose={() => setTypesOpen(false)} onChanged={loadTypes} />
      <Tabs value={tab} onChange={(_, v: RequestTab) => nav(pathForTab(v))} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {REQUEST_TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
      </Tabs>
      {tab === 'all' && <AllRequests types={types} />}
      {tab === 'approvals' && <AgencyApprovalsPage />}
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

// Stage beside Type, so where each request stands is on screen without scrolling (2026-12-28)
const COLS = ['Type', 'Stage', 'Request', 'Agency', 'Opened', 'Asked by', 'Must answer', 'Age', 'Urgency'];

/**
 * Every kind in one list, the agencies waiting for approval among them (owner, 2026-12-10).
 *
 * The server puts the kinds together (GET /agency-requests): who asked, who must answer, how long it
 * has waited, how urgent it is. It also decides who sees which row - a manager all, anybody else the
 * requests about their agencies and the ones they made or must answer - and searches each request's
 * history as well as its own fields, closed ones included. A row opens its activity record.
 *
 * 2026-12-15: a row is called by its type where a manager gave it one, and shows the day it was
 * opened, its details and who to contact; the Type filter keeps one kind or one type.
 *
 * 2026-12-28, owner: "it must to show all request". The tab opens on every request, open and
 * closed - as Team Requests opens on All - with the open ones first; Open and Closed narrow it.
 */
function AllRequests({ types }: { types: RequestType[] }) {
  const [status, setStatus] = usePageState<StatusFilter>('requestsAll.status', 'all');
  const [text, setText] = usePageState('requestsAll.text', '');
  // starts at the search the list came Back with, so the first answer is already for it
  const [q, setQ] = useState(() => text.trim());
  const [from, setFrom] = usePageState('requestsAll.from', '');
  const [to, setTo] = usePageState('requestsAll.to', '');
  const [data, setData] = useState<UnifiedList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [opened, setOpened] = useState<UnifiedRequest | null>(null);
  const [typeFilter, setTypeFilter] = usePageState('requestsAll.type', '');

  // typing settles before it asks the server
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 400);
    return () => clearTimeout(t);
  }, [text]);

  // only the latest answer is shown: a slow search must not overwrite a newer one
  const latest = useRef(0);
  useEffect(() => {
    const run = ++latest.current;
    setLoading(true);
    agencyRequestsApi.list({ status, q: q || undefined, from: from || undefined, to: to || undefined })
      .then((d) => { if (run === latest.current) { setData(d); setError(''); } })
      .catch((e) => { if (run === latest.current) setError(errMsg(e)); })
      .finally(() => { if (run === latest.current) setLoading(false); });
  }, [status, q, from, to, retry]);
  // 'tasks': a sales support request from Booking arrives as tasks, and taking one changes its stage
  useRealtime(['help_requests', 'tasks'], () => setRetry((n) => n + 1));

  const loadedRows = data?.rows ?? [];
  const rows = loadedRows.filter((r) => matchesTypeFilter(r, typeFilter));
  const typeOptions = typeFilterOptions(loadedRows, types);
  // One kind failing to load must not hide the other - and must not pass for "there are none".
  const failed = data?.failed ?? [];
  const pg = usePagination(rows, 'agency-requests-all');
  const narrowed = !!q || !!from || !!to || !!typeFilter;

  return (
    <Box>
      {failed.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          Could not load {failed.map((f) => UNIFIED_KIND_LABEL[f.kind].toLowerCase()).join(' or ')}. The list below is missing them - it is not the whole picture.
        </Alert>
      )}
      {error && <LoadError what="the requests" error={error} onRetry={() => setRetry((n) => n + 1)} />}
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v: StatusFilter | null) => { if (v) setStatus(v); }} aria-label="Open or closed">
          {STATUS_FILTERS.map((f) => (
            <ToggleButton key={f.key} value={f.key} sx={{ px: 1.5 }}><Tooltip title={f.help}><span>{f.label}</span></Tooltip></ToggleButton>
          ))}
        </ToggleButtonGroup>
        <SearchField value={text} onChange={setText} placeholder="Search requests and their history: no., agency, person, note" width={360} />
        <TextField size="small" type="date" label="Made from" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} sx={{ width: 160 }} />
        <TextField size="small" type="date" label="to" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} sx={{ width: 160 }} />
        {(from || to) && <Button size="small" onClick={() => { setFrom(''); setTo(''); }}>Any date</Button>}
        <TextField select size="small" label="Type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} sx={{ width: 190 }}>
          {typeOptions.map((o) => <MenuItem key={o.value || 'all'} value={o.value}>{o.label}</MenuItem>)}
        </TextField>
        <Typography variant="caption" color="text.secondary">
          {data && !loading ? listLine(rows, data.capped) : ''}
        </Typography>
      </Stack>
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {loading && data && <LinearProgress />}
        <Table size="small">
          <TableHead><TableRow>{COLS.map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {loading && !data && <TableSkeleton rows={5} cols={COLS.length} />}
            {!loading && data && rows.length === 0 && !narrowed && failed.length === 0 && (
              <TableRow><TableCell colSpan={COLS.length} sx={{ p: 0 }}>
                <EmptyState icon={<CampaignIcon />} title={status === 'closed' ? 'No closed requests yet' : status === 'open' ? 'Nothing is waiting' : 'No requests yet'}
                  message="Requests to your team, agencies waiting for approval, and requests for advertising support, marketing materials or general support appear here. Create one from its own tab." />
              </TableCell></TableRow>
            )}
            {!loading && data && rows.length === 0 && narrowed && (
              <TableRow><TableCell colSpan={COLS.length} sx={{ py: 4, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">
                  No {status === 'all' ? '' : `${status} `}request matches{q ? ` “${q}”` : ''}{from || to ? ' in those dates' : ''}{typeFilter ? ' of that type' : ''}.
                </Typography>
                <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 1 }}>
                  {status !== 'all' && <Button size="small" onClick={() => setStatus('all')}>Look in open and closed</Button>}
                  <Button size="small" onClick={() => { setText(''); setFrom(''); setTo(''); setTypeFilter(''); }}>Clear the search</Button>
                </Stack>
              </TableCell></TableRow>
            )}
            {pg.pageRows.map((r) => (
              <TableRow key={r.key} hover sx={{ cursor: 'pointer' }} onClick={() => setOpened(r)}>
                <TableCell>
                  <Tooltip title={r.typeName ? `${UNIFIED_KIND_LABEL[r.kind]} · ${r.typeName}` : ''}>
                    <Chip size="small" variant={r.typeName === SALES_SUPPORT_TYPE ? 'filled' : 'outlined'} color={r.typeName === SALES_SUPPORT_TYPE ? 'error' : r.typeName ? 'primary' : 'default'} label={requestTypeLabel(r)} />
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}><Chip size="small" color={stageColor(r)} label={r.stageLabel} /></TableCell>
                <TableCell sx={{ maxWidth: 320 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <Typography variant="body2" fontWeight={700} noWrap>{r.requestNo || r.what || '—'}</Typography>
                    {r.fileCount > 0 && (
                      <Tooltip title={`${r.fileCount} ${r.fileCount === 1 ? 'document' : 'documents'}`}>
                        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', color: 'text.secondary' }}>
                          <AttachFileIcon sx={{ fontSize: 15 }} /><Typography variant="caption">{r.fileCount}</Typography>
                        </Box>
                      </Tooltip>
                    )}
                  </Stack>
                  {r.requestNo && r.what && <Typography variant="caption" color="text.secondary" display="block" noWrap>{r.what}</Typography>}
                  {r.details && r.details !== r.what && (
                    <Tooltip title={<span style={{ whiteSpace: 'pre-wrap' }}>{r.details}</span>}>
                      <Typography variant="caption" color="text.secondary" display="block" noWrap>{r.details}</Typography>
                    </Tooltip>
                  )}
                  {r.historyMatch && <Typography variant="caption" color="info.main" display="block">Found in its history</Typography>}
                </TableCell>
                <TableCell>
                  {r.agencyName || '—'}{r.agencyCode && r.kind !== 'approval' ? ` (${r.agencyCode})` : ''}
                  {contactText(r) && (
                    <Tooltip title={r.contactFrom === 'agency' ? 'The agency’s contact, from its record' : 'The contact given on the request'}>
                      <Typography variant="caption" color="text.secondary" display="block" noWrap onClick={(e) => e.stopPropagation()}>
                        {r.contactName}{r.contactName && r.contactPhone ? ' · ' : ''}
                        {r.contactPhone && (telHref(r.contactPhone)
                          ? <a href={telHref(r.contactPhone)!} style={{ color: 'inherit' }}>{r.contactPhone}</a>
                          : r.contactPhone)}
                      </Typography>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title={bangkokDateTime(r.createdAt)}><span>{formatDate(r.createdAt)}</span></Tooltip>
                </TableCell>
                <TableCell><AskedByCell person={r.askedBy} /></TableCell>
                <TableCell><AnswerCell r={r} /></TableCell>
                <TableCell><AgeCell r={r} /></TableCell>
                <TableCell><UrgencyCell r={r} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </Paper>
      <RequestActivityDrawer target={opened} onClose={() => setOpened(null)} />
    </Box>
  );
}
