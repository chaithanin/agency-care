import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Tab,
  Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import { REPORT_NAMES, ReportName, holdings } from '../api/holdings';
import LoadError from './LoadError';
import { exportCsv } from '../utils/csvExport';
import { ddmmyy } from '../utils/exportName';
import { formatMoney } from '../utils/format';
import { ExportOnly } from '../auth/exportAccess';

/**
 * The six reports of section 11.
 *
 * Every figure is computed on the SERVER, from the same query the list uses, and rendered here as
 * it arrives. A report that did its own arithmetic in the browser would eventually disagree with
 * the page it was opened from, and nobody would be able to tell which was right.
 *
 * A rate arrives as `null` when there was nothing to divide by — a seller with no holdings has no
 * conversion rate, which is different from 0% — so it shows as a dash rather than as a number.
 */

const TAB_LABELS: Record<ReportName, string> = {
  overview: 'Overview',
  seller: 'Sellers',
  closer: 'Closers',
  agency: 'Agencies',
  refund: 'Refunds',
  expiry: 'Expiry & follow-ups',
};

const GROUPS = ['project', 'room', 'seller', 'closer', 'agency'];

/** Columns per report: [key, header, kind]. */
const COLUMNS: Record<ReportName, [string, string, 'text' | 'num' | 'money' | 'rate'][]> = {
  overview: [
    ['label', 'Group', 'text'], ['holdings', 'Holdings', 'num'], ['live', 'On hold', 'num'],
    ['amount', 'Amount', 'money'], ['closed', 'Closed', 'num'], ['cancelled', 'Cancelled', 'num'],
    ['expired', 'Expired', 'num'], ['refundRequests', 'Refund requests', 'num'],
  ],
  seller: [
    // `name` is the name when the server has one and the id when it does not, never blank - a row
    // for a seller who has left still has to be findable.
    ['name', 'Seller', 'text'], ['holdings', 'Holdings', 'num'], ['live', 'On hold', 'num'],
    ['followUpsCompleted', 'Follow-ups done', 'num'], ['followUpsOverdue', 'Overdue', 'num'],
    ['customerResponses', 'Customer responses', 'num'], ['closed', 'Closed', 'num'],
    ['cancelled', 'Cancelled', 'num'], ['expired', 'Expired', 'num'],
    ['refundRequests', 'Refunds', 'num'], ['conversionRate', 'Conversion', 'rate'],
  ],
  closer: [
    ['name', 'Closer', 'text'], ['holdings', 'Assigned', 'num'], ['live', 'On hold', 'num'],
    ['closed', 'Closed', 'num'], ['expired', 'Expired', 'num'], ['conversionRate', 'Conversion', 'rate'],
  ],
  agency: [
    ['name', 'Agency', 'text'], ['agentName', 'Agent', 'text'], ['holdings', 'Holdings', 'num'],
    ['amount', 'Amount', 'money'], ['closed', 'Closed', 'num'], ['cancelled', 'Cancelled', 'num'],
    ['refundRequests', 'Refund requests', 'num'], ['refundsApproved', 'Approved', 'num'],
    ['refundsRejected', 'Rejected', 'num'], ['conversionRate', 'Conversion', 'rate'],
  ],
  refund: [],
  expiry: [
    ['holdingNo', 'Holding', 'text'], ['project', 'Project', 'text'], ['room', 'Room', 'text'],
    ['daysRemaining', 'Days left', 'num'], ['overdueFollowUps', 'Missed follow-ups', 'num'],
    ['reason', 'Why it is here', 'text'],
  ],
};

const REFUND_FIGURES: [string, string, 'money' | 'num' | 'days'][] = [
  ['refundableAmount', 'Refundable held', 'money'],
  ['nonRefundableAmount', 'Non-refundable held', 'money'],
  ['awaitingReview', 'Awaiting a decision', 'num'],
  ['approved', 'Approved, not yet paid', 'num'],
  ['outstandingAmount', 'Outstanding amount', 'money'],
  ['rejected', 'Rejected', 'num'],
  ['completed', 'Refunds paid', 'num'],
  ['refundedAmount', 'Refunded amount', 'money'],
  ['averageProcessingDays', 'Average days to pay', 'days'],
  ['longestOpenDays', 'Longest waiting', 'days'],
];

