import { useState } from 'react';
import { toast } from './toast';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  RadioGroup,
  FormControlLabel,
  Radio,
  Stack,
  TextField,
  Typography,
  CircularProgress,
  Alert,
} from '@mui/material';
import { openActivityReport, type ActivityReportRow } from '../utils/activityReport';
import { openSaleActivityReport, type ActivityDetailRow } from '../utils/saleReports';
import { api, errMsg } from '../api/client';
import { useCanExport } from '../auth/exportAccess';

type Period = 'day' | 'week' | 'month';

interface ActivityExportDialogProps {
  open: boolean;
  onClose: () => void;
  employees?: Array<{ id: string; name: string }>;
  activities: ActivityReportRow[];
  from?: string;
  to?: string;
  defaultDate?: string; // default reference date (yyyy-mm-dd)
  periodLabel?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => toISO(new Date());

function computeRange(period: Period, ref: string): { from: string; to: string } {
  const d = new Date(`${ref}T00:00:00`);
  if (isNaN(d.getTime())) return { from: ref, to: ref };
  if (period === 'day') return { from: toISO(d), to: toISO(d) };
  if (period === 'week') {
    // สัปดาห์เริ่มนับจากวันที่เลือก (reference) ไป 7 วัน เช่น 13 → 13–19
    const s = new Date(d);
    const e = new Date(s); e.setDate(s.getDate() + 6);
    return { from: toISO(s), to: toISO(e) };
  }
  const s = new Date(d.getFullYear(), d.getMonth(), 1);
  const e = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return { from: toISO(s), to: toISO(e) };
}

function rangeLabel(period: Period, range: { from: string; to: string }): string {
  const f = new Date(`${range.from}T00:00:00`);
  if (period === 'day') return f.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
  if (period === 'month') return f.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const t = new Date(`${range.to}T00:00:00`);
  return `${f.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${t.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`;
}

export function ActivityExportDialog({
  open,
  onClose,
  employees = [],
  activities,
  from,
  defaultDate,
}: ActivityExportDialogProps) {
  const [exportType, setExportType] = useState<'all' | 'individual'>('all');
  const [selectedEmployee, setSelectedEmployee] = useState('');
  const [reportFormat, setReportFormat] = useState<'detailed' | 'simple'>('detailed');
  const [period, setPeriod] = useState<Period>('month');
  const [refDate, setRefDate] = useState<string>(defaultDate ?? from ?? todayISO());
  const [loading, setLoading] = useState(false);
  // its opener is hidden for everyone but Admin accounts; the dialog says no on its own too (owner, 2027-01-01)
  const mayTakeOut = useCanExport();

  const range = computeRange(period, refDate);
  const label = rangeLabel(period, range);

  const handleExport = async () => {
    setLoading(true);
    try {
      const emp = employees.find(e => e.id === selectedEmployee);
      const who = exportType === 'individual' && emp ? emp.name : 'All';
      const subtitle = `Period: ${label} | Sale: ${who}`;
      let detailSubtitle = subtitle;

      let ok = true;
      if (reportFormat === 'detailed') {
        // Fetch detailed data from the backend for the selected range (day/week/month)
        const { data } = await api.get<{ rows: ActivityDetailRow[]; incomplete?: boolean; missing?: string[] }>(
          '/reports/activity-detail', { params: { from: range.from, to: range.to } },
        );
        let rows = data.rows ?? [];
        // A source read that failed came back as an empty list, so the export would have been short
        // with nothing on the page to say so. The warning goes INTO the document, because the file
        // outlives this dialog and gets passed around.
        if (data.incomplete) {
          const gone = (data.missing ?? []).join(', ') || 'one or more sources';
          detailSubtitle = `${subtitle} | INCOMPLETE - could not load: ${gone}`;
          toast.warning(`Some activity could not be loaded (${gone}). The report is short, and says so.`);
        }
        if (exportType === 'individual' && emp) {
          rows = rows.filter(r => (r.employeeName ?? '') === emp.name);
        }
        // "Export All" → one page per person
        ok = openSaleActivityReport(rows, { subtitle: detailSubtitle, groupByEmployee: exportType === 'all' });
      } else {
        let rows = activities;
        if (exportType === 'individual' && selectedEmployee) {
          rows = activities.filter(a => a.saleId === selectedEmployee || (a.saleName ?? '') === emp?.name);
        }
        ok = openActivityReport(rows, { subtitle: `Period: <strong>${label}</strong> &nbsp;|&nbsp; Sale: <strong>${who}</strong>` });
      }
      if (!ok) { toast.warning('Please allow pop-ups to open the PDF report'); return; }
      onClose();
    } catch (error) {
      toast.error(`Couldn't export the PDF. ${errMsg(error)}`);
    } finally {
      setLoading(false);
    }
  };

  const canExport = exportType === 'all' || (exportType === 'individual' && selectedEmployee);

  if (!mayTakeOut) return null;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Export Activity Report as PDF</DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ mt: 2 }}>
          <div>
            <Typography variant="subtitle2" fontWeight={600} mb={1}>Period</Typography>
            <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
              <RadioGroup row value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                <FormControlLabel value="day" control={<Radio />} label="Day" />
                <FormControlLabel value="week" control={<Radio />} label="Week" />
                <FormControlLabel value="month" control={<Radio />} label="Month" />
              </RadioGroup>
              <TextField
                size="small"
                type="date"
                label="Reference Date"
                value={refDate}
                onChange={(e) => setRefDate(e.target.value)}
                InputLabelProps={{ shrink: true }}
                sx={{ width: 170 }}
              />
            </Stack>
            <Typography variant="caption" color="text.secondary">Export period: {label}</Typography>
          </div>

          <div>
            <Typography variant="subtitle2" fontWeight={600} mb={1}>Report Format</Typography>
            <RadioGroup row value={reportFormat} onChange={(e) => setReportFormat(e.target.value as 'detailed' | 'simple')}>
              <FormControlLabel value="detailed" control={<Radio />} label="Sale Activity Report (Detailed)" />
              <FormControlLabel value="simple" control={<Radio />} label="Summary" />
            </RadioGroup>
          </div>

          <div>
            <Typography variant="subtitle2" fontWeight={600} mb={1}>Export Type</Typography>
            <RadioGroup
              value={exportType}
              onChange={(e) => {
                setExportType(e.target.value as 'all' | 'individual');
                setSelectedEmployee('');
              }}
            >
              <FormControlLabel
                value="all"
                control={<Radio />}
                label="Export All Activities"
              />
              <FormControlLabel
                value="individual"
                control={<Radio />}
                label="Export Individual Person"
              />
            </RadioGroup>
          </div>

          {exportType === 'individual' && (
            <FormControl fullWidth>
              <InputLabel>Select Employee</InputLabel>
              <Select
                value={selectedEmployee}
                label="Select Employee"
                onChange={(e) => setSelectedEmployee(e.target.value)}
              >
                <MenuItem value="">-- Select --</MenuItem>
                {employees.map(emp => (
                  <MenuItem key={emp.id} value={emp.id}>{emp.name}</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <Alert severity="info">
            {exportType === 'all'
              ? 'PDF will include all activities in the report'
              : 'PDF will include only the selected person\'s activities'}
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          onClick={handleExport}
          variant="contained"
          disabled={!canExport || loading}
          startIcon={loading ? <CircularProgress size={20} /> : undefined}
        >
          {loading ? 'Exporting...' : 'Export PDF'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
