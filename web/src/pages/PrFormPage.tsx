import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Grid, IconButton, Table, TableHead,
  TableRow, TableCell, TableBody, Alert, CircularProgress, FormHelperText, Tooltip,
  Stack, Chip, Autocomplete,
} from '@mui/material';
import { Add, Delete, ArrowBack, Save, AttachFile } from '@mui/icons-material';
import { useT } from '../i18n';
import { api, errMsg } from '../api/client';
import { inventory, StockLocation } from '../api/inventory';
import { formatMoney } from '../utils/format';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { useBackTo } from '../hooks/useBackTo';

const EMPTY_PR_FORM = {
  department: '', prType: '', priority: 'medium', title: '', description: '', note: '',
  budgetTotal: '', dueDate: '', responsibleId: '', approverId: '', agencyId: '',
};
const EMPTY_ITEM: PrItem = { name: '', qty: 1, unit: 'Piece' };

type FieldErrors =Partial<Record<'title' | 'department' | 'prType' | 'budgetTotal', string>>;

interface Employee { id: string; name: string; code: string; isActive?: boolean }
interface User { id: string; name: string }
interface AgencyOption { id: string; code: string; name: string }
interface PrItem { id?: string; name: string; detail?: string; qty: number; unit: string; budget?: number; neededBy?: string; stockLocationId?: string; itemCode?: string | null }
/** A stock (POSM) item, offered as an item code - any other code can still be typed. */
interface StockItem { code: string; name: string }

const DEPARTMENTS = ['IT', 'Marketing', 'Sales', 'HR', 'Finance', 'Accounting', 'Operations', 'Procurement', 'Other'];
const PR_TYPES = ['Goods Purchase', 'Service', 'Repair', 'Rental', 'Training', 'Advertising', 'Technology', 'Other'];
const UNITS = ['Piece', 'Set', 'Box', 'Sheet', 'Time', 'Month', 'Year', 'Other'];

