import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import { confirmAction } from './confirm';
import { formatDate } from '../utils/format';

/**
 * "Clear old overdue..." on the Plans page (owner, 2026-12-10: "please clear very old task that is
 * not relevant for us, not for online but for others, just old from before 2 month ago").
 *
 * Opening it changes nothing: it shows what a clear at the chosen cutoff WOULD do (GET preview).
 * Only the Clear button, after a confirmation, writes. The most recent clear can be undone here.
 * The rule itself lives on the server (api/src/automation/overdue-clear.rules.ts) and is printed
 * from what the server sends, so the words here cannot drift from what it does.
 */

interface Tally { id: string; name: string; count: number }
interface LastClear {
  batchId: string; at: string; by: string | null; cutoff: string; plans: number; leads: number;
  undone: null | { at: string; by: string | null; restoredPlans: number; skippedPlans: number; restoredLeads: number; skippedLeads: number };
}
interface Preview {
  cutoff: string; defaultCutoff: string; today: string; reason: string;
  rules: { clears: string[]; leavesAlone: string[] };
  plans: { count: number; bySeller: Tally[]; sample: { id: string; planDate: string; status: string; seller: string | null; agency: string | null }[] };
  leads: { count: number; bySeller: Tally[]; sample: { id: string; name: string; nextFollowUpAt: string | null; seller: string }[] };
  leftAlone: {
    onlineSalePlans: number; onlineCustomerPlans: number; onlineLeadPlans: number; workedPlans: number;
    onlineLeads: number; onlineSaleLeads: number; newerPlans: number; newerLeads: number;
  };
  lastClear: LastClear | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function SellerTable({ rows, unit }: { rows: Tally[]; unit: string }) {
  if (!rows.length) return null;
  return (
    <Box sx={{ maxHeight: 180, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow><TableCell>Seller</TableCell><TableCell align="right">{unit}</TableCell></TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}><TableCell>{r.name}</TableCell><TableCell align="right">{r.count}</TableCell></TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

export default function ClearOldOverdueDialog({ open, onClose, onChanged }: {
  open: boolean;
  onClose: () => void;
  /** After a clear or an undo: the counters and the list need reloading. */
  onChanged: () => void;
}) {
  const [cutoff, setCutoff] = useState('');
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (day: string) => {
    setLoading(true); setError(null);
    api.get('/automation/overdue-clear/preview', { params: day ? { cutoff: day } : {} })
      .then((r) => { setData(r.data); if (!day) setCutoff(r.data.cutoff); })
      .catch((e) => { setData(null); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  };

  // Each opening starts from the default cutoff, read from the server (Bangkok today minus 2 months).
  useEffect(() => {
    if (!open) return;
    setCutoff(''); setData(null);
    load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changeCutoff = (day: string) => {
    setCutoff(day);
    if (ISO_DAY.test(day)) load(day);
  };

  const fresh = !!data && data.cutoff === cutoff && !loading;
  const nothing = !!data && data.plans.count === 0 && data.leads.count === 0;

  const apply = async () => {
    if (!data) return;
    const ok = await confirmAction({
      title: 'Clear old overdue?',
      message: `${data.plans.count} plans dated before ${formatDate(data.cutoff)} will be Cancelled, and ${data.leads.count} leads will lose a follow-up date before that day.\n\nOnline work is left alone. You can undo this clear from this dialog afterwards.`,
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.post('/automation/overdue-clear', { cutoff: data.cutoff });
      toast.success(`Closed ${r.data.plans} plans and cleared ${r.data.leads} follow-up dates.`);
      onChanged();
      load(data.cutoff);
    } catch (e) {
      toast.error(errMsg(e));
    } finally { setBusy(false); }
  };

  const undo = async (last: LastClear) => {
    const ok = await confirmAction({
      title: 'Undo the last clear?',
      message: `This puts back the ${last.plans} plans and ${last.leads} follow-up dates the clear of ${formatDate(last.at)} changed. Rows changed since then are skipped and stay as they are.`,
      confirmLabel: 'Undo',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.post('/automation/overdue-clear/undo', { batchId: last.batchId });
      const d = r.data;
      const skipped = d.skippedPlans + d.skippedLeads;
      toast.success(`Put back ${d.restoredPlans} plans and ${d.restoredLeads} follow-up dates.${skipped ? ` ${skipped} changed since were skipped.` : ''}`);
      onChanged();
      load(cutoff);
    } catch (e) {
      toast.error(errMsg(e));
    } finally { setBusy(false); }
  };

  const left = data?.leftAlone;
  const last = data?.lastClear ?? null;

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>Clear old overdue</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Closes old plans and clears old lead follow-up dates that nobody is going to act on. Nothing changes until you press Clear.
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            <TextField
              size="small" type="date" label="Cutoff: dated before" value={cutoff}
              onChange={(e) => changeCutoff(e.target.value)}
              InputLabelProps={{ shrink: true }}
              inputProps={{ max: data?.today }}
              helperText={data ? `Default: 2 months before today (${formatDate(data.defaultCutoff)})` : ' '}
            />
            {data && cutoff !== data.defaultCutoff && (
              <Button size="small" onClick={() => changeCutoff(data.defaultCutoff)}>Back to default</Button>
            )}
            {loading && <CircularProgress size={20} />}
          </Stack>

          {error && <Alert severity="error">{error}</Alert>}

          {data && (
            <>
              <Box>
                <Typography fontWeight={700}>{data.plans.count} plans will be closed</Typography>
                <Typography variant="caption" color="text.secondary" component="div" mb={1}>
                  Status becomes Cancelled (shown as "Cancelled or moved"). Reason recorded: "{data.reason}"
                </Typography>
                <SellerTable rows={data.plans.bySeller} unit="Plans" />
                {data.plans.sample.length > 0 && (
                  <Typography variant="caption" color="text.secondary" component="div" mt={1}>
                    Oldest: {data.plans.sample.map((p) => `${formatDate(p.planDate)} ${p.agency ?? ''} (${p.seller ?? '-'})`).join(' · ')}
                  </Typography>
                )}
              </Box>

              <Box>
                <Typography fontWeight={700}>{data.leads.count} lead follow-ups will be cleared</Typography>
                <Typography variant="caption" color="text.secondary" component="div" mb={1}>
                  The next follow-up date is emptied. The lead stays active with its owner; its status and report status do not change.
                </Typography>
                <SellerTable rows={data.leads.bySeller} unit="Leads" />
                {data.leads.sample.length > 0 && (
                  <Typography variant="caption" color="text.secondary" component="div" mt={1}>
                    Oldest: {data.leads.sample.map((l) => `${l.name} ${l.nextFollowUpAt ? formatDate(l.nextFollowUpAt) : ''} (${l.seller})`).join(' · ')}
                  </Typography>
                )}
              </Box>

              <Alert severity="info" icon={false}>
                <Typography fontWeight={700} variant="body2" mb={0.5}>Left alone</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                  {data.rules.leavesAlone.map((r) => <li key={r}><Typography variant="body2">{r}</Typography></li>)}
                </Box>
                {left && (
                  <Typography variant="body2" mt={1}>
                    Before this cutoff: {left.onlineSalePlans} Online Sale plans, {left.onlineCustomerPlans} online-customer plans,{' '}
                    {left.onlineLeadPlans} plans linked to online leads, {left.onlineLeads} online leads and {left.onlineSaleLeads} leads owned by Online Sale;
                    {' '}{left.workedPlans} plans whose work was done but not finished in the app.
                    {' '}Overdue but dated on or after the cutoff: {left.newerPlans} plans and {left.newerLeads} leads.
                  </Typography>
                )}
              </Alert>

              {last && (
                <>
                  <Divider />
                  <Box>
                    <Typography fontWeight={700} variant="body2">Last clear</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {formatDate(last.at)}{last.by ? ` by ${last.by}` : ''}, cutoff {formatDate(last.cutoff)}: {last.plans} plans closed, {last.leads} follow-up dates cleared.
                    </Typography>
                    {last.undone ? (
                      <Typography variant="body2" color="text.secondary">
                        Undone {formatDate(last.undone.at)}{last.undone.by ? ` by ${last.undone.by}` : ''}: {last.undone.restoredPlans} plans and {last.undone.restoredLeads} follow-up dates put back
                        {last.undone.skippedPlans + last.undone.skippedLeads ? `, ${last.undone.skippedPlans + last.undone.skippedLeads} skipped because they had changed since` : ''}.
                      </Typography>
                    ) : (
                      <Button size="small" sx={{ mt: 0.5 }} variant="outlined" disabled={busy} onClick={() => undo(last)}>
                        Undo last clear
                      </Button>
                    )}
                  </Box>
                </>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button
          variant="contained" color="error" onClick={apply}
          disabled={!fresh || busy || nothing}
        >
          {busy ? 'Working...' : data ? `Clear ${data.plans.count} plans and ${data.leads.count} follow-ups` : 'Clear'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
