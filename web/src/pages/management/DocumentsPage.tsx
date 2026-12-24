import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton,
  Link, MenuItem, Paper, Stack, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MgmtNav from './MgmtNav';
import { BIG, DOCUMENT_CATEGORIES, canManageRecords, categoryLabel } from './mgmt';
import { usePageState } from '../../hooks/usePageState';
import { useMgmtSearch } from './MgmtSearchBar';
import { type EmpOption, useEmployeeOptions } from './MeetingFormDialog';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import StaffGroupPicker from '../../components/StaffGroupPicker';
import Attachments from '../../components/Attachments';
import PendingAttachments, { uploadPending } from '../../components/PendingAttachments';
import { toast } from '../../components/toast';
import { confirmAction } from '../../components/confirm';
import { openAttachment } from '../../utils/openAttachment';

/**
 * Company Documents (owner, 2026-11-30): Training, SOP, Target, Meeting minutes, Job description, Promotion, Others.
 *
 * Every signed-in staff member reads and downloads. Adding, editing and deleting is for management
 * (manager / admin / super_admin, or the Agency Support Manager / Businessman position) - the
 * server decides (api/src/common/mgmt-records-access.ts); `canManageRecords` only hides buttons the
 * server would refuse. Files are the shared attachments (entity `company_document`).
 *
 * Tagging (2026-12-10): the author tags people, or whole groups, and can make the document "Must
 * acknowledge". Each person tagged is told; a person asked sees Acknowledge on the document and
 * "Waiting for me" above the list; the author and management see who has acknowledged and when
 * (api/src/company-documents/document-tags.rules.ts).
 */

interface DocFile { id: string; name: string; size: number; contentType?: string | null; uploadedById?: string | null; uploadedByName?: string | null; createdAt: string }
interface TaggedPerson { employeeId: string; name: string | null; hasLogin: boolean; taggedAt: string; acknowledgedAt: string | null }
interface Doc {
  id: string; title: string; category: string; description: string | null;
  uploadedById: string | null; uploadedByName: string | null; uploadedAt: string; updatedAt: string;
  files: DocFile[];
  requireAck: boolean;
  /** Everybody tagged now, and how many of them have acknowledged. */
  ack: { tagged: number; acknowledged: number };
  /** The viewer: tagged on it, and asked and not answered yet (`waiting`). */
  me: { tagged: boolean; acknowledgedAt: string | null; waiting: boolean };
  /** Who, and when each acknowledged: the author and management only, null for everybody else. */
  people: TaggedPerson[] | null;
}
interface ListResult { rows: Doc[]; capped: boolean; cap: number; waitingForMe: number }

const prettySize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });
/** The day and the time in Bangkok: when somebody acknowledged. */
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });

