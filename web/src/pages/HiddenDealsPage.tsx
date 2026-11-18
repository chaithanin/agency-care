import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDate, formatMoney } from '../utils/format';

/**
 * Open deals the Kanban board does not draw (owner, 2026-10-20).
 *
 * The board is not the whole table. It hides rows marked as imported history, rows older than its
 * start date, and rows whose stage has been switched off. A deal in that position has an owner, a
 * customer and a value, and nobody can see it anywhere — five of them, worth about 20 million baht,
 * were found only because they happened to belong to somebody who had left.
 *
 * Two of the three reasons are about this deal — imported history, and being older than the board's
 * start date — and the button settles both by recording that a person put it back into play. The
 * third, a switched-off stage, is not about the deal at all, so it prints the advice instead of a
 * control that would quietly do the wrong thing.
 *
 * The button is honest about its reach: "operational" is the gate every report, dashboard, CRM 360
 * and commission query uses, not only the board.
 */

interface Hidden {
  id: string; bookingNo: string | null; dealName: string | null; customerName: string | null;
  status: string; value: number; nextFollowUpAt: string | null;
  saleName: string | null; agencyName: string | null;
  why: string; whyLabel: string; canShow: boolean; advice: string | null;
}

interface Board {
  deals: Hidden[];
  totals: { deals: number; value: number; showable: number; showableValue: number };
}

