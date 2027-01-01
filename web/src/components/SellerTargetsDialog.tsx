import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/Close';
import PersonAddAlt1RoundedIcon from '@mui/icons-material/PersonAddAlt1Rounded';
import PersonRemoveRoundedIcon from '@mui/icons-material/PersonRemoveRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { api, errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import PersonChip from './PersonChip';
import LoadError from './LoadError';
import SearchField, { NoMatchRow, useTextFilter } from './SearchField';
import { confirmAction } from './confirm';
import { toast } from './toast';
import TargetHistoryDialog from './manager/TargetHistory';
import { TARGETS } from './manager/SellerTargets';

/**
 * Monthly targets for a team and for each seller (owner, 2026-12-05: "option to add target for sales
 * target, agency visit target, call target"; 2026-12-08: "option to set up team target or individual
 * target"). A team's target is its own number: setting it changes no seller's. A team without one is
 * measured against the sum of its sellers'. Since 2026-12-27 there are five topics, in the owner's order:
 * agency visits office, agency visits us, bring customer, sale, call (TARGETS in manager/SellerTargets.tsx).
 *
 * Reads `GET /manager-report/targets?period=` and saves each changed row with
 * `POST /kpi/target/:employeeId?period=` - the route the KPI page already used for the visit and
 * sales targets, now with the call target beside them - and each changed team with
 * `POST /manager-report/team-targets/:teamKey?period=`. Rows are saved one by one rather than through
 * `target-bulk`, because the bulk route counts a seller as updated even when the save failed; here
 * a row that did not save says so and keeps what was typed.
 *
 * "Fill the ticked rows" only copies numbers into the form. Nothing is saved until Save, so a
 * manager can fill five sellers the same and then change one of them before saving.
 *
 * Who is on the list (2026-12-10: "add or remove sellers; a removed seller is hidden from the target
 * report"): Remove beside a seller's name (2026-12-27: it was the last column, off screen on a phone),
 * and "Add to the target list", are saved at once with
 * `POST /manager-report/target-list/:employeeId?period=`, from the month shown on (the rule:
 * api/src/manager-report/target-list.rules.ts). Neither touches anybody's targets. Both wait while
 * typed numbers are unsaved, because the list is read again afterwards and would drop them.
 */

type Field = (typeof TARGETS)[number]['field'];
type Targets = Record<Field, number | null>;
type SellerTarget = Targets & {
  employeeId: string; name: string; code: string | null; position: string | null; team: string | null; photoUrl: string | null;
  /** On the list because a manager put them there, not by their position. */
  added?: boolean;
};
/** Active staff with a login who are not on the month's list; `takenOff` - a manager took them off. */
type Other = { employeeId: string; name: string; code: string | null; position: string | null; team: string | null; photoUrl: string | null; takenOff: boolean };
type TeamTarget = Targets & { teamKey: string; name: string; sellers: number };
/** A row of either table; `save` is the route that keeps its targets. */
type TargetRow = Targets & { id: string; name: string; save: string; team?: TeamTarget; seller?: SellerTarget };
/** The five target topics, as the report names and counts them; the sale is money. */
const FIELDS: { key: Field; label: string; hint: string; money: boolean }[] = TARGETS.map((x) => ({
  key: x.field, label: x.money ? `${x.label} (฿)` : x.label, hint: x.means, money: x.money,
}));

/** What is in a box, as the server will read it: '' clears, a number sets, anything else is refused. */
function parseBox(s: string): { ok: boolean; value: number | null } {
  const t = s.replace(/,/g, '').trim();
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? { ok: true, value: n } : { ok: false, value: null };
}
const boxOf = (v: number | null) => (v === null || v === undefined ? '' : String(v));
/** One box per topic, from the targets the server holds ('' for none). */
const boxesOf = (t?: Partial<Targets>) => Object.fromEntries(FIELDS.map((f) => [f.key, boxOf(t?.[f.key] ?? null)])) as Record<Field, string>;
/** "agency_support_manager" as "Agency support manager". */
const positionText = (p: string | null) => (p ? p.charAt(0).toUpperCase() + p.slice(1).replace(/_/g, ' ') : 'No position');
/** "2026-12" as "December 2026". */
const monthText = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return y && m ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : period;
};

