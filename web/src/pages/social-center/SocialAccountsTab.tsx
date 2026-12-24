import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Paper, Stack, Switch, Tab,
  Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography, FormControlLabel,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { toast } from '../../components/toast';
import { useAuth } from '../../auth/AuthContext';
import { can } from '../../auth/roleAccess';
import { formatDateTime } from '../../utils/format';
import { usePageState } from '../../hooks/usePageState';

/**
 * Social Center → Accounts (2026-11-27, phase 1). The company's personal Facebook profiles and
 * Instagram accounts as RECORDS - a name, a link, an owner, the staff who publish for it, the groups
 * it is in. A record holds no password or sign-in: publishing to it is done by a person (phase 3).
 * Managers edit the records; marketing staff see them.
 */
export interface Account {
  id: string; platform: 'facebook' | 'instagram'; connectionType: string; accountType: string | null; typeLabel: string | null;
  name: string; handle: string | null; profileUrl: string | null; ownerName: string | null; notes: string | null; status: string;
  lastConfirmedAt: string | null; groups: { id: string; name: string; kind: string }[]; assignees: { id: string; name: string }[];
}
interface Group { id: string; name: string; kind: string; description: string | null; archived: boolean; accounts: number }
interface Staff { id: string; name: string; email: string }

const KINDS = ['campaign', 'brand', 'project', 'team'];
const PLATFORM_COLOR = { facebook: '#1877F2', instagram: '#C13584' } as const;
const blankForm = { id: '', accountType: 'facebook_profile', displayName: '', handle: '', profileUrl: '', ownerName: '', notes: '' };

