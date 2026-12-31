import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Paper, Stack,
  Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, type Theme,
} from '@mui/material';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';
import RuleRoundedIcon from '@mui/icons-material/RuleRounded';
import { api, errMsg } from '../../api/client';
import { featureOn, useAuth } from '../../auth/AuthContext';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import SearchField from '../../components/SearchField';
import { TableSkeleton } from '../../components/Skeletons';
import TablePager from '../../components/TablePager';
import ContactLogDialog from '../../components/ContactLogDialog';
import { toast } from '../../components/toast';
import { PageHistoryButton } from '../../components/ActivityHistoryDrawer';
import { useDebounced } from '../../hooks/useDebounced';
import { usePref } from '../../hooks/usePref';
import { phoneCards } from '../../utils/phoneCards';
import ArrivedFilter from './ArrivedFilter';
import OnlineLeadRow, { ROW_CELLS, type LeadItem } from './OnlineLeadRow';
import LeadHistoryDialog from './LeadHistoryDialog';
import SourcesPanel from './SourcesPanel';
import RulesDialog from './RulesDialog';
import ProposeDialog from './ProposeDialog';
import { modeLabel, type RulesState } from './onlineRules';
import { FILTERS, SECTIONS, SORTS, VIEWS, anyFilter, askedOf, originButtons, withChange, type Kind, type View } from './onlineLeads';

/**
 * Online Sale → Online Leads (owner, 2026-11-27; rebuilt 2026-12-08). Leads and message contacts in
 * two sections, each with its own tabs and counts. Search by any word, by the day they arrived, by
 * seller and by source; the counts follow. Newest first, and where somebody is waiting, the most urgent
 * first. Every row shows its seller, the last contact and what was written.
 */
interface Queue {
  kind: Kind; view: View; page: number; pageSize: number; total: number; byKind: Record<Kind, Record<View, number>>;
  incomplete: boolean; missing: string[]; items: LeadItem[];
  /** People in respond.io who are nobody's customer: in neither list. Null for those who cannot open Conversations. */
  respondIoOnly: number | null;
}
interface Seller { id: string; name: string; position: string; canBeTold: boolean }
interface Holder { key: string; employeeId: string | null; name: string; left: boolean; records: number }
const POSITION_LABEL: Record<string, string> = { sales: 'Sales', closer: 'Closer', online_sale: 'Online Sale' };
const num = (v: number | undefined) => (v === undefined ? '' : ` (${v.toLocaleString('en-US')})`);

/**
 * On a phone each lead is one card (OnlineLeadRow's PhoneLead, owner 2026-12-29), a row of its own with
 * room around it. The loading rows still have the table's cells and are laid out by number.
 */
const PHONE = phoneCards(2, 6);
const PHONE_LIST = { ...PHONE, '& tbody tr': { ...PHONE['& tbody tr'], px: 1, py: 1.5 } };

