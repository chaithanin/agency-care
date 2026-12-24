import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import PersonOffIcon from '@mui/icons-material/PersonOff';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDate, formatMoney } from '../utils/format';
import { usePageState } from '../hooks/usePageState';

/**
 * Deals still sitting with somebody who has left (owner, 2026-10-20).
 *
 * The Team page lists the people who are still here, so a deal whose seller was made inactive is
 * in nobody's row, nobody's figures and no overdue count — however late it gets. It is invisible
 * rather than finished, which is why this page exists at all.
 *
 * Three things are deliberate:
 *   · OPEN DEALS ONLY. A Completed or Cancelled deal is a record of who did the work, and moving
 *     it would move somebody else's sale into a new column.
 *   · the follow-up date is shown and the late ones are marked, because "which of these is already
 *     overdue" is the question somebody taking the list over asks first.
 *   · the server re-reads the list as it writes, so two people working this page at once cannot
 *     move the same deal twice — the second one is told to reload rather than quietly winning.
 */

interface Seller {
  employeeId: string; userId: string; name: string;
  deals: number; value: number; overdue: number;
}

interface Deal {
  id: string; bookingNo: string | null; dealName: string | null; customerName: string | null;
  status: string; value: number; nextFollowUpAt: string | null; updatedAt: string | null;
  saleId: string | null; formerSellerName: string; agencyName: string | null;
  /** Whether this deal would be a card on the Kanban board — see the note on the page. */
  onBoard: boolean; hiddenWhy: string | null;
}

interface Candidate { userId: string; name: string }

interface Board {
  sellers: Seller[];
  deals: Deal[];
  candidates: Candidate[];
  totals: {
    sellers: number; deals: number; value: number; overdue: number;
    notOnBoard: number; notOnBoardValue: number;
  };
}

