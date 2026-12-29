import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Chip, Stack } from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import { api, errMsg } from '../api/client';
import { visitsApi } from '../api/visits';
import { feedFiles, feedLightbox, feedPhotoOf, isPublicFeedPhoto } from '../utils/feedMedia';
import { photoStrip } from '../utils/photoStrip';
import PhotoLightbox from './PhotoLightbox';
import { toast } from './toast';
import { usePageState } from '../hooks/usePageState';

/**
 * The photos and files on Home feed cards (owner, 2026-12-27: "The photo of the activities need to
 * show also here or the attached file").
 *
 * The private ones - an office visit's photos from the Visits page, a plan's or a task's files - are
 * fetched with the reader's token, once while the page is open, and shown as blob urls (as the Visits
 * page does). A click opens the Visits page's own viewer, which fetches the full photo the same way;
 * the server checks the record behind each one, so a photo the reader may not see stays a broken tile.
 *
 * The viewer is a box you read, so opening it is a step (.claude/skills/back-forward): Back closes it,
 * Forward opens it again. It keeps the card's id and the photo's place, and finds the card's photos
 * in `feed`, the cards on the page.
 */
export function useFeedPhotos(feed: readonly { id?: unknown; photos?: unknown; title?: unknown }[]): {
  resolve: (key: string) => Promise<string>;
  open: (cardId: string, index: number) => void;
  viewer: ReactNode;
} {
  const thumbs = useRef(new Map<string, Promise<string>>());
  useEffect(() => () => {
    const kept = thumbs.current;
    kept.forEach((p) => { void p.then((u) => { if (u.startsWith('blob:')) URL.revokeObjectURL(u); }).catch(() => undefined); });
    kept.clear();
  }, []);
  const resolve = useCallback((key: string) => {
    if (isPublicFeedPhoto(key)) return Promise.resolve(key);
    let got = thumbs.current.get(key);
    if (!got) {
      const { visitId, photo } = feedPhotoOf(key);
      got = visitsApi.photoUrl(visitId, photo);
      // a failure is not kept: the next look tries again
      got.catch(() => thumbs.current.delete(key));
      thumbs.current.set(key, got);
    }
    return got;
  }, []);

  const [viewing, setViewing] = usePageState<{ card: string; index: number } | null>('home.feedPhotos', null, { step: true });
  const open = useCallback((cardId: string, index: number) => setViewing({ card: cardId, index }), [setViewing]);
  const card = viewing ? feed.find((p) => p.id === viewing.card) : undefined;
  // the strip's index is among its photos as it shows them: each once, trimmed
  const keys = useMemo(() => photoStrip(card?.photos, Number.MAX_SAFE_INTEGER).shown, [card]);
  const box = useMemo(() => feedLightbox(keys), [keys]);
  const viewer = (
    <PhotoLightbox open={!!viewing && keys.length > 0} visitId={box.visitId} photos={box.photos}
      startIndex={Math.min(Math.max(viewing?.index ?? 0, 0), Math.max(keys.length - 1, 0))}
      title={typeof card?.title === 'string' ? card.title : undefined} onClose={() => setViewing(null)} />
  );
  return { resolve, open, viewer };
}

/** Fetched with the reader's token and opened as a blob, as the Attachments list does. */
async function openFile(f: { attachmentId?: string; url?: string }) {
  if (f.url && !f.attachmentId) { window.open(f.url, '_blank', 'noopener'); return; }
  try {
    const r = await api.get(`/attachments/file/${encodeURIComponent(f.attachmentId ?? '')}`, { responseType: 'blob' });
    const url = URL.createObjectURL(r.data as Blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { toast.error(errMsg(e)); }
}

/** The files on a card that are not pictures: a chip each, which opens it. */
export function FeedFiles({ files }: { files?: unknown }) {
  const list = feedFiles(files);
  if (!list.length) return null;
  return (
    <Stack direction="row" gap={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
      {list.map((f) => (
        <Chip key={f.attachmentId ?? f.url} size="small" variant="outlined" clickable icon={<AttachFileRoundedIcon />}
          label={f.name} aria-label={`Open the file ${f.name}`}
          // the card opens its details; the file opens itself
          onClick={(e) => { e.stopPropagation(); void openFile(f); }}
          sx={{ maxWidth: '100%', '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' } }} />
      ))}
    </Stack>
  );
}
