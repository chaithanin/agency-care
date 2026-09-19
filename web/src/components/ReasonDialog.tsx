import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, TextField } from '@mui/material';

// A one-field dialog — the MUI replacement for window.prompt (which cannot be styled,
// cannot be made required, and looks nothing like the rest of the app).
// Cancel behaves exactly like prompt() returning null: the caller does nothing.
// Where a confirm step used to run just before the prompt, fold it in here via `description`.

export interface ReasonDialogProps {
  open: boolean;
  title: string;
  /** Field label, e.g. "Reason". */
  label: string;
  /** Optional sentence above the field explaining what the action does. */
  description?: string;
  /** Block confirm until the field has a value, and show an inline error on blur. */
  required?: boolean;
  confirmLabel?: string;
  /** Red confirm button — deletes, discards, anything that loses data. */
  destructive?: boolean;
  /** Reasons are multiline; a short value such as a tag is a single line. */
  multiline?: boolean;
  onCancel: () => void;
  /** Receives the trimmed value ('' when the field is optional and left blank). */
  onConfirm: (value: string) => void;
}

export default function ReasonDialog({
  open, title, label, description, required, confirmLabel, destructive, multiline = true,
  onCancel, onConfirm,
}: ReasonDialogProps) {
  const [value, setValue] = useState('');
  const [touched, setTouched] = useState(false);
  const confirmBtn = useRef<HTMLButtonElement>(null);

  // Callers usually clear the row they were acting on as they close this dialog, which would blank
  // out a title built from that row mid-fade. Keep showing the last text while it closes.
  const shown = useRef({ title, label, description, confirmLabel });
  if (open) shown.current = { title, label, description, confirmLabel };
  const view = open ? { title, label, description, confirmLabel } : shown.current;

  // Each time the dialog opens it starts clean — prompt() never remembered either.
  useEffect(() => { if (open) { setValue(''); setTouched(false); } }, [open]);

  const empty = !value.trim();
  const invalid = !!required && empty;
  const showError = invalid && touched;

  const submit = () => {
    if (invalid) { setTouched(true); return; }
    onConfirm(value.trim());
  };

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      maxWidth="xs"
      fullWidth
      aria-labelledby="reason-title"
      TransitionProps={{ onEntered: () => { if (!destructive) confirmBtn.current?.focus(); } }}
    >
      <DialogTitle id="reason-title" sx={{ fontWeight: 700 }}>{view.title}</DialogTitle>
      <DialogContent>
        {view.description && (
          <DialogContentText sx={{ whiteSpace: 'pre-line', mb: 2 }}>{view.description}</DialogContentText>
        )}
        <TextField
          autoFocus
          fullWidth
          multiline={multiline}
          minRows={multiline ? 3 : undefined}
          label={required ? view.label : `${view.label} (optional)`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => setTouched(true)}
          onKeyDown={(e) => { if (!multiline && e.key === 'Enter') { e.preventDefault(); submit(); } }}
          error={showError}
          helperText={showError ? `${view.label} is required` : ' '}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {/* destructive: focus stays on Cancel so Enter never deletes by accident */}
        <Button onClick={onCancel} autoFocus={!!destructive}>Cancel</Button>
        <Button
          ref={confirmBtn}
          variant="contained"
          color={destructive ? 'error' : 'primary'}
          disabled={invalid}
          onClick={submit}
        >
          {view.confirmLabel ?? (destructive ? 'Delete' : 'Confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
