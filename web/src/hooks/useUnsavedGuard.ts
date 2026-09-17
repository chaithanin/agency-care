import { useCallback, useEffect } from 'react';
import { confirmAction } from '../components/confirm';

/**
 * Stop long forms from silently throwing away typing (UX-017).
 *
 * In a dialog — route every close (backdrop, Esc, Cancel) through the guard:
 *   const guard = useUnsavedGuard(dirty);
 *   <Dialog open={open} onClose={guard(onClose)}>  …  <Button onClick={guard(onClose)}>Cancel</Button>
 *
 * On a full page — pass `page: true` to also warn when the tab is closed or reloaded.
 * Pair with useDraft when the form is long enough that a crash should not lose it either.
 */
export function useUnsavedGuard(dirty: boolean, opts: { page?: boolean } = {}) {
  useEffect(() => {
    if (!opts.page || !dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, opts.page]);

  return useCallback(
    (close: () => void) => async () => {
      if (dirty && !(await confirmAction({
        title: 'Discard unsaved changes?',
        message: 'What you typed in this form will be lost.',
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        destructive: true,
      }))) return;
      close();
    },
    [dirty],
  );
}
