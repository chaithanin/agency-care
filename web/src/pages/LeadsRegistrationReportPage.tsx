import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Paper, Stack, Chip, Button, Table, TableHead, TableRow, TableCell, TableBody,
  TableContainer, ToggleButtonGroup, ToggleButton, Tooltip,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AssessmentIcon from '@mui/icons-material/Assessment';
import { api, errMsg } from '../api/client';
import { leadRegistration, REGISTRATION_FIELDS } from '../utils/leadRegistration';
import { exportTableToPdf } from '../utils/exportPdf';
import EmptyState from '../components/EmptyState';
import SearchField, { useTextFilter } from '../components/SearchField';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';
import { useBackTo } from '../hooks/useBackTo';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import DrillDown from '../components/DrillDown';
import FromToDates from '../components/FromToDates';
import PeopleFilterSelect from '../components/PeopleFilterSelect';
import { useIsManagement } from '../auth/managementAccess';
import { ExportOnly } from '../auth/exportAccess';
import { NO_DATES, chosenDates, datesApply, onDates, peopleOf, type FromTo } from '../utils/listFilters';

interface Lead {
  id: string; name: string; phone?: string; mobile?: string; email?: string;
  nationalId?: string; leadType?: string; source?: string; ownerIds?: string[]; ownerName?: string;
  primaryType?: string; createdAt?: string;
}

/**
 * The lead's owners, with faces where they can be matched to an id with certainty.
 *
 * The server sends `ownerIds` (employee ids) and `ownerName` as ONE comma-joined string built from
 * those ids — but it drops any id with no matching employee, and falls back to a legacy free-text
 * owner when there are no ids at all. So the two are only safely paired by position when the counts
 * agree. When they do not, the names are shown as they arrive: a face against the wrong name is
 * worse than no face, because the reader has no way to tell it is wrong.
 */
function Owners({ lead, photos }: { lead: { ownerIds?: string[]; ownerName?: string }; photos: { byEmployee: Record<string, string> } }) {
  const names = (lead.ownerName ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  const ids = lead.ownerIds ?? [];
  if (!names.length) return null;
  if (ids.length !== names.length) {
    // Unpaired: each name is looked up by itself, which finds a face only for a name exactly one
    // person has — never a face borrowed from the id beside it.
    return (
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        {names.map((n, i) => <StaffName key={`${n}-${i}`} name={n} />)}
      </Stack>
    );
  }
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      {names.map((n, i) => (
        <PersonChip key={`${ids[i]}-${i}`} name={n} photoUrl={photos.byEmployee[ids[i]]} />
      ))}
    </Stack>
  );
}

/**
 * A lead's owners as people for the Owner filter: each id with its name when the two lists pair up
 * (see `Owners` above for why they may not), otherwise the id alone, named by another lead if any.
 */
const NOBODY: string[] = [];

