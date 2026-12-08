import { useState } from 'react';
import { Autocomplete, Box, Button, Popover, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../../api/client';
import { toast } from '../../../components/toast';

/** The labels of one chat: pick from those in use, or type a new one and press Enter. */
export default function LabelMenu({ anchor, chatId, labels, known, onClose, onSaved }: {
  anchor: HTMLElement; chatId: string; labels: string[]; known: string[]; onClose: () => void; onSaved: () => void;
}) {
  const [value, setValue] = useState(labels);
  const [typed, setTyped] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      // what is still in the box counts too: people press Save without pressing Enter first
      await api.patch(`/online-sale/inbox/conversations/${chatId}`, { labels: typed.trim() ? [...value, typed] : value });
      onSaved();
      onClose();
    } catch (e) { toast.error(errMsg(e)); setSaving(false); }
  };

  return (
    <Popover open anchorEl={anchor} onClose={onClose} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
      <Box sx={{ p: 2, width: 320, maxWidth: '90vw' }}>
        <Typography fontWeight={700} mb={1.25}>Labels</Typography>
        <Autocomplete multiple freeSolo size="small" options={known} value={value} inputValue={typed} filterSelectedOptions
          onInputChange={(_, v) => setTyped(v)} onChange={(_, v) => setValue(v.map((l) => l.trim()).filter(Boolean))}
          renderInput={(p) => <TextField {...p} autoFocus label="Add a label" helperText="Press Enter after a new one. At most 10, 30 characters each" />} />
        <Stack direction="row" justifyContent="flex-end" gap={1} mt={1.5}>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </Stack>
      </Box>
    </Popover>
  );
}
