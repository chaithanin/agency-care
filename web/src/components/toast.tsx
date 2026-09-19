import { useEffect, useState } from 'react';
import { Alert, Slide, Stack } from '@mui/material';

// Global imperative toast — call `toast('Saved')` / `toast.error('Failed')` from anywhere,
// no hook or context needed. A single <ToastHost/> (mounted once in App) renders them.
type Severity = 'success' | 'error' | 'warning' | 'info';
interface ToastItem { id: number; message: string; severity: Severity }
type Listener = (t: ToastItem) => void;

let seq = 0;
const listeners = new Set<Listener>();
function emit(message: string, severity: Severity) {
  const item: ToastItem = { id: ++seq, message: String(message ?? ''), severity };
  listeners.forEach((l) => l(item));
}

export const toast = Object.assign(
  (message: string, severity: Severity = 'info') => emit(message, severity),
  {
    success: (m: string) => emit(m, 'success'),
    error: (m: string) => emit(m, 'error'),
    warning: (m: string) => emit(m, 'warning'),
    info: (m: string) => emit(m, 'info'),
  },
);

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const l: Listener = (t) => {
      setItems((cur) => [...cur, t].slice(-4));
      setTimeout(() => setItems((cur) => cur.filter((x) => x.id !== t.id)), 4500);
    };
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  const remove = (id: number) => setItems((cur) => cur.filter((x) => x.id !== id));

  return (
    <Stack spacing={1} sx={{ position: 'fixed', top: 76, right: 16, zIndex: 2000, width: 360, maxWidth: 'calc(100vw - 32px)', pointerEvents: 'none' }}>
      {items.map((t) => (
        <Slide key={t.id} direction="left" in mountOnEnter unmountOnExit>
          <Alert severity={t.severity} variant="filled" onClose={() => remove(t.id)}
            sx={{ boxShadow: 4, borderRadius: 2, pointerEvents: 'auto', alignItems: 'center' }}>
            {t.message}
          </Alert>
        </Slide>
      ))}
    </Stack>
  );
}
