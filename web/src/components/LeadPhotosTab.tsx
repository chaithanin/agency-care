import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Stack, Typography, IconButton, CircularProgress, Alert, Dialog, Skeleton, Tooltip,
} from '@mui/material';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import DeleteIcon from '@mui/icons-material/Delete';
import CloseRoundedIcon from '@mui/icons-material/Close';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import { errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import { photoFailure, type PhotoFailure } from '../utils/photoFailure';
import { CardSkeleton } from './Skeletons';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import { confirmAction } from './confirm';
import { useAuth } from '../auth/AuthContext';
import {
  LeadPhoto, listLeadPhotos, uploadLeadPhoto, createLeadPhotoRecord, deleteLeadPhoto,
  fetchLeadPhotoObjectUrl, validatePhoto, PHOTO_ACCEPT,
} from '../api/leadPhotos';

/**
 * Loads a private photo through the authenticated proxy and renders it as an object URL.
 * `large` = the full-size viewer, where there is room for the whole sentence when it fails.
 */
export function AuthPhoto({ recordId, onClick, style, large }: { recordId: string; onClick?: () => void; style?: React.CSSProperties; large?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState<PhotoFailure | null>(null);
  useEffect(() => {
    let alive = true; let objUrl: string | null = null;
    fetchLeadPhotoObjectUrl(recordId)
      .then((u) => { if (alive) { objUrl = u; setUrl(u); } else { URL.revokeObjectURL(u); } })
      .catch((e) => { if (alive) setFailed(photoFailure(e)); });
    return () => { alive = false; if (objUrl) URL.revokeObjectURL(objUrl); };
  }, [recordId]);
  if (failed) return (
    <Box title={large ? undefined : failed.full}
      sx={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0.25, textAlign: 'center', bgcolor: 'action.hover', color: 'text.secondary', ...(large && { px: 4, py: 6, gap: 1 }) }}>
      <ImageNotSupportedOutlinedIcon fontSize={large ? 'large' : 'small'} />
      <Typography variant={large ? 'body2' : 'caption'} sx={large ? undefined : { fontSize: 10, lineHeight: 1.1 }}>{large ? failed.full : failed.short}</Typography>
    </Box>
  );
  if (!url) return <Skeleton variant="rectangular" width="100%" height="100%" />;
  return <img src={url} alt="evidence" onClick={onClick} style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: onClick ? 'pointer' : 'default', ...style }} />;
}

export default function LeadPhotosTab({ leadId }: { leadId: string }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<LeadPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // the photo opened large is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [lightbox, setLightbox] = usePageState<string | null>('leadPhotos.open', null, { step: true });
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    setLoading(true);
    setLoadErr(null);
    listLeadPhotos(leadId).then(setRows).catch((e) => { setRows([]); setLoadErr(errMsg(e)); }).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [leadId]);

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ''; // allow re-picking the same file
    if (!files.length) return;
    setErr(''); setBusy(true);
    try {
      for (const file of files) {
        const bad = validatePhoto(file);
        if (bad) { setErr(bad); continue; }
        const up = await uploadLeadPhoto(file);
        await createLeadPhotoRecord(leadId, { ...up, uploadedByName: user?.name });
      }
      load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const del = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this photo?', message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    setBusy(true);
    try { await deleteLeadPhoto(id); load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Typography variant="subtitle2" fontWeight={700}>Photo report ({rows.length})</Typography>
        <Button size="small" startIcon={busy ? <CircularProgress size={14} /> : <AddPhotoAlternateIcon />}
          variant="contained" disabled={busy} onClick={() => fileRef.current?.click()}>
          Add photos
        </Button>
        <input ref={fileRef} type="file" accept={PHOTO_ACCEPT} multiple hidden onChange={onPick} />
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
        Evidence images (e.g. SNS conversation screenshots). JPG / PNG / WEBP, up to 2 MB each.
      </Typography>
      {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}

      {loading ? <CardSkeleton count={4} height={140} />
        : loadErr ? <LoadError compact what="photos" error={loadErr} onRetry={load} />
        : rows.length === 0 ? <EmptyState title="No photos yet" message="Add screenshots or photos as evidence for this lead." onCreate={() => fileRef.current?.click()} createLabel="Add photos" />
        : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(3,1fr)', md: 'repeat(4,1fr)' }, gap: 1 }}>
            {rows.map((r) => (
              <Box key={r.id} sx={{ position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ position: 'absolute', inset: 0 }}>
                  <AuthPhoto recordId={r.id} onClick={() => setLightbox(r.id)} />
                </Box>
                <Tooltip title="Delete">
                  <IconButton size="small" aria-label={`Delete photo${r.data?.name ? ` ${r.data.name}` : ''}`} onClick={() => del(r.id)}
                    sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(0,0,0,0.45)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.65)' } }}>
                    <DeleteIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Tooltip>
                {r.data?.name && (
                  <Typography variant="caption" noWrap sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, px: 0.5, py: 0.25, bgcolor: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 10 }}>
                    {r.data.name}
                  </Typography>
                )}
              </Box>
            ))}
          </Box>
        )}

      <Dialog open={!!lightbox} onClose={() => setLightbox(null)} maxWidth="lg">
        <Box sx={{ position: 'relative', bgcolor: 'background.paper' }}>
          <IconButton aria-label="Close" onClick={() => setLightbox(null)} sx={{ position: 'absolute', top: 4, right: 4, zIndex: 1, bgcolor: 'rgba(0,0,0,0.4)', color: '#fff' }}><CloseRoundedIcon /></IconButton>
          {lightbox && <AuthPhoto large recordId={lightbox} style={{ objectFit: 'contain', maxWidth: '90vw', maxHeight: '85vh', width: 'auto', height: 'auto', cursor: 'default' }} />}
        </Box>
      </Dialog>
    </Box>
  );
}
