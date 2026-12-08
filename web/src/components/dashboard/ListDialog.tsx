import type { ReactNode } from 'react';
import { Box, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Stack, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import Close from '@mui/icons-material/Close';
import LoadError from '../LoadError';

/**
 * The frame of a list a Dashboard figure opens: what it is, how many, and one way to say "still
 * loading" and "could not be read", so a failed read never looks like an empty list. On a phone it
 * takes the whole screen: the report text needs the width.
 */
export default function ListDialog({ open, onClose, title, count, note, what, loading, error, onRetry, maxWidth = 'lg', children }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** The figure that was clicked; shown once it is known. */
  count?: ReactNode;
  note?: ReactNode;
  /** Plural noun for the error: "these plans". */
  what: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
  children: ReactNode;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  return (
    <Dialog open={open} onClose={onClose} maxWidth={maxWidth} fullWidth fullScreen={phone}>
      <DialogTitle component="div">
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={2}>
          <Box>
            <Typography component="h2" variant="h6" fontWeight={700}>
              {title}{count != null && <Box component="span" sx={{ ml: 1, color: 'primary.main', fontWeight: 800 }}>{count}</Box>}
            </Typography>
            {note && <Typography variant="body2" color="text.secondary">{note}</Typography>}
          </Box>
          <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close"><Close /></IconButton></Tooltip>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 1.5, sm: 3 } }}>
        {loading && <LinearProgress sx={{ mb: 1 }} />}
        {error ? <LoadError compact what={what} error={error} onRetry={onRetry} /> : children}
      </DialogContent>
    </Dialog>
  );
}
