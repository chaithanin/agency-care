import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { api, errMsg } from '../../api/client';
import { formatDateTime } from '../../utils/format';
import {
  AgencyDoc, DOC_STATUS_LABEL, DOC_STATUS_TONE, documentProgress,
} from '../../utils/agencyProfile';
import { openAuthedFile } from '../../utils/download';
import LoadError from '../LoadError';

const REQUIREMENT_LABEL: Record<string, string> = {
  always: 'Required',
  owner_personal: 'Required — owner trading personally',
  optional: 'Optional',
};

/**
 * The agency's paperwork, read from the onboarding record that already holds it.
 *
 * Nothing is uploaded or verified here — that stays on Onboarding, where the two-person
 * rule lives. This is the view a salesperson opens before a visit to find out whether the
 * agency is actually signed up.
 */
export default function AgencyDocumentsTab({ agency }: { agency: { id: string; agreementFiles?: unknown } }) {
  const agencyId = agency.id;
  const [docs, setDocs] = useState<AgencyDoc[] | null>(null);
  const [started, setStarted] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setErr('');
    api.get<{ documents: AgencyDoc[]; started: boolean }>(`/agency-onboarding/${agencyId}`)
      .then((r) => { setDocs(r.data.documents ?? []); setStarted(!!r.data.started); })
      .catch((e) => setErr(errMsg(e)));
  }, [agencyId]);
  useEffect(() => { load(); }, [load]);

  const open = async (doc: AgencyDoc) => {
    setBusy(doc.key);
    try {
      await openAuthedFile(`/agency-onboarding/${agencyId}/documents/${doc.key}/download`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  /**
   * Upload the agency's paperwork from here.
   *
   * The route is the Onboarding one and always was: `recordUpload` calls `ensureRow`, so a file
   * can be collected before anybody has started the onboarding - which is the case this tab
   * reports at the top ("Onboarding has not been started"). Uploading one starts it.
   *
   * The file goes to the PRIVATE bucket, like every other onboarding document; identity papers
   * and bank books must not get a public URL. Who may upload is the server's decision
   * (`assertCan(actor, 'uploadDocument')`) and its refusal is shown rather than guessed at here.
   */
  const upload = async (doc: AgencyDoc, file: File) => {
    setBusy(doc.key); setErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.post(`/agency-onboarding/${agencyId}/documents/${doc.key}`, fd);
      // Reloaded rather than patched in place: the upload clears any previous verification, and
      // the row must stop claiming it is verified the moment the file behind it changed.
      load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  const agreementFiles: { name: string; path: string }[] =
    Array.isArray(agency.agreementFiles) ? agency.agreementFiles as { name: string; path: string }[] : [];

  const openAgreement = async (f: { name: string; path: string }) => {
    setBusy(f.path);
    try {
      await openAuthedFile(`/agencies/${agencyId}/agreement-file/download`, { path: f.path });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  if (err && !docs) return <LoadError compact what="the documents" error={err} onRetry={load} />;
  if (!docs) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>;

  const p = documentProgress(docs);

  return (
    <Stack spacing={2}>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}

      {!started && (
        <Alert severity="info">
          Onboarding has not been started for this agency, so none of its paperwork has been collected yet.
        </Alert>
      )}

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Chip size="small" color="success" label={`${p.verified} verified`} />
        {p.waiting > 0 && <Chip size="small" color="info" label={`${p.waiting} waiting to be checked`} />}
        {p.rejected > 0 && <Chip size="small" color="error" label={`${p.rejected} sent back`} />}
        {p.missing > 0 && <Chip size="small" variant="outlined" label={`${p.missing} not uploaded`} />}
      </Stack>

      {p.outstanding.length > 0 && (
        <Alert severity="warning">
          Still needed before this agency is fully signed up: {p.outstanding.map((d) => d.label).join(', ')}
        </Alert>
      )}

      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Document</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Uploaded</TableCell>
              <TableCell>Verified</TableCell>
              <TableCell align="right">File</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {docs.map((d) => (
              <TableRow key={d.key} hover>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{d.label}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {REQUIREMENT_LABEL[d.requirement] ?? d.requirement}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Chip size="small" color={DOC_STATUS_TONE[d.status] ?? 'default'}
                    variant={d.status === 'missing' ? 'outlined' : 'filled'}
                    label={DOC_STATUS_LABEL[d.status] ?? d.status} />
                  {d.status === 'rejected' && d.verifyNote && (
                    <Typography variant="caption" color="error" display="block" sx={{ mt: 0.4 }}>
                      {d.verifyNote}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  {d.uploadedAt
                    ? <>
                      <Typography variant="body2">{d.uploadedBy || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary">{formatDateTime(d.uploadedAt)}</Typography>
                    </>
                    : <Typography variant="body2" color="text.secondary">—</Typography>}
                </TableCell>
                <TableCell>
                  {d.verifiedAt
                    ? <>
                      <Typography variant="body2">{d.verifiedBy || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary">{formatDateTime(d.verifiedAt)}</Typography>
                    </>
                    : <Typography variant="body2" color="text.secondary">—</Typography>}
                </TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    <Tooltip title={d.hasFile ? (d.fileName || 'Open') : 'No file uploaded'}>
                      <span>
                        <Button size="small" startIcon={<OpenInNewIcon />} disabled={!d.hasFile || busy === d.key}
                          onClick={() => open(d)}>Open</Button>
                      </span>
                    </Tooltip>
                    {/* Uploading from here (owner, 2026-11-17). The endpoint has always accepted
                        it and creates the onboarding row itself when there is none - `recordUpload`
                        calls `ensureRow` - so the only thing missing was the button. The server
                        decides who may: `assertCan(actor, 'uploadDocument')`, the same rule the
                        Onboarding screen goes through. A refusal is shown, not hidden. */}
                    <Tooltip title={d.hasFile ? 'Replace this file' : `Upload ${d.label}`}>
                      <span>
                        <Button size="small" variant="outlined" component="label"
                          startIcon={busy === d.key ? <CircularProgress size={14} /> : <UploadFileRoundedIcon />}
                          disabled={busy === d.key}>
                          {d.hasFile ? 'Replace' : 'Upload'}
                          <input hidden type="file" accept="application/pdf,image/*"
                            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(d, f); }} />
                        </Button>
                      </span>
                    </Tooltip>
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>

      {agreementFiles.length > 0 && (
        <Box>
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Agreement files</Typography>
          <Stack spacing={1}>
            {agreementFiles.map((f) => (
              <Paper key={f.path} variant="outlined"
                sx={{ p: 1.2, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{f.name}</Typography>
                <Button size="small" startIcon={<OpenInNewIcon />} disabled={busy === f.path}
                  onClick={() => openAgreement(f)}>Open</Button>
              </Paper>
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  );
}
