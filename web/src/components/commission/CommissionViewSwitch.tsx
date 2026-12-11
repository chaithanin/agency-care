import { ToggleButton, ToggleButtonGroup } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { ADMIN_ROLES, can } from '../../auth/roleAccess';

/**
 * The Commissions page's two views (owner, 2026-12-11):
 *
 *  - **Deal entries**: the commission recorded on each deal - what is payable.
 *  - **From Mango sales**: commission worked out from the Mango sales report, Price by contract ×
 *    the agency's rate. Management only: the same roles the agency-sales API answers, because the
 *    rows carry prices and customer names. Everyone else sees no switch, and `?view=mango` from a
 *    shared link opens the deal entries for them; the server refuses them the data as well.
 */
export const MANGO_SALES_COMMISSION_ROLES = ADMIN_ROLES;

export type CommissionView = 'deals' | 'mango';

export function useCommissionView() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const sees = can(user, MANGO_SALES_COMMISSION_ROLES);
  const view: CommissionView = sees && params.get('view') === 'mango' ? 'mango' : 'deals';
  /**
   * Switching PUSHES, so Back returns to the other view, and the new view starts from its own
   * filters: both views say `project`, `from` and `to`, but the deal entries' dates are when an
   * entry was created and the Mango view's are a contract, book or transfer date.
   */
  const setView = (v: CommissionView) => {
    if (v === view) return;
    setParams(v === 'mango' ? new URLSearchParams({ view: 'mango' }) : new URLSearchParams());
  };
  return { sees, view, setView };
}

export default function CommissionViewSwitch({ sees, view, setView }: ReturnType<typeof useCommissionView>) {
  if (!sees) return null;
  return (
    <ToggleButtonGroup
      size="small"
      exclusive
      aria-label="Commission view"
      value={view}
      onChange={(_, v: CommissionView | null) => { if (v) setView(v); }}
      sx={{ mb: 2, flexWrap: 'wrap', gap: 0.5, '& .MuiToggleButton-root': { border: '1px solid', borderColor: 'divider', borderRadius: '999px !important', px: 2, py: 0.6, textTransform: 'none' } }}
    >
      <ToggleButton value="deals">Deal entries</ToggleButton>
      <ToggleButton value="mango">From Mango sales</ToggleButton>
    </ToggleButtonGroup>
  );
}
