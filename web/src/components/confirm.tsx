import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';

// Global imperative confirm — the MUI replacement for window.confirm (UX Phase 2).
// `if (!(await confirmAction({ title: 'Delete task?', message: '…', destructive: true }))) return;`
// Same pattern as toast: no hook or context; a single <ConfirmHost/> (mounted in Layout) renders it.
// A plain string works too: `await confirmAction('Discard changes?')`.

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button — deletes, discards, anything that loses data. */
  destructive?: boolean;
}

interface Pending extends ConfirmOptions { resolve: (ok: boolean) => void }
type Listener = (p: Pending) => void;
const listeners = new Set<Listener>();

export function confirmAction(opts: ConfirmOptions | string): Promise<boolean> {
  const o: ConfirmOptions = typeof opts === 'string' ? { title: opts } : opts;
  // No host mounted (e.g. a public page outside Layout): fall back to the native dialog.
  if (!listeners.size) return Promise.resolve(window.confirm(o.message ? `${o.title}\n\n${o.message}` : o.title));
  return new Promise((resolve) => listeners.forEach((l) => l({ ...o, resolve })));
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<Pending[]>([]);
  const current = queue[0];
  const confirmBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const l: Listener = (p) => setQueue((q) => [...q, p]);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  const settle = (ok: boolean) => {
    current?.resolve(ok);
    setQueue((q) => q.slice(1));
  };

  return (
    <Dialog
      open={!!current}
      onClose={() => settle(false)}
      maxWidth="xs"
      fullWidth
      aria-labelledby="confirm-title"
      aria-describedby={current?.message ? 'confirm-message' : undefined}
      TransitionProps={{ onEntered: () => { if (!current?.destructive) confirmBtn.current?.focus(); } }}
    >
      <DialogTitle id="confirm-title" sx={{ fontWeight: 700 }}>{current?.title}</DialogTitle>
      {current?.message && (
        <DialogContent>
          <DialogContentText id="confirm-message" sx={{ whiteSpace: 'pre-line' }}>{current.message}</DialogContentText>
        </DialogContent>
      )}
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {/* destructive: focus stays on Cancel so Enter never deletes by accident */}
        <Button onClick={() => settle(false)} autoFocus={!!current?.destructive}>{current?.cancelLabel ?? 'Cancel'}</Button>
        <Button
          ref={confirmBtn}
          variant="contained"
          color={current?.destructive ? 'error' : 'primary'}
          onClick={() => settle(true)}
        >
          {current?.confirmLabel ?? (current?.destructive ? 'Delete' : 'Confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
