import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ASSIGNMENT_TABS, assignmentTabFrom } from '../utils/assignmentTabs';
import { usePageState } from '../hooks/usePageState';
import { useT } from '../i18n';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  CheckCircle,
  Delete as DeleteIcon,
  History,
  PlayArrow,
  Print as PrintIcon,
  Publish,
  Send,
  Undo,
} from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { managesAssignments } from '../auth/assignmentAccess';
import { PdfExportButton } from '../utils/pdf';
import { ExportPdfButton } from '../components/ExportPdfButton';
import CapacityMatrixView from './CapacityMatrixView';
import { statusColor } from '../utils/status';
import { formatDate, formatDateTime } from '../utils/format';
import { confirmAction } from '../components/confirm';
import { ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { isPlanMonth, nextPlanMonth } from '../utils/planMonth';
import { ExportOnly } from '../auth/exportAccess';

// ─── Types ────────────────────────────────────────────────────────────────────
type PlanStatus = 'draft' | 'pending_approval' | 'approved' | 'published' | 'active' | 'closed';

interface PlanSummary {
  id: string;
  period: string;
  title?: string;
  status: PlanStatus;
  totalAgencies: number;
  totalSales: number;
  createdAt: string;
  /** User relations (AssignmentPlan.createdBy / approvedBy) - USER ids. */
  createdBy: { id?: string; name: string };
  approvedBy?: { id?: string; name: string } | null;
  publishedAt?: string | null;
  versions: { id: string; versionNo: number; isCurrent: boolean; note?: string; createdAt: string }[];
}

interface PlanItem {
  id: string;
  isLocked: boolean;
  note?: string;
  agency: { id: string; code: string; name: string; zone?: string | null };
  employee: { id: string; code: string; name: string; zone?: string | null };
}

interface PlanDetail extends PlanSummary {
  versions: (PlanSummary['versions'][0] & { items: PlanItem[]; createdBy: { id?: string; name: string } })[];
}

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
  code: string;
  count: number;
}

interface UnassignedAgency {
  id: string;
  code: string;
  name: string;
  zone?: string | null;
}

// ─── Status display helpers ────────────────────────────────────────────────────
const STATUS_KEY: Record<PlanStatus, string> = {
  draft: 'aa.statusDraft',
  pending_approval: 'aa.statusPendingApproval',
  approved: 'aa.statusApproved',
  published: 'aa.statusPublished',
  active: 'aa.statusActive',
  closed: 'aa.statusClosed',
};

const MAX_PER_SALES_KEY = 'autoAssign.maxPerSales';

