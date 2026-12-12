import { ReactElement, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import { api } from '../api/client';

// Phase 5 — a page that has been folded into another view.
//
// **The route is never deleted.** People have these bookmarked, other pages link to them, and a 404
// is how a cleanup phase becomes an incident. So the path stays and answers: normally by handing
// over to the view that replaced it, and with `?legacy=1` by rendering the original page exactly as
// it was — which is also how the numbers get compared, line by line, before anyone trusts the fold.
//
// The whole phase reverts by reverting the routes: nothing was removed to revert *to*.

export interface FoldedRouteProps {
  /** Where this page now lives, e.g. "/action-plan". */
  to: string;
  /** Query the new view needs to show the same thing, e.g. { visitType: 'site_visit' }. */
  preset?: Record<string, string>;
  /** The original page, still mounted — for `?legacy=1` and as the fallback below. */
  legacy: ReactElement;
  /**
   * Old links carry `?employeeId=` (an Employee id) while the new view filters by `saleId` (a User
   * id). Translating it is the difference between the right person's visits and someone else's,
   * shown without a single error — so when the translation fails, the ORIGINAL page is rendered
   * rather than an unfiltered list.
   */
  employeeIdAs?: 'saleId';
  /** Query keys carried straight through, if the new view understands them. */
  carry?: string[];
}

export default function FoldedRoute({ to, preset, legacy, employeeIdAs, carry = [] }: FoldedRouteProps) {
  const [params] = useSearchParams();
  const employeeId = params.get('employeeId');
  const wantsLegacy = params.get('legacy') === '1';
  const needsLookup = !!employeeId && !!employeeIdAs && !wantsLegacy;

  const [resolved, setResolved] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!needsLookup) return;
    let cancelled = false;
    api.get<{ userId?: string | null }>(`/employees/${employeeId}`)
      .then((r) => { if (!cancelled) (r.data?.userId ? setResolved(r.data.userId) : setFailed(true)); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [needsLookup, employeeId]);

  // asked for the original, or the translation failed — show the page that definitely understands it
  if (wantsLegacy || failed) return legacy;

  if (needsLookup && !resolved) {
    return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  }

  const next = new URLSearchParams(preset ?? {});
  for (const key of carry) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  if (resolved && employeeIdAs) next.set(employeeIdAs, resolved);

  const query = next.toString();
  return <Navigate to={query ? `${to}?${query}` : to} replace />;
}
