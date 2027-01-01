import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItemButton, MenuItem, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api, errMsg } from '../../api/client';
import StaffName from '../../components/StaffName';
import { toast } from '../../components/toast';
import type { PlannerMeta } from './contentPlanner';

/**
 * The marketing positions and team members (owner, 2027-01-01): "Please add option to add new team
 * member and position". The owner's answers: pick an existing staff account, whose department becomes
 * Marketing, and who can be Set at once; a position has a name, its types of work and whether it writes
 * or designs; the Marketing manager and managers add; managers rename or retire one with no open work.
 * A type of work belongs to one position, so a type picked here leaves the position that had it.
 */

const MANAGER = 'marketing_manager';

export interface PositionShape { id: string; name: string; sections: string[]; does: 'write' | 'design' }
type Moved = { section: string; name: string; from: string | null; to: string | null };

const movedText = (m: Moved[]) => m.map((x) => `${x.name} from ${x.from ?? 'no position'} to ${x.to}`).join('; ');

/** '+ Add position', and a manager's Change: a name, its types of work, writes or designs. */
export function PositionDialog({ meta, position, onClose, onSaved }: {
  meta: PlannerMeta; position: PositionShape | null; onClose: () => void; onSaved: (name: string) => void;
}) {
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [name, setName] = useState(position?.name ?? '');
  const [picked, setPicked] = useState<string[]>(position?.sections ?? []);
  const [does, setDoes] = useState<'write' | 'design'>(position?.does ?? 'write');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const roles = meta.roles ?? [];
  const managerName = roles.find((r) => r.code === MANAGER)?.name ?? 'Marketing manager';
  const ownerOf = (code: string) => roles.find((r) => r.sections.includes(code)) ?? null;
  const sectionName = (code: string) => meta.sections?.find((s) => s.code === code)?.name ?? code;
  // what saving moves: a type picked here leaves the position that has it; one let go goes to the Marketing manager
  const moves = useMemo(() => {
    const out: { code: string; text: string }[] = [];
    for (const code of picked) {
      const had = ownerOf(code);
      if (had && had.code !== position?.id) out.push({ code, text: `${sectionName(code)} moves here from ${had.name}` });
    }
    for (const code of position?.sections ?? []) if (!picked.includes(code)) out.push({ code, text: `${sectionName(code)} goes to ${managerName}` });
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, position, roles]);
  const managerLetsGo = position?.id === MANAGER && position.sections.some((c) => !picked.includes(c));
  const same = !!position && name.trim() === position.name && does === position.does
    && picked.length === position.sections.length && picked.every((c) => position.sections.includes(c));
  const toggle = (code: string) => setPicked((s) => (s.includes(code) ? s.filter((x) => x !== code) : [...s, code]));

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const b = { name: name.trim(), sections: picked, does };
      const r = position
        ? await api.patch<{ name: string; moved: Moved[] }>(`/marketing-content/positions/${position.id}`, b)
        : await api.post<{ name: string; moved: Moved[] }>('/marketing-content/positions', b);
      toast.success(`${r.data.name} ${position ? 'saved' : 'added'}${r.data.moved.length ? `: ${movedText(r.data.moved)}` : ''}`);
      onSaved(r.data.name);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="sm" fullScreen={phone} aria-labelledby="position-title">
      <DialogTitle id="position-title">{position ? `Change ${position.name}` : 'Add a position'}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <TextField label="Name of the position" value={name} onChange={(e) => setName(e.target.value)} fullWidth autoFocus={!position}
            inputProps={{ maxLength: 80 }} placeholder="e.g. Content writer" />
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>What it does on its items</Typography>
            <ToggleButtonGroup exclusive fullWidth size="small" value={does} onChange={(_, v) => v && setDoes(v)} sx={{ mt: 0.75 }} aria-label="What it does">
              <ToggleButton value="write" sx={{ textTransform: 'none', fontWeight: 700 }}>Writes the copy</ToggleButton>
              <ToggleButton value="design" sx={{ textTransform: 'none', fontWeight: 700 }}>Makes the design or video</ToggleButton>
            </ToggleButtonGroup>
          </Box>
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>Types of work it looks after</Typography>
            <Typography variant="caption" color="text.secondary">
              A type of work belongs to one position: its new work goes to that position's person. Open items stay with whoever has them.
            </Typography>
            <List dense disablePadding sx={{ mt: 0.5 }}>
              {(meta.sections ?? []).map((s) => {
                const had = ownerOf(s.code);
                const on = picked.includes(s.code);
                return (
                  <ListItemButton key={s.code} onClick={() => toggle(s.code)} sx={{ borderRadius: 1, minHeight: 44, px: 0.5 }} role="checkbox" aria-checked={on}>
                    <Checkbox edge="start" checked={on} tabIndex={-1} disableRipple size="small" inputProps={{ 'aria-hidden': true }} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{s.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {had ? (had.code === position?.id ? 'Now: this position' : `Now: ${had.name}`) : 'Now: no position'}
                      </Typography>
                    </Box>
                  </ListItemButton>
                );
              })}
            </List>
          </Box>
          {managerLetsGo && <Alert severity="warning">To take a type of work off {managerName}, pick it for another position instead.</Alert>}
          {moves.length > 0 && !managerLetsGo && (
            <Alert severity="info">
              <b>Saving moves:</b>
              <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{moves.map((m) => <li key={m.code}>{m.text}</li>)}</Box>
            </Alert>
          )}
          {err && <Alert severity="error">{err}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>Back</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !name.trim() || managerLetsGo || same} sx={{ textTransform: 'none', fontWeight: 700 }}>
          {position ? 'Save' : 'Add position'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

type Candidate = { id: string; name: string; photoUrl: string | null; department: string | null };

/** 'Add team member': an existing staff account joins Marketing, and may be put in a position at once. */
export function AddMemberDialog({ meta, changeable, onClose, onAdded }: {
  meta: PlannerMeta; changeable: string[]; onClose: () => void; onAdded: () => void;
}) {
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [q, setQ] = useState('');
  const [list, setList] = useState<Candidate[] | null>(null);
  const [pick, setPick] = useState<Candidate | null>(null);
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api.get<{ candidates: Candidate[] }>('/marketing-content/team/candidates', { params: q.trim() ? { q: q.trim() } : {} })
        .then((r) => { if (live) { setList(r.data.candidates); setErr(''); } })
        .catch((e) => { if (live) setErr(errMsg(e)); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const roles = (meta.roles ?? []).filter((r) => changeable.includes(r.code));
  const holderName = (id: string | null) => (id ? meta.people.find((p) => p.id === id)?.name ?? 'someone' : null);
  const chosen = roles.find((r) => r.code === role) ?? null;

  const save = async () => {
    if (!pick) return;
    setBusy(true); setErr('');
    try {
      const r = await api.post<{ person: { name: string }; already: boolean; from: string | null }>('/marketing-content/team/members', { userId: pick.id });
      let placed = '';
      if (chosen) {
        await api.put(`/marketing-content/roles/${chosen.code}`, { userId: pick.id });
        placed = ` and is ${chosen.name}`;
      }
      toast.success(`${r.data.person.name} ${r.data.already ? 'was already on' : 'is on'} the Marketing team${placed}`);
      onAdded();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="sm" fullScreen={phone} aria-labelledby="member-title">
      <DialogTitle id="member-title">Add a team member</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            Pick a staff account. Their department becomes Marketing, so they are on the Team tab and can be put in a position.
          </Typography>
          <TextField size="small" label="Find a person" value={q} onChange={(e) => setQ(e.target.value)} fullWidth autoFocus
            InputProps={{ startAdornment: <SearchRoundedIcon fontSize="small" sx={{ mr: 1, color: 'text.secondary' }} /> }} />
          <Box sx={{ maxHeight: phone ? 'none' : 300, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
            {!list ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>Reading the staff…</Typography>
            ) : !list.length ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
                {q.trim() ? 'Nobody by that name outside Marketing.' : 'Every active staff account with a staff record is on the Marketing team already.'}
              </Typography>
            ) : (
              <List dense disablePadding>
                {list.map((c) => (
                  <ListItemButton key={c.id} selected={pick?.id === c.id} onClick={() => setPick(c)} sx={{ minHeight: 48 }}>
                    <StaffName name={c.name} userId={c.id} photoUrl={c.photoUrl} size={28} sub={c.department ?? 'No department'} />
                  </ListItemButton>
                ))}
              </List>
            )}
          </Box>
          {pick && roles.length > 0 && (
            <TextField select size="small" label="Put them in a position (optional)" value={role} onChange={(e) => setRole(e.target.value)} fullWidth
              SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}
              helperText={chosen?.holderId ? `${holderName(chosen.holderId)} holds it now and leaves it; its open work moves to ${pick.name}` : chosen ? `Its open work moves to ${pick.name}` : 'You can also press Set on a position later'}>
              <MenuItem value=""><em>Not now</em></MenuItem>
              {roles.map((r) => <MenuItem key={r.code} value={r.code}>{r.name}{r.holderId ? ` · now ${holderName(r.holderId)}` : ' · open'}</MenuItem>)}
            </TextField>
          )}
          {err && <Alert severity="error">{err}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>Back</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !pick} sx={{ textTransform: 'none', fontWeight: 700 }}>
          {pick ? `Add ${pick.name.split(' ')[0]}` : 'Add to Marketing'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Retire a position: only with no open work, never the Marketing manager. */
export function RetireDialog({ position, openWork, holderName, managerName, sectionNames, onClose, onDone }: {
  position: { id: string; name: string }; openWork: number; holderName: string | null; managerName: string; sectionNames: string[];
  onClose: () => void; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const blocked = position.id === MANAGER
    ? `${managerName} cannot be retired: an open position's work goes to it.`
    : openWork > 0
      ? `It still has ${openWork} open item${openWork === 1 ? '' : 's'} or repeat plan${openWork === 1 ? '' : 's'}. Give its types of work to another position (Change), or finish them, first.`
      : '';
  const retire = async () => {
    setBusy(true); setErr('');
    try {
      await api.post(`/marketing-content/positions/${position.id}/retire`, {});
      toast.success(`${position.name} is retired`);
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="xs" aria-labelledby="retire-title">
      <DialogTitle id="retire-title">Retire {position.name}?</DialogTitle>
      <DialogContent>
        {blocked ? <Alert severity="warning">{blocked}</Alert> : (
          <Stack spacing={1}>
            <Typography variant="body2">It leaves the Team tab. The history of who held it, and all its finished work, stay.</Typography>
            {sectionNames.length > 0 && <Typography variant="body2">Its types of work ({sectionNames.join(', ')}) go to {managerName}.</Typography>}
            {holderName && <Typography variant="body2">{holderName} leaves it and stays on the Marketing team.</Typography>}
          </Stack>
        )}
        {err && <Alert severity="error" sx={{ mt: 1.5 }}>{err}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>Back</Button>
        {!blocked && <Button variant="contained" color="warning" onClick={() => void retire()} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Retire</Button>}
      </DialogActions>
    </Dialog>
  );
}