// ─── Generate Dialog ────────────────────────────────────────────────────────
function GenerateDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [period, setPeriod] = useState(() => nextPlanMonth());
  const [maxPerSales, setMaxPerSales] = useState('30');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const run = async () => {
    if (!isPlanMonth(period)) { setErr(`Enter the plan month as YYYY-MM with a month from 01 to 12, e.g. ${nextPlanMonth()}`); return; }
    if (maxPerSales && !(parseInt(maxPerSales) >= 1)) { setErr('Enter a max agencies per sales rep of at least 1'); return; }
    setLoading(true);
    setErr('');
    try {
      await api.post('/assignment-plans/generate', {
        period,
        maxPerSales: maxPerSales ? parseInt(maxPerSales) : undefined,
      });
      onDone();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('aa.genDialogTitle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          {err && <Alert severity="error">{err}</Alert>}
          <TextField
            label={t('aa.monthLabel')}
            required
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder="2026-08"
            size="small"
            fullWidth
          />
          <TextField
            label={t('aa.maxPerSalesLabel')}
            type="number"
            value={maxPerSales}
            onChange={(e) => setMaxPerSales(e.target.value)}
            inputProps={{ min: 1 }}
            size="small"
            fullWidth
          />
          <Typography variant="caption" color="text.secondary">
            {t('aa.genHint')}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={loading}>{t('common.cancel')}</Button>
        <Button variant="contained" onClick={run} disabled={loading || !period} startIcon={loading ? <CircularProgress size={16} /> : <PlayArrow />}>
          {t('aa.genBtn')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Plan Detail Panel ─────────────────────────────────────────────────────────
function PlanDetailPanel({
  plan,
  isAdmin,
  onRefresh,
}: {
  plan: PlanDetail;
  isAdmin: boolean;
  onRefresh: () => void;
}) {
  const { t } = useT();
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [activeTab, setActiveTab] = usePageState('assignPlan.tab', 0); // 0=items, 1=versions

  const currentVersion = plan.versions.find((v) => v.isCurrent) ?? plan.versions[0];
  const items = currentVersion?.items ?? [];

  // ─── Print ──────────────────────────────────────────────────────────────────
  const [printOpen, setPrintOpen] = useState(false);
  const [printEmployee, setPrintEmployee] = useState(''); // '' = all

  // Unique employees from current items
  const uniqueEmployees = Array.from(
    new Map(items.map((i) => [i.employee.id, i.employee])).values(),
  ).sort((a, b) => a.name.localeCompare(b.name, 'th'));

  const executePrint = () => {
    const colStyle = 'padding:6px 8px;border:1px solid #cbd5e1;font-size:11px;vertical-align:top;';
    const hStyle = `${colStyle}background:#1e293b;color:#fff;font-weight:700;white-space:nowrap;`;

    const buildHeader = () => `
      <tr>
        <th style="${hStyle}">#</th>
        <th style="${hStyle}">Agency Code</th>
        <th style="${hStyle}">Agency Name</th>
        <th style="${hStyle}">Agency Zone</th>
        <th style="${hStyle}">Sales Zone</th>
        <th style="${hStyle}">Notes</th>
      </tr>`;

    const buildRows = (list: PlanItem[]) =>
      list.map((item, i) => `
        <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
          <td style="${colStyle}text-align:center;color:#94a3b8">${i + 1}</td>
          <td style="${colStyle}white-space:nowrap;font-weight:600">${item.agency.code}</td>
          <td style="${colStyle}">${item.agency.name}</td>
          <td style="${colStyle}text-align:center">
            <span style="background:#e0e7ff;color:#3730a3;padding:2px 8px;border-radius:9999px;font-size:10px">
              ${item.agency.zone ?? '—'}
            </span>
          </td>
          <td style="${colStyle}text-align:center">
            <span style="background:${item.agency.zone && item.employee.zone === item.agency.zone ? '#dcfce7' : '#f1f5f9'};color:${item.agency.zone && item.employee.zone === item.agency.zone ? '#15803d' : '#64748b'};padding:2px 8px;border-radius:9999px;font-size:10px">
              ${item.employee.zone ?? '—'}
            </span>
          </td>
          <td style="${colStyle}color:#64748b">${item.note ?? ''}</td>
        </tr>`).join('');

    let bodyHtml = '';

    if (printEmployee) {
      // Single employee
      const empItems = items.filter((i) => i.employee.id === printEmployee);
      const emp = uniqueEmployees.find((e) => e.id === printEmployee);
      bodyHtml = `
        <div style="margin-bottom:8px;background:#3b82f6;color:#fff;padding:6px 12px;font-weight:700;font-size:13px;border-radius:4px">
          👤 ${emp?.name ?? ''} — ${emp?.code ?? ''} &nbsp;|&nbsp; Zone: ${emp?.zone ?? '—'} &nbsp;|&nbsp; ${empItems.length} Agency
        </div>
        <table style="width:100%;border-collapse:collapse">
          ${buildHeader()}
          ${buildRows(empItems)}
        </table>`;
    } else {
      // All employees — one section per person
      bodyHtml = uniqueEmployees.map((emp) => {
        const empItems = items.filter((i) => i.employee.id === emp.id);
        return `
          <div style="margin-bottom:24px;page-break-inside:avoid">
            <div style="background:#1d4ed8;color:#fff;padding:6px 12px;font-weight:700;font-size:13px;border-radius:4px 4px 0 0">
              👤 ${emp.name} (${emp.code}) &nbsp;|&nbsp; Zone: ${emp.zone ?? '—'} &nbsp;|&nbsp; ${empItems.length} Agency
            </div>
            <table style="width:100%;border-collapse:collapse">
              ${buildHeader()}
              ${buildRows(empItems)}
            </table>
          </div>`;
      }).join('');
    }

    const empLabel = printEmployee
      ? uniqueEmployees.find((e) => e.id === printEmployee)?.name ?? ''
      : 'All';

    const todayStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

    const html = `<!DOCTYPE html><html><head>
      <meta charset="utf-8"/>
      <title>Assignment Plan ${plan.period} — ${empLabel}</title>
      <style>
        * { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; }
        body { margin: 0; padding: 16px 20px; color: #0f172a; }
        @media print {
          @page { size: A4 landscape; margin: 8mm 10mm; }
          body { padding: 0; }
          .no-print { display: none; }
        }
      </style>
    </head><body>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:14px;border-bottom:3px solid #1d4ed8;padding-bottom:8px">
        <div>
          <div style="font-size:20px;font-weight:800;color:#1d4ed8">AI Assignment Plan — Agency Care</div>
          <div style="font-size:13px;color:#475569;margin-top:2px">
            Period: <strong>${plan.period}</strong>
            &nbsp;|&nbsp; Sales: <strong>${empLabel}</strong>
            &nbsp;|&nbsp; Status: <strong>${plan.status}</strong>
          </div>
        </div>
        <div style="text-align:right;font-size:11px;color:#94a3b8">
          Printed: ${todayStr}<br/>
          Total ${printEmployee ? items.filter((i) => i.employee.id === printEmployee).length : items.length} items
          &nbsp;|&nbsp; ${printEmployee ? 1 : uniqueEmployees.length} sales
        </div>
      </div>
      ${bodyHtml}
      <div class="no-print" style="margin-top:20px;text-align:center">
        <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Print</button>
      </div>
    </body></html>`;

    const w = window.open('', '_blank', 'width=1100,height=800');
    if (w) {
      w.document.write(html);
      w.document.close();
      setTimeout(() => w.print(), 500);
    }
    setPrintOpen(false);
  };

  const act = async (method: 'patch' | 'post' | 'delete', path: string, body?: object) => {
    setLoading(true);
    setErr('');
    setMsg('');
    try {
      const url = `/assignment-plans/${plan.id}/${path}`;
      if (method === 'delete') {
        await api.delete(url);
      } else {
        await api[method](url, body ?? {});
      }
      setMsg(t('aa.success'));
      onRefresh();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const rollback = async (versionId: string) => {
    setLoading(true);
    setErr('');
    try {
      await api.post(`/assignment-plans/${plan.id}/rollback/${versionId}`);
      setMsg(t('aa.rollbackSuccess'));
      onRefresh();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {msg && <Alert severity="success" onClose={() => setMsg('')} sx={{ mb: 1 }}>{msg}</Alert>}
      {err && <Alert severity="error" onClose={() => setErr('')} sx={{ mb: 1 }}>{err}</Alert>}

      {/* Action buttons */}
      <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" alignItems="center">
        {/* Export PDF button — always visible when items exist */}
        {items.length > 0 && (
          <ExportPdfButton
            tableId="plan-items-table"
            filename="assignment-plan-items"
            title={`Assignment Plan ${plan.period}`}
            size="small"
          />
        )}
        {/* Print button — always visible when items exist (to an export account) */}
        <ExportOnly>
        {items.length > 0 && (
          <Button
            variant="outlined"
            startIcon={<PrintIcon />}
            onClick={() => { setPrintEmployee(''); setPrintOpen(true); }}
            size="small"
          >
            Print Plan
          </Button>
        )}
        </ExportOnly>
        {plan.status === 'draft' && (
          <Button
            variant="outlined"
            color="primary"
            startIcon={<Send />}
            onClick={() => act('patch', 'submit')}
            disabled={loading}
          >
            {t('aa.submitBtn')}
          </Button>
        )}
        {plan.status === 'pending_approval' && isAdmin && (
          <Button
            variant="contained"
            color="success"
            startIcon={<CheckCircle />}
            onClick={() => act('patch', 'approve')}
            disabled={loading}
          >
            {t('aa.approveBtn')}
          </Button>
        )}
        {plan.status === 'approved' && isAdmin && (
          <Button
            variant="contained"
            color="primary"
            startIcon={<Publish />}
            onClick={() => act('patch', 'publish')}
            disabled={loading}
          >
            {t('aa.publishBtn')}
          </Button>
        )}
        {plan.status === 'published' && isAdmin && (
          <>
            <Button
              variant="contained"
              color="warning"
              startIcon={<Publish />}
              onClick={() => act('post', 'create-tasks')}
              disabled={loading}
            >
              Republish & Create Tasks
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<DeleteIcon />}
              onClick={async () => {
                if (await confirmAction({
                  title: 'Delete tasks from this plan?',
                  message: "Every task created from this assignment plan will be deleted. This can't be undone.",
                  destructive: true,
                })) {
                  act('delete', 'delete-tasks');
                }
              }}
              disabled={loading}
            >
              Delete Tasks
            </Button>
          </>
        )}
      </Stack>

      <Tabs value={activeTab} onChange={(_, v) => setActiveTab(v)} sx={{ mb: 1 }}>
        <Tab label={`${t('aa.itemsTab')} (${items.length})`} />
        <Tab label={`${t('aa.versionsTab')} (${plan.versions.length})`} icon={<History fontSize="small" />} iconPosition="end" />
      </Tabs>

      {activeTab === 0 && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small" id="plan-items-table">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell>Agency</TableCell>
                <TableCell>Zone</TableCell>
                <TableCell>{t('c.seller')}</TableCell>
                <TableCell>{t('aa.sellerZone')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={500}>{item.agency.code}</Typography>
                    <Typography variant="caption" color="text.secondary">{item.agency.name}</Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" label={item.agency.zone || '-'} variant="outlined" />
                  </TableCell>
                  {/* PlanVersionItem.employee is an Employee relation - an EMPLOYEE id. */}
                  <TableCell><StaffName name={item.employee.name} employeeId={item.employee.id} /></TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      label={item.employee.zone || '-'}
                      color={item.agency.zone && item.employee.zone === item.agency.zone ? 'success' : 'default'}
                      variant={item.agency.zone && item.employee.zone === item.agency.zone ? 'filled' : 'outlined'}
                    />
                  </TableCell>
                </TableRow>
              ))}
              {items.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4}>
                    <EmptyState title={t('aa.noItems')} message="This plan version has no agency assignments yet." />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Paper>
      )}

      {/* ─── Print Dialog ─── */}
      <Dialog open={printOpen} onClose={() => setPrintOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          <PrintIcon sx={{ mr: 1, verticalAlign: 'middle' }} fontSize="small" />
          Print Assignment Plan — {plan.period}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <FormControl size="small" fullWidth>
              <InputLabel>Sales</InputLabel>
              <Select
                value={printEmployee}
                label="Sales"
                onChange={(e) => setPrintEmployee(e.target.value)}
              >
                <MenuItem value="">All (grouped by person — {uniqueEmployees.length} people)</MenuItem>
                {uniqueEmployees.map((e) => (
                  <MenuItem key={e.id} value={e.id}>
                    {e.name} ({e.code}) — {items.filter((i) => i.employee.id === e.id).length} Agency
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <Alert severity="info" sx={{ py: 0.5, fontSize: 12 }}>
              Opens a new A4 landscape window with an Agency–Sales table
            </Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPrintOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" startIcon={<PrintIcon />} onClick={executePrint}>
            Print
          </Button>
        </DialogActions>
      </Dialog>

      {activeTab === 1 && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell>Version</TableCell>
                <TableCell>{t('aa.note')}</TableCell>
                <TableCell>{t('aa.createdBy')}</TableCell>
                <TableCell>{t('pl2.date')}</TableCell>
                <TableCell align="center">Rollback</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {plan.versions.map((v) => (
                <TableRow key={v.id} selected={v.isCurrent} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" fontWeight={600}>v{v.versionNo}</Typography>
                      {v.isCurrent && <Chip size="small" label={t('aa.currentVersion')} color="primary" />}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">{v.note || '-'}</Typography>
                  </TableCell>
                  <TableCell>
                    <StaffName name={(v as any).createdBy?.name} userId={(v as any).createdBy?.id} variant="caption" size={20} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">
                      {formatDateTime(v.createdAt)}
                    </Typography>
                  </TableCell>
                  <TableCell align="center">
                    {!v.isCurrent && ['draft', 'pending_approval'].includes(plan.status) && (
                      <Tooltip title={`${t('aa.rollbackTo')} v${v.versionNo}`}>
                        <IconButton size="small" aria-label={`${t('aa.rollbackTo')} v${v.versionNo}`} onClick={() => rollback(v.id)} disabled={loading}>
                          <Undo fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────────
export default function AssignmentManagementPage() {
  const { user } = useAuth();
  const { t } = useT();
  const isAdmin = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  /**
   * Quick Auto-Assign and Assignment History show a non-manager only the agencies they may assign -
   * theirs, their team's if they lead one, and those with no seller yet (owner's sight rule,
   * 2026-12-10; the server decides, api/src/assignment/assignment-sight.ts). Said on screen, so a
   * shorter list does not look like missing data. Managers see everything, as before.
   */
  const scopedToMine = !managesAssignments(user);

  // Main tab state
  // The main tab lives in the address (2026-11-28), so /auto-assign and /quick-assign can open
  // Quick Auto-Assign: they redirected to ?tab=1 and the page ignored it, always starting on
  // Assignment Plans. A tab click pushes, so Back returns to the tab you were on (ActivityPlanPage).
  const [params, setParams] = useSearchParams();
  const mainTab = assignmentTabFrom(params.get('tab'));
  const setMainTab = (v: number) => {
    const next = new URLSearchParams(params);
    if (v === 0) next.delete('tab');
    else next.set('tab', ASSIGNMENT_TABS[v]);
    setParams(next);
  };

  // ─── Tab 1: Assignment Plans (from AssignmentPlannerPage) ─────────────────────
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [selectedId, setSelectedId] = usePageState<string | null>('assignMgmt.plan', null);
  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);

  // ─── Edit/Delete Plan ─────────────────────────────────────────────────────────
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePlanId, setDeletePlanId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionErr, setActionErr] = useState('');

  // ─── Tab 2: Quick Auto-Assign (from AutoAssignPage) ──────────────────────────
  const [proposal, setProposal] = useState<ProposalRow[] | null>(null);
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoMsg, setAutoMsg] = useState('');
  const [filterEmp, setFilterEmp] = useState<string | null>(null);
  const [maxPerSales, setMaxPerSales] = useState(() => localStorage.getItem(MAX_PER_SALES_KEY) ?? '30');
  const [unassignedAgencies, setUnassignedAgencies] = useState<UnassignedAgency[]>([]);
  const [showUnassigned, setShowUnassigned] = useState(false);
  const [proposalSearch, setProposalSearch] = useState('');
  const [proposalStatusFilter, setProposalStatusFilter] = useState('all');
  const pdfRef = useRef<HTMLDivElement>(null);

  // ─── Tab 3: Assignment History (from AutoAssignPage) ───────────────────────────
  const [history, setHistory] = useState<AssignmentHistory[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = usePageState('assignMgmt.historyQ', '');
  const [historyError, setHistoryError] = useState<string | null>(null);

  // ─── Tab 4: Yearly Plans (from AutoAssignPage) ──────────────────────────────────
  const [yearlyYear, setYearlyYear] = useState(() => String(new Date().getFullYear() + 1));
  const [yearlyLoading, setYearlyLoading] = useState(false);
  const [yearlyMsg, setYearlyMsg] = useState('');
  const [yearlyErr, setYearlyErr] = useState('');

  // ─── Functions for Tab 1: Assignment Plans ─────────────────────────────────────
  const loadPlans = async () => {
    setLoading(true);
    setErr('');
    try {
      const { data } = await api.get('/assignment-plans');
      setPlans(data);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (id: string) => {
    setDetailLoading(true);
    try {
      const { data } = await api.get(`/assignment-plans/${id}`);
      setDetail(data);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRefresh = () => {
    loadPlans();
    if (selectedId) loadDetail(selectedId);
  };

  const handleDeletePlan = (planId: string) => {
    setDeletePlanId(planId);
    setDeleteOpen(true);
    setActionErr('');
  };

  const confirmDelete = async () => {
    if (!deletePlanId) return;
    setActionLoading(true);
    setActionErr('');
    try {
      await api.delete(`/assignment-plans/${deletePlanId}`);
      setDeleteOpen(false);
      setDeletePlanId(null);
      if (selectedId === deletePlanId) setSelectedId(null);
      handleRefresh();
    } catch (e) {
      setActionErr(errMsg(e));
    } finally {
      setActionLoading(false);
    }
  };

  // ─── Functions for Tab 2: Quick Auto-Assign ───────────────────────────────────
  const loadHistory = () => {
    setHistoryLoading(true); setHistoryError(null);
    api.get('/auto-assign/history', { params: { limit: 300 } })
      .then((r) => setHistory(r.data.assignments ?? []))
      .catch((e) => setHistoryError(errMsg(e)))
      .finally(() => setHistoryLoading(false));
  };

  const propose = async () => {
    setAutoLoading(true);
    setAutoMsg('');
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
      if (data.note) setAutoMsg(data.note);
    } catch (e) {
      setAutoMsg(errMsg(e));
    } finally {
      setAutoLoading(false);
    }
  };

  const apply = async () => {
    if (!proposal) return;
    const confirmed = await confirmAction({
      title: `Apply assignment for ${proposal.filter((p) => p.employeeId).length} agencies?`,
      // owner, 2026-12-22: the plan sets the MAIN seller; co-sellers stay unless one is the new main seller
      message: 'Each agency gets the sales rep in the plan as its main seller; the main seller it has now is taken off. Its co-sellers stay on the agency.',
      confirmLabel: 'Apply',
      destructive: true,
    });
    if (!confirmed) return;
    setAutoLoading(true);
    setAutoMsg('');
    try {
      const assignments = proposal.map((p) => ({ agencyId: p.agencyId, employeeId: p.employeeId }));
      const { data } = await api.post('/auto-assign/apply', { assignments });
      setAutoMsg(`Applied to ${data.applied} agencies`);
      setProposal(null);
    } catch (e) {
      setAutoMsg(errMsg(e));
    } finally {
      setAutoLoading(false);
    }
  };

  const generateYearly = async () => {
    if (!/^\d{4}$/.test(yearlyYear.trim())) { setYearlyErr('Enter the plan year as four digits, e.g. 2027'); return; }
    setYearlyLoading(true); setYearlyMsg(''); setYearlyErr('');
    try {
      const { data } = await api.post('/auto-assign/yearly-plans', { year: Number(yearlyYear) });
      setYearlyMsg(`Plans created successfully: ${data.plansCreated} records from ${data.agenciesProcessed} agencies for year ${data.year}`);
    } catch (e) { setYearlyErr(errMsg(e)); }
    setYearlyLoading(false);
  };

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

  const filteredHistory = useMemo(() => {
    // Search multiple terms/names at once (every term must match)
    const words = historySearch.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return history;
    return history.filter((h) => {
      const hay = [h.agency.name, h.agency.code, h.employee.name, h.agency.zone, (h.agency as { province?: string }).province].filter(Boolean).join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [history, historySearch]);

  // ─── Effects ──────────────────────────────────────────────────────────────────
  useEffect(() => { loadPlans(); }, []);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId]);

  useEffect(() => {
    if (mainTab === 2) loadHistory();
  }, [mainTab]);

  return (
    <Box ref={pdfRef}>
      {/* Header */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Assignment Management</Typography>
          <Typography variant="body2" color="text.secondary">
            Unified Assignment Planner, Auto-Assign, & History
          </Typography>
        </Box>
        {mainTab === 0 && (
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => setGenerateOpen(true)}
          >
            {t('aa.createNewPlan')}
          </Button>
        )}
        {mainTab === 1 && (
          <Stack direction="row" spacing={1} className="no-pdf" alignItems="center">
            <TextField
              label={t('aa.limit')}
              type="number"
              size="small"
              inputProps={{ min: 1 }}
              value={maxPerSales}
              onChange={(e) => {
                setMaxPerSales(e.target.value);
                localStorage.setItem(MAX_PER_SALES_KEY, e.target.value);
              }}
              sx={{ width: 110 }}
            />
            <Button variant="outlined" onClick={propose} disabled={autoLoading}>
              {t('aa.propose')}
            </Button>
            {proposal && (
              <Button variant="contained" color="success" onClick={apply} disabled={autoLoading}>
                {t('aa.apply')}
              </Button>
            )}
            {summary.length > 0 && <PdfExportButton targetRef={pdfRef} filename="team-assignment-AI.pdf" />}
          </Stack>
        )}
      </Stack>

      {/* Main Tabs */}
      <Tabs value={mainTab} onChange={(_, v) => setMainTab(v)} sx={{ mb: 2 }}>
        <Tab label="Assignment Plans" />
        <Tab label="Quick Auto-Assign" />
        <Tab label="Assignment History" />
        <Tab label="Yearly Plans" />
        <Tab label="Capacity Matrix" />
      </Tabs>

      <Box hidden={mainTab !== 4}>
        {mainTab === 4 && <CapacityMatrixView />}
      </Box>

      {/* ═══════════════════════════════════════════════════════════════════════════
          TAB 0: Assignment Plans (from AssignmentPlannerPage)
          ═══════════════════════════════════════════════════════════════════════════ */}
      <Box hidden={mainTab !== 0}>
        {err && (plans.length
          ? <Alert severity="error" onClose={() => setErr('')} sx={{ mb: 2 }}>{err}</Alert>
          : <LoadError what="assignment plans" error={err} onRetry={loadPlans} />)}
        {loading && plans.length > 0 && <LinearProgress sx={{ mb: 2 }} />}

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="flex-start">
          {/* Plan list */}
          <Paper sx={{ width: { xs: '100%', md: 320 }, flexShrink: 0 }}>
            <Typography variant="subtitle2" sx={{ px: 2, pt: 2, pb: 1, fontWeight: 700 }}>
              {t('aa.allPlans')} ({plans.length})
            </Typography>
            <Divider />
            {loading && plans.length === 0 && <ListSkeleton rows={4} />}
            {plans.length === 0 && !loading && !err && (
              <EmptyState title={t('aa.noPlan')} message="Generate an assignment plan for a month to get started." onCreate={() => setGenerateOpen(true)} createLabel={t('aa.createNewPlan')} />
            )}
            {plans.map((p) => (
              <Box
                key={p.id}
                sx={{
                  px: 2,
                  py: 1.5,
                  cursor: 'pointer',
                  borderLeft: selectedId === p.id ? 3 : 0,
                  borderColor: 'primary.main',
                  bgcolor: selectedId === p.id ? 'action.selected' : 'transparent',
                  '&:hover': { bgcolor: 'action.hover' },
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 1,
                }}
              >
                <Box flex={1} onClick={() => setSelectedId(p.id)}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="body1" fontWeight={600}>{p.period}</Typography>
                    <Chip size="small" label={t(STATUS_KEY[p.status])} color={statusColor(p.status)} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {p.totalAgencies} Agency · {p.totalSales} {t('c.seller')} · v{p.versions.length}
                  </Typography>
                  <Typography variant="caption" display="block" color="text.secondary">
                    {t('aa.createdBy')} <StaffName name={p.createdBy.name} userId={p.createdBy.id} inline variant="caption" size={16} color="text.secondary" />
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5}>
                  <Tooltip title="Delete">
                    <IconButton
                      size="small"
                      aria-label={`Delete plan ${p.period}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeletePlan(p.id);
                      }}
                      sx={{ color: 'error.main' }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              </Box>
            ))}
          </Paper>

          {/* Detail panel */}
          <Box flex={1} minWidth={0}>
            {detailLoading && <LinearProgress />}
            {!selectedId && !detailLoading && (
              <Paper sx={{ p: 4, textAlign: 'center' }}>
                <Typography color="text.secondary">{t('aa.selectPlan')}</Typography>
              </Paper>
            )}
            {detail && !detailLoading && (
              <Paper sx={{ p: 2 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" mb={2}>
                  <Box>
                    <Typography variant="h6" fontWeight={700}>{detail.period} — {detail.title}</Typography>
                    <Stack direction="row" spacing={1} mt={0.5}>
                      <Chip size="small" label={t(STATUS_KEY[detail.status])} color={statusColor(detail.status)} />
                      <Chip size="small" label={`${detail.totalAgencies} Agency`} variant="outlined" />
                      <Chip size="small" label={`${detail.totalSales} ${t('c.seller')}`} variant="outlined" />
                      <Chip size="small" label={`v${detail.versions.length}`} variant="outlined" />
                    </Stack>
                  </Box>
                  {detail.approvedBy && (
                    <Typography variant="caption" color="text.secondary">
                      {t('aa.approvedBy')}: <StaffName name={detail.approvedBy.name} userId={detail.approvedBy.id} inline variant="caption" size={16} color="text.secondary" />
                    </Typography>
                  )}
                </Stack>
                <Divider sx={{ mb: 2 }} />
                <PlanDetailPanel plan={detail} isAdmin={isAdmin} onRefresh={handleRefresh} />
              </Paper>
            )}
          </Box>
        </Stack>

        <GenerateDialog
          open={generateOpen}
          onClose={() => setGenerateOpen(false)}
          onDone={loadPlans}
        />
      </Box>

      {/* ═══════════════════════════════════════════════════════════════════════════
          TAB 1: Quick Auto-Assign (from AutoAssignPage propose tab)
          ═══════════════════════════════════════════════════════════════════════════ */}
      <Box hidden={mainTab !== 1}>
        <Typography variant="body2" color="text.secondary" mb={2}>
          Distribute agencies to <b>Sales</b> only (no Closers), balanced by zone — limit {maxPerSales || '∞'}/person (Phase 5)
        </Typography>
        {scopedToMine && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Only the agencies you may assign are proposed: yours, your team&apos;s if you lead one, and those with no seller
            yet. You are not offered as a seller. A manager can distribute any agency.
          </Alert>
        )}

        {autoLoading && <LinearProgress sx={{ mb: 2 }} />}
        {autoMsg && (
          <Alert severity="info" sx={{ mb: 2 }} onClose={() => setAutoMsg('')}>
            {autoMsg}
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
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-start" justifyContent="space-between">
                <Box flex={1}>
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
                </Box>
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <ExportPdfButton
                    tableId="proposal-table"
                    filename="assignment-proposal"
                    title="Assignment Proposal"
                    size="small"
                  />
                </Box>
              </Stack>
            </Paper>

            <Paper sx={{ overflowX: 'auto' }}>
              <Table size="small" id="proposal-table">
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
                      {/* autoassign `propose` picks from prisma.employee - an EMPLOYEE id; '' = over quota, not a person. */}
                      <TableCell>{p.employeeId ? <StaffName name={p.employeeName} employeeId={p.employeeId} /> : p.employeeName}</TableCell>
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
                      <TableCell colSpan={4}>
                        <EmptyState title="No matching agencies" message="Try clearing the search, zone-match or sales rep filters." />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Paper>
          </>
        )}
      </Box>

      {/* ═══════════════════════════════════════════════════════════════════════════
          TAB 2: Assignment History
          ═══════════════════════════════════════════════════════════════════════════ */}
      <Box hidden={mainTab !== 2}>
        <Stack direction="row" spacing={1} mb={2} alignItems="center" justifyContent="space-between">
          <Stack direction="row" spacing={1} alignItems="center" flex={1}>
            <TextField size="small" label="Search multiple terms — Agency / Sales / Zone / Province" value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)} sx={{ minWidth: 340 }} />
            <Typography variant="caption" color="text.secondary">
              {history.length} records
            </Typography>
          </Stack>
          {history.length > 0 && (
            <ExportPdfButton
              tableId="assignment-history-table"
              filename="assignment-history"
              title="Assignment History"
              size="small"
            />
          )}
        </Stack>
        {scopedToMine && (
          <Alert severity="info" sx={{ mb: 1 }}>
            Showing the agencies that are yours, or your team&apos;s if you lead one. A manager sees every assignment.
          </Alert>
        )}
        {historyLoading && <LinearProgress sx={{ mb: 1 }} />}
        {historyError && <LoadError what="assignment history" error={historyError} onRetry={loadHistory} />}
        <Paper sx={{ overflowX: 'auto' }}>
          <Table size="small" id="assignment-history-table">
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
              {filteredHistory
                .map((h) => (
                  <TableRow key={h.id} hover>
                    <TableCell>
                      <Typography variant="caption">{formatDate(h.assignedAt)}</Typography>
                    </TableCell>
                    <TableCell>{h.agency.code} {h.agency.name}</TableCell>
                    <TableCell>{h.agency.zone || '-'}</TableCell>
                    <TableCell>{h.agency.province || '-'}</TableCell>
                    <TableCell>
                      {/* AgencyAssignment.employee - an EMPLOYEE id. */}
                      <StaffName name={h.employee.name} employeeId={h.employee.id} sub={h.employee.code} />
                    </TableCell>
                  </TableRow>
                ))}
              {filteredHistory.length === 0 && !historyLoading && !historyError && (
                <TableRow>
                  <TableCell colSpan={5}>
                    {history.length
                      ? <EmptyState title="No matching assignments" message="Try fewer or different search terms." />
                      : <EmptyState title="No assignment history yet" message="Agency assignments applied from a plan or Quick Auto-Assign will appear here." />}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Paper>
      </Box>

      {/* ═══════════════════════════════════════════════════════════════════════════
          TAB 3: Yearly Plans
          ═══════════════════════════════════════════════════════════════════════════ */}
      <Box hidden={mainTab !== 3}>
        <Alert severity="info" sx={{ mb: 2 }}>
          Generate yearly visit plans by Agency tier: <b>Platinum</b>=12 visits, <b>Gold</b>=6 visits, <b>Silver/Bronze</b>=4 visits, <b>Standard</b>=2 visits
          — evenly distributed throughout the year, skipping Sundays automatically
        </Alert>
        <Stack direction="row" spacing={2} alignItems="center" mb={2}>
          <TextField
            label="Year (AD)"
            type="number"
            required
            inputProps={{ min: 2000, max: 2100 }}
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

      {/* ═══════════════════════════════════════════════════════════════════════════
          Delete Confirmation Dialog
          ═══════════════════════════════════════════════════════════════════════════ */}
      <Dialog open={deleteOpen} onClose={() => !actionLoading && setDeleteOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Plan</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {actionErr && <Alert severity="error">{actionErr}</Alert>}
            <Typography>
              Are you sure you want to delete plan <strong>{deletePlanId ? plans.find(p => p.id === deletePlanId)?.period : ''}</strong>?
            </Typography>
            <Typography variant="caption" color="text.secondary">
              This action cannot be undone
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteOpen(false)} disabled={actionLoading}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={confirmDelete}
            disabled={actionLoading}
            startIcon={actionLoading ? <CircularProgress size={16} /> : <DeleteIcon />}
          >
            {actionLoading ? 'Deleting...' : 'Delete Plan'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
