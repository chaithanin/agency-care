import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Paper, Stack, Typography, Button, Chip, TextField, MenuItem, Dialog, DialogTitle,
  DialogContent, DialogActions, Alert, LinearProgress, IconButton, Divider, Checkbox,
  FormControlLabel, ToggleButton, ToggleButtonGroup, Table, TableHead, TableBody, TableRow, TableCell, Tooltip,
  ButtonBase, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import HistoryIcon from '@mui/icons-material/History';
import AssessmentIcon from '@mui/icons-material/Assessment';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import SearchIcon from '@mui/icons-material/Search';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatDateTime } from '../utils/format';
import { BUSINESS_TIME_ZONE } from '../utils/today';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import StaffName from '../components/StaffName';
import { phoneCards } from '../utils/phoneCards';

/** Who uploaded it, resolved on the server (api/src/regulation/regulation-uploader.ts); "Unknown" when the account is gone. */
interface Uploaded { uploadedById?: string | null; uploadedByName?: string; uploadedByPhoto?: string | null; uploadedAt?: string | null }
interface RegRow extends Uploaded {
  id: string; title: string; docNumber?: string | null; category: string; description?: string | null;
  currentVersion: number | null; currentVersionId: string | null; effectiveDate: string | null;
  totalVersions: number; hasDraft: boolean; isAcknowledged: boolean; acknowledgedAt?: string | null;
}

