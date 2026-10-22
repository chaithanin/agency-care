import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel,
  MenuItem, Paper, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField,
  Tooltip, Typography,
} from '@mui/material';
import LabelRoundedIcon from '@mui/icons-material/LabelRounded';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/Edit';
import RefreshIcon from '@mui/icons-material/Refresh';
import { errMsg } from '../api/client';
import { tagsApi, type Tag, type TagOrphan, type TagScope } from '../api/tags';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import TagChip from '../components/TagChip';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';

/**
 * The tag vocabulary leads and deals share.
 *
 * Tags existed on both before this page: `customer_leads.tags` written through a free-text field
 * with no suggestions, and `bookings.labels` with five hard-coded colours. Nothing held the list,
 * so "Walk-in", "walk in" and "WALK IN" were three tags, nobody could choose a colour, and nobody
 * could see what was already in use. This is that list.
 *
 * Two things are deliberate. A rename rewrites the name on every lead and deal that carries it, in
 * one transaction — the records store the name, so changing it here alone would leave two spellings
 * where there was one. And a tag still on records cannot simply be deleted: deactivating it stops
 * it being offered while leaving the chips people chose, and deleting it for real says how many
 * records it will be taken off first.
 */

const SCOPES: { value: TagScope; label: string; help: string }[] = [
  { value: 'both', label: 'Leads and deals', help: 'Offered on both' },
  { value: 'lead', label: 'Leads only', help: 'Offered on leads only' },
  { value: 'deal', label: 'Deals only', help: 'Offered on deals only' },
];

const PRESETS = [
  '#1E88E5', '#00897B', '#1877F2', '#06C755', '#F9A825', '#8E24AA',
  '#D81B60', '#5E35B1', '#7C3AED', '#14B8A6', '#EC4899', '#F59E0B',
  '#3B82F6', '#2E7D32', '#C62828', '#546E7A',
];

type Draft = { id?: string; label: string; color: string; scope: TagScope; isActive: boolean };

const BLANK: Draft = { label: '', color: PRESETS[0], scope: 'both', isActive: true };

