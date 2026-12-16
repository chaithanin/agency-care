import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { api } from '../../api/client';
import Attachments, { type AttachEntity } from '../Attachments';
import PhotoStrip from '../PhotoStrip';
import { openAttachment } from '../../utils/openAttachment';

interface FileRow { id: string; name: string; contentType?: string | null }

/** An image is shown as a picture; anything else stays a file in the list below. */
export const isImageFile = (f: { name: string; contentType?: string | null }) =>
  (f.contentType ?? '').startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name);

/**
 * The photos of an inventory record (#34: "photos"): the pictures as thumbnails that open large,
 * and the shared file list to add or remove them. Files are private, so each picture is fetched
 * with the session's token once and kept as a blob url while the dialog is open.
 */
export default function PhotoGallery({ entity, id, readOnly, label = 'Photos', onChanged }: {
  entity: AttachEntity; id: string; readOnly?: boolean; label?: string; onChanged?: () => void;
}) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [tick, setTick] = useState(0);
  const blobs = useRef(new Map<string, Promise<string>>());

  useEffect(() => {
    let alive = true;
    api.get<FileRow[]>(`/attachments/${entity}/${id}`)
      .then((r) => { if (alive) setPhotos((r.data ?? []).filter(isImageFile).map((f) => f.id)); })
      .catch(() => { if (alive) setPhotos([]); });
    return () => { alive = false; };
  }, [entity, id, tick]);

  useEffect(() => () => {
    const kept = blobs.current;
    kept.forEach((p) => { void p.then((u) => URL.revokeObjectURL(u)).catch(() => undefined); });
    kept.clear();
  }, []);

  const resolve = useCallback((fileId: string) => {
    let got = blobs.current.get(fileId);
    if (!got) {
      got = api.get(`/attachments/file/${fileId}`, { responseType: 'blob' }).then((r) => URL.createObjectURL(r.data as Blob));
      got.catch(() => blobs.current.delete(fileId));
      blobs.current.set(fileId, got);
    }
    return got;
  }, []);

  return (
    <Box>
      {photos.length > 0 ? (
        // the strip's own viewer would show the raw id: a click opens the full photo with the token instead
        <PhotoStrip photos={photos} resolve={resolve} size={96} limit={12} wrap label={label} onOpen={(i) => { const f = photos[i]; if (f) void openAttachment({ id: f }); }} />
      ) : (
        <Typography variant="body2" color="text.secondary">No photos yet.{readOnly ? '' : ' Attach one below.'}</Typography>
      )}
      <Box sx={{ mt: 1.5 }}>
        <Attachments entity={entity} id={id} readOnly={readOnly} label="Files" dense
          onChanged={() => { setTick((t) => t + 1); onChanged?.(); }} />
      </Box>
    </Box>
  );
}
