import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import PersonChip from './PersonChip';
import LoadError from './LoadError';

/**
 * Monthly targets per seller (owner, 2026-12-05: "option to add target for sales target, agency
 * visit target, call target, and the performance of sellers once we set up the target it can
 * calculate for the summary reports").
 *
 * Reads `GET /manager-report/targets?period=` and saves each changed row with
 * `POST /kpi/target/:employeeId?period=` - the route the KPI page already used for the visit and
 * sales targets, now with the call target beside them. Rows are saved one by one rather than through
 * `target-bulk`, because the bulk route counts a seller as updated even when the save failed; here
 * a row that did not save says so and keeps what was typed.
 *
 * "Fill the ticked rows" only copies numbers into the form. Nothing is saved until Save, so a
 * manager can fill five sellers the same and then change one of them before saving.
 */

type TargetRow = {
  employeeId: string; name: string; code: string | null; position: string | null; photoUrl: string | null;
  salesTarget: number | null; visitTarget: number | null; callTarget: number | null; updatedAt: string | null;
};
type Field = 'salesTarget' | 'visitTarget' | 'callTarget';
const FIELDS: { key: Field; label: string; hint: string }[] = [
  { key: 'salesTarget', label: 'Sales (฿)', hint: 'Rooms booked in Mango this month at the net price, as Deals Closed on CRM 360.' },
  { key: 'visitTarget', label: 'Agency visits', hint: 'Visits done this month that are not calls or texts, as the KPI page counts them.' },
  { key: 'callTarget', label: 'Calls', hint: 'Call plans done with a report this month.' },
];

/** What is in a box, as the server will read it: '' clears, a number sets, anything else is refused. */
function parseBox(s: string): { ok: boolean; value: number | null } {
  const t = s.replace(/,/g, '').trim();
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? { ok: true, value: n } : { ok: false, value: null };
}
const boxOf = (v: number | null) => (v === null || v === undefined ? '' : String(v));

