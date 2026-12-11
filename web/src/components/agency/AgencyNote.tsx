import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import { api, errMsg } from '../../api/client';

/**
 * The agency's note, in red (owner, 2026-12-10: "need to be able to add NOTES in red color").
 *
 * It is the agency's existing internal note, `agency.remark` - the "Remark" on the agency card - so
 * there is no new column and no second place for the same words. Shown in red at the top of the
 * agency, and added or changed from there. Saving is the ordinary `PATCH /agencies/:id`, so who may
 * change it is the server's existing rule for editing an agency, and the change is in its history.
 */

const RED = '#B91C1C';

/** "+ Note" beside the tags, for an agency with no note yet. */
export function AgencyNoteChip({ onClick }: { onClick: () => void }) {
  return (
    <Chip size="small" variant="outlined" label="+ Note" onClick={onClick}
      icon={<StickyNote2OutlinedIcon sx={{ fontSize: '13px !important', color: `${RED} !important` }} />}
      sx={{ height: 20, fontSize: 11, borderStyle: 'dashed', color: RED, borderColor: RED }} />
  );
}

/** The note itself, in red. Nothing at all when there is no note. */
export function AgencyNoteBanner({ value, onEdit, dense }: { value?: string | null; onEdit?: () => void; dense?: boolean }) {
  const text = (value ?? '').trim();
  if (!text) return null;
  return (
    <Box role="note" aria-label="Agency note"
      sx={{ border: `1px solid ${RED}`, bgcolor: '#FEF2F2', borderRadius: 1, px: 1.5, py: dense ? 0.75 : 1, mb: dense ? 1 : 2 }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <StickyNote2OutlinedIcon sx={{ color: RED, fontSize: 20, mt: 0.25 }} />
        <Box flex={1} minWidth={0}>
          <Typography variant="caption" fontWeight={800} sx={{ color: RED, textTransform: 'uppercase', letterSpacing: 0.4 }}>Note</Typography>
          <Typography variant="body2" fontWeight={600} sx={{ color: RED, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Typography>
        </Box>
        {onEdit && <Button size="small" onClick={onEdit} sx={{ color: RED, flexShrink: 0 }}>Edit</Button>}
      </Stack>
    </Box>
  );
}

/** Add, change or clear the note. */
export function AgencyNoteDialog({ open, agencyId, value, onClose, onSaved }: {
  open: boolean; agencyId: string; value?: string | null; onClose: () => void; onSaved: (next: string) => void;
}) {
  const [text, setText] = useState(value ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setText(value ?? ''); setError(''); } }, [open, value]);

  const save = async (next: string) => {
    setSaving(true); setError('');
    try {
      await api.patch(`/agencies/${agencyId}`, { remark: next });
      onSaved(next);
      onClose();
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ color: RED, fontWeight: 800 }}>Agency note</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        <TextField autoFocus fullWidth multiline minRows={4} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="What everyone opening this agency should see first"
          inputProps={{ maxLength: 4000, 'aria-label': 'Agency note' }}
          sx={{ '& textarea': { color: RED, fontWeight: 600 } }} />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
          Shown in red at the top of the agency page and of its card.
        </Typography>
      </DialogContent>
      <DialogActions>
        {(value ?? '').trim() && <Button color="error" onClick={() => save('')} disabled={saving} sx={{ mr: 'auto' }}>Remove note</Button>}
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" color="error" onClick={() => save(text.trim())} disabled={saving || text.trim() === (value ?? '').trim()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
