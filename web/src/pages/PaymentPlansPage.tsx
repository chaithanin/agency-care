import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton,
  MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip,
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import { paymentsApi, type PlanMaster, type PlanMasterItem } from '../api/payments';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import SearchField, { useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatMoney } from '../utils/format';

// Phase 2 — the payment plan masters marketing maintains, one or more per project.
// Editing one here changes the master ONLY: a deal keeps the snapshot it was given the day its
// schedule was created, which is why a plan can be revised without disturbing signed contracts.

const KINDS = ['booking', 'contract', 'deposit', 'down_payment', 'installment', 'transfer', 'other'];

const blankItem = (seq: number): PlanMasterItem => ({
  seq,
  label: '',
  kind: 'installment',
  amountType: 'fixed',
  amount: null,
  percent: null,
  dueBasis: 'anchor',
  dueOffsetDays: 0,
  dueOffsetMonths: 0,
  repeat: 1,
  repeatEveryMonths: 1,
});

export default function PaymentPlansPage() {
  const { user } = useAuth();
  const canEdit = ['manager', 'admin', 'super_admin'].includes(String(user?.role));

  const [plans, setPlans] = useState<PlanMaster[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<PlanMaster | 'new' | null>(null);

  // Milestone labels are searchable, because a plan is usually remembered by what is in it - "the
  // one with 24 instalments" - rather than by the name someone typed when creating it.
  const { query, setQuery, filter, active: searching } = useTextFilter<PlanMaster>(
    (p) => [p.name, p.description, p.projectName, ...(p.items ?? []).map((i) => i.label)], '', 'paymentPlans.q',
  );
  const shown = filter(plans);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, pr] = await Promise.all([
        paymentsApi.plans({ includeInactive: true }),
        api.get<{ id: string; name: string }[]>('/projects').then((r) => r.data).catch(() => []),
      ]);
      setPlans(p);
      setProjects(pr ?? []);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const retire = async (plan: PlanMaster) => {
    const ok = await confirmAction({
      title: `Retire "${plan.name}"?`,
      message: 'It stops being offered on new deals. Deals already following it are not affected — they keep their own copy.',
      confirmLabel: 'Retire plan',
      destructive: true,
    });
    if (!ok) return;
    try {
      await paymentsApi.deactivatePlan(plan.id);
      toast.success('Plan retired');
      void load();
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'That plan could not be retired.');
    }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Payment Plans</Typography>
          <Typography variant="body2" color="text.secondary">
            The milestone plans a project sells on. A deal takes a copy — editing a plan here never changes a live schedule.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <SearchField value={query} onChange={setQuery}
            placeholder="Search plan, project or milestone" width={300} />
          {searching && (
            <Typography variant="caption" color="text.secondary">{shown.length} of {plans.length}</Typography>
          )}
          {canEdit && (
            <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setEditing('new')}>New plan</Button>
          )}
        </Stack>
      </Stack>

      {error ? (
        <LoadError what="the payment plans" error={error} onRetry={load} />
      ) : loading ? (
        <ListSkeleton rows={4} />
      ) : !plans.length ? (
        <EmptyState
          title="No payment plans yet"
          message="Add the milestones a project sells on — booking, contract, down payment, instalments and transfer."
          onCreate={canEdit ? () => setEditing('new') : undefined}
          createLabel="New plan"
        />
      ) : !shown.length ? (
        // There ARE plans; none match the text. The message above would claim there are none.
        <EmptyState
          title={`No plan matches “${query}”`}
          message="The search looks at the plan name, its description, its project and the label of every milestone in it."
          onCreate={() => setQuery('')}
          createLabel="Clear search"
        />
      ) : (
        <Stack spacing={2}>
          {shown.map((plan) => (
            <Paper key={plan.id} variant="outlined" sx={{ p: 2, opacity: plan.isActive ? 1 : 0.6 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Typography variant="subtitle1" fontWeight={700}>{plan.name}</Typography>
                  {plan.projectName && <Chip size="small" variant="outlined" label={plan.projectName} />}
                  {!plan.isActive && <Chip size="small" label="Retired" />}
                </Stack>
                {canEdit && (
                  <Stack direction="row" spacing={0.5}>
                    <Tooltip title="Edit"><IconButton size="small" onClick={() => setEditing(plan)}><EditRoundedIcon fontSize="small" /></IconButton></Tooltip>
                    {plan.isActive && (
                      <Tooltip title="Retire"><IconButton size="small" onClick={() => retire(plan)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></Tooltip>
                    )}
                  </Stack>
                )}
              </Stack>
              {plan.description && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{plan.description}</Typography>}
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>#</TableCell>
                    <TableCell>Milestone</TableCell>
                    <TableCell>Amount</TableCell>
                    <TableCell>Due</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {plan.items.map((it) => (
                    <TableRow key={it.id ?? it.seq}>
                      <TableCell>{it.seq}</TableCell>
                      <TableCell>{it.label}{(it.repeat ?? 1) > 1 ? ` × ${it.repeat}` : ''}</TableCell>
                      <TableCell>
                        {it.amountType === 'percent' ? `${it.percent}% of contract`
                          : it.amountType === 'remaining' ? 'Whatever is left'
                          : `${formatMoney(it.amount ?? 0)} THB`}
                      </TableCell>
                      <TableCell>{describeDue(it)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          ))}
        </Stack>
      )}

      <PlanEditor
        open={!!editing}
        plan={editing === 'new' ? null : editing}
        projects={projects}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); void load(); }}
      />
    </Box>
  );
}

function describeDue(it: PlanMasterItem): string {
  if (it.dueBasis === 'fixed_date') return it.dueDate ? String(it.dueDate).slice(0, 10) : 'A fixed date';
  const parts: string[] = [];
  if (it.dueOffsetMonths) parts.push(`${it.dueOffsetMonths} month${it.dueOffsetMonths > 1 ? 's' : ''}`);
  if (it.dueOffsetDays) parts.push(`${it.dueOffsetDays} day${it.dueOffsetDays > 1 ? 's' : ''}`);
  const base = parts.length ? `${parts.join(' ')} after the contract date` : 'On the contract date';
  return (it.repeat ?? 1) > 1 ? `${base}, then every ${it.repeatEveryMonths ?? 1} month(s)` : base;
}

function PlanEditor({ open, plan, projects, onClose, onSaved }: {
  open: boolean;
  plan: PlanMaster | null;
  projects: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [items, setItems] = useState<PlanMasterItem[]>([blankItem(1)]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProjectId(plan?.projectId ?? '');
    setName(plan?.name ?? '');
    setDescription(plan?.description ?? '');
    setItems(plan?.items?.length ? plan.items.map((i) => ({ ...i })) : [blankItem(1)]);
  }, [open, plan]);

  const set = (i: number, patch: Partial<PlanMasterItem>) =>
    setItems((list) => list.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));

  const save = async () => {
    setSaving(true);
    try {
      const clean = items.map((it, i) => ({ ...it, seq: i + 1 }));
      if (plan) await paymentsApi.updatePlan(plan.id, { name, description, items: clean });
      else await paymentsApi.createPlan({ projectId, name, description, items: clean });
      toast.success(plan ? 'Plan updated' : 'Plan created');
      onSaved();
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'That plan could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const valid = !!name.trim() && (!!plan || !!projectId) && items.every((it) => it.label.trim());

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{plan ? `Edit ${plan.name}` : 'New payment plan'}</DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={5}>
            <TextField
              select required fullWidth size="small" label="Project" value={projectId}
              onChange={(e) => setProjectId(e.target.value)} disabled={!!plan}
              helperText={plan ? 'A plan stays with its project.' : undefined}
            >
              {projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={7}>
            <TextField required fullWidth size="small" label="Plan name" value={name} onChange={(e) => setName(e.target.value)} />
          </Grid>
          <Grid item xs={12}>
            <TextField fullWidth size="small" label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Grid>
        </Grid>

        {plan && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Deals already following this plan keep their own copy — nothing you change here reaches them.
          </Alert>
        )}

        <Stack spacing={1.5}>
          {items.map((it, i) => (
            <Paper key={i} variant="outlined" sx={{ p: 1.5 }}>
              <Grid container spacing={1.5} alignItems="center">
                <Grid item xs={12} sm={3}>
                  <TextField
                    required fullWidth size="small" label={`Milestone ${i + 1}`} value={it.label}
                    onChange={(e) => set(i, { label: e.target.value })}
                  />
                </Grid>
                <Grid item xs={6} sm={2}>
                  <TextField select fullWidth size="small" label="Type" value={it.kind} onChange={(e) => set(i, { kind: e.target.value })}>
                    {KINDS.map((k) => <MenuItem key={k} value={k}>{k.replace(/_/g, ' ')}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={6} sm={2}>
                  <TextField
                    select fullWidth size="small" label="Amount is" value={it.amountType}
                    onChange={(e) => set(i, { amountType: e.target.value as PlanMasterItem['amountType'] })}
                  >
                    <MenuItem value="fixed">A fixed sum</MenuItem>
                    <MenuItem value="percent">% of contract</MenuItem>
                    <MenuItem value="remaining">Whatever is left</MenuItem>
                  </TextField>
                </Grid>
                <Grid item xs={6} sm={2}>
                  {it.amountType === 'fixed' && (
                    <TextField
                      fullWidth size="small" type="number" label="Amount (THB)" value={it.amount ?? ''}
                      onChange={(e) => set(i, { amount: Number(e.target.value) })}
                    />
                  )}
                  {it.amountType === 'percent' && (
                    <TextField
                      fullWidth size="small" type="number" label="Percent" value={it.percent ?? ''}
                      onChange={(e) => set(i, { percent: Number(e.target.value) })}
                    />
                  )}
                </Grid>
                <Grid item xs={6} sm={2}>
                  <TextField
                    fullWidth size="small" type="number" label="Repeat" value={it.repeat ?? 1}
                    onChange={(e) => set(i, { repeat: Math.max(Number(e.target.value), 1) })}
                    helperText="Monthly instalments"
                  />
                </Grid>
                <Grid item xs={6} sm={1}>
                  <IconButton
                    size="small" aria-label="Remove milestone"
                    onClick={() => setItems((l) => (l.length > 1 ? l.filter((_, idx) => idx !== i) : l))}
                  >
                    <DeleteOutlineRoundedIcon fontSize="small" />
                  </IconButton>
                </Grid>
                <Grid item xs={6} sm={3}>
                  <TextField
                    fullWidth size="small" type="number" label="Months after contract" value={it.dueOffsetMonths ?? 0}
                    onChange={(e) => set(i, { dueOffsetMonths: Number(e.target.value) })}
                  />
                </Grid>
                <Grid item xs={6} sm={3}>
                  <TextField
                    fullWidth size="small" type="number" label="Days after contract" value={it.dueOffsetDays ?? 0}
                    onChange={(e) => set(i, { dueOffsetDays: Number(e.target.value) })}
                  />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth size="small" label="Note" value={it.note ?? ''} onChange={(e) => set(i, { note: e.target.value })} />
                </Grid>
              </Grid>
            </Paper>
          ))}
          <Button
            size="small" startIcon={<AddRoundedIcon />}
            onClick={() => setItems((l) => [...l, blankItem(l.length + 1)])}
            sx={{ alignSelf: 'flex-start' }}
          >
            Add milestone
          </Button>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" disabled={!valid || saving} onClick={save}>
          {saving ? 'Saving…' : plan ? 'Save plan' : 'Create plan'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
