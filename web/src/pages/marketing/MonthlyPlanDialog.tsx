import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Paper, Stack,
  TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import StaffName from '../../components/StaffName';
import { PersonPick } from './ContentItemDialog';
import { MAX_PLAN_COUNT, countOfTitle, shortDay, titleWithCount, type MonthlyTemplate, type PlannerMeta, type TemplatePlan } from './contentPlanner';
import PlanCount from './PlanCount';

/** "9 days before", "on the day" */
const before = (n: number) => (n > 0 ? `${n} day${n === 1 ? '' : 's'} before` : 'on the day');
const VIA: Record<string, string> = { manager: 'while the position is open', you: 'nobody holds it yet: you, until you hand it on' };

/** One person on a plan: their face, and why it is them when it is not the position's own holder. */
function Who({ label, w }: { label: string; w: TemplatePlan['writer'] }) {
  if (!w) return null;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
      {w.person ? <StaffName name={w.person.name} userId={w.person.id} photoUrl={w.person.photoUrl} size={18} variant="caption" /> : <Typography variant="caption">Nobody</Typography>}
      {w.via !== 'holder' && <Typography variant="caption" color="text.secondary" noWrap>· {VIA[w.via] ?? ''}</Typography>}
    </Stack>
  );
}

/**
 * The GTG Online Marketing Plan 2026 into the Creation & Posting Calendar (owner, 2027-01-01): each of
 * its repeating tasks, under the position it belongs to, with its colour and who gets it today. Nothing
 * is saved until "Load" is pressed; a plan of the task already there is left as it is. Since 2027-01-02
 * the server loads it once by itself at the deploy (the owner's "standard plan"), so this adds what is
 * missing, each with its amount (− / +).
 */
