import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import { useAuth } from './AuthContext';
import { can } from './roleAccess';

/**
 * Agency Inbox (owner, 2026-12-10): the chats with agencies, for the agencies' sellers and managers.
 * Managers see every agency chat; Sales and Closer the chats of their own agencies. The server decides
 * which chats on every route (api/src/inbox/inbox-space.service.ts); this only says who is offered the
 * page. An agency login shares the sales menu and is never offered it.
 */
const ROLES = ['manager', 'admin', 'super_admin', 'sales', 'closer'] as const;
const POSITIONS = ['sales', 'closer'];

type Viewer = Parameters<typeof can>[0] & { employee?: { position?: string | null } | null };
export function seesAgencyInbox(user: Viewer | null | undefined): boolean {
  if (!user || can(user, ['agency_user'])) return false;
  return can(user, ROLES) || POSITIONS.includes(user.employee?.position ?? '');
}

/** Wraps the Agency Inbox: someone else who follows a link is told why, not shown errors. */
export function AgencyInboxOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return null;
  if (seesAgencyInbox(user)) return <>{children}</>;
  return (
    <Box sx={{ textAlign: 'center', py: 8, px: 2 }}>
      <ForumRoundedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
      <Typography variant="h6" fontWeight={800} mt={1}>The Agency Inbox is for the agencies&apos; sellers</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '52ch', mx: 'auto', mt: 0.5 }}>
        It is open to Sales, Closers and managers. Each seller sees the chats of their own agencies.
      </Typography>
    </Box>
  );
}