export default function OnlineLeadsPage() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  // the same width the table turns into cards at (utils/phoneCards.ts); read at once, so a phone never draws the table first
  const phone = useMediaQuery((t: Theme) => t.breakpoints.down('sm'), { noSsr: true });
  const ask = useMemo(() => askedOf(sp), [sp]);
  const [size, setSize] = usePref<number>('online-leads.pageSize', 50);
  const [data, setData] = useState<Queue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [holders, setHolders] = useState<Holder[]>([]);
  const [assignOpen, setAssignOpen] = useState(false);
  const [sellerId, setSellerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [contactFor, setContactFor] = useState<LeadItem | null>(null);
  const [historyOf, setHistoryOf] = useState<LeadItem | null>(null);
  // the online-lead rules (2026-12-10): read by everybody here, changed and applied by managers
  const [rules, setRules] = useState<RulesState | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);

  const change = useCallback((c: Record<string, string>) => setSp((now) => withChange(now, c), { replace: true }), [setSp]);

  // the box follows what is typed; the address, and so the search, follows once it stops
  const [typed, setTyped] = useState(ask.search);
  const settled = useDebounced(typed.trim(), 400);
  const asked = useRef(ask.search);
  // `change` is new with every address; only new words may write the address, or a cleared search came back
  const latest = useRef(change);
  latest.current = change;
  useEffect(() => { if (settled !== asked.current) { asked.current = settled; latest.current({ search: settled }); } }, [settled]);
  useEffect(() => { if (ask.search !== asked.current) { asked.current = ask.search; setTyped(ask.search); } }, [ask.search]);

  const turn = useRef(0);
  const load = useCallback(() => {
    const mine = ++turn.current; // an answer that arrives after a newer question is dropped
    setError(''); setLoading(true); setPicked(new Set());
    const params = Object.fromEntries(Object.entries({ ...ask, pageSize: size }).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)]));
    api.get<Queue>('/online-sale/queue', { params })
      .then((r) => { if (mine === turn.current) setData(r.data); })
      .catch((e) => { if (mine === turn.current) { setData(null); setError(errMsg(e)); } })
      .finally(() => { if (mine === turn.current) setLoading(false); });
  }, [ask, size]);
  useEffect(load, [load]);
  const loadPeople = useCallback(() => { api.get<Holder[]>('/online-sale/holders').then((r) => setHolders(r.data ?? [])).catch(() => setHolders([])); }, []);
  useEffect(loadPeople, [loadPeople]);
  useEffect(() => { api.get<Seller[]>('/online-sale/sellers').then((r) => setSellers(r.data ?? [])).catch(() => setSellers([])); }, []);
  useEffect(() => { api.get<RulesState>('/online-sale/rules').then((r) => setRules(r.data)).catch(() => setRules(null)); }, []);
  const canPropose = !!rules?.canEdit && rules.rules.mode !== 'off';

  const items = !loading && data ? data.items : [];
  // a page that no longer exists (a filter or somebody else's work made the list shorter)
  useEffect(() => { if (!loading && data && data.total > 0 && !data.items.length && ask.page > 1) change({ page: '' }); }, [loading, data, ask.page, change]);
  const counts = data?.byKind[ask.kind];
  const section = SECTIONS.find((s) => s.key === ask.kind)!;
  const noun = (n: number) => (ask.kind === 'lead' ? (n === 1 ? 'lead' : 'leads') : n === 1 ? 'message contact' : 'message contacts');
  const other: Kind = ask.kind === 'lead' ? 'message' : 'lead';
  const filtered = anyFilter(ask);
  const allPicked = items.length > 0 && items.every((i) => picked.has(i.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const origins = useMemo(() => new Set(ask.origin.split(',').filter(Boolean)), [ask.origin]);
  const toggleOrigin = (k: string) => { const n = new Set(origins); if (n.has(k)) n.delete(k); else n.add(k); change({ origin: [...n].join(',') }); };
  const clearFilters = () => { asked.current = ''; setTyped(''); change(Object.fromEntries(FILTERS.map((k) => [k, '']))); };

  const assign = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ assigned: number; unchanged: number; seller: { name: string }; told: boolean }>('/online-sale/assign', { leadIds: [...picked], employeeId: sellerId });
      toast.success(`${r.data.assigned} assigned to ${r.data.seller.name}${r.data.told ? '. They were told' : ''}${r.data.unchanged ? ` (${r.data.unchanged} already theirs)` : ''}`);
      setAssignOpen(false); setSellerId(''); load(); loadPeople();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1}>
        <SupportAgentRoundedIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Online Leads</Typography>
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="outlined" startIcon={<RuleRoundedIcon />} onClick={() => setRulesOpen(true)}>
          Rules{rules ? `: ${modeLabel(rules.saved ? rules.rules.mode : 'off')}` : ''}
        </Button>
        <PageHistoryButton />
      </Stack>

      <SourcesPanel />

      <ToggleButtonGroup exclusive value={ask.kind} onChange={(_, v) => v && change({ kind: v === 'message' ? 'message' : '' })} aria-label="Leads or messages"
        sx={{ width: { xs: '100%', sm: 'auto' }, mb: 0.75 }}>
        {SECTIONS.map((s) => (
          <ToggleButton key={s.key} value={s.key} color="primary" sx={{ px: 3, py: 0.75, flex: { xs: 1, sm: 'none' }, fontSize: 18, fontWeight: 800, textTransform: 'none' }}>
            {s.label}{num(data?.byKind[s.key].all)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Typography variant="body2" color="text.secondary" mb={1.5} maxWidth="90ch">
        {section.about} A new one is answered within 1 hour (09:00–18:00); its seller is reminded when the hour comes, and managers are told an hour later.
        {ask.kind === 'message' && !!data?.respondIoOnly && (
          <> {data.respondIoOnly.toLocaleString('en-US')} more people wrote in respond.io and are not customers: <Link component={RouterLink} to="/conversations">read them in Conversations</Link>.</>
        )}
      </Typography>

      <Tabs value={ask.view} onChange={(_, v) => change({ view: v })} variant="scrollable" scrollButtons="auto" sx={{ mb: 1.5 }}>
        {VIEWS.map((v) => <Tab key={v.key} value={v.key} label={`${v.label}${num(counts?.[v.key])}`} sx={{ textTransform: 'none', fontWeight: 700 }} />)}
      </Tabs>

      <Stack direction="row" gap={1} mb={1} flexWrap="wrap" alignItems="center">
        <Box sx={{ flex: '1 1 280px', display: 'flex', '& > *': { flex: 1 } }}>
          <SearchField value={typed} onChange={setTyped} placeholder="Search name, phone, seller, campaign, project, notes" width={0} />
        </Box>
        <ArrivedFilter value={{ from: ask.from, to: ask.to }} onChange={(r) => change({ from: r.from, to: r.to })} />
        <TextField select size="small" label="Seller" value={ask.seller} onChange={(e) => change({ seller: e.target.value })} InputLabelProps={{ shrink: true }}
          SelectProps={{ displayEmpty: true }} sx={{ width: { xs: '100%', sm: 190 } }}>
          <MenuItem value="">All sellers</MenuItem>
          {/* a saved link may name somebody who holds nothing now */}
          {ask.seller && !holders.some((h) => h.key === ask.seller) && <MenuItem value={ask.seller}>{ask.seller.startsWith('name:') ? ask.seller.slice(5) : 'Chosen seller'}</MenuItem>}
          {holders.map((h) => <MenuItem key={h.key} value={h.key}>{h.name}{h.left ? ' (has left)' : ''} · {h.records.toLocaleString('en-US')}</MenuItem>)}
        </TextField>
      </Stack>
      <Stack direction="row" gap={0.75} mb={1.5} flexWrap="wrap" alignItems="center">
        {originButtons(featureOn(user, 'respondIo')).map((o) => (
          <Chip key={o.key} label={o.label} clickable color={origins.has(o.key) ? 'primary' : 'default'} onClick={() => toggleOrigin(o.key)} aria-pressed={origins.has(o.key)} />
        ))}
        {filtered && <Button size="small" onClick={clearFilters}>Clear filters</Button>}
        <Box sx={{ flex: 1 }} />
        <TextField select size="small" label="Order" value={ask.sort} onChange={(e) => change({ sort: e.target.value })} sx={{ width: { xs: 180, sm: 190 } }}>
          {SORTS.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
        </TextField>
        {canPropose && ask.view === 'unassigned' && (
          <Button variant="outlined" disabled={!counts?.unassigned} onClick={() => setProposeOpen(true)}>Propose sellers…</Button>
        )}
        <Button variant="contained" disabled={!picked.size} onClick={() => setAssignOpen(true)}>
          Assign{picked.size ? ` ${picked.size}` : ''} to…
        </Button>
      </Stack>

      {data?.incomplete && !loading && <Alert severity="warning" sx={{ mb: 1.5 }}>Could not be read just now: {data.missing.join(', ')}. They are missing below, not empty.</Alert>}

      <Paper variant="outlined" sx={{ overflowX: 'auto', mb: 2 }}>
        {error ? <Box p={2}><LoadError what="the online leads" error={error} onRetry={load} /></Box> : (
          <Table size="small" sx={(t) => ({ minWidth: 940, '& td': { verticalAlign: 'top' }, '& td, & th': { px: 1.25 }, [t.breakpoints.down('sm')]: PHONE_LIST })}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell padding="checkbox">
                  <Checkbox size="small" checked={allPicked} indeterminate={picked.size > 0 && !allPicked}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((i) => i.id)))} inputProps={{ 'aria-label': 'Select all on this page' }} />
                </TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Came from</TableCell>
                <TableCell>Arrived</TableCell>
                <TableCell>Seller</TableCell>
                <TableCell>Contacts, last talk, next plan</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={ROW_CELLS} />}
              {items.map((it) => (
                <OnlineLeadRow key={it.id} it={it} phone={phone} query={ask.search} picked={picked.has(it.id)} onPick={() => toggle(it.id)} onContacted={() => setContactFor(it)} onHistory={() => setHistoryOf(it)} />
              ))}
              {!loading && data && !items.length && (
                <TableRow><TableCell colSpan={ROW_CELLS} sx={{ p: 0 }}>
                  <EmptyState title={filtered ? `No ${noun(2)} match these filters` : 'Nothing here'}
                    message={filtered ? 'Every word you search for must be found. Try fewer words, other dates, or another tab.'
                      : ask.view === 'unassigned' ? `All ${noun(2)} have a seller.` : `No ${noun(2)} in this tab.`}>
                    <Stack direction="row" gap={1} justifyContent="center" flexWrap="wrap">
                      {filtered && data.byKind[other][ask.view] > 0 && (
                        <Button variant="outlined" onClick={() => change({ kind: other === 'message' ? 'message' : '' })}>
                          {data.byKind[other][ask.view].toLocaleString('en-US')} found in {other === 'message' ? 'Messages' : 'Leads'}
                        </Button>
                      )}
                      {filtered && counts && counts.all > 0 && ask.view !== 'all' && <Button variant="outlined" onClick={() => change({ view: 'all' })}>{counts.all.toLocaleString('en-US')} found in All</Button>}
                      {filtered && <Button onClick={clearFilters}>Clear filters</Button>}
                    </Stack>
                  </EmptyState>
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        )}
        {data && !error && (
          <TablePager count={data.total} page={Math.min(ask.page, Math.max(1, Math.ceil(data.total / size))) - 1} rowsPerPage={size}
            onPageChange={(_, p) => change({ page: p ? String(p + 1) : '' })}
            onRowsPerPageChange={(e) => { setSize(parseInt(e.target.value, 10)); change({ page: '' }); }} />
        )}
      </Paper>

      <Dialog open={assignOpen} onClose={busy ? undefined : () => setAssignOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Assign {picked.size} {ask.kind === 'lead' ? 'online ' : ''}{noun(picked.size)}</DialogTitle>
        <DialogContent>
          <TextField select fullWidth size="small" label="Seller" value={sellerId} onChange={(e) => setSellerId(e.target.value)} sx={{ mt: 1 }}>
            {sellers.map((s) => (
              <MenuItem key={s.id} value={s.id}>{s.name} · {POSITION_LABEL[s.position] ?? s.position}{s.canBeTold ? '' : ' (no login, will not be told)'}</MenuItem>
            ))}
          </TextField>
          <Alert severity="info" sx={{ mt: 1.5 }}>
            The seller gets one message listing them (LINE or in-app, as they chose). Each is answered within 1 hour.
            {ask.kind === 'message' && ' A message contact that has a seller is a lead: it moves to Leads.'}
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={assign} disabled={busy || !sellerId}>Assign</Button>
        </DialogActions>
      </Dialog>

      <LeadHistoryDialog lead={historyOf} onClose={() => setHistoryOf(null)} />
      <ContactLogDialog open={!!contactFor} leadId={contactFor?.id ?? null} leadName={contactFor?.name} onClose={() => setContactFor(null)} onSaved={load} />
      <RulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} onSaved={setRules} />
      <ProposeDialog open={proposeOpen} kind={ask.kind} onClose={() => setProposeOpen(false)} onApplied={() => { load(); loadPeople(); }} />
    </Box>
  );
}
