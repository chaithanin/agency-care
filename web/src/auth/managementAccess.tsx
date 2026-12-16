import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { useAuth } from './AuthContext';
import { ADMIN_ROLES, SALES_TEAM_ROLES, can } from './roleAccess';

/**
 * Pages for management only — manager, admin, super admin (`ADMIN_ROLES`). A closer is not
 * management here. `orSalesTeam` opens a page to the sales team as well (Booking, since 2026-12-15).
 *
 * The server refuses everybody else on its own; this keeps the page in step with it, so somebody
 * who follows an old link, a notification or a bookmark is told why instead of being shown a page
 * of errors. First used by Booking (owner, 2026-12-09: "restriction sales team cannot enter this
 * page only managment"; server twin: api/src/booking/booking-list.rules.ts).
 */
export function useIsManagement(): boolean {
  const { user } = useAuth();
  return can(user, ADMIN_ROLES);
}

/**
 * Who may open the Booking page (`SALES_TEAM_ROLES`, `seesBookings`) lives in roleAccess.ts, plain
 * TypeScript, so rules without React can share it (the Sales Team Tasks sections, salesHub.ts).
 * Re-exported here for the menu and the pages that read it from this file.
 */
export { SALES_TEAM_ROLES, seesBookings } from './roleAccess';

export function ManagementOnly({ page, elsewhere, orSalesTeam = false, children }: {
  /** The page's name, as the menu says it. */
  page: string;
  /** Where the person's own work of this kind is, if anywhere. */
  elsewhere?: string;
  /**
   * The sales team may open it too, each to their own records - the server narrows what they read
   * (Booking since 2026-12-15, #15). Management-only parts inside the page keep `useIsManagement`.
   */
  orSalesTeam?: boolean;
  children: ReactNode;
}) {
  const { user } = useAuth();
  if (!user) return null;
  if (can(user, ADMIN_ROLES)) return <>{children}</>;
  if (orSalesTeam && can(user, SALES_TEAM_ROLES)) return <>{children}</>;
  return (
    <Box sx={{ textAlign: 'center', py: 8, px: 2 }}>
      <LockRoundedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
      <Typography variant="h6" fontWeight={800} mt={1}>{page} is for {orSalesTeam ? 'management and the sales team' : 'management'}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '52ch', mx: 'auto', mt: 0.5 }}>
        {orSalesTeam ? 'Only managers, administrators and the sales team can open this page.' : 'Only managers and administrators can open this page.'}{elsewhere ? ` ${elsewhere}` : ''}
      </Typography>
    </Box>
  );
}
