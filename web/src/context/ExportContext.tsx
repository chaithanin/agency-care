import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

// Data each page registers for PDF export (instead of guessing "the largest table in the DOM")
export interface ExportPayload {
  title: string;
  columns: string[];
  rows: (string | number | null | undefined)[][];
}

interface ExportCtx {
  current: ExportPayload | null;
  setPayload: (p: ExportPayload | null) => void;
}

const Ctx = createContext<ExportCtx>({ current: null, setPayload: () => {} });

export function ExportProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<ExportPayload | null>(null);
  return <Ctx.Provider value={{ current, setPayload: setCurrent }}>{children}</Ctx.Provider>;
}

export function useExport() {
  return useContext(Ctx);
}

/**
 * A page calls this to declare "what this page's data is" so the Export button on the top bar can use it.
 * Clears the value when leaving the page so the next page doesn't export stale data.
 */
export function useRegisterExport(payload: ExportPayload | null, deps: unknown[]) {
  const { setPayload } = useExport();
  useEffect(() => {
    setPayload(payload && payload.rows.length ? payload : null);
    return () => setPayload(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