const CAT_LABEL: Record<string, string> = {
  company_policy: 'Company Policy', sales_sop: 'Sales SOP', agency_sop: 'Agency SOP',
  hr_policy: 'HR Policy', code_of_conduct: 'Code of Conduct', it_policy: 'IT Policy',
  compliance: 'Compliance Rules', commission: 'Commission Rules', other: 'Other',
};
// Effective dates are calendar days stored at UTC midnight — format in UTC so they never shift a day.
const fmt = (d?: string | null) => formatDate(d, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtDT = (d?: string | null) => formatDateTime(d);

/** Owner, 2026-12-08: "here add name of the user who uploaded these rules". */
function UploadedBy({ of, size = 28 }: { of: Uploaded; size?: number }) {
  return (
    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center">
      <Typography variant="body2" color="text.secondary">Uploaded by</Typography>
      <StaffName name={of.uploadedByName ?? 'Unknown'} userId={of.uploadedById} photoUrl={of.uploadedByPhoto} inline variant="body2" bold size={size} />
      {of.uploadedAt && <Typography variant="body2" color="text.secondary">on {bkDate(of.uploadedAt)}</Typography>}
    </Stack>
  );
}

export default function RegulationsPage() {
  const { user } = useAuth();
  const canAuthor = ['admin', 'super_admin', 'manager', 'hr'].includes(user?.role ?? '');

  const [sp, setSp] = useSearchParams();
  const [rows, setRows] = useState<RegRow[]>([]);
  /**
   * Typed rather than `any`, because the mix of units is the whole trap here: ONE of these counts
   * documents and three count people. See the cards below and the note in regulation.service.ts.
   */
  const [dash, setDash] = useState<{
    totalDocuments: number;
    /** People who owe an acknowledgement on the current version, summed over documents. */
    audienceTotal: number;
    completed: number;
    pendingAcknowledgement: number;
    complianceRate: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [complianceFor, setComplianceFor] = useState<RegRow | null>(null);
  /** Which summary card was pressed — each opens the list its number is counted from. */
  const [statsView, setStatsView] = useState<StatsView | null>(null);
  // The lists are fetched fresh; if anything moved since the cards loaded, the cards follow the
  // lists so the number pressed and the list under it never disagree.
  const syncTotals = useCallback((d: StatsTotals) => setDash({
    totalDocuments: d.totalDocuments, audienceTotal: d.audienceTotal, completed: d.completed,
    pendingAcknowledgement: d.pendingAcknowledgement, complianceRate: d.complianceRate,
  }), []);

  const category = sp.get('category') ?? '';
  const search = sp.get('search') ?? '';
  const status = sp.get('status') ?? '';
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true });
  };

  const load = useCallback(() => {
    setLoading(true);
    const params: Record<string, string> = {};
    if (category) params.category = category;
    if (search) params.search = search;
    if (status) params.status = status;
    api.get<RegRow[]>('/regulations', { params })
      .then((r) => { setRows(r.data ?? []); setLoadErr(null); }).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
    if (canAuthor) api.get('/regulations/dashboard').then((r) => setDash(r.data)).catch(() => {});
  }, [category, search, status, canAuthor]);
  useEffect(() => { load(); }, [load]);

  const openId = sp.get('id');
  useEffect(() => { if (openId) setDetailId(openId); }, [openId]);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <MenuBookIcon color="primary" />
          <Typography variant="h5" fontWeight={800}>Rules & Regulations</Typography>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <PageHistoryButton />
          {canAuthor && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New Document</Button>}
        </Stack>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Management dashboard */}
      {canAuthor && dash && (
        <Stack direction="row" spacing={1.5} mb={2} flexWrap="wrap" useFlexGap>
          {/* Every label names its UNIT, because these four cards do not all count the same thing.
              Read on 2026-11-08 as "the data is not showing": 1 document beside 12 pending and 16
              completed, in identical cards, reads as 28 documents of which 27 have gone missing.
              The numbers were right all along — 28 is the number of PEOPLE that one document is
              waiting on. Printing the denominator is what makes that readable. */}
          {/* Each card is a button: it opens the list its number is counted from (owner, 2026-11-30). */}
          <Kpi label="Documents" value={dash.totalDocuments} hint="active, with a published version"
            onClick={() => setStatsView('documents')} />
          <Kpi
            label="People still to acknowledge"
            value={dash.pendingAcknowledgement}
            color="warning.main"
            hint="not documents — people"
            onClick={() => setStatsView('pending')}
          />
          <Kpi
            label="People who acknowledged"
            value={`${dash.completed} of ${dash.audienceTotal}`}
            color="success.main"
            onClick={() => setStatsView('acknowledged')}
          />
          <Kpi
            label="Compliance rate"
            value={`${dash.complianceRate}%`}
            color="info.main"
            hint={`${dash.completed} of ${dash.audienceTotal} people`}
            onClick={() => setStatsView('rate')}
          />
        </Stack>
      )}

      {/* Search & filter */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder="Search title, number, detail, who uploaded" value={search}
            onChange={(e) => setParam('search', e.target.value)} sx={{ minWidth: 240, flex: 1 }} />
          <TextField select size="small" label="Category" value={category}
            onChange={(e) => setParam('category', e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">All</MenuItem>
            {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v) => setParam('status', v ?? '')}>
            <ToggleButton value="">All</ToggleButton>
            <ToggleButton value="pending">Need my ack</ToggleButton>
            <ToggleButton value="acknowledged">Acknowledged</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
      </Paper>

      {loadErr ? <LoadError what="documents" error={loadErr} onRetry={load} /> : loading ? <Paper><ListSkeleton rows={5} /></Paper> : rows.length === 0 ? (
        <Paper>
          {category || search || status
            ? <EmptyState icon={<MenuBookIcon />} title="No matching documents" message="Nothing matches these filters. Clear the search, category and acknowledgement filter to see every document." />
            : <EmptyState icon={<MenuBookIcon />} title="No documents yet"
                message={canAuthor ? 'Add a policy or SOP so employees can read and acknowledge it.' : 'Company rules and regulations will appear here once they are published.'}
                onCreate={canAuthor ? () => setCreateOpen(true) : undefined} createLabel="New Document" />}
        </Paper>
      ) : (
        <Stack spacing={1.5}>
          {rows.map((r) => (
            <Paper key={r.id} sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1} flexWrap="wrap">
                <Box sx={{ minWidth: 0, cursor: 'pointer' }} onClick={() => setDetailId(r.id)}>
                  <Typography variant="subtitle1" fontWeight={700}>{r.title}</Typography>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.3 }}>
                    <Chip size="small" variant="outlined" label={CAT_LABEL[r.category] ?? r.category} />
                    {r.docNumber && <Chip size="small" variant="outlined" label={r.docNumber} />}
                    {r.currentVersion ? <Chip size="small" color="primary" label={`Version ${r.currentVersion}`} /> : <Chip size="small" label="No published version" />}
                    {r.effectiveDate && <Chip size="small" variant="outlined" label={`Effective ${fmt(r.effectiveDate)}`} />}
                  </Stack>
                  <Box sx={{ mt: 0.75 }}><UploadedBy of={r} /></Box>
                </Box>
                <Stack direction="row" spacing={1} alignItems="center">
                  {r.currentVersion ? (
                    r.isAcknowledged
                      ? <Chip color="success" label={`✅ Acknowledged · ${fmt(r.acknowledgedAt)}`} />
                      : <Chip color="warning" label="Needs acknowledgement" />
                  ) : null}
                  {canAuthor && (
                    <Tooltip title="Read & Approval"><IconButton size="small" aria-label={`Read & approval tracking for ${r.title}`} onClick={() => setComplianceFor(r)}><AssessmentIcon fontSize="small" /></IconButton></Tooltip>
                  )}
                </Stack>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}

      <RegDetail id={detailId} onClose={() => { setDetailId(null); if (openId) setParam('id', ''); }} onChanged={load} canAuthor={canAuthor} />
      {complianceFor && <ComplianceDialog reg={complianceFor} onClose={() => setComplianceFor(null)} />}
      {canAuthor && statsView && (
        <StatsDialog view={statsView} onView={setStatsView} onClose={() => setStatsView(null)}
          onOpenDocument={setDetailId} onTotals={syncTotals} />
      )}
      {canAuthor && <CreateRegDialog open={createOpen} onClose={() => setCreateOpen(false)} onSaved={load} />}
    </Box>
  );
}

function Kpi({ label, value, color, hint, onClick }: {
  label: string; value: number | string; color?: string; hint?: string; onClick: () => void;
}) {
  return (
    <Paper sx={{ flex: '1 1 160px', minWidth: 140, overflow: 'hidden', transition: 'box-shadow .15s', '&:hover': { boxShadow: 4 } }}>
      {/* A real <button>: Tab reaches it, Enter/Space press it, the pointer cursor comes with it. */}
      <ButtonBase
        onClick={onClick}
        aria-haspopup="dialog"
        aria-label={`${value} ${label}${hint ? ` (${hint})` : ''} — show the list`}
        sx={{
          p: 1.5, width: '100%', height: '100%', display: 'block', textAlign: 'left',
          '&:hover': { bgcolor: 'action.hover' },
          '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
        }}
      >
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
          <Typography variant="h5" fontWeight={800} color={color}>{value}</Typography>
          <ChevronRightIcon fontSize="small" sx={{ color: 'text.disabled', mt: 0.5 }} />
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
        {/* The basis, where the figure alone could be read against the wrong unit. */}
        {hint && <Typography variant="caption" color="text.disabled" display="block">{hint}</Typography>}
      </ButtonBase>
    </Paper>
  );
}

// ── What the summary cards are made of ───────────────────────────────────────
type StatsView = 'documents' | 'pending' | 'acknowledged' | 'rate';
interface StatsTotals {
  totalDocuments: number; audienceTotal: number; completed: number; pendingAcknowledgement: number; complianceRate: number;
}
/**
 * GET /regulations/dashboard/detail. The server builds the cards and these lists in one pass:
 * `acknowledged.length === completed`, `pending.length === pendingAcknowledgement`,
 * `documents.length === totalDocuments`. One row = one person on one document's current version,
 * so someone who acknowledged one of two documents is a row in each list.
 */
interface StatsDetail extends StatsTotals {
  documents: Array<Uploaded & {
    id: string; title: string; docNumber: string | null; category: string; currentVersion: number;
    publishedAt: string | null; effectiveDate: string; audience: number; acknowledged: number; pending: number; rate: number;
  }>;
  acknowledged: Array<{ userId: string; name: string; regulationId: string; title: string; docNumber: string | null; version: number; ackedAt: string }>;
  pending: Array<{ userId: string; name: string; regulationId: string; title: string; docNumber: string | null; version: number; publishedAt: string | null; daysPending: number | null }>;
}

// Instants (published, acknowledged) are shown in Bangkok time whatever the viewer's device says.
const bkDate = (d?: string | null) => formatDate(d, { day: '2-digit', month: 'short', year: 'numeric', timeZone: BUSINESS_TIME_ZONE });
const bkDateTime = (d?: string | null) => {
  if (!d) return '—';
  const x = new Date(d);
  return isNaN(x.getTime()) ? '—' : x.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE,
  });
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function byPerson<T extends { userId: string; name: string }>(rows: T[]) {
  const groups = new Map<string, { userId: string; name: string; items: T[] }>();
  for (const r of rows) {
    const g = groups.get(r.userId) ?? { userId: r.userId, name: r.name, items: [] };
    g.items.push(r);
    groups.set(r.userId, g);
  }
  return [...groups.values()];
}

