import { useCallback, useMemo, useRef, useState } from 'react';
import { Button, CircularProgress, Stack, Tooltip } from '@mui/material';
import AddAPhotoOutlinedIcon from '@mui/icons-material/AddAPhotoOutlined';
import PhotoStrip from './PhotoStrip';
import { PhotoPill } from './PhotoLightbox';
import { toast } from './toast';
import { errMsg } from '../api/client';
import { visitsApi, type VisitPhoto, type VisitRecord } from '../api/visits';
import {
  ROW_THUMBS, addPhotoState, fileProblem, isPublicPhoto, photoKey, roomFor, uniquePhotos, withPhotos,
} from '../utils/visitPhotos';

/**
 * The PHOTOS cell of a Visits row (manager, 2026-12-12): the first photos themselves, "+N" for the
 * rest, a click opens the page's lightbox at that photo in full size, and "Add photo" for a row the
 * reader may edit.
 *
 * Adding goes where the visit's own page sends it: a plan's work photo (`POST /visits/plans/:id/
 * work-photos`), or for an office visit the private upload and then the visit (`attachPhoto`). The
 * server checks the permission again whatever the button says.
 */
export default function VisitPhotoCell({ row, resolve, onOpen, onChanged }: {
  row: VisitRecord;
  /** A private photo as a blob url, fetched once by the page and kept while it is open. */
  resolve: (visitId: string, photo: VisitPhoto) => Promise<string>;
  /** Open the page's lightbox at this photo (an index into the row's photos, each once). */
  onOpen: (index: number) => void;
  onChanged: (row: VisitRecord) => void;
}) {
  const photos = useMemo(() => uniquePhotos(row.photos), [row.photos]);
  const keys = useMemo(() => photos.map(photoKey), [photos]);
  const byKey = useMemo(() => new Map(photos.map((p) => [photoKey(p), p])), [photos]);
  const resolveKey = useCallback((key: string) => {
    const p = byKey.get(key);
    if (!p) return Promise.resolve('');
    return isPublicPhoto(p) ? Promise.resolve(p.url ?? '') : resolve(row.id, p);
  }, [byKey, resolve, row.id]);

  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const add = addPhotoState(row);

  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!chosen.length) return;
    const problem = chosen.map((f) => fileProblem(f, row.source)).find(Boolean);
    if (problem) { toast.error(problem); return; }
    const room = roomFor(row, chosen.length);
    const files = chosen.slice(0, room);
    if (files.length < chosen.length) toast.warning(`Only ${files.length} more ${files.length === 1 ? 'photo fits' : 'photos fit'} on this visit.`);
    if (!files.length) return;

    setBusy(true);
    let current: VisitRecord = row;
    let added = 0;
    try {
      for (const file of files) {
        if (row.source === 'visit_plan') {
          const w = await visitsApi.addPlanPhoto(row.id, file);
          current = withPhotos(current, [...current.photos, { url: w.url, caption: w.caption || 'Work photo', takenAt: w.takenAt ?? null, source: 'work' }]);
        } else {
          const stored = await visitsApi.uploadPhoto(file);
          const out = await visitsApi.attachPhoto(row.id, stored);
          current = withPhotos(current, out.photos);
        }
        added++;
      }
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
      if (added) {
        onChanged(current);
        toast.success(added === 1 ? 'Photo added' : `${added} photos added`);
      }
    }
  };

  return (
    <Stack spacing={0.5} alignItems="flex-start" sx={{ minWidth: 120 }}>
      {photos.length
        ? <PhotoStrip photos={keys} limit={ROW_THUMBS} size={40} resolve={resolveKey} onOpen={onOpen}
            label={[row.visitTypeLabel, row.agencyName ?? row.customerName].filter(Boolean).join(' · ')} />
        : <PhotoPill count={0} onClick={() => undefined} />}
      {add.show && (
        <>
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={onFiles} />
          <Tooltip title={add.why}>
            <span>
              <Button size="small" variant="text" disabled={busy || add.full} onClick={() => input.current?.click()}
                startIcon={busy ? <CircularProgress size={14} /> : <AddAPhotoOutlinedIcon fontSize="small" />}
                sx={{ px: 0.5, minWidth: 0, fontSize: 12 }}>
                {busy ? 'Adding…' : 'Add photo'}
              </Button>
            </span>
          </Tooltip>
        </>
      )}
    </Stack>
  );
}