export default function DocumentsPage() {
  const { user } = useAuth();
  const canManage = canManageRecords(user);
  const [category, setCategory] = usePageState('mgmtDocs.category', '', { url: 'category' });
  // the box and the dates above the page; `open` is a document found on Home; `waiting=me` - the
  // reminder's link - the documents waiting for my acknowledgement
  const { sp, search, on, set } = useMgmtSearch();
  const { q, from, to } = search;
  const opened = sp.get('open') ?? '';
  const waitingOnly = sp.get('waiting') === 'me';
  const [data, setData] = useState<ListResult | null>(null);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<Doc | 'new' | null>(null);
  const [shown, setShown] = usePageState<Set<string>>('mgmtDocs.shown', () => new Set());
  const [acking, setAcking] = useState('');

  // A slow answer to an earlier word must not replace the answer to the last one.
  const load = useCallback(() => {
    let live = true;
    setLoadError('');
    api.get<ListResult>('/company-documents', { params: { category: category || undefined, search: q || undefined, from: from || undefined, to: to || undefined, waiting: waitingOnly ? 'me' : undefined } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) { setData({ rows: [], capped: false, cap: 0, waitingForMe: 0 }); setLoadError(errMsg(e)); } });
    return () => { live = false; };
  }, [category, q, from, to, waitingOnly]);
  useEffect(() => load(), [load]);
  const ready = !!data;
  useEffect(() => {
    if (ready && opened) document.getElementById(`document-${opened}`)?.scrollIntoView({ block: 'center' });
  }, [ready, opened]);

  const groups = useMemo(() => {
    const rows = data?.rows ?? [];
    return DOCUMENT_CATEGORIES
      .map((c) => ({ ...c, docs: rows.filter((d) => d.category === c.key) }))
      .filter((g) => g.docs.length > 0);
  }, [data]);

  const remove = async (d: Doc) => {
    const ok = await confirmAction({
      title: `Delete "${d.title}"?`,
      message: 'It will be removed from the list for everyone. The deletion is recorded with your name.',
      confirmLabel: 'Delete', destructive: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/company-documents/${d.id}`);
      toast.success('Document deleted');
      load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const acknowledge = async (d: Doc) => {
    setAcking(d.id);
    try {
      await api.post(`/company-documents/${d.id}/acknowledge`);
      toast.success(`Acknowledged: ${d.title}`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setAcking(''); }
  };
  const toggleShown = (id: string) => setShown((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2} flexWrap="wrap" sx={{ mb: 2 }}>
        <Typography component="h1" sx={{ fontSize: BIG.title, fontWeight: 800 }}>Documents</Typography>
        {canManage && (
          <Button variant="contained" sx={{ ...bigBtn, px: 3 }} onClick={() => setEditing('new')}>Add document</Button>
        )}
      </Stack>
      <MgmtNav />

      {(waitingOnly || (data?.waitingForMe ?? 0) > 0) && (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ mb: 1.5, flexWrap: 'wrap' }}>
          <Chip
            clickable color="warning" variant={waitingOnly ? 'filled' : 'outlined'} aria-pressed={waitingOnly}
            label={`Waiting for my acknowledgement (${data?.waitingForMe ?? 0})`}
            onClick={() => set({ waiting: waitingOnly ? null : 'me' })}
            sx={{ fontSize: 16, fontWeight: 700, height: 40, px: 1 }}
          />
          {waitingOnly && <Typography sx={{ fontSize: 15 }} color="text.secondary">Showing only these. Press it again to see every document.</Typography>}
        </Stack>
      )}

      <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 3, flexWrap: 'wrap' }} role="group" aria-label="Category">
        {[{ key: '', label: 'All', color: '#374151' }, ...DOCUMENT_CATEGORIES].map((c) => (
          <Chip
            key={c.key || 'all'} label={c.label} clickable
            onClick={() => setCategory(c.key)}
            variant={category === c.key ? 'filled' : 'outlined'}
            aria-pressed={category === c.key}
            sx={{
              fontSize: 16, fontWeight: 700, height: 40, px: 1,
              ...(category === c.key ? { bgcolor: c.color, color: '#fff', '&:hover': { bgcolor: c.color } } : { borderColor: c.color, color: c.color }),
            }}
          />
        ))}
      </Stack>

      {loadError ? <LoadError what="the documents" error={loadError} onRetry={load} />
        : !data ? <ListSkeleton rows={5} />
        : data.rows.length === 0 ? (
          <Paper>
            <EmptyState
              icon={<FolderOpenRoundedIcon />}
              title={waitingOnly ? 'Nothing is waiting for you' : on || category ? 'No documents match' : 'No documents yet'}
              message={waitingOnly
                ? 'You have acknowledged every document you were asked to.'
                : on || category
                  ? 'Try another word, other days or another category.'
                  : canManage ? 'Add the first training file, SOP or target sheet.' : 'Documents shared by management will appear here.'}
              onCreate={canManage && !on && !category && !waitingOnly ? () => setEditing('new') : undefined}
              createLabel="Add document"
            />
          </Paper>
        ) : (
          <Stack spacing={3}>
            {data.capped && (
              <Typography color="warning.main" sx={{ fontSize: 16 }}>
                Showing the newest {data.cap} documents. Search or pick a category to find older ones.
              </Typography>
            )}
            {groups.map((g) => (
              <Box key={g.key} component="section" aria-label={g.label}>
                <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1, color: g.color }}>
                  {g.label} ({g.docs.length})
                </Typography>
                <Stack spacing={1.5}>
                  {g.docs.map((d) => (
                    <Paper key={d.id} id={`document-${d.id}`} sx={{ p: 2.5, borderRadius: 2, borderLeft: `8px solid ${g.color}`, ...(d.id === opened ? { outline: '3px solid', outlineColor: 'primary.main' } : {}) }}>
                      <Stack direction="row" alignItems="flex-start" spacing={1}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontSize: 20, fontWeight: 800 }}>{d.title}</Typography>
                          {d.ack.tagged > 0 && (
                            <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 0.75, flexWrap: 'wrap' }}>
                              {d.requireAck ? (
                                <Chip size="small" variant={d.ack.acknowledged === d.ack.tagged ? 'filled' : 'outlined'}
                                  color={d.ack.acknowledged === d.ack.tagged ? 'success' : 'warning'}
                                  label={`${d.ack.acknowledged} of ${d.ack.tagged} acknowledged`} sx={{ fontWeight: 700, fontSize: 14 }} />
                              ) : (
                                <Chip size="small" variant="outlined" label={`${d.ack.tagged} ${d.ack.tagged === 1 ? 'person' : 'people'} tagged`} sx={{ fontWeight: 700, fontSize: 14 }} />
                              )}
                            </Stack>
                          )}
                          {d.description && (
                            <Typography sx={{ fontSize: 17, whiteSpace: 'pre-wrap', mt: 0.5 }} color="text.secondary">{d.description}</Typography>
                          )}
                        </Box>
                        {canManage && (
                          <Stack direction="row">
                            <Tooltip title="Edit">
                              <IconButton aria-label={`Edit ${d.title}`} onClick={() => setEditing(d)}><EditRoundedIcon /></IconButton>
                            </Tooltip>
                            <Tooltip title="Delete">
                              <IconButton aria-label={`Delete ${d.title}`} color="error" onClick={() => remove(d)}><DeleteOutlineRoundedIcon /></IconButton>
                            </Tooltip>
                          </Stack>
                        )}
                      </Stack>

                      <Stack spacing={0.5} sx={{ mt: 1.5 }}>
                        {d.files.length === 0 ? (
                          <Typography sx={{ fontSize: 16 }} color="text.disabled">No files attached</Typography>
                        ) : d.files.map((f) => (
                          <Stack key={f.id} direction="row" spacing={1} alignItems="center">
                            <InsertDriveFileOutlinedIcon fontSize="small" color="action" />
                            <Link component="button" type="button" underline="hover" onClick={() => openAttachment(f)}
                              sx={{ fontSize: 17, textAlign: 'left', wordBreak: 'break-all' }}>
                              {f.name}
                            </Link>
                            <Typography variant="caption" color="text.disabled">{prettySize(f.size)}</Typography>
                          </Stack>
                        ))}
                      </Stack>

                      <Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ mt: 1.5, flexWrap: 'wrap' }}>
                        <Typography sx={{ fontSize: 15 }} color="text.secondary">Uploaded by</Typography>
                        {d.uploadedByName
                          ? <StaffName name={d.uploadedByName} userId={d.uploadedById} inline size={32} />
                          : <Typography sx={{ fontSize: 15 }} color="text.secondary">—</Typography>}
                        <Typography sx={{ fontSize: 15 }} color="text.secondary">on {shortDate(d.uploadedAt)}</Typography>
                      </Stack>

                      {/* the viewer's own part: asked, answered, or only told */}
                      {d.me.waiting ? (
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}
                          sx={{ mt: 1.5, p: 1.5, borderRadius: 1.5, border: 2, borderColor: 'warning.main', bgcolor: 'action.hover' }}>
                          <Typography sx={{ fontSize: 17, fontWeight: 700, flex: 1 }}>
                            Waiting for your acknowledgement. Please read the document and its files, then press Acknowledge.
                          </Typography>
                          <Button variant="contained" color="warning" startIcon={<TaskAltRoundedIcon />} disabled={acking === d.id}
                            onClick={() => acknowledge(d)} sx={{ ...bigBtn, px: 3, flexShrink: 0 }}>
                            {acking === d.id ? 'Saving…' : 'Acknowledge'}
                          </Button>
                        </Stack>
                      ) : d.me.acknowledgedAt ? (
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
                          <TaskAltRoundedIcon color="success" />
                          <Typography sx={{ fontSize: 16, fontWeight: 700 }} color="success.main">You acknowledged this on {dateTime(d.me.acknowledgedAt)}</Typography>
                        </Stack>
                      ) : d.me.tagged ? (
                        <Typography sx={{ fontSize: 16, mt: 1.5 }} color="text.secondary">You are tagged on this document.</Typography>
                      ) : null}

                      {/* who has acknowledged: the author and management (the server sends the names to them only) */}
                      {d.people && d.people.length > 0 && (
                        <Box sx={{ mt: 1.5 }}>
                          <Button size="small" onClick={() => toggleShown(d.id)} aria-expanded={shown.has(d.id)} sx={{ textTransform: 'none', fontSize: 15, fontWeight: 700, px: 0 }}>
                            {shown.has(d.id) ? 'Hide' : 'Show'} {d.requireAck ? 'who has acknowledged' : 'who is tagged'}
                          </Button>
                          {shown.has(d.id) && (
                            <Stack spacing={0.75} sx={{ mt: 0.5 }}>
                              {[...d.people].sort((a, b) => Number(!!a.acknowledgedAt) - Number(!!b.acknowledgedAt)).map((p) => (
                                <Stack key={p.employeeId} direction="row" spacing={1} useFlexGap alignItems="center" sx={{ flexWrap: 'wrap' }}>
                                  <StaffName name={p.name ?? 'Former staff member'} employeeId={p.employeeId} inline size={28} />
                                  {d.requireAck && (p.acknowledgedAt ? (
                                    <Chip size="small" color="success" label={`Acknowledged ${dateTime(p.acknowledgedAt)}`} sx={{ fontWeight: 700 }} />
                                  ) : (
                                    <Chip size="small" color="warning" variant="outlined" label={p.hasLogin ? 'Not yet' : 'Not yet - has no login to acknowledge with'} sx={{ fontWeight: 700 }} />
                                  ))}
                                </Stack>
                              ))}
                            </Stack>
                          )}
                        </Box>
                      )}
                    </Paper>
                  ))}
                </Stack>
              </Box>
            ))}
          </Stack>
        )}

      {editing && (
        <DocumentDialog
          doc={editing === 'new' ? null : editing}
          defaultCategory={category}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
          onFilesChanged={load}
        />
      )}
    </Box>
  );
}

function DocumentDialog({ doc, defaultCategory, onClose, onSaved, onFilesChanged }: {
  doc: Doc | null;
  defaultCategory: string;
  onClose: () => void;
  onSaved: () => void;
  onFilesChanged: () => void;
}) {
  const [title, setTitle] = useState(doc?.title ?? '');
  const [category, setCategory] = useState(doc?.category ?? defaultCategory ?? '');
  const [description, setDescription] = useState(doc?.description ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  // The tags are only sent when this dialog knows them: a document's names come to the author and
  // management only, and sending an empty list for one whose names were not sent would untag all.
  const knowsTags = !doc || doc.people !== null;
  const [tagIds, setTagIds] = useState<string[]>(doc?.people?.map((p) => p.employeeId) ?? []);
  // a new document asks to be acknowledged unless switched off: "tagged people ... must acknowledge"
  const [requireAck, setRequireAck] = useState(doc ? doc.requireAck : true);
  const { options: employees, error: employeesError } = useEmployeeOptions(knowsTags);
  // somebody tagged who has since left is not in the roster, and must not drop off by being unnamed
  const roster: EmpOption[] = useMemo(() => [
    ...employees,
    ...(doc?.people ?? []).filter((p) => !employees.some((e) => e.id === p.employeeId)).map((p) => ({ id: p.employeeId, name: p.name ?? 'Former staff member' })),
  ], [employees, doc]);
  const chosen = roster.filter((e) => tagIds.includes(e.id));

  const save = async () => {
    if (!title.trim()) { toast.error('Please enter a title'); return; }
    if (!category) { toast.error('Please choose a category'); return; }
    setBusy(true);
    const tags = knowsTags ? { tagIds, requireAck } : {};
    try {
      if (doc) {
        await api.patch(`/company-documents/${doc.id}`, { title, category, description, ...tags });
        toast.success('Document saved');
      } else {
        const { data } = await api.post<Doc>('/company-documents', { title, category, description, ...tags });
        // The document exists now, so its files have an id to hang off. A file that fails is
        // named, and can be attached again from Edit.
        if (files.length) await uploadPending('company_document', data.id, files);
        else toast.success(data.ack?.tagged ? `Document added · ${data.ack.tagged} ${data.ack.tagged === 1 ? 'person' : 'people'} tagged` : 'Document added');
      }
      onSaved();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontSize: BIG.sub, fontWeight: 800 }}>{doc ? 'Edit document' : 'Add document'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus
            inputProps={{ maxLength: 200 }} />
          <TextField select label="Category" value={category} onChange={(e) => setCategory(e.target.value)} required>
            {DOCUMENT_CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
          </TextField>
          <TextField label="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)}
            multiline minRows={3} inputProps={{ maxLength: 5000 }} />
          {doc ? (
            // An existing document: files are added and removed straight away, through the shared control.
            <Attachments entity="company_document" id={doc.id} label="Files" onChanged={onFilesChanged} />
          ) : (
            <PendingAttachments files={files} onChange={setFiles} label="Files" />
          )}
          {doc && (
            <Typography variant="caption" color="text.secondary">
              Category: {categoryLabel(doc.category)} · files are saved as soon as they are attached.
            </Typography>
          )}
          {knowsTags && (
            <>
              <Autocomplete
                multiple
                limitTags={12}
                options={roster}
                value={chosen}
                onChange={(_, list) => setTagIds(list.map((e) => e.id))}
                getOptionLabel={(e) => (e.code ? `${e.name} (${e.code})` : e.name)}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                filterSelectedOptions
                renderInput={(params) => (
                  <TextField {...params} label="Tag people" placeholder="Add a person"
                    error={!!employeesError}
                    helperText={employeesError
                      ? `The staff list could not be loaded: ${employeesError}`
                      : `${tagIds.length ? `${tagIds.length} tagged. ` : ''}Each person tagged gets a notification when you save.`} />
                )}
              />
              {/* the whole sales team, management or a department in one pick, as on a meeting */}
              <StaffGroupPicker knownIds={roster.map((e) => e.id)} chosenIds={tagIds}
                onAdd={(ids, group) => { setTagIds(ids); toast.success(`${group}: ${ids.length - tagIds.length} added`); }} />
              <Box>
                <FormControlLabel
                  control={<Switch checked={requireAck} onChange={(e) => setRequireAck(e.target.checked)} />}
                  label={<Typography sx={{ fontSize: 17, fontWeight: 700 }}>Must acknowledge</Typography>}
                />
                <Typography variant="body2" color="text.secondary">
                  {requireAck
                    ? 'The people tagged are asked to read it and press Acknowledge, and reminded after 1, 3 and 7 days until they do. You and management see who has.'
                    : 'The people tagged are told about it. Nobody is asked to acknowledge it.'}
                </Typography>
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontSize: 16 }}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy} sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700 }}>
          {busy ? 'Saving…' : doc ? 'Save' : 'Add document'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
