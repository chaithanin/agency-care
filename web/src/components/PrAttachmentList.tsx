import { Box, Typography } from '@mui/material';
import { AttachFile } from '@mui/icons-material';

export interface PrAttachment {
  id: string;
  fileName: string;
  fileUrl: string;
  mimeType?: string | null;
}

const isImage = (a: PrAttachment) => /^image\//.test(a.mimeType ?? '') || /\.(png|jpe?g|gif|webp)$/i.test(a.fileName);

/**
 * A purchase request's files: images as thumbnails, everything else as a named link. One rendering
 * for the PR detail page and the PR Tracking list's Files column (owner, 2026-11-18: "show attached
 * files here"), so a file looks the same wherever it is opened from.
 */
export default function PrAttachmentList({ attachments, emptyText = 'No attachments yet' }: { attachments: PrAttachment[]; emptyText?: string }) {
  if (attachments.length === 0) return <Typography variant="caption" color="text.secondary">{emptyText}</Typography>;
  return (
    <Box display="flex" flexWrap="wrap" gap={1}>
      {attachments.map((att) => (
        isImage(att)
          ? <a key={att.id} href={att.fileUrl} target="_blank" rel="noreferrer" title={att.fileName}>
              <Box component="img" src={att.fileUrl} sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1, border: '1px solid #E2E8F0' }} />
            </a>
          : <Box key={att.id} display="flex" alignItems="center" gap={0.5} sx={{ bgcolor: 'action.hover', px: 1, py: 0.5, borderRadius: 1 }}>
              <AttachFile fontSize="small" sx={{ color: '#6B7280' }} />
              <Typography variant="body2" component="a" href={att.fileUrl} target="_blank" rel="noreferrer" sx={{ textDecoration: 'none', color: 'primary.main', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {att.fileName}
              </Typography>
            </Box>
      ))}
    </Box>
  );
}
