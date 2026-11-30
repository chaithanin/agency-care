import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputAdornment,
  Link, MenuItem, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MgmtNav from './MgmtNav';
import { BIG, DOCUMENT_CATEGORIES, canManageRecords, categoryLabel } from './mgmt';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import Attachments from '../../components/Attachments';
import PendingAttachments, { uploadPending } from '../../components/PendingAttachments';
import { toast } from '../../components/toast';
import { confirmAction } from '../../components/confirm';

/**
 * Company Documents (owner, 2026-11-30): Training, SOP, Target, Meeting minutes, Job description, Promotion, Others.
 *
 * Every signed-in staff member reads and downloads. Adding, editing and deleting is for management
 * (manager / admin / super_admin, or the Agency Support Manager / Businessman position) - the
 * server decides (api/src/common/mgmt-records-access.ts); `canManageRecords` only hides buttons the
 * server would refuse. Files are the shared attachments (entity `company_document`).
 */

interface DocFile { id: string; name: string; size: number; contentType?: string | null; uploadedById?: string | null; uploadedByName?: string | null; createdAt: string }
interface Doc {
  id: string; title: string; category: string; description: string | null;
  uploadedById: string | null; uploadedByName: string | null; uploadedAt: string; updatedAt: string;
  files: DocFile[];
}
interface ListResult { rows: Doc[]; capped: boolean; cap: number }

const prettySize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

/** Fetched with your token and opened as a blob - the stored file is never a public link. */
async function openFile(f: DocFile) {
  try {
    const r = await api.get(`/attachments/file/${f.id}`, { responseType: 'blob' });
    const url = URL.createObjectURL(r.data as Blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { toast.error(errMsg(e)); }
}

export default function DocumentsPage() {
  const { user } = useAuth();
  const canManage = canManageRecords(user);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<ListResult | null>(null);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<Doc | 'new' | null>(null);

  // Typing waits a moment before it searches, so each key is not a request.
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(() => {
    setLoadError('');
    api.get<ListResult>('/company-documents', { params: { category: category || undefined, search: query || undefined } })
      .then((r) => setData(r.data))
      .catch((e) => { setData({ rows: [], capped: false, cap: 0 }); setLoadError(errMsg(e)); });
  }, [category, query]);
  useEffect(() => { load(); }, [load]);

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

  const bigBtn = { minHeight: BIG.btnHeight, fontSize: BIG.body, fontWeight: 700, textTransform: 'none' as const, borderRadius: 2 };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Typography sx={{ fontSize: BIG.title, fontWeight: 800, mb: 2 }}>Documents</Typography>
      <MgmtNav />

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <TextField
          value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by title or description" size="medium" sx={{ flex: 1, minWidth: 240 }}
          inputProps={{ 'aria-label': 'Search documents', style: { fontSize: BIG.body } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon /></InputAdornment> }}
        />
        {canManage && (
          <Button variant="contained" sx={{ ...bigBtn, px: 3 }} onClick={() => setEditing('new')}>Add document</Button>
        )}
      </Stack>

      <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap', rowGap: 1 }} role="group" aria-label="Category">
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
              title={query || category ? 'No documents match' : 'No documents yet'}
              message={query || category
                ? 'Try another word or category.'
                : canManage ? 'Add the first training file, SOP or target sheet.' : 'Documents shared by management will appear here.'}
              onCreate={canManage && !query && !category ? () => setEditing('new') : undefined}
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
                    <Paper key={d.id} sx={{ p: 2.5, borderRadius: 2, borderLeft: `8px solid ${g.color}` }}>
                      <Stack direction="row" alignItems="flex-start" spacing={1}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontSize: 20, fontWeight: 800 }}>{d.title}</Typography>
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
                            <Link component="button" type="button" underline="hover" onClick={() => openFile(f)}
                              sx={{ fontSize: 17, textAlign: 'left', wordBreak: 'break-all' }}>
                              {f.name}
                            </Link>
                            <Typography variant="caption" color="text.disabled">{prettySize(f.size)}</Typography>
                          </Stack>
                        ))}
                      </Stack>

                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5, flexWrap: 'wrap' }}>
                        <Typography sx={{ fontSize: 15 }} color="text.secondary">Uploaded by</Typography>
                        {d.uploadedByName
                          ? <StaffName name={d.uploadedByName} userId={d.uploadedById} inline size={20} />
                          : <Typography sx={{ fontSize: 15 }} color="text.secondary">—</Typography>}
                        <Typography sx={{ fontSize: 15 }} color="text.secondary">on {shortDate(d.uploadedAt)}</Typography>
                      </Stack>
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

  const save = async () => {
    if (!title.trim()) { toast.error('Please enter a title'); return; }
    if (!category) { toast.error('Please choose a category'); return; }
    setBusy(true);
    try {
      if (doc) {
        await api.patch(`/company-documents/${doc.id}`, { title, category, description });
        toast.success('Document saved');
      } else {
        const { data } = await api.post<Doc>('/company-documents', { title, category, description });
        // The document exists now, so its files have an id to hang off. A file that fails is
        // named, and can be attached again from Edit.
        if (files.length) await uploadPending('company_document', data.id, files);
        else toast.success('Document added');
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
