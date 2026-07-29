import { useEffect, useState } from 'react';
import { Box } from '@mui/material';
import BrokenImageIcon from '@mui/icons-material/BrokenImageOutlined';
import { api } from '../api/client';

/**
 * โหลดรูปที่อยู่หลัง endpoint ที่ต้อง auth (JWT) — <img> ธรรมดาส่ง Bearer token ไม่ได้
 * `path` = path relative to the api baseURL (เช่น /help-requests/:id/attachment?path=...)
 */
export default function AuthImg({ path, alt, sx }: { path: string; alt?: string; sx?: object }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let obj = ''; let alive = true;
    setFailed(false); setUrl('');
    api.get(path, { responseType: 'blob' })
      .then((r) => { if (alive) { obj = URL.createObjectURL(r.data as Blob); setUrl(obj); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; if (obj) URL.revokeObjectURL(obj); };
  }, [path]);
  if (failed) return <BrokenImageIcon color="disabled" />;
  return <Box component="img" src={url || undefined} alt={alt} sx={sx} />;
}
