import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress, MenuItem,
  Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { usePageState } from '../hooks/usePageState';
import { toast } from '../components/toast';
import MarketingApprovalPanel, { ChainView, PlanChip } from '../components/MarketingApprovalPanel';

/**
 * Marketing Center → Ad Budgets (2026-11-27, Meta Ads Management Center phase 3).
 *
 * A budget is for a month or a year, for all of Meta, one ad account or one campaign. It counts
 * once both approval steps have passed; spend is Meta's own figure, read from the ads sync, and an
 * alert goes out at 50, 80 and 100 % of the APPROVED amount. Nothing here spends or changes anything
 * at Meta.
 */
interface Budget extends ChainView {
  id: string; period: string; scopeKind: string; scopeId: string; scopeName: string;
  amount: number; approvedAmount: number | null; note: string | null; version: number;
  spent: number; usedPct: number | null; alert: 0 | 50 | 80 | 100; createdBy: string; mine: boolean;
}
interface Result { period: string; budgets: Budget[]; accounts: { id: string; name: string }[] }

const baht = (v: number | null | undefined) => (v == null ? '—' : `฿${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
const ALERT_COLOR = { 0: 'primary', 50: 'info', 80: 'warning', 100: 'error' } as const;

export default function MarketingBudgetsPage() {
  const [mode, setMode] = usePageState<'month' | 'year'>('mktBudgets.mode', 'month', { url: 'mode' });
  const [month, setMonth] = usePageState('mktBudgets.month', thisMonth(), { url: 'month' });
  const period = mode === 'month' ? month : month.slice(0, 4);
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = usePageState<string | null>('mktBudgets.open', null);
  const [edit, setEdit] = useState<Partial<Budget> & { amountText?: string } | null>(null);
  const [campaigns, setCampaigns] = useState<{ metaId: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get<Result>('/marketing-center/budgets', { params: { period } }).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [period]);
  useEffect(load, [load]);
  useEffect(() => {
    if (edit && !edit.id && edit.scopeKind === 'campaign' && !campaigns.length) {
      api.get<{ campaigns: { metaId: string; name: string }[] }>('/marketing-center/campaigns', { params: { days: 90 } })
        .then((r) => setCampaigns(r.data.campaigns)).catch(() => undefined);
    }
  }, [edit, campaigns.length]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); toast.success(done); load(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const save = () => act(async () => {
    if (!edit) return;
    if (edit.id) await api.patch(`/marketing-center/budgets/${edit.id}`, { amount: edit.amountText, note: edit.note ?? '' });
    else await api.post('/marketing-center/budgets', { period: edit.period, scopeKind: edit.scopeKind, scopeId: edit.scopeId, amount: edit.amountText, note: edit.note ?? '' });
    setEdit(null);
  }, 'Saved as a draft. Send it for approval when it is ready.');

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Ad Budgets</Typography>
          <Typography variant="body2" color="text.secondary">
            A budget counts once a manager (step 1) and a super admin (step 2) have approved it. Spend is Meta’s figure.
          </Typography>
        </Box>
        <Button variant="contained" onClick={() => setEdit({ period, scopeKind: 'account', scopeId: '', amountText: '' })}>New budget</Button>
      </Stack>

      <Stack direction="row" gap={1} mb={2} alignItems="center" flexWrap="wrap">
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
          <ToggleButton value="month">Month</ToggleButton>
          <ToggleButton value="year">Year</ToggleButton>
        </ToggleButtonGroup>
        <TextField size="small" type={mode === 'month' ? 'month' : 'number'} value={mode === 'month' ? month : month.slice(0, 4)}
          onChange={(e) => setMonth(mode === 'month' ? e.target.value : `${e.target.value}-${month.slice(5, 7) || '01'}`)}
          inputProps={mode === 'year' ? { min: 2020, max: 2100 } : undefined} sx={{ width: 170 }} />
      </Stack>

      {error && <LoadError what="budgets" error={error} onRetry={load} />}
      {!data && !error && <CircularProgress size={24} />}
      {data && !data.budgets.length && <Alert severity="info">No budgets for {period} yet.</Alert>}
      {data && !!data.budgets.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell />
                <TableCell>Budget for</TableCell>
                <TableCell>Period</TableCell>
                <TableCell align="right">Asked</TableCell>
                <TableCell align="right">Approved</TableCell>
                <TableCell sx={{ minWidth: 180 }}>Spent (Meta)</TableCell>
                <TableCell>Where it is</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {data.budgets.map((b) => (
                <Fragment key={b.id}>
                  <TableRow hover>
                    <TableCell padding="checkbox">
                      <IconButton size="small" aria-label="Show approval" onClick={() => setOpen(open === b.id ? null : b.id)}>
                        <ExpandMoreRoundedIcon sx={{ transform: open === b.id ? 'rotate(180deg)' : 'none' }} />
                      </IconButton>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{b.scopeName}</Typography>
                      <Typography variant="caption" color="text.secondary">{b.scopeKind === 'all' ? 'All ad accounts' : b.scopeKind === 'account' ? 'Ad account' : 'Campaign'} · by {b.createdBy}</Typography>
                    </TableCell>
                    <TableCell>{b.period}</TableCell>
                    <TableCell align="right">{baht(b.amount)}</TableCell>
                    <TableCell align="right">{baht(b.approvedAmount)}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{baht(b.spent)}{b.usedPct != null ? ` · ${b.usedPct}%` : ''}</Typography>
                      {b.usedPct != null && <LinearProgress variant="determinate" value={Math.min(100, b.usedPct)} color={ALERT_COLOR[b.alert]} sx={{ height: 6, borderRadius: 3 }} />}
                    </TableCell>
                    <TableCell><PlanChip state={b.state} step={b.waitingStep} /></TableCell>
                    <TableCell align="right">
                      <Stack direction="row" gap={0.5} justifyContent="flex-end">
                        {(b.state === 'draft' || b.state === 'rejected') && (
                          <Button size="small" disabled={busy} onClick={() => act(() => api.post(`/marketing-center/budgets/${b.id}/submit`), 'Sent for approval')}>Send</Button>
                        )}
                        {b.state !== 'archived' && <Button size="small" onClick={() => setEdit({ ...b, amountText: String(b.amount) })}>Edit</Button>}
                      </Stack>
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={8} sx={{ py: 0, borderBottom: open === b.id ? undefined : 'none' }}>
                      <Collapse in={open === b.id} unmountOnExit>
                        <Box py={1.5}>
                          {b.note && <Typography variant="body2" mb={1}>{b.note}</Typography>}
                          {b.approvedAmount != null && b.state !== 'approved' && (
                            <Alert severity="info" sx={{ mb: 1 }}>Until the change is approved, spend is checked against the approved {baht(b.approvedAmount)}.</Alert>
                          )}
                          <MarketingApprovalPanel kind="budgets" id={b.id} chain={b} onDone={load} />
                          {b.state !== 'archived' && (
                            <Button size="small" color="inherit" sx={{ mt: 1 }} disabled={busy} onClick={() => act(() => api.post(`/marketing-center/budgets/${b.id}/archive`), 'Archived')}>Archive</Button>
                          )}
                        </Box>
                      </Collapse>
                    </TableCell>
                  </TableRow>
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Dialog open={!!edit} onClose={() => setEdit(null)} fullWidth maxWidth="xs">
        <DialogTitle>{edit?.id ? `Budget · ${edit.scopeName} ${edit.period}` : 'New budget'}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            {!edit?.id && (
              <>
                <TextField size="small" label="Period (YYYY-MM or YYYY)" value={edit?.period ?? ''} onChange={(e) => setEdit({ ...edit, period: e.target.value })} />
                <TextField size="small" select label="For" value={edit?.scopeKind ?? 'account'} onChange={(e) => setEdit({ ...edit, scopeKind: e.target.value, scopeId: '' })}>
                  <MenuItem value="all">All ad accounts</MenuItem>
                  <MenuItem value="account">One ad account</MenuItem>
                  <MenuItem value="campaign">One campaign</MenuItem>
                </TextField>
                {edit?.scopeKind === 'account' && (
                  <TextField size="small" select label="Ad account" value={edit.scopeId ?? ''} onChange={(e) => setEdit({ ...edit, scopeId: e.target.value })}
                    helperText={data && !data.accounts.length ? 'No ad account is enabled on Settings → Meta' : undefined}>
                    {(data?.accounts ?? []).map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
                  </TextField>
                )}
                {edit?.scopeKind === 'campaign' && (
                  <TextField size="small" select label="Campaign" value={edit.scopeId ?? ''} onChange={(e) => setEdit({ ...edit, scopeId: e.target.value })}>
                    {campaigns.map((c) => <MenuItem key={c.metaId} value={c.metaId}>{c.name}</MenuItem>)}
                  </TextField>
                )}
              </>
            )}
            <TextField size="small" label="Amount (THB)" value={edit?.amountText ?? ''} onChange={(e) => setEdit({ ...edit, amountText: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
            <TextField size="small" label="Note" value={edit?.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} multiline minRows={2} />
            {edit?.id && edit.state !== 'draft' && (
              <Alert severity="warning">Saving a change sends this budget back to draft. It has to be approved again, both steps.</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEdit(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
