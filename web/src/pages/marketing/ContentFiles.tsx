import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import {
  Box, Button, ButtonBase, Chip, CircularProgress, Dialog, IconButton, Stack, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import ImageNotSupportedRoundedIcon from '@mui/icons-material/ImageNotSupportedRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import PhotoLibraryRoundedIcon from '@mui/icons-material/PhotoLibraryRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import PlayCircleOutlineRoundedIcon from '@mui/icons-material/PlayCircleOutlineRounded';
import { api } from '../../api/client';
import StaffName from '../../components/StaffName';
import { toast } from '../../components/toast';
import { ExportOnly } from '../../auth/exportAccess';
import { cardMedia, fileSize, whenShort, type CardFile, type ContentItem, type FileKind } from './contentPlanner';

/*
 * The files on a Content Planner card (owner, 2026-12-31: "every file we uploaded need to show in the
 * pipeline board so it will be visual"). Every file is private: it is fetched through the server with
 * the reader's token, never a public link, and only once its card is on screen. A card keeps a small
 * copy of each photo (at most 640 px on its long side), not the file itself, so a board of many photos
 * stays light on a phone; the viewer fetches the full file when it is opened, and lets it go on close.
 */

const SMALL_EDGE = 640;
const AT_ONCE = 4;

let running = 0;
const waiting: (() => void)[] = [];
/** At most four files are fetched at a time: a board coming into view does not fetch thirty together. */
async function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  running += 1;
  try { return await job(); } finally { running -= 1; waiting.shift()?.(); }
}

async function fileBlob(id: string): Promise<Blob> {
  const r = await api.get(`/attachments/file/${encodeURIComponent(id)}`, { responseType: 'blob' });
  return r.data as Blob;
}

function decode(url: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => no(new Error('That file is not a picture the browser can show'));
    img.src = url;
  });
}

/** The photo drawn small on a white ground (a see-through PNG stays readable), as a JPEG. */
async function shrink(blob: Blob): Promise<string> {
  const full = URL.createObjectURL(blob);
  let img: HTMLImageElement;
  try { img = await decode(full); } catch (e) { URL.revokeObjectURL(full); throw e; }
  const scale = Math.min(1, SMALL_EDGE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  if (scale >= 1) return full; // already small: kept as it is
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = c.getContext('2d');
  if (!g) return full;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
  if (!out) return full;
  URL.revokeObjectURL(full);
  return URL.createObjectURL(out);
}

/** Each photo's small copy, fetched once while the app is open. A failure is not kept: the next look tries again. */
const small = new Map<string, Promise<string>>();
function smallPhoto(id: string): Promise<string> {
  let got = small.get(id);
  if (!got) {
    got = oneAtATime(() => fileBlob(id)).then(shrink);
    got.catch(() => small.delete(id));
    small.set(id, got);
  }
  return got;
}

/** True once the element has come on screen (or near it), and from then on. */
function useSeen<T extends Element>(): [(el: T | null) => void, boolean] {
  const [seen, setSeen] = useState(false);
  const [el, setEl] = useState<T | null>(null);
  useEffect(() => {
    if (seen || !el) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver((list) => { if (list.some((x) => x.isIntersecting)) setSeen(true); }, { rootMargin: '150px' });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen]);
  return [setEl, seen];
}

/**
 * A photo, fetched when it comes on screen. Until then, and while it loads, a plain grey box; a photo
 * that cannot be fetched or drawn is a plain grey box with a crossed-out picture, never a broken image.
 */
export function Picture({ id, alt, fit = 'cover' }: { id: string; alt: string; fit?: 'cover' | 'contain' }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(null); setFailed(false);
    if (!seen) return undefined;
    let live = true;
    smallPhoto(id).then((u) => { if (live) setSrc(u); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, seen]);
  return (
    <Box ref={ref} sx={{ width: '100%', height: '100%', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {failed ? (
        <Box role="img" aria-label={`${alt}: it could not be shown`} sx={{ display: 'flex', color: 'text.disabled' }} data-placeholder="failed">
          <ImageNotSupportedRoundedIcon sx={{ fontSize: 22 }} />
        </Box>
      ) : src ? (
        <Box component="img" src={src} alt={alt} draggable={false} onError={() => setFailed(true)}
          sx={{ width: '100%', height: '100%', objectFit: fit, display: 'block' }} />
      ) : null}
    </Box>
  );
}

/** Each kind of file's mark: on a chip, in the viewer's strip, on a Calendar day's line. */
export const KIND_ICON: Record<FileKind, ReactElement> = {
  image: <PhotoLibraryRoundedIcon />,
  video: <PlayCircleOutlineRoundedIcon />,
  pdf: <PictureAsPdfRoundedIcon />,
  file: <InsertDriveFileRoundedIcon />,
};
const KIND_WORD: Record<FileKind, string> = { image: 'photo', video: 'video', pdf: 'PDF', file: 'file' };

/** A button inside a card: it does its own thing, and does not open the item too. */
const own = (fn: () => void) => (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); fn(); };
const onEnter = (fn: () => void) => (e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); fn(); } };

