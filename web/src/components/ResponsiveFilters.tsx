import { ReactNode, useState } from 'react';
import { Badge, Box, Button, Drawer, IconButton, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';

/**
 * Filters that survive small screens (UX-012). On md and up the children render in place
 * (wrap your existing sidebar/filter box). Below md they move into a bottom sheet opened by a
 * "Filters" button that shows how many filters are active — so filtering is never lost on mobile.
 *
 *   <ResponsiveFilters activeCount={activeFilters}>
 *     …the same filter controls as before…
 *   </ResponsiveFilters>
 */
export default function ResponsiveFilters({ children, activeCount = 0, onClear, title = 'Filters' }: {
  children: ReactNode;
  activeCount?: number;
  /** Optional "Clear all" inside the sheet. */
  onClear?: () => void;
  title?: string;
}) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [open, setOpen] = useState(false);

  if (!mobile) return <>{children}</>;

  return (
    <>
      <Button
        variant="outlined"
        size="small"
        onClick={() => setOpen(true)}
        startIcon={<Badge color="primary" badgeContent={activeCount} invisible={!activeCount}><TuneRoundedIcon /></Badge>}
        aria-haspopup="dialog"
        sx={{ alignSelf: 'flex-start' }}
      >
        {title}
      </Button>
      <Drawer
        anchor="bottom"
        open={open}
        onClose={() => setOpen(false)}
        PaperProps={{ sx: { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '85vh' } }}
      >
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{title}</Typography>
          {onClear && activeCount > 0 && <Button size="small" onClick={onClear}>Clear all</Button>}
          <IconButton aria-label="Close filters" onClick={() => setOpen(false)}><CloseRoundedIcon /></IconButton>
        </Stack>
        <Box sx={{ p: 2, overflowY: 'auto' }}>{children}</Box>
        <Box sx={{ p: 2, pt: 0 }}>
          <Button fullWidth variant="contained" onClick={() => setOpen(false)}>Show results</Button>
        </Box>
      </Drawer>
    </>
  );
}
