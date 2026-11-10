import { type ReactNode } from 'react';
import { ButtonBase } from '@mui/material';
import { useNavigate } from 'react-router-dom';

/**
 * Makes one figure on a dashboard open the data behind it (owner, 2026-11-10: every dashboard in
 * the system must be interactive — clicking a part takes the reader to the related detail).
 *
 * ── Why a wrapper and not one shared StatCard ───────────────────────────────
 *
 * Five dashboards each grew their own figure component — `MetricCard` (with a target),
 * `KpiCard` (animated), `Tile` (a container), `Metric`, `Figure` — and three more draw their
 * cards inline. One concept, eight implementations, which is why "every dashboard is clickable"
 * could not be stated anywhere before: there was no single place to state it in.
 *
 * Replacing all of them with one card would be a large refactor that changes how five pages look,
 * for a requirement that is about BEHAVIOUR. So the cards stay as they are and each takes a
 * destination, which this renders. The look is theirs; what a click means is defined once, here.
 *
 * ── What a drill-down must not be ───────────────────────────────────────────
 *
 * A figure that opens a list showing a DIFFERENT number than the figure is worse than one that
 * does not open at all: the reader cannot tell which of the two is lying, and both look official.
 * That is not something this component can enforce — it is a property of the destination — so the
 * rule lives beside each call site, and `dashboard-drilldown.spec.ts` requires every figure to
 * name a destination or record why it has none.
 *
 * `undefined` is a first-class answer. A figure with nothing to open renders as a plain box with
 * no hover and no pointer: a control that highlights and then does nothing reads as a broken page.
 */
export interface DrillDownProps {
  /** Route to open, e.g. `/appointments?view=list&status=no_show`. Omit for a figure with none. */
  to?: string;
  /** Used instead of `to` when the detail is on this page already — filtering beats navigating. */
  onClick?: () => void;
  /** Marks this figure as the one currently driving the view below it. */
  active?: boolean;
  /** Read out instead of the raw number, e.g. "Show no-show appointments". */
  label?: string;
  children: ReactNode;
}

export default function DrillDown({ to, onClick, active, label, children }: DrillDownProps) {
  const navigate = useNavigate();
  // No destination: render the figure untouched, with no affordance it cannot honour.
  if (!to && !onClick) return <>{children}</>;
  return (
    <ButtonBase
      onClick={() => (onClick ? onClick() : navigate(to!))}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      sx={{
        display: 'block', textAlign: 'left', width: '100%', height: '100%',
        borderRadius: 1.5,
        outline: active ? '2px solid' : 'none',
        outlineColor: 'primary.main',
        transition: 'transform .12s ease, box-shadow .12s ease',
        '&:hover': { transform: 'translateY(-1px)', boxShadow: 2 },
        '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
      }}
    >
      {children}
    </ButtonBase>
  );
}