export default function DepartedDealsPage() {
  const { user } = useAuth();
  // The permanent role, like the server: RolesGuard lets a manager through every @Roles list, so
  // the page must not offer a control the server will refuse.
  const mayMove = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');

  const [board, setBoard] = useState<Board | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [who, setWho] = useState('');
  const [seller, setSeller] = usePageState('departedDeals.seller', '', { url: 'seller' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoadErr('');
    api.get<Board>('/deals/departed-sellers')
      .then((r) => { setBoard(r.data); setPicked([]); })
      .catch((e) => { setBoard(null); setLoadErr(errMsg(e)); });
  }, []);
  useEffect(load, [load]);

  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);
  const isLate = (d: Deal) => !!d.nextFollowUpAt && new Date(d.nextFollowUpAt) < today;

  const shown = useMemo(
    () => (board?.deals ?? []).filter((d) => !seller || d.saleId === seller),
    [board, seller],
  );
  const allShownPicked = shown.length > 0 && shown.every((d) => picked.includes(d.id));

  const move = async () => {
    if (!board) return;
    const target = board.candidates.find((c) => c.userId === who);
    const ok = await confirmAction({
      title: `Hand ${picked.length} deal${picked.length === 1 ? '' : 's'} to ${target?.name ?? 'this person'}?`,
      message: 'They become the seller on each one, and the follow-up reminder moves with it. '
        + 'The change is recorded against your name and can be undone from the deal itself.',
      confirmLabel: 'Hand over',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ moved: number; takenOverBy: string }>(
        '/deals/departed-sellers/reassign', { dealIds: picked, toUserId: who },
      );
      toast.success(`${data.moved} deal${data.moved === 1 ? '' : 's'} now with ${data.takenOverBy}`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  if (!mayMove) {
    return (
      <Box>
        <PageBreadcrumbs items={[{ label: 'Deals', to: '/deals' }, { label: 'Deals of people who have left' }]} />
        <Alert severity="warning">
          Only an administrator, super admin or manager can hand a deal to another seller.
          Who holds a deal decides whose figures it lands in.
        </Alert>
      </Box>
    );
  }

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Deals', to: '/deals' }, { label: 'Deals of people who have left' }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <PersonOffIcon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Deals of people who have left</Typography>
          <Typography variant="body2" color="text.secondary">
            Open deals whose seller is no longer on the staff list. They appear in nobody&apos;s
            figures and in no overdue count, so nothing on the Team page will ever remind anyone.
          </Typography>
        </Box>
        <Box flexGrow={1} />
        <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      {board && board.totals.deals > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <b>{board.totals.deals}</b> open deal{board.totals.deals === 1 ? '' : 's'} ·{' '}
          <b>{formatMoney(board.totals.value)}</b> ·{' '}
          <b>{board.totals.overdue}</b> already past the follow-up date ·{' '}
          held by <b>{board.totals.sellers}</b> {board.totals.sellers === 1 ? 'person who has' : 'people who have'} left.
        </Alert>
      )}

      {/*
        The board is not the whole table: it hides imported history, rows older than its start date,
        and rows whose stage is switched off. Handing one of those over does NOT put it on the
        board, so the page says so instead of letting somebody assume it will appear tomorrow.
      */}
      {board && board.totals.notOnBoard > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{board.totals.notOnBoard}</b> of them ({formatMoney(board.totals.notOnBoardValue)}) will
          still not appear on the Deals board after you hand them over — they are marked{' '}
          <b>Not on the board</b> below, with the reason. Handing one over gives it an owner who is
          here; it does not make it a card —{' '}
          <Link component={RouterLink} to="/deals/hidden" underline="hover">see every deal the board hides</Link>.
        </Alert>
      )}

      {loadErr ? (
        <LoadError what="deals of people who have left" error={loadErr} onRetry={load} />
      ) : !board ? (
        <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={4} cols={6} /></TableBody></Table></Paper>
      ) : board.deals.length === 0 ? (
        <Paper sx={{ borderRadius: 3 }}>
          <EmptyState
            title="Nothing is sitting with somebody who has gone"
            message="Every open deal belongs to a seller who is still on the staff list. A deal will appear here the next time somebody is made inactive while still holding work."
          />
        </Paper>
      ) : (
        <>
          <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
            <Chip
              label={`Everyone (${board.totals.deals})`}
              color={seller ? 'default' : 'primary'}
              variant={seller ? 'outlined' : 'filled'}
              onClick={() => setSeller('')}
            />
            {board.sellers.map((s) => (
              <Chip
                key={s.userId}
                label={`${s.name} · ${s.deals} · ${formatMoney(s.value)}`}
                color={seller === s.userId ? 'primary' : 'default'}
                variant={seller === s.userId ? 'filled' : 'outlined'}
                onClick={() => setSeller(seller === s.userId ? '' : s.userId)}
              />
            ))}
          </Stack>

          <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {picked.length} selected
              </Typography>
              <TextField
                select size="small" sx={{ minWidth: 240 }}
                label="Hand over to"
                value={who}
                onChange={(e) => setWho(e.target.value)}
              >
                <MenuItem value="">Choose a person…</MenuItem>
                {board.candidates.map((c) => (
                  <MenuItem key={c.userId} value={c.userId}>{c.name}</MenuItem>
                ))}
              </TextField>
              <Button variant="contained" disabled={!picked.length || !who || busy} onClick={move}>
                Hand over
              </Button>
              <Box flexGrow={1} />
              <Tooltip title="A deal that reached Completed or Cancelled is a record of who did the work, so it is never moved from here">
                <Typography variant="caption" color="text.secondary">Open deals only</Typography>
              </Tooltip>
            </Stack>
          </Paper>

          <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={allShownPicked}
                      indeterminate={!allShownPicked && shown.some((d) => picked.includes(d.id))}
                      onChange={(e) => setPicked(e.target.checked
                        ? [...new Set([...picked, ...shown.map((d) => d.id)])]
                        : picked.filter((id) => !shown.some((d) => d.id === id)))}
                    />
                  </TableCell>
                  {['Deal', 'Customer', 'Agency', 'Was with', 'Stage', 'Value', 'Next follow-up'].map((h) => (
                    <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((d) => (
                  <TableRow key={d.id} hover selected={picked.includes(d.id)}>
                    <TableCell padding="checkbox">
                      <Checkbox
                        size="small"
                        checked={picked.includes(d.id)}
                        onChange={(e) => setPicked(e.target.checked
                          ? [...picked, d.id]
                          : picked.filter((id) => id !== d.id))}
                      />
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>
                      <Box sx={{ whiteSpace: 'nowrap' }}>{d.dealName || d.bookingNo || '—'}</Box>
                      {!d.onBoard && (
                        <Tooltip title={d.hiddenWhy ?? ''}>
                          <Chip size="small" label="Not on the board" color="info" variant="outlined" sx={{ mt: 0.5 }} />
                        </Tooltip>
                      )}
                    </TableCell>
                    <TableCell>{d.customerName || '—'}</TableCell>
                    <TableCell>{d.agencyName || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.formerSellerName}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.status}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatMoney(d.value)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {d.nextFollowUpAt ? (
                        <Chip
                          size="small"
                          label={formatDate(d.nextFollowUpAt)}
                          color={isLate(d) ? 'error' : 'default'}
                          variant={isLate(d) ? 'filled' : 'outlined'}
                        />
                      ) : <Typography variant="caption" color="text.secondary">none set</Typography>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        </>
      )}
    </Box>
  );
}