export default function HiddenDealsPage() {
  const { user } = useAuth();
  const mayShow = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');

  const [board, setBoard] = useState<Board | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoadErr('');
    api.get<Board>('/deals/hidden-from-board')
      .then((r) => { setBoard(r.data); setPicked([]); })
      .catch((e) => { setBoard(null); setLoadErr(errMsg(e)); });
  }, []);
  useEffect(load, [load]);

  const showable = useMemo(() => (board?.deals ?? []).filter((d) => d.canShow), [board]);
  const pg = usePagination(board?.deals ?? [], 'deals.hidden');
  /**
   * "Select all" means all of THIS PAGE.
   *
   * There are 314 of these on production, worth about 1.1 billion baht, and the box in the header
   * used to tick every one of them — one click and a confirm away from putting the whole imported
   * history into every report in the system. A page at a time is a decision somebody can look at.
   */
  const pageShowable = useMemo(() => pg.pageRows.filter((d) => d.canShow), [pg.pageRows]);
  const allPicked = pageShowable.length > 0 && pageShowable.every((d) => picked.includes(d.id));
  const pickedValue = useMemo(
    () => showable.filter((d) => picked.includes(d.id)).reduce((s, d) => s + d.value, 0),
    [showable, picked],
  );
  /** Past this many, the dialog stops being a formality and says so. */
  const BULK = 20;

  const show = async () => {
    const ok = await confirmAction({
      title: `Put ${picked.length} deal${picked.length === 1 ? '' : 's'} back into operation?`,
      message: `${formatMoney(pickedValue)} of deals. `
        + 'They will appear on the Deals board whatever their date — and they will also start '
        + 'counting in reports, dashboards, CRM 360 and commission, because that is the same flag. '
        + 'Each change is recorded against your name.'
        + (picked.length > BULK
          ? ` That is ${picked.length} at once: these are imported history, and the figures for every past month move with them. Undoing it means editing each deal back.`
          : ''),
      confirmLabel: picked.length > BULK ? `Yes, show all ${picked.length}` : 'Show on the board',
      destructive: picked.length > BULK,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ shown: number }>('/deals/hidden-from-board/show', { dealIds: picked });
      toast.success(`${data.shown} deal${data.shown === 1 ? '' : 's'} are on the board now`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  if (!mayShow) {
    return (
      <Box>
        <PageBreadcrumbs items={[{ label: 'Deals', to: '/deals' }, { label: 'Deals the board does not show' }]} />
        <Alert severity="warning">
          Only an administrator, super admin or manager can put a deal back into operation.
          It changes which figures the deal counts in.
        </Alert>
      </Box>
    );
  }

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Deals', to: '/deals' }, { label: 'Deals the board does not show' }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <VisibilityOffIcon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Deals the board does not show</Typography>
          <Typography variant="body2" color="text.secondary">
            Open deals that exist, have an owner and a value, and are not drawn as a card anywhere.
          </Typography>
        </Box>
        <Box flexGrow={1} />
        <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      {board && board.totals.deals > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <b>{board.totals.deals}</b> open deal{board.totals.deals === 1 ? '' : 's'} ·{' '}
          <b>{formatMoney(board.totals.value)}</b> · of which <b>{board.totals.showable}</b>{' '}
          ({formatMoney(board.totals.showableValue)}) can be put back on the board from here.
        </Alert>
      )}

      {board && board.totals.showable > 0 && (
        <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            {/* The money is on the toolbar, not only in the dialog: a count alone does not tell
                anybody whether they are about to move four deals or four hundred million baht. */}
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {picked.length} selected{picked.length > 0 && ` · ${formatMoney(pickedValue)}`}
            </Typography>
            <Button variant="contained" color={picked.length > BULK ? 'warning' : 'primary'}
              disabled={!picked.length || busy} onClick={show}>
              Show on the board
            </Button>
            <Box flexGrow={1} />
            <Typography variant="caption" color="text.secondary">
              This also makes them count in reports, dashboards, CRM 360 and commission — it is the same flag.
            </Typography>
          </Stack>
        </Paper>
      )}

      {loadErr ? (
        <LoadError what="deals the board does not show" error={loadErr} onRetry={load} />
      ) : !board ? (
        <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={4} cols={6} /></TableBody></Table></Paper>
      ) : board.deals.length === 0 ? (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState
            title="Every open deal is on the board"
            message="Nothing is hidden. A deal will appear here if it is imported as history, or its stage is switched off, or it falls before the board's start date."
          />
        </Paper>
      ) : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Tooltip title="Select the rows on this page">
                    <Checkbox
                      size="small"
                      checked={allPicked}
                      indeterminate={!allPicked && pageShowable.some((d) => picked.includes(d.id))}
                      onChange={(e) => setPicked(e.target.checked
                        ? [...new Set([...picked, ...pageShowable.map((d) => d.id)])]
                        : picked.filter((id) => !pageShowable.some((d) => d.id === id)))}
                    />
                  </Tooltip>
                </TableCell>
                {['Deal', 'Customer', 'Agency', 'Sales', 'Stage', 'Value', 'Next follow-up', 'Why it is not shown'].map((h) => (
                  <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((d) => (
                <TableRow key={d.id} hover selected={picked.includes(d.id)}>
                  <TableCell padding="checkbox">
                    <Tooltip title={d.canShow ? '' : d.advice ?? ''}>
                      <span>
                        <Checkbox
                          size="small"
                          disabled={!d.canShow}
                          checked={picked.includes(d.id)}
                          onChange={(e) => setPicked(e.target.checked
                            ? [...picked, d.id]
                            : picked.filter((id) => id !== d.id))}
                        />
                      </span>
                    </Tooltip>
                  </TableCell>
                  <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {d.dealName || d.bookingNo || '—'}
                  </TableCell>
                  <TableCell>{d.customerName || '—'}</TableCell>
                  <TableCell>{d.agencyName || '—'}</TableCell>
                  {/* The payload carries the name only (departed-deals.service), so the face is found by name. */}
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.saleName ? <StaffName name={d.saleName} /> : 'nobody'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.status}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatMoney(d.value)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {d.nextFollowUpAt ? formatDate(d.nextFollowUpAt) : '—'}
                  </TableCell>
                  <TableCell sx={{ minWidth: 240 }}>
                    <Chip size="small" label={d.whyLabel} variant="outlined" color={d.canShow ? 'info' : 'default'} />
                    {d.advice && (
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                        {d.advice}
                      </Typography>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}
    </Box>
  );
}
