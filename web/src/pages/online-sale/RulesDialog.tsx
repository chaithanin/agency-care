import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Radio, RadioGroup,
  Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { toast } from '../../components/toast';
import { formatDateTime } from '../../utils/format';
import { MODES, POSITION_LABEL, type GroupKey, type LeadRules, type RulesState } from './onlineRules';

/** What each group means, under its name. */
const GROUP_ABOUT: Record<GroupKey, string> = {
  thai: 'Thai nationality, wrote in Thai, a name in Thai, or only a Thai phone number.',
  russian: 'Russia, Ukraine, Belarus or Kazakhstan; wrote in Cyrillic; or a +7, +375 or +380 phone number.',
  foreign: 'Any other nationality, another country code, or wrote in another language.',
  unknown: 'Nothing recorded says which language.',
};
const SHARED = '';

/**
 * Online Leads → Rules (2026-12-10): who gets an online lead. Everybody who opens Online Sale may read
 * them; managers, admins and super admins change them. Nothing is chosen in code: the team and each
 * group's person are what a manager saves here, and before the first save the page only suggests.
 */
export default function RulesDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (s: RulesState) => void }) {
  const [state, setState] = useState<RulesState | null>(null);
  const [form, setForm] = useState<LeadRules | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setError(''); setState(null); setForm(null);
    api.get<RulesState>('/online-sale/rules').then((r) => {
      const s = r.data;
      // a person who cannot be given leads now is taken out of the form; the page says who and why
      const away = new Set(s.unavailable.map((u) => u.id));
      setState(s);
      setForm({
        mode: s.rules.mode,
        team: s.rules.team.filter((id) => !away.has(id)),
        targets: Object.fromEntries(Object.entries(s.rules.targets).map(([k, v]) => [k, v && !away.has(v) ? v : null])) as LeadRules['targets'],
      });
    }).catch((e) => setError(errMsg(e)));
  };
  useEffect(() => { if (open) load(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const people = state?.people ?? [];
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const edit = !!state?.canEdit;
  const sharedGroups = form ? (state?.groups ?? []).filter((g) => !form.targets[g.key]) : [];
  const needsTeam = !!form && form.mode !== 'off' && !form.team.length && sharedGroups.length > 0;

  const save = async () => {
    if (!form || !state) return;
    setBusy(true);
    try {
      await api.put('/online-sale/rules', { ...form, version: state.version });
      const r = await api.get<RulesState>('/online-sale/rules');
      toast.success(`Online lead rules saved: ${MODES.find((m) => m.key === form.mode)?.label}`);
      onSaved(r.data);
      onClose();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Online lead rules</DialogTitle>
      <DialogContent dividers>
        {error ? <LoadError what="the online lead rules" error={error} onRetry={load} /> : !state || !form ? <ListSkeleton /> : (
          <Stack gap={2.5}>
            <Typography variant="body2" color="text.secondary">
              {state.saved
                ? <>Saved{state.updatedBy ? <> by <b>{state.updatedBy}</b></> : null}{state.updatedAt ? ` on ${formatDateTime(state.updatedAt)}` : ''}.</>
                : <>Not saved yet: the rules are <b>off</b>. What is chosen below is only a suggestion until a manager saves it.</>}
              {' '}Every lead the rules give says so on its row, with the rule, and is in the customer's history.
              {!edit && <> Only managers can change the rules.</>}
            </Typography>

            {state.unavailable.length > 0 && (
              <Alert severity="warning">
                Taken out because they cannot be given leads now:{' '}
                {state.unavailable.map((u) => `${u.name ?? 'a person no longer on the staff list'} (${u.why.toLowerCase()})`).join('; ')}. Save to keep the rules without them.
              </Alert>
            )}

            <Box>
              <Typography variant="subtitle1" fontWeight={800}>When the rules work</Typography>
              <RadioGroup value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as LeadRules['mode'] })}>
                {MODES.map((m) => (
                  <FormControlLabel key={m.key} value={m.key} disabled={!edit} control={<Radio size="small" />} sx={{ alignItems: 'flex-start', mb: 0.5 }}
                    label={<Box sx={{ pt: 0.75 }}><Typography fontWeight={700}>{m.label}</Typography><Typography variant="body2" color="text.secondary">{m.about}</Typography></Box>} />
                ))}
              </RadioGroup>
            </Box>

            <Box>
              <Typography variant="subtitle1" fontWeight={800}>Online team</Typography>
              <Typography variant="body2" color="text.secondary" mb={1}>
                Leads of a group without a person of its own are shared equally across these people: each lead goes to whoever holds the fewest
                online leads that arrived in the last {state.loadDays} days (a tie goes to the name first in the alphabet).
                Only active Sales, Closer and Online Sale staff with a login can be chosen.
                {state.suggested.includes('team') && <> Before the first save everybody who can be given leads is shown; take out who is not in the online team, and add who is.</>}
              </Typography>
              <Autocomplete multiple disabled={!edit} options={people.map((p) => p.id)} value={form.team} filterSelectedOptions
                getOptionLabel={(id) => byId.get(id)?.name ?? id}
                onChange={(_, v) => setForm({ ...form, team: v })}
                renderOption={(props, id) => (
                  <li {...props} key={id}><StaffName name={byId.get(id)?.name} employeeId={id} sub={POSITION_LABEL[byId.get(id)?.position ?? ''] ?? null} /></li>
                )}
                renderTags={(ids, getTagProps) => ids.map((id, i) => <Chip {...getTagProps({ index: i })} key={id} size="small" label={byId.get(id)?.name ?? id} />)}
                renderInput={(p) => <TextField {...p} size="small" label={`Online team (${form.team.length})`} placeholder={edit ? 'Add a person' : undefined} />} />
              {needsTeam && <Alert severity="error" sx={{ mt: 1 }}>Choose at least one person: {sharedGroups.map((g) => g.label).join(', ')} leads are shared across the team.</Alert>}
            </Box>

            <Box>
              <Typography variant="subtitle1" fontWeight={800}>Who gets each group</Typography>
              <Typography variant="body2" color="text.secondary" mb={1.5}>
                The group is read from the strongest evidence first: the nationality recorded; what they wrote first (Thai or Cyrillic letters);
                their name in Thai or Cyrillic; their phone number (a Thai number last, since many foreigners here have one); writing in
                another language. Each proposed lead shows why it is in its group.
              </Typography>
              <Stack gap={1.5}>
                {state.groups.map((g) => {
                  const v = form.targets[g.key] ?? SHARED;
                  const suggested = state.suggested.includes(g.key) && v && v === state.rules.targets[g.key];
                  return (
                    <Stack key={g.key} direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'flex-start' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography fontWeight={700}>{g.label}</Typography>
                        <Typography variant="body2" color="text.secondary">{GROUP_ABOUT[g.key]}</Typography>
                      </Box>
                      <Box sx={{ width: { xs: '100%', sm: 280 } }}>
                        <TextField select fullWidth size="small" disabled={!edit} label={`${g.label} leads go to`} value={v}
                          onChange={(e) => setForm({ ...form, targets: { ...form.targets, [g.key]: e.target.value || null } })}
                          SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                          <MenuItem value={SHARED}>Shared across the online team</MenuItem>
                          {people.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} · {POSITION_LABEL[p.position] ?? p.position}</MenuItem>)}
                        </TextField>
                        {g.key === 'thai' && !form.targets.thai && (
                          <Typography variant="body2" color="warning.main" mt={0.5}>Who should Thai leads go to? Nobody is chosen yet, so they are shared across the team.</Typography>
                        )}
                        {suggested && (
                          <Typography variant="body2" color="info.main" mt={0.5}>Suggested: {byId.get(v)?.name}, the one person of that name who can be given leads. Check, and save to confirm.</Typography>
                        )}
                      </Box>
                    </Stack>
                  );
                })}
              </Stack>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{edit ? 'Cancel' : 'Close'}</Button>
        {edit && <Button variant="contained" onClick={save} disabled={busy || !form || needsTeam}>{busy ? 'Saving…' : 'Save rules'}</Button>}
      </DialogActions>
    </Dialog>
  );
}
