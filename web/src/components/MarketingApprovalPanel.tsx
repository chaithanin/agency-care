import { useState } from 'react';
import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import { formatDateTime } from '../utils/format';

/**
 * The two-step approval of a Marketing Center budget or ad draft (2026-11-27, Meta phase 3).
 * Owner: step 1 a manager, step 2 a super admin, both needed every time, never by the creator, and
 * step 2 never by the person who did step 1. The server decides; this only shows what it said.
 */
export interface ChainView {
  state: string;
  waitingStep: 1 | 2 | null;
  canDecide: boolean;
  cannotDecideBecause: string | null;
  history: { version: number; step: number; decision: string; note: string | null; at: string; by: string; current: boolean }[];
}

export const PLAN_STATE_COLOR: Record<string, 'default' | 'info' | 'success' | 'error' | 'warning' | 'primary'> = {
  draft: 'default', pending: 'info', approved: 'success', rejected: 'error', published: 'primary', archived: 'default',
};
export const PLAN_STATE_LABEL: Record<string, string> = {
  draft: 'Draft', pending: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected', published: 'Published', archived: 'Archived',
};

export function PlanChip({ state, step }: { state: string; step?: number | null }) {
  const label = state === 'pending' && step ? `Waiting · step ${step} of 2` : PLAN_STATE_LABEL[state] ?? state;
  return <Chip size="small" color={PLAN_STATE_COLOR[state] ?? 'default'} label={label} />;
}

export default function MarketingApprovalPanel({ kind, id, chain, onDone, decideUrl }: {
  kind?: 'budgets' | 'drafts'; id: string; chain: ChainView; onDone: () => void;
  /** Where the decision goes, for a subject outside the Marketing Center (Social Center posts). */
  decideUrl?: string;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const decide = async (decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await api.post(decideUrl ?? `/marketing-center/${kind}/${id}/decide`, { decision, note });
      toast.success(decision === 'approved' ? `Step ${chain.waitingStep} approved` : 'Rejected');
      setNote('');
      onDone();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Typography variant="subtitle2" fontWeight={700} mb={1}>Approval</Typography>
      <Stack direction="row" gap={1} mb={1.5} flexWrap="wrap">
        {[1, 2].map((s) => {
          const d = chain.history.find((h) => h.current && h.step === s);
          const label = `Step ${s} · ${s === 1 ? 'manager' : 'super admin'}`;
          return (
            <Chip
              key={s}
              size="small"
              variant={d ? 'filled' : 'outlined'}
              color={d?.decision === 'approved' ? 'success' : d?.decision === 'rejected' ? 'error' : chain.waitingStep === s ? 'info' : 'default'}
              label={d ? `${label}: ${d.decision} by ${d.by}` : chain.waitingStep === s ? `${label}: waiting` : label}
            />
          );
        })}
      </Stack>
      {chain.state === 'pending' && chain.canDecide && (
        <Stack gap={1} mb={1.5}>
          <TextField size="small" label="Note (needed to reject)" value={note} onChange={(e) => setNote(e.target.value)} multiline maxRows={3} inputProps={{ maxLength: 1000 }} />
          <Stack direction="row" gap={1}>
            <Button variant="contained" color="success" disabled={busy} onClick={() => decide('approved')}>Approve step {chain.waitingStep}</Button>
            <Button variant="outlined" color="error" disabled={busy || !note.trim()} onClick={() => decide('rejected')}>Reject</Button>
          </Stack>
        </Stack>
      )}
      {chain.state === 'pending' && !chain.canDecide && chain.cannotDecideBecause && (
        <Alert severity="info" sx={{ mb: 1.5 }}>{chain.cannotDecideBecause}.</Alert>
      )}
      {!!chain.history.length && (
        <Stack gap={0.5}>
          {[...chain.history].reverse().map((h, i) => (
            <Typography key={i} variant="caption" color={h.current ? 'text.primary' : 'text.disabled'}>
              v{h.version} · step {h.step} {h.decision} by {h.by} · {formatDateTime(h.at)}{h.note ? ` — ${h.note}` : ''}{h.current ? '' : ' (earlier version)'}
            </Typography>
          ))}
        </Stack>
      )}
    </Box>
  );
}
