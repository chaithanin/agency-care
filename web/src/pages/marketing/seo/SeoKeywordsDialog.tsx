import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, List, ListItem, ListItemText,
  Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { errMsg } from '../../../api/client';
import SearchField from '../../../components/SearchField';
import { toast } from '../../../components/toast';
import { seoApi } from './seoApi';
import type { Keyword } from './seoRanking';

/**
 * The keywords the weekly report asks Google about (owner, 2026-12-31: start from the 72 of the
 * file; the SEO people add and remove them here). A change counts from the next week fetched;
 * weeks already in keep their own keywords.
 */
export default function SeoKeywordsDialog({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [list, setList] = useState<Keyword[] | null>(null);
  const [err, setErr] = useState('');
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<Keyword | null>(null);

  const load = () => seoApi.keywords().then((l) => { setList(l); setErr(''); }, (e) => setErr(errMsg(e)));
  useEffect(() => { if (open) void load(); }, [open]);

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (list ?? []).filter((k) => !n || k.keyword.includes(n));
  }, [list, q]);

  const add = async () => {
    if (!draft.trim()) { setProblem('Type a keyword'); return; }
    setBusy(true);
    try {
      const k = await seoApi.addKeyword(draft);
      setDraft(''); setProblem('');
      toast.success(`Added "${k.keyword}"`);
      await load(); onChanged();
    } catch (e) { setProblem(errMsg(e)); } finally { setBusy(false); }
  };

  const remove = async (k: Keyword) => {
    setBusy(true);
    try {
      await seoApi.removeKeyword(k.id);
      toast.success(`Removed "${k.keyword}"`);
      setConfirm(null);
      await load(); onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="seo-keywords-title">
      <DialogTitle id="seo-keywords-title" sx={{ fontWeight: 800 }}>Keywords{list ? ` (${list.length})` : ''}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          The report asks Google about these searches every week. A change counts from the next week fetched; weeks already in keep theirs.
        </Typography>
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mb: 1.5 }}>
          <TextField size="small" fullWidth label="Add a keyword" value={draft} onChange={(e) => { setDraft(e.target.value); setProblem(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }}
            error={!!problem} helperText={problem || 'As people search it, e.g. condo jomtien or คอนโดจอมเทียน'} inputProps={{ maxLength: 120 }} />
          <Button variant="contained" onClick={() => void add()} disabled={busy} startIcon={<AddRoundedIcon />} sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0, mt: '1px' }}>Add</Button>
        </Stack>
        {err && <Alert severity="error" sx={{ mb: 1 }}>{err}</Alert>}
        {list && list.length > 8 && <Box sx={{ mb: 1 }}><SearchField value={q} onChange={setQ} placeholder="Find a keyword" width="100%" /></Box>}
        <List dense disablePadding>
          {shown.map((k) => (
            <ListItem key={k.id} divider
              secondaryAction={confirm?.id === k.id ? (
                <Stack direction="row" spacing={0.5}>
                  <Button size="small" color="error" variant="contained" disabled={busy} onClick={() => void remove(k)} sx={{ textTransform: 'none' }}>Remove</Button>
                  <Button size="small" onClick={() => setConfirm(null)} sx={{ textTransform: 'none' }}>Keep</Button>
                </Stack>
              ) : (
                <Tooltip title="Remove from the report">
                  <IconButton edge="end" aria-label={`Remove ${k.keyword}`} onClick={() => setConfirm(k)}><DeleteOutlineRoundedIcon /></IconButton>
                </Tooltip>
              )}>
              <ListItemText primary={k.keyword} secondary={`#${k.number}`} primaryTypographyProps={{ fontWeight: 600, sx: { pr: confirm?.id === k.id ? 16 : 4 } }} />
            </ListItem>
          ))}
          {list && !shown.length && <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>{q ? 'No keyword matches.' : 'No keywords yet. Add the first one above.'}</Typography>}
        </List>
      </DialogContent>
      <DialogActions><Button onClick={onClose} sx={{ textTransform: 'none', fontWeight: 700 }}>Done</Button></DialogActions>
    </Dialog>
  );
}