function StatsDialog({ view, onView, onClose, onOpenDocument, onTotals }: {
  view: StatsView; onView: (v: StatsView) => void; onClose: () => void;
  onOpenDocument: (id: string) => void; onTotals: (t: StatsTotals) => void;
}) {
  const [data, setData] = useState<StatsDetail | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.get<StatsDetail>('/regulations/dashboard/detail')
      .then((r) => { setData(r.data); onTotals(r.data); })
      .catch((e) => setErr(errMsg(e)));
  }, [onTotals]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setQ(''); }, [view]);

  const needle = q.trim().toLowerCase();
  const hit = (r: { name: string; title: string; docNumber: string | null }) =>
    !needle || [r.name, r.title, r.docNumber ?? ''].some((s) => s.toLowerCase().includes(needle));
  const people = (rows: { userId: string }[]) => new Set(rows.map((r) => r.userId)).size;

  const heading: Record<StatsView, string> = {
    documents: `Documents${data ? ` — ${data.totalDocuments}` : ''}`,
    pending: `Still to acknowledge${data ? ` — ${data.pendingAcknowledgement}` : ''}`,
    acknowledged: `Acknowledged${data ? ` — ${data.completed} of ${data.audienceTotal}` : ''}`,
    rate: `Compliance rate${data ? ` — ${data.complianceRate}%` : ''}`,
  };
  const sub: Record<StatsView, string> = data ? {
    documents: 'Active documents with a published version. Open one to read it.',
    pending: `${plural(data.pending.length, 'acknowledgement')} outstanding from ${plural(people(data.pending), 'person', 'people')}, on each document's current version. Counted per person per document.`,
    acknowledged: `${plural(data.acknowledged.length, 'acknowledgement')} by ${plural(people(data.acknowledged), 'person', 'people')}, on each document's current version. Times are Bangkok time.`,
    rate: `${data.completed} acknowledged out of ${data.audienceTotal} asked, added up over every document below.`,
  } : { documents: '', pending: '', acknowledged: '', rate: '' };

  const search = (
    <TextField size="small" fullWidth placeholder="Search — person or document" value={q} onChange={(e) => setQ(e.target.value)}
      sx={{ mb: 1.5 }} inputProps={{ 'aria-label': 'Search people or documents' }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
  );
  const noMatch = <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>Nothing matches “{q}”.</Typography>;

  const documentsList = (d: StatsDetail) => (d.documents.length === 0
    ? <EmptyState icon={<MenuBookIcon />} title="No published documents" message="A document is counted here once a version of it is published." />
    : (
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={(t) => ({ [t.breakpoints.down('sm')]: phoneCards(1, 2) })}>
          <TableHead><TableRow>
            <TableCell>Document</TableCell><TableCell>Uploaded by</TableCell><TableCell>Category</TableCell><TableCell align="center">Version</TableCell>
            <TableCell>Published</TableCell><TableCell align="right">Acknowledged</TableCell><TableCell />
          </TableRow></TableHead>
          <TableBody>
            {d.documents.map((doc) => (
              <TableRow key={doc.id} hover>
                <TableCell sx={{ minWidth: { sm: 200 } }}>
                  <Typography variant="body2" fontWeight={600}>{doc.title}</Typography>
                  {doc.docNumber && <Typography variant="caption" color="text.secondary">{doc.docNumber}</Typography>}
                </TableCell>
                <TableCell>
                  <StaffName name={doc.uploadedByName ?? 'Unknown'} userId={doc.uploadedById} photoUrl={doc.uploadedByPhoto} size={36} bold
                    sub={doc.uploadedAt ? `Uploaded ${bkDate(doc.uploadedAt)}` : undefined} />
                </TableCell>
                <TableCell>{CAT_LABEL[doc.category] ?? doc.category}</TableCell>
                <TableCell align="center">V{doc.currentVersion}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{doc.publishedAt ? bkDate(doc.publishedAt) : `Effective ${fmt(doc.effectiveDate)}`}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{doc.acknowledged} of {doc.audience}</TableCell>
                <TableCell align="right"><Button size="small" onClick={() => onOpenDocument(doc.id)}>Open</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    ));

  const rateBreakdown = (d: StatsDetail) => (
    <>
      {d.documents.length === 0
        ? <EmptyState icon={<AssessmentIcon />} title="Nothing to measure yet" message="The rate starts once a document is published to someone." />
        : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow>
                <TableCell>Document</TableCell><TableCell align="right">Acknowledged</TableCell>
                <TableCell align="right">Asked</TableCell><TableCell align="right">Rate</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {d.documents.map((doc) => (
                  <TableRow key={doc.id} hover>
                    <TableCell>{doc.title} <Typography component="span" variant="caption" color="text.secondary">V{doc.currentVersion}</Typography></TableCell>
                    <TableCell align="right">{doc.acknowledged}</TableCell>
                    <TableCell align="right">{doc.audience}</TableCell>
                    <TableCell align="right">{doc.rate}%</TableCell>
                  </TableRow>
                ))}
                <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                  <TableCell>Total</TableCell>
                  <TableCell align="right">{d.completed}</TableCell>
                  <TableCell align="right">{d.audienceTotal}</TableCell>
                  <TableCell align="right">{d.complianceRate}%</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
        )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} mt={2}>
        <Button variant="outlined" color="success" startIcon={<TaskAltIcon />} onClick={() => onView('acknowledged')}>
          Who acknowledged ({d.completed})
        </Button>
        <Button variant="outlined" color="warning" startIcon={<PeopleOutlineIcon />} onClick={() => onView('pending')}>
          Who still has to ({d.pendingAcknowledgement})
        </Button>
      </Stack>
    </>
  );

  const pendingList = (d: StatsDetail) => {
    if (d.pending.length === 0) {
      return <EmptyState icon={<TaskAltIcon />} title="Everyone has acknowledged" message="Every person asked has acknowledged the current version of every published document." />;
    }
    const groups = byPerson(d.pending.filter(hit));
    return (
      <>
        {search}
        {groups.length === 0 ? noMatch : (
          <Stack spacing={1}>
            {groups.map((g) => (
              <Paper key={g.userId} variant="outlined" sx={{ p: 1.25 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                  <Typography variant="body2" fontWeight={700}>{g.name}</Typography>
                  <Chip size="small" color="warning" variant="outlined" label={`${plural(g.items.length, 'document')} pending`} />
                </Stack>
                {g.items.map((p) => (
                  <Stack key={p.regulationId} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.5} sx={{ mt: 0.75 }}>
                    <Typography variant="body2">{p.title}{p.docNumber ? ` (${p.docNumber})` : ''} · V{p.version}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                      {p.publishedAt
                        ? `Published ${bkDate(p.publishedAt)} · ${p.daysPending ? `${plural(p.daysPending, 'day')} pending` : 'published today'}`
                        : 'Publish date not recorded'}
                    </Typography>
                  </Stack>
                ))}
              </Paper>
            ))}
          </Stack>
        )}
      </>
    );
  };

  /** The acknowledgement history: who, which document and version, and when (Bangkok time). */
  const acknowledgedList = (d: StatsDetail) => {
    if (d.acknowledged.length === 0) {
      return <EmptyState icon={<PeopleOutlineIcon />} title="No one has acknowledged yet" message="Acknowledgements of each document's current version will appear here with the date and time." />;
    }
    const groups = byPerson(d.acknowledged.filter(hit));
    return (
      <>
        {search}
        {groups.length === 0 ? noMatch : (
          <Stack spacing={1}>
            {groups.map((g) => (
              <Paper key={g.userId} variant="outlined" sx={{ p: 1.25 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                  <Typography variant="body2" fontWeight={700}>{g.name}</Typography>
                  <Chip size="small" color="success" variant="outlined" label={`${plural(g.items.length, 'document')} acknowledged`} />
                </Stack>
                {g.items.map((p) => (
                  <Stack key={p.regulationId} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.5} sx={{ mt: 0.75 }}>
                    <Typography variant="body2">{p.title}{p.docNumber ? ` (${p.docNumber})` : ''} · V{p.version}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{bkDateTime(p.ackedAt)}</Typography>
                  </Stack>
                ))}
              </Paper>
            ))}
          </Stack>
        )}
      </>
    );
  };

  const views: Record<StatsView, (d: StatsDetail) => React.ReactNode> = {
    documents: documentsList, pending: pendingList, acknowledged: acknowledgedList, rate: rateBreakdown,
  };

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth scroll="paper">
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
        <Box>
          <Typography fontWeight={700}>{heading[view]}</Typography>
          {data && <Typography variant="caption" color="text.secondary" display="block">{sub[view]}</Typography>}
        </Box>
        <Tooltip title="Close"><IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {err && <LoadError compact what="the list behind this figure" error={err} onRetry={load} />}
        {!data && !err && <LinearProgress />}
        {data && views[view](data)}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function RegDetail({ id, onClose, onChanged, canAuthor }: { id: string | null; onClose: () => void; onChanged: () => void; canAuthor: boolean }) {
  const { user } = useAuth();
  const isAdmin = ['admin', 'super_admin'].includes(user?.role ?? '');
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newVerOpen, setNewVerOpen] = useState(false);

  const removeDoc = async () => {
    if (!id || !(await confirmAction({ title: 'Cancel this document?', message: 'Employees will no longer be asked to acknowledge it. Acknowledgement history is kept.', confirmLabel: 'Cancel document', cancelLabel: 'Keep document', destructive: true }))) return;
    setBusy(true);
    try { await api.delete(`/regulations/${id}`); onChanged(); onClose(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const load = useCallback(() => {
    if (!id) return;
    api.get(`/regulations/${id}`).then((r) => { setData(r.data); setChecked(false); }).catch((e) => setErr(errMsg(e)));
  }, [id]);
  useEffect(() => { if (!id) { setData(null); return; } load(); }, [id, load]);

  if (!id) return null;
  const cur = data?.current;

  const acknowledge = async () => {
    if (!cur) return;
    setBusy(true); setErr('');
    try { await api.post(`/regulations/versions/${cur.id}/acknowledge`); load(); onChanged(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const publish = async (versionId: string) => {
    setBusy(true);
    try { await api.post(`/regulations/versions/${versionId}/publish`); load(); onChanged(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Box>
            <Typography fontWeight={700}>{data?.title ?? 'Document'}</Typography>
            {cur && <Typography variant="caption" color="text.secondary">Version {cur.version} · Effective {fmt(cur.effectiveDate)}</Typography>}
          </Box>
          <Tooltip title="Close"><IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton></Tooltip>
        </DialogTitle>
        <DialogContent dividers>
          {!data && err && <LoadError compact what="this document" error={err} onRetry={() => { setErr(''); load(); }} />}
          {data && err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
          {!data && !err && <LinearProgress />}
          {data && (
            <Stack spacing={2}>
              {cur && <UploadedBy of={cur} size={36} />}
              {data.description && <Typography variant="body2" color="text.secondary">{data.description}</Typography>}
              {cur?.content && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{cur.content}</Typography>}
              {!cur && <Alert severity="info">No published version yet.</Alert>}
              {(cur?.attachments ?? []).length > 0 && (
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                  {cur.attachments.map((a: any, i: number) => (
                    <Chip key={i} size="small" icon={<AttachFileIcon />} label={a.name || `file ${i + 1}`} component="a" href={a.url} target="_blank" clickable />
                  ))}
                </Stack>
              )}

              {/* Acknowledge — สเปกบังคับ checkbox ก่อนกด */}
              {cur && (
                data.isAcknowledged ? (
                  <Alert severity="success">
                    ✅ You acknowledged Version {cur.version} on {fmtDT(data.versions.find((v: any) => v.id === cur.id)?.myAckedAt)}
                  </Alert>
                ) : (
                  <Paper variant="outlined" sx={{ p: 1.5 }}>
                    <FormControlLabel
                      control={<Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)} />}
                      label="I have read and understood this document." />
                    <Button fullWidth variant="contained" sx={{ mt: 1 }} disabled={!checked || busy} onClick={acknowledge}>
                      Acknowledge
                    </Button>
                  </Paper>
                )
              )}

              {/* Version history */}
              <Divider><Typography variant="caption" color="text.secondary"><HistoryIcon sx={{ fontSize: 13, verticalAlign: 'middle' }} /> Version History</Typography></Divider>
              <Stack spacing={0.5}>
                {(data.versions ?? []).map((v: any) => (
                  <Stack key={v.id} direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" spacing={1}
                    sx={{ px: 1, py: 0.75, borderRadius: 1, bgcolor: v.id === cur?.id ? 'action.hover' : 'transparent' }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2">
                        V{v.version} · {fmt(v.effectiveDate)}
                        {v.changeNote ? ` — ${v.changeNote}` : ''}
                      </Typography>
                      <UploadedBy of={v} size={24} />
                    </Box>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      <Chip size="small" label={statusLabel(v.status)} color={statusColor(v.status)} />
                      {v.myAckedAt && <Chip size="small" variant="outlined" label="you acked" />}
                      {canAuthor && v.status === 'draft' && (
                        <Button size="small" disabled={busy} onClick={() => publish(v.id)}>Publish</Button>
                      )}
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between' }}>
          <Stack direction="row" spacing={1}>
            {canAuthor && <Button size="small" onClick={() => setNewVerOpen(true)}>+ New Version</Button>}
            {isAdmin && <Button size="small" color="error" disabled={busy} onClick={removeDoc}>Cancel Doc</Button>}
          </Stack>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </Dialog>
      {newVerOpen && (
        <NewVersionDialog regId={id} onClose={() => setNewVerOpen(false)} onSaved={() => { setNewVerOpen(false); load(); onChanged(); }} />
      )}
    </>
  );
}

function NewVersionDialog({ regId, onClose, onSaved }: { regId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ content: '', effectiveDate: '', expiryDate: '', changeNote: '', attachments: [] as any[] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    if (!f.effectiveDate) { setErr('Enter the effective date for this version.'); return; }
    if (f.expiryDate && f.expiryDate < f.effectiveDate) { setErr('The expiry date must be on or after the effective date.'); return; }
    setBusy(true); setErr('');
    try { await api.post(`/regulations/${regId}/versions`, { ...f, expiryDate: f.expiryDate || undefined }); onSaved(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    setBusy(true);
    try { for (const file of files) { const fd = new FormData(); fd.append('file', file); const { data } = await api.post('/regulations/upload', fd); upd('attachments', [...f.attachments, data]); } }
    catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New Version</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Alert severity="info" sx={{ mb: 2 }}>Publishing a new version asks everyone to acknowledge again. Previous acknowledgements are kept as history.</Alert>
        <Stack spacing={2}>
          <TextField size="small" fullWidth label="What changed?" value={f.changeNote} onChange={(e) => upd('changeNote', e.target.value)} />
          <TextField size="small" fullWidth multiline minRows={4} label="Content" value={f.content} onChange={(e) => upd('content', e.target.value)} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth type="date" label="Effective Date" required value={f.effectiveDate} onChange={(e) => upd('effectiveDate', e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" fullWidth type="date" label="Expiry (optional)" value={f.expiryDate} onChange={(e) => upd('expiryDate', e.target.value)} InputLabelProps={{ shrink: true }}
              error={!!f.expiryDate && !!f.effectiveDate && f.expiryDate < f.effectiveDate}
              helperText={!!f.expiryDate && !!f.effectiveDate && f.expiryDate < f.effectiveDate ? 'Expiry must be on or after the effective date' : undefined} />
          </Stack>
          <Box>
            <Button size="small" variant="outlined" component="label" startIcon={<AttachFileIcon />} disabled={busy}>
              Attach PDF / Word<input type="file" hidden multiple onChange={onFile} />
            </Button>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {f.attachments.map((a, i) => <Chip key={i} size="small" label={a.name} onDelete={() => upd('attachments', f.attachments.filter((_, j) => j !== i))} />)}
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!f.effectiveDate || busy}>Create Version (Draft)</Button>
      </DialogActions>
    </Dialog>
  );
}

function ComplianceDialog({ reg, onClose }: { reg: RegRow; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.get(`/regulations/${reg.id}/compliance`).then((r) => setData(r.data)).catch((e) => setErr(errMsg(e)));
  }, [reg.id]);
  useEffect(() => { load(); }, [load]);

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography fontWeight={700}>Read &amp; Approval — {reg.title}</Typography>
          {data?.version && <Typography variant="caption" color="text.secondary">Version {data.version} · {data.rate}% acknowledged</Typography>}
        </Box>
        <Tooltip title="Close"><IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {err && <LoadError compact what="read & approval tracking" error={err} onRetry={load} />}
        {!data && !err && <LinearProgress />}
        {data && (data.rows?.length ? (
          <>
            <Stack direction="row" spacing={1} mb={1.5}>
              <Chip size="small" color="success" label={`Acknowledged ${data.acked}`} />
              <Chip size="small" color="warning" label={`Pending ${data.pending}`} />
            </Stack>
            <Table size="small">
              <TableHead><TableRow><TableCell>Employee</TableCell><TableCell align="center">Read</TableCell><TableCell align="center">Acknowledged</TableCell><TableCell>Date</TableCell></TableRow></TableHead>
              <TableBody>
                {data.rows.map((r: any) => (
                  <TableRow key={r.userId} hover>
                    <TableCell>{r.name}</TableCell>
                    <TableCell align="center">{r.read ? '✅' : '❌'}</TableCell>
                    <TableCell align="center">{r.acknowledged ? '✅' : '❌'}</TableCell>
                    <TableCell>{r.ackedAt ? fmt(r.ackedAt) : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        ) : <Typography color="text.secondary">No published version to track yet.</Typography>)}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function CreateRegDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    title: '', docNumber: '', category: 'company_policy', description: '',
    content: '', effectiveDate: '', expiryDate: '', changeNote: 'Initial version',
    audienceType: 'all' as 'all' | 'role', audienceRoles: [] as string[], attachments: [] as any[],
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  // Unsaved-changes guard + auto-saved draft for a new document (UX-017).
  const guard = useUnsavedGuard(open && !!(f.title.trim() || f.docNumber.trim() || f.description.trim() || f.content.trim() || f.effectiveDate || f.attachments.length));
  const draft = useDraft('regulation-new', f, open);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !draftHandled && !!(draft.saved?.title || draft.saved?.content);

  const submit = async (publishNow: boolean) => {
    if (!f.title.trim()) { setErr('Enter the document title.'); return; }
    if (!f.effectiveDate) { setErr('Enter the effective date.'); return; }
    if (f.expiryDate && f.expiryDate < f.effectiveDate) { setErr('The expiry date must be on or after the effective date.'); return; }
    setBusy(true); setErr('');
    try {
      const { data } = await api.post<{ id: string; versions: { id: string }[] }>('/regulations', {
        ...f, docNumber: f.docNumber || undefined,
        expiryDate: f.expiryDate || undefined,
        audienceRoles: f.audienceType === 'role' ? f.audienceRoles : [],
      });
      if (publishNow && data.versions?.[0]) await api.post(`/regulations/versions/${data.versions[0].id}/publish`);
      draft.clear();
      onSaved(); onClose();
      setF({ ...f, title: '', docNumber: '', description: '', content: '', effectiveDate: '', expiryDate: '', attachments: [] });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    setBusy(true);
    try { for (const file of files) { const fd = new FormData(); fd.append('file', file); const { data } = await api.post('/regulations/upload', fd); upd('attachments', [...f.attachments, data]); } }
    catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>New Rules &amp; Regulations</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) setF({ ...f, ...draft.saved }); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField size="small" fullWidth label="Document Title" required value={f.title} onChange={(e) => upd('title', e.target.value)} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth label="Document Number" value={f.docNumber} onChange={(e) => upd('docNumber', e.target.value)} />
            <TextField select size="small" fullWidth label="Category" value={f.category} onChange={(e) => upd('category', e.target.value)}>
              {Object.entries(CAT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" fullWidth label="Description" value={f.description} onChange={(e) => upd('description', e.target.value)} />
          <TextField size="small" fullWidth multiline minRows={4} label="Content" value={f.content} onChange={(e) => upd('content', e.target.value)} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" fullWidth type="date" label="Effective Date" required value={f.effectiveDate} onChange={(e) => upd('effectiveDate', e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" fullWidth type="date" label="Expiry (optional)" value={f.expiryDate} onChange={(e) => upd('expiryDate', e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
          <Box>
            <Button size="small" variant="outlined" component="label" startIcon={<AttachFileIcon />} disabled={busy}>
              Attach PDF / Word<input type="file" hidden multiple onChange={onFile} />
            </Button>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {f.attachments.map((a, i) => <Chip key={i} size="small" label={a.name} onDelete={() => upd('attachments', f.attachments.filter((_, j) => j !== i))} />)}
            </Stack>
          </Box>
          <Divider><Typography variant="caption" color="text.secondary">Target Audience</Typography></Divider>
          <ToggleButtonGroup size="small" exclusive value={f.audienceType} onChange={(_, v) => v && upd('audienceType', v)}>
            <ToggleButton value="all">All Employees</ToggleButton>
            <ToggleButton value="role">By Role</ToggleButton>
          </ToggleButtonGroup>
          {f.audienceType === 'role' && (
            <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
              {['sales', 'closer', 'agency_support', 'agency_support_manager', 'businessman', 'marketing', 'manager', 'hr'].map((r) => (
                <Chip key={r} size="small" label={r.replace(/_/g, ' ')}
                  variant={f.audienceRoles.includes(r) ? 'filled' : 'outlined'}
                  color={f.audienceRoles.includes(r) ? 'primary' : 'default'}
                  onClick={() => upd('audienceRoles', f.audienceRoles.includes(r) ? f.audienceRoles.filter((x) => x !== r) : [...f.audienceRoles, r])} />
              ))}
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        <Button onClick={() => submit(false)} disabled={!f.title.trim() || !f.effectiveDate || busy}>Save Draft</Button>
        <Button variant="contained" onClick={() => submit(true)} disabled={!f.title.trim() || !f.effectiveDate || busy}>Publish Now</Button>
      </DialogActions>
    </Dialog>
  );
}
