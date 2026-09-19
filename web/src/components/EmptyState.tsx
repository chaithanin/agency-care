import { ReactNode } from 'react';
import { Box, Typography, Button, Stack } from '@mui/material';
import InboxRoundedIcon from '@mui/icons-material/InboxRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';

/**
 * Reusable empty state — illustration + helpful message + optional Create / Import actions.
 * Use in place of a plain "No data" line on list pages.
 */
export default function EmptyState({
  icon, title, message, onCreate, createLabel = 'Create', onImport, importLabel = 'Import', children,
}: {
  icon?: ReactNode;
  title: string;
  message?: string;
  onCreate?: () => void;
  createLabel?: string;
  onImport?: () => void;
  importLabel?: string;
  children?: ReactNode;
}) {
  return (
    <Box sx={{ py: 7, px: 3, textAlign: 'center', color: 'text.secondary' }}>
      <Box sx={{ fontSize: 0, mb: 1.5, '& svg': { fontSize: 56, opacity: 0.35 } }}>
        {icon ?? <InboxRoundedIcon />}
      </Box>
      <Typography variant="h6" fontWeight={700} color="text.primary" sx={{ mb: 0.5 }}>{title}</Typography>
      {message && <Typography variant="body2" sx={{ maxWidth: 420, mx: 'auto', mb: 2 }}>{message}</Typography>}
      <Stack direction="row" spacing={1.5} justifyContent="center">
        {onCreate && <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={onCreate}>{createLabel}</Button>}
        {onImport && <Button variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={onImport}>{importLabel}</Button>}
      </Stack>
      {children}
    </Box>
  );
}