export default function MonthlyPlanDialog({ meta, onClose, onLoaded }: { meta: PlannerMeta; onClose: () => void; onLoaded: () => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const [startsOn, setStartsOn] = useState('');
  const [approverId, setApproverId] = useState('');
  const [t, setT] = useState<MonthlyTemplate | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  // the amounts changed here, by plan: the rest keep the plan's own
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ created: number; made: number; skipped: { title: string; why: string }[] } | null>(null);
  // read again after a load: what was loaded now says "Already a plan", and is not ticked
  const [reads, setReads] = useState(0);

  useEffect(() => {
    api.get<MonthlyTemplate>('/marketing-content/plans/template', { params: { ...(startsOn ? { startsOn } : {}), ...(approverId ? { approverId } : {}) } })
      .then((r) => { setT(r.data); if (!startsOn) setStartsOn(r.data.startsOn); setErr(''); })
      .catch((e) => setErr(errMsg(e)));
  }, [startsOn, approverId, reads]);

  const approvers = meta.people.filter((p) => p.approver);
  const groups = useMemo(() => {
    const order = (meta.roles ?? []).map((r) => r.code);
    const by = new Map<string, TemplatePlan[]>();
    for (const p of t?.plans ?? []) by.set(p.role, [...(by.get(p.role) ?? []), p]);
    return [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  }, [t, meta.roles]);
  const holderOf = (role: string) => meta.roles?.find((r) => r.code === role)?.holderId ?? null;
  const person = (id: string | null) => (id ? meta.people.find((p) => p.id === id) ?? null : null);
  const chosen = (t?.plans ?? []).filter((p) => !p.exists && !off.has(p.key));
  const toggle = (key: string) => setOff((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const standard = (p: TemplatePlan) => p.count ?? countOfTitle(p.title);
  const countOf = (p: TemplatePlan) => counts[p.key] ?? standard(p);
  const setCount = (p: TemplatePlan, n: number) => setCounts((c) => {
    const next = { ...c };
    if (n === standard(p)) delete next[p.key]; else next[p.key] = n;
    return next;
  });
  const changed = Object.fromEntries(chosen.filter((p) => counts[p.key] !== undefined).map((p) => [p.key, counts[p.key]]));

  const load = async () => {
    if (!t) return;
    setBusy(true); setErr('');
    try {
      const r = await api.post<{ created: { id: string; title: string }[]; skipped: { title: string; why: string }[]; made: number }>(
        '/marketing-content/plans/template', { startsOn, approverId: approverId || null, keys: chosen.map((p) => p.key), ...(Object.keys(changed).length ? { counts: changed } : {}) },
      );
      setDone({ created: r.data.created.length, made: r.data.made, skipped: r.data.skipped.filter((s) => s.why !== 'Already a repeat plan') });
      toast.success(`${r.data.created.length} repeat plan${r.data.created.length === 1 ? '' : 's'} loaded${r.data.made ? `, ${r.data.made} cards made for the next 3 weeks` : ''}`);
      setOff(new Set()); setCounts({}); setReads((n) => n + 1);
      onLoaded();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} fullScreen={phone} fullWidth maxWidth="md" scroll="paper" aria-labelledby="monthly-plan-title">
      <DialogTitle id="monthly-plan-title" sx={{ pr: 6, fontWeight: 800 }}>
        Load the monthly plan
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2, md: 3 } }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          GTG Online Marketing Plan 2026, the standard plan: Marketing&apos;s repeating tasks, each under its position, one card a task a day, and a Story a day for each project.
          Whoever holds the position gets it, and it moves when the person changes. As the plan says, each card is sent for approval a week before it goes out.
          The standard plan is loaded by itself at the deploy; here you add any plan that is missing, with − / + for how many. Every plan can be changed afterwards in Repeat plans.
        </Typography>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {done && (
          <Alert severity="success" sx={{ mb: 1.5 }}>
            {done.created} plan{done.created === 1 ? '' : 's'} loaded.{done.made ? ` ${done.made} cards are on the board for the next three weeks;` : ''} the calendar shows the days after that, dashed, until their cards are made.
            {done.skipped.length > 0 && <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>{done.skipped.map((s) => <li key={s.title}>{s.title}: {s.why}</li>)}</Box>}
          </Alert>
        )}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5 }}>
          <TextField size="small" type="date" label="Starts" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} InputLabelProps={{ shrink: true }}
            inputProps={{ min: t?.today }} helperText={t && startsOn === t.nextMonth ? 'The first of next month: planned a month ahead' : ' '} sx={{ flex: 1 }} />
          <Box sx={{ flex: 2 }}>
            <PersonPick label="Approves them" value={approverId} onChange={setApproverId} people={approvers}
              helper="A manager. Not on the plans they write themselves; empty: chosen on each card" />
          </Box>
        </Stack>

        {t && (
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }} aria-label="The plan's categories and their colours">
            {t.categories.map((c) => (
              <Chip key={c.code} size="small" label={c.name} sx={{ bgcolor: c.color, color: c.ink, fontWeight: 700, height: 22 }} />
            ))}
          </Stack>
        )}
        {!t && !err && <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress /></Stack>}

        <Stack spacing={1.5}>
          {groups.map(([role, plans]) => {
            const holder = person(holderOf(role));
            return (
              <Paper key={role} variant="outlined" component="section" aria-label={plans[0].roleName} sx={{ p: 1.25, borderRadius: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800, flex: 1, minWidth: 0 }} noWrap>{plans[0].roleName}</Typography>
                  {holder ? <StaffName name={holder.name} userId={holder.id} photoUrl={holder.photoUrl} size={22} variant="caption" />
                    : <Chip size="small" variant="outlined" label="Open" sx={{ height: 20, fontSize: 11 }} />}
                </Stack>
                <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
                  {plans.map((p) => {
                    const on = !p.exists && !off.has(p.key);
                    const n = countOf(p);
                    return (
                      <Stack key={p.key} direction="row" spacing={1} alignItems="flex-start" sx={{ py: 0.75, opacity: p.exists ? 0.6 : 1 }}>
                        <Checkbox size="small" checked={on} disabled={p.exists || busy} onChange={() => toggle(p.key)} inputProps={{ 'aria-label': `Load ${p.title}` }} sx={{ p: 0.5, mt: -0.25 }} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Chip size="small" label={p.categoryName} sx={{ bgcolor: p.color, color: p.ink, fontWeight: 700, height: 20, fontSize: 11 }} />
                            <Typography variant="body2" sx={{ fontWeight: 700, flex: 1, minWidth: 0 }}>{n === standard(p) ? p.title : titleWithCount(p.title, n)}</Typography>
                            {p.exists
                              ? <Chip size="small" variant="outlined" label="Already a plan" sx={{ height: 20, fontSize: 11 }} />
                              : <PlanCount value={n} onChange={(v) => setCount(p, v)} disabled={busy || !on} max={t?.maxCount ?? MAX_PLAN_COUNT} what={p.title} />}
                          </Stack>
                          {n !== standard(p) && <Typography variant="caption" color="warning.main" display="block">The plan says {standard(p)}: this loads {n}.</Typography>}
                          <Typography variant="caption" display="block" sx={{ mt: 0.25 }}>
                            {p.when} · {p.sectionName}{p.channels.filter((c) => c !== p.sectionName).length ? ` · ${p.channels.filter((c) => c !== p.sectionName).join(', ')}` : ''} · copy due {before(p.copyLeadDays)}{p.designLeadDays !== p.copyLeadDays ? `, sent for approval ${before(p.designLeadDays)}` : ''}
                          </Typography>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.25, sm: 1.5 }} sx={{ mt: 0.25 }}>
                            <Who label="Writes" w={p.writer} />
                            {p.designer && <Who label={p.designerRole === 'video_creation' ? 'Films' : 'Pictures'} w={p.designer} />}
                          </Stack>
                          {p.first.length > 0 && <Typography variant="caption" color="text.secondary" display="block">First: {p.first.map(shortDay).join(', ')}</Typography>}
                        </Box>
                      </Stack>
                    );
                  })}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
        {t && !t.canLoad && <Alert severity="info" sx={{ mt: 1.5 }}>Only a manager or the Marketing manager can load it.</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.25 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>{done ? 'Done' : 'Close'}</Button>
        <Button variant="contained" onClick={() => void load()} disabled={busy || !t?.canLoad || !chosen.length || !startsOn}
          sx={{ textTransform: 'none', fontWeight: 700, minWidth: 140 }}>
          {busy ? <CircularProgress size={20} color="inherit" /> : `Load ${chosen.length} plan${chosen.length === 1 ? '' : 's'}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
