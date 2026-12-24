import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableHead, TableRow, Tabs, Tooltip, Typography,
} from '@mui/material';
import HowToRegRoundedIcon from '@mui/icons-material/HowToRegRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import { useLocation, useNavigate } from 'react-router-dom';
import AgencyRequestDialog from '../components/agency/AgencyRequestDialog';
import { errMsg } from '../api/client';
import { agencyApproval, type ApprovalStatus } from '../api/agencyApproval';
import { agencyRequestsApi, type UnifiedRequest } from '../api/agencyRequests';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import ReasonDialog from '../components/ReasonDialog';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { AgeCell, AnswerCell, AskedByCell, UrgencyCell } from '../components/agency/RequestCells';
import { RequestActivityDrawer } from '../components/agency/RequestActivity';
import { pathForTab, stageColor } from '../utils/agencyRequests';
import { NO_DATES, chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';
import { usePageState } from '../hooks/usePageState';

/**
 * Agencies waiting for management sign-off - the Agency Approvals tab of Agency Requests (owner,
 * 2026-12-10: "it is the same concept: put together the activities, records and options").
 * `/agency-approvals` and the menu entry of that name land here.
 *
 * The whole workflow existed on the server and had no screen: submit → queue → approve / send back,
 * each audited, and approving does real work — the agency moves to the onboarding stage, four
 * onboarding tasks are created for its seller, a welcome email goes to the agency and the seller
 * gets a LINE greeting. None of it could ever run, because nothing called the endpoints and
 * `approvalStatus` defaults to `active`, so the queue was empty by construction.
 *
 * The default is deliberately left alone. Turning it to `draft` would put every new agency behind a
 * manager, which is a policy change and the owner's call, not a side effect of building the screen.
 * Until they decide, this is opt-in: somebody submits an agency that needs sign-off, and it appears
 * here.
 *
 * Its rows show what every request's row shows - who asked, who must answer, how long it has
 * waited, how urgent it is, the stage - read through the same list (GET /agency-requests, kind
 * approval), which keeps the approval queue's rule: the agencies in the viewer's sight. A row opens
 * the same activity record as any request. The decisions are the ones this page always had.
 *
 * "New request" sends staff a request about an agency; it lands on the Team Requests tab, beside
 * this one, where every request is listed with whether it is done.
 */

const TABS: { value: ApprovalStatus; label: string; help: string }[] = [
  { value: 'pending_approval', label: 'Waiting for approval', help: 'Submitted by a seller; waiting on management' },
  { value: 'draft', label: 'Sent back', help: 'Rejected with a reason — the seller fixes it and submits again' },
  { value: 'approved', label: 'Approved', help: 'Approved here; onboarding has started' },
];

/** The sub-tab is the URL too: `/agency-approvals?status=draft`. */
const tabOf = (search: string): ApprovalStatus => {
  const s = new URLSearchParams(search).get('status');
  return s === 'draft' || s === 'approved' ? s : 'pending_approval';
};

const COLS = ['Agency', 'Asked by', 'Must answer', 'Age', 'Urgency', 'Stage'];

export default function AgencyApprovalsPage() {
  const { user } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  // Manager, admin and super admin decide (a manager since 2026-12-03). The same three roles as
  // AGENCY_APPROVER_ROLES in api/src/agency/agency-approval.rules.ts, which the routes read.
  const canDecide = can(user, ADMIN_ROLES);
  const tab = tabOf(loc.search);
  const setTab = (v: ApprovalStatus) => nav(v === 'pending_approval' ? pathForTab('approvals') : `${pathForTab('approvals')}?status=${v}`);
  const [rows, setRows] = useState<UnifiedRequest[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<{ id: string; name: string } | null>(null);
  const [opened, setOpened] = useState<UnifiedRequest | null>(null);
  // New request (owner, 2026-11-26): `undefined` closed, `null` open with no agency chosen, a row = preset
  const [requestFor, setRequestFor] = useState<{ id: string; name: string } | null | undefined>(undefined);

  // All three lists in one read, for the numbers on the tabs. Only the latest load is shown:
  // Refresh pressed twice must not end on the older answer.
  const latest = useRef(0);
  // #40: the day each agency was sent for approval, From–To. The server dates it and narrows it, so
  // the numbers on the tabs count the same dates as the list.
  const [dates, setDates] = usePageState<FromTo>('approvals.dates', NO_DATES);
  const range = chosenDates(dates);
  const daysKey = JSON.stringify(datesParams(range));
  const load = useCallback(() => {
    const run = ++latest.current;
    agencyRequestsApi.list({ kind: 'approval', status: 'all', ...JSON.parse(daysKey) })
      .then((d) => { if (run === latest.current) { setRows(d.rows); setLoadError(''); } })
      .catch((e) => { if (run === latest.current) { setRows((r) => r ?? []); setLoadError(errMsg(e)); } });
  }, [daysKey]);
  useEffect(load, [load]);

  const queue = (status: ApprovalStatus) => (rows ?? []).filter((r) => r.stage === status);
  const shown = rows ? queue(tab) : null;
  const withCount = (label: string, n: number) => (n ? `${label} (${n})` : label);

  const approve = async (row: { id: string; name: string }) => {
    const ok = await confirmAction({
      title: `Approve ${row.name}?`,
      message:
        'This starts onboarding straight away: the agency moves to the onboarding stage, four '
        + 'onboarding tasks are created for its seller, a welcome email is sent to the agency, and '
        + 'the seller gets a LINE greeting. It cannot be undone from this page.',
      confirmLabel: 'Approve and start onboarding',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await agencyApproval.approve(row.id);
      toast.success(`${row.name} approved — onboarding started`);
      setOpened(null);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const sendBack = async (reason: string) => {
    const row = rejecting;
    setRejecting(null);
    if (!row) return;
    setBusy(true);
    try {
      await agencyApproval.reject(row.id, reason || undefined);
      toast.success(`${row.name} sent back to the seller`);
      setOpened(null);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  /** Approve and Send back, on a row and in its activity record alike. */
  const decisions = (r: UnifiedRequest) => (canDecide && r.stage !== 'approved' ? (
    <>
      <Button size="small" variant="contained" disabled={busy} onClick={() => approve({ id: r.id, name: r.agencyName })}>
        Approve
      </Button>
      <Button size="small" color="warning" disabled={busy} onClick={() => setRejecting({ id: r.id, name: r.agencyName })}>
        Send back
      </Button>
    </>
  ) : null);

  const active = TABS.find((t) => t.value === tab);

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="body2" color="text.secondary" maxWidth="70ch">
          An agency a seller has put forward for management sign-off. Approving it starts onboarding: the stage moves on, four onboarding tasks are created, the agency is emailed and the seller is told on LINE.
        </Typography>
        <Stack direction="row" gap={1}>
          <Button size="small" variant="outlined" startIcon={<AddTaskRoundedIcon />} onClick={() => setRequestFor(null)}>New request</Button>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
        </Stack>
      </Stack>

      {!canDecide && (
        <Alert severity="info" sx={{ mb: 2 }}>
          You can see this queue, but approving and sending back are for a manager or an administrator.
        </Alert>
      )}

      <FromToDates what="Sent" value={dates} onChange={setDates} backwards={range === 'backwards'} />
      <Tabs value={tab} onChange={(_, v: ApprovalStatus) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 1.5 }}>
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={<Tooltip title={t.help}><span>{withCount(t.label, queue(t.value).length)}</span></Tooltip>} />
        ))}
      </Tabs>

      {loadError && <LoadError what="the approval queue" error={loadError} onRetry={load} />}

      {shown === null ? (
        <Paper variant="outlined"><Table size="small"><TableBody>
          <TableSkeleton rows={4} cols={COLS.length + 1} />
        </TableBody></Table></Paper>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<HowToRegRoundedIcon />}
          title={datesApply(range) ? 'Nothing here on these dates' : tab === 'pending_approval' ? 'Nothing is waiting for approval' : `Nothing here`}
          message={
            datesApply(range)
              ? 'No agency on this tab was sent for approval between these dates. Choose other dates or clear them.'
              : tab === 'pending_approval'
                ? 'An agency appears here when somebody submits it for sign-off from the agency’s own page.'
                : active?.help
          }
        />
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          {busy && <LinearProgress />}
          <Table size="small">
            <TableHead>
              <TableRow>
                {COLS.map((h) => <TableCell key={h}>{h}</TableCell>)}
                <TableCell align="right">{canDecide && tab !== 'approved' ? 'Decision' : ''}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpened(r)}>
                  <TableCell>
                    <b>{r.agencyName}</b>
                    <Typography variant="caption" display="block" color="text.secondary">
                      {[r.agencyCode, r.what.replace(/^New agency( · )?/, '')].filter(Boolean).join(' · ') || 'New agency'}
                    </Typography>
                  </TableCell>
                  <TableCell><AskedByCell person={r.askedBy} /></TableCell>
                  <TableCell><AnswerCell r={r} /></TableCell>
                  <TableCell><AgeCell r={r} /></TableCell>
                  <TableCell><UrgencyCell r={r} /></TableCell>
                  <TableCell><Chip size="small" color={stageColor(r)} label={r.stageLabel} /></TableCell>
                  <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                    <Stack direction="row" gap={0.5} justifyContent="flex-end" flexWrap="wrap">
                      {/* a request about THIS agency to several people — every row, every tab */}
                      <Button size="small" startIcon={<AddTaskRoundedIcon />} onClick={() => setRequestFor({ id: r.id, name: r.agencyName })}>
                        Request
                      </Button>
                      {canDecide && tab !== 'approved' && decisions(r)}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Box sx={{ p: 1 }}>
            <Chip size="small" label={`${shown.length} agency(ies)`} />
          </Box>
        </Paper>
      )}

      <RequestActivityDrawer target={opened} onClose={() => setOpened(null)} actions={decisions} />

      {/* sent: it is listed, with whether it is done, on the Team Requests tab beside this one */}
      <AgencyRequestDialog open={requestFor !== undefined} agency={requestFor ?? null} onClose={() => setRequestFor(undefined)}
        onCreated={() => nav(pathForTab('team'))} />

      <ReasonDialog
        open={!!rejecting}
        title={`Send ${rejecting?.name ?? 'this agency'} back?`}
        label="What needs fixing?"
        description="The seller sees this reason, so say what to correct before submitting again."
        required
        confirmLabel="Send back"
        onCancel={() => setRejecting(null)}
        onConfirm={sendBack}
      />
    </Box>
  );
}