export default function SocialAccountsTab() {
  const { user } = useAuth();
  const manager = can(user, ['admin', 'super_admin', 'manager']);
  const [view, setView] = usePageState<'accounts' | 'groups'>('socialAccounts.view', 'accounts');
  const [rows, setRows] = useState<Account[] | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [error, setError] = useState('');
  const [f, setF] = usePageState('socialAccounts.f', { search: '', platform: '', status: 'active', groupId: '', assigneeId: '' });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<typeof blankForm | null>(null);
  const [bulk, setBulk] = useState<{ action: string; groupId: string; userId: string } | null>(null);
  const [imp, setImp] = useState<{ csv: string; result: any | null } | null>(null);
  const [gForm, setGForm] = useState<Partial<Group> | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get<{ accounts: Account[] }>('/social-center/accounts', { params: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) })
      .then((r) => { setRows(r.data.accounts); setPicked(new Set()); }).catch((e) => setError(errMsg(e)));
  }, [f]);
  const loadGroups = useCallback(() => {
    api.get<{ groups: Group[] }>('/social-center/groups').then((r) => setGroups(r.data.groups)).catch(() => setGroups([]));
  }, []);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { loadGroups(); api.get<{ staff: Staff[] }>('/social-center/staff').then((r) => setStaff(r.data.staff)).catch(() => setStaff([])); }, [loadGroups]);

  const counts = useMemo(() => ({
    facebook: rows?.filter((r) => r.platform === 'facebook').length ?? 0,
    instagram: rows?.filter((r) => r.platform === 'instagram').length ?? 0,
  }), [rows]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); toast.success(done); load(); loadGroups(); return true; } catch (e) { toast.error(errMsg(e)); return false; } finally { setBusy(false); }
  };

  const saveAccount = async () => {
    if (!form) return;
    const body = { accountType: form.accountType, displayName: form.displayName, handle: form.handle, profileUrl: form.profileUrl, ownerName: form.ownerName, notes: form.notes };
    if (await act(() => (form.id ? api.patch(`/social-center/accounts/${form.id}`, body) : api.post('/social-center/accounts', body)), 'Saved')) setForm(null);
  };

  const readFile = (file: File) => { const r = new FileReader(); r.onload = () => setImp({ csv: String(r.result ?? ''), result: null }); r.readAsText(file); };
  const runImport = async (commit: boolean) => {
    if (!imp) return;
    setBusy(true);
    try {
      const r = await api.post('/social-center/accounts/import', { csv: imp.csv, commit });
      setImp({ ...imp, result: r.data });
      if (commit) { toast.success(`${r.data.created} accounts created`); load(); loadGroups(); }
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const allPicked = !!rows?.length && rows.every((r) => picked.has(r.id));

  return (
    <Box>
      <Tabs value={view} onChange={(_, v) => setView(v)} sx={{ mb: 2 }}>
        <Tab value="accounts" label={`Accounts${rows ? ` (${rows.length})` : ''}`} />
        <Tab value="groups" label={`Groups (${groups.filter((g) => !g.archived).length})`} />
      </Tabs>

      {view === 'accounts' && (
        <>
          <Stack direction={{ xs: 'column', md: 'row' }} gap={1} mb={2} flexWrap="wrap">
            <TextField size="small" placeholder="Search name, handle, owner, notes" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} sx={{ minWidth: 240 }} />
            <TextField size="small" select label="Platform" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} sx={{ minWidth: 140 }}>
              <MenuItem value="">All</MenuItem><MenuItem value="facebook">Facebook</MenuItem><MenuItem value="instagram">Instagram</MenuItem>
            </TextField>
            <TextField size="small" select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} sx={{ minWidth: 130 }}>
              <MenuItem value="">All</MenuItem><MenuItem value="active">Active</MenuItem><MenuItem value="inactive">Switched off</MenuItem>
            </TextField>
            <TextField size="small" select label="Group" value={f.groupId} onChange={(e) => setF({ ...f, groupId: e.target.value })} sx={{ minWidth: 160 }}>
              <MenuItem value="">All</MenuItem>{groups.map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
            </TextField>
            <TextField size="small" select label="Publishes it" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })} sx={{ minWidth: 160 }}>
              <MenuItem value="">Anyone</MenuItem>{staff.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
            </TextField>
            <Box flex={1} />
            {manager && <Button variant="outlined" onClick={() => setImp({ csv: '', result: null })}>Import CSV</Button>}
            {manager && <Button variant="contained" onClick={() => setForm({ ...blankForm })}>Add account</Button>}
          </Stack>

          {rows && <Typography variant="caption" color="text.secondary" display="block" mb={1}>{counts.facebook} Facebook · {counts.instagram} Instagram shown</Typography>}
          {manager && picked.size > 0 && (
            <Alert severity="info" sx={{ mb: 1.5 }} action={<Stack direction="row" gap={0.5} flexWrap="wrap">
              {[['add_group', 'Add to group'], ['remove_group', 'Remove from group'], ['assign', 'Assign'], ['unassign', 'Unassign'], ['deactivate', 'Switch off'], ['activate', 'Switch on']].map(([a, l]) => (
                <Button key={a} size="small" disabled={busy} onClick={() => (['deactivate', 'activate'].includes(a)
                  ? act(() => api.post('/social-center/accounts/bulk', { ids: [...picked], action: a }), 'Done')
                  : setBulk({ action: a, groupId: '', userId: '' }))}>{l}</Button>
              ))}
            </Stack>}>{picked.size} selected</Alert>
          )}

          {error && <LoadError what="the accounts" error={error} onRetry={load} />}
          {!rows && !error && <CircularProgress size={24} />}
          {rows && !rows.length && <Alert severity="info">No accounts here{manager ? ' yet. Add one, or import the list as a CSV.' : '.'}</Alert>}
          {rows && !!rows.length && (
            <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {manager && <TableCell padding="checkbox"><Checkbox size="small" checked={allPicked} indeterminate={picked.size > 0 && !allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))} inputProps={{ 'aria-label': 'Select all shown' }} /></TableCell>}
                    <TableCell>Account</TableCell><TableCell>Type</TableCell><TableCell>Groups</TableCell><TableCell>Publishes it</TableCell>
                    <TableCell>Last confirmed post</TableCell><TableCell>Status</TableCell>{manager && <TableCell />}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} hover selected={picked.has(r.id)}>
                      {manager && <TableCell padding="checkbox"><Checkbox size="small" checked={picked.has(r.id)} onChange={() => { const n = new Set(picked); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); setPicked(n); }} inputProps={{ 'aria-label': `Select ${r.name}` }} /></TableCell>}
                      <TableCell>
                        <Stack direction="row" gap={1} alignItems="center">
                          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: PLATFORM_COLOR[r.platform] }} />
                          <Box>
                            <Typography variant="body2" fontWeight={600}>{r.profileUrl ? <Link href={r.profileUrl} target="_blank" rel="noopener noreferrer">{r.name}</Link> : r.name}</Typography>
                            <Typography variant="caption" color="text.secondary">{r.handle ? `@${r.handle}` : ''}{r.ownerName ? `${r.handle ? ' · ' : ''}owner ${r.ownerName}` : ''}</Typography>
                          </Box>
                        </Stack>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{r.typeLabel}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.connectionType === 'manual' ? 'Published by a person' : 'Connected through Meta'}</Typography>
                      </TableCell>
                      <TableCell>{r.groups.map((g) => <Chip key={g.id} size="small" label={g.name} sx={{ mr: 0.5, mb: 0.5 }} />)}</TableCell>
                      <TableCell>{r.assignees.map((a) => a.name).join(', ') || <Typography variant="caption" color="text.secondary">Nobody yet</Typography>}</TableCell>
                      <TableCell>{r.lastConfirmedAt ? formatDateTime(r.lastConfirmedAt) : '—'}</TableCell>
                      <TableCell><Chip size="small" color={r.status === 'active' ? 'success' : 'default'} label={r.status === 'active' ? 'Active' : 'Switched off'} /></TableCell>
                      {manager && (
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {r.connectionType === 'manual' && <Button size="small" onClick={() => setForm({ id: r.id, accountType: r.accountType ?? 'facebook_profile', displayName: r.name, handle: r.handle ?? '', profileUrl: r.profileUrl ?? '', ownerName: r.ownerName ?? '', notes: r.notes ?? '' })}>Edit</Button>}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
        </>
      )}

      {view === 'groups' && (
        <>
          {manager && <Button variant="contained" sx={{ mb: 2 }} onClick={() => setGForm({ name: '', kind: 'campaign', description: '' })}>New group</Button>}
          {!groups.length && <Alert severity="info">No groups yet. A group gathers accounts by campaign, brand, project or team, so a post can be prepared for all of them at once.</Alert>}
          {!!groups.length && (
            <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Group</TableCell><TableCell>Kind</TableCell><TableCell align="right">Accounts</TableCell><TableCell>Status</TableCell>{manager && <TableCell />}</TableRow></TableHead>
                <TableBody>
                  {groups.map((g) => (
                    <TableRow key={g.id} hover>
                      <TableCell><Typography variant="body2" fontWeight={600}>{g.name}</Typography>{g.description && <Typography variant="caption" color="text.secondary">{g.description}</Typography>}</TableCell>
                      <TableCell sx={{ textTransform: 'capitalize' }}>{g.kind}</TableCell>
                      <TableCell align="right"><Link component="button" onClick={() => { setF({ ...f, groupId: g.id, status: '' }); setView('accounts'); }}>{g.accounts}</Link></TableCell>
                      <TableCell>{g.archived ? 'Archived' : 'In use'}</TableCell>
                      {manager && <TableCell align="right"><Button size="small" onClick={() => setGForm(g)}>Edit</Button></TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
        </>
      )}

      <Dialog open={!!form} onClose={() => setForm(null)} fullWidth maxWidth="sm">
        <DialogTitle>{form?.id ? `Edit ${form.displayName}` : 'Add an account'}</DialogTitle>
        <DialogContent>
          {form && (
            <Stack gap={2} mt={1}>
              <Alert severity="info">Only the account's name and link are kept. Its password and sign-in stay with the person who publishes, on their own phone or computer.</Alert>
              <TextField size="small" select label="Type" value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value })}>
                <MenuItem value="facebook_profile">Facebook personal profile</MenuItem>
                <MenuItem value="instagram_personal">Instagram personal account</MenuItem>
              </TextField>
              <TextField size="small" label="Name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
              <TextField size="small" label="Handle (optional)" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} />
              <TextField size="small" label="Profile link (optional)" placeholder={form.accountType === 'facebook_profile' ? 'https://www.facebook.com/…' : 'https://www.instagram.com/…'} value={form.profileUrl} onChange={(e) => setForm({ ...form, profileUrl: e.target.value })} />
              <TextField size="small" label="Owner (optional)" value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} />
              <TextField size="small" label="Notes (optional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} multiline minRows={2} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between' }}>
          <Box>
            {form?.id && (() => {
              const r = rows?.find((x) => x.id === form.id);
              return <>
                <Button color="inherit" disabled={busy} onClick={() => act(() => api.post(`/social-center/accounts/${form.id}/active`, { active: r?.status !== 'active' }), r?.status === 'active' ? 'Switched off' : 'Switched on').then((ok) => ok && setForm(null))}>{r?.status === 'active' ? 'Switch off' : 'Switch on'}</Button>
                <Button color="error" disabled={busy} onClick={() => act(() => api.delete(`/social-center/accounts/${form.id}`), 'Removed (its history is kept)').then((ok) => ok && setForm(null))}>Remove</Button>
              </>;
            })()}
          </Box>
          <Box>
            <Button onClick={() => setForm(null)}>Cancel</Button>
            <Button variant="contained" disabled={busy || !form?.displayName.trim()} onClick={saveAccount}>Save</Button>
          </Box>
        </DialogActions>
      </Dialog>

      <Dialog open={!!bulk} onClose={() => setBulk(null)} fullWidth maxWidth="xs">
        <DialogTitle>{picked.size} accounts</DialogTitle>
        <DialogContent>
          {bulk && (bulk.action.includes('group')
            ? <TextField size="small" select fullWidth label="Group" sx={{ mt: 1 }} value={bulk.groupId} onChange={(e) => setBulk({ ...bulk, groupId: e.target.value })}>
              {groups.filter((g) => !g.archived).map((g) => <MenuItem key={g.id} value={g.id}>{g.name} ({g.kind})</MenuItem>)}
            </TextField>
            : <TextField size="small" select fullWidth label="Person who publishes" sx={{ mt: 1 }} value={bulk.userId} onChange={(e) => setBulk({ ...bulk, userId: e.target.value })}>
              {staff.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
            </TextField>)}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulk(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !(bulk?.groupId || bulk?.userId)}
            onClick={() => bulk && act(() => api.post('/social-center/accounts/bulk', { ids: [...picked], ...bulk }), 'Done').then((ok) => ok && setBulk(null))}>Apply</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!imp} onClose={() => setImp(null)} fullWidth maxWidth="md">
        <DialogTitle>Import accounts from a CSV</DialogTitle>
        <DialogContent>
          {imp && (
            <Stack gap={2} mt={1}>
              <Typography variant="body2" color="text.secondary">
                Columns, in any order: type (facebook or instagram), name, handle, profile_url, owner, notes, groups (names separated by ;), assignee (email). Check first; nothing is created until Import.
              </Typography>
              <Button variant="outlined" component="label" sx={{ alignSelf: 'flex-start' }}>Choose a CSV file<input hidden type="file" accept=".csv,text/csv" onChange={(e) => { const file = e.target.files?.[0]; if (file) readFile(file); e.currentTarget.value = ''; }} /></Button>
              <TextField size="small" label="…or paste it here" multiline minRows={4} maxRows={10} value={imp.csv} onChange={(e) => setImp({ csv: e.target.value, result: null })} />
              {imp.result && (
                <Alert severity={imp.result.skipped ? 'warning' : 'success'}>
                  {imp.result.committed ? `${imp.result.created} created` : `${imp.result.wouldCreate} would be created`}, {imp.result.skipped} skipped, of {imp.result.rows} rows.
                </Alert>
              )}
              {imp.result?.results?.some((r: any) => r.reason) && (
                <Box sx={{ maxHeight: 240, overflowY: 'auto' }}>
                  {imp.result.results.filter((r: any) => r.reason).map((r: any) => <Typography key={r.row} variant="caption" display="block">Row {r.row} · {r.name}: {r.reason}</Typography>)}
                </Box>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImp(null)}>Close</Button>
          <Button disabled={busy || !imp?.csv.trim()} onClick={() => runImport(false)}>Check</Button>
          <Button variant="contained" disabled={busy || !imp?.result || imp.result.committed || !imp.result.wouldCreate} onClick={() => runImport(true)}>Import {imp?.result?.wouldCreate ?? ''}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!gForm} onClose={() => setGForm(null)} fullWidth maxWidth="xs">
        <DialogTitle>{gForm?.id ? `Edit ${gForm.name}` : 'New group'}</DialogTitle>
        <DialogContent>
          {gForm && (
            <Stack gap={2} mt={1}>
              <TextField size="small" label="Name" value={gForm.name ?? ''} onChange={(e) => setGForm({ ...gForm, name: e.target.value })} />
              <TextField size="small" select label="Kind" value={gForm.kind ?? 'campaign'} onChange={(e) => setGForm({ ...gForm, kind: e.target.value })}>
                {KINDS.map((k) => <MenuItem key={k} value={k} sx={{ textTransform: 'capitalize' }}>{k}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Description (optional)" value={gForm.description ?? ''} onChange={(e) => setGForm({ ...gForm, description: e.target.value })} />
              {gForm.id && <FormControlLabel control={<Switch checked={!!gForm.archived} onChange={(e) => setGForm({ ...gForm, archived: e.target.checked })} />} label="Archived" />}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGForm(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || !gForm?.name?.trim()}
            onClick={() => gForm && act(() => (gForm.id ? api.patch(`/social-center/groups/${gForm.id}`, gForm) : api.post('/social-center/groups', gForm)), 'Saved').then((ok) => ok && setGForm(null))}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
