import { useCallback, useEffect, useState } from 'react';
import {
  Alert, AlertTitle, Box, Button, Chip, Collapse, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Paper, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import GavelRoundedIcon from '@mui/icons-material/GavelRounded';
import ArchiveRoundedIcon from '@mui/icons-material/ArchiveRounded';
import UnarchiveRoundedIcon from '@mui/icons-material/UnarchiveRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import { api, errMsg } from '../api/client';
import Attachments from './Attachments';
import { TableSkeleton } from './Skeletons';
import { confirmAction } from './confirm';

/**
 * The standard terms that go on a promotion (owner, 2026-10-30: "ต่อ terms-templates เลย").
 *
 * `defaultTerms()` has chosen the terms for every promotion ever created: the template marked
 * default, or — failing that — `STANDARD_PROMOTION_TERMS`, five lines compiled into the
 * application. Three endpoints existed to manage those templates and **no screen had ever called
 * one**, so the fallback has been the answer every single time, and changing the company's standard
 * terms meant a code change and a deploy.
 *
 * Second of the unreachable-endpoint list to be wired up (swept 2026-10-26).
 *
 * ## What the section has to be honest about
 *
 * "These are the company's standard terms" and "nobody has ever set any, so you are reading the
 * ones compiled into the application" look identical on a page that only prints the text. The
 * server now says which, and the banner says it in words before showing the text.
 *
 * Archiving is reversible: `isActive: false` is the only retire there is, and the list used to
 * filter those out — so an archived template vanished from the one screen that could reach it, for
 * good. It is asked for with `includeArchived` here.
 */

interface TermsTemplate {
  id: string;
  name: string;
  body: string;
  isDefault: boolean;
  isActive: boolean;
  updatedAt: string;
}
interface InForce { body: string; source: 'template' | 'standard'; name?: string }

const EMPTY = { name: '', body: '', isDefault: false };

export default function PromotionTermsTemplates({ admin }: { admin: boolean }) {
  const [rows, setRows] = useState<TermsTemplate[] | null>(null);
  const [inForce, setInForce] = useState<InForce | null>(null);
  const [err, setErr] = useState('');
  const [showText, setShowText] = useState(false);
  const [editing, setEditing] = useState<TermsTemplate | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    // archived ones included: this is the screen that has to be able to bring one back
    api.get<TermsTemplate[]>('/agency-promotions/terms-templates', { params: { includeArchived: 'true' } })
      .then((r) => { setRows(r.data); setErr(''); })
      .catch((e) => { setRows([]); setErr(errMsg(e)); });
    api.get<InForce>('/agency-promotions/meta/default-terms')
      .then((r) => setInForce(r.data))
      .catch(() => setInForce(null));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    if (!form.name.trim() || !form.body.trim()) return;
    setSaving(true);
    try {
      const body = { name: form.name.trim(), body: form.body, isDefault: form.isDefault, isActive: editing?.isActive ?? true };
      if (editing) await api.put(`/agency-promotions/terms-templates/${editing.id}`, body);
      else await api.post('/agency-promotions/terms-templates', body);
      setEditing(null); setForm(EMPTY); load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  /** Default, archive and restore all go through the same save — one write path, not three. */
  const patch = async (row: TermsTemplate, change: Partial<TermsTemplate>, confirmText?: string) => {
    if (confirmText && !(await confirmAction({ title: confirmText }))) return;
    try {
      await api.put(`/agency-promotions/terms-templates/${row.id}`, {
        name: row.name, body: row.body,
        isDefault: change.isDefault ?? row.isDefault,
        isActive: change.isActive ?? row.isActive,
      });
      load();
    } catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2, mt: 3, borderRadius: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <GavelRoundedIcon color="primary" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" fontWeight={800}>Standard Terms</Typography>
          <Typography variant="body2" color="text.secondary">
            The terms a new promotion starts with, unless whoever creates it writes their own
          </Typography>
        </Box>
        {admin && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm(EMPTY); setEditing({ id: '', name: '', body: '', isDefault: false, isActive: true, updatedAt: '' }); }}>
            New Terms
          </Button>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mt: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {inForce && (
        <Alert severity={inForce.source === 'template' ? 'success' : 'info'} sx={{ mt: 2 }}>
          <AlertTitle sx={{ mb: 0 }}>
            {inForce.source === 'template'
              ? `In force now: “${inForce.name}”`
              : 'In force now: the terms built into the application'}
          </AlertTitle>
          {inForce.source === 'template'
            ? 'Every new promotion starts with this text.'
            : 'No template is marked as the default, so promotions fall back to the five standard lines compiled into Agency Care. Mark one as the default to change that.'}
          <Button size="small" sx={{ ml: 1 }} onClick={() => setShowText((v) => !v)}>
            {showText ? 'Hide the text' : 'Show the text'}
          </Button>
          <Collapse in={showText}>
            <Box sx={{ mt: 1, p: 1.5, bgcolor: 'action.hover', borderRadius: 1, whiteSpace: 'pre-wrap', fontSize: 13 }}>
              {inForce.body}
            </Box>
          </Collapse>
        </Alert>
      )}

      {rows === null ? (
        <Table size="small"><TableBody><TableSkeleton rows={3} cols={4} /></TableBody></Table>
      ) : rows.length === 0 ? (
        <Typography variant="body2" color="text.disabled" sx={{ mt: 2 }}>
          No terms templates yet — promotions use the text built into the application.
        </Typography>
      ) : (
        <Table size="small" sx={{ mt: 1 }}>
          <TableHead>
            <TableRow>
              <TableCell>Name</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>First line</TableCell>
              <TableCell align="right" />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} hover sx={{ opacity: r.isActive ? 1 : 0.55 }}>
                <TableCell>{r.name}</TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5}>
                    {r.isDefault && <Chip size="small" color="success" label="Default" />}
                    {!r.isActive && <Chip size="small" variant="outlined" label="Archived" />}
                    {r.isActive && !r.isDefault && <Chip size="small" variant="outlined" label="Available" />}
                  </Stack>
                </TableCell>
                <TableCell sx={{ maxWidth: 360 }}>
                  <Typography variant="body2" noWrap title={r.body}>{r.body.split('\n')[0]}</Typography>
                </TableCell>
                <TableCell align="right">
                  {admin && (
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      {r.isActive && !r.isDefault && (
                        <Tooltip title="Make this the terms every new promotion starts with">
                          <Button size="small" startIcon={<StarRoundedIcon />}
                            onClick={() => patch(r, { isDefault: true })}>Default</Button>
                        </Tooltip>
                      )}
                      <Tooltip title="Edit">
                        <Button size="small" startIcon={<EditIcon />}
                          onClick={() => { setEditing(r); setForm({ name: r.name, body: r.body, isDefault: r.isDefault }); }}>Edit</Button>
                      </Tooltip>
                      {r.isActive ? (
                        <Tooltip title={r.isDefault ? 'Pick another default first' : 'Retire it — promotions stop offering it, and it can be brought back'}>
                          <span>
                            <Button size="small" disabled={r.isDefault} startIcon={<ArchiveRoundedIcon />}
                              onClick={() => patch(r, { isActive: false }, `Archive “${r.name}”?`)}>Archive</Button>
                          </span>
                        </Tooltip>
                      ) : (
                        <Button size="small" startIcon={<UnarchiveRoundedIcon />}
                          onClick={() => patch(r, { isActive: true })}>Restore</Button>
                      )}
                    </Stack>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="md" fullWidth>
        <DialogTitle>{editing?.id ? 'Edit terms' : 'New terms'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Name" value={form.name} fullWidth
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              helperText="What this set is called in the list — not printed on the promotion" />
            <TextField label="Terms" value={form.body} fullWidth multiline minRows={8}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              helperText="Printed on the promotion exactly as written, line by line" />
            <FormControlLabel
              control={<Switch checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />}
              label="Use these for every new promotion"
            />
            {/* Files on a set of terms (owner, 2026-11-17) — the SHARED attachments, the same ones
                the offers template next to this already uses. A set has to exist before a file can
                hang off it, so this appears once it is saved; saying so beats an Attach button
                that fails. Never printed on a promotion: the terms are what gets printed. */}
            {editing?.id ? (
              <Attachments entity="promotion_terms_template" id={editing.id} label="Photos and files" dense />
            ) : (
              <Typography variant="caption" color="text.disabled">
                Save the terms first, then reopen them to attach photos and files.
              </Typography>
            )}
            {form.isDefault && rows?.some((r) => r.isDefault && r.id !== editing?.id) && (
              <Alert severity="info">
                Only one set can be the default — the one that holds it now will stop being it.
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.name.trim() || !form.body.trim()}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
