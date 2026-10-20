import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { errMsg } from '../api/client';
import { CONTACT_METHODS, HoldingFollowUp, holdings } from '../api/holdings';
import { formatDate } from '../utils/format';

/**
 * The follow-ups on one holding (spec sections 4 and 5).
 *
 * The three closing follow-ups and the every-two-days recurring call share one list, because to a
 * seller they are the same thing: a conversation with the customer. The `kind` chip says which it
 * is, and the number says which of the three.
 *
 * A follow-up is COMPLETE when the outcome is written, not when its day passes — so the table shows
 * "waiting" for anything with no result, however old, and the form makes the result the one
 * required field. Everything else is optional on purpose: a seller who rang and got no answer still
 * has an outcome to record, and refusing the save over a missing probability would teach them to
 * type any number into it.
 */
export default function HoldingFollowUps({ holdingId, onChanged }: {
  holdingId: string;
  onChanged?: () => void;
}) {
  const [rows, setRows] = useState<HoldingFollowUp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [recordFor, setRecordFor] = useState<HoldingFollowUp | null>(null);
  const [form, setForm] = useState({ result: '', method: '', customerFeedback: '', probability: '', nextAction: '', nextActionDue: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setError('');
    holdings.followUps(holdingId)
      .then(setRows)
      .catch((e) => { setRows([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [holdingId]);
  useEffect(load, [load]);

  const open = (f: HoldingFollowUp) => {
    setRecordFor(f);
    setForm({
      result: f.result ?? '', method: f.method ?? '', customerFeedback: f.customerFeedback ?? '',
      probability: f.probability != null ? String(f.probability) : '',
      nextAction: f.nextAction ?? '', nextActionDue: f.nextActionDue?.slice(0, 10) ?? '',
    });
  };

  const save = async () => {
    if (!recordFor || !form.result.trim()) return;
    setBusy(true); setError('');
    try {
      await holdings.recordFollowUp(recordFor.id, {
        result: form.result.trim(),
        method: form.method || undefined,
        customerFeedback: form.customerFeedback || undefined,
        probability: form.probability === '' ? undefined : Number(form.probability),
        nextAction: form.nextAction || undefined,
        nextActionDue: form.nextActionDue || undefined,
      });
      setRecordFor(null);
      load();
      onChanged?.();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const label = (f: HoldingFollowUp) =>
    f.kind === 'closing' ? `Closing ${f.no ?? ''}`.trim() : 'Every 2 days';

  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Follow-ups</Typography>
      {error && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError('')}>{error}</Alert>}
      {loading ? (
        <Typography variant="body2" color="text.secondary">Loading…</Typography>
      ) : !rows.length ? (
        <Typography variant="body2" color="text.secondary">No follow-up is scheduled yet.</Typography>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              {['Which', 'Due', 'Status', 'How', 'Outcome', 'Chance', 'Next action', ''].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((f) => (
              <TableRow key={f.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Chip size="small" variant="outlined" label={label(f)} />
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(f.dueDay)}</TableCell>
                <TableCell>
                  {/* "done" means an outcome was written — not that the day has passed */}
                  <Chip size="small" color={f.result ? 'success' : 'warning'}
                    label={f.result ? 'recorded' : 'waiting'} />
                </TableCell>
                <TableCell>{f.method ? f.method.replace(/_/g, ' ') : '—'}</TableCell>
                <TableCell sx={{ maxWidth: 260 }}>{f.result ?? '—'}</TableCell>
                <TableCell align="right">{f.probability != null ? `${f.probability}%` : '—'}</TableCell>
                <TableCell>
                  {f.nextAction ?? '—'}
                  {f.nextActionDue ? ` (${formatDate(f.nextActionDue)})` : ''}
                </TableCell>
                <TableCell align="right">
                  <Button size="small" onClick={() => open(f)}>
                    {f.result ? 'Edit' : 'Record'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={!!recordFor} onClose={() => setRecordFor(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          {recordFor ? `${label(recordFor)} — due ${formatDate(recordFor.dueDay)}` : ''}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="What happened" value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })}
              fullWidth multiline minRows={2} autoFocus
              helperText="Required — a follow-up is not complete until this is written" />
            <TextField select label="How you made contact" value={form.method} fullWidth
              onChange={(e) => setForm({ ...form, method: e.target.value })}>
              <MenuItem value="">Not recorded</MenuItem>
              {CONTACT_METHODS.map((m) => <MenuItem key={m} value={m}>{m.replace(/_/g, ' ')}</MenuItem>)}
            </TextField>
            <TextField label="What the customer said" value={form.customerFeedback} fullWidth multiline minRows={2}
              onChange={(e) => setForm({ ...form, customerFeedback: e.target.value })} />
            <TextField label="Chance of closing (%)" value={form.probability} type="number" fullWidth
              inputProps={{ min: 0, max: 100 }}
              onChange={(e) => setForm({ ...form, probability: e.target.value })}
              helperText="Leave empty rather than guessing — 20% or under asks a manager to look" />
            <TextField label="Next action" value={form.nextAction} fullWidth
              onChange={(e) => setForm({ ...form, nextAction: e.target.value })} />
            <TextField label="Next action by" value={form.nextActionDue} type="date" fullWidth
              InputLabelProps={{ shrink: true }}
              onChange={(e) => setForm({ ...form, nextActionDue: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRecordFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !form.result.trim()} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