function ownerPairs(lead: { ownerIds?: string[]; ownerName?: string }): { id: string; name: string | null }[] {
  const ids = lead.ownerIds ?? [];
  const names = (lead.ownerName ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  return ids.map((id, i) => ({ id, name: names.length === ids.length ? names[i] : null }));
}

export default function LeadsRegistrationReportPage() {
  const navigate = useNavigate();
  const backToCustomers = useBackTo('/customers');
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [err, setErr] = useState('');
  const [filter, setFilter] = usePageState<'all' | 'incomplete' | 'complete'>('leadsReg.filter', 'all', { url: 'status' });
  const photos = useStaffPhotos();

  const load = () => {
    // Backend caps `limit` at 200 per page → must page through ALL rows so the report's
    // totals match the Lead Registration list (which shows the true `total`).
    setErr(''); setLeads(null);
    (async () => {
      try {
        const PAGE = 200;
        let page = 1;
        let total = Infinity;
        const all: Lead[] = [];
        while (all.length < total && page <= 200 /* safety cap */) {
          const r = await api.get('/customer-leads', { params: { scope: 'company', primary: 'all', limit: PAGE, page } });
          const items: Lead[] = Array.isArray(r.data) ? r.data : (r.data?.items ?? []);
          total = typeof r.data?.total === 'number' ? r.data.total : all.length + items.length;
          all.push(...items);
          if (items.length < PAGE) break;
          page++;
        }
        // ตัด virtual agency rows ออก (id ขึ้นต้น 'ag:') — รายงานนี้นับเฉพาะ lead จริง
        setLeads(all.filter((l) => !String(l.id).startsWith('ag:')));
      } catch (e) { setErr(errMsg(e)); setLeads([]); }
    })();
  };
  useEffect(() => { load(); }, []);

  const enriched = useMemo(
    () => (leads ?? []).map((l) => ({ ...l, reg: leadRegistration(l) })),
    [leads],
  );

  // #40: the day a lead was registered, From–To, and for management its owners. Every lead is
  // already here (the loader pages through all of them), so both narrow in the browser, and the
  // figures above the list count only the leads they leave. Empty, they leave every lead.
  const management = useIsManagement();
  const [dates, setDates] = usePageState<FromTo>('leadsReg.dates', NO_DATES);
  const [owners, setOwners] = usePageState<string[]>('leadsReg.owners', []);
  const range = useMemo(() => chosenDates(dates), [dates]);
  const ownerOptions = useMemo(() => peopleOf(enriched.flatMap(ownerPairs), (p) => p), [enriched]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: dates, set: setDates },
    seller: management ? { people: ownerOptions, current: owners, set: (id) => setOwners(id ? [id] : []) } : undefined,
  });
  const picked = management ? owners : NOBODY;
  const inScope = useMemo(() => enriched.filter((l) => onDates(l.createdAt, range)
    && (!picked.length || (l.ownerIds ?? []).some((id) => picked.includes(id)))), [enriched, range, picked]);
  const scoped = datesApply(range) || picked.length > 0;

  const summary = useMemo(() => {
    const total = inScope.length;
    const complete = inScope.filter((l) => l.reg.complete).length;
    const byMissing: Record<string, number> = {};
    for (const f of REGISTRATION_FIELDS) byMissing[f] = inScope.filter((l) => l.reg.missing.includes(f)).length;
    return { total, complete, incomplete: total - complete, byMissing };
  }, [inScope]);

  // The three buttons narrow by registration state; this narrows by text. Both run over every lead
  // the report loaded - the loader pages through all of them, so this searches the whole report and
  // not a first page of 200.
  const { query, setQuery, filter: byText, active: searching } = useTextFilter<typeof enriched[number]>(
    (l) => [l.name, l.phone, l.mobile, l.email, l.nationalId, l.leadType, l.source, l.ownerName,
      ...l.reg.missing],
    '', 'leadsReg.q',
  );
  const byState = inScope.filter((l) =>
    filter === 'all' ? true : filter === 'complete' ? l.reg.complete : !l.reg.complete);
  const shown = byText(byState);

  const contact = (l: Lead) => l.phone || l.mobile || l.email || '';

  const exportCsv = () => {
    const head = ['Name', 'Contact', 'Lead Type', 'Source', 'Owner', 'Status', 'Missing'];
    const lines = shown.map((l) => [
      l.name, contact(l), l.leadType ?? '', l.source ?? '', l.ownerName ?? '',
      l.reg.complete ? 'Registered' : 'Incomplete', l.reg.missing.join(' / '),
    ].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','));
    const csv = 'Leads Registration Report\n' + [head.join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = 'leads-registration-report.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const pct = summary.total ? Math.round((summary.complete / summary.total) * 100) : 0;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Lead Registration', to: '/customers' }, { label: 'Leads Registration Report' }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <AssessmentIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>Leads Registration Report</Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={backToCustomers}>Back to Customers</Button>
        <ExportOnly>
        <Button variant="outlined" disabled={!leads || !!err} onClick={() => exportTableToPdf('leads-reg-print', 'leads-registration-report', 'Leads Registration Report')}>Export PDF</Button>
        <Button variant="outlined" disabled={!leads || !!err} onClick={exportCsv}>Export CSV</Button>
        </ExportOnly>
      </Stack>

      {err ? <LoadError what="the registration report" error={err} onRetry={load} /> : !leads ? (
        <Paper variant="outlined"><Table size="small"><TableBody><TableSkeleton cols={7} /></TableBody></Table></Paper>
      ) : (
        <Box id="leads-reg-print" sx={{ bgcolor: 'background.paper' }}>
          {/* Summary cards */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(4,1fr)' }, gap: 1.5, mb: 2 }}>
            <Kpi label="Total leads" value={String(summary.total)}
              onClick={() => setFilter('all')} active={filter === 'all'} />
            <Kpi label="Fully registered" value={String(summary.complete)} sub={`${pct}%`} color="success.main"
              onClick={() => setFilter('complete')} active={filter === 'complete'} />
            <Kpi label="Incomplete" value={String(summary.incomplete)} color={summary.incomplete ? 'warning.main' : 'text.primary'}
              onClick={() => setFilter('incomplete')} active={filter === 'incomplete'} />
            <Kpi label="Registration rate" value={`${pct}%`} />
          </Box>

          {/* Missing-field breakdown */}
          <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Leads missing each field</Typography>
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 0.5 }}>
              {REGISTRATION_FIELDS.map((f) => (
                <Chip key={f} size="small" variant="outlined"
                  color={summary.byMissing[f] ? 'warning' : 'default'}
                  label={`${f}: ${summary.byMissing[f]}`} />
              ))}
            </Stack>
          </Paper>

          <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v) => v && setFilter(v)} sx={{ mb: 1.5 }}>
            <ToggleButton value="all">All ({summary.total})</ToggleButton>
            <ToggleButton value="incomplete">Incomplete ({summary.incomplete})</ToggleButton>
            <ToggleButton value="complete">Registered ({summary.complete})</ToggleButton>
          </ToggleButtonGroup>

          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            <SearchField value={query} onChange={setQuery}
              placeholder="Search lead, contact, source, owner or missing field" width={360} />
            <FromToDates what="Registered" value={dates} onChange={setDates} backwards={range === 'backwards'} />
            {management && (
              <PeopleFilterSelect label="Owner" allLabel="All owners" noun="owner" people={ownerOptions}
                value={owners} onChange={setOwners} />
            )}
            {searching && (
              <Typography variant="caption" color="text.secondary">
                {shown.length} of {byState.length}
              </Typography>
            )}
          </Stack>

          <TableContainer component={Paper} variant="outlined" sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Contact</TableCell>
                  <TableCell>Lead Type</TableCell>
                  <TableCell>Source</TableCell>
                  <TableCell>Owner</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Missing</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((l) => (
                  <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/customers/${l.id}`)}>
                    <TableCell><Typography variant="body2" fontWeight={600}>{l.name}</Typography></TableCell>
                    <TableCell>{contact(l) || <Typography variant="caption" color="error">—</Typography>}</TableCell>
                    <TableCell>{l.leadType || <Typography variant="caption" color="error">—</Typography>}</TableCell>
                    <TableCell>{l.source || <Typography variant="caption" color="error">—</Typography>}</TableCell>
                    <TableCell>{l.ownerName ? <Owners lead={l} photos={photos} /> : <Typography variant="caption" color="error">—</Typography>}</TableCell>
                    <TableCell>
                      {l.reg.complete
                        ? <Chip size="small" color="success" label="Registered" />
                        : <Chip size="small" color="warning" variant="outlined" label={`Incomplete (${l.reg.missing.length})`} />}
                    </TableCell>
                    <TableCell>
                      {l.reg.missing.length
                        ? <Tooltip title={l.reg.missing.join(', ')}><Typography variant="caption">{l.reg.missing.join(', ')}</Typography></Tooltip>
                        : '—'}
                    </TableCell>
                  </TableRow>
                ))}
                {shown.length === 0 && (
                  <TableRow><TableCell colSpan={7} sx={{ p: 0 }}>
                    {summary.total === 0 && scoped
                      ? <EmptyState title="No leads on these dates or for these owners" message="No lead registered between these dates belongs to the owners picked. Choose others or clear them."
                          onCreate={() => { setDates(NO_DATES); setOwners([]); }} createLabel="Clear the dates and owners" />
                      : summary.total === 0
                      ? <EmptyState title="No leads yet" message="Leads registered on the Lead Registration page appear in this report." />
                      : byState.length === 0
                        ? <EmptyState title="No matching leads" message="No leads are in this group. Pick another filter above." onCreate={() => setFilter('all')} createLabel="Show all" />
                        : <EmptyState title={`No lead matches “${query}”`}
                            message="The search looks at the name, every contact detail, the lead type, the source, the owner and the names of the missing fields."
                            onCreate={() => setQuery('')} createLabel="Clear search" />}
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Box>
  );
}

/**
 * `onClick` rather than `to`: the rows this figure counted are already on the page.
 *
 * `summary` is a useMemo over the same `rows` the table renders, and the filter below already
 * splits them the same three ways — its buttons are even labelled with these very numbers. So a
 * click sets that filter and the list cannot disagree with the figure: they are one computation.
 * Navigating somewhere instead would have had to re-derive the set from another query, which is
 * how a tile reading 3 opens a list of 7. See components/DrillDown.tsx.
 */
function Kpi({ label, value, sub, color, onClick, active }: {
  label: string; value: string; sub?: string; color?: string; onClick?: () => void; active?: boolean;
}) {
  return (
    <DrillDown onClick={onClick} active={active} label={onClick ? `Show ${label}` : undefined}>
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Typography fontSize={11} color="text.secondary">{label}</Typography>
        <Typography fontSize={24} fontWeight={800} sx={{ color: color ?? 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
        {sub && <Typography fontSize={11} color="text.secondary">{sub}</Typography>}
      </Paper>
    </DrillDown>
  );
}
