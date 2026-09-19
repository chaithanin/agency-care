import { useEffect, useRef, useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel,
  FormLabel, Radio, RadioGroup, TextField, Typography,
} from '@mui/material';
import { SUB_STATUSES, SUB_STATUS_HINT, SUB_STATUS_LABEL, type SubStatus } from '../utils/dealStage';

// Phase 1 — Holding and Reservation are one column on the board, so a card dropped on it cannot
// say which of the two it is. This dialog asks. It must NEVER pick one silently: guessing is how
// the two get mixed up and the Holding → Reservation conversion rate stops meaning anything.
// Cancel behaves like the Lost-reason dialog: the caller does nothing and the card goes back.
// House style follows ReasonDialog / LostReasonDialog.

export interface SubStatusDialogProps {
  open: boolean;
  /** The merged column's label, e.g. "Holding / Reservation". */
  stageLabel: string;
  /** Pre-selected value when the deal already sits in the merged stage. */
  current?: SubStatus | null;
  onCancel: () => void;
  onConfirm: (subStatus: SubStatus, reason: string) => void;
}

export default function SubStatusDialog({ open, stageLabel, current, onCancel, onConfirm }: SubStatusDialogProps) {
  const [value, setValue] = useState<SubStatus | ''>('');
  const [remark, setRemark] = useState('');
  const confirmBtn = useRef<HTMLButtonElement>(null);

  // Each time it opens it starts from the deal's current sub status (blank for a new arrival).
  useEffect(() => { if (open) { setValue(current ?? ''); setRemark(''); } }, [open, current]);

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      maxWidth="xs"
      fullWidth
      aria-labelledby="sub-status-title"
      TransitionProps={{ onEntered: () => confirmBtn.current?.focus() }}
    >
      <DialogTitle id="sub-status-title" sx={{ fontWeight: 700 }}>Update Lead Status</DialogTitle>
      <DialogContent dividers>
        <TextField
          size="small" fullWidth label="Funnel Stage" value={stageLabel}
          InputProps={{ readOnly: true }} sx={{ mb: 2 }}
        />
        <FormControl sx={{ mb: 1 }}>
          <FormLabel id="sub-status-label" required sx={{ fontSize: 13, fontWeight: 700 }}>Sub Status</FormLabel>
          <RadioGroup
            aria-labelledby="sub-status-label"
            value={value}
            onChange={(e) => setValue(e.target.value as SubStatus)}
          >
            {SUB_STATUSES.map((s) => (
              <FormControlLabel
                key={s}
                value={s}
                control={<Radio size="small" />}
                label={
                  <Typography fontSize={14}>
                    {SUB_STATUS_LABEL[s]}
                    <Typography component="span" fontSize={12} color="text.secondary"> · {SUB_STATUS_HINT[s]}</Typography>
                  </Typography>
                }
              />
            ))}
          </RadioGroup>
        </FormControl>
        <TextField
          size="small" fullWidth multiline minRows={2} label="Remark (optional)"
          value={remark} onChange={(e) => setRemark(e.target.value)}
          helperText="Saved with the status change so the history says why."
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          ref={confirmBtn}
          variant="contained"
          disabled={!value}
          onClick={() => { if (value) onConfirm(value, remark.trim()); }}
        >
          Update Status
        </Button>
      </DialogActions>
    </Dialog>
  );
}
