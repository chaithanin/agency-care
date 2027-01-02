import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Typography, Stack, TextField, MenuItem, Button, Paper, Chip,
  Table, TableHead, TableBody, TableRow, TableCell, Dialog, DialogTitle, DialogContent,
  DialogActions, IconButton, Grid, Autocomplete, Divider, Tooltip, useMediaQuery,
} from '@mui/material';
import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import { formatDate, formatDateTime } from '../utils/format';
import { businessDaysAgo, businessToday } from '../utils/today';
import { TableSkeleton, ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { toast } from '../components/toast';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import ResponsiveFilters from '../components/ResponsiveFilters';
import AgencyCard from '../components/AgencyCard';
import { useAuth } from '../auth/AuthContext';
import { exportOfficeVisitsPdf } from '../utils/exportOfficeVisitsPdf';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import RecordChat from '../components/RecordChat';
import StaffName from '../components/StaffName';
import { officeVisitsApi, OfficeVisit, ENTRY_TYPES, purposeEmoji, purposeLabel, channelLabel, visitStatusText,
  ACTIVITY_SCOPES, ActivityScopeFilter, scopeLabel, closerText, dealText } from '../api/officeVisits';
import { Link as RouterLink } from 'react-router-dom';
import { nextPlanStatusLabel, canEditOfficeVisit } from '../api/officeVisits';
import {
  OLD_CUSTOMER_PURPOSES, customerPurposesText, followUpText, isOldCustomerVisit, visitTypeText,
} from '../api/officeVisits';
import { PROJECTS } from '../api/projects';
import { PROJECTS_PRESENTED, presentedMatches, presentedProjects, presentedSummary, presentedText } from '../utils/projectsPresented';
import { ExportOnly } from '../auth/exportAccess';
import { usePageScope } from '../components/pageBar/PageScope';

const today = () => businessToday();
const daysAgo = (n: number) => businessDaysAgo(n);

interface UserOpt { id: string; name: string }

export default function OfficeVisitsPage({ summary = false }: { summary?: boolean } = {}) {
  // summary mode = Sales/Closer "Office Visits Summary": own reports only (server-scoped),
  // read-only chrome (no Create button, no delete column), but the report is still editable.
  const [searchParams] = useSearchParams();
  const [cardFor, setCardFor] = useState<string | null>(null);
  const { user } = useAuth();
  const isAdmin = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  // Who may edit an office visit is `canEditOfficeVisit` (api/officeVisits.ts): Agency Support
  // Manager and up, or the visit's own recorder / sales. It moved there on 2026-12-03 because the
  // CRM 360 report summary offers the same button.
  const isMobile = useMediaQuery('(max-width:600px)');

  // default: today + the past 2 days (or ?from= / ?to= of a link). Read from the address, never written
  // into it: on /plans the Routine Visits tab owns ?from= / ?to= (ActivityPlanPage folds this page in).
  const [from, setFrom] = usePageState('officeVisits.from', () => searchParams.get('from') || daysAgo(2));
  const [to, setTo] = usePageState('officeVisits.to', () => searchParams.get('to') || today());
  const [purpose, setPurpose] = usePageState('officeVisits.purpose', '');
  const [search, setSearch] = usePageState('officeVisits.q', '');
  const [saleId, setSaleId] = usePageState<UserOpt | null>('officeVisits.sale', null);
  // Old Customer report filters (2026-12-03) — all applied by the server
  const [customerKind, setCustomerKind] = usePageState('officeVisits.customerKind', ''); // '' | new | existing | blank
  const [customerPurpose, setCustomerPurpose] = usePageState('officeVisits.customerPurpose', '');
  const [project, setProject] = usePageState('officeVisits.project', '');
  const [unit, setUnit] = usePageState('officeVisits.unit', '');
  // Agency activities and customer activities are two reports now (owner, 2026-10-29). The
  // filter is client-side on purpose: the server already labels every row, and splitting here
  // keeps one fetch, so switching between the two reports is instant and the totals agree.
  const [scope, setScope] = usePageState<ActivityScopeFilter>('officeVisits.scope', 'all');
  // one project of the Projects presented box, picked from the report's chips (owner, 2027-01-02)
  const [shown, setShown] = usePageState('officeVisits.shownProject', '');
  const [userOpts, setUserOpts] = useState<UserOpt[]>([]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from, to }, set: (d) => { setFrom(d.from); setTo(d.to); } },
    seller: isAdmin ? { people: userOpts, current: saleId?.id ?? null, set: (_id, who) => setSaleId(who) } : undefined,
  });

  const [rows, setRows] = useState<OfficeVisit[] | null>(null);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [detail, setDetail] = useState<OfficeVisit | null>(null);
  const [editFor, setEditFor] = useState<OfficeVisit | null>(null);
  const [deleteFor, setDeleteFor] = useState<OfficeVisit | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // One fetch, two reports. `activityScope` comes from the server, so this is a filter and not
  // a second opinion about what an agency activity is.
  const inScope = (rows ?? []).filter((r) => scope === 'all' || (r.activityScope ?? 'unclassified') === scope);
  const visible = shown ? inScope.filter((r) => presentedMatches(r, shown)) : inScope;
  // how many projects were presented, over the report's rows before a project is picked, so its chips stay
  const presented = presentedSummary(inScope);
  const pg = usePagination(visible, 'office-visits');

  // Delete = admin/manager, Agency Support Manager, or the visit's creator (mirrors the backend rule).
  const canDelete = (r: OfficeVisit) => isAdmin
    || ['agency_support_manager', 'businessman'].includes(user?.employee?.position ?? '')
    || r.createdById === user?.id;
  const doDelete = async () => {
    if (!deleteFor || !deleteReason.trim()) return;
    setDeleting(true);
    try { await officeVisitsApi.remove(deleteFor.id, deleteReason.trim()); setDeleteFor(null); setDeleteReason(''); load(); }
    catch (e) { toast.error(errMsg(e)); } finally { setDeleting(false); }
  };

  useEffect(() => {
    if (!isAdmin) return;
    // names-only picker list, callable by every signed-in user (`/users` is admin-only).
    // `isAdmin` here includes `manager`, which the admin-only list refuses — so this was asked
    // for and refused by exactly the people the page meant to let through.
    api.get<UserOpt[]>('/users/options')
      .then((r) => setUserOpts(r.data ?? []))
      .catch(() => {});
  }, [isAdmin]);

  /**
   * FR14 - open one office visit straight from a link (`?open=<id>`).
   *
   * It is fetched BY ID, not looked for in `rows`: this page defaults to the last two days, and a
   * timeline entry from last month is not in that list. Searching the list would have failed
   * silently - the link would simply do nothing, which is the worst of the three outcomes.
   *
   * A visit the user may not read, or one that has been deleted, says so instead of leaving the
   * page looking like the link was ignored.
   */
  const openId = searchParams.get('open');
  const [openErr, setOpenErr] = useState('');
  useEffect(() => {
    if (!openId) return;
    let cancelled = false;
    officeVisitsApi.get(openId)
      .then((v) => { if (!cancelled) { setDetail(v); setOpenErr(''); } })
      .catch((e) => { if (!cancelled) setOpenErr(errMsg(e)); });
    return () => { cancelled = true; };
  }, [openId]);

  const load = useCallback(() => {
    setRows(null); setLoadError(null);
    const params: Record<string, string> = { from, to };
    if (purpose) params.purpose = purpose;
    if (search.trim()) params.search = search.trim();
    if (isAdmin && saleId) params.saleId = saleId.id;
    if (customerKind) params.customerKind = customerKind;
    if (customerPurpose) params.customerPurpose = customerPurpose;
    if (project.trim()) params.project = project.trim();
    if (unit.trim()) params.unit = unit.trim();
    officeVisitsApi.list(params).then(setRows).catch((e) => { setRows([]); setLoadError(errMsg(e)); });
  }, [from, to, purpose, search, saleId, isAdmin, customerKind, customerPurpose, project, unit]);

  useEffect(() => { load(); }, [load]);

  const totalPhotos = visible.reduce((s, r) => s + (r.photoCount ?? r.photos?.length ?? 0), 0);
  // Visit Purpose analytics for old customers, over exactly the rows on screen (deleted ones excluded,
  // as in every report). A purpose with no visits is left out rather than shown as 0.
  const oldRows = visible.filter((r) => !r.deletedAt && isOldCustomerVisit(r));
  const purposeCounts = OLD_CUSTOMER_PURPOSES
    .map((o) => ({ ...o, n: oldRows.filter((r) => r.customerPurposes?.includes(o.key)).length }))
    .filter((o) => o.n > 0);
  const followUpsNeeded = oldRows.filter((r) => r.followUpRequired === true).length;

  const handleExportPdf = () => {
    // Exports exactly what is on screen, including the Agency / Customer split — a report that
    // prints rows the reader filtered out is the bug this split was asked to fix.
    if (!visible.length) return;
    const scoped = scope === 'all' ? '' : ` — ${scopeLabel(scope)}`;
    exportOfficeVisitsPdf(
      visible.map((r) => ({
        date: new Date(r.visitAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }),
        customer: r.customerName ?? '-',
        type: [visitTypeText(r), r.onlineChannel ? channelLabel(r.onlineChannel) : '', r.location === 'project' && r.locationDetail ? r.locationDetail : '']
          .filter(Boolean).join(' · ') + (presentedText(r) ? `\n${presentedText(r)}` : '') || '-',
        discussion: r.note || '-',
        result: r.result || '-',
        problemHelp: r.problemHelp || '-',
        // an old customer's follow-up says who does it, and "No follow-up" is printed as an answer
        nextPlan: [r.nextAction, isOldCustomerVisit(r) ? followUpText(r) : ''].filter(Boolean).join(' — ') || '-',
        nextPlanDate: r.nextVisitDate ? formatDate(r.nextVisitDate) : '-',
        nextPlanStatus: nextPlanStatusLabel(r.nextPlanStatus),
        agency: r.agencyName ?? '-',
        agencyStaff: r.agencyStaffName ?? '-',
        sales: r.saleNames?.length ? r.saleNames.join(', ') : (r.saleName ?? '-'),
        closer: closerText(r),
        // an old customer's purchased unit, with its project and type; otherwise the deal as before
        deal: r.purchasedUnit ? `${r.purchasedUnit.bookingNo} · ${r.purchasedUnit.label}` : dealText(r),
        photos: String(r.photoCount ?? r.photos?.length ?? 0),
        status: r.deletedAt ? 'Deleted' : visitStatusText(r).replace(/^[✓●]\s*/u, ''),
      })),
      (summary ? 'office-visits-summary' : 'office-visits') + (scope === 'all' ? '' : `-${scope}`),
      (summary ? 'Office Visits Summary' : 'Office Visits Report') + scoped,
    );
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>🏢 {summary ? 'Office Visits Summary' : 'Office Visits'}</Typography>
        <Stack direction="row" spacing={1}>
          {!summary && (
            <Button variant="contained" color="secondary" startIcon={<AddBusinessRoundedIcon />} onClick={() => setWalkInOpen(true)}>
              Create
            </Button>
          )}
          <ExportOnly><Button variant="outlined" startIcon={<DownloadRoundedIcon />} disabled={!visible.length} onClick={handleExportPdf}>Export PDF</Button></ExportOnly>
        </Stack>
      </Stack>

      {/* Filters — one row, proportionate widths (wraps on small screens) */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <ResponsiveFilters
          activeCount={[purpose, search.trim(), saleId, customerKind, customerPurpose, project.trim(), unit.trim()].filter(Boolean).length}
          onClear={() => {
            setPurpose(''); setSearch(''); setSaleId(null);
            setCustomerKind(''); setCustomerPurpose(''); setProject(''); setUnit('');
          }}
        >
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
          <TextField label="From" type="date" size="small" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 155 }} />
          <TextField label="To" type="date" size="small" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 155 }} />
          <TextField label="Type" select size="small" value={purpose} onChange={(e) => setPurpose(e.target.value)} sx={{ width: 210 }}>
            <MenuItem value="">All types</MenuItem>
            {ENTRY_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.emoji} {t.label}</MenuItem>)}
          </TextField>
          <TextField label="Search (customer/number/note)" size="small" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1, minWidth: 220 }} />
          {isAdmin && (
            <Autocomplete
              options={userOpts} value={saleId} onChange={(_, v) => setSaleId(v)}
              getOptionLabel={(o) => o.name} isOptionEqualToValue={(o, v) => o.id === v.id}
              sx={{ width: 220 }}
              renderInput={(p) => <TextField {...p} label="Sales" size="small" />}
            />
          )}
          {/* Old Customer report (2026-12-03): New / Old, why they came, and the unit they bought */}
          <TextField label="New / Old" select size="small" value={customerKind} onChange={(e) => setCustomerKind(e.target.value)} sx={{ width: 160 }}>
            <MenuItem value="">All customers</MenuItem>
            <MenuItem value="new">New Customer</MenuItem>
            <MenuItem value="existing">Old Customer</MenuItem>
            <MenuItem value="blank">Not answered</MenuItem>
          </TextField>
          <TextField label="Visit purpose" select size="small" value={customerPurpose} onChange={(e) => setCustomerPurpose(e.target.value)} sx={{ width: 230 }}>
            <MenuItem value="">All purposes</MenuItem>
            {OLD_CUSTOMER_PURPOSES.map((o) => <MenuItem key={o.key} value={o.key}>{o.emoji} {o.label}</MenuItem>)}
          </TextField>
          <Autocomplete
            freeSolo options={[...PROJECTS]} value={project || null}
            onChange={(_, v) => setProject(v ?? '')}
            onInputChange={(_e, _v, reason) => { if (reason === 'clear') setProject(''); }}
            sx={{ width: 220 }}
            renderInput={(p) => <TextField {...p} label="Purchased project" size="small" onBlur={(e) => setProject(e.target.value)} />}
          />
          <TextField label="Unit" size="small" value={unit} onChange={(e) => setUnit(e.target.value)} sx={{ width: 120 }} />
        </Box>
        </ResponsiveFilters>
      </Paper>

      {/* Agency activities and customer activities, as two reports (owner, 2026-10-29). Each chip
          carries its own count, so choosing one is not a guess and the three always add up to All. */}
      <Stack direction="row" spacing={1} mb={1.5} flexWrap="wrap" useFlexGap>
        {ACTIVITY_SCOPES.map((sc) => {
          const n = sc.key === 'all'
            ? (rows?.length ?? 0)
            : (rows ?? []).filter((r) => (r.activityScope ?? 'unclassified') === sc.key).length;
          // "Not classified" is only worth a chip when something is in it
          if (sc.key === 'unclassified' && n === 0) return null;
          return (
            <Tooltip key={sc.key} title={sc.hint}>
              <Chip
                label={`${sc.label} (${n})`}
                color={scope === sc.key ? 'primary' : 'default'}
                variant={scope === sc.key ? 'filled' : 'outlined'}
                onClick={() => setScope(sc.key)}
              />
            </Tooltip>
          );
        })}
      </Stack>

      {/* Summary */}
      <Stack direction="row" spacing={1} mb={2} flexWrap="wrap">
        <Chip color="primary" label={`Total ${visible.length} records`} />
        <Chip variant="outlined" icon={<PhotoCameraRoundedIcon />} label={`${totalPhotos} photos`} />
      </Stack>

      {/* Projects presented — how many projects each visit showed, and each project's visits; tap
          one to list only those visits (owner, 2027-01-02) */}
      {(presented.visits > 0 || !!shown) && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
          <Typography variant="subtitle2" gutterBottom>
            🏙 {PROJECTS_PRESENTED} — {presented.presentations} presentation{presented.presentations === 1 ? '' : 's'} in {presented.visits} visit{presented.visits === 1 ? '' : 's'}
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {presented.projects.map((p) => (
              <Chip
                key={p.name} size="small" label={`${p.name} · ${p.n}`}
                color={shown === p.name ? 'secondary' : 'default'}
                variant={shown === p.name ? 'filled' : 'outlined'}
                onClick={() => setShown(shown === p.name ? '' : p.name)}
              />
            ))}
            {!!shown && !presented.projects.some((p) => p.name === shown) && (
              <Chip size="small" color="secondary" label={`${shown} · 0`} onDelete={() => setShown('')} />
            )}
          </Stack>
        </Paper>
      )}

      {/* Old customer visits by purpose — tap a purpose to list only those visits */}
      {oldRows.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
          <Typography variant="subtitle2" gutterBottom>
            Old customer visits — purpose of visit ({oldRows.length} visit{oldRows.length === 1 ? '' : 's'})
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {purposeCounts.map((o) => (
              <Chip
                key={o.key} size="small" label={`${o.emoji} ${o.label} · ${o.n}`}
                color={customerPurpose === o.key ? 'secondary' : 'default'}
                variant={customerPurpose === o.key ? 'filled' : 'outlined'}
                onClick={() => setCustomerPurpose(customerPurpose === o.key ? '' : o.key)}
              />
            ))}
            {!purposeCounts.length && <Typography variant="caption" color="text.secondary">No purposes recorded on these visits yet.</Typography>}
            <Chip size="small" color="warning" variant="outlined" label={`Follow-up needed · ${followUpsNeeded}`} />
          </Stack>
        </Paper>
      )}

      {rows === null && (isMobile ? <ListSkeleton /> : (
        <Paper variant="outlined"><Table size="small"><TableBody><TableSkeleton cols={summary ? 10 : 11} /></TableBody></Table></Paper>
      ))}
      {loadError && <LoadError what="office visits" error={loadError} onRetry={load} />}
      {/* FR14 - a link that cannot be opened says why. Silence would read as a dead link. */}
      {openErr && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setOpenErr('')}>
          That office visit could not be opened - {openErr}
        </Alert>
      )}
      {!loadError && rows !== null && visible.length === 0 && (
        <Paper variant="outlined">
          {purpose || search.trim() || saleId || scope !== 'all' || customerKind || customerPurpose || project.trim() || unit.trim() || shown
            ? <EmptyState
                title="No matching office visits"
                message={scope !== 'all' && rows?.length
                  ? `Nothing in ${scopeLabel(scope)} for this period — ${rows.length} record${rows.length === 1 ? '' : 's'} are in the other groups.`
                  : 'Try clearing the type, search or Sales filters, or widening the date range.'}
              />
            : <EmptyState title="No office visits in this period" message="Try a wider date range, or log a new office visit." onCreate={summary ? undefined : () => setWalkInOpen(true)} />}
        </Paper>
      )}

      {!!visible.length && (isMobile ? (
        <Stack spacing={1}>
          {pg.pageRows.map((r) => (
            <Paper key={r.id} variant="outlined" sx={{ p: 1.5, cursor: 'pointer', opacity: r.deletedAt ? 0.6 : 1 }} onClick={() => setDetail(r)}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Typography variant="body2" fontWeight={700} sx={{ textDecoration: r.deletedAt ? 'line-through' : 'none' }}>{r.customerName}</Typography>
                {r.deletedAt ? (
                  <Chip size="small" variant="filled" color="default" label="🗑 Deleted" sx={{ fontWeight: 700 }} />
                ) : (
                  <Chip size="small" variant="filled" color={statusColor(r.status === 'completed' ? 'completed' : 'pending')}
                    label={visitStatusText(r)} sx={{ fontWeight: 700 }} />
                )}
              </Stack>
              <Stack spacing={0.5} mt={1}>
                <Typography variant="caption" color="text.secondary">Date/Time: {formatDateTime(r.visitAt)}</Typography>
                <Typography variant="caption" color="text.secondary">Type: {purposeEmoji(r.purpose)} {visitTypeText(r)}{r.onlineChannel ? ` · ${channelLabel(r.onlineChannel)}` : ''}{r.location === 'project' && r.locationDetail ? ` · 📍 ${r.locationDetail}` : ''}</Typography>
                {presentedText(r) && <Typography variant="caption" color="text.secondary">🏙 {presentedText(r)}</Typography>}
                {r.purchasedUnit && <Typography variant="caption" color="text.secondary">Purchased unit: {r.purchasedUnit.label}</Typography>}
                {isOldCustomerVisit(r) && followUpText(r) && (
                  <Typography variant="caption" color="text.secondary">
                    {followUpText(r)}{r.followUpRequired && r.nextVisitDate ? ` · ${formatDate(r.nextVisitDate)}` : ''}
                  </Typography>
                )}
                <Typography variant="caption" color="text.secondary">Agency: {r.agencyName ?? '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Sales: {r.saleName ? <StaffName name={r.saleName} userId={r.saleId} inline variant="caption" size={18} /> : '-'}</Typography>
                {/* A closer inherited from the deal is looked up by name: the visit's `closerId` is not theirs. */}
                <Typography variant="caption" color="text.secondary">Closer: {r.closerName
                  ? <><StaffName name={r.closerName} userId={r.closerSource === 'deal' ? undefined : r.closerId} inline variant="caption" size={18} />{r.closerSource === 'deal' ? ' (deal closer)' : ''}</>
                  : '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Deal: {dealText(r)}</Typography>
                <Typography variant="caption" color="text.secondary">Photos: {(r.photoCount ?? r.photos?.length ?? 0) > 0 ? `📷 ${r.photoCount ?? r.photos.length}` : '-'}</Typography>
              </Stack>
            </Paper>
          ))}
          <TablePager {...pg.pager} />
        </Stack>
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          {/* 17 columns in auto layout used to shrink the long-text ones to a single word, so a row
              grew dozens of lines tall and Date / Customer / Sales / Type sat in its middle, out of
              sight - they read as blank (owner, 2026-12-05). A real minimum width for the table and
              its text columns, top-aligned cells, and a clamped note (the dialog shows all of it). */}
          <Table id="office-visits-table" size="small" sx={{ minWidth: 2100, '& td': { verticalAlign: 'top' } }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 120 }}>Date/Time</TableCell>
                <TableCell sx={{ minWidth: 160 }}>Customer</TableCell>
                {/* Sales sits beside Customer (owner, 2026-10-27) — who owns the visitor is read
                    with the visitor's name, not eleven columns away */}
                <TableCell sx={{ minWidth: 150 }}>Sales</TableCell>
                <TableCell sx={{ minWidth: 170 }}>Type</TableCell>
                <TableCell sx={{ minWidth: 300 }}>Discussion Topics / Visit Report</TableCell>
                <TableCell sx={{ minWidth: 220 }}>Result</TableCell>
                <TableCell sx={{ minWidth: 200 }}>Problem / Help</TableCell>
                <TableCell sx={{ minWidth: 200 }}>Next Plan</TableCell>
                <TableCell>Next Plan Date</TableCell>
                <TableCell>Next Plan Status</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Agency Staff</TableCell>
                <TableCell>Closer</TableCell>
                <TableCell>Deal</TableCell>
                <TableCell align="center">Photos</TableCell>
                <TableCell>Status</TableCell>
                {!summary && <TableCell align="right" className="pdf-hide" />}
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => {
                const deleted = !!r.deletedAt;
                return (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer', opacity: deleted ? 0.55 : 1 }} onClick={() => setDetail(r)}>
                  <TableCell sx={{ whiteSpace: 'nowrap', textDecoration: deleted ? 'line-through' : 'none' }}>{formatDateTime(r.visitAt)}</TableCell>
                  <TableCell sx={{ fontWeight: 600, textDecoration: deleted ? 'line-through' : 'none' }}>{r.customerName}</TableCell>
                  {/* `saleNames` lines up with `saleIds` since 2026-11-18 (alignedSaleNames); by name here all the same. */}
                  <TableCell>{r.saleNames?.length
                    ? <Stack spacing={0.75}>{r.saleNames.map((n, i) => (
                        <StaffName key={`${n}-${i}`} name={n} size={36} userId={r.saleIds?.length ? r.saleIds[i] : r.saleId} />
                      ))}</Stack>
                    : (r.saleName ? <StaffName name={r.saleName} userId={r.saleId} size={36} /> : '-')}</TableCell>
                  <TableCell>
                    {purposeEmoji(r.purpose)} {visitTypeText(r)}{r.onlineChannel ? ` · ${channelLabel(r.onlineChannel)}` : ''}{r.location === 'project' && r.locationDetail ? ` · 📍 ${r.locationDetail}` : ''}
                    {/* under the type, so the screen and the PDF keep their sixteen columns */}
                    {presentedText(r) && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>🏙 {presentedText(r)}</Typography>
                    )}
                  </TableCell>
                  <TableCell><Box sx={{ whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.note || '-'}</Box></TableCell>
                  <TableCell><Box sx={{ whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.result || '-'}</Box></TableCell>
                  <TableCell><Box sx={{ whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.problemHelp || '-'}</Box></TableCell>
                  <TableCell sx={{ whiteSpace: 'pre-wrap' }}>
                    {r.nextAction || '-'}
                    {/* an old customer's follow-up: who does it - and "No follow-up" is an answer, not a blank */}
                    {isOldCustomerVisit(r) && followUpText(r) && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{followUpText(r)}</Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.nextVisitDate ? formatDate(r.nextVisitDate) : '-'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{nextPlanStatusLabel(r.nextPlanStatus)}</TableCell>
                  <TableCell>
                    {r.agencyName && (r as any).agencyId ? (
                      <Typography variant="body2" onClick={(e) => { e.stopPropagation(); setCardFor((r as any).agencyId); }}
                        sx={{ cursor: 'pointer', color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>
                        {r.agencyName}
                      </Typography>
                    ) : (r.agencyName ?? '-')}
                  </TableCell>
                  <TableCell>{r.agencyStaffName ? (r.agencyStaffPosition ? `${r.agencyStaffName} · ${r.agencyStaffPosition}` : r.agencyStaffName) : '-'}</TableCell>
                  <TableCell>
                    {/* An inherited name is marked as inherited: "Anna was at this meeting" and
                        "Anna closes this deal" are different claims. See closerFor() on the server. */}
                    {r.closerName
                      ? (r.closerSource === 'deal'
                        ? (
                          <Tooltip title="Not named on this activity — taken from the linked deal">
                            <span><StaffName name={r.closerName} inline /> <Typography component="span" variant="caption" color="text.disabled">(deal)</Typography></span>
                          </Tooltip>
                        )
                        : <StaffName name={r.closerName} userId={r.closerId} />)
                      : '-'}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {r.dealId ? (
                      <Tooltip title={r.dealLinkedByVisit ? 'The deal this activity was linked to' : "This customer's only open deal"}>
                        <Typography
                          variant="body2" component={RouterLink} to={`/deals/${r.dealId}`}
                          onClick={(e) => e.stopPropagation()}
                          sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
                        >
                          {dealText(r)}
                        </Typography>
                      </Tooltip>
                    ) : null}
                    {/* An old customer's purchased unit IS the linked deal: its project, unit and type
                        under the deal number, in this column rather than a new one, so the screen and
                        the PDF keep the same sixteen columns. */}
                    {r.purchasedUnit && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', whiteSpace: 'normal', maxWidth: 220 }}>
                        🏠 {r.purchasedUnit.label}{r.purchasedUnit.purchaseStatusLabel ? ` · ${r.purchasedUnit.purchaseStatusLabel}` : ''}
                      </Typography>
                    )}
                    {r.dealId ? null : (
                      // why there is no link, rather than a bare dash somebody has to guess about
                      <Typography variant="body2" color="text.disabled">{dealText(r)}</Typography>
                    )}
                  </TableCell>
                  <TableCell align="center">{(r.photoCount ?? r.photos?.length ?? 0) > 0 ? `📷 ${r.photoCount ?? r.photos.length}` : '-'}</TableCell>
                  <TableCell>
                    {/* On screen: the coloured Chip. In the PDF export: the `.pdf-only` word (html2canvas
                        can't reliably paint a Chip label, so the pill printed empty — see exportPdf.ts). */}
                    {deleted ? (
                      <>
                        <Tooltip title={`${r.deleteReason ?? ''}${r.deletedByName ? ` — by ${r.deletedByName}` : ''}`}>
                          <Chip className="pdf-hide" size="small" variant="filled" color="default" label="🗑 Deleted" sx={{ fontWeight: 700 }} />
                        </Tooltip>
                        <span className="pdf-only pdf-st-muted">🗑 Deleted</span>
                      </>
                    ) : (
                      <>
                        <Chip className="pdf-hide" size="small" variant="filled" color={statusColor(r.status === 'completed' ? 'completed' : 'pending')}
                          label={visitStatusText(r)} sx={{ fontWeight: 700 }} />
                        <span className={`pdf-only ${r.status === 'completed' ? 'pdf-st-ok' : 'pdf-st-warn'}`}>
                          {visitStatusText(r)}
                        </span>
                      </>
                    )}
                  </TableCell>
                  {!summary && (
                    <TableCell align="right" className="pdf-hide">
                      {!deleted && canDelete(r) && (
                        <Tooltip title="Delete office visit">
                          <IconButton size="small" color="error" aria-label="Delete office visit" onClick={(e) => { e.stopPropagation(); setDeleteReason(''); setDeleteFor(r); }}>
                            <DeleteOutlineRoundedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </TableCell>
                  )}
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      ))}

      <OfficeVisitDialog open={walkInOpen} onClose={() => setWalkInOpen(false)} onSaved={load} />
      <OfficeVisitDialog open={!!editFor} editFor={editFor} onClose={() => setEditFor(null)} onSaved={() => { setEditFor(null); load(); }} />

      {/* Delete — soft-delete with a required reason */}
      <Dialog open={!!deleteFor} onClose={() => !deleting && setDeleteFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete office visit?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {deleteFor?.customerName} · {formatDate(deleteFor?.visitAt ?? Date.now())}. It will be removed from reporting but kept (marked "Deleted") for the record. A reason is required.
          </Typography>
          <TextField label="Reason for deletion *" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)}
            fullWidth multiline minRows={2} autoFocus />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteFor(null)} disabled={deleting}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete} disabled={deleting || !deleteReason.trim()}>Delete</Button>
        </DialogActions>
      </Dialog>

      {/* Detail */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="sm" fullWidth>
        {detail && (
          <>
            <DialogTitle sx={{ pr: 6 }}>
              {purposeEmoji(detail.purpose)} {detail.customerName}
              <Chip size="small" label={purposeLabel(detail.purpose)} sx={{ ml: 1 }} variant="outlined" />
              {detail.onlineChannel && <Chip size="small" color="primary" label={channelLabel(detail.onlineChannel)} sx={{ ml: 0.5 }} variant="outlined" />}
              {detail.location === 'project' && detail.locationDetail && <Chip size="small" color="secondary" label={`📍 ${detail.locationDetail}`} sx={{ ml: 0.5 }} variant="outlined" />}
              <IconButton aria-label="Close" onClick={() => setDetail(null)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={1}>
                <Typography variant="body2" color="text.secondary">{detail.visitNo} · {formatDateTime(detail.visitAt)}</Typography>
                {detail.agencyName && <Typography variant="body2">🏢 {detail.agencyName}</Typography>}
                {detail.saleName && <Typography variant="body2">Sales: <StaffName name={detail.saleName} userId={detail.saleId} inline /></Typography>}
                {detail.customerPhone && <Typography variant="body2">📞 {detail.customerPhone}</Typography>}
                {presentedProjects(detail).length > 0 && (
                  <Typography variant="body2">🏙 {PROJECTS_PRESENTED} ({presentedProjects(detail).length}): {presentedProjects(detail).join(', ')}</Typography>
                )}
                {/* Old Customer report — the unit they bought, why they came, and the follow-up */}
                {isOldCustomerVisit(detail) && (
                  <Paper variant="outlined" sx={{ p: 1.25, borderLeft: 4, borderLeftColor: 'secondary.main' }}>
                    <Typography variant="subtitle2" gutterBottom>Existing Customer Visit Report</Typography>
                    <Typography variant="body2">🏠 Purchased unit: {detail.purchasedUnit
                      ? `${detail.purchasedUnit.label} (${detail.purchasedUnit.bookingNo})`
                      : 'not linked'}</Typography>
                    {!!detail.customerPurposes?.length && (
                      <Typography variant="body2">🎯 Purpose: {customerPurposesText(detail)}</Typography>
                    )}
                    {followUpText(detail) && (
                      <Typography variant="body2">
                        🔔 {followUpText(detail)}{detail.followUpRequired && detail.nextVisitDate ? ` · due ${formatDate(detail.nextVisitDate)}` : ''}
                      </Typography>
                    )}
                  </Paper>
                )}
                {detail.note && <Typography variant="body2">📝 {isOldCustomerVisit(detail) ? 'Visit report: ' : ''}{detail.note}</Typography>}
                {detail.result && <Typography variant="body2">✅ Result: {detail.result}</Typography>}
                {detail.problemHelp && <Typography variant="body2">⚠️ Problem / help needed: {detail.problemHelp}</Typography>}
                {detail.nextAction && <Typography variant="body2">➡️ Next plan: {detail.nextAction}</Typography>}
                <Typography variant="body2" color="text.secondary">Recorded by: {detail.createdByName ? <StaffName name={detail.createdByName} userId={detail.createdById} inline size={20} /> : '-'}</Typography>
                {detail.photos?.length > 0 && (
                  <>
                    <Divider sx={{ my: 1 }} />
                    <Typography variant="subtitle2">📷 Photos ({detail.photos.length})</Typography>
                    <Grid container spacing={1}>
                      {detail.photos.map((ph, i) => (
                        <Grid item xs={6} sm={4} key={i}>
                          <Box component="a" href={ph.url} target="_blank" rel="noreferrer"
                            sx={{ display: 'block', position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                            <Box component="img" src={ph.url} alt={ph.name}
                              sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                          </Box>
                        </Grid>
                      ))}
                    </Grid>
                  </>
                )}
              </Stack>
              {/* here too, not only under Edit: most people who read a visit may not change it (2026-12-08) */}
              <Box sx={{ mt: 2 }}><RecordChat type="office_visit" id={detail.id} maxHeight={320} /></Box>
            </DialogContent>
            <DialogActions>
              {canEditOfficeVisit(user, detail) && (
                <Button variant="contained" onClick={() => { setEditFor(detail); setDetail(null); }}>Edit</Button>
              )}
              <Button onClick={() => setDetail(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} />
    </Box>
  );
}