export default function SellerTargetsDialog({ open, period: initialPeriod, onClose, onSaved }: {
  open: boolean; period: string; onClose: () => void; onSaved: () => void;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [rows, setRows] = useState<TargetRow[] | null>(null);
  const [form, setForm] = useState<Record<string, Record<Field, string>>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [fill, setFill] = useState<Record<Field, string>>({ salesTarget: '', visitTarget: '', callTarget: '' });
  const [loadErr, setLoadErr] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ saved: number; failed: { name: string; error: string }[] } | null>(null);

  useEffect(() => { if (open) setPeriod(initialPeriod); }, [open, initialPeriod]);
  useEffect(() => {
    if (!open || !/^\d{4}-\d{2}$/.test(period)) return;
    setRows(null); setLoadErr(''); setResult(null);
    api.get<{ period: string; sellers: TargetRow[] }>('/manager-report/targets', { params: { period } })
      .then((r) => {
        setRows(r.data.sellers);
        setForm(Object.fromEntries(r.data.sellers.map((s) => [s.employeeId, {
          salesTarget: boxOf(s.salesTarget), visitTarget: boxOf(s.visitTarget), callTarget: boxOf(s.callTarget),
        }])));
        setTicked(new Set());
      })
      .catch((e) => { setRows([]); setLoadErr(errMsg(e)); });
  }, [open, period, reload]);

  // a row is changed when any box differs from what the server holds
  const changed = useMemo(() => (rows ?? []).filter((s) => FIELDS.some((f) => {
    const p = parseBox(form[s.employeeId]?.[f.key] ?? '');
    return !p.ok || p.value !== (s[f.key] ?? null);
  })), [rows, form]);
  const invalid = changed.filter((s) => FIELDS.some((f) => !parseBox(form[s.employeeId]?.[f.key] ?? '').ok));

  const setBox = (id: string, key: Field, v: string) => setForm((f) => ({ ...f, [id]: { ...f[id], [key]: v } }));
  const allTicked = !!rows?.length && ticked.size === rows.length;
  const fillTicked = () => {
    setForm((f) => {
      const n = { ...f };
      for (const id of ticked) {
        n[id] = { ...n[id] };
        for (const fld of FIELDS) if (fill[fld.key].trim() !== '') n[id][fld.key] = fill[fld.key].trim();
      }
      return n;
    });
  };

  const save = async () => {
    if (!rows || invalid.length) return;
    setSaving(true); setResult(null);
    const outcomes = await Promise.allSettled(changed.map((s) => {
      const body: Record<string, number | null> = {};
      for (const f of FIELDS) {
        const p = parseBox(form[s.employeeId]?.[f.key] ?? '');
        if (p.value !== (s[f.key] ?? null)) body[f.key] = p.value;
      }
      return api.post(`/kpi/target/${s.employeeId}`, body, { params: { period } });
    }));
    const failed = outcomes
      .map((o, i) => (o.status === 'rejected' ? { name: changed[i].name, error: errMsg(o.reason) } : null))
      .filter(Boolean) as { name: string; error: string }[];
    setSaving(false);
    setResult({ saved: outcomes.length - failed.length, failed });
    if (outcomes.length - failed.length > 0) onSaved();
    if (!failed.length) setReload((n) => n + 1);
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography sx={{ fontSize: 22, fontWeight: 800 }}>Monthly targets</Typography>
        <Typography variant="body2" color="text.secondary">
          Sales, agency visit and call targets for each seller. They are the same targets the KPI page shows; the Manager Report measures the month against them.
        </Typography>
        <Tooltip title="Close"><IconButton onClick={onClose} disabled={saving} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
          <TextField label="Month" type="month" size="small" value={period} onChange={(e) => setPeriod(e.target.value)}
            InputLabelProps={{ shrink: true }} sx={{ width: 200, flexShrink: 0 }} disabled={saving} />
          <Typography variant="body2" color="text.secondary">
            {FIELDS.map((f) => `${f.label}: ${f.hint}`).join(' · ')}
          </Typography>
        </Stack>

        {loadErr && <LoadError what="the targets" error={loadErr} compact onRetry={() => setReload((n) => n + 1)} />}
        {!rows && !loadErr && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
        {rows && !loadErr && (
          <>
            {/* the same numbers for several sellers at once (the KPI spec: "for each seller or few sellers") */}
            <Box sx={{ p: 1.5, mb: 1.5, border: '1px dashed', borderColor: 'divider', borderRadius: 1.5 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
                Same targets for the ticked sellers ({ticked.size})
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                {FIELDS.map((f) => (
                  <TextField key={f.key} size="small" label={f.label} value={fill[f.key]} inputProps={{ inputMode: 'decimal' }}
                    onChange={(e) => setFill((x) => ({ ...x, [f.key]: e.target.value }))} sx={{ width: { sm: 160 } }} />
                ))}
                <Button variant="outlined" onClick={fillTicked} disabled={!ticked.size || FIELDS.every((f) => !fill[f.key].trim())}>
                  Fill the ticked rows
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">Fills the boxes below only. Nothing is saved until you press Save.</Typography>
            </Box>

            <TableContainer sx={{ maxHeight: 460 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox checked={allTicked} indeterminate={ticked.size > 0 && !allTicked} inputProps={{ 'aria-label': 'Tick every seller' }}
                        onChange={() => setTicked(allTicked ? new Set() : new Set(rows.map((r) => r.employeeId)))} />
                    </TableCell>
                    <TableCell>Seller</TableCell>
                    {FIELDS.map((f) => <TableCell key={f.key} align="right">{f.label}</TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((s) => {
                    const isChanged = changed.includes(s);
                    return (
                      <TableRow key={s.employeeId} hover selected={isChanged}>
                        <TableCell padding="checkbox">
                          <Checkbox checked={ticked.has(s.employeeId)} inputProps={{ 'aria-label': `Tick ${s.name}` }}
                            onChange={() => setTicked((t) => { const n = new Set(t); if (n.has(s.employeeId)) n.delete(s.employeeId); else n.add(s.employeeId); return n; })} />
                        </TableCell>
                        <TableCell>
                          <PersonChip name={s.name} photoUrl={s.photoUrl} sub={s.code ?? undefined} />
                        </TableCell>
                        {FIELDS.map((f) => {
                          const raw = form[s.employeeId]?.[f.key] ?? '';
                          const bad = !parseBox(raw).ok;
                          return (
                            <TableCell key={f.key} align="right">
                              <TextField size="small" value={raw} error={bad} placeholder="No target"
                                inputProps={{ inputMode: 'decimal', 'aria-label': `${f.label} target for ${s.name}`, style: { textAlign: 'right' } }}
                                onChange={(e) => setBox(s.employeeId, f.key, e.target.value)} sx={{ width: f.key === 'salesTarget' ? 150 : 100 }}
                                helperText={bad ? 'A number, 0 or more' : undefined} />
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    );
                  })}
                  {!rows.length && (
                    <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>No active sellers.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              Empty a box to remove that target. Changed rows are highlighted.
            </Typography>
          </>
        )}
        {result && (
          <Alert severity={result.failed.length ? 'warning' : 'success'} sx={{ mt: 2 }}>
            {result.saved > 0 && <>Saved {result.saved} seller{result.saved === 1 ? '' : 's'}. </>}
            {result.failed.length > 0 && <>Not saved: {result.failed.map((f) => `${f.name} (${f.error})`).join('; ')}. What you typed is kept - try Save again.</>}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Typography variant="body2" color={invalid.length ? 'error' : 'text.secondary'} sx={{ mr: 'auto', pl: 1 }}>
          {invalid.length ? `${invalid.length} row${invalid.length === 1 ? '' : 's'} with a box that is not a number`
            : changed.length ? `${changed.length} seller${changed.length === 1 ? '' : 's'} changed` : 'No changes'}
        </Typography>
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Button variant="contained" onClick={save} disabled={saving || !changed.length || !!invalid.length}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