/**
 * The top of a card: its first photo, pressed to see it full size; else the Canva design's own preview.
 * The photo is not a <button>, so a card is still held and dragged by its picture.
 */
export function ItemCover({ it, onView }: { it: ContentItem; onView: (index: number) => void }) {
  const m = cardMedia(it.attachments);
  const frame = { mx: -1.25, mt: -1.25, mb: 1, height: 132, bgcolor: 'action.hover', position: 'relative', overflow: 'hidden' } as const;
  if (m.cover) {
    const photos = m.order.filter((f) => f.kind === 'image').length;
    return (
      <Box sx={{ ...frame, cursor: 'zoom-in' }} role="button" tabIndex={0} aria-label={`See ${m.cover.name} full size`}
        onClick={own(() => onView(0))} onKeyDown={onEnter(() => onView(0))}>
        <Picture id={m.cover.id} alt={`Visual of ${it.title}`} />
        {photos > 1 && (
          <Chip size="small" icon={<PhotoLibraryRoundedIcon />} label={photos}
            sx={{ position: 'absolute', right: 6, bottom: 6, height: 20, fontSize: 11, fontWeight: 700, bgcolor: 'rgba(0,0,0,.55)', color: '#fff', '& .MuiChip-icon': { color: '#fff', fontSize: 14 } }} />
        )}
      </Box>
    );
  }
  if (it.canvaEmbed) {
    return (
      <Box sx={frame}>
        {/* the card is what is pressed and dragged: the preview only shows */}
        <Box component="iframe" src={it.canvaEmbed} title={`Canva design of ${it.title}`} loading="lazy" tabIndex={-1}
          sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, pointerEvents: 'none' }} />
        <Chip size="small" icon={<PaletteRoundedIcon sx={{ color: '#00C4CC !important' }} />} label="Canva" sx={{ position: 'absolute', left: 6, bottom: 6, height: 20, fontSize: 11, bgcolor: 'background.paper' }} />
      </Box>
    );
  }
  return null;
}

const THUMB = 44;

