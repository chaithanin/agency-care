import { useEffect, useState } from 'react';
import { Box, CircularProgress, Typography } from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import { api } from '../api/client';
import { photoFailure, type PhotoFailure } from '../utils/photoFailure';

/**
 * โหลดรูปที่อยู่หลัง endpoint ที่ต้อง auth (JWT) — <img> ธรรมดาส่ง Bearer token ไม่ได้
 * `path` = path relative to the api baseURL (เช่น /help-requests/:id/attachment?path=...)
 */
export default function AuthImg({ path, alt, sx }: { path: string; alt?: string; sx?: object }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState<PhotoFailure | null>(null);
  useEffect(() => {
    let obj = ''; let alive = true;
    setFailed(null); setUrl('');
    api.get(path, { responseType: 'blob' })
      .then((r) => { if (alive) { obj = URL.createObjectURL(r.data as Blob); setUrl(obj); } })
      .catch((e) => { if (alive) setFailed(photoFailure(e)); });
    return () => { alive = false; if (obj) URL.revokeObjectURL(obj); };
  }, [path]);
  // The file is gone: opening it would fail too, so say so instead of offering it.
  if (failed?.gone) return (
    <Box title={failed.full} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'text.secondary', gap: 0.2, textAlign: 'center' }}>
      <ImageNotSupportedOutlinedIcon fontSize="small" />
      <Typography variant="caption" sx={{ fontSize: 9, lineHeight: 1 }}>{failed.short}</Typography>
    </Box>
  );
  // preview ล้มเหลว (GCS/network) — parent tile กดดาวน์โหลดได้อยู่แล้ว จึงแสดงคำใบ้ให้ชัด
  if (failed) return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'text.secondary', gap: 0.2 }}>
      <FileDownloadOutlinedIcon fontSize="small" />
      <Typography variant="caption" sx={{ fontSize: 9, lineHeight: 1 }}>Open file</Typography>
    </Box>
  );
  if (!url) return <CircularProgress size={16} aria-label={alt ? `Loading ${alt}` : 'Loading image'} />;
  return <Box component="img" src={url} alt={alt} sx={sx} />;
}
