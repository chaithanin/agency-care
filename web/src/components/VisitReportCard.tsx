import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import ArticleRoundedIcon from '@mui/icons-material/ArticleRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import WrittenReport from './WrittenReport';

interface Part { label: string; text?: string | number | null }

/**
 * What the seller reported, in large text at the top of the activity (owner, 2026-12-08). The form it was
 * written in is further down; this is for reading.
 */
export default function VisitReportCard({ title, parts, note, onEdit }: {
  title: string;
  /** In the order they are read. The first two are the report itself and are the largest. */
  parts: Part[];
  /** Said instead of the report while there is none. */
  note?: string | null;
  onEdit?: () => void;
}) {
  const written = parts.filter((p) => String(p.text ?? '').trim());
  if (!written.length && !note) return null;
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 }, mb: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <ArticleRoundedIcon color="primary" />
        <Typography variant="h6" component="h2" fontWeight={800} sx={{ flex: 1 }}>{title}</Typography>
        {onEdit && written.length > 0 && <Button startIcon={<EditRoundedIcon />} onClick={onEdit}>Edit</Button>}
      </Stack>
      {!written.length ? <Typography variant="body1" color="text.secondary">{note}</Typography> : (
        <Stack spacing={1.75}>
          {written.map((p) => (
            <Box key={p.label}>
              <Typography variant="body2" color="text.secondary" fontWeight={700}>{p.label}</Typography>
              <WrittenReport text={String(p.text)} lines={14} fontSize={18} />
            </Box>
          ))}
        </Stack>
      )}
    </Paper>
  );
}
