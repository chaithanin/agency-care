import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { commissionApi, type PromotionContext, type PromotionLine } from '../api/commission';
import { formatMoney } from '../utils/format';
import { applyStacking } from '../utils/promotionStacking';
import { toast } from './toast';

// Phase 3 — the promotion value the commission basis depends on.
//
// It is a BREAKDOWN, never one number: each line says where it came from, whether it reduces the
// basis, and why. The three-way answer is the whole point — "not decided" is NOT "no". An
// undecided line is left out of the total and stays visible, because assuming "no" quietly
// inflates every basis and nobody would ever see it happen.

export interface PromotionValueDialogProps {
  open: boolean;
  dealId: string;
  onCancel: () => void;
  onSaved: (promotionValue: number, recalculated: number) => void;
}

type Draft = PromotionLine & { key: string };

export default function PromotionValueDialog({ open, dealId, onCancel, onSaved }: PromotionValueDialogProps) {
  const [ctx, setCtx] = useState<PromotionContext | null>(null);
  const [lines, setLines] = useState<Draft[]>([]);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setReason('');
    commissionApi.promotionContext(dealId)
      .then((c) => {
        setCtx(c);
        setLines(c.preview.items.map((i, idx) => ({ ...i, key: `${i.source}-${idx}` })));
      })
      .catch(() => toast.error('The promotion lines could not be loaded.'))
      .finally(() => setLoading(false));
  }, [open, dealId]);

  const set = (key: string, patch: Partial<Draft>) =>
    setLines((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  // Promotions do not stack (A6): two lines of the same kind of benefit leave only the best one, so
  // the preview has to apply the rule live as the amounts are edited — otherwise the Net Price shown
  // here and the one the server saves would disagree. See utils/promotionStacking.ts.
  const displaced = useMemo(() => applyStacking(lines), [lines]);
  const included = useMemo(
    () => lines.filter((l) => !displaced.has(l.source) && l.reducesBasis === true && l.amount > 0),
    [lines, displaced],
  );
  const total = useMemo(() => Math.round(included.reduce((s, l) => s + (Number(l.amount) || 0), 0) * 100) / 100, [included]);
  // A displaced line needs no answer — it is out of the total either way — so it is not also asked about.
  const undecided = useMemo(
    () => lines.filter((l) => !displaced.has(l.source) && l.reducesBasis === null && Number(l.amount) > 0),
    [lines, displaced],
  );
  const netPrice = ctx ? Math.max(ctx.deal.sellingPrice - ctx.deal.discount - total, 0) : 0;

  const save = async () => {
    setSaving(true);
    try {
      const out = await commissionApi.savePromotionValue(
        dealId,
        lines.map(({ key, included: _i, reason: _r, ...rest }) => rest),
        reason.trim() || undefined,
      );
      toast.success(`Promotion value saved — ${formatMoney(out.promotionValue)} THB`);
      onSaved(out.promotionValue, out.recalculated);
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="md" fullWidth aria-labelledby="promotion-value-title">
      <DialogTitle id="promotion-value-title" sx={{ fontWeight: 700 }}>Promotion value</DialogTitle>
      <DialogContent dividers>
        {ctx?.saved.neverReviewed && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            This deal was given 0 when the column was added, and nobody has reviewed it since. Check the lines below.
          </Alert>
        )}
        {ctx?.saved.isStale && (
          <Alert severity="info" sx={{ mb: 2 }}>
            The deal's cashback has changed since this was last saved. The value does not follow on its own —
            confirm the lines to re-derive it, and the change is written to the audit log.
          </Alert>
        )}

        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Each line says whether that money reduces the commission basis. <strong>Not decided is not "no"</strong> —
          an undecided line is left out and stays flagged until someone answers.
        </Typography>

        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Component</TableCell>
              <TableCell align="right" width={160}>Amount (THB)</TableCell>
              <TableCell width={260}>Reduces the basis?</TableCell>
              <TableCell>Effect</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {lines.map((l) => (
              <TableRow key={l.key}>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{l.label}</Typography>
                  {l.promotionType && (
                    <Typography variant="caption" color="text.secondary">{l.promotionType.replace(/_/g, ' ')}</Typography>
                  )}
                </TableCell>
                <TableCell align="right">
                  <TextField
                    size="small" type="number" value={l.amount}
                    onChange={(e) => set(l.key, { amount: Number(e.target.value) })}
                    inputProps={{ min: 0, step: '0.01', style: { textAlign: 'right' } }}
                    sx={{ width: 140 }}
                  />
                </TableCell>
                <TableCell>
                  <ToggleButtonGroup
                    size="small" exclusive
                    value={l.reducesBasis === true ? 'yes' : l.reducesBasis === false ? 'no' : 'unknown'}
                    onChange={(_, v) => v && set(l.key, { reducesBasis: v === 'yes' ? true : v === 'no' ? false : null })}
                  >
                    <ToggleButton value="yes">Yes</ToggleButton>
                    <ToggleButton value="no">No</ToggleButton>
                    <ToggleButton value="unknown">Not decided</ToggleButton>
                  </ToggleButtonGroup>
                </TableCell>
                <TableCell>
                  {displaced.has(l.source) ? (
                    <Stack gap={0.5} alignItems="flex-start">
                      <Chip size="small" variant="outlined" label="Not counted — a better offer applies" />
                      <Typography variant="caption" color="text.secondary">
                        {displaced.get(l.source)!.label} gives more ({formatMoney(displaced.get(l.source)!.amount)}). Promotions do not stack.
                      </Typography>
                    </Stack>
                  ) : (
                    <>
                      {l.reducesBasis === true && <Chip size="small" color="success" label="Counted" />}
                      {l.reducesBasis === false && <Chip size="small" variant="outlined" label="Excluded" />}
                      {l.reducesBasis === null && <Chip size="small" color="warning" label="Excluded — nobody has decided" />}
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {!lines.length && !loading && (
          <Alert severity="info" sx={{ mt: 2 }}>This deal has no cashback or agency promotion to account for. (A Cash Bonus is paid to the agency on top of its commission, not taken off the price.)</Alert>
        )}

        {displaced.size > 0 && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {displaced.size} promotion{displaced.size > 1 ? 's are' : ' is'} not counted because a better offer of the
            same kind applies — the customer gets the best one, not the sum. To let a promotion add on top of another,
            mark it <strong>stackable</strong> on the promotion itself.
          </Alert>
        )}

        {undecided.length > 0 && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {undecided.length} line{undecided.length > 1 ? 's are' : ' is'} still undecided and left out of the basis.
            Answering it here also records the answer on the promotion, so the next deal does not ask again.
          </Alert>
        )}

        <Divider sx={{ my: 2 }} />

        <Box sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5 }}>
          <Stack direction="row" justifyContent="space-between"><Typography variant="body2">Sale price</Typography><Typography variant="body2">{formatMoney(ctx?.deal.sellingPrice ?? 0)}</Typography></Stack>
          <Stack direction="row" justifyContent="space-between"><Typography variant="body2">less Discount</Typography><Typography variant="body2">− {formatMoney(ctx?.deal.discount ?? 0)}</Typography></Stack>
          <Stack direction="row" justifyContent="space-between"><Typography variant="body2">less Promotion value</Typography><Typography variant="body2" fontWeight={700}>− {formatMoney(total)}</Typography></Stack>
          <Divider sx={{ my: 1 }} />
          <Stack direction="row" justifyContent="space-between">
            <Typography variant="body2" fontWeight={700}>Net Price</Typography>
            <Typography variant="body2" fontWeight={700}>{formatMoney(netPrice)} THB</Typography>
          </Stack>
        </Box>

        <TextField
          fullWidth size="small" label="Reason for this change" sx={{ mt: 2 }}
          value={reason} onChange={(e) => setReason(e.target.value)}
          helperText="Written to the audit log with your name. Entries that are not yet approved are recalculated."
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || loading || !lines.length}>
          {saving ? 'Saving…' : `Save — ${formatMoney(total)} THB`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
