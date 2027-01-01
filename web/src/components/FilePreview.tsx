import { useEffect, useState } from 'react';
import { Dialog, Box, IconButton, Typography, CircularProgress, Stack, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import { ExportOnly, useCanExport } from '../auth/exportAccess';

// File preview (#12): a lightbox for attachments — images inline, PDFs embedded,
// everything else a download card. Works with any URL (public or a blob/object URL).

export interface PreviewFile {
  url: string;
  name?: string;
  mime?: string;   // optional hint; falls back to extension sniffing
}

function kind(f: PreviewFile): 'image' | 'pdf' | 'other' {
  const m = (f.mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  const ext = (f.name || f.url).split('?')[0].split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  return 'other';
}

export default function FilePreview({ file, onClose }: { file: PreviewFile | null; onClose: () => void }) {
  const [loading, setLoading] = useState(true);
  const open = Boolean(file);
  // view only for everyone but Admin accounts: no new tab (where the browser saves it), no PDF toolbar (owner, 2027-01-01)
  const canExport = useCanExport();

  useEffect(() => { if (file) setLoading(true); }, [file?.url]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (open) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!file) return null;
  const k = kind(file);
  const label = file.name || file.url.split('/').pop()?.split('?')[0] || 'File';

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth
      PaperProps={{ sx: { borderRadius: 3, bgcolor: 'background.paper', overflow: 'hidden' } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
        <InsertDriveFileRoundedIcon color="action" fontSize="small" />
        <Typography variant="subtitle2" fontWeight={700} noWrap sx={{ flex: 1, minWidth: 0 }}>{label}</Typography>
        <ExportOnly><Tooltip title="Open in new tab">
          <IconButton size="small" aria-label="Open in new tab" component="a" href={file.url} target="_blank" rel="noopener noreferrer"><OpenInNewRoundedIcon fontSize="small" /></IconButton>
        </Tooltip></ExportOnly>
        <ExportOnly><Tooltip title="Download">
          <IconButton size="small" aria-label="Download" component="a" href={file.url} download={label}><DownloadRoundedIcon fontSize="small" /></IconButton>
        </Tooltip></ExportOnly>
        <Tooltip title="Close">
          <IconButton size="small" aria-label="Close preview" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>

      <Box sx={{ position: 'relative', bgcolor: '#0b0f14', minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {loading && k !== 'other' && (
          <Box sx={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CircularProgress size={28} sx={{ color: 'rgba(255,255,255,0.6)' }} />
          </Box>
        )}
        {k === 'image' && (
          <Box component="img" src={file.url} alt={label} onLoad={() => setLoading(false)} onError={() => setLoading(false)}
            sx={{ maxWidth: '100%', maxHeight: '80vh', objectFit: 'contain', display: 'block' }} />
        )}
        {k === 'pdf' && (
          <Box component="iframe" src={canExport ? file.url : `${file.url}#toolbar=0&navpanes=0`} title={label} onLoad={() => setLoading(false)}
            sx={{ width: '100%', height: '80vh', border: 0 }} />
        )}
        {k === 'other' && (
          <Stack alignItems="center" spacing={1.5} sx={{ p: 6, color: 'rgba(255,255,255,0.8)' }}>
            <InsertDriveFileRoundedIcon sx={{ fontSize: 56, opacity: 0.6 }} />
            <Typography variant="body2">{canExport ? 'No inline preview for this file type.' : 'No inline preview for this file type. An Admin account can download it.'}</Typography>
            <ExportOnly><IconButton component="a" href={file.url} download={label} sx={{ color: '#fff', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 2, px: 2 }}>
              <DownloadRoundedIcon fontSize="small" />&nbsp;<Typography variant="button">Download</Typography>
            </IconButton></ExportOnly>
          </Stack>
        )}
      </Box>
    </Dialog>
  );
}