export default function SellerTargetsDialog({ open, period: initialPeriod, onClose, onSaved }: {
  open: boolean; period: string; onClose: () => void; onSaved: () => void;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [rows, setRows] = useState<TargetRow[] | null>(null);
  const [form, setForm] = useState<Record<string, Record<Field, string>>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [fill, setFill] = useState<Record<Field, string>>(() => boxesOf());
  const [loadErr, setLoadErr] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ saved: number; failed: { name: string; error: string }[] } | null>(null);
  const [others, setOthers] = useState<Other[]>([]);
  const [toAdd, setToAdd] = useState<Other | null>(null);
  const [listing, setListing] = useState(''); // the person whose place on the list is being saved
  // whose past months are open (2026-12-15, #5); a step of the history, so Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [history, setHistory] = usePageState<{ id: string; name: string } | null>('sellerTargets.history', null, { step: true });

  const fields = useCallback((r: TargetRow) => [r.name, r.seller?.code, r.seller?.position, r.seller?.team], []);
  const search = useTextFilter<TargetRow>(fields);

  useEffect(() => { if (open) setPeriod(initialPeriod); }, [open, initialPeriod]);
  useEffect(() => {
    if (!open || !/^\d{4}-\d{2}$/.test(period)) return;
    setRows(null); setLoadErr(''); setResult(null);
    let alive = true; // another month may be chosen before this one answers
    api.get<{ period: string; teams: TeamTarget[]; sellers: SellerTarget[]; others?: Other[] }>('/manager-report/targets', { params: { period } })
      .then((r) => {
        if (!alive) return;
        setOthers(r.data.others ?? []);
        setToAdd(null);
        const all: TargetRow[] = [
          ...r.data.teams.map((t) => ({ ...t, id: `team:${t.teamKey}`, save: `/manager-report/team-targets/${t.teamKey}`, team: t })),
          ...r.data.sellers.map((s) => ({ ...s, id: s.employeeId, save: `/kpi/target/${s.employeeId}`, team: undefined, seller: s })),
        ];
        setRows(all);
        setForm(Object.fromEntries(all.map((s) => [s.id, boxesOf(s)])));
        setTicked(new Set());
      })
      .catch((e) => { if (alive) { setRows([]); setLoadErr(errMsg(e)); } });
    return () => { alive = false; };
  }, [open, period, reload]);

  // a row is changed when any box differs from what the server holds
  const changed = useMemo(() => (rows ?? []).filter((s) => FIELDS.some((f) => {
    const p = parseBox(form[s.id]?.[f.key] ?? '');
    return !p.ok || p.value !== (s[f.key] ?? null);
  })), [rows, form]);
  const invalid = changed.filter((s) => FIELDS.some((f) => !parseBox(form[s.id]?.[f.key] ?? '').ok));

  const setBox = (id: string, key: Field, v: string) => setForm((f) => ({ ...f, [id]: { ...f[id], [key]: v } }));
  const teams = (rows ?? []).filter((r) => r.team);
  const sellers = (rows ?? []).filter((r) => r.seller);
  const shown = search.filter(sellers);
  const allTicked = !!shown.length && shown.every((r) => ticked.has(r.id));
  /** What a team without a target of its own is measured against, from the boxes as they stand. */
  const sumOf = (t: TeamTarget, key: Field) => sellers.filter((r) => t.teamKey === 'all' || r.seller?.team === t.name).reduce((n, r) => n + (parseBox(form[r.id]?.[key] ?? '').value ?? 0), 0);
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
        const p = parseBox(form[s.id]?.[f.key] ?? '');
        if (p.value !== (s[f.key] ?? null)) body[f.key] = p.value;
      }
      return api.post(s.save, body, { params: { period } });
    }));
    const failed = outcomes
      .map((o, i) => (o.status === 'rejected' ? { name: changed[i].name, error: errMsg(o.reason) } : null))
      .filter(Boolean) as { name: string; error: string }[];
    setSaving(false);
    setResult({ saved: outcomes.length - failed.length, failed });
    if (outcomes.length - failed.length > 0) onSaved();
    if (!failed.length) setReload((n) => n + 1);
  };

  /**
   * Put somebody on the month's list or take them off, saved at once. The list is read again
   * afterwards, so this waits while typed numbers are unsaved rather than drop them.
   */
  const setOnList = async (p: { employeeId: string; name: string }, onList: boolean) => {
    if (changed.length) return;
    if (!onList) {
      const ok = await confirmAction({
        title: `Take ${p.name} off the target list?`,
        message: `From ${monthText(period)} on, ${p.name} is not in the Manager Report's targets, their totals or its sellers' table. Earlier months are not changed, the targets saved for ${p.name} are kept, and you can add them back at any time.`,
        confirmLabel: 'Take off the list',
      });
      if (!ok) return;
    }
    setListing(p.employeeId);
    try {
      await api.post(`/manager-report/target-list/${p.employeeId}`, { onList }, { params: { period } });
      toast.success(onList ? `${p.name} is on the target list from ${monthText(period)}` : `${p.name} is off the target list from ${monthText(period)}`);
      onSaved();
      setReload((n) => n + 1);
    } catch (e) { toast.error(errMsg(e)); } finally { setListing(''); }
  };

  const box = (r: TargetRow, f: (typeof FIELDS)[number], placeholder: string) => {
    const raw = form[r.id]?.[f.key] ?? '';
    const bad = !parseBox(raw).ok;
    return (
      <TextField size="small" value={raw} error={bad} placeholder={placeholder} disabled={saving}
        inputProps={{ inputMode: 'decimal', 'aria-label': `${f.label} target for ${r.name}`, style: { textAlign: 'right' } }}
        onChange={(e) => setBox(r.id, f.key, e.target.value)} sx={{ width: f.money ? 150 : 100 }}
        helperText={bad ? 'A number, 0 or more' : undefined} />
    );
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography sx={{ fontSize: 22, fontWeight: 800 }}>Monthly targets</Typography>
        <Typography variant="body2" color="text.secondary">
          Targets for {FIELDS.map((f) => f.label.replace(' (฿)', '').toLowerCase()).join(', ')}: for a team, for one seller, or both. The KPI page shows the same sellers&apos; targets.
        </Typography>
        <Tooltip title="Close"><IconButton onClick={onClose} disabled={saving} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
          <TextField label="Month" type="month" size="small" value={period} onChange={(e) => setPeriod(e.target.value)}
            InputLabelProps={{ shrink: true }} sx={{ width: 200, flexShrink: 0 }} disabled={saving} />
          <Box>
            {FIELDS.map((f) => <Typography key={f.key} variant="body2" color="text.secondary"><b>{f.label}</b>: {f.hint}</Typography>)}
          </Box>
        </Stack>

        {loadErr && <LoadError what="the targets" error={loadErr} compact onRetry={() => setReload((n) => n + 1)} />}
        {!rows && !loadErr && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
        {rows && !loadErr && (
          <>
            <Typography component="h3" sx={{ fontWeight: 800, fontSize: 17 }}>Team targets</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Leave a box empty to use the sum of the sellers&apos; own targets. A team target does not change any seller&apos;s.</Typography>
            <TableContainer sx={{ mb: 2.5 }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Team</TableCell>{FIELDS.map((f) => <TableCell key={f.key} align="right">{f.label}</TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {teams.map((r) => (
                    <TableRow key={r.id} hover selected={changed.includes(r)}>
                      <TableCell>
                        <Typography fontWeight={700}>{r.name}</Typography>
                        <Typography variant="body2" color="text.secondary">{r.team!.sellers} {r.team!.sellers === 1 ? 'seller' : 'sellers'}</Typography>
                      </TableCell>
                      {FIELDS.map((f) => {
                        const sum = sumOf(r.team!, f.key);
                        return <TableCell key={f.key} align="right">{box(r, f, sum ? `Sum ${sum.toLocaleString('en-US')}` : 'No target')}</TableCell>;
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
              <Typography component="h3" sx={{ fontWeight: 800, fontSize: 17, mr: 1 }}>Each seller</Typography>
              <SearchField value={search.query} onChange={search.setQuery} placeholder="Search seller, code or team" />
              {search.active && <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {sellers.length}</Typography>}
            </Stack>
            {/* who is on the list: everybody who sells, unless taken off here, and anybody put on it here */}
            <Box sx={{ p: 1.5, mb: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Typography variant="subtitle2" fontWeight={700}>Who is on the target list in {monthText(period)}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Everybody who sells is on it. Remove takes a seller out of this report&apos;s targets, totals and sellers&apos; table from this month on;
                add puts somebody else on it, such as a manager who also sells. Earlier months stay as they were, and nobody&apos;s targets are deleted.
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Autocomplete
                  size="small" sx={{ minWidth: { sm: 360 } }}
                  options={others} value={toAdd} onChange={(_, v) => setToAdd(v)}
                  getOptionLabel={(o) => `${o.name}${o.code ? ` (${o.code})` : ''}`}
                  isOptionEqualToValue={(a, b) => a.employeeId === b.employeeId}
                  renderOption={(props, o) => (
                    <li {...props} key={o.employeeId}>
                      <Box>
                        <Typography fontWeight={700}>{o.name}{o.code ? ` (${o.code})` : ''}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {[positionText(o.position), o.team].filter(Boolean).join(' · ')}{o.takenOff ? ' · taken off the list' : ''}
                        </Typography>
                      </Box>
                    </li>
                  )}
                  renderInput={(params) => <TextField {...params} label="Add to the target list" placeholder="Search staff" />}
                  noOptionsText="Everybody with a login is on the list"
                  disabled={saving || !!listing || !!changed.length}
                />
                <Button variant="outlined" startIcon={<PersonAddAlt1RoundedIcon />} disabled={!toAdd || saving || !!listing || !!changed.length}
                  onClick={() => toAdd && setOnList(toAdd, true)} sx={{ minHeight: 40 }}>
                  {listing && toAdd && listing === toAdd.employeeId ? 'Adding…' : 'Add'}
                </Button>
              </Stack>
              {!!changed.length && (
                <Typography variant="caption" color="warning.main" sx={{ display: 'block', mt: 0.5 }}>
                  Save or undo the numbers you typed before adding or removing anybody.
                </Typography>
              )}
            </Box>
            {/* the same numbers for several sellers at once (the KPI spec: "for each seller or few sellers") */}
            <Box sx={{ p: 1.5, mb: 1.5, border: '1px dashed', borderColor: 'divider', borderRadius: 1.5 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
                Same targets for the ticked sellers ({ticked.size})
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} flexWrap="wrap">
                {FIELDS.map((f) => (
                  <TextField key={f.key} size="small" label={f.label} value={fill[f.key]} inputProps={{ inputMode: 'decimal' }}
                    onChange={(e) => setFill((x) => ({ ...x, [f.key]: e.target.value }))} sx={{ width: { sm: 170 } }} />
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
                        onChange={() => setTicked(allTicked ? new Set() : new Set(shown.map((r) => r.id)))} />
                    </TableCell>
                    <TableCell sx={{ minWidth: 230 }}>Seller</TableCell>
                    {FIELDS.map((f) => <TableCell key={f.key} align="right">{f.label}</TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((s) => (
                    <TableRow key={s.id} hover selected={changed.includes(s)}>
                      <TableCell padding="checkbox">
                        <Checkbox checked={ticked.has(s.id)} inputProps={{ 'aria-label': `Tick ${s.name}` }}
                          onChange={() => setTicked((t) => { const n = new Set(t); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                      </TableCell>
                      <TableCell>
                        {/* History and Remove sit beside the name (owner, 2026-12-27), not in columns off screen on a phone */}
                        <Stack direction="row" spacing={0.5} alignItems="center">
                          <PersonChip name={s.name} photoUrl={s.seller!.photoUrl} sub={[s.seller!.code, s.seller!.team].filter(Boolean).join(' · ') || undefined} />
                          {s.seller!.added && (
                            <Tooltip title={`Put on the list in Set targets (position: ${positionText(s.seller!.position)})`}>
                              <Chip size="small" variant="outlined" color="info" label="Added" />
                            </Tooltip>
                          )}
                          <Box sx={{ flex: 1 }} />
                          {/* their targets and results month by month; reading it keeps what was typed here */}
                          <Tooltip title={`Target history of ${s.name}`}>
                            <IconButton size="small" aria-label={`Target history of ${s.name}`} onClick={() => setHistory({ id: s.id, name: s.name })}>
                              <HistoryRoundedIcon />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={changed.length ? 'Save or undo the numbers you typed first' : `Take ${s.name} off the target list`}>
                            <span>
                              <IconButton size="small" color="error" aria-label={`Take ${s.name} off the target list`} disabled={saving || !!listing || !!changed.length}
                                onClick={() => setOnList(s.seller!, false)}>
                                {listing === s.id ? <CircularProgress size={20} /> : <PersonRemoveRoundedIcon />}
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Stack>
                      </TableCell>
                      {FIELDS.map((f) => <TableCell key={f.key} align="right">{box(s, f, 'No target')}</TableCell>)}
                    </TableRow>
                  ))}
                  {!sellers.length && (
                    <TableRow><TableCell colSpan={2 + FIELDS.length} align="center" sx={{ py: 4, color: 'text.secondary' }}>Nobody is on the target list for {monthText(period)}. Add somebody above.</TableCell></TableRow>
                  )}
                  {!!sellers.length && !shown.length && <NoMatchRow query={search.query} cols={2 + FIELDS.length} what="seller" onClear={() => search.setQuery('')} />}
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
            {result.saved > 0 && <>Saved the targets of {result.saved} {result.saved === 1 ? 'row' : 'rows'}. </>}
            {result.failed.length > 0 && <>Not saved: {result.failed.map((f) => `${f.name} (${f.error})`).join('; ')}. What you typed is kept - try Save again.</>}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Typography variant="body2" color={invalid.length ? 'error' : 'text.secondary'} sx={{ mr: 'auto', pl: 1 }}>
          {invalid.length ? `${invalid.length} row${invalid.length === 1 ? '' : 's'} with a box that is not a number`
            : changed.length ? `${changed.length} ${changed.length === 1 ? 'row' : 'rows'} changed` : 'No changes'}
        </Typography>
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Button variant="contained" onClick={save} disabled={saving || !changed.length || !!invalid.length}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
      {history && <TargetHistoryDialog employeeId={history.id} name={history.name} until={period} onClose={() => setHistory(null)} />}
    </Dialog>
  );
}
