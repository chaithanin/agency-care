import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableHead, TableRow, Tabs, Tooltip, Typography,
} from '@mui/material';
import HowToRegRoundedIcon from '@mui/icons-material/HowToRegRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import AgencyRequestDialog from '../components/agency/AgencyRequestDialog';
import { errMsg } from '../api/client';
import { agencyApproval, type ApprovalRow, type ApprovalStatus } from '../api/agencyApproval';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import ReasonDialog from '../components/ReasonDialog';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDate } from '../utils/format';

/**
 * Agencies waiting for management sign-off.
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
 */

const TABS: { value: ApprovalStatus; label: string; help: string }[] = [
  { value: 'pending_approval', label: 'Waiting for approval', help: 'Submitted by a seller; waiting on management' },
  { value: 'draft', label: 'Sent back', help: 'Rejected with a reason — the seller fixes it and submits again' },
  { value: 'approved', label: 'Approved', help: 'Approved here; onboarding has started' },
];

export default function AgencyApprovalsPage() {
  const { user } = useAuth();
  // Manager, admin and super admin decide (a manager since 2026-12-03). The same three roles as
  // AGENCY_APPROVER_ROLES in api/src/agency/agency-approval.rules.ts, which the routes read.
  const canDecide = can(user, ADMIN_ROLES);
  const [tab, setTab] = useState<ApprovalStatus>('pending_approval');
  const [rows, setRows] = useState<ApprovalRow[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<ApprovalRow | null>(null);
  // New request (owner, 2026-11-26): `undefined` closed, `null` open with no agency chosen, a row = preset
  const [requestFor, setRequestFor] = useState<{ id: string; name: string } | null | undefined>(undefined);

  const load = useCallback(() => {
    setRows(null);
    setLoadError('');
    agencyApproval.queue(tab)
      .then(setRows)
      .catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  }, [tab]);

  useEffect(load, [load]);

  const approve = async (row: ApprovalRow) => {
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
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const active = TABS.find((t) => t.value === tab)!;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Agency', to: '/agencies' }, { label: 'Approvals' }]} />

      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="h5" fontWeight={800}>Agency Approvals</Typography>
        <Stack direction="row" gap={1}>
          <Button size="small" variant="contained" startIcon={<AddTaskRoundedIcon />} onClick={() => setRequestFor(null)}>New request</Button>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
        </Stack>
      </Stack>

      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="70ch">
        An agency a seller has put forward for management sign-off. Approving it starts onboarding:
        the stage moves on, four onboarding tasks are created, the agency is emailed and the seller
        is told on LINE.
      </Typography>

      {!canDecide && (
        <Alert severity="info" sx={{ mb: 2 }}>
          You can see this queue, but approving and sending back are for a manager or an administrator.
        </Alert>
      )}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 1 }}>
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={<Tooltip title={t.help}><span>{t.label}</span></Tooltip>} />
        ))}
      </Tabs>

      {loadError && <LoadError what="the approval queue" error={loadError} onRetry={load} />}

      {rows === null ? (
        <Paper variant="outlined"><Table size="small"><TableBody>
          <TableSkeleton rows={4} cols={5} />
        </TableBody></Table></Paper>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<HowToRegRoundedIcon />}
          title={tab === 'pending_approval' ? 'Nothing is waiting for approval' : `Nothing here`}
          message={
            tab === 'pending_approval'
              ? 'An agency appears here when somebody submits it for sign-off from the agency’s own page.'
              : active.help
          }
        />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Agency</TableCell>
                <TableCell>Zone</TableCell>
                <TableCell>Added by</TableCell>
                <TableCell>Created</TableCell>
                <TableCell align="right">{canDecide && tab !== 'approved' ? 'Decision' : ''}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <b>{r.name}</b>
                    {r.code && <Typography variant="caption" display="block" color="text.secondary">{r.code}</Typography>}
                  </TableCell>
                  <TableCell>{r.zone || '—'}</TableCell>
                  <TableCell>{r.addedBy?.name ?? '—'}</TableCell>
                  <TableCell>{formatDate(r.createdAt)}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" gap={0.5} justifyContent="flex-end" flexWrap="wrap">
                      {/* a request about THIS agency to several people — every row, every tab */}
                      <Button size="small" startIcon={<AddTaskRoundedIcon />} onClick={() => setRequestFor({ id: r.id, name: r.name })}>
                        Request
                      </Button>
                      {canDecide && tab !== 'approved' && (
                        <>
                          <Button size="small" variant="contained" disabled={busy} onClick={() => approve(r)}>
                            Approve
                          </Button>
                          <Button size="small" color="warning" disabled={busy} onClick={() => setRejecting(r)}>
                            Send back
                          </Button>
                        </>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Box sx={{ p: 1 }}>
            <Chip size="small" label={`${rows.length} agency(ies)`} />
          </Box>
        </Paper>
      )}

      <AgencyRequestDialog open={requestFor !== undefined} agency={requestFor ?? null} onClose={() => setRequestFor(undefined)} />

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
