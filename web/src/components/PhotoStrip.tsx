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
 *
 * A page whose photos are not all public (the Visits page: private office-visit photos and a
 * plan's files, 2026-12-12) passes `resolve`, which turns each entry into something an <img> can
 * show, and `onOpen`, so a click opens its own viewer — the one that fetches the full photo —
 * instead of this strip's.
 */

function Tile({ src, alt, size, onClick, resolve }: {
  src: string; alt: string; size: number; onClick: () => void; resolve?: (photo: string) => Promise<string>;
}) {
  const [broken, setBroken] = useState(false);
  const [shown, setShown] = useState(resolve ? '' : src);
  useEffect(() => {
    setBroken(false);
    if (!resolve) { setShown(src); return; }
    // a tile is keyed by its photo, so `src` never changes under it: no blank flash on a re-render
    let alive = true;
    resolve(src).then((u) => { if (alive) { if (u) setShown(u); else setBroken(true); } }).catch(() => { if (alive) setBroken(true); });
    return () => { alive = false; };
  }, [src, resolve]);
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
        : !shown
          ? <Box aria-label="Loading photo" sx={{ width: '100%', height: '100%', bgcolor: 'action.selected' }} />
          : <Box component="img" src={shown} alt={alt} loading="lazy" onError={() => setBroken(true)}
            sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
    </Box>
  );
}

/**
 * The photo the strip's own viewer shows. With `resolve` the entry is turned into a url first, as the
 * tiles do (2026-12-26: the report drill-downs show private office-visit photos and use this viewer).
 */
function ViewerImage({ src, alt, resolve }: { src: string; alt: string; resolve?: (photo: string) => Promise<string> }) {
  const [shown, setShown] = useState(resolve ? '' : src);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (!resolve) { setShown(src); return undefined; }
    let alive = true;
    resolve(src).then((u) => { if (alive) { if (u) setShown(u); else setBroken(true); } }).catch(() => { if (alive) setBroken(true); });
    return () => { alive = false; };
  }, [src, resolve]);
  if (broken) {
    return (
      <Box sx={{ width: 'min(90vw, 480px)', height: 240, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'grey.500' }}>
        <BrokenImageOutlinedIcon /><Typography variant="body2" sx={{ ml: 1 }}>This photo could not be opened.</Typography>
      </Box>
    );
  }
  if (!shown) return <Box aria-label="Loading photo" sx={{ width: 'min(90vw, 480px)', height: 240 }} />;
  return <Box component="img" src={shown} alt={alt} onError={() => setBroken(true)}
    sx={{ display: 'block', maxWidth: '90vw', maxHeight: '80vh', objectFit: 'contain' }} />;
}

export default function PhotoStrip({ photos, size = 56, limit = STRIP_LIMIT, label, wrap = false, onOpen, resolve }: {
  photos?: unknown;
  size?: number;
  limit?: number;
  /** Something to name the photos in the viewer, e.g. the row's title. */
  label?: string;
  /** Let large tiles go onto a second line instead of pushing a phone screen sideways. */
  wrap?: boolean;
  /** Open the page's own viewer at this photo (its index among the strip's photos) instead of the strip's. */
  onOpen?: (index: number) => void;
  /** For entries that are not public urls: the url an <img> can show, e.g. a blob fetched with the session's token. */
  resolve?: (photo: string) => Promise<string>;
}) {
  const { shown, more, total } = photoStrip(photos, limit);
  const all = photoStrip(photos, Number.MAX_SAFE_INTEGER).shown;
  const [open, setOpenOwn] = useState<number | null>(null);
  const setOpen = (i: number | null) => { if (i != null && onOpen) onOpen(i); else setOpenOwn(i); };

  const move = useCallback((by: number) => {
    setOpenOwn((i) => (i == null || !all.length ? i : (i + by + all.length) % all.length));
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
          <Tile key={url} src={url} size={size} resolve={resolve}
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

      <Dialog open={open != null && !onOpen} onClose={() => setOpen(null)} maxWidth="lg"
        onClick={(e) => e.stopPropagation()}>
        <Box sx={{ position: 'relative', bgcolor: 'common.black' }}>
          {open != null && (
            <ViewerImage key={all[open]} src={all[open]} resolve={resolve} alt={`${label ? `${label} — ` : ''}photo ${open + 1} of ${total}`} />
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