export default function PrFormPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const backToPr = useBackTo('/pr');
  const { id } = useParams<{ id?: string }>();
  const isEdit = Boolean(id);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  // A picker list that failed to load says so - an empty dropdown with no message reads as "nobody".
  const [pickerError, setPickerError] = useState('');
  // On an edit, the people already on the PR, so a name still shows if they are not in today's list.
  const [current, setCurrent] = useState<{ responsible?: Employee | null; approver?: User | null }>({});
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);

  const [form, setForm] = useState({ ...EMPTY_PR_FORM });

  const [items, setItems] = useState<PrItem[]>([{ ...EMPTY_ITEM }]);
  /** Files chosen before the request exists. They are sent the moment it does. */
  const [pending, setPending] = useState<File[]>([]);

  // Unsaved-changes guard: compare against what the form held when it was opened/loaded (UX-017).
  const [initial, setInitial] = useState(() => JSON.stringify({ form: EMPTY_PR_FORM, items: [EMPTY_ITEM] }));
  const dirty = JSON.stringify({ form, items }) !== initial;
  // Files held on the form count as unsaved work too, even when no field was touched — they cannot
  // go into the saved draft (a File is not serialisable), so leaving would simply lose them.
  const guard = useUnsavedGuard((dirty || pending.length > 0) && !saving, { page: true });
  // Draft only for a new PR (not while editing an existing one).
  const draftValue = useMemo(() => ({ form, items }), [form, items]);
  const draft = useDraft<{ form: typeof EMPTY_PR_FORM; items: PrItem[] }>(isEdit ? null : 'new-pr', draftValue, !isEdit && dirty);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !isEdit && !draftHandled && !!draft.saved && !dirty;
  const [locations, setLocations] = useState<StockLocation[]>([]);
  useEffect(() => { inventory.locations().then(setLocations).catch(() => {}); }, []);
  // Stock item codes to pick from. Optional help only: if the list fails, a code is typed by hand.
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  useEffect(() => { api.get<StockItem[]>('/posm/items').then((r) => setStockItems(Array.isArray(r.data) ? r.data : [])).catch(() => {}); }, []);

  useEffect(() => {
    fetchEmployees();
    fetchUsers();
    // The agencies this viewer may pick from - the same scoped, uncapped-in-practice list the
    // stock distribution form uses (`/agencies/picker`, not the 30-row `/agencies/options`).
    api.get<{ items: AgencyOption[] }>('/agencies/picker').then((r) => setAgencies(r.data?.items ?? [])).catch(() => {});
    if (isEdit && id) fetchPr(id);
  }, [id]);

  // Pickers every role may read (owner, 2026-11-19: a salesperson must be able to pick the approver).
  // These used to be the admin-only /employees and /users lists, so for sales both were empty.
  const fetchEmployees = async () => {
    try {
      const res = await api.get<Employee[]>('/employees/options');
      setEmployees(Array.isArray(res.data) ? res.data : []);
    } catch (e) { setPickerError(`The staff list could not be loaded: ${errMsg(e)}`); }
  };

  // Only people who can approve a PR - the same role list the approval itself checks - and, since
  // 2026-12-01, only those who may approve THIS requester's PR (never the requester, never someone
  // too junior). An edit asks for the people who may approve the PR's own requester.
  const fetchUsers = async () => {
    try {
      const res = await api.get<User[]>('/pr/approver-options', { params: isEdit && id ? { prId: id } : undefined });
      setUsers(Array.isArray(res.data) ? res.data : []);
    } catch (e) { setPickerError(`The approver list could not be loaded: ${errMsg(e)}`); }
  };

  const fetchPr = async (prId: string) => {
    setLoadError('');
    try {
      const res = await api.get<{ id: string; department: string; prType: string; priority: string; title: string; description?: string; note?: string; budgetTotal?: number; dueDate?: string; responsibleId?: string; approverId?: string; agencyId?: string | null; items: PrItem[]; responsible?: Employee | null; approver?: User | null }>(`/pr/${prId}`);
      const pr = res.data;
      setCurrent({ responsible: pr.responsible ?? null, approver: pr.approver ?? null });
      const loadedForm = {
        department: pr.department,
        prType: pr.prType,
        priority: pr.priority,
        title: pr.title,
        description: pr.description ?? '',
        note: pr.note ?? '',
        budgetTotal: pr.budgetTotal?.toString() ?? '',
        dueDate: pr.dueDate ? pr.dueDate.slice(0, 10) : '',
        responsibleId: pr.responsibleId ?? '',
        approverId: pr.approverId ?? '',
        agencyId: pr.agencyId ?? '',
      };
      const loadedItems = pr.items.length ? pr.items.map((i) => ({ ...i, qty: Number(i.qty), budget: i.budget ? Number(i.budget) : undefined })) : [{ ...EMPTY_ITEM }];
      setForm(loadedForm);
      setItems(loadedItems);
      setInitial(JSON.stringify({ form: loadedForm, items: loadedItems }));
    } catch (e) { setLoadError(errMsg(e)); }
  };

  const setF = (key: string, val: string) => {
    setForm((p) => ({ ...p, [key]: val }));
    if (fieldErrors[key as keyof FieldErrors]) setFieldErrors((fe) => ({ ...fe, [key]: undefined }));
  };

  const setItem = (i: number, key: keyof PrItem, val: string | number) =>
    setItems((prev) => prev.map((item, idx) => idx === i ? { ...item, [key]: val } : item));

  const addItem = () => setItems((p) => [...p, { ...EMPTY_ITEM }]);
  const removeItem = (i: number) => setItems((p) => p.filter((_, idx) => idx !== i));

  /**
   * Send the files held on the form to a request that now exists. It reuses the two steps the PR
   * detail page already uses — store the file, then record it against the request — so files
   * attached here and files attached there end up in exactly the same place.
   */
  const uploadPending = async (prId: string) => {
    for (const file of pending) {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post<{ name: string; url: string; type?: string; size?: number }>(
        '/training/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      await api.post(`/pr/${prId}/attachments`, {
        fileName: data.name, fileUrl: data.url, fileSize: data.size, mimeType: data.type,
      });
    }
    setPending([]);
  };

  const handleSubmit = async () => {
    if (saving) return;
    const fe: FieldErrors = {};
    if (!form.title.trim()) fe.title = 'Enter a title for this purchase request';
    if (!form.department) fe.department = 'Choose the requesting department';
    if (!form.prType) fe.prType = 'Choose the purchase request type';
    if (form.budgetTotal && Number(form.budgetTotal) < 0) fe.budgetTotal = 'Total budget cannot be negative';
    setFieldErrors(fe);
    if (Object.keys(fe).length) { setError(''); return; }
    const badItem = items.find((i) => i.name.trim() && (!(Number(i.qty) > 0) || (i.budget ?? 0) < 0));
    if (badItem) {
      setError(!(Number(badItem.qty) > 0)
        ? `Enter a quantity greater than 0 for "${badItem.name.trim()}"`
        : `The budget for "${badItem.name.trim()}" cannot be negative`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        budgetTotal: form.budgetTotal ? Number(form.budgetTotal) : undefined,
        dueDate: form.dueDate || undefined,
        responsibleId: form.responsibleId || undefined,
        approverId: form.approverId || undefined,
        // '' clears it on an edit; on a new PR '' and null both mean no agency
        agencyId: form.agencyId || null,
        items: items.filter((i) => i.name.trim()),
      };
      if (isEdit && id) {
        await api.patch(`/pr/${id}`, payload);
        if (pending.length) await uploadPending(id);
      } else {
        const res = await api.post<{ id: string }>('/pr', payload);
        // The request has to exist before a file can hang off it, so the files chosen on this form
        // are held until it does and sent straight after. Management's note was that attachments
        // only worked after saving; this keeps that true of the server and untrue of the person.
        if (pending.length) await uploadPending(res.data.id);
        draft.clear();
        // the form gives way to what it made: Back from the request goes where the form was opened from
        navigate(`/pr/${res.data.id}`, { replace: true });
        return;
      }
      navigate(`/pr/${id}`, { replace: true });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const totalBudget = items.reduce((s, i) => s + (i.budget ?? 0) * (i.qty ?? 0), 0);

  return (
    <Box p={3} maxWidth={900} mx="auto">
      <PageBreadcrumbs items={[{ label: 'PR Tracking', to: '/pr' }, { label: isEdit ? 'Edit PR' : 'New PR' }]} />
      <Box display="flex" alignItems="center" gap={1} mb={3}>
        <Tooltip title="Back to PR Tracking">
          <IconButton aria-label="Back to PR Tracking" onClick={guard(backToPr)}><ArrowBack /></IconButton>
        </Tooltip>
        <Typography variant="h5" fontWeight={700}>{isEdit ? t('prt.edit') : t('prt.create')}</Typography>
      </Box>

      {showRestore && (
        <Alert severity="info" sx={{ mb: 2 }}
          action={<>
            <Button color="inherit" size="small" onClick={() => { if (draft.saved) { setForm({ ...EMPTY_PR_FORM, ...draft.saved.form }); setItems(draft.saved.items?.length ? draft.saved.items : [{ ...EMPTY_ITEM }]); } setDraftHandled(true); }}>Restore</Button>
            <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
          </>}>
          You have an unsaved purchase request draft from before.
        </Alert>
      )}
      {loadError && id && <LoadError what="this purchase request" error={loadError} onRetry={() => fetchPr(id)} />}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {pickerError && <Alert severity="warning" sx={{ mb: 2 }}>{pickerError}</Alert>}

      {/* General Info */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={2}>General Information</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField label={t('prt.title')} value={form.title} onChange={(e) => setF('title', e.target.value)} fullWidth required
              error={!!fieldErrors.title} helperText={fieldErrors.title} />
          </Grid>
          <Grid item xs={12} sm={3}>
            <FormControl fullWidth required error={!!fieldErrors.department}>
              <InputLabel>{t('prt.department')}</InputLabel>
              <Select value={form.department} label={t('prt.department')} onChange={(e) => setF('department', e.target.value)}>
                {DEPARTMENTS.map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
              </Select>
              {fieldErrors.department && <FormHelperText>{fieldErrors.department}</FormHelperText>}
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={3}>
            <FormControl fullWidth required error={!!fieldErrors.prType}>
              <InputLabel>{t('prt.type')}</InputLabel>
              <Select value={form.prType} label={t('prt.type')} onChange={(e) => setF('prType', e.target.value)}>
                {PR_TYPES.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
              </Select>
              {fieldErrors.prType && <FormHelperText>{fieldErrors.prType}</FormHelperText>}
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={3}>
            <FormControl fullWidth>
              <InputLabel>{t('prt.priority')}</InputLabel>
              <Select value={form.priority} label={t('prt.priority')} onChange={(e) => setF('priority', e.target.value)}>
                <MenuItem value="low">{t('prt.priorityLow')}</MenuItem>
                <MenuItem value="medium">{t('prt.priorityMedium')}</MenuItem>
                <MenuItem value="high">{t('prt.priorityHigh')}</MenuItem>
                <MenuItem value="urgent">{t('prt.priorityUrgent')}</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={3}>
            <TextField label={t('prt.dueDate')} type="date" value={form.dueDate} onChange={(e) => setF('dueDate', e.target.value)} fullWidth InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid item xs={12} sm={3}>
            <TextField label={`${t('prt.budget')} (Total)`} type="number" value={form.budgetTotal} onChange={(e) => setF('budgetTotal', e.target.value)} fullWidth InputProps={{ inputProps: { min: 0 } }}
              error={!!fieldErrors.budgetTotal} helperText={fieldErrors.budgetTotal} />
          </Grid>
          <Grid item xs={12} sm={3}>
            <FormControl fullWidth>
              <InputLabel>{t('prt.responsible')}</InputLabel>
              <Select value={form.responsibleId} label={t('prt.responsible')} onChange={(e) => setF('responsibleId', e.target.value)}>
                <MenuItem value="">— Not specified —</MenuItem>
                {employees.filter((e) => e.isActive !== false).map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
                {form.responsibleId && !employees.some((e) => e.id === form.responsibleId) && (
                  <MenuItem value={form.responsibleId}>{current.responsible?.name ?? 'Current person'} (no longer listed)</MenuItem>
                )}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={3}>
            <FormControl fullWidth>
              <InputLabel>{t('prt.approver')}</InputLabel>
              <Select value={form.approverId} label={t('prt.approver')} onChange={(e) => setF('approverId', e.target.value)}>
                <MenuItem value="">— Not specified —</MenuItem>
                {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
                {form.approverId && !users.some((u) => u.id === form.approverId) && (
                  <MenuItem value={form.approverId}>{current.approver?.name ?? 'Current approver'} (cannot approve now)</MenuItem>
                )}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6}>
            {/* Optional (owner, 2026-11-18): the agency this purchase is for, shown on the PR list. */}
            <Autocomplete
              options={agencies}
              value={agencies.find((a) => a.id === form.agencyId)
                ?? (form.agencyId ? { id: form.agencyId, code: '', name: 'Current agency (not in your list)' } : null)}
              onChange={(_, a) => setF('agencyId', a?.id ?? '')}
              getOptionLabel={(a) => (a.code ? `${a.name} · ${a.code}` : a.name)}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Agency (optional)" placeholder="No agency" />}
            />
          </Grid>
          <Grid item xs={12}>
            <TextField label={t('prt.description')} value={form.description} onChange={(e) => setF('description', e.target.value)} fullWidth multiline rows={3} />
          </Grid>
          <Grid item xs={12}>
            <TextField label={t('prt.note')} value={form.note} onChange={(e) => setF('note', e.target.value)} fullWidth multiline rows={2} />
          </Grid>
        </Grid>
      </Paper>

      {/* Line Items */}
      <Paper sx={{ p: 3, mb: 2, overflowX: 'auto' }}>
        <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
          <Typography variant="subtitle1" fontWeight={700}>{t('prt.items')}</Typography>
          <Button startIcon={<Add />} size="small" onClick={addItem}>{t('prt.addItem')}</Button>
        </Box>
        {/* wide enough for every column: on a narrow screen the Paper scrolls sideways instead of squeezing the name to nothing */}
        <Table size="small" sx={{ minWidth: 1150 }}>
          <TableHead>
            <TableRow sx={{ bgcolor: 'action.hover' }}>
              <TableCell sx={{ width: 150 }}>{t('prt.itemCode')}</TableCell>
              <TableCell sx={{ width: '30%' }}>{t('prt.itemName')}</TableCell>
              <TableCell>Details</TableCell>
              <TableCell sx={{ width: 80 }}>{t('prt.qty')}</TableCell>
              <TableCell sx={{ width: 100 }}>{t('prt.unit')}</TableCell>
              <TableCell sx={{ width: 130 }}>{t('prt.itemBudget')} (THB)</TableCell>
              <TableCell sx={{ width: 130 }}>{t('prt.neededBy')}</TableCell>
              <TableCell sx={{ width: 150 }}>Receive into</TableCell>
              <TableCell sx={{ width: 40 }} />
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((item, i) => (
              <TableRow key={i}>
                <TableCell>
                  <Autocomplete
                    freeSolo size="small" options={stockItems}
                    slotProps={{ popper: { style: { minWidth: 280 }, placement: 'bottom-start' } }}
                    getOptionLabel={(o) => (typeof o === 'string' ? o : o.code)}
                    renderOption={(props, o) => <li {...props} key={o.code}>{o.code} · {o.name}</li>}
                    filterOptions={(opts, s) => {
                      const q = s.inputValue.trim().toLowerCase();
                      return (q ? opts.filter((o) => o.code.toLowerCase().includes(q) || o.name.toLowerCase().includes(q)) : opts).slice(0, 50);
                    }}
                    inputValue={item.itemCode ?? ''}
                    onInputChange={(_, v, reason) => { if (reason !== 'reset') setItem(i, 'itemCode', v); }}
                    onChange={(_, v) => {
                      if (v && typeof v !== 'string') {
                        // picking a stock item fills the name too, unless one is already written
                        setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, itemCode: v.code, name: it.name.trim() ? it.name : v.name } : it));
                      }
                    }}
                    renderInput={(params) => <TextField {...params} placeholder="Code" inputProps={{ ...params.inputProps, maxLength: 64, 'aria-label': `Item code ${i + 1}` }} />}
                  />
                </TableCell>
                <TableCell><TextField size="small" fullWidth value={item.name} onChange={(e) => setItem(i, 'name', e.target.value)} placeholder="Item name *" /></TableCell>
                <TableCell><TextField size="small" fullWidth value={item.detail ?? ''} onChange={(e) => setItem(i, 'detail', e.target.value)} /></TableCell>
                <TableCell><TextField size="small" type="number" value={item.qty} onChange={(e) => setItem(i, 'qty', Number(e.target.value))} inputProps={{ min: 0.01, step: 0.01 }} /></TableCell>
                <TableCell>
                  <Select size="small" value={item.unit} onChange={(e) => setItem(i, 'unit', e.target.value)} fullWidth>
                    {UNITS.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                  </Select>
                </TableCell>
                <TableCell><TextField size="small" type="number" value={item.budget ?? ''} onChange={(e) => setItem(i, 'budget', Number(e.target.value))} inputProps={{ min: 0 }} /></TableCell>
                <TableCell><TextField size="small" type="date" value={item.neededBy ?? ''} onChange={(e) => setItem(i, 'neededBy', e.target.value)} InputLabelProps={{ shrink: true }} /></TableCell>
                <TableCell>
                  <Select size="small" fullWidth displayEmpty value={item.stockLocationId ?? ''} onChange={(e) => setItem(i, 'stockLocationId', e.target.value)}>
                    <MenuItem value=""><em>None</em></MenuItem>
                    {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
                  </Select>
                </TableCell>
                <TableCell><IconButton size="small" aria-label={`Remove item ${i + 1}`} title="Remove item" onClick={() => removeItem(i)} disabled={items.length === 1}><Delete fontSize="small" /></IconButton></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {totalBudget > 0 && (
          <Box mt={1} textAlign="right">
            <Typography variant="body2" color="text.secondary">
              Total item budget: <strong>{formatMoney(totalBudget)}</strong>
            </Typography>
          </Box>
        )}
      </Paper>

      {/*
        Files chosen while writing the request (owner, 2026-10-02 — stage 2). They are sent as soon
        as Save succeeds. Until October 2026 a file could only be added after saving, which meant
        leaving the form and coming back for the quote you already had open.
      */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: pending.length ? 1 : 0 }}>
          <Typography variant="subtitle2" fontWeight={700}>
            Photos and files{pending.length ? ` (${pending.length})` : ''}
          </Typography>
          <Box sx={{ flexGrow: 1 }} />
          <Button component="label" size="small" variant="outlined" startIcon={<AttachFile />}>
            Attach
            <input hidden multiple type="file" onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              setPending((p) => [...p, ...picked]);
            }} />
          </Button>
        </Stack>
        {pending.length === 0 ? (
          <Typography variant="caption" color="text.disabled">
            A quote, a photo of the item, anything that supports the request. They are uploaded when you save.
          </Typography>
        ) : (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {pending.map((f, i) => (
              <Chip key={`${f.name}-${i}`} size="small" icon={<AttachFile />} label={f.name}
                onDelete={() => setPending((p) => p.filter((_, idx) => idx !== i))} />
            ))}
          </Stack>
        )}
      </Paper>

      {/* Actions */}
      <Box display="flex" gap={2} justifyContent="flex-end">
        <Button variant="outlined" onClick={guard(() => navigate('/pr'))}>Cancel</Button>
        <Button variant="contained" startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save />} onClick={handleSubmit} disabled={saving}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </Box>
    </Box>
  );
}
