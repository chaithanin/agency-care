import { useCallback, useEffect, useState } from 'react';
import { Box, Dialog, IconButton, Stack, Typography } from '@mui/material';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import BrokenImageOutlinedIcon from '@mui/icons-material/BrokenImageOutlined';
import { photoCountLabel, photoStrip, STRIP_LIMIT } from '../utils/photoStrip';

/**
 * The photos on an activity row, shown rather than counted.
 *
 * These are public storage urls — the same ones the office visit and check-in screens
 * render — so a plain <img> is enough and no token is involved. A photo that fails to
 * load leaves a marked tile instead of a silent gap, because a missing photo is a fact
 * worth seeing.
 */

function Tile({ src, alt, size, onClick }: { src: string; alt: string; size: number; onClick: () => void }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [src]);
  return (
    <Box
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      sx={{
        width: size, height: size, flexShrink: 0, borderRadius: 1, overflow: 'hidden',
        border: '1px solid', borderColor: 'divider', bgcolor: 'action.hover', cursor: 'zoom-in',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
      {broken
        ? <BrokenImageOutlinedIcon fontSize="small" sx={{ color: 'text.disabled' }} />
        : <Box component="img" src={src} alt={alt} loading="lazy" onError={() => setBroken(true)}
          sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
    </Box>
  );
}

export default function PhotoStrip({ photos, size = 56, limit = STRIP_LIMIT, label, wrap = false }: {
  photos?: unknown;
  size?: number;
  limit?: number;
  /** Something to name the photos in the viewer, e.g. the row's title. */
  label?: string;
  /** Let large tiles go onto a second line instead of pushing a phone screen sideways. */
  wrap?: boolean;
}) {
  const { shown, more, total } = photoStrip(photos, limit);
  const all = photoStrip(photos, Number.MAX_SAFE_INTEGER).shown;
  const [open, setOpen] = useState<number | null>(null);

  const move = useCallback((by: number) => {
    setOpen((i) => (i == null || !all.length ? i : (i + by + all.length) % all.length));
  }, [all.length]);

  useEffect(() => {
    if (open == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') move(1);
      else if (e.key === 'ArrowLeft') move(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, move]);

  if (!total) return null;

  return (
    <>
      <Stack direction="row" spacing={0.6} sx={{ mt: 0.75 }} flexWrap={wrap ? 'wrap' : 'nowrap'} useFlexGap={wrap}>
        {shown.map((url, i) => (
          <Tile key={url} src={url} size={size}
            alt={`${label ? `${label} — ` : ''}photo ${i + 1} of ${total}`}
            onClick={() => setOpen(i)} />
        ))}
        {more > 0 && (
          <Box
            onClick={(e) => { e.stopPropagation(); setOpen(shown.length); }}
            sx={{
              width: size, height: size, flexShrink: 0, borderRadius: 1, cursor: 'zoom-in',
              border: '1px solid', borderColor: 'divider', bgcolor: 'action.hover',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
            <Typography variant="caption" fontWeight={700} color="text.secondary">+{more}</Typography>
          </Box>
        )}
      </Stack>

      <Dialog open={open != null} onClose={() => setOpen(null)} maxWidth="lg"
        onClick={(e) => e.stopPropagation()}>
        <Box sx={{ position: 'relative', bgcolor: 'common.black' }}>
          {open != null && (
            <Box component="img" src={all[open]} alt={`${label ? `${label} — ` : ''}photo ${open + 1} of ${total}`}
              sx={{ display: 'block', maxWidth: '90vw', maxHeight: '80vh', objectFit: 'contain' }} />
          )}
          <IconButton aria-label="Close" onClick={() => setOpen(null)}
            sx={{ position: 'absolute', top: 6, right: 6, color: '#fff', bgcolor: 'rgba(0,0,0,.45)' }}>
            <CloseRoundedIcon />
          </IconButton>
          {all.length > 1 && (
            <>
              <IconButton aria-label="Previous photo" onClick={() => move(-1)}
                sx={{ position: 'absolute', top: '50%', left: 6, transform: 'translateY(-50%)', color: '#fff', bgcolor: 'rgba(0,0,0,.45)' }}>
                <ChevronLeftRoundedIcon />
              </IconButton>
              <IconButton aria-label="Next photo" onClick={() => move(1)}
                sx={{ position: 'absolute', top: '50%', right: 6, transform: 'translateY(-50%)', color: '#fff', bgcolor: 'rgba(0,0,0,.45)' }}>
                <ChevronRightRoundedIcon />
              </IconButton>
            </>
          )}
          <Typography variant="caption"
            sx={{ position: 'absolute', bottom: 6, left: 0, right: 0, textAlign: 'center', color: '#fff' }}>
            {open != null ? `${open + 1} / ${total}` : photoCountLabel(total)}
          </Typography>
        </Box>
      </Dialog>
    </>
  );
}
