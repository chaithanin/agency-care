import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Link, MenuItem, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { TableSkeletonBlock } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import TablePager from '../../components/TablePager';
import { toast } from '../../components/toast';
import { formatDateTime } from '../../utils/format';
import { originLabel, type Kind } from './onlineLeads';
import { APPLY_CHUNK, chunks, type ApplyResult, type Proposal } from './onlineRules';

/**
 * Online Leads → Propose sellers (2026-12-10): whom each lead in "No seller yet" would go to by the
 * online rules, oldest first. A manager unticks what should not go, and applies. Nothing is written
 * before that; the server decides each lead again when it is applied, and leaves one somebody else
 * gave a seller in the meantime.
 */
export default function ProposeDialog({ open, kind, onClose, onApplied }: { open: boolean; kind: Kind; onClose: () => void; onApplied: () => void }) {
  const [p, setP] = useState<Proposal | null>(null);
  const [error, setError] = useState('');
  const [off, setOff] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(50);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const load = () => {
    setError(''); setP(null); setOff(new Set()); setPage(0);
    api.get<Proposal>('/online-sale/rules/proposal', { params: { kind } }).then((r) => setP(r.data)).catch((e) => setError(errMsg(e)));
  };
  useEffect(() => { if (open) load(); }, [open, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const givable = useMemo(() => (p?.rows ?? []).filter((r) => r.employeeId), [p]);
  const shown = useMemo(() => (p?.rows ?? []).filter((r) => !group || r.group === group), [p, group]);
  const pageRows = shown.slice(page * size, page * size + size);
  const chosen = givable.filter((r) => !off.has(r.id));
  const groups = useMemo(() => [...new Map((p?.rows ?? []).map((r) => [r.group, r.groupLabel])).entries()], [p]);
  // what each person already holds, and what they would get now
  const perPerson = useMemo(() => {
    const out = new Map((p?.load ?? []).map((l) => [l.id, { id: l.id, name: l.name, before: l.before, now: 0 }]));
    for (const r of chosen) {
      const x = out.get(r.employeeId!) ?? { id: r.employeeId!, name: r.employeeName ?? '', before: 0, now: 0 };
      x.now++; out.set(x.id, x);
    }
    return [...out.values()].filter((x) => x.now || x.before).sort((a, b) => b.now - a.now || a.name.localeCompare(b.name));
  }, [p, chosen]);
  const shownGivable = shown.filter((r) => r.employeeId);
  const allShownOn = shownGivable.length > 0 && shownGivable.every((r) => !off.has(r.id));
  const setShown = (on: boolean) => setOff((o) => { const n = new Set(o); for (const r of shownGivable) { if (on) n.delete(r.id); else n.add(r.id); } return n; });
  const toggle = (id: string) => setOff((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const apply = async () => {
    if (!p || !chosen.length) return;
    const parts = chunks(chosen.map((r) => ({ leadId: r.id, employeeId: r.employeeId! })), APPLY_CHUNK);
    const sum = { assigned: 0, changed: 0, taken: 0 };
    setProgress({ done: 0, total: chosen.length });
    try {
      for (const rows of parts) {
        const r = await api.post<ApplyResult>('/online-sale/rules/apply', { version: p.version, rows });
        sum.assigned += r.data.assigned; sum.changed += r.data.changed; sum.taken += r.data.taken;
        setProgress((x) => (x ? { ...x, done: x.done + rows.length } : x));
      }
      const left = sum.changed + sum.taken;
      toast.success(`${sum.assigned.toLocaleString('en-US')} given by the online rules${left ? `; ${left} left (somebody gave them a seller, or they changed since)` : ''}. Each seller was told.`);
      onApplied(); onClose();
    } catch (e) {
      // what was applied before the error stays applied; the list is read again
      toast.error(`${sum.assigned ? `${sum.assigned} were given, then: ` : ''}${errMsg(e)}`);
      onApplied(); load();
    } finally { setProgress(null); }
  };

  const busy = !!progress;
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Propose sellers for {kind === 'lead' ? 'leads' : 'message contacts'} without one</DialogTitle>
      <DialogContent dividers>
        {error ? <LoadError what="the proposal" error={error} onRetry={load} /> : !p ? <TableSkeletonBlock cols={5} /> : (
          <Stack gap={1.5}>
            <Typography variant="body2" color="text.secondary">
              {p.waiting.toLocaleString('en-US')} without a seller now. {p.rows.length.toLocaleString('en-US')} proposed below, oldest first
              {p.closed ? `; ${p.closed} closed ones are left out` : ''}. Shared leads go to whoever in the team holds the fewest online leads of the
              last {p.loadDays} days, counting each one proposed here.
            </Typography>
            {p.capped && <Alert severity="info">More are waiting than one proposal holds. Apply these, then propose again for the rest.</Alert>}
            {p.rows.length > givable.length && (
              <Alert severity="warning">{(p.rows.length - givable.length).toLocaleString('en-US')} cannot be given: nobody in the online team can be given leads. Check the team in Rules.</Alert>
            )}

            {perPerson.length > 0 && (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ maxWidth: 520 }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <TableCell>Person</TableCell><TableCell align="right">Hold now ({p.loadDays} days)</TableCell><TableCell align="right">Would get</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {perPerson.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell><StaffName name={x.name} employeeId={x.id} /></TableCell>
                        <TableCell align="right">{x.before.toLocaleString('en-US')}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>{x.now.toLocaleString('en-US')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}

            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
              <TextField select size="small" label="Group" value={group} onChange={(e) => { setGroup(e.target.value); setPage(0); }}
                SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ width: 220 }}>
                <MenuItem value="">All groups ({p.rows.length.toLocaleString('en-US')})</MenuItem>
                {groups.map(([k, label]) => <MenuItem key={k} value={k}>{label} ({p.rows.filter((r) => r.group === k).length.toLocaleString('en-US')})</MenuItem>)}
              </TextField>
              <Typography variant="body2" color="text.secondary">{chosen.length.toLocaleString('en-US')} ticked to give</Typography>
            </Stack>

            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={{ minWidth: 820, '& td': { verticalAlign: 'top' } }}>
                <TableHead>
                  <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                    <TableCell padding="checkbox">
                      <Checkbox size="small" checked={allShownOn} indeterminate={!allShownOn && shownGivable.some((r) => !off.has(r.id))} disabled={busy}
                        onChange={() => setShown(!allShownOn)} inputProps={{ 'aria-label': 'Tick every lead shown' }} />
                    </TableCell>
                    <TableCell>Customer</TableCell>
                    <TableCell>Group, and why</TableCell>
                    <TableCell>Would go to</TableCell>
                    <TableCell>Rule</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell padding="checkbox">
                        <Checkbox size="small" checked={!!r.employeeId && !off.has(r.id)} disabled={!r.employeeId || busy} onChange={() => toggle(r.id)}
                          inputProps={{ 'aria-label': `Give ${r.name}` }} />
                      </TableCell>
                      <TableCell>
                        <Link component={RouterLink} to={`/customers/${r.id}`} fontWeight={700}>{r.name}</Link>
                        <Typography variant="body2" color="text.secondary">{originLabel(r.origin)} · {formatDateTime(r.arrivedAt)}</Typography>
                      </TableCell>
                      <TableCell><Typography variant="body2" fontWeight={700}>{r.groupLabel}</Typography><Typography variant="body2" color="text.secondary">{r.why}</Typography></TableCell>
                      <TableCell>{r.employeeId ? <StaffName name={r.employeeName} employeeId={r.employeeId} /> : <Typography variant="body2" color="error.main">Nobody</Typography>}</TableCell>
                      <TableCell>
                        <Typography variant="body2">{r.rule}</Typography>
                        {r.note && <Typography variant="body2" color="warning.main">{r.note}</Typography>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!pageRows.length && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary">Nothing without a seller here.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              <TablePager count={shown.length} page={page} rowsPerPage={size} onPageChange={(_, n) => setPage(n)} onRowsPerPageChange={(e) => { setSize(Number(e.target.value)); setPage(0); }} />
            </Box>
            {progress && (
              <Box>
                <Typography variant="body2" mb={0.5}>Giving {progress.done.toLocaleString('en-US')} of {progress.total.toLocaleString('en-US')}…</Typography>
                <LinearProgress variant="determinate" value={progress.total ? (progress.done / progress.total) * 100 : 0} />
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={apply} disabled={busy || !chosen.length}>Give {chosen.length.toLocaleString('en-US')} by the rules</Button>
      </DialogActions>
    </Dialog>
  );
}
