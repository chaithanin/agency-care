import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import {
  SUPPORT_CATEGORY, SUPPORT_CAP, contactText, isOpenRequest, pathForRequest, supportStatusLabel, telHref, type SupportListRow,
} from '../utils/agencyRequests';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import StaffName from '../components/StaffName';
import RequestHelpDialog from '../components/RequestHelpDialog';
import { useRealtime } from '../realtime/realtime';
import { NO_DATES, chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';

/**
 * Agency Requests -> General Request Support (owner, 2026-12-05: "Add another topic data here as
 * General request support").
 *
 * Anything asked for on an agency's behalf that is not advertising or marketing materials. Each is
 * a help request of category `general_support`, so it reaches the same handlers with the same SLA,
 * and a row opens it on the Help Requests page where it is accepted and closed. This tab is the
 * list of them, and the place to ask for one.
 *
 * What each person sees is the help requests' own rule: a salesperson their own requests, the
 * people who handle requests all of them.
 *
 * Since 2026-12-15 (owner: "more categories; the opened date; urgent / normal; custom types;
 * details; the contact person and phone") a row also shows its type - one a manager added - its
 * details, who to contact at the agency, and the day it was opened.
 */
const COLS = ['Request No.', 'Agency', 'Request', 'Asked by', 'Handled by', 'Priority', 'Status', 'Opened'];
const PRIORITY_COLOR: Record<string, 'default' | 'info' | 'warning' | 'error'> = {
  low: 'default', normal: 'info', high: 'warning', urgent: 'error',
};

export default function GeneralSupportPanel() {
  const nav = useNavigate();
  const [rows, setRows] = useState<SupportListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  // #40: the day a request was opened, From–To, asked of the server: the list is the newest SUPPORT_CAP
  const [dates, setDates] = usePageState<FromTo>('support.dates', NO_DATES);
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));

  const load = useCallback(() => {
    api.get<SupportListRow[]>('/help-requests', { params: { category: SUPPORT_CATEGORY, limit: SUPPORT_CAP, ...JSON.parse(daysKey) } })
      .then((r) => { setRows(Array.isArray(r.data) ? r.data : []); setError(''); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [daysKey]);
  useEffect(() => { load(); }, [load]);
  useRealtime(['help_requests'], () => load());

  const { query, setQuery, filter, active: searching } = useTextFilter<SupportListRow>(
    (r) => [r.requestNo, r.subject, r.agencyName ?? '', r.requesterName ?? '', r.acceptedByName ?? '', supportStatusLabel(r.status), r.priority,
      r.requestTypeName ?? '', r.description ?? '', r.contactName ?? '', r.contactPhone ?? ''], '', 'support.q',
  );
  const shown = filter(rows);
  const pg = usePagination(shown, 'agency-requests-support');
  const open = rows.filter((r) => isOpenRequest('support', r.status)).length;
  const overdue = rows.filter((r) => r.overdue).length;

  return (
    <Box>
      {error && (
        <Alert severity="warning" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={load}>Try again</Button>}>
          Could not load the general support requests ({error}). The list below is not the whole picture.
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <SearchField value={query} onChange={setQuery} placeholder="Search request no., agency, request or person" width={340} />
        <FromToDates what="Opened" value={dates} onChange={setDates} backwards={range === 'backwards'} />
        <Typography variant="caption" color="text.secondary">
          {searching
            ? `${shown.length} of ${rows.length}`
            : !loading
              ? `${rows.length} ${rows.length === 1 ? 'request' : 'requests'} · ${open} still open${overdue ? ` · ${overdue} past the response time` : ''}${rows.length >= SUPPORT_CAP ? ` · showing the newest ${SUPPORT_CAP}` : ''}`
              : ''}
        </Typography>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAsking(true)}>New request</Button>
      </Stack>
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow>{COLS.map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {loading && <TableSkeleton rows={5} cols={COLS.length} />}
            {!loading && rows.length === 0 && !error && (
              <TableRow><TableCell colSpan={COLS.length} sx={{ p: 0 }}>
                {datesApply(range)
                  ? <EmptyState icon={<SupportAgentRoundedIcon />} title="No general support requests on these dates"
                      message="None was opened between these dates. Choose other dates or clear them."
                      onCreate={() => setDates(NO_DATES)} createLabel="Clear the dates" />
                  : <EmptyState icon={<SupportAgentRoundedIcon />} title="No general support requests yet"
                      message="Anything an agency needs that is not advertising or marketing materials. Press New request to ask for it." />}
              </TableCell></TableRow>
            )}
            {!loading && rows.length > 0 && shown.length === 0 && (
              <NoMatchRow query={query} cols={COLS.length} what="request" onClear={() => setQuery('')} />
            )}
            {pg.pageRows.map((r) => (
              <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(pathForRequest('support', r.id))}>
                <TableCell><b>{r.requestNo}</b></TableCell>
                <TableCell onClick={(e) => e.stopPropagation()}>
                  {r.agencyId
                    ? <Typography component={RouterLink} to={`/agencies/${r.agencyId}`} variant="body2" color="primary" sx={{ textDecoration: 'none' }}>{r.agencyName || 'Agency'}</Typography>
                    : '—'}
                  {contactText(r) && (
                    <Typography variant="caption" color="text.secondary" display="block" noWrap>
                      {r.contactName}{r.contactName && r.contactPhone ? ' · ' : ''}
                      {r.contactPhone && (telHref(r.contactPhone)
                        ? <a href={telHref(r.contactPhone)!} style={{ color: 'inherit' }}>{r.contactPhone}</a>
                        : r.contactPhone)}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ maxWidth: 280 }}>
                  {r.requestTypeName && <Chip size="small" variant="outlined" color="primary" label={r.requestTypeName} sx={{ mb: 0.25 }} />}
                  <Typography variant="body2">{r.subject}</Typography>
                  {r.description && (
                    <Tooltip title={<span style={{ whiteSpace: 'pre-wrap' }}>{r.description}</span>}>
                      <Typography variant="caption" color="text.secondary" display="block" noWrap>{r.description}</Typography>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell><StaffName name={r.requesterName} userId={r.requesterId} /></TableCell>
                <TableCell>
                  {r.acceptedById
                    ? <StaffName name={r.acceptedByName} userId={r.acceptedById} />
                    : <Typography variant="caption" color="text.disabled">Not taken yet</Typography>}
                </TableCell>
                <TableCell><Chip size="small" variant="outlined" color={PRIORITY_COLOR[r.priority] ?? 'default'} label={r.priority} /></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Chip size="small" color={statusColor(r.status)} label={supportStatusLabel(r.status)} />
                    {r.overdue && <Chip size="small" color="error" variant="outlined" label="Late" />}
                  </Stack>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </Paper>
      <RequestHelpDialog
        open={asking} onClose={() => setAsking(false)} onCreated={load}
        title="New general support request" defaultCategory={SUPPORT_CATEGORY} pickAgency
      />
    </Box>
  );
}
