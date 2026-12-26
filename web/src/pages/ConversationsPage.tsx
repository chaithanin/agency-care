import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, Divider, IconButton,
  MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography, Alert, Autocomplete,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import SyncRoundedIcon from '@mui/icons-material/Sync';
import LinkRoundedIcon from '@mui/icons-material/Link';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOff';
import { Link as RouterLink } from 'react-router-dom';
import { respondio, RioContact, RioContactDetail, RioMessage, RioStatus } from '../api/respondio';
import { api, errMsg } from '../api/client';
import { toast } from '../components/toast';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import TablePager from '../components/TablePager';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { formatDateTime } from '../utils/format';

const fmt = (s?: string | null) => formatDateTime(s);

export default function ConversationsPage() {
  const [status, setStatus] = useState<RioStatus | null>(null);
  const [rows, setRows] = useState<RioContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = usePageState('conversations.q', '', { url: 'q' });
  const [fStatus, setFStatus] = usePageState('conversations.status', '', { url: 'status' });
  const [fMatched, setFMatched] = usePageState('conversations.matched', '', { url: 'matched' });
  const [openId, setOpenId] = useState<number | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const pg = usePagination(rows, 'conversations');
  const filtersActive = !!(search.trim() || fStatus || fMatched);

  const load = useCallback(() => {
    setLoading(true);
    setLoadErr(null);
    const params: Record<string, string> = {};
    if (search.trim()) params.search = search.trim();
    if (fStatus) params.status = fStatus;
    if (fMatched) params.matched = fMatched;
    Promise.all([
      respondio.contacts(params).then(setRows).catch((e) => { setRows([]); setLoadErr(errMsg(e)); }),
      respondio.status().then(setStatus).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [search, fStatus, fMatched]);
  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);

  const doSync = async () => {
    setSyncing(true);
    try { const r = await respondio.sync(); toast.success(`Synced ${r.fetched} contacts`); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setSyncing(false); }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>Conversations</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button size="small" component={RouterLink} to="/settings/respondio" variant="text">Settings</Button>
          <Button size="small" variant="contained" startIcon={syncing ? <CircularProgress size={14} /> : <SyncRoundedIcon />}
            disabled={syncing || !status?.configured} onClick={doSync}>Sync now</Button>
        </Stack>
      </Stack>

      {status && !status.configured && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          respond.io isn't connected yet. Add the <code>respondio-api-token</code> secret and redeploy, then Sync.
        </Alert>
      )}
      {status?.configured && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          {status.contacts} contacts · {status.matched} matched to a customer · last sync {status.lastSync ? `${fmt(status.lastSync.at)} (${status.lastSync.ok ? 'ok' : 'failed'})` : 'never'}
        </Typography>
      )}

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} mb={2}>
        <TextField fullWidth size="small" placeholder="Search name / email / phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        <TextField select size="small" label="Status" value={fStatus} onChange={(e) => setFStatus(e.target.value)} sx={{ minWidth: 140 }}>
          <MenuItem value="">All</MenuItem><MenuItem value="open">Open</MenuItem><MenuItem value="close">Closed</MenuItem>
        </TextField>
        <TextField select size="small" label="Matched" value={fMatched} onChange={(e) => setFMatched(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All</MenuItem><MenuItem value="yes">Matched</MenuItem><MenuItem value="no">Unmatched</MenuItem>
        </TextField>
      </Stack>

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {loadErr && !loading ? <Box sx={{ px: 1.5 }}><LoadError what="conversations" error={loadErr} onRetry={load} /></Box> : (<>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Name</TableCell><TableCell>Channels</TableCell><TableCell>Lifecycle</TableCell>
              <TableCell>Status</TableCell><TableCell>Assignee</TableCell><TableCell>Match</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading ? <TableSkeleton cols={6} /> : pg.pageRows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
                  <TableCell><Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.email || r.phone || ''}</Typography></TableCell>
                  <TableCell>{r.sources.map((s) => <Chip key={s} size="small" label={s} sx={{ mr: 0.5, height: 18, fontSize: 10 }} />)}</TableCell>
                  <TableCell><Typography variant="caption">{r.lifecycle || '—'}</Typography></TableCell>
                  <TableCell><Chip size="small" label={r.status || '—'} color={r.status === 'open' ? 'success' : 'default'} variant="outlined" sx={{ height: 18, fontSize: 10 }} /></TableCell>
                  {/* respond.io's agent, matched to our staff by name: a face only when one person has that name */}
                  <TableCell><StaffName name={r.assignee} variant="caption" size={20} /></TableCell>
                  <TableCell>{r.matched
                    ? <Chip size="small" color="primary" label={`Matched (${r.matchedBy})`} sx={{ height: 18, fontSize: 10 }} />
                    : <Chip size="small" variant="outlined" label="Unmatched" sx={{ height: 18, fontSize: 10 }} />}</TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow><TableCell colSpan={6} sx={{ p: 0 }}>
                  {filtersActive ? (
                    <EmptyState title="No matching conversations" message="Nothing matches this search or these filters. Try clearing them." />
                  ) : (
                    <EmptyState title="No conversations yet"
                      message={status?.configured ? 'Run Sync to pull conversations from respond.io.' : 'Connect respond.io, then run Sync.'}
                      onCreate={status?.configured ? doSync : undefined} createLabel="Sync now" />
                  )}
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
        </>)}
      </Paper>

      {openId != null && <ContactDialog id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </Box>
  );
}

function ContactDialog({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const [c, setC] = useState<RioContactDetail | null>(null);
  const [msgs, setMsgs] = useState<RioMessage[]>([]);
  const [leadOpts, setLeadOpts] = useState<{ id: string; name: string; phone: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadErr(null);
    respondio.contact(id).then(setC).catch((e) => setLoadErr(errMsg(e)));
    respondio.messages(id).then(setMsgs).catch(() => {});
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const searchLeads = async (q: string) => {
    if (q.trim().length < 2) return;
    try { const { data } = await api.get<{ id: string; name: string; phone: string | null }[]>(`/deals/lead-search?q=${encodeURIComponent(q)}`); setLeadOpts(data); } catch { /* ignore */ }
  };
  const linkTo = async (leadId: string) => {
    setBusy(true);
    try { await respondio.link(id, { customerLeadId: leadId }); toast.success('Linked'); load(); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const unlink = async () => {
    setBusy(true);
    try { await respondio.unlink(id); toast.success('Unlinked'); load(); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography fontWeight={700}>{c?.name ?? 'Contact'}</Typography>
        <IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton></Stack></DialogTitle>
      <DialogContent dividers>
        {!c && loadErr ? <LoadError compact what="this contact" error={loadErr} onRetry={load} />
          : !c ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={26} /></Box> : (
          <Stack spacing={1.5}>
            <Typography variant="caption" color="text.secondary">
              {[c.email, c.phone, c.countryCode, c.language].filter(Boolean).join(' · ')}
            </Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {c.channels.map((ch) => <Chip key={ch.id} size="small" label={`${ch.source ?? ''}${ch.name ? `: ${ch.name}` : ''}`} sx={{ height: 20 }} />)}
              {c.lifecycle && <Chip size="small" variant="outlined" label={c.lifecycle} sx={{ height: 20 }} />}
              {c.status && <Chip size="small" color={c.status === 'open' ? 'success' : 'default'} variant="outlined" label={c.status} sx={{ height: 20 }} />}
            </Stack>

            {/* Match to a customer */}
            <Box sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
              {c.link?.customerLeadId ? (
                <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
                  <Typography variant="body2">Matched to <b>{c.link.lead?.name ?? c.link.customerLeadId}</b> <Typography component="span" variant="caption" color="text.secondary">({c.link.matchedBy})</Typography></Typography>
                  <Stack direction="row" spacing={0.5}>
                    {c.link.lead && <Button size="small" component={RouterLink} to={`/customers/${c.link.lead.id}`} target="_blank">Open</Button>}
                    <Tooltip title="Unlink"><span><IconButton size="small" aria-label="Unlink customer" disabled={busy} onClick={unlink}><LinkOffRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
                  </Stack>
                </Stack>
              ) : (
                <Stack direction="row" alignItems="center" spacing={1}>
                  <LinkRoundedIcon fontSize="small" color="action" />
                  <Autocomplete fullWidth size="small" options={leadOpts} value={null}
                    getOptionLabel={(o) => `${o.name}${o.phone ? ` · ${o.phone}` : ''}`}
                    onInputChange={(_, v) => searchLeads(v)} onChange={(_, v) => v?.id && linkTo(v.id)}
                    renderInput={(p) => <TextField {...p} label="Match to a customer (type name/phone)" />} />
                </Stack>
              )}
            </Box>

            <Divider>Messages ({msgs.length})</Divider>
            <Stack spacing={0.75} sx={{ maxHeight: 320, overflowY: 'auto' }}>
              {msgs.map((m) => <MessageBubble key={m.id} m={m} />)}
              {msgs.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No messages synced.</Typography>}
            </Stack>
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * ฟองข้อความ — อีเมลคือ 96% ของข้อความใน workspace นี้ จึงต้องรองรับให้ดี
 * โชว์หัวเรื่องเป็นบรรทัดแรก ตัวจดหมายยาวเฉลี่ย ~2,300 ตัวอักษร จึงย่อไว้ก่อนแล้วกดขยาย
 * ถ้าไม่มีตัวอักษรเลย (attachment / sticker / card) ค่อยโชว์ชนิดแทน
 */
const COLLAPSE_AT = 320;

function MessageBubble({ m }: { m: RioMessage }) {
  const [open, setOpen] = useState(false);
  const body = m.text ?? '';
  const long = body.length > COLLAPSE_AT;
  const shown = open || !long ? body : `${body.slice(0, COLLAPSE_AT).trimEnd()}…`;
  const outgoing = m.traffic === 'outgoing';

  return (
    <Box sx={{
      alignSelf: outgoing ? 'flex-end' : 'flex-start', maxWidth: '85%',
      p: 1, borderRadius: 1.5, bgcolor: outgoing ? 'primary.light' : 'action.selected',
    }}>
      {m.subject && (
        <Typography variant="body2" fontWeight={700} sx={{ mb: 0.25 }}>{m.subject}</Typography>
      )}
      {body
        ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{shown}</Typography>
        : !m.subject && <Typography variant="body2" color="text.secondary">[{m.type ?? 'message'}]</Typography>}
      {long && (
        <Button size="small" sx={{ px: 0, minWidth: 0 }} onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
      <Typography variant="caption" color="text.secondary" display="block">
        {fmt(m.sentAt)}{m.type ? ` · ${m.type}` : ''}{m.status ? ` · ${m.status}` : ''}
      </Typography>
    </Box>
  );
}
