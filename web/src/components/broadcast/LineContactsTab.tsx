import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Avatar, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogContent,
  DialogTitle, Divider, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import LinkRoundedIcon from '@mui/icons-material/Link';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import {
  lineContacts, LineContactDetail, LineContactRow, TYPE_COLORS,
} from '../../api/lineContacts';
import { formatDate } from '../../utils/format';
import { statusColor } from '../../utils/status';
import { confirmAction } from '../confirm';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import ReasonDialog from '../ReasonDialog';
import { TableSkeleton } from '../Skeletons';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import TablePager from '../TablePager';

const fmt = (s?: string | null) => formatDate(s);
// "blocked" is not in the shared status map yet — keep it red (the contact can never receive a broadcast).
const contactStatusColor = (s: string) => (s === 'blocked' ? 'error' : statusColor(s));

/** Contacts tab of the LINE Broadcast Center — every follower, with all of their roles. */
export default function LineContactsTab({ initialType, drillAt = 0 }: { initialType?: string; drillAt?: number }) {
  const [rows, setRows] = useState<LineContactRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = usePageState('lineContacts.q', '');
  const [type, setType] = usePageState('lineContacts.type', initialType ?? '');
  const [status, setStatus] = usePageState('lineContacts.status', '');
  const [agencyId, setAgencyId] = usePageState('lineContacts.agency', '');
  const [sel, setSel] = useState<string[]>([]);
  // the contact opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [openId, setOpenId] = usePageState<string | null>('lineContacts.open', null, { step: true });
  const [agencies, setAgencies] = useState<{ id: string; name: string }[]>([]);

  // A drill from the overview's counters picks the type. The tab also comes back with a type of its
  // own (Back, or its tab again: usePageState), so only a drill not yet applied here replaces it —
  // each drill is told apart by when it was made, so the same counter twice applies twice.
  const [drilled, setDrilled] = usePageState<number>('lineContacts.drilledAt', 0);
  useEffect(() => {
    if (!drillAt || drillAt === drilled) return;
    setDrilled(drillAt);
    setType(initialType ?? '');
  }, [drillAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api.get('/agencies?q=&limit=500')
      .then((r) => setAgencies(Array.isArray(r.data) ? r.data : (r.data?.items ?? [])))
      .catch(() => {});
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    const p: Record<string, string> = {};
    if (search.trim()) p.search = search.trim();
    if (type) p.type = type;
    if (status) p.status = status;
    if (agencyId) p.agencyId = agencyId;
    lineContacts.list(p)
      .then((r) => { setRows(r); setError(null); })
      .catch((e) => { setRows([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [search, type, status, agencyId]);
  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);

  const [tagOpen, setTagOpen] = useState(false);
  const bulkTag = async (tag: string) => {
    setTagOpen(false);
    try { await lineContacts.addTag(sel, tag); toast.success(`Tagged ${sel.length} contact(s)`); setSel([]); load(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  const pg = usePagination(rows, 'line-contacts');
  const filtered = !!(search.trim() || type || status || agencyId);

  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} mb={2}>
        <TextField fullWidth size="small" placeholder="Search name / phone / email" value={search} onChange={(e) => setSearch(e.target.value)} />
        <TextField select size="small" label="All Types" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All Types</MenuItem>
          <MenuItem value="sales">Sales</MenuItem>
          <MenuItem value="customer">Customer</MenuItem>
          <MenuItem value="agency">Agency</MenuItem>
          <MenuItem value="partner">Partner</MenuItem>
          <MenuItem value="unclassified">Unclassified</MenuItem>
        </TextField>
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 140 }}>
          <MenuItem value="">All</MenuItem>
          <MenuItem value="active">Active</MenuItem>
          <MenuItem value="blocked">Blocked</MenuItem>
          <MenuItem value="inactive">Inactive</MenuItem>
        </TextField>
        <Autocomplete
          sx={{ minWidth: 200 }} size="small" options={agencies}
          getOptionLabel={(o) => o.name}
          value={agencies.find((a) => a.id === agencyId) ?? null}
          onChange={(_, v) => setAgencyId(v?.id ?? '')}
          renderInput={(p) => <TextField {...p} label="Agency" />}
        />
      </Stack>

      {sel.length > 0 && (
        <Stack direction="row" spacing={1} alignItems="center" mb={1.5}>
          <Typography variant="body2">{sel.length} selected</Typography>
          <Button size="small" variant="outlined" onClick={() => setTagOpen(true)}>Add Tag</Button>
          <Button size="small" onClick={() => setSel([])}>Clear</Button>
        </Stack>
      )}

      {error ? <LoadError what="LINE contacts" error={error} onRetry={load} /> : (
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell padding="checkbox" />
              <TableCell>Profile</TableCell><TableCell>Type</TableCell><TableCell>Company</TableCell>
              <TableCell>Status</TableCell><TableCell>Followed Since</TableCell><TableCell>Last Activity</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading ? <TableSkeleton rows={6} cols={7} /> : pg.pageRows.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
                  <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                    <Checkbox size="small" checked={sel.includes(r.id)} onChange={() => toggle(r.id)} />
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Avatar src={r.pictureUrl ?? undefined} sx={{ width: 30, height: 30 }}>{(r.displayName ?? '?').charAt(0)}</Avatar>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={600} noWrap>{r.displayName ?? 'LINE user'}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>{r.phone || r.email || ''}</Typography>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    {/* Every role shows — a person can be Agency AND Customer */}
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {r.types.map((t) => <Chip key={t} size="small" color={TYPE_COLORS[t] ?? 'default'} label={t} sx={{ height: 20, fontSize: 10, textTransform: 'capitalize' }} />)}
                      {r.unclassified && (
                        <Chip size="small" color="warning" variant="outlined" icon={<WarningAmberRoundedIcon sx={{ fontSize: 13 }} />}
                          label="Review" sx={{ height: 20, fontSize: 10 }} />
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell><Typography variant="caption">{r.company ?? '—'}</Typography></TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" label={r.status}
                      color={contactStatusColor(r.status)}
                      sx={{ height: 20, fontSize: 10 }} />
                  </TableCell>
                  <TableCell><Typography variant="caption">{fmt(r.followedAt)}</Typography></TableCell>
                  <TableCell><Typography variant="caption">{fmt(r.lastInteractionAt)}</Typography></TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow><TableCell colSpan={7} sx={{ p: 0 }}>
                  {filtered
                    ? <EmptyState title="No matching contacts" message="Try a different search, or clear the type, status and agency filters." />
                    : <EmptyState title="No contacts yet" message="Contacts are created automatically when someone adds the LINE OA as a friend." />}
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
      </Paper>
      )}

      {openId && <ContactDialog id={openId} onClose={() => setOpenId(null)} onChanged={load} />}

      <ReasonDialog
        open={tagOpen}
        title="Add a tag"
        label="Tag"
        description={`The tag is added to the ${sel.length} selected contact(s).`}
        required
        multiline={false}
        confirmLabel="Add tag"
        onCancel={() => setTagOpen(false)}
        onConfirm={bulkTag}
      />
    </Box>
  );
}

/** Contact detail — add/remove roles individually (a person may hold several). */
function ContactDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [c, setC] = useState<LineContactDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState('');
  const [leads, setLeads] = useState<{ id: string; name: string; phone: string | null; matchedBy: string }[]>([]);
  const [agencies, setAgencies] = useState<{ id: string; name: string }[]>([]);
  const [emps, setEmps] = useState<{ id: string; name: string }[]>([]);
  const [pick, setPick] = useState<{ agencyId?: string; employeeId?: string; position?: string; assignedSellerId?: string; customerLeadId?: string }>({});

  const [loadErr, setLoadErr] = useState<string | null>(null);
  const load = useCallback(() => {
    lineContacts.detail(id).then((r) => { setC(r); setLoadErr(null); }).catch((e) => setLoadErr(errMsg(e)));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    lineContacts.possibleLeads(id).then(setLeads).catch(() => setLeads([]));
    api.get('/agencies?q=&limit=500').then((r) => setAgencies(Array.isArray(r.data) ? r.data : (r.data?.items ?? []))).catch(() => {});
    api.get<{ id: string; name: string }[]>('/employees/options').then((r) => setEmps(r.data ?? [])).catch(() => {});
  }, [id]);

  const addRole = async () => {
    if (!adding) return;
    if (adding === 'agency' && !pick.agencyId) { toast.error('Choose the agency for this role.'); return; }
    if (adding === 'sales' && !pick.employeeId) { toast.error('Choose the employee for the Sales role.'); return; }
    setBusy(true);
    try {
      await lineContacts.addRole(id, { contactType: adding, ...pick });
      toast.success('Role added'); setAdding(''); setPick({}); load(); onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const removeRole = async (roleId: string, label: string) => {
    if (!(await confirmAction({ title: `Remove the ${label} role?`, message: 'This contact will stop receiving broadcasts sent to that audience.', confirmLabel: 'Remove', destructive: true }))) return;
    setBusy(true);
    try { await lineContacts.removeRole(id, roleId); toast.success('Role removed'); load(); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography fontWeight={700}>{c?.displayName ?? 'Contact'}</Typography>
        <Tooltip title="Close"><IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton></Tooltip></Stack></DialogTitle>
      <DialogContent dividers>
        {!c && loadErr ? <LoadError compact what="this contact" error={loadErr} onRetry={load} />
        : !c ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={26} /></Box> : (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Avatar src={c.pictureUrl ?? undefined} sx={{ width: 48, height: 48 }}>{(c.displayName ?? '?').charAt(0)}</Avatar>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {[c.phone, c.email, c.language, c.nationality].filter(Boolean).join(' · ') || 'No contact details yet'}
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                  Followed {fmt(c.followedAt)} · {c.status}
                </Typography>
              </Box>
            </Stack>
            {c.tags.length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {c.tags.map((t, i) => <Chip key={`${t}-${i}`} size="small" variant="outlined" label={t} sx={{ height: 20, fontSize: 10 }} />)}
              </Stack>
            )}

            <Divider>Roles</Divider>
            {c.roles.length === 0 && (
              <Alert severity="warning" icon={<WarningAmberRoundedIcon />} sx={{ py: 0.5 }}>
                Unclassified — this contact has no role yet, so it is excluded from "All" audiences.
              </Alert>
            )}
            <Stack spacing={0.75}>
              {c.roles.map((r) => (
                <Stack key={r.id} direction="row" alignItems="center" spacing={1}
                  sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                  <Chip size="small" color={TYPE_COLORS[r.contactType] ?? 'default'} label={r.contactType} sx={{ textTransform: 'capitalize' }} />
                  <Typography variant="caption" sx={{ flex: 1, minWidth: 0 }}>
                    {[r.agencyName, r.position, r.customerLeadName, r.employeeName,
                      r.assignedSellerName ? `Seller: ${r.assignedSellerName}` : null].filter(Boolean).join(' · ') || '—'}
                  </Typography>
                  <Tooltip title="Remove this role">
                    <span><IconButton size="small" aria-label={`Remove the ${r.contactType} role`} disabled={busy} onClick={() => removeRole(r.id, r.contactType)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></span>
                  </Tooltip>
                </Stack>
              ))}
            </Stack>

            <Divider>Add a role</Divider>
            <TextField select size="small" label="Role" value={adding} onChange={(e) => { setAdding(e.target.value); setPick({}); }}>
              <MenuItem value=""><em>— Choose —</em></MenuItem>
              <MenuItem value="customer">Customer</MenuItem>
              <MenuItem value="agency">Agency</MenuItem>
              <MenuItem value="sales">Sales (Manager/Admin only)</MenuItem>
              <MenuItem value="partner">Partner</MenuItem>
              <MenuItem value="other">Other</MenuItem>
            </TextField>

            {adding === 'customer' && (
              <Stack spacing={1}>
                {leads.length > 0 && (
                  <Box sx={{ p: 1, borderRadius: 1, border: '1px dashed', borderColor: 'info.main' }}>
                    <Typography variant="caption" fontWeight={700} color="info.main">Possible matches</Typography>
                    <Stack spacing={0.5} sx={{ mt: 0.5 }}>
                      {leads.map((l) => (
                        <Stack key={l.id} direction="row" alignItems="center" spacing={1}>
                          <Typography variant="caption" sx={{ flex: 1 }}>{l.name} · {l.phone ?? ''} <em>({l.matchedBy})</em></Typography>
                          <Button size="small" startIcon={<LinkRoundedIcon />} onClick={() => setPick({ customerLeadId: l.id })}>
                            {pick.customerLeadId === l.id ? 'Selected' : 'Link'}
                          </Button>
                        </Stack>
                      ))}
                    </Stack>
                  </Box>
                )}
              </Stack>
            )}
            {adding === 'agency' && (
              <Stack spacing={1}>
                <Autocomplete size="small" options={agencies} getOptionLabel={(o) => o.name}
                  onChange={(_, v) => setPick((p) => ({ ...p, agencyId: v?.id }))}
                  renderInput={(p) => <TextField {...p} label="Agency" required />} />
                <TextField size="small" label="Position" value={pick.position ?? ''} onChange={(e) => setPick((p) => ({ ...p, position: e.target.value }))} />
                <Autocomplete size="small" options={emps} getOptionLabel={(o) => o.name}
                  onChange={(_, v) => setPick((p) => ({ ...p, assignedSellerId: v?.id }))}
                  renderInput={(p) => <TextField {...p} label="Assigned Seller" />} />
              </Stack>
            )}
            {adding === 'sales' && (
              <Autocomplete size="small" options={emps} getOptionLabel={(o) => o.name}
                onChange={(_, v) => setPick((p) => ({ ...p, employeeId: v?.id }))}
                renderInput={(p) => <TextField {...p} label="Employee (required for Sales)" required />} />
            )}

            {adding && (
              <Button variant="contained" size="small" disabled={busy} onClick={addRole} sx={{ alignSelf: 'flex-start' }}>
                Add role
              </Button>
            )}
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}
