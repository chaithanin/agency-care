import { ReactNode } from 'react';
import { Slide, Paper, Box, Typography, Button, IconButton, Stack, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';

// Bulk action bar (#5): floats at the bottom when rows are selected. Pairs with useRowSelection.
export interface BulkAction { label: string; icon?: ReactNode; onClick: () => void; color?: 'primary' | 'error' | 'inherit'; disabled?: boolean; }

export default function BulkBar({ count, actions, onClear }: { count: number; actions: BulkAction[]; onClear: () => void }) {
  return (
    <Slide direction="up" in={count > 0} mountOnEnter unmountOnExit>
      <Paper elevation={10} sx={{
        // above the phone page bar at the bottom (--page-bar-bottom-h, 0px on a computer)
        position: 'fixed', left: '50%', bottom: { xs: `calc(16px + var(--page-bar-bottom-h, 0px))`, sm: `calc(24px + var(--page-bar-bottom-h, 0px))` }, transform: 'translateX(-50%)',
        zIndex: (t) => t.zIndex.snackbar, px: 2, py: 1, borderRadius: 999, display: 'flex', alignItems: 'center',
        gap: 1.5, boxShadow: 6, maxWidth: '95vw',
      }}>
        <Tooltip title="Clear selection"><IconButton size="small" aria-label="Clear selection" onClick={onClear}><CloseRoundedIcon fontSize="small" /></IconButton></Tooltip>
        <Typography variant="body2" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{count} selected</Typography>
        <Box sx={{ width: 1, height: 22, bgcolor: 'divider' }} />
        <Stack direction="row" spacing={1} sx={{ overflowX: 'auto' }}>
          {actions.map((a) => (
            <Button key={a.label} size="small" startIcon={a.icon} onClick={a.onClick} color={a.color ?? 'primary'}
              variant={a.color === 'error' ? 'outlined' : 'contained'} disabled={a.disabled} sx={{ whiteSpace: 'nowrap', borderRadius: 999 }}>
              {a.label}
            </Button>
          ))}
        </Stack>
      </Paper>
    </Slide>
  );
}
