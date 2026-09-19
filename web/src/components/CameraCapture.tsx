import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogActions, Button, Box, CircularProgress, Typography, IconButton, Tooltip } from '@mui/material';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import FlipCameraIosIcon from '@mui/icons-material/FlipCameraIos';
import { useT } from '../i18n';

// In-app camera (getUserMedia) — photo capture only, no file picker option
export default function CameraCapture({
  open,
  onClose,
  onCapture,
}: {
  open: boolean;
  onClose: () => void;
  onCapture: (blob: Blob) => void;
}) {
  const { t } = useT();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment'); // หลัง/หน้า

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  useEffect(() => {
    if (!open) return;
    setErr('');
    setReady(false);
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('camera.noSupport'));
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setReady(true);
        }
      } catch (e) {
        setErr(t('camera.openFailed') + ': ' + (e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facing]);

  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    canvas.toBlob(
      (b) => {
        if (b) onCapture(b);
        stop();
        onClose();
      },
      'image/jpeg',
      0.9,
    );
  };

  const close = () => {
    stop();
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm">
      <DialogContent sx={{ p: 1, textAlign: 'center' }}>
        {err ? (
          <Typography color="error" sx={{ p: 2 }}>{err}</Typography>
        ) : (
          <Box sx={{ position: 'relative', minHeight: 240 }}>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video ref={videoRef} playsInline muted style={{ width: '100%', borderRadius: 8, background: '#000', transform: facing === 'user' ? 'scaleX(-1)' : 'none' }} />
            {!ready && <CircularProgress sx={{ position: 'absolute', top: '45%', left: '47%' }} />}
            <Tooltip title={facing === 'environment' ? 'Switch to front camera' : 'Switch to back camera'}>
              <IconButton
                aria-label={facing === 'environment' ? 'Switch to front camera' : 'Switch to back camera'}
                onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
                sx={{ position: 'absolute', top: 8, right: 8, bgcolor: 'rgba(0,0,0,0.5)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.7)' } }}
              >
                <FlipCameraIosIcon />
              </IconButton>
            </Tooltip>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{t('common.cancel')}</Button>
        <Button variant="contained" startIcon={<CameraAltIcon />} onClick={capture} disabled={!ready || !!err}>
          {t('camera.capture')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
