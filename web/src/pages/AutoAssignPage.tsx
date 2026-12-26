import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Typography,
  Paper,
  Stack,
  Button,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Chip,
  Alert,
  LinearProgress,
  TextField,
  Collapse,
  Tab,
  Tabs,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Avatar,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import TablePager from '../components/TablePager';
import { usePagination } from '../hooks/usePagination';
import { formatDate } from '../utils/format';
import { PdfExportButton } from '../utils/pdf';
import { useT } from '../i18n';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { usePageState } from '../hooks/usePageState';

interface AssignmentHistory {
  id: string;
  assignedAt: string;
  agency: { id: string; code: string; name: string; zone?: string | null; province?: string | null };
  employee: { id: string; name: string; code: string };
}

interface ProposalRow {
  agencyId: string;
  agencyCode: string;
  agencyName: string;
  zone?: string;
  employeeId: string;
  employeeName: string;
  matchedZone: boolean;
}
interface SummaryRow {
  employeeId: string;
  name: string;
  count: number;
}
interface UnassignedAgency {
  id: string;
  code: string;
  name: string;
  zone?: string | null;
}

const MAX_PER_SALES_KEY = 'autoAssign.maxPerSales';

export default function AutoAssignPage() {
  const { t } = useT();
  const photos = useStaffPhotos();
  // The tab is kept with the entry: Back from a page opened on it comes back to it (usePageState)
  const [activeTab, setActiveTab] = usePageState('autoAssign.tab', 0);
  const [proposal, setProposal] = useState<ProposalRow[] | null>(null);
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [filterEmp, setFilterEmp] = useState<string | null>(null); // click a name to filter
  const [maxPerSales, setMaxPerSales] = useState(() => localStorage.getItem(MAX_PER_SALES_KEY) ?? '30'); // Phase 5: limit per person
  const [unassignedAgencies, setUnassignedAgencies] = useState<UnassignedAgency[]>([]);
  const [showUnassigned, setShowUnassigned] = useState(false);
  const [history, setHistory] = useState<AssignmentHistory[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [yearlyYear, setYearlyYear] = useState(() => String(new Date().getFullYear() + 1));
  const [yearlyLoading, setYearlyLoading] = useState(false);
  const [yearlyMsg, setYearlyMsg] = useState('');
  const [yearlyErr, setYearlyErr] = useState('');
  const [proposalSearch, setProposalSearch] = useState('');
  const [proposalStatusFilter, setProposalStatusFilter] = useState('all');
  const pdfRef = useRef<HTMLDivElement>(null);

  const loadHistory = () => {
    setHistoryLoading(true); setHistoryError(null);
    api.get('/auto-assign/history', { params: { limit: 300 } })
      .then((r) => setHistory(r.data.assignments ?? []))
      .catch((e) => setHistoryError(errMsg(e)))
      .finally(() => setHistoryLoading(false));
  };

  const generateYearly = async () => {
    setYearlyLoading(true); setYearlyMsg(''); setYearlyErr('');
    try {
      const { data } = await api.post('/auto-assign/yearly-plans', { year: Number(yearlyYear) });
      setYearlyMsg(`Plans created successfully: ${data.plansCreated} records from ${data.agenciesProcessed} agencies for year ${data.year}`);
    } catch (e) { setYearlyErr(errMsg(e)); }
    setYearlyLoading(false);
  };

  useEffect(() => {
    if (activeTab === 1) loadHistory();
  }, [activeTab]);

  // Filter proposal data based on search and status filters
  const filteredProposal = useMemo(() => {
    if (!proposal) return [];
    return proposal.filter((p) => {
      // Apply employee filter (from clicking summary chips)
      if (filterEmp && p.employeeId !== filterEmp) return false;

      // Apply search filter
      if (proposalSearch) {
        const q = proposalSearch.toLowerCase();
        const matchesSearch =
          p.agencyCode.toLowerCase().includes(q) ||
          p.agencyName.toLowerCase().includes(q) ||
          p.employeeName.toLowerCase().includes(q);
        if (!matchesSearch) return false;
      }

      // Apply status filter
      if (proposalStatusFilter === 'matched') {
        if (!p.matchedZone) return false;
      } else if (proposalStatusFilter === 'unmatched') {
        if (p.matchedZone) return false;
      }

      return true;
    });
  }, [proposal, filterEmp, proposalSearch, proposalStatusFilter]);

  const filteredHistory = useMemo(() => history.filter((h) => {
    if (!historySearch) return true;
    const q = historySearch.toLowerCase();
    return (
      h.agency.name.toLowerCase().includes(q) ||
      h.agency.code.toLowerCase().includes(q) ||
      h.employee.name.toLowerCase().includes(q) ||
      (h.agency.zone ?? '').toLowerCase().includes(q)
    );
  }), [history, historySearch]);
  const historyPg = usePagination(filteredHistory, 'auto-assign-history');

  const propose = async () => {
    if (maxPerSales && Number(maxPerSales) < 0) { setMsg('The limit per person cannot be negative'); return; }
    setLoading(true);
    setMsg('');
    try {
      const { data } = await api.get('/auto-assign/propose', {
        params: maxPerSales ? { maxPerSales } : {},
      });
      setProposal(data.proposal);
      setSummary(data.summary);
      setUnassignedAgencies(data.unassignedAgencies ?? []);
      setShowUnassigned(false);
      setFilterEmp(null);
      setProposalSearch('');
      setProposalStatusFilter('all');
      if (data.note) setMsg(data.note);
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    if (!proposal) return;
    if (!(await confirmAction({
      title: `Apply assignment for ${proposal.filter((p) => p.employeeId).length} agencies?`,
      message: 'This will replace the existing assignments for these agencies.',
      confirmLabel: 'Apply',
      destructive: true,
    }))) return;
    setLoading(true);
    setMsg('');
    try {
      const assignments = proposal.map((p) => ({ agencyId: p.agencyId, employeeId: p.employeeId }));
      const { data } = await api.post('/auto-assign/apply', { assignments });
      setMsg(`Applied to ${data.applied} agencies`);
      setProposal(null);
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box ref={pdfRef}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>
          {t('page.autoassign')}
        </Typography>
        {activeTab === 0 && (
          <Stack direction="row" spacing={1} className="no-pdf" alignItems="center">
            <TextField
              label={t('aa.limit')}
              type="number"
              size="small"
              value={maxPerSales}
              inputProps={{ min: 0 }}
              onChange={(e) => {
                setMaxPerSales(e.target.value);
                localStorage.setItem(MAX_PER_SALES_KEY, e.target.value);
              }}
              sx={{ width: 110 }}
            />
            <Button variant="outlined" onClick={propose} disabled={loading}>
              {t('aa.propose')}
            </Button>
            {proposal && (
              <Button variant="contained" color="success" onClick={apply} disabled={loading}>
                {t('aa.apply')}
              </Button>
            )}
            {summary.length > 0 && <PdfExportButton targetRef={pdfRef} filename="team-assignment-AI.pdf" />}
          </Stack>
        )}
      </Stack>

      <Tabs value={activeTab} onChange={(_, v) => setActiveTab(v)} sx={{ mb: 2 }}>
        <Tab label={t('aa.propose')} />
        <Tab label="Assignment History" />
        <Tab label="Yearly Visit Plans" />
      </Tabs>

      {activeTab === 0 && (
        <>
          <Typography variant="body2" color="text.secondary" mb={2}>
            Distribute agencies to <b>Sales</b> only (no Closers), balanced by zone — limit {maxPerSales || '∞'}/person (Phase 5)
          </Typography>

          {loading && <LinearProgress sx={{ mb: 2 }} />}
          {msg && (
            <Alert severity="info" sx={{ mb: 2 }} onClose={() => setMsg('')}>
              {msg}
            </Alert>
          )}

          {summary.length > 0 && (
            <Paper sx={{ p: 2, mb: 2 }}>
              <Typography variant="subtitle1" fontWeight={700} mb={1}>
                {t('aa.summary')}{' '}
                <Typography component="span" variant="caption" color="text.secondary">
                  {t('aa.clickFilter')}
                </Typography>
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {summary.map((s) => (
                  <Chip
                    key={s.employeeId}
                    avatar={<Avatar src={staffPhotoFor(photos, { employeeId: s.employeeId })} alt="">{initialsOf(s.name)}</Avatar>}
                    label={`${s.name}: ${s.count}`}
                    color={filterEmp === s.employeeId ? 'primary' : 'default'}
                    variant={filterEmp === s.employeeId ? 'filled' : 'outlined'}
                    onClick={() => setFilterEmp(filterEmp === s.employeeId ? null : s.employeeId)}
                  />
                ))}
                {unassignedAgencies.length > 0 && (
                  <Chip
                    label={`${t('aa.unassigned')}: ${unassignedAgencies.length}`}
                    color="warning"
                    onClick={() => setShowUnassigned((v) => !v)}
                  />
                )}
                {filterEmp && (
                  <Chip label={t('aa.clearFilter')} color="error" variant="outlined" onClick={() => setFilterEmp(null)} />
                )}
              </Stack>
            </Paper>
          )}

          {unassignedAgencies.length > 0 && (
            <Collapse in={showUnassigned}>
              <Paper sx={{ p: 2, mb: 2, border: '1px solid', borderColor: 'warning.main', overflowX: 'auto' }}>
                <Typography variant="subtitle2" fontWeight={700} color="warning.dark" mb={1}>
                  {t('aa.unassignedAgencies')} ({unassignedAgencies.length})
                </Typography>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('aa.colCode')}</TableCell>
                      <TableCell>{t('aa.colName')}</TableCell>
                      <TableCell>{t('c.zone')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {unassignedAgencies.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>{a.code}</TableCell>
                        <TableCell>{a.name}</TableCell>
                        <TableCell>{a.zone || '-'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Paper>
            </Collapse>
          )}

          {proposal && (
            <>
              <Paper sx={{ p: 2, mb: 2 }}>
                <Typography variant="subtitle2" fontWeight={700} mb={2}>
                  {t('aa.filter') || 'Filters'}
                </Typography>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-start">
                  <TextField
                    size="small"
                    label="Search Agency / Sales"
                    placeholder="Code, name, or sales..."
                    value={proposalSearch}
                    onChange={(e) => setProposalSearch(e.target.value)}
                    sx={{ minWidth: 250 }}
                  />
                  <FormControl size="small" sx={{ minWidth: 150 }}>
                    <InputLabel>Zone Match</InputLabel>
                    <Select
                      value={proposalStatusFilter}
                      onChange={(e) => setProposalStatusFilter(e.target.value)}
                      label="Zone Match"
                    >
                      <MenuItem value="all">All</MenuItem>
                      <MenuItem value="matched">Matched</MenuItem>
                      <MenuItem value="unmatched">Unmatched</MenuItem>
                    </Select>
                  </FormControl>
                  {(proposalSearch || proposalStatusFilter !== 'all') && (
                    <Button
                      size="small"
                      color="error"
                      variant="outlined"
                      onClick={() => {
                        setProposalSearch('');
                        setProposalStatusFilter('all');
                      }}
                    >
                      Clear Filters
                    </Button>
                  )}
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1 }}>
                    {filteredProposal.length} / {proposal.length} records
                  </Typography>
                </Stack>
              </Paper>

              <Paper sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Agency</TableCell>
                      <TableCell>{t('c.zone')}</TableCell>
                      <TableCell>{t('aa.proposed')}</TableCell>
                      <TableCell>{t('aa.zoneMatch')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filteredProposal.map((p) => (
                      <TableRow key={p.agencyId}>
                        <TableCell>
                          {p.agencyCode} — {p.agencyName}
                        </TableCell>
                        <TableCell>{p.zone || '-'}</TableCell>
                        <TableCell><StaffName name={p.employeeName} employeeId={p.employeeId} /></TableCell>
                        <TableCell>
                          {p.matchedZone ? (
                            <Chip size="small" color="success" label={t('aa.zoneMatchLabel')} />
                          ) : (
                            <Chip size="small" label="-" />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {filteredProposal.length === 0 && proposal.length > 0 && (
                      <TableRow>
                        <TableCell colSpan={4} sx={{ p: 0 }}>
                          <EmptyState title="No matching agencies" message="Try another search or clear the filters." />
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </Paper>
            </>
          )}
        </>
      )}

      {/* History Tab */}
      {activeTab === 1 && (
        <Box>
          <Stack direction="row" spacing={1} mb={2} alignItems="center">
            <TextField size="small" label="Search Agency / Sales / Zone" value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)} sx={{ minWidth: 280 }} />
            <Typography variant="caption" color="text.secondary">
              {history.length} records
            </Typography>
          </Stack>
          {historyLoading && history.length > 0 && <LinearProgress sx={{ mb: 1 }} />}
          {historyError ? <LoadError what="assignment history" error={historyError} onRetry={loadHistory} /> : (
          <Paper sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Assigned Date</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>Zone</TableCell>
                  <TableCell>Province</TableCell>
                  <TableCell>Sales</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {historyLoading && history.length === 0 && <TableSkeleton cols={5} />}
                {historyPg.pageRows
                  .map((h) => (
                    <TableRow key={h.id} hover>
                      <TableCell>
                        <Typography variant="caption">{formatDate(h.assignedAt)}</Typography>
                      </TableCell>
                      <TableCell>{h.agency.code} {h.agency.name}</TableCell>
                      <TableCell>{h.agency.zone || '-'}</TableCell>
                      <TableCell>{h.agency.province || '-'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={`${h.employee.code} ${h.employee.name}`}
                          avatar={<Avatar src={staffPhotoFor(photos, { employeeId: h.employee.id })} alt="">{initialsOf(h.employee.name)}</Avatar>} />
                      </TableCell>
                    </TableRow>
                  ))}
                {history.length === 0 && !historyLoading && (
                  <TableRow>
                    <TableCell colSpan={5} sx={{ p: 0 }}>
                      <EmptyState title="No assignment history yet" message="Assignments appear here after you apply a proposal." />
                    </TableCell>
                  </TableRow>
                )}
                {history.length > 0 && filteredHistory.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} sx={{ p: 0 }}>
                      <EmptyState title="No matching history" message="Try another search or clear the search box." />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <TablePager {...historyPg.pager} />
          </Paper>
          )}
        </Box>
      )}

      {/* Yearly Plans Tab */}
      {activeTab === 2 && (
        <Box>
          <Alert severity="info" sx={{ mb: 2 }}>
            Generate yearly visit plans by Agency tier: <b>Platinum</b>=12 visits, <b>Gold</b>=6 visits, <b>Silver/Bronze</b>=4 visits, <b>Standard</b>=2 visits
            — evenly distributed throughout the year, skipping Sundays automatically
          </Alert>
          <Stack direction="row" spacing={2} alignItems="center" mb={2}>
            <TextField
              label="Year (AD)"
              type="number"
              size="small"
              value={yearlyYear}
              onChange={(e) => setYearlyYear(e.target.value)}
              sx={{ width: 120 }}
            />
            <Button variant="contained" onClick={generateYearly} disabled={yearlyLoading || !yearlyYear}>
              {yearlyLoading ? 'Generating...' : `Generate Plans for ${yearlyYear}`}
            </Button>
          </Stack>
          {yearlyMsg && <Alert severity="success" sx={{ mb: 2 }}>{yearlyMsg}</Alert>}
          {yearlyErr && <Alert severity="error" sx={{ mb: 2 }}>{yearlyErr}</Alert>}
        </Box>
      )}
    </Box>
  );
}
