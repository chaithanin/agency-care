import { Box, Button, Stack } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import { BIG, MENU } from './mgmt';

/** เมนูหลัก 5 ปุ่มใหญ่ — ไม่มีเมนูซ้อนชั้น ทุกปุ่มมีข้อความ */
export default function MgmtNav() {
  const nav = useNavigate();
  const loc = useLocation();
  return (
    <Box component="nav" aria-label="Management" sx={{ mb: 3, overflowX: 'auto' }}>
      <Stack direction="row" spacing={1.5} sx={{ minWidth: 'max-content' }}>
        {MENU.map((m) => {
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
      </Stack>
    </Box>
  );
}
