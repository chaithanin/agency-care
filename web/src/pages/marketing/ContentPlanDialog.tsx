import { useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton,
  InputAdornment, MenuItem, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import { PersonPick, Section } from './ContentItemDialog';
import { GUIDE_HINT, WEEKDAYS, countOfTitle, heldPlaces, openName, titleWithCount, todayBkk, type Plan, type PlannerMeta } from './contentPlanner';
import PlanCount from './PlanCount';

export interface Form {
  title: string; category: string; approach: string; channels: string[]; project: string; section: string;
  ownerId: string; designerId: string; approverId: string; copyText: string; visualGuide: string; budget: string;
  repeat: 'weekly' | 'monthly'; weekdays: number[]; monthDay: string; time: string;
  /** A monthly plan on a working day: a Saturday or Sunday moves to the next Monday (owner, 2027-01-01). */
  workingDay: boolean;
  copyLeadDays: string; designLeadDays: string; startsOn: string; endsOn: string; active: boolean;
}

const formOf = (p: Plan | null, meId: string): Form => ({
  title: p?.title ?? '', category: p?.category ?? '', approach: p?.approach ?? 'organic', channels: p?.channels ?? [], project: p?.project ?? '', section: p?.section ?? '',
  ownerId: p?.ownerId ?? meId, designerId: p?.designerId ?? '', approverId: p?.approverId ?? '',
  copyText: p?.copyText ?? '', visualGuide: p?.visualGuide ?? '', budget: p?.budget == null ? '' : String(p.budget),
  repeat: p?.repeat ?? 'weekly', weekdays: p && p.repeat === 'weekly' ? p.weekdays : [1], monthDay: p?.monthDay == null ? '1' : String(p.monthDay), time: p?.time ?? '10:00',
  workingDay: p?.repeat === 'monthly' && (p.weekdays?.length ?? 0) > 0,
  copyLeadDays: String(p?.copyLeadDays ?? 3), designLeadDays: String(p?.designLeadDays ?? 2),
  startsOn: p?.startsOn ?? todayBkk(), endsOn: p?.endsOn ?? '', active: p?.active ?? true,
});

/**
 * A repeat plan (owner, 2026-12-30: "automation repeated plan"): the same kind of post every week or
 * every month. The server makes each one's items three weeks ahead, with the copy and design due the
 * set number of days before, so they reach the board, the duties and the reminders by themselves.
 */
export default function ContentPlanDialog({ plan, meta, meId, onClose, onSaved, seed }: {
  plan: Plan | null; meta: PlannerMeta; meId: string; onClose: () => void; onSaved: () => void; seed?: Partial<Form>;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const [f, setF] = useState<Form>(() => ({ ...formOf(plan, meId), ...(plan ? {} : seed) }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const team = meta.people.filter((p) => p.team || p.id === f.ownerId || p.id === f.designerId);
  const staff = [...team, ...meta.people.filter((p) => !team.includes(p))];
  const approvers = meta.people.filter((p) => p.approver && p.id !== f.ownerId);
  // the places an open position holds on the cards it makes (2027-01-02): shown as the position's; the
  // plan keeps the Marketing manager's id as stored, and she approves that work when nobody is picked
  const held = heldPlaces(f, meta);
  const managerName = meta.people.find((p) => p.id === held.managerId)?.name ?? 'the Marketing manager';
  const heldApproves = !f.approverId && !!held.managerId && (!!held.write || (!!held.design && f.ownerId !== held.managerId));

  const save = async () => {
    setBusy(true); setErr('');
    const body = {
      ...f, project: f.project || null, section: f.section || null, designerId: f.designerId || null, approverId: f.approverId || null,
      budget: f.budget.trim() === '' ? null : f.budget, weekdays: f.repeat === 'weekly' ? f.weekdays : [], workingDay: f.repeat === 'monthly' && f.workingDay,
      monthDay: f.repeat === 'monthly' ? Number(f.monthDay) : null, copyLeadDays: Number(f.copyLeadDays), designLeadDays: Number(f.designLeadDays),
      endsOn: f.endsOn || null,
    };
    try {
      const r = plan
        ? await api.patch<{ id: string; made: number }>(`/marketing-content/plans/${plan.id}`, body)
        : await api.post<{ id: string; made: number }>('/marketing-content/plans', body);
      toast.success(r.data.made ? `Saved. ${r.data.made} item${r.data.made === 1 ? '' : 's'} made for the next 3 weeks` : 'Saved');
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} fullScreen={phone} fullWidth maxWidth="sm" scroll="paper" aria-labelledby="content-plan-title">
      <DialogTitle id="content-plan-title" sx={{ pr: 6, fontWeight: 800 }}>
        {plan ? 'Repeat plan' : 'New repeat plan'}
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2, md: 3 } }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Each time comes onto the board by itself three weeks ahead, with the copy and the design due before it. Reminders and duties follow.
        </Typography>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        <TextField fullWidth label="Title" value={f.title} onChange={(e) => set('title', e.target.value)} required placeholder="e.g. Weekly project spotlight" inputProps={{ maxLength: 160 }} />
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
          <PlanCount label="How many each time" value={countOfTitle(f.title)} onChange={(n) => set('title', titleWithCount(f.title, n))} disabled={busy || !f.title.trim()} what={f.title || 'this plan'} />
          <Typography variant="caption" color="text.secondary">Shown as &quot;· N&quot; in the title, so each card says how many to make. Cards already made keep theirs.</Typography>
        </Stack>

        <Section title="How often">
          <ToggleButtonGroup exclusive fullWidth size="small" value={f.repeat} onChange={(_, v: Form['repeat'] | null) => v && set('repeat', v)} aria-label="How often">
            <ToggleButton value="weekly" sx={{ textTransform: 'none', fontWeight: 700 }}>Every week</ToggleButton>
            <ToggleButton value="monthly" sx={{ textTransform: 'none', fontWeight: 700 }}>Every month</ToggleButton>
          </ToggleButtonGroup>
          {f.repeat === 'weekly' ? (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }} aria-label="Days of the week">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                const on = f.weekdays.includes(d);
                return <Chip key={d} label={WEEKDAYS[d]} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} sx={{ fontWeight: 700, minWidth: 52 }}
                  onClick={() => set('weekdays', on ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d])} aria-pressed={on} />;
              })}
            </Stack>
          ) : (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }} sx={{ mt: 1.5 }}>
              <TextField select size="small" label="Day of the month" value={f.monthDay} onChange={(e) => set('monthDay', e.target.value)} sx={{ minWidth: 180 }}
                helperText="29, 30 or 31: the last day in a shorter month">
                {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
              </TextField>
              <Box>
                <FormControlLabel control={<Switch checked={f.workingDay} onChange={(e) => set('workingDay', e.target.checked)} />}
                  label="On a working day" />
                <Typography variant="caption" color="text.secondary" display="block">
                  A Saturday or Sunday moves to the next Monday ("1st working day"). Public holidays are not known.
                </Typography>
              </Box>
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1.5 }}>
            <TextField size="small" type="time" label="Goes out at" value={f.time} onChange={(e) => set('time', e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            <Stack direction="row" spacing={1.5} sx={{ flex: 2 }}>
              <TextField size="small" label="Copy due" value={f.copyLeadDays} onChange={(e) => set('copyLeadDays', e.target.value.replace(/\D/g, ''))} sx={{ flex: 1 }}
                inputProps={{ inputMode: 'numeric', 'aria-label': 'Copy due, days before it goes out' }} InputProps={{ endAdornment: <InputAdornment position="end">days before</InputAdornment> }} />
              <TextField size="small" label="Design due" value={f.designLeadDays} onChange={(e) => set('designLeadDays', e.target.value.replace(/\D/g, ''))} sx={{ flex: 1 }}
                inputProps={{ inputMode: 'numeric', 'aria-label': 'Design due, days before it goes out' }} InputProps={{ endAdornment: <InputAdornment position="end">days before</InputAdornment> }} />
            </Stack>
          </Stack>
          <Stack direction="row" spacing={1.5} sx={{ mt: 1.5 }}>
            <TextField size="small" type="date" label="Starts" value={f.startsOn} onChange={(e) => set('startsOn', e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            <TextField size="small" type="date" label="Ends (optional)" value={f.endsOn} onChange={(e) => set('endsOn', e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          <FormControlLabel sx={{ mt: 1 }} control={<Switch checked={f.active} onChange={(e) => set('active', e.target.checked)} />}
            label={f.active ? 'On: items are made' : 'Paused: nothing new is made'} />
        </Section>

        <Section title="Each item">
          <Stack spacing={1.5}>
            {!!meta.sections?.length && (
              <TextField select fullWidth size="small" label="Type of work" value={f.section} onChange={(e) => set('section', e.target.value)}
                helperText="The items it makes take this type, its steps and its role's person">
                <MenuItem value=""><em>Not chosen yet</em></MenuItem>
                {meta.sections.map((x) => <MenuItem key={x.code} value={x.code}>{x.name}</MenuItem>)}
              </TextField>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField select fullWidth size="small" label="Category" value={f.category} onChange={(e) => set('category', e.target.value)} required={!meta.sections?.find((x) => x.code === f.section) || !!meta.sections?.find((x) => x.code === f.section)?.needsCategory}>
                {meta.categories.map((c) => (
                  <MenuItem key={c.code} value={c.code}>
                    <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.color ?? 'action.disabled', mr: 1, flexShrink: 0, display: 'inline-block' }} />{c.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select fullWidth size="small" label="Approach" value={f.approach} onChange={(e) => set('approach', e.target.value)}>
                {meta.approaches.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
              </TextField>
            </Stack>
            <Box>
              <Typography variant="caption" color="text.secondary">Channels</Typography>
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                {meta.channels.map((c) => {
                  const on = f.channels.includes(c.code);
                  return <Chip key={c.code} label={c.name} clickable color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                    onClick={() => set('channels', on ? f.channels.filter((x) => x !== c.code) : [...f.channels, c.code])} sx={{ fontWeight: on ? 700 : 500 }} />;
                })}
              </Stack>
            </Box>
            <TextField fullWidth size="small" label="Project" value={f.project} onChange={(e) => set('project', e.target.value)} placeholder="Optional" />
            <PersonPick label="Writes the copy" value={f.ownerId} onChange={(v) => set('ownerId', v)} people={staff} allowNone={false}
              openAs={held.write ? openName(meta, held.write) : null} helper={held.write ? `The position is open: ${managerName} approves its work` : undefined} />
            <PersonPick label="Makes the design" value={f.designerId} onChange={(v) => set('designerId', v)} people={staff}
              openAs={held.design && f.designerId ? openName(meta, held.design) : null}
              helper={f.designerId ? (held.design && !held.write ? `The position is open: ${managerName} approves its work` : undefined) : 'Nobody: the writer designs it too'} />
            <PersonPick label="Approves it" value={f.approverId} onChange={(v) => set('approverId', v)} people={approvers}
              helper={heldApproves ? `Nobody picked: ${managerName} approves it` : undefined} />
            <TextField fullWidth multiline minRows={3} label="Copy to start from" value={f.copyText} onChange={(e) => set('copyText', e.target.value)} inputProps={{ maxLength: 10000 }} />
            <TextField fullWidth multiline minRows={3} label="Visual guideline and brief" value={f.visualGuide} onChange={(e) => set('visualGuide', e.target.value)} placeholder={GUIDE_HINT} inputProps={{ maxLength: 4000 }}
              helperText="What to make: every card of the plan carries it" />
            <TextField fullWidth size="small" label="Budget each time (baht)" value={f.budget} onChange={(e) => set('budget', e.target.value.replace(/[^\d.,]/g, ''))}
              inputProps={{ inputMode: 'decimal' }} placeholder="Empty: no budget" InputProps={{ startAdornment: <InputAdornment position="start">฿</InputAdornment> }} />
          </Stack>
        </Section>
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.25 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Close</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !f.title.trim() || !f.category} sx={{ textTransform: 'none', fontWeight: 700, minWidth: 110 }}>
          {busy ? <CircularProgress size={20} color="inherit" /> : plan ? 'Save' : 'Make plan'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