/** Under the cover: the other photos small, "+N" when they do not all fit, and a chip for each other file. */
export function ItemFiles({ it, onView }: { it: ContentItem; onView: (index: number) => void }) {
  const m = cardMedia(it.attachments);
  if (!m.thumbs.length && !m.moreImages && !m.chips.length && !m.moreFiles) return null;
  const hidden = m.order[m.moreImagesAt];
  return (
    <Box sx={{ mb: 0.75 }}>
      {(m.thumbs.length > 0 || m.moreImages > 0) && (
        <Stack direction="row" spacing={0.5} sx={{ mb: m.chips.length || m.moreFiles ? 0.5 : 0 }} aria-label="More photos">
          {m.thumbs.map((f) => (
            <ButtonBase key={f.id} onClick={own(() => onView(m.at(f)))} aria-label={`See ${f.name} full size`}
              sx={{ width: THUMB, height: THUMB, borderRadius: '8px', overflow: 'hidden', flexShrink: 0, '&:focus-visible': { outline: 2, outlineColor: 'primary.main' } }}>
              <Picture id={f.id} alt={f.name} />
            </ButtonBase>
          ))}
          {m.moreImages > 0 && hidden && (
            <ButtonBase onClick={own(() => onView(m.moreImagesAt))} aria-label={`${m.moreImages} more photo${m.moreImages === 1 ? '' : 's'}`}
              sx={{ width: THUMB, height: THUMB, borderRadius: '8px', overflow: 'hidden', flexShrink: 0, position: 'relative' }}>
              <Picture id={hidden.id} alt="" />
              <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(0,0,0,.55)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Typography variant="body2" sx={{ fontWeight: 800 }}>+{m.moreImages}</Typography>
              </Box>
            </ButtonBase>
          )}
        </Stack>
      )}
      {(m.chips.length > 0 || m.moreFiles > 0) && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap aria-label="Files">
          {m.chips.map((f) => (
            <Chip key={f.id} size="small" variant="outlined" icon={KIND_ICON[f.kind]} onClick={own(() => onView(m.at(f)))}
              label={<><b>{f.type}</b> {f.name}</>} aria-label={`Open the ${KIND_WORD[f.kind]} ${f.name}`}
              sx={{ maxWidth: '100%', height: 24, fontSize: 11, '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' }, '& .MuiChip-icon': { fontSize: 15 } }} />
          ))}
          {m.moreFiles > 0 && (
            <Chip size="small" variant="outlined" label={`+${m.moreFiles} file${m.moreFiles === 1 ? '' : 's'}`} onClick={own(() => onView(m.moreFilesAt))}
              sx={{ height: 24, fontSize: 11, fontWeight: 700 }} />
          )}
        </Stack>
      )}
    </Box>
  );
}

