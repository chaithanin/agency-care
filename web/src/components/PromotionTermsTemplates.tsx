import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, AlertTitle, Box, Button, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Link, Paper, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import GavelRoundedIcon from '@mui/icons-material/GavelRounded';
import ArchiveRoundedIcon from '@mui/icons-material/ArchiveRounded';
import UnarchiveRoundedIcon from '@mui/icons-material/UnarchiveRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import ClearIcon from '@mui/icons-material/Clear';
import { api, errMsg } from '../api/client';
import Attachments from './Attachments';
import PendingAttachments, { uploadPending } from './PendingAttachments';
import StaffName from './StaffName';
import { TableSkeleton } from './Skeletons';
import { confirmAction } from './confirm';
import { useAuth } from '../auth/AuthContext';
import { effectiveRole } from '../auth/roleAccess';
import { isApprover } from '../utils/promotionDoc';
import { formatDate, formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import {
  CONDITION_MARK, termsCondition, termsInRange, validityError, validityLabel,
} from '../utils/termsValidity';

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
 *
 * ## The list (owner's feedback, 15 Dec 2026, #17)
 *
 * Each set shows its files (the shared Files panel, with who uploaded each and their photo), who
 * received it - everyone who opened it, and when, recorded by the server when it is opened - its
 * valid-from and valid-to, and a condition mark from those dates. The list can be searched by a
 * from–to range. The dates never change which set a new promotion starts with on their own: the
 * banner says when the default is outside them.
 */

interface TermsTemplate {
  id: string;
  name: string;
  body: string;
  isDefault: boolean;
  isActive: boolean;
  updatedAt: string;
  validFrom?: string | null;
  validTo?: string | null;
  /** How many people opened it - counted by the server for staff; an agency login does not get it. */
  readCount?: number;
}
interface InForce {
  body: string; source: 'template' | 'standard'; name?: string;
  validFrom?: string | null; validTo?: string | null; outOfDate?: boolean;
}
interface TermsRead {
  userId: string; userName?: string | null; role?: string | null; external: boolean;
  firstReadAt: string; lastReadAt: string; readCount: number;
}

const EMPTY = { name: '', body: '', isDefault: false, validFrom: '', validTo: '' };
const LONG: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const dayText = (d: string) => formatDate(d, LONG);

export default function PromotionTermsTemplates({ admin }: { admin: boolean }) {
  const { user } = useAuth();
  // The shared Files panel opens a promotion master's files to management (attachments.rules.ts).
  const seesFiles = isApprover(effectiveRole(user));
  const today = businessToday();

  const [rows, setRows] = useState<TermsTemplate[] | null>(null);
  const [inForce, setInForce] = useState<InForce | null>(null);
  const [err, setErr] = useState('');
  const [showText, setShowText] = useState(false);
  const [editing, setEditing] = useState<TermsTemplate | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  // Files picked on a NEW set, sent once it is saved - as on a new promotion (2026-12-15).
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  // The from–to search over the valid dates.
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [viewing, setViewing] = useState<TermsTemplate | null>(null);
  const [viewErr, setViewErr] = useState('');
  const [readsFor, setReadsFor] = useState<TermsTemplate | null>(null);
  // Bumped when the edit dialog closes, so each row's Files panel reads again what was added there.
  const [filesVersion, setFilesVersion] = useState(0);
  const closeEdit = () => { setEditing(null); setFilesVersion((v) => v + 1); };
  const [reads, setReads] = useState<TermsRead[] | null>(null);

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

  const rangeBad = !!rangeFrom && !!rangeTo && rangeTo < rangeFrom;
  const shown = useMemo(
    () => (rows ?? []).filter((r) => rangeBad || termsInRange(r, rangeFrom || undefined, rangeTo || undefined)),
    [rows, rangeFrom, rangeTo, rangeBad],
  );
  const searching = !!(rangeFrom || rangeTo);
  const dateProblem = validityError(form);

  const openNew = () => {
    setForm(EMPTY); setPendingFiles([]);
    setEditing({ id: '', name: '', body: '', isDefault: false, isActive: true, updatedAt: '' });
  };
  const openEdit = (r: TermsTemplate) => {
    setPendingFiles([]); setEditing(r);
    setForm({ name: r.name, body: r.body, isDefault: r.isDefault, validFrom: (r.validFrom ?? '').slice(0, 10), validTo: (r.validTo ?? '').slice(0, 10) });
  };

  const save = async () => {
    if (!form.name.trim() || !form.body.trim() || dateProblem) return;
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(), body: form.body, isDefault: form.isDefault, isActive: editing?.isActive ?? true,
        // sent every time from this form, so emptying one clears it
        validFrom: form.validFrom || null, validTo: form.validTo || null,
      };
      if (editing?.id) await api.put(`/agency-promotions/terms-templates/${editing.id}`, body);
      else {
        const res = await api.post('/agency-promotions/terms-templates', body);
        const created = res.data as TermsTemplate;
        if (pendingFiles.length && created?.id) await uploadPending('promotion_terms_template', created.id, pendingFiles);
      }
      closeEdit(); setForm(EMPTY); setPendingFiles([]); load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  /** Default, archive and restore all go through the same save — one write path, not three. */
  const patch = async (row: TermsTemplate, change: Partial<TermsTemplate>, confirmText?: string) => {
    if (confirmText && !(await confirmAction({ title: confirmText }))) return;
    try {
      // The dates are left out, so the server keeps them as they are.
      await api.put(`/agency-promotions/terms-templates/${row.id}`, {
        name: row.name, body: row.body,
        isDefault: change.isDefault ?? row.isDefault,
        isActive: change.isActive ?? row.isActive,
      });
      load();
    } catch (e) { setErr(errMsg(e)); }
  };

  /** Opening a set to read it is what the server records as "received" (owner, 2026-12-15). */
  const view = async (r: TermsTemplate) => {
    setViewing(r); setViewErr('');
    try {
      const { data } = await api.get<TermsTemplate>(`/agency-promotions/terms-templates/${r.id}`);
      setViewing(data);
      load(); // the Received count now includes this opening
    } catch (e) { setViewErr(errMsg(e)); }
  };

  const openReads = (r: TermsTemplate) => {
    setReadsFor(r); setReads(null);
    api.get<TermsRead[]>(`/agency-promotions/terms-templates/${r.id}/reads`)
      .then((res) => setReads(res.data ?? []))
      .catch((e) => { setReads([]); setErr(errMsg(e)); });
  };

  const mark = (r: TermsTemplate) => CONDITION_MARK[termsCondition(r, today)];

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
          <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>
            New Terms
          </Button>
        )}
      </Stack>

      {err && <Alert severity="error" sx={{ mt: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {inForce && (
        <Alert severity={inForce.source === 'template' ? (inForce.outOfDate ? 'warning' : 'success') : 'info'} sx={{ mt: 2 }}>
          <AlertTitle sx={{ mb: 0 }}>
            {inForce.source === 'template'
              ? `In force now: “${inForce.name}”`
              : 'In force now: the terms built into the application'}
          </AlertTitle>
          {inForce.source === 'template'
            ? 'Every new promotion starts with this text.'
            : 'No template is marked as the default, so promotions fall back to the five standard lines compiled into Agency Care. Mark one as the default to change that.'}
          {inForce.outOfDate && (
            <> Its valid dates ({validityLabel(inForce, dayText)}) do not include today. New promotions
              still start with it until another set is made the default or its dates are changed.</>
          )}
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

      {/* The from–to search: sets whose valid period touches the range. No dates = in every range. */}
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
        <TextField size="small" type="date" label="Valid from" InputLabelProps={{ shrink: true }}
          value={rangeFrom} onChange={(e) => setRangeFrom(e.target.value)} sx={{ width: 170 }} />
        <TextField size="small" type="date" label="Valid to" InputLabelProps={{ shrink: true }}
          value={rangeTo} onChange={(e) => setRangeTo(e.target.value)} sx={{ width: 170 }}
          error={rangeBad} helperText={rangeBad ? 'Before the from date' : undefined} />
        {searching && (
          <>
            <Button size="small" color="inherit" startIcon={<ClearIcon />} onClick={() => { setRangeFrom(''); setRangeTo(''); }}>
              Clear
            </Button>
            {rows && (
              <Typography variant="caption" color="text.secondary">
                {shown.length} of {rows.length} valid in that range
              </Typography>
            )}
          </>
        )}
      </Stack>

      {rows === null ? (
        <Table size="small"><TableBody><TableSkeleton rows={3} cols={7} /></TableBody></Table>
      ) : rows.length === 0 ? (
        <Typography variant="body2" color="text.disabled" sx={{ mt: 2 }}>
          No terms templates yet — promotions use the text built into the application.
        </Typography>
      ) : shown.length === 0 ? (
        <Typography variant="body2" color="text.disabled" sx={{ mt: 2 }}>
          No set of terms is valid in that range.
        </Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{ mt: 1 }}>
          <TableHead>
            <TableRow>
              <TableCell>Name</TableCell>
              <TableCell>Condition</TableCell>
              <TableCell>Valid</TableCell>
              <TableCell>Files</TableCell>
              <TableCell>Received</TableCell>
              <TableCell>First line</TableCell>
              <TableCell align="right" />
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.id} hover sx={{ opacity: r.isActive ? 1 : 0.55 }}>
                <TableCell>
                  <Link component="button" type="button" underline="hover" onClick={() => view(r)} sx={{ textAlign: 'left' }}>
                    {r.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                    {r.isDefault && <Chip size="small" color="success" label="Default" />}
                    {!r.isActive && <Chip size="small" variant="outlined" label="Archived" />}
                    {r.isActive && !r.isDefault && <Chip size="small" variant="outlined" label="Available" />}
                    <Chip size="small" variant="outlined" color={mark(r).color} label={mark(r).label} />
                  </Stack>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Typography variant="body2">{validityLabel(r, dayText) || '—'}</Typography>
                </TableCell>
                <TableCell sx={{ minWidth: 220, verticalAlign: 'top' }}>
                  {/* The shared Files panel: each file with who uploaded it and their photo. Added
                      and removed in Edit; here it is to read. */}
                  {seesFiles ? (
                    <Attachments key={`${r.id}-${filesVersion}`} entity="promotion_terms_template" id={r.id} label="Files" dense readOnly />
                  ) : (
                    <Typography variant="body2" color="text.disabled">—</Typography>
                  )}
                </TableCell>
                <TableCell>
                  {admin ? (
                    <Tooltip title="Who opened it, and when">
                      <Button size="small" onClick={() => openReads(r)}>
                        {r.readCount ?? 0} {(r.readCount ?? 0) === 1 ? 'person' : 'people'}
                      </Button>
                    </Tooltip>
                  ) : (
                    <Typography variant="body2">{r.readCount ?? '—'}</Typography>
                  )}
                </TableCell>
                <TableCell sx={{ maxWidth: 320 }}>
                  <Typography variant="body2" noWrap title={r.body}>{r.body.split('\n')[0]}</Typography>
                </TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    <Tooltip title="Read the whole text">
                      <Button size="small" startIcon={<VisibilityRoundedIcon />} onClick={() => view(r)}>View</Button>
                    </Tooltip>
                    {admin && (
                      <>
                      {r.isActive && !r.isDefault && (
                        <Tooltip title="Make this the terms every new promotion starts with">
                          <Button size="small" startIcon={<StarRoundedIcon />}
                            onClick={() => patch(r, { isDefault: true })}>Default</Button>
                        </Tooltip>
                      )}
                      <Tooltip title="Edit">
                        <Button size="small" startIcon={<EditIcon />}
                          onClick={() => openEdit(r)}>Edit</Button>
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
                      </>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </Box>
      )}

      {/* Reading a set: opening it here is what is recorded as received. */}
      <Dialog open={!!viewing} onClose={() => setViewing(null)} maxWidth="md" fullWidth>
        <DialogTitle>{viewing?.name}</DialogTitle>
        <DialogContent>
          {viewErr && <Alert severity="error" sx={{ mb: 1 }}>{viewErr}</Alert>}
          {viewing && (
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Chip size="small" variant="outlined" color={mark(viewing).color} label={mark(viewing).label} />
                <Typography variant="body2" color="text.secondary">
                  {validityLabel(viewing, dayText) || 'No valid dates set'}
                </Typography>
              </Stack>
              <Box sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1, whiteSpace: 'pre-wrap', fontSize: 14 }}>
                {viewing.body}
              </Box>
              {seesFiles && (
                <Attachments entity="promotion_terms_template" id={viewing.id} label="Photos and files" dense readOnly />
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setViewing(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Who received it: everyone who opened it, staff and agency logins, with when. */}
      <Dialog open={!!readsFor} onClose={() => setReadsFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Received “{readsFor?.name}”</DialogTitle>
        <DialogContent>
          {reads === null ? (
            <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>
          ) : reads.length === 0 ? (
            <Typography variant="body2" color="text.disabled">Nobody has opened these terms yet.</Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Person</TableCell>
                  <TableCell>First opened</TableCell>
                  <TableCell>Last opened</TableCell>
                  <TableCell align="right">Times</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {reads.map((x) => (
                  <TableRow key={x.userId}>
                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <StaffName name={x.userName ?? 'Unknown'} userId={x.userId} inline size={22} />
                        {x.external && <Chip size="small" variant="outlined" label="Agency login" />}
                      </Stack>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(x.firstReadAt)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(x.lastReadAt)}</TableCell>
                    <TableCell align="right">{x.readCount}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReadsFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!editing} onClose={closeEdit} maxWidth="md" fullWidth>
        <DialogTitle>{editing?.id ? 'Edit terms' : 'New terms'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Name" value={form.name} fullWidth
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              helperText="What this set is called in the list — not printed on the promotion" />
            <TextField label="Terms" value={form.body} fullWidth multiline minRows={8}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              helperText="Printed on the promotion exactly as written, line by line" />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Valid from" type="date" size="small" InputLabelProps={{ shrink: true }} sx={{ flex: 1 }}
                value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
                helperText="Leave empty when it applies from now on" />
              <TextField label="Valid to" type="date" size="small" InputLabelProps={{ shrink: true }} sx={{ flex: 1 }}
                value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })}
                error={!!dateProblem} helperText={dateProblem || 'Leave empty when it has no end date'} />
            </Stack>
            <FormControlLabel
              control={<Switch checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />}
              label="Use these for every new promotion"
            />
            {/* Files on a set of terms (owner, 2026-11-17) — the SHARED attachments, the same ones
                the offers template next to this already uses. Never printed on a promotion: the
                terms are what gets printed. On a new set they wait here and are sent once it is
                saved (2026-12-15), as on a new promotion. */}
            {editing?.id ? (
              <Attachments entity="promotion_terms_template" id={editing.id} label="Photos and files" dense />
            ) : (
              <PendingAttachments files={pendingFiles} onChange={setPendingFiles} label="Photos and files" />
            )}
            {form.isDefault && rows?.some((r) => r.isDefault && r.id !== editing?.id) && (
              <Alert severity="info">
                Only one set can be the default — the one that holds it now will stop being it.
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeEdit}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.name.trim() || !form.body.trim() || !!dateProblem}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
