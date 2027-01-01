import { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import SendIcon from '@mui/icons-material/Send';
import EditIcon from '@mui/icons-material/Edit';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import AddIcon from '@mui/icons-material/Add';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import AddTaskIcon from '@mui/icons-material/AddTask';
import AddTaskDialog from '../components/AddTaskDialog';
import {
  depositsApi, DEPOSIT_STATUSES, riskLevel,
  type Deposit, type DepositDashboard, type RiskAnalysis, type DepositAttachment,
} from '../api/deposits';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import PeopleFilterSelect from '../components/PeopleFilterSelect';
import StaffName from '../components/StaffName';
import TablePager from '../components/TablePager';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useIsManagement } from '../auth/managementAccess';
import { NO_DATES, byPeople, chosenDates, onDates, peopleOf, type FromTo } from '../utils/listFilters';

interface LeadOpt { id: string; agencyName: string; contactPerson: string; status: string }

const fmtMoney = (v: string | number | undefined) => formatMoney(Number(v ?? 0));

const fmtDate = (d?: string | null) => formatDate(d);

function KpiCard({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={800} sx={{ color: color ?? 'text.primary', mt: 0.5 }}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
}

export default function DepositTrackingPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [dash, setDash] = useState<DepositDashboard | null>(null);
  const [rows, setRows] = useState<Deposit[]>([]);
  const [loading, setLoading] = useState(false);
  const [followUpFor, setFollowUpFor] = useState<{ id: string; label: string } | null>(null);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [dialogErr, setDialogErr] = useState('');
  const [msg, setMsg] = useState('');
  const [search, setSearch] = usePageState('deposits.q', '', { url: 'q' });

  // Edit dialog
  // #40: the deposit day From–To and, for management, the sales rep. A deposit with no deposit day
  // goes by the day it was recorded. The whole list is here, so both narrow in the browser.
  const management = useIsManagement();
  const [dates, setDates] = usePageState<FromTo>('deposits.dates', NO_DATES);
  const [reps, setReps] = usePageState<string[]>('deposits.reps', [], { url: 'seller' });
  const range = chosenDates(dates);
  const repOptions = useMemo(() => peopleOf(rows, (d) => d.lead?.assignedTo), [rows]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: dates, set: setDates },
    seller: management ? { people: repOptions, current: reps, set: (id) => setReps(id ? [id] : []) } : undefined,
  });

  // list โหลดมาครบอยู่แล้ว จึงกรองฝั่ง client ไม่ต้องแตะ API
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((d) => {
    if (!onDates(d.depositDate ?? d.createdAt, range)) return false;
    if (!byPeople(d.lead?.assignedTo?.id, management ? reps : [])) return false;
    if (!words.length) return true;
    const hay = [
      d.lead?.agencyName, d.lead?.contactPerson, d.depositStatus,
      d.paymentMethod, d.bankAccount, d.transferReference, String(d.depositAmount),
    ].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const clearNarrowing = () => { setSearch(''); setDates(NO_DATES); setReps([]); };
  const pg = usePagination(shown, 'deposits');

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<Deposit | null>(null);
  const [editStatus, setEditStatus] = useState('pending');
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  // transaction fields
  const [txnType, setTxnType] = useState('deposit');
  const [txnAmount, setTxnAmount] = useState('');
  const [txnNotes, setTxnNotes] = useState('');
  // risk
  const [risk, setRisk] = useState<RiskAnalysis | null>(null);
  const [saving, setSaving] = useState(false);

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [leads, setLeads] = useState<LeadOpt[]>([]);
  const [newLeadId, setNewLeadId] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newMethod, setNewMethod] = useState('');
  const [newFiles, setNewFiles] = useState<DepositAttachment[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const editDirty = editOpen && !!editing && (
    editStatus !== editing.depositStatus || editAmount !== String(Number(editing.depositAmount))
    || editDate !== (editing.depositDate ? editing.depositDate.slice(0, 10) : '')
    || txnType !== 'deposit' || !!txnAmount || !!txnNotes);
  const createDirty = createOpen && !!(newLeadId || newAmount || newDate || newMethod || newFiles.length);
  const guardEdit = useUnsavedGuard(editDirty);
  const guardCreate = useUnsavedGuard(createDirty);

  const handleFilesUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    setUploadingFile(true); setDialogErr('');
    try {
      const uploaded = await Promise.all(files.map((f) => depositsApi.uploadFile(f)));
      setNewFiles((prev) => [...prev, ...uploaded]);
    } catch (err) { setDialogErr(errMsg(err)); }
    finally { setUploadingFile(false); e.target.value = ''; }
  };

  const load = useCallback(async () => {
    setLoading(true); setLoadErr(null);
    try {
      const [d, l] = await Promise.all([depositsApi.dashboard(), depositsApi.list()]);
      setDash(d); setRows(l);
    } catch (e) {
      setLoadErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openEdit = async (d: Deposit) => {
    setEditing(d);
    setEditStatus(d.depositStatus);
    setEditAmount(String(Number(d.depositAmount)));
    setEditDate(d.depositDate ? d.depositDate.slice(0, 10) : '');
    setTxnType('deposit'); setTxnAmount(''); setTxnNotes('');
    setRisk(null); setDialogErr('');
    setEditOpen(true);
    try {
      setRisk(await depositsApi.risk(d.id));
    } catch { /* ignore risk load error */ }
  };

  const saveEdit = async () => {
    if (!editing || saving) return;
    if (editAmount === '' || Number(editAmount) < 0) { setDialogErr('Enter a deposit amount of 0 or more'); return; }
    if (txnAmount !== '' && Number(txnAmount) < 0) { setDialogErr("The transaction amount can't be negative"); return; }
    setSaving(true); setDialogErr(''); setMsg('');
    try {
      await depositsApi.update(editing.id, {
        depositStatus: editStatus,
        depositAmount: Number(editAmount),
        depositDate: editDate || undefined,
      });
      if (txnAmount && Number(txnAmount) > 0) {
        await depositsApi.addTransaction(editing.id, {
          transactionType: txnType,
          amount: Number(txnAmount),
          notes: txnNotes || undefined,
          updateStatus: editStatus,
        });
      }
      setMsg('Saved successfully');
      setEditOpen(false);
      await load();
    } catch (e) {
      setDialogErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const openCreate = async () => {
    setNewLeadId(''); setNewAmount(''); setNewDate(''); setNewMethod(''); setNewFiles([]); setDialogErr('');
    setCreateOpen(true);
    try {
      const { data } = await api.get<LeadOpt[]>('/acquisition/leads');
      const existingLeadIds = new Set(rows.map((r) => r.leadId));
      setLeads((data ?? []).filter((l) => !existingLeadIds.has(l.id)));
    } catch (e) {
      setDialogErr(errMsg(e));
    }
  };

  const saveCreate = async () => {
    if (saving) return;
    if (!newLeadId) { setDialogErr('Select the agency lead'); return; }
    if (!newAmount || Number(newAmount) < 0) { setDialogErr('Enter a deposit amount of 0 or more'); return; }
    setSaving(true); setDialogErr(''); setMsg('');
    try {
      await depositsApi.create(newLeadId, {
        depositAmount: Number(newAmount),
        depositDate: newDate || undefined,
        paymentMethod: newMethod || undefined,
        attachments: newFiles,
      });
      setMsg('Deposit created successfully');
      setCreateOpen(false);
      await load();
    } catch (e) {
      setDialogErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const sendFollowup = async (d: Deposit) => {
    setErr(''); setMsg('');
    try {
      const r = await depositsApi.followup(d.id);
      setMsg(r.switchedOff
        ? `Risk updated to ${r.riskScore}. No LINE reminder sent: "Deposit follow-up" is switched off in Notification Center.`
        : r.lineTargeted
          ? (r.sent ? `LINE reminder sent (risk ${r.riskScore})` : `Risk updated to ${r.riskScore} but LINE send failed`)
          : `Risk updated to ${r.riskScore} (sales rep not linked to LINE yet)`);
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={800}>Deposit Tracking</Typography>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
            New Deposit
          </Button>
          <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>
            Refresh
          </Button>
        </Stack>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}

      {/* Overview KPIs */}
      <Grid container spacing={2} mb={2}>
        <Grid item xs={6} md={3}><KpiCard label="Deposits Collected" value={fmtMoney(dash?.totalDeposited)} color="#2e7d32" /></Grid>
        <Grid item xs={6} md={3}><KpiCard label="Pending" value={String(dash?.pending ?? 0)} sub="pending" color="#ed6c02" /></Grid>
        <Grid item xs={6} md={3}><KpiCard label="High Risk (≥70)" value={String(dash?.atRisk ?? 0)} sub="at risk" color="#d32f2f" /></Grid>
        <Grid item xs={6} md={3}><KpiCard label="Collection Rate" value={`${dash?.collectionRate ?? 0}%`} sub={`${dash?.collected ?? 0}/${dash?.total ?? 0}`} color="#1565c0" /></Grid>
      </Grid>

      <Paper sx={{ borderRadius: 2, overflow: 'hidden' }}>
        <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
            <Typography fontWeight={700}>
              Deposits ({shown.length}{shown.length !== rows.length ? ` / ${rows.length}` : ''})
            </Typography>
            <TextField size="small" placeholder="Search — agency / contact / status / reference"
              value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            <FromToDates what="Deposit date" value={dates} onChange={setDates} backwards={range === 'backwards'} />
            {management && (
              <PeopleFilterSelect label="Sales Rep" allLabel="All sales reps" noun="sales rep" people={repOptions}
                value={reps} onChange={setReps} />
            )}
          </Stack>
        </Box>
        {loading ? (
          isMobile ? <ListSkeleton rows={5} /> : <Table size="small"><TableBody><TableSkeleton cols={9} /></TableBody></Table>
        ) : loadErr ? (
          <Box sx={{ px: 1.5 }}><LoadError what="deposits" error={loadErr} onRetry={load} /></Box>
        ) : shown.length === 0 ? (
          rows.length > 0 ? (
            <EmptyState title="No matching deposits" message="Nothing matches this search, these dates or this sales rep. Try others or clear them."
              onCreate={clearNarrowing} createLabel="Clear the filters" />
          ) : (
            <EmptyState title="No deposits yet" message="Record a deposit when an agency lead pays one." onCreate={openCreate} createLabel="New Deposit" />
          )
        ) : isMobile ? (
          <>
          <Stack spacing={1} sx={{ p: 1 }}>
            {pg.pageRows.map((d) => {
              const rl = riskLevel(d.aiRiskScore);
              return (
                <Paper key={d.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Typography variant="body2" fontWeight={600} sx={{ minWidth: 0 }}>{d.lead?.agencyName ?? '—'}</Typography>
                    <Chip size="small" label={statusLabel(d.depositStatus)} color={statusColor(d.depositStatus)} />
                  </Stack>
                  <Stack spacing={0.5} sx={{ mt: 1 }}>
                    <Typography variant="caption"><b>Contact:</b> {d.lead?.contactPerson ?? '—'}</Typography>
                    <Typography variant="caption"><b>Sales Rep:</b> {d.lead?.assignedTo ? <StaffName name={d.lead.assignedTo.name} employeeId={d.lead.assignedTo.id} inline variant="caption" size={16} /> : '—'}</Typography>
                    <Typography variant="caption"><b>Deposit:</b> {fmtMoney(d.depositAmount)}</Typography>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="caption"><b>Risk:</b></Typography>
                      <Chip size="small" label={rl.label} color={rl.color} variant="outlined" />
                    </Stack>
                    <Typography variant="caption"><b>Overdue (days):</b> {d.daysPending ?? '—'}</Typography>
                    <Typography variant="caption"><b>Last Follow-up:</b> {fmtDate(d.lastFollowupDate)}</Typography>
                  </Stack>
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end" sx={{ mt: 0.5 }}>
                    <Tooltip title="Send LINE follow-up">
                      <Button size="small" variant="outlined" color="success" aria-label="Send LINE follow-up" onClick={() => sendFollowup(d)} sx={{ minWidth: 0, px: 1 }}>
                        <SendIcon fontSize="small" />
                      </Button>
                    </Tooltip>
                    <Tooltip title="Edit / add transaction">
                      <Button size="small" variant="outlined" aria-label="Edit / add transaction" onClick={() => openEdit(d)} sx={{ minWidth: 0, px: 1 }}>
                        <EditIcon fontSize="small" />
                      </Button>
                    </Tooltip>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
          <TablePager {...pg.pager} />
          </>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Agency</TableCell>
                  <TableCell>Contact</TableCell>
                  <TableCell>Sales Rep</TableCell>
                  <TableCell align="right">Deposit</TableCell>
                  <TableCell align="center">Status</TableCell>
                  <TableCell align="center">Risk</TableCell>
                  <TableCell align="center">Overdue (days)</TableCell>
                  <TableCell align="center">Last Follow-up</TableCell>
                  <TableCell align="center">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {pg.pageRows.map((d) => {
                  const rl = riskLevel(d.aiRiskScore);
                  return (
                    <TableRow key={d.id} hover>
                      <TableCell>{d.lead?.agencyName ?? '—'}</TableCell>
                      <TableCell>{d.lead?.contactPerson ?? '—'}</TableCell>
                      {/* AgencyLead.assignedTo is an Employee relation - an EMPLOYEE id. */}
                      <TableCell><StaffName name={d.lead?.assignedTo?.name} employeeId={d.lead?.assignedTo?.id} /></TableCell>
                      <TableCell align="right">{fmtMoney(d.depositAmount)}</TableCell>
                      <TableCell align="center">
                        <Chip size="small" label={statusLabel(d.depositStatus)} color={statusColor(d.depositStatus)} />
                      </TableCell>
                      <TableCell align="center"><Chip size="small" label={rl.label} color={rl.color} variant="outlined" /></TableCell>
                      <TableCell align="center">{d.daysPending ?? '—'}</TableCell>
                      <TableCell align="center">{fmtDate(d.lastFollowupDate)}</TableCell>
                      <TableCell align="center">
                        <Stack direction="row" spacing={0.5} justifyContent="center">
                          <Tooltip title="Send LINE follow-up">
                            <Button size="small" variant="outlined" color="success" aria-label="Send LINE follow-up" onClick={() => sendFollowup(d)} sx={{ minWidth: 0, px: 1 }}>
                              <SendIcon fontSize="small" />
                            </Button>
                          </Tooltip>
                          <Tooltip title="Edit / add transaction">
                            <Button size="small" variant="outlined" aria-label="Edit / add transaction" onClick={() => openEdit(d)} sx={{ minWidth: 0, px: 1 }}>
                              <EditIcon fontSize="small" />
                            </Button>
                          </Tooltip>
                          {/* FR10 "add task from Deposits" - on the ROW, which already knows which
                              deposit it is, rather than a header button needing a selection. */}
                          <Tooltip title="Add a follow-up task for this deposit">
                            <Button size="small" variant="outlined" aria-label="Add a follow-up task for this deposit"
                              onClick={() => setFollowUpFor({ id: d.id, label: d.lead?.agencyName ?? 'Deposit' })}
                              sx={{ minWidth: 0, px: 1 }}>
                              <AddTaskIcon fontSize="small" />
                            </Button>
                          </Tooltip>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <TablePager {...pg.pager} />
          </Box>
        )}
      </Paper>

      {/* Edit / Transaction / Risk dialog */}
      <Dialog open={editOpen} onClose={guardEdit(() => setEditOpen(false))} maxWidth="sm" fullWidth>
        <DialogTitle>
          {editing?.lead?.agencyName ?? 'Deposit'} — Manage Deposit
        </DialogTitle>
        <DialogContent dividers>
          {dialogErr && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setDialogErr('')}>{dialogErr}</Alert>}
          {risk && (
            <Alert
              icon={<WarningAmberIcon />}
              severity={risk.riskScore >= 70 ? 'error' : risk.riskScore >= 40 ? 'warning' : 'success'}
              sx={{ mb: 2 }}
            >
              <Typography fontWeight={700}>AI Risk {risk.riskScore}/100 — {risk.recommendation}</Typography>
              {risk.factors.length > 0 && (
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {risk.factors.map((f, i) => <li key={i}><Typography variant="caption">{f}</Typography></li>)}
                </ul>
              )}
            </Alert>
          )}

          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Deposit Details</Typography>
          <Stack spacing={2} mb={2}>
            <TextField
              select label="Status" size="small" value={editStatus}
              onChange={(e) => setEditStatus(e.target.value)}
            >
              {DEPOSIT_STATUSES.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
            </TextField>
            <TextField
              label="Deposit Amount" size="small" type="number" required inputProps={{ min: 0 }} value={editAmount}
              onChange={(e) => setEditAmount(e.target.value)}
            />
            <TextField
              label="Deposit Date" size="small" type="date" InputLabelProps={{ shrink: true }}
              value={editDate} onChange={(e) => setEditDate(e.target.value)}
            />
          </Stack>

          <Divider sx={{ my: 1 }} />
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Add Transaction (optional)</Typography>
          <Stack spacing={2}>
            <TextField select label="Type" size="small" value={txnType} onChange={(e) => setTxnType(e.target.value)}>
              <MenuItem value="deposit">Receive Deposit (deposit)</MenuItem>
              <MenuItem value="partial_return">Partial Return (partial_return)</MenuItem>
              <MenuItem value="full_refund">Full Refund (full_refund)</MenuItem>
            </TextField>
            <TextField label="Amount" size="small" type="number" inputProps={{ min: 0 }} value={txnAmount} onChange={(e) => setTxnAmount(e.target.value)} />
            <TextField label="Notes" size="small" value={txnNotes} onChange={(e) => setTxnNotes(e.target.value)} />
          </Stack>

          {editing?.transactions && editing.transactions.length > 0 && (
            <>
              <Divider sx={{ my: 1.5 }} />
              <Typography variant="caption" color="text.secondary">
                Latest transaction: {editing.transactions[0].transactionType} {fmtMoney(editing.transactions[0].amount)} · {fmtDate(editing.transactions[0].transactionDate)}
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={guardEdit(() => setEditOpen(false))}>Cancel</Button>
          <Button variant="contained" onClick={saveEdit} disabled={saving} startIcon={saving ? <CircularProgress size={16} /> : undefined}>
            Save
          </Button>
        </DialogActions>
      </Dialog>

      {/* Create deposit dialog */}
      <Dialog open={createOpen} onClose={guardCreate(() => setCreateOpen(false))} maxWidth="sm" fullWidth>
        <DialogTitle>Create New Deposit</DialogTitle>
        <DialogContent dividers>
          {dialogErr && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setDialogErr('')}>{dialogErr}</Alert>}
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField
              select label="Agency Lead" size="small" required value={newLeadId}
              onChange={(e) => setNewLeadId(e.target.value)}
              helperText={leads.length === 0 ? 'No leads without a deposit' : `${leads.length} leads`}
            >
              {leads.map((l) => (
                <MenuItem key={l.id} value={l.id}>{l.agencyName} — {l.contactPerson} ({l.status})</MenuItem>
              ))}
            </TextField>
            <TextField label="Deposit Amount" size="small" type="number" required inputProps={{ min: 0 }} value={newAmount} onChange={(e) => setNewAmount(e.target.value)} />
            <TextField label="Deposit Date" size="small" type="date" InputLabelProps={{ shrink: true }} value={newDate} onChange={(e) => setNewDate(e.target.value)} />
            <TextField label="Payment Method (e.g. transfer/cash)" size="small" value={newMethod} onChange={(e) => setNewMethod(e.target.value)} />
            <Divider textAlign="left"><Typography variant="caption" color="text.secondary">Attachments (transfer slip, documents)</Typography></Divider>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button component="label" size="small" variant="outlined" startIcon={<AttachFileIcon fontSize="small" />} disabled={uploadingFile}>
                {uploadingFile ? 'Uploading…' : '+ Attach file/image'}
                <input type="file" hidden multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx" onChange={handleFilesUpload} />
              </Button>
              {newFiles.map((f, i) => (
                <Chip key={i} size="small" label={f.name} onDelete={() => setNewFiles((prev) => prev.filter((_, j) => j !== i))} sx={{ maxWidth: 200 }} />
              ))}
              <Typography variant="caption" color="text.disabled">(Image/PDF/Word/Excel, ≤20MB — multiple files allowed)</Typography>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={guardCreate(() => setCreateOpen(false))}>Cancel</Button>
          <Button variant="contained" onClick={saveCreate} disabled={saving || !newLeadId || !newAmount} startIcon={saving ? <CircularProgress size={16} /> : undefined}>
            Create
          </Button>
        </DialogActions>
      </Dialog>
      <AddTaskDialog
        open={!!followUpFor}
        onClose={() => setFollowUpFor(null)}
        onCreated={load}
        depositId={followUpFor?.id}
        originLabel={followUpFor?.label}
        defaultTitle={followUpFor ? `Follow up deposit: ${followUpFor.label}` : ''}
      />
    </Box>
  );
}