/** "See more": every file on the item, with its size and who put it there. */
export function FileRows({ it, onView }: { it: ContentItem; onView: (index: number) => void }) {
  const m = cardMedia(it.attachments);
  if (!m.order.length) return null;
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block' }}>Photos and files · {m.order.length}</Typography>
      <Stack spacing={0.5} sx={{ mt: 0.25 }}>
        {m.order.map((f, i) => (
          <Stack key={f.id} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ color: 'text.secondary', display: 'flex', '& svg': { fontSize: 16 } }}>{KIND_ICON[f.kind]}</Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <ButtonBase onClick={own(() => onView(i))} sx={{ display: 'block', textAlign: 'left', maxWidth: '100%', borderRadius: 0.5 }} aria-label={`Open ${f.name}`}>
                <Typography variant="body2" color="primary" noWrap sx={{ fontWeight: 600 }}>{f.name}</Typography>
              </ButtonBase>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                <span>{[f.type, fileSize(f.size)].filter(Boolean).join(' · ')}</span>
                {f.by && <><span>·</span><StaffName inline name={f.by.name} userId={f.by.id} photoUrl={f.by.photoUrl} size={16} variant="caption" /></>}
              </Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

/** A list row's small picture (the Calendar's lists): the item's cover, or the Canva mark; else nothing. */
export function CoverThumb({ it, size = 36 }: { it: ContentItem; size?: number }) {
  const m = cardMedia(it.attachments);
  if (m.cover) {
    return (
      <Box sx={{ width: size, height: size, borderRadius: '6px', overflow: 'hidden', flexShrink: 0 }} aria-hidden>
        <Picture id={m.cover.id} alt="" />
      </Box>
    );
  }
  if (it.canvaUrl) {
    return (
      <Box sx={{ width: size, height: size, borderRadius: '6px', flexShrink: 0, bgcolor: 'rgba(0,196,204,.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} aria-hidden>
        <PaletteRoundedIcon sx={{ fontSize: 18, color: '#00C4CC' }} />
      </Box>
    );
  }
  return null;
}

/**
 * Every file of an item, one at a time, full size (owner, 2026-12-31): photos, videos and PDFs in
 * place, any other file to open or save. Next and previous go through all of them; nothing here opens
 * the item. The full file is fetched when shown and let go when the viewer closes.
 */
export function FileViewer({ title, files, start, onClose }: { title: string; files: CardFile[]; start: number; onClose: () => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [index, setIndex] = useState(() => Math.min(Math.max(start, 0), Math.max(files.length - 1, 0)));
  const [shown, setShown] = useState<{ id: string; url: string | null; failed: boolean } | null>(null);
  const urls = useRef(new Map<string, string>());
  const touchX = useRef<number | null>(null);
  const f = files[index];

  // everything fetched for this viewer is let go when it closes: one video can be many megabytes
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current.clear(); }, []);

  const full = useCallback(async (file: CardFile) => {
    const had = urls.current.get(file.id);
    if (had) return had;
    const blob = await fileBlob(file.id);
    const typed = file.kind === 'pdf' && blob.type !== 'application/pdf' ? new Blob([blob], { type: 'application/pdf' }) : blob;
    const u = URL.createObjectURL(typed);
    urls.current.set(file.id, u);
    return u;
  }, []);

  useEffect(() => {
    if (!f) return undefined;
    // any other file is fetched only when asked for: there is nothing to show of it here
    if (f.kind === 'file') { setShown({ id: f.id, url: null, failed: false }); return undefined; }
    let live = true;
    setShown({ id: f.id, url: urls.current.get(f.id) ?? null, failed: false });
    full(f).then((u) => { if (live) setShown({ id: f.id, url: u, failed: false }); })
      .catch(() => { if (live) setShown({ id: f.id, url: null, failed: true }); });
    return () => { live = false; };
  }, [f, full]);

  const count = files.length;
  const move = useCallback((by: number) => setIndex((i) => (count ? (i + by + count) % count : 0)), [count]);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'ArrowRight') move(1);
      if (e.key === 'ArrowLeft') move(-1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [move]);

  const save = async (open: boolean) => {
    if (!f) return;
    try {
      const u = await full(f);
      if (open) { window.open(u, '_blank', 'noopener'); return; }
      const a = document.createElement('a');
      a.href = u; a.download = f.name; a.click();
    } catch {
      toast.error('That file could not be fetched. Try again in a moment.');
    }
  };

  if (!f) return null;
  const ready = shown && shown.id === f.id ? shown : null;
  const failedBox = (
    <Stack alignItems="center" spacing={1} sx={{ color: 'grey.400', p: 4, textAlign: 'center' }} data-placeholder="failed">
      <ImageNotSupportedRoundedIcon sx={{ fontSize: 48, opacity: 0.7 }} />
      <Typography variant="body2">This file could not be shown.</Typography>
    </Stack>
  );
  const body = () => {
    if (f.kind === 'file') {
      return (
        <Stack alignItems="center" spacing={1.5} sx={{ color: 'grey.300', p: 4, textAlign: 'center' }}>
          <InsertDriveFileRoundedIcon sx={{ fontSize: 56, opacity: 0.7 }} />
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>{f.type}</Typography>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{f.name}</Typography>
          <Stack direction="row" spacing={1}>
            <ExportOnly><Button variant="contained" startIcon={<DownloadRoundedIcon />} onClick={() => void save(false)} sx={{ textTransform: 'none', fontWeight: 700 }}>Download</Button></ExportOnly>
            <Button variant="outlined" startIcon={<OpenInNewRoundedIcon />} onClick={() => void save(true)}
              sx={{ textTransform: 'none', color: 'common.white', borderColor: 'grey.500', '&:hover': { borderColor: 'common.white', bgcolor: 'rgba(255,255,255,.08)' } }}>Open</Button>
          </Stack>
        </Stack>
      );
    }
    if (!ready || (!ready.url && !ready.failed)) return <CircularProgress size={28} sx={{ color: 'common.white' }} />;
    if (ready.failed || !ready.url) return failedBox;
    if (f.kind === 'image') {
      return <Box component="img" src={ready.url} alt={f.name} onError={() => setShown({ id: f.id, url: null, failed: true })}
        sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }} />;
    }
    if (f.kind === 'video') {
      return <Box component="video" src={ready.url} controls playsInline onError={() => setShown({ id: f.id, url: null, failed: true })}
        sx={{ maxWidth: '100%', maxHeight: '100%', display: 'block', bgcolor: 'common.black' }} />;
    }
    return <Box component="iframe" src={ready.url} title={f.name} sx={{ width: '100%', height: '100%', border: 0, bgcolor: 'common.white' }} />;
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" fullScreen={phone} aria-label={`Files of ${title}`}
      PaperProps={{ sx: { bgcolor: '#0b0f14', color: 'common.white', backgroundImage: 'none' } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800 }} noWrap>{title}</Typography>
          <Typography variant="caption" sx={{ color: 'grey.400' }} noWrap component="div">{index + 1} of {count} · {f.name}</Typography>
        </Box>
        {f.kind !== 'file' && (
          <Tooltip title="Open in a new tab"><IconButton size="small" sx={{ color: 'inherit' }} onClick={() => void save(true)} aria-label="Open in a new tab"><OpenInNewRoundedIcon fontSize="small" /></IconButton></Tooltip>
        )}
        <ExportOnly><Tooltip title="Download"><IconButton size="small" sx={{ color: 'inherit' }} onClick={() => void save(false)} aria-label="Download"><DownloadRoundedIcon fontSize="small" /></IconButton></Tooltip></ExportOnly>
        <Tooltip title="Close"><IconButton size="small" sx={{ color: 'inherit' }} onClick={onClose} aria-label="Close"><CloseRoundedIcon /></IconButton></Tooltip>
      </Stack>

      <Box sx={{ position: 'relative', height: phone ? 'calc(100dvh - 190px)' : 560, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
        onTouchStart={(e) => { touchX.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          const a = touchX.current; const b = e.changedTouches[0]?.clientX ?? null; touchX.current = null;
          if (a != null && b != null && Math.abs(b - a) > 50 && f.kind !== 'pdf') move(b < a ? 1 : -1);
        }}>
        {body()}
        {count > 1 && (
          <>
            <IconButton onClick={() => move(-1)} aria-label="Previous file" sx={{ position: 'absolute', left: 8, color: 'common.white', bgcolor: 'rgba(0,0,0,.45)', '&:hover': { bgcolor: 'rgba(0,0,0,.65)' } }}><ChevronLeftRoundedIcon /></IconButton>
            <IconButton onClick={() => move(1)} aria-label="Next file" sx={{ position: 'absolute', right: 8, color: 'common.white', bgcolor: 'rgba(0,0,0,.45)', '&:hover': { bgcolor: 'rgba(0,0,0,.65)' } }}><ChevronRightRoundedIcon /></IconButton>
          </>
        )}
      </Box>

      <Box sx={{ px: 2, pt: 1, pb: count > 1 ? 0.5 : 2 }}>
        <Typography variant="caption" sx={{ color: 'grey.400', display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }} component="div">
          <span>{[f.type, fileSize(f.size)].filter(Boolean).join(' · ')}</span>
          {f.by && <><span>·</span><StaffName inline name={f.by.name} userId={f.by.id} photoUrl={f.by.photoUrl} size={16} variant="caption" color="grey.300" /></>}
          {f.at && <><span>·</span><span>{whenShort(f.at)}</span></>}
        </Typography>
      </Box>

      {count > 1 && (
        <Stack direction="row" spacing={0.75} sx={{ px: 2, pb: 1.5, pt: 0.5, overflowX: 'auto' }} aria-label="All files">
          {files.map((x, i) => (
            <ButtonBase key={x.id} onClick={() => setIndex(i)} aria-label={`${i + 1}: ${x.name}`} aria-current={i === index}
              sx={{ width: 56, height: 44, borderRadius: '6px', overflow: 'hidden', flexShrink: 0, border: 2, borderColor: i === index ? 'primary.main' : 'grey.800', bgcolor: 'grey.900', color: 'grey.400' }}>
              {x.kind === 'image' ? <Picture id={x.id} alt="" /> : KIND_ICON[x.kind]}
            </ButtonBase>
          ))}
        </Stack>
      )}
    </Dialog>
  );
}
