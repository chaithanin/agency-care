import { useEffect, useMemo } from 'react';
import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraRounded';
import CloseIcon from '@mui/icons-material/Close';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import type { AttachEntity } from './Attachments';
import { addPending, isPicture, prettySize, uploadOutcome } from '../utils/pendingFiles';

/**
 * Files chosen on a request before it is saved - see utils/pendingFiles.ts for why they wait.
 *
 * Pictures show as pictures, so the person can see which photo they picked. "Take photo" opens the
 * camera on a phone; on a desktop it is the ordinary file picker.
 */
export default function PendingAttachments({ files, onChange, label }: {
  files: File[];
  onChange: (files: File[]) => void;
  label: string;
}) {
  // One object URL per picture, revoked when the picture is removed or the form closes.
  const previews = useMemo(() => files.map((f) => (isPicture(f) ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => { previews.forEach((u) => u && URL.revokeObjectURL(u)); }, [previews]);

  const take = (list: FileList | null) => {
    if (!list?.length) return;
    const { chosen, refused } = addPending(files, Array.from(list));
    onChange(chosen);
    refused.forEach((r) => toast.error(r));
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }} flexWrap="wrap" useFlexGap>
        <Typography variant="caption" fontWeight={700}>{label}{files.length ? ` (${files.length})` : ''}</Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Button component="label" size="small" variant="outlined" startIcon={<PhotoCameraIcon />}>
          Take photo
          <input hidden type="file" accept="image/*" capture="environment" onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        </Button>
        <Button component="label" size="small" variant="outlined" startIcon={<AttachFileIcon />}>
          Attach
          <input hidden type="file" multiple onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        </Button>
      </Stack>
      {files.length === 0 ? (
        <Typography variant="caption" color="text.disabled">
          Pictures and files chosen here are attached as soon as the request is saved.
        </Typography>
      ) : (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {files.map((f, i) => (
            <Box key={`${f.name}-${f.size}-${i}`} sx={{ position: 'relative', width: 96 }}>
              <Box sx={{ width: 96, height: 72, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {previews[i]
                  ? <Box component="img" src={previews[i]!} alt={f.name} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <InsertDriveFileIcon color="action" />}
              </Box>
              <Typography variant="caption" noWrap display="block" title={f.name}>{f.name}</Typography>
              <Typography variant="caption" color="text.disabled" display="block">{prettySize(f.size)}</Typography>
              <Tooltip title="Remove">
                <IconButton size="small" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, n) => n !== i))}
                  sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'background.paper', p: 0.25, '&:hover': { bgcolor: 'background.paper' } }}>
                  <CloseIcon sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

/**
 * Send the waiting files to the request that now exists. One at a time, through the same route
 * the shared Attachments control uses, and never fatal: the request is already saved, so a file
 * that fails is named and can be attached again from the request.
 */
export async function uploadPending(entity: AttachEntity, id: string, files: File[]): Promise<void> {
  let sent = 0;
  const failed: string[] = [];
  for (const f of files) {
    try {
      const fd = new FormData();
      fd.append('file', f);
      await api.post(`/attachments/${entity}/${id}`, fd);
      sent++;
    } catch (e) {
      failed.push(`${f.name} (${errMsg(e)})`);
    }
  }
  const outcome = uploadOutcome(sent, failed);
  if (outcome?.severity === 'success') toast.success(outcome.text);
  else if (outcome) toast.error(outcome.text);
}