const show = (v: unknown, kind: string): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (kind === 'money') return formatMoney(Number(v));
  if (kind === 'rate') return `${v}%`;
  if (kind === 'days') return `${v} days`;
  return String(v);
};

export default function HoldingReports({ open, onClose, project }: {
  open: boolean;
  onClose: () => void;
  project?: string;
}) {
  const [tab, setTab] = usePageState<ReportName>('holdingReports.tab', 'overview'); // kept for Back and Forward (owner, 2026-12-26)
  const [groupBy, setGroupBy] = useState('project');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<Awaited<ReturnType<typeof holdings.report>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!open) return;
    setLoading(true); setError('');
    holdings.report(tab, { project, from: from || undefined, to: to || undefined, groupBy })
      .then(setData)
      .catch((e) => { setData(null); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [open, tab, project, from, to, groupBy]);
  useEffect(load, [load]);

  const columns = COLUMNS[tab];
  const rows = useMemo(() => (data?.rows ?? []) as Record<string, unknown>[], [data]);

  const download = () => {
    if (tab === 'refund' && data?.totals) {
      exportCsv(['Figure', 'Value'],
        REFUND_FIGURES.map(([k, label, kind]) => [label, show(data.totals?.[k], kind)]),
        `holding-refund-report-${ddmmyy()}.csv`);
      return;
    }
    exportCsv(columns.map(([, h]) => h),
      rows.map((r) => columns.map(([k, , kind]) => show(r[k], kind))),
      `holding-${tab}-report-${ddmmyy()}.csv`);
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle>Holding reports</DialogTitle>
      <DialogContent dividers>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 2 }}>
          {REPORT_NAMES.map((n) => <Tab key={n} value={n} label={TAB_LABELS[n]} />)}
        </Tabs>

        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          {tab === 'overview' && (
            <TextField select size="small" label="Group by" value={groupBy} sx={{ minWidth: 150 }}
              onChange={(e) => setGroupBy(e.target.value)}>
              {GROUPS.map((g) => <MenuItem key={g} value={g}>{g}</MenuItem>)}
            </TextField>
          )}
          <TextField size="small" type="date" label="Started from" value={from} InputLabelProps={{ shrink: true }}
            onChange={(e) => setFrom(e.target.value)} />
          <TextField size="small" type="date" label="Started to" value={to} InputLabelProps={{ shrink: true }}
            onChange={(e) => setTo(e.target.value)} />
          <Box flexGrow={1} />
          <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={download}
            disabled={loading || (!rows.length && !data?.totals)}>
            Export CSV
          </Button>
          </ExportOnly>
        </Stack>

        {project && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Filtered to {project}, the same filter as the list behind this dialog.
          </Alert>
        )}

        {error ? (
          <LoadError what="this report" error={error} onRetry={load} compact />
        ) : loading ? (
          <Typography variant="body2" color="text.secondary">Loading…</Typography>
        ) : tab === 'refund' ? (
          <Table size="small">
            <TableBody>
              {REFUND_FIGURES.map(([k, label, kind]) => (
                <TableRow key={k}>
                  <TableCell sx={{ fontWeight: 700 }}>{label}</TableCell>
                  <TableCell align="right">{show(data?.totals?.[k], kind)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : !rows.length ? (
          <Typography variant="body2" color="text.secondary">
            Nothing to report for this period.
          </Typography>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                {columns.map(([k, h]) => <TableCell key={k} sx={{ fontWeight: 700 }}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={String(r.id ?? r.key ?? r.employeeId ?? i)} hover>
                  {columns.map(([k, , kind]) => (
                    <TableCell key={k} align={kind === 'text' ? 'left' : 'right'}>
                      {show(r[k], kind)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
          {data ? `${data.holdings} holdings in this period. ` : ''}
          A dash means there was nothing to divide by — a seller with no holdings has no conversion
          rate, which is not the same as 0%.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
