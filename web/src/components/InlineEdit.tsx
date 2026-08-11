import { useEffect, useRef, useState } from 'react';
import { Box, TextField, MenuItem, CircularProgress, Tooltip } from '@mui/material';
import EditRoundedIcon from '@mui/icons-material/EditRounded';

// Inline edit (#10): click a value to edit it in place. Enter/blur saves via onSave,
// Esc cancels. Optimistic display with a spinner while saving; reverts on error.

export interface InlineOption { value: string; label: string; }

interface Base {
  value: string;
  onSave: (next: string) => Promise<void> | void;
  disabled?: boolean;
  placeholder?: string;
  /** How the read-only value renders (e.g. a Chip). Defaults to plain text. */
  display?: (value: string) => React.ReactNode;
  sx?: object;
}
type Props = Base & (
  | { type?: 'text' | 'number'; options?: undefined }
  | { type: 'select'; options: InlineOption[] }
);

export default function InlineEdit(props: Props) {
  const { value, onSave, disabled, placeholder, display, sx } = props;
  const isSelect = props.type === 'select';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [hover, setHover] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => { if (editing && ref.current) { ref.current.focus(); ref.current.select?.(); } }, [editing]);

  const commit = async () => {
    if (saving) return;
    if (draft === value) { setEditing(false); return; }
    setSaving(true);
    try { await onSave(draft); setEditing(false); }
    catch { setDraft(value); } // revert on failure (onSave should toast the error)
    finally { setSaving(false); }
  };
  const cancel = () => { setDraft(value); setEditing(false); };

  if (disabled) {
    return <Box component="span" sx={sx}>{display ? display(value) : (value || placeholder || '—')}</Box>;
  }

  if (!editing) {
    return (
      <Box component="span" onClick={(e) => { e.stopPropagation(); setEditing(true); }}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, cursor: 'pointer', borderRadius: 1, px: 0.5,
          '&:hover': { bgcolor: 'action.hover' }, ...sx }}>
        {display ? display(value) : (value || <Box component="span" sx={{ color: 'text.disabled' }}>{placeholder || '—'}</Box>)}
        <Tooltip title="Click to edit"><EditRoundedIcon sx={{ fontSize: 13, opacity: hover ? 0.5 : 0, transition: 'opacity .12s' }} /></Tooltip>
      </Box>
    );
  }

  const saveValue = async (v: string) => {
    if (v === value) { setEditing(false); return; }
    setSaving(true);
    try { await onSave(v); setEditing(false); } catch { setDraft(value); } finally { setSaving(false); }
  };

  const common = {
    inputRef: ref,
    size: 'small' as const,
    value: draft,
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    },
    sx: { minWidth: 120, ...sx },
    InputProps: saving ? { endAdornment: <CircularProgress size={14} /> } : undefined,
  };

  if (isSelect) {
    return (
      <TextField {...common} select disabled={saving}
        onChange={(e) => { setDraft(e.target.value); saveValue(e.target.value); }}>
        {props.options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
      </TextField>
    );
  }

  return (
    <TextField {...common} type={props.type === 'number' ? 'number' : 'text'} disabled={saving}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} placeholder={placeholder} />
  );
}
