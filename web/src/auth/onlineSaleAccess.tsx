import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import { useAuth } from './AuthContext';
import { can } from './roleAccess';

/**
 * Online Sale (owner, 2026-11-27): managers, admins and super admins by role, and Online Sale
 * staff by POSITION (they hold role `sales` like field sellers, who keep seeing only their own
 * leads). The server checks the same rule on every /online-sale route: api/src/online-sale/online-sale.rules.ts.
 */
export const ONLINE_SALE_ROLES = ['manager', 'admin', 'super_admin'] as const;
export const ONLINE_SALE_POSITION = 'online_sale';

type Viewer = Parameters<typeof can>[0] & { employee?: { position?: string | null } | null };
export function seesOnlineSale(user: Viewer | null | undefined): boolean {
  return can(user, ONLINE_SALE_ROLES) || user?.employee?.position === ONLINE_SALE_POSITION;
}

export function useSeesOnlineSale(): boolean {
  const { user } = useAuth();
  return seesOnlineSale(user);
}

/** Wraps each Online Sale page: someone else who follows a link is told why, not shown errors. */
export function OnlineSaleOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null;
  if (seesOnlineSale(user)) return <>{children}</>;
  return (
    <Box sx={{ textAlign: 'center', py: 8, px: 2 }}>
      <SupportAgentRoundedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
      <Typography variant="h6" fontWeight={800} mt={1}>Online Sale is for the Online Sale team</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '52ch', mx: 'auto', mt: 0.5 }}>
        The online-lead queue is open to Online Sale staff and managers. Your own leads are under Lead Registration.
      </Typography>
    </Box>
  );
}
