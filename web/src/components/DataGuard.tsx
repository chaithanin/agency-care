import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { useAuth } from '../auth/AuthContext';
import { EXPORT_REFUSAL, mayExport } from '../auth/exportAccess';
import { toast } from './toast';
import { lockData } from '../utils/dataLock';

/**
 * The data lock (owner, 2027-01-01): "only admin account can export files as those are super
 * confidential and no one can copy data ... in this system". For an account that is not Admin or
 * Super admin, on every page:
 *   - text cannot be selected, copied, cut or dragged out, and the right-click menu does not open -
 *     except in a box the person types in, where typing, copying their own words and pasting still work;
 *   - nothing is printed (the print window, Ctrl+P, the browser's Print: the page prints blank);
 *   - no file is saved (an export, a download, Ctrl+S), and nothing is written to the clipboard;
 *   - a file that would open in a new tab (where the browser could save it) opens here, on screen.
 * The Export / Print / Download / Copy buttons are hidden as well (ExportOnly); this is the net under
 * them. The server refuses its export routes on its own (api/src/common/export-access.ts).
 * A browser cannot stop a screenshot or a photo of the screen - the owner was told.
 */


// ── the on-screen viewer: a file is seen, not handed to the browser ──────────────────────────────
type Shown = { url: string; type: string; text?: string } | null;
let show: ((f: Shown) => void) | null = null;

/** Opens a file (a blob: or data: address the page made) on screen, in the viewer. */
export async function viewOnScreen(address: string) {
  try {
    const blob = await (await fetch(address)).blob();
    const type = blob.type || 'application/octet-stream';
    const text = type.startsWith('text/') && type !== 'text/html' ? await blob.text() : undefined;
    show?.({ url: URL.createObjectURL(blob), type, text });
  } catch {
    toast.error('This file could not be opened');
  }
}

function Viewer() {
  const [file, setFile] = useState<Shown>(null);
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  useEffect(() => { show = setFile; return () => { show = null; }; }, []);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  if (!file) return null;
  const close = () => setFile(null);
  const no = (e: { preventDefault: () => void }) => e.preventDefault();
  const t = file.type;
  return (
    <Dialog open onClose={close} fullWidth maxWidth="lg" fullScreen={phone} aria-labelledby="file-viewer-title">
      <DialogTitle id="file-viewer-title">File</DialogTitle>
      <DialogContent dividers onContextMenu={no} sx={{ p: t === 'application/pdf' ? 0 : 2, display: 'flex', justifyContent: 'center', bgcolor: 'action.hover' }}>
        {t.startsWith('image/') ? (
          <Box component="img" src={file.url} alt="" draggable={false} onDragStart={no}
            sx={{ maxWidth: '100%', maxHeight: phone ? 'none' : '75vh', objectFit: 'contain', userSelect: 'none', WebkitTouchCallout: 'none' }} />
        ) : t === 'application/pdf' ? (
          <Box component="iframe" title="File" src={`${file.url}#toolbar=0&navpanes=0`} sx={{ width: '100%', height: phone ? 'calc(100vh - 140px)' : '78vh', border: 0 }} />
        ) : t.startsWith('video/') ? (
          <Box component="video" src={file.url} controls disablePictureInPicture onContextMenu={no}
            {...{ controlsList: 'nodownload noplaybackrate noremoteplayback' }} sx={{ maxWidth: '100%', maxHeight: '75vh' }} />
        ) : t.startsWith('audio/') ? (
          <Box component="audio" src={file.url} controls onContextMenu={no} {...{ controlsList: 'nodownload noplaybackrate' }} sx={{ width: '100%' }} />
        ) : file.text != null ? (
          <Box component="pre" sx={{ m: 0, width: '100%', whiteSpace: 'pre-wrap', fontSize: 13, userSelect: 'none' }}>{file.text}</Box>
        ) : (
          <Alert severity="info" sx={{ alignSelf: 'flex-start' }}>
            This kind of file cannot be shown on screen. An Admin account can download it.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1, pl: 1 }}>View only: saving and printing are for Admin accounts.</Typography>
        <Button onClick={close} sx={{ textTransform: 'none' }}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Mounted once in the signed-in app: locks for every account that may not take data out. */
export default function DataGuard() {
  const { user } = useAuth();
  const locked = !!user && !mayExport(user);
  useEffect(() => {
    if (!locked) return undefined;
    let last = 0;
    const say = () => { const now = Date.now(); if (now - last > 2500) { last = now; toast.warning(EXPORT_REFUSAL); } };
    return lockData({ say, view: (address) => { void viewOnScreen(address); }, refusal: EXPORT_REFUSAL });
  }, [locked]);
  return locked ? <Viewer /> : null;
}
