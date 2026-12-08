import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../../api/client';
import LoadError from '../../../components/LoadError';
import { fillTemplate } from '../../../utils/inbox';
import { whyNotSent } from './drafts';

interface Template { name: string; language: string; category: string; body: string; footer: string | null; fields: string[]; named: boolean }
const keyOf = (t: Template) => `${t.name}|${t.language}`;
const title = (t: Template) => `${t.name.replace(/_/g, ' ')} (${t.language})`;

/** A message Meta has already approved: the only thing WhatsApp takes after 24 hours of silence. */
export default function TemplateDialog({ chatId, name, onClose, onSent }: { chatId: string; name: string; onClose: () => void; onSent: () => void }) {
  const [list, setList] = useState<Template[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [picked, setPicked] = useState('');
  const [values, setValues] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoadError('');
    api.get<Template[]>(`/online-sale/inbox/conversations/${chatId}/templates`).then((r) => setList(r.data)).catch((e) => setLoadError(errMsg(e)));
  }, [chatId]);
  useEffect(load, [load]);

  const template = list?.find((t) => keyOf(t) === picked) ?? null;
  const choose = (key: string) => { setPicked(key); setError(''); setValues((list?.find((t) => keyOf(t) === key)?.fields ?? []).map(() => '')); };
  const ready = !!template && values.every((v) => v.trim());

  const send = async () => {
    if (!template) return;
    setSending(true); setError('');
    try {
      await api.post(`/online-sale/inbox/conversations/${chatId}/templates`, { name: template.name, language: template.language, values });
      onSent();
      onClose();
    } catch (e) { const { lost, why } = whyNotSent(e); setError(why); setSending(false); if (lost) onSent(); }
  };

  return (
    <Dialog open onClose={sending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Send a template to {name}</DialogTitle>
      <DialogContent>
        <Stack gap={2} pt={0.5}>
          <Typography variant="body2" color="text.secondary">Meta charges for each template message, on the company’s WhatsApp account.</Typography>
          {loadError && <LoadError what="the templates" error={loadError} onRetry={load} compact />}
          {!list && !loadError && <Skeleton variant="rounded" height={56} />}
          {list && !list.length && <Alert severity="info">This number has no approved template that can be filled in here. Templates are made in Meta’s WhatsApp Manager.</Alert>}
          {!!list?.length && (
            <TextField select label="Template" value={picked} onChange={(e) => choose(e.target.value)} fullWidth>
              {list.map((t) => <MenuItem key={keyOf(t)} value={keyOf(t)}>{title(t)}</MenuItem>)}
            </TextField>
          )}
          {template?.fields.map((f, i) => (
            <TextField key={f} label={template.named ? f.replace(/_/g, ' ') : `Blank ${f}`} value={values[i] ?? ''} onChange={(e) => setValues((v) => v.map((x, n) => (n === i ? e.target.value : x)))} fullWidth size="small" />
          ))}
          {template && (
            <Box>
              <Typography variant="caption" color="text.secondary">They will read</Typography>
              <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: 'action.hover', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {fillTemplate(template.body, template.fields, values)}
                {template.footer && <Typography variant="caption" color="text.secondary" component="p" mt={1}>{template.footer}</Typography>}
              </Box>
            </Box>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={sending}>Cancel</Button>
        <Button variant="contained" onClick={send} disabled={!ready || sending}>{sending ? 'Sending…' : 'Send template'}</Button>
      </DialogActions>
    </Dialog>
  );
}
