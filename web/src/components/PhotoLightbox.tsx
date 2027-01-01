import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Chip, CircularProgress, Dialog, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import ZoomInRoundedIcon from '@mui/icons-material/ZoomInRounded';
import ZoomOutRoundedIcon from '@mui/icons-material/ZoomOutRounded';
import { visitsApi, type VisitPhoto } from '../api/visits';
import { formatDateTime } from '../utils/format';
import { toast } from './toast';
import { ExportOnly } from '../auth/exportAccess';

// Phase 4 — the photo lightbox from the Visit sheet: ← → to move, ESC to close, zoom, caption,
// thumbnails, swipe on mobile.
//
// A private photo is never a directly reachable URL: each one is fetched with the session's token
// and shown as a blob, and Download is *refused by the server* for anyone without the permission —
// the button below is a courtesy, not the check. Photos uploaded before this phase carry a public
// URL and keep rendering exactly as they did.

export interface PhotoLightboxProps {
  open: boolean;
  /** The visit the photos belong to — the server checks each path against it. */
  visitId: string;
  photos: VisitPhoto[];
  startIndex?: number;
  /** Show the Download button. The server checks the permission again whatever this says. */
  canDownload?: boolean;
  title?: string;
  onClose: () => void;
}

export default function PhotoLightbox({
  open, visitId, photos, startIndex = 0, canDownload = false, title, onClose,
}: PhotoLightboxProps) {
  const [index, setIndex] = useState(startIndex);
  const [zoom, setZoom] = useState(1);
  const [src, setSrc] = useState('');
  const [loading, setLoading] = useState(false);
  const urls = useRef<Map<number, string>>(new Map());
  const touchX = useRef<number | null>(null);

  const count = photos.length;
  const photo = photos[index];

  useEffect(() => { if (open) { setIndex(Math.min(startIndex, Math.max(count - 1, 0))); setZoom(1); } }, [open, startIndex, count]);

  // Blob URLs are revoked when the lightbox closes — one photo can be several megabytes.
  useEffect(() => {
    if (open) return;
    urls.current.forEach((u) => { if (u.startsWith('blob:')) URL.revokeObjectURL(u); });
    urls.current.clear();
    setSrc('');
  }, [open]);

  useEffect(() => {
    if (!open || !photo) return;
    const cached = urls.current.get(index);
    if (cached) { setSrc(cached); return; }
    let cancelled = false;
    setLoading(true);
    visitsApi.photoUrl(visitId, photo)
      .then((u) => {
        if (cancelled) return;
        urls.current.set(index, u);
        setSrc(u);
      })
      .catch(() => { if (!cancelled) toast.error('That photo could not be opened.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, index, photo, visitId]);

  const move = useCallback((by: number) => {
    setZoom(1);
    setIndex((i) => (count ? (i + by + count) % count : 0));
  }, [count]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') move(1);
      if (e.key === 'ArrowLeft') move(-1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(z + 0.25, 4));
      if (e.key === '-') setZoom((z) => Math.max(z - 0.25, 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, move, onClose]);

  const download = async () => {
    if (!photo) return;
    try {
      const url = await visitsApi.photoUrl(visitId, photo, true);
      const a = document.createElement('a');
      a.href = url;
      a.download = photo.name ?? 'photo';
      a.click();
    } catch (e: any) {
      toast.error(e?.response?.status === 403
        ? 'Downloading visit photos is for managers and administrators.'
        : 'That photo could not be downloaded.');
    }
  };

  if (!open || !count) return null;

  return (
    <Dialog
      open={open} onClose={onClose} fullWidth maxWidth="lg"
      PaperProps={{ sx: { bgcolor: 'common.black', color: 'common.white' } }}
      aria-label="Photo viewer"
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1.5 }}>
        <Typography variant="subtitle2" fontWeight={700} sx={{ flex: 1 }} noWrap>
          {title ?? 'Visit photos'}
        </Typography>
        <Chip size="small" label={`${index + 1} / ${count}`} sx={{ color: 'common.white', borderColor: 'grey.700' }} variant="outlined" />
        <Tooltip title="Zoom out"><span><IconButton size="small" sx={{ color: 'inherit' }} disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(z - 0.25, 1))}><ZoomOutRoundedIcon /></IconButton></span></Tooltip>
        <Tooltip title="Zoom in"><span><IconButton size="small" sx={{ color: 'inherit' }} disabled={zoom >= 4} onClick={() => setZoom((z) => Math.min(z + 0.25, 4))}><ZoomInRoundedIcon /></IconButton></span></Tooltip>
        {canDownload && (
          <ExportOnly><Tooltip title="Download"><IconButton size="small" sx={{ color: 'inherit' }} onClick={download}><DownloadRoundedIcon /></IconButton></Tooltip></ExportOnly>
        )}
        <Tooltip title="Close (ESC)"><IconButton size="small" sx={{ color: 'inherit' }} onClick={onClose} aria-label="Close"><CloseRoundedIcon /></IconButton></Tooltip>
      </Stack>

      <Box
        sx={{ position: 'relative', height: { xs: 360, md: 560 }, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
        onTouchStart={(e) => { touchX.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          const start = touchX.current;
          const end = e.changedTouches[0]?.clientX ?? null;
          touchX.current = null;
          if (start == null || end == null) return;
          if (Math.abs(end - start) > 50) move(end < start ? 1 : -1);
        }}
      >
        {count > 1 && (
          <IconButton
            onClick={() => move(-1)} aria-label="Previous photo"
            sx={{ position: 'absolute', left: 8, color: 'common.white', bgcolor: 'rgba(0,0,0,.4)' }}
          >
            <ChevronLeftRoundedIcon />
          </IconButton>
        )}
        {loading ? (
          <CircularProgress size={28} sx={{ color: 'common.white' }} />
        ) : src ? (
          <Box
            component="img" src={src} alt={photo?.caption ?? photo?.name ?? `Photo ${index + 1}`}
            sx={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain', transform: `scale(${zoom})`, transition: 'transform .15s' }}
          />
        ) : (
          <Typography variant="body2" color="grey.500">This photo could not be shown.</Typography>
        )}
        {count > 1 && (
          <IconButton
            onClick={() => move(1)} aria-label="Next photo"
            sx={{ position: 'absolute', right: 8, color: 'common.white', bgcolor: 'rgba(0,0,0,.4)' }}
          >
            <ChevronRightRoundedIcon />
          </IconButton>
        )}
      </Box>

      <Box sx={{ px: 2, pb: 1 }}>
        <Typography variant="body2" fontWeight={600}>{photo?.caption ?? photo?.name ?? ''}</Typography>
        <Typography variant="caption" color="grey.500">
          ← → to move · ESC to close · swipe on mobile{photo?.size ? ` · ${Math.round(photo.size / 1024)} KB` : ''}
        </Typography>
      </Box>

      {count > 1 && (
        <Stack direction="row" spacing={1} sx={{ px: 2, pb: 2, overflowX: 'auto' }}>
          {photos.map((p, i) => (
            <Box
              key={p.path ?? p.url ?? i}
              onClick={() => { setIndex(i); setZoom(1); }}
              role="button" aria-label={`Photo ${i + 1}`}
              sx={{
                minWidth: 64, height: 48, borderRadius: 1, cursor: 'pointer', flexShrink: 0,
                border: '2px solid', borderColor: i === index ? 'primary.main' : 'grey.800',
                bgcolor: 'grey.900', display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Typography variant="caption" color="grey.400">{i + 1}</Typography>
            </Box>
          ))}
        </Stack>
      )}
    </Dialog>
  );
}

/** The photo pill on a visit row — "3 photos", opening the lightbox. */
export function PhotoPill({ count, onClick }: { count: number; onClick: () => void }) {
  if (!count) return <Typography variant="body2" color="text.disabled">no photos</Typography>;
  return (
    <Chip
      size="small" variant="outlined" clickable onClick={onClick}
      label={`${count} photo${count > 1 ? 's' : ''}`}
    />
  );
}

/** Formatted timestamp for a caption line, kept here so the lightbox owns its own presentation. */
export function photoTakenAt(at?: string | null): string {
  return at ? formatDateTime(at) : '';
}
