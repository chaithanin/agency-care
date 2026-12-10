import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Chip, Popover, Stack, TextField, Typography } from '@mui/material';
import LocalOfferRoundedIcon from '@mui/icons-material/LocalOfferRounded';
import { api, errMsg } from '../../api/client';

/**
 * An agency's tags, shown in front of its data and editable where they are shown (owner,
 * 2026-11-26: "add tags from here ... then search by the tag of the agency").
 *
 * Agency tags are the existing `agency.tags` text, comma-separated — the Agencies list already
 * searches and sorts on it, so no new column and no second place for the same fact. Suggestions are
 * the shared tag list (Settings → Tags, `GET /tags`) plus any extra words already on agencies; a new
 * word is kept as typed, the way lead tags behave. Saving is the ordinary `PATCH /agencies/:id`, so
 * who may change them is the server's existing rule for editing an agency.
 */
export const splitTags = (v: string | null | undefined): string[] =>
  [...new Set(String(v ?? '').split(',').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean))];

export function TagChips({ tags, size = 'small' }: { tags: string[]; size?: 'small' | 'medium' }) {
  if (!tags.length) return null;
  return (
    <>
      {tags.map((t) => (
        <Chip key={t} size={size} icon={<LocalOfferRoundedIcon sx={{ fontSize: '13px !important' }} />} label={t}
          sx={{ height: 20, fontSize: 11, bgcolor: 'action.selected' }} />
      ))}
    </>
  );
}

export default function AgencyTagsEditor({ agencyId, value, onSaved, extraOptions = [] }: {
  agencyId: string;
  /** The agency's `tags` text as stored. */
  value: string | null | undefined;
  onSaved?: (next: string) => void;
  extraOptions?: string[];
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [tags, setTags] = useState<string[]>(splitTags(value));
  const [options, setOptions] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // What is typed and not yet a chip. Owner, 2026-12-10: "we cannot add new Tag" - a new word only
  // became a tag on Enter (which a Thai keyboard often takes for itself), and Save dropped what was
  // still typed. Now Add, a comma, Enter and Save all keep it.
  const [input, setInput] = useState('');

  useEffect(() => { setTags(splitTags(value)); }, [value]);
  useEffect(() => {
    if (!anchor || options.length) return;
    api.get<{ label: string; isActive?: boolean }[]>('/tags')
      .then((r) => setOptions((r.data ?? []).filter((t) => t.isActive !== false).map((t) => t.label)))
      .catch(() => setOptions([]));
  }, [anchor, options.length]);

  const typed = (text: string) => text.split(',').map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const addTyped = () => {
    const more = typed(input);
    if (more.length) setTags((cur) => [...new Set([...cur, ...more])]);
    setInput('');
  };

  const save = async () => {
    // a comma inside a tag would split it into two on the next read; a word still typed is kept
    const clean = [...new Set([...tags, ...typed(input)].map((t) => t.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))];
    setSaving(true); setError('');
    try {
      const next = clean.join(', ');
      await api.patch(`/agencies/${agencyId}`, { tags: next });
      onSaved?.(next);
      setInput('');
      setAnchor(null);
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  const shown = splitTags(value);
  return (
    <>
      <TagChips tags={shown} />
      <Chip size="small" variant="outlined" label={shown.length ? 'Edit tags' : '+ Tag'} onClick={(e) => { setAnchor(e.currentTarget); setError(''); }}
        sx={{ height: 20, fontSize: 11, borderStyle: 'dashed' }} />
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => { setAnchor(null); setTags(splitTags(value)); setInput(''); }} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ p: 2, width: 340 }}>
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Agency tags</Typography>
          {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <Autocomplete multiple freeSolo size="small" value={tags} sx={{ flex: 1 }}
              options={[...new Set([...options, ...extraOptions])].filter((o) => !tags.includes(o))}
              inputValue={input}
              onInputChange={(_, v) => {
                // a comma ends a tag, as Enter does
                if (v.includes(',')) {
                  const parts = v.split(',');
                  const more = typed(parts.slice(0, -1).join(','));
                  if (more.length) setTags((cur) => [...new Set([...cur, ...more])]);
                  setInput(parts[parts.length - 1]);
                } else setInput(v);
              }}
              onChange={(_, v) => setTags([...new Set(v.map((s) => String(s).replace(/\s+/g, ' ').trim()).filter(Boolean))])}
              renderInput={(p) => <TextField {...p} autoFocus placeholder="New or existing tag" />} />
            <Button size="small" variant="outlined" onClick={addTyped} disabled={!input.trim()} sx={{ mt: 0.25 }}>Add</Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
            Type a new tag and press Add (or Enter, or a comma), or pick one from the list. Search the Agencies
            list by any of these tags.
          </Typography>
          <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 1.5 }}>
            <Button size="small" onClick={() => { setAnchor(null); setTags(splitTags(value)); setInput(''); }}>Cancel</Button>
            <Button size="small" variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </Stack>
        </Box>
      </Popover>
    </>
  );
}
