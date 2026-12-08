import { Box, Button, Stack } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import { BIG, MENU } from './mgmt';
import { useAuth } from '../../auth/AuthContext';
import { isAboveSales } from '../../auth/roleAccess';
import { PageHistoryButton } from '../../components/ActivityHistoryDrawer';

/** เมนูหลัก 5 ปุ่มใหญ่ — ไม่มีเมนูซ้อนชั้น ทุกปุ่มมีข้อความ */
export default function MgmtNav() {
  const nav = useNavigate();
  const loc = useLocation();
  const { user } = useAuth();
  // Same test App.tsx uses to mount the management routes. Below it, only the pages open to
  // everybody (Documents, Meetings) have a route, so only they get a button.
  const items = isAboveSales(user) ? MENU : MENU.filter((m) => m.everyone);
  return (
    <Box component="nav" aria-label="Management" sx={{ mb: 3, overflowX: 'auto' }}>
      {/* one row to swipe on a phone; on a wider screen it wraps, so no page is out of sight */}
      <Stack direction="row" useFlexGap spacing={1.5} sx={{ minWidth: { xs: 'max-content', md: 0 }, flexWrap: { xs: 'nowrap', md: 'wrap' } }}>
        {items.map((m) => {
          const active = m.to === '/management' ? loc.pathname === '/management' : loc.pathname.startsWith(m.to);
          return (
            <Button
              key={m.to}
              onClick={() => nav(m.to)}
              variant={active ? 'contained' : 'outlined'}
              aria-current={active ? 'page' : undefined}
              sx={{
                minHeight: BIG.btnHeight, px: 3, fontSize: BIG.body, fontWeight: 700,
                textTransform: 'none', borderRadius: 2, borderWidth: 2,
                '&:hover': { borderWidth: 2 },
              }}
            >
              {m.label}
            </Button>
          );
        })}
        {/* Every management page (tasks, documents, meetings, team) - one place, the shared nav. */}
        <Box sx={{ alignSelf: 'center', pl: 1 }}><PageHistoryButton /></Box>
      </Stack>
    </Box>
  );
}