export default function TagsPage() {
  const [rows, setRows] = useState<Tag[] | null>(null);
  const [orphans, setOrphans] = useState<TagOrphan[]>([]);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setRows(null);
    setLoadError('');
    Promise.all([tagsApi.list(undefined, true), tagsApi.orphans().catch(() => [])])
      .then(([t, o]) => {
        setRows(t);
        setOrphans(o);
      })
      .catch((e) => {
        setRows([]);
        setLoadError(errMsg(e));
      });
  }, []);

  useEffect(load, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      if (draft.id) {
        await tagsApi.update(draft.id, {
          label: draft.label, color: draft.color, scope: draft.scope, isActive: draft.isActive,
        });
        toast.success(`Saved “${draft.label}”`);
      } else {
        await tagsApi.create({ label: draft.label, color: draft.color, scope: draft.scope });
        toast.success(`Added “${draft.label}”`);
      }
      setDraft(null);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (t: Tag) => {
    try {
      await tagsApi.update(t.id, { isActive: !t.isActive });
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const remove = async (t: Tag) => {
    const used = t.leadCount + t.dealCount;
    const ok = await confirmAction({
      title: `Delete “${t.label}”?`,
      message: used
        ? `It is on ${t.leadCount} lead(s) and ${t.dealCount} deal(s), and deleting it takes it off `
          + 'all of them. To stop offering it without touching those records, switch it off instead.'
        : 'It is on no records, so nothing else changes.',
      confirmLabel: used ? `Delete and remove from ${used}` : 'Delete',
      destructive: true,
    });
    if (!ok) return;
    try {
      await tagsApi.remove(t.id, used > 0);
      toast.success(`Deleted “${t.label}”`);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const adopt = async () => {
    const n = orphans.length;
    const ok = await confirmAction({
      title: `Add ${n} name${n === 1 ? '' : 's'} already in use?`,
      message:
        'These are on leads or deals but are not in the list, so they show grey and are not '
        + 'offered as suggestions. Each becomes an ordinary tag you can rename and colour.',
      confirmLabel: `Yes, add ${n}`,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await tagsApi.adoptOrphans();
      toast.success(`${r.adopted} tag${r.adopted === 1 ? '' : 's'} added`);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const renaming = !!draft?.id && rows?.some((r) => r.id === draft.id && r.label !== draft.label);
  const renameCount = renaming
    ? (rows?.find((r) => r.id === draft?.id)?.leadCount ?? 0) + (rows?.find((r) => r.id === draft?.id)?.dealCount ?? 0)
    : 0;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Tags' }]} />

      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1}>
        <Typography variant="h5" fontWeight={800}>Tags</Typography>
        <Stack direction="row" gap={1}>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setDraft({ ...BLANK })}>
            Add tag
          </Button>
        </Stack>
      </Stack>

      <Typography variant="body2" color="text.secondary" mb={2} maxWidth="68ch">
        One list for the tags on leads and deals. Names ignore capitalisation and extra spaces, so
        “Walk-in” and “walk in” are the same tag and cannot both be added.
      </Typography>

      {orphans.length > 0 && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={<Button size="small" disabled={busy} onClick={adopt}>Add them</Button>}
        >
          <b>{orphans.length} name{orphans.length === 1 ? '' : 's'} already in use are not in this list.</b>
          {' '}
          They show grey and are not suggested: {orphans.slice(0, 6).map((o) => o.label).join(', ')}
          {orphans.length > 6 ? `, and ${orphans.length - 6} more` : ''}.
        </Alert>
      )}

      {loadError && <LoadError what="the tag list" error={loadError} onRetry={load} />}

      {rows === null ? (
        <Paper variant="outlined"><Table size="small"><TableBody>
          <TableSkeleton rows={6} cols={5} />
        </TableBody></Table></Paper>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<LabelRoundedIcon />}
          title="No tags yet"
          message="Add the first one, and it will be offered on every lead and deal."
        />
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Tag</TableCell>
                <TableCell>Offered on</TableCell>
                <TableCell align="right">Leads</TableCell>
                <TableCell align="right">Deals</TableCell>
                <TableCell align="center">Offered</TableCell>
                <TableCell align="right">Edit</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id} hover sx={{ opacity: t.isActive ? 1 : 0.55 }}>
                  <TableCell><TagChip label={t.label} color={t.color} /></TableCell>
                  <TableCell>
                    <Typography variant="body2">{SCOPES.find((s) => s.value === t.scope)?.label ?? t.scope}</Typography>
                  </TableCell>
                  <TableCell align="right">{t.leadCount}</TableCell>
                  <TableCell align="right">{t.dealCount}</TableCell>
                  <TableCell align="center">
                    <Tooltip title={t.isActive ? 'Offered as a suggestion' : 'Hidden from the pickers; chips already on records stay'}>
                      <Switch size="small" checked={t.isActive} onChange={() => toggleActive(t)} />
                    </Tooltip>
                  </TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      startIcon={<EditIcon />}
                      onClick={() => setDraft({ id: t.id, label: t.label, color: t.color, scope: t.scope, isActive: t.isActive })}
                    >
                      Edit
                    </Button>
                    <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} onClick={() => remove(t)}>
                      Delete
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Dialog open={!!draft} onClose={() => setDraft(null)} fullWidth maxWidth="xs">
        <DialogTitle>{draft?.id ? 'Edit tag' : 'Add tag'}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <TextField
              label="Name"
              value={draft?.label ?? ''}
              onChange={(e) => setDraft((d) => (d ? { ...d, label: e.target.value } : d))}
              size="small"
              autoFocus
              fullWidth
              inputProps={{ maxLength: 40 }}
              helperText="Up to 40 characters, no commas"
            />
            <TextField
              label="Offered on"
              select
              value={draft?.scope ?? 'both'}
              onChange={(e) => setDraft((d) => (d ? { ...d, scope: e.target.value as TagScope } : d))}
              size="small"
              fullWidth
            >
              {SCOPES.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
            </TextField>
            <Box>
              <Typography variant="caption" color="text.secondary">Colour</Typography>
              <Stack direction="row" gap={0.75} flexWrap="wrap" mt={0.5}>
                {PRESETS.map((c) => (
                  <Box
                    key={c}
                    role="button"
                    aria-label={`Colour ${c}`}
                    onClick={() => setDraft((d) => (d ? { ...d, color: c } : d))}
                    sx={{
                      width: 26, height: 26, borderRadius: 1, bgcolor: c, cursor: 'pointer',
                      outline: draft?.color === c ? '3px solid' : '1px solid',
                      outlineColor: draft?.color === c ? 'text.primary' : 'divider',
                    }}
                  />
                ))}
              </Stack>
            </Box>
            {draft && (
              <Box>
                <Typography variant="caption" color="text.secondary">Preview</Typography>
                <Box mt={0.5}><TagChip label={draft.label || 'Tag'} color={draft.color} /></Box>
              </Box>
            )}
            {draft?.id && (
              <>
                <Divider />
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={draft.isActive}
                      onChange={(e) => setDraft((d) => (d ? { ...d, isActive: e.target.checked } : d))}
                    />
                  }
                  label="Offer this tag as a suggestion"
                />
              </>
            )}
            {renaming && (
              <Alert severity="warning">
                Renaming also rewrites this tag on {renameCount} record{renameCount === 1 ? '' : 's'},
                so nobody is left with the old spelling.
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDraft(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !draft?.label.trim()} onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
