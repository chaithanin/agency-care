import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Typography, Paper, Stack, TextField, MenuItem, LinearProgress, Chip, Tooltip,
  ToggleButton, ToggleButtonGroup, IconButton, Button, FormControl, InputLabel, Select, CircularProgress,
  OutlinedInput, Checkbox, ListItemText,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import DownloadIcon from '@mui/icons-material/Download';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { ddmmyy } from '../utils/exportName';
import { api, errMsg } from '../api/client';
import { statusColor, statusIcon } from '../utils/status';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { formatDate } from '../utils/format';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import EmptyState from '../components/EmptyState';
import StaffName from '../components/StaffName';
import LoadError from '../components/LoadError';
import { useRealtime } from '../realtime/realtime';
import { exportElementToPdf } from '../utils/pdf';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';
import { businessToday, shiftYmd } from '../utils/today';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { usePageState } from '../hooks/usePageState';
import { useOnChange } from '../hooks/useOnChange';
import { ExportOnly } from '../auth/exportAccess';

interface DayVisit {
  agencyName: string; status: string; employeeName: string;
  /**
   * What the row is. Appointments joined the merge on 2026-10-14 (FR11): before that a booked
   * appointment did not appear on this calendar at all, so the month showed an afternoon free
   * that was not.
   */
  kind?: 'plan' | 'task' | 'appointment';
  /** The plan's own activity type; null on a task, which has none. */
  actionType?: string | null;
  /** Appointments only - a plan and a task are day-level, so these stay undefined. */
  startTime?: string | null;
  endTime?: string | null;
  rescheduled?: boolean;
  /** This appointment's time intersects another of the same person's, on this day. */
  overlaps?: boolean;
  id?: string;
}

/** The Type filter's three labels. Appointment is its own kind, not an "Activity". */
const kindLabel = (k?: string) => (k === 'task' ? 'Task' : k === 'appointment' ? 'Appointment' : 'Activity');
interface CalData {
  year: number; month: number;
  days: Record<string, DayVisit[]>;
  holidays: string[];
  empHolidays: string[];
  sales: { id: string; name: string }[];
}
type View = 'day' | 'week' | 'biweek' | 'month' | 'timeline';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

// Build month calendar HTML (for per-person PDF)
function buildMonthHTML(d: CalData, title: string, month: string, dow: string[], holLabel: string): string {
  const [y, m] = month.split('-').map(Number);
  const dim = new Date(y, m, 0).getDate();
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const empHol = new Set(d.empHolidays ?? []);
  let cells = '<tr>';
  let col = 0;
  for (let i = 0; i < lead; i++) { cells += '<td style="border:1px solid #ddd"></td>'; col++; }
  for (let day = 1; day <= dim; day++) {
    const ds = `${month}-${String(day).padStart(2, '0')}`;
    const visits = d.days[ds] ?? [];
    const hol = empHol.has(ds);
    const list = visits.slice(0, 8).map((v) => `<div style="font-size:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${v.agencyName}</div>`).join('');
    cells += `<td style="border:1px solid #ddd;vertical-align:top;height:78px;width:14%;padding:2px;background:${hol ? '#fdecea' : '#fff'}"><b>${day}</b> ${visits.length ? `<span style="color:#1565c0">(${visits.length})</span>` : ''} ${hol ? `<span style="color:#c00;font-size:8px">${holLabel}</span>` : ''}${list}</td>`;
    col++;
    if (col % 7 === 0) cells += '</tr><tr>';
  }
  cells += '</tr>';
  const head = dow.map((x) => `<th style="border:1px solid #ddd;background:#f2f2f2;font-size:11px">${x}</th>`).join('');
  return `<div style="font-family:sans-serif"><h3 style="margin:0 0 6px">${title} — ${month}</h3><table style="width:100%;border-collapse:collapse;table-layout:fixed"><tr>${head}</tr>${cells}</table></div>`;
}

const todayStr2 = () => businessToday();

export default function CalendarPage() {
  const [month, setMonth] = usePageState('calendar.month', thisMonth(), { url: 'month' });
  const [empId, setEmpId] = usePageState('calendar.seller', '', { url: 'seller' });
  const [view, setView] = usePageState<View>('calendar.view', 'month');
  const [anchor, setAnchor] = usePageState('calendar.anchor', 0); // index offset (day/week)
  const [tlDate, setTlDate] = usePageState('calendar.tlDate', () => businessToday()); // timeline day
  const [data, setData] = useState<CalData | null>(null);
  const [exporting, setExporting] = useState(false);
  const [rangeMode, setRangeMode] = usePageState('calendar.rangeMode', false);
  const [rangeFrom, setRangeFrom] = usePageState('calendar.rangeFrom', todayStr2());
  const [rangeTo, setRangeTo] = usePageState('calendar.rangeTo', todayStr2());
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filter state
  const [filterDateFrom, setFilterDateFrom] = usePageState('calendar.dateFrom', '');
  const [filterDateTo, setFilterDateTo] = usePageState('calendar.dateTo', '');
  const [filterType, setFilterType] = usePageState<string[]>('calendar.type', []);
  const [filterKeyActivity, setFilterKeyActivity] = usePageState('calendar.keyActivity', '');
  const [filterStatus, setFilterStatus] = usePageState('calendar.status', '');

  /**
   * The filter options come from the data that is actually on the calendar (2026-10-06).
   *
   * They used to be three hardcoded lists: four activity types, four statuses, and twenty-five
   * "key activities". All three filters were rendered, selectable, counted in the badge and shown
   * as chips, and NONE of them filtered anything — three TODOs said the fields were missing. One of
   * those fields (`status`) had been there all along; the other two are now sent.
   *
   * Deriving the options instead of listing them means every option works by construction. It also
   * removed options nothing could ever produce: 'Conversation' and 'Birthday' have no source in
   * this feed, and 21 of the 25 key activities have no counterpart in the data model, which knows
   * four action types. A control offering a choice that returns nothing is the problem being fixed,
   * not a feature to preserve — but if those categories are meant to exist, they need a field to
   * live in, and that is a question for the owner rather than a list in a component.
   */
  const allVisits = useMemo(
    () => Object.values(data?.days ?? {}).flat(),
    [data],
  );
  const activityTypes = useMemo(() => {
    const kinds = new Set(allVisits.map((v) => kindLabel(v.kind)));
    return [...kinds].sort();
  }, [allVisits]);
  const statuses = useMemo(
    () => [...new Set(allVisits.map((v) => v.status).filter(Boolean))].sort(),
    [allVisits],
  );
  const keyActivities = useMemo(
    () => [...new Set(allVisits.map((v) => v.actionType).filter((a): a is string => !!a))].sort(),
    [allVisits],
  );
  const [filterCustomer, setFilterCustomer] = usePageState('calendar.customer', '');
  const [filterOwner, setFilterOwner] = usePageState<string[]>('calendar.owner', []);


  const owners = data?.sales ?? [];
  const [agencySearch, setAgencySearch] = usePageState('calendar.q', '', { url: 'q' });

  const exportCsv = () => {
    if (!data) return;
    const lines = [['Date', 'Agency', 'Employee', 'Status'].join(',')];
    for (const [date, visits] of Object.entries(data.days).sort()) {
      for (const v of visits) {
        lines.push([date, `"${v.agencyName}"`, `"${v.employeeName}"`, v.status].join(','));
      }
    }
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url;
    a.download = `calendar-${rangeMode ? `${rangeFrom}-${rangeTo}` : month}${empId ? `-${data.sales.find((s) => s.id === empId)?.name}` : ''}-${ddmmyy()}.csv`;
    a.click(); URL.revokeObjectURL(url);
  };
  const pdfRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const { t } = useT();
  // field workers with a personal calendar: both sales and closers
  const isSales = ['sales', 'closer'].includes(user?.activeRole ?? user?.role ?? '');
  const DOW = [t('cal.dowSun'), t('cal.dowMon'), t('cal.dowTue'), t('cal.dowWed'), t('cal.dowThu'), t('cal.dowFri'), t('cal.dowSat')];

  // PDF: current view (everyone, or the selected salesperson) - Full width print style
  const exportCurrent = async () => {
    if (!pdfRef.current) return;
    setExporting(true);
    try {
      // Create a temporary container for full-page export
      const container = document.createElement('div');
      container.style.cssText = `
        position: fixed;
        left: -9999px;
        top: 0;
        width: 1400px;
        background: white;
        padding: 20px;
        font-family: Arial, sans-serif;
      `;

      // Add the title
      const title = document.createElement('h2');
      title.textContent = t('cal.title') || 'Site Visit Plans';
      title.style.cssText = 'margin: 0 0 20px 0; font-size: 24px; text-align: center;';
      container.appendChild(title);

      // Clone content and add it to the container
      const clonedContent = pdfRef.current.cloneNode(true) as HTMLElement;
      clonedContent.style.cssText = 'width: 100%; border: 1px solid #ddd; border-radius: 4px;';
      container.appendChild(clonedContent);

      document.body.appendChild(container);
      try {
        const who = empId ? data?.sales.find((s) => s.id === empId)?.name ?? 'seller' : t('cal.everyone');
        await exportElementToPdf(container, `${t('cal.pdfFilename')}-${who}-${month}.pdf`);
      } finally {
        document.body.removeChild(container);
      }
    } catch (e) {
      toast.error(`Couldn't export the PDF. ${errMsg(e)}`);
    } finally { setExporting(false); }
  };

  // PDF: split by everyone (one page per person)
  const exportPerPerson = async () => {
    if (!data) return;
    setExporting(true);
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-9999px;top:0;width:1000px;background:#fff;padding:16px';
    document.body.appendChild(holder);
    try {
      const [yy, mm] = month.split('-').map(Number);
      const pdf = new jsPDF('l', 'mm', 'a4');
      const pw = pdf.internal.pageSize.getWidth();
      let first = true;
      for (const s of data.sales) {
        const r = await api.get('/scheduling/calendar', { params: { year: yy, month: mm, employeeId: s.id } });
        holder.innerHTML = buildMonthHTML(r.data, s.name, month, DOW, t('cal.holiday'));
        const canvas = await html2canvas(holder, { scale: 2, backgroundColor: '#ffffff' });
        const img = canvas.toDataURL('image/jpeg', 0.9);
        const h = (canvas.height * pw) / canvas.width;
        if (!first) pdf.addPage();
        first = false;
        pdf.addImage(img, 'JPEG', 0, 0, pw, h);
      }
      pdf.save(`${t('cal.pdfPerPerson')}-${month}.pdf`);
    } catch (e) {
      toast.error(`Couldn't export the PDF. ${errMsg(e)}`);
    } finally {
      document.body.removeChild(holder);
      setExporting(false);
    }
  };

  const load = useCallback(async () => {
    setData(null); setLoadError(null);
    try {
      if (rangeMode && !isSales) {
        const r = await api.get('/scheduling/calendar-range', { params: { from: rangeFrom, to: rangeTo, employeeId: empId || undefined } });
        setData({ ...r.data, year: new Date(rangeFrom).getUTCFullYear(), month: new Date(rangeFrom).getUTCMonth() + 1 });
      } else {
        const [y, m] = month.split('-').map(Number);
        const url = isSales ? '/scheduling/my-calendar' : '/scheduling/calendar';
        const r = await api.get(url, { params: { year: y, month: m, employeeId: isSales ? undefined : empId || undefined } });
        setData(r.data);
      }
    } catch (e) {
      setLoadError(errMsg(e));
    }
  }, [month, empId, isSales, rangeMode, rangeFrom, rangeTo]);
  useEffect(() => { load(); }, [load]);
  // real-time: refetch when plans/visits change from another device
  useRealtime(['plans', 'visits', 'matrix'], load);
  // not on mount: it would undo the range a page came Back with (useOnChange)
  useOnChange(() => { setAnchor(0); }, [view, month]);

  // Click a day: sales=own day off · manager+selected salesperson=that salesperson's day off · manager+everyone=company holiday
  const onDayClick = async (ds: string) => {
    try {
      if (isSales) {
        await api.post('/scheduling/my-holidays/toggle', { date: ds });
      } else if (empId) {
        await api.post('/scheduling/holidays/toggle', { employeeId: empId, date: ds });
      } else {
        const msg = t('cal.confirmCompanyHol').replace('{{date}}', ds);
        if (!(await confirmAction({ title: 'Change company holiday?', message: msg, confirmLabel: 'Change' }))) return;
        await api.post('/scheduling/company-holidays/toggle', { date: ds });
      }
    } catch (e) {
      toast.error(errMsg(e));
    }
    load();
  };

  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const monthDates = useMemo(
    () => Array.from({ length: daysInMonth }, (_, i) => new Date(Date.UTC(y, m - 1, i + 1))),
    [y, m, daysInMonth],
  );

  // Check if any filters are active
  const hasFilters = filterDateFrom || filterDateTo;

  // Filter data based on all filters
  const filteredData = useMemo(() => {
    if (!data) return null;
    if (!hasFilters) return data;

    const filtered: CalData = {
      ...data,
      days: {},
    };

    for (const [date, visits] of Object.entries(data.days)) {
      const filteredVisits = visits.filter((v) => {
        // Date range filters
        if (filterDateFrom && date < filterDateFrom) return false;
        if (filterDateTo && date > filterDateTo) return false;

        // Type — a planned activity or a task, which the merge on the server knows.
        if (filterType.length > 0) {
          if (!filterType.includes(kindLabel(v.kind))) return false;
        }

        // Key activity — the plan's own action type. A task has none, so a key-activity filter
        // excludes tasks rather than letting them through unfiltered: a filtered list that still
        // shows rows the filter cannot apply to is the thing that made these controls useless.
        if (filterKeyActivity && v.actionType !== filterKeyActivity) return false;

        // Status — this field was always on the row; the TODO saying otherwise had gone stale.
        if (filterStatus && v.status !== filterStatus) return false;

        // Customer filter
        if (filterCustomer && !v.agencyName.toLowerCase().includes(filterCustomer.toLowerCase())) {
          return false;
        }

        // Owner/Employee filter
        if (filterOwner.length > 0 && !filterOwner.includes(v.employeeName)) {
          return false;
        }

        // Agency search filter
        if (agencySearch && !v.agencyName.toLowerCase().includes(agencySearch.toLowerCase())) {
          return false;
        }

        return true;
      });

      if (filteredVisits.length > 0) {
        filtered.days[date] = filteredVisits;
      }
    }

    return filtered;
  }, [data, filterDateFrom, filterDateTo, filterType, filterKeyActivity, filterStatus, filterCustomer, filterOwner, agencySearch, hasFilters]);

  // Calculate result count
  const resultCount = useMemo(() => {
    if (!filteredData) return 0;
    return Object.values(filteredData.days).reduce((sum, visits) => sum + visits.length, 0);
  }, [filteredData]);

  if (loadError && !data) return <LoadError what="the calendar" error={loadError} onRetry={load} />;
  if (!data || !filteredData) return <LinearProgress />;
  const holidaySet = new Set(data.holidays);
  const empHolSet = new Set(data.empHolidays);
  // The same day the Today button jumps to. These were UTC and browser-local respectively, so
  // before 07:00 in Thailand the highlighted day and the button disagreed on the same screen.
  const todayStr = businessToday();
  const winSize = view === 'day' ? 1 : view === 'week' ? 7 : view === 'biweek' ? 14 : daysInMonth;

  const renderDayCard = (d: Date) => {
    const ds = fmt(d);
    const visits = filteredData.days[ds] ?? [];
    const isHoliday = holidaySet.has(ds);
    const isEmpHol = empHolSet.has(ds);
    const isToday = ds === todayStr;
    return (
      <Box key={ds} onClick={() => onDayClick(ds)}
        sx={{
          minHeight: view === 'month' ? 92 : 70, border: 1,
          borderColor: isToday ? 'primary.main' : 'divider', borderRadius: 1, p: 0.6,
          bgcolor: isEmpHol ? 'error.50' : isHoliday ? 'grey.300' : 'background.paper',
          cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 0.3, overflow: 'hidden',
        }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography variant="caption" fontWeight={isToday ? 700 : 500}>
            {view === 'month' ? d.getUTCDate() : `${DOW[d.getUTCDay()]} ${d.getUTCDate()}/${m}`}
          </Typography>
          {visits.length > 0 && <Chip size="small" label={visits.length} color="primary" sx={{ height: 16, fontSize: 10 }} />}
          {isEmpHol && <Chip size="small" label={t('cal.holiday')} color="error" sx={{ height: 16, fontSize: 9 }} />}
          {isHoliday && !isEmpHol && <Chip size="small" label={t('cal.companyHol')} sx={{ height: 16, fontSize: 9, bgcolor: 'grey.500', color: '#fff' }} />}
        </Stack>
        {visits.slice(0, view === 'month' ? 3 : 8).map((v, j) => {
          const sc = statusColor(v.status, 'plan');
          return (
          <Tooltip key={j} title={[
            v.startTime ? `${v.startTime}–${v.endTime ?? ''}` : '',
            v.agencyName,
            empId ? '' : v.employeeName,
            `(${v.status})`,
            v.rescheduled ? '· rescheduled' : '',
            v.overlaps ? '· overlaps another appointment' : '',
          ].filter(Boolean).join(' · ')}>
            <Box sx={{
              fontSize: 9.5, lineHeight: 1.25, px: 0.4, borderRadius: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              bgcolor: sc === 'default' ? 'action.hover' : `${sc}.50`,
              color: sc === 'success' ? 'success.dark' : 'text.secondary',
              border: '1px solid', borderColor: sc === 'default' ? 'divider' : `${sc}.200`,
            }}>
              {v.overlaps ? '⚠ ' : ''}{v.rescheduled ? '↻ ' : ''}{statusIcon(v.status, 'plan')}{' '}
              {v.startTime ? `${v.startTime} ` : ''}{empId ? v.agencyName : `${v.employeeName}: ${v.agencyName}`}
            </Box>
          </Tooltip>
          );
        })}
        {view === 'month' && visits.length > 3 && <Typography variant="caption" color="text.secondary" sx={{ fontSize: 9 }}>+{visits.length - 3}</Typography>}
      </Box>
    );
  };

  // month = 7-column grid, others = window
  let content;
  if (view === 'timeline') {
    content = <TimelineView date={tlDate} setDate={setTlDate} />;
  } else if (view === 'month') {
    const lead = monthDates[0].getUTCDay();
    const cells: (Date | null)[] = [...Array(lead).fill(null), ...monthDates];
    while (cells.length % 7 !== 0) cells.push(null);
    content = (
      <>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5, mb: 0.5 }}>
          {DOW.map((d) => <Typography key={d} variant="caption" fontWeight={700} textAlign="center" color="text.secondary">{d}</Typography>)}
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5 }}>
          {cells.map((d, i) => (d ? renderDayCard(d) : <Box key={i} />))}
        </Box>
      </>
    );
  } else {
    const start = Math.max(0, Math.min(anchor * winSize, daysInMonth - 1));
    const win = monthDates.slice(start, start + winSize);
    const cols = view === 'day' ? 1 : view === 'week' ? 7 : 7;
    content = (
      <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 0.5 }}>
        {win.map((d) => renderDayCard(d))}
      </Box>
    );
  }

  const maxAnchor = Math.max(0, Math.ceil(daysInMonth / winSize) - 1);

  const resetFilters = () => {
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterType([]);
    setFilterKeyActivity('');
    setFilterStatus('');
    setFilterCustomer('');
    setFilterOwner([]);
    setAgencySearch('');
  };

  const hasAnyFilters = filterDateFrom || filterDateTo || filterType.length > 0 || filterKeyActivity || filterStatus || filterCustomer || filterOwner.length > 0 || agencySearch;
  const activeFilterCount = [filterDateFrom, filterDateTo, filterType.length, filterKeyActivity, filterStatus, filterCustomer, filterOwner.length, agencySearch].filter(Boolean).length;

  return (
    <Box>
      {/* Filter Section */}
      <Paper sx={{ p: 2, mb: 2, bgcolor: 'background.default' }}>
        <Stack spacing={2}>
          <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Typography variant="subtitle2" fontWeight={600}>
              {t('c.filters') || 'Filters'}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              {(filterType.length > 0 || filterKeyActivity || filterStatus || filterCustomer || filterOwner.length > 0) && (
                filterType.map(type => <Chip key={type} label={type} onDelete={() => setFilterType(filterType.filter(t => t !== type))} size="small" />)
              )}
              {filterKeyActivity && <Chip label={`Key: ${filterKeyActivity}`} onDelete={() => setFilterKeyActivity('')} size="small" />}
              {filterStatus && <Chip label={`Status: ${filterStatus}`} onDelete={() => setFilterStatus('')} size="small" />}
              {filterCustomer && <Chip label={`Customer: ${filterCustomer}`} onDelete={() => setFilterCustomer('')} size="small" />}
              {filterOwner.length > 0 && <Chip label={`Owner: ${filterOwner.length}`} onDelete={() => setFilterOwner([])} size="small" />}
            {agencySearch && <Chip label={`Agency: ${agencySearch}`} onDelete={() => setAgencySearch('')} size="small" />}
            </Stack>
          </Stack>
          <ResponsiveFilters activeCount={activeFilterCount} onClear={resetFilters}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-end" flexWrap="wrap" useFlexGap>
            {/* Type Filter */}
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>Type</InputLabel>
              <Select
                multiple
                value={filterType}
                onChange={(e) => setFilterType(typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value)}
                input={<OutlinedInput label="Type" />}
                renderValue={(selected) => selected.length === 0 ? 'Select' : `${selected.length} selected`}
              >
                {activityTypes.map(type => (
                  <MenuItem key={type} value={type}>
                    <Checkbox checked={filterType.includes(type)} />
                    <ListItemText primary={type} />
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            {/* Key Activity Filter */}
            <TextField
              select
              size="small"
              label="Key Activity"
              value={filterKeyActivity}
              onChange={(e) => setFilterKeyActivity(e.target.value)}
              sx={{ minWidth: 140 }}
            >
              <MenuItem value="">All</MenuItem>
              {keyActivities.map(ka => <MenuItem key={ka} value={ka}>{ka}</MenuItem>)}
            </TextField>

            {/* Status Filter */}
            <TextField
              select
              size="small"
              label="Status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              sx={{ minWidth: 140 }}
            >
              <MenuItem value="">All</MenuItem>
              {statuses.map(status => <MenuItem key={status} value={status}>{status}</MenuItem>)}
            </TextField>

            {/* Customer Filter */}
            <TextField
              size="small"
              label="Customer"
              placeholder="Search..."
              value={filterCustomer}
              onChange={(e) => setFilterCustomer(e.target.value)}
              sx={{ minWidth: 140 }}
            />

            {/* Agency Search Filter */}
            <TextField
              size="small"
              label="Agency"
              placeholder="Search agency..."
              value={agencySearch}
              onChange={(e) => setAgencySearch(e.target.value)}
              sx={{ minWidth: 160 }}
            />

            {/* Owner Filter */}
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>Owner</InputLabel>
              <Select
                multiple
                value={filterOwner}
                onChange={(e) => setFilterOwner(typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value)}
                input={<OutlinedInput label="Owner" />}
                renderValue={(selected) => selected.length === 0 ? 'Select' : `${selected.length} selected`}
              >
                {owners.map(owner => (
                  <MenuItem key={owner.id} value={owner.id}>
                    <Checkbox checked={filterOwner.includes(owner.id)} />
                    <ListItemText primary={owner.name} />
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            {hasAnyFilters && (
              <Button size="small" variant="outlined" onClick={resetFilters}>
                {t('c.reset') || 'Clear All'}
              </Button>
            )}
            <Box sx={{ flexGrow: 1 }} />
            <Typography variant="caption" color="text.secondary" fontWeight={500}>
              {resultCount} {resultCount === 1 ? 'visit' : 'visits'}
            </Typography>
          </Stack>
          </ResponsiveFilters>
        </Stack>
      </Paper>

      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>{t('cal.title')}</Typography>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <PageHistoryButton />
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
            <ToggleButton value="day">{t('cal.day')}</ToggleButton>
            <ToggleButton value="week">{t('cal.week')}</ToggleButton>
            <ToggleButton value="biweek">{t('cal.biweek')}</ToggleButton>
            <ToggleButton value="month">{t('cal.month')}</ToggleButton>
            <ToggleButton value="timeline">Timeline</ToggleButton>
          </ToggleButtonGroup>
          <TextField select size="small" label={t('c.seller')} value={empId} onChange={(e) => setEmpId(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">{t('cal.allCompanyHol')}</MenuItem>
            {data.sales.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
          {!isSales && (
            <Chip size="small" label={rangeMode ? 'Date Range' : 'Monthly'}
              color={rangeMode ? 'primary' : 'default'} clickable onClick={() => setRangeMode((v) => !v)} />
          )}
          {rangeMode && !isSales ? (
            <>
              <TextField size="small" type="date" label="From" value={rangeFrom}
                onChange={(e) => setRangeFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 155 }} />
              <TextField size="small" type="date" label="To" value={rangeTo}
                onChange={(e) => setRangeTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 155 }} />
            </>
          ) : (
            <TextField type="month" size="small" value={month} onChange={(e) => setMonth(e.target.value)} />
          )}
          <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv}>
            CSV
          </Button>
          <Button size="small" variant="outlined" startIcon={<PictureAsPdfIcon />} disabled={exporting} onClick={exportCurrent}>
            PDF
          </Button>
          {!isSales && (
            <Button size="small" variant="outlined" color="secondary" startIcon={<PictureAsPdfIcon />} disabled={exporting} onClick={exportPerPerson}>
              {t('cal.pdfAll')}
            </Button>
          )}
          </ExportOnly>
          <ExportPdfButton tableId="calendar-table" filename="calendar" title="Calendar" size="small" />
        </Stack>
      </Stack>

      {view !== 'month' && (
        <Stack direction="row" alignItems="center" justifyContent="center" spacing={1} mb={1}>
          <IconButton size="small" aria-label="Previous range" disabled={anchor <= 0} onClick={() => setAnchor((a) => a - 1)}><ChevronLeftIcon /></IconButton>
          <Typography variant="body2">{t('cal.range')} {anchor + 1}/{maxAnchor + 1}</Typography>
          <IconButton size="small" aria-label="Next range" disabled={anchor >= maxAnchor} onClick={() => setAnchor((a) => a + 1)}><ChevronRightIcon /></IconButton>
        </Stack>
      )}

      <Paper id="calendar-table" sx={{ p: 1.5 }} ref={pdfRef}>{content}</Paper>

      <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
        {t('cal.hintMain')}
        {isSales ? t('cal.hintSalesClick') : empId ? t('cal.hintMgrSellerClick') : t('cal.hintMgrAllClick')}
      </Typography>
    </Box>
  );
}

// ─────────── Timeline view: time axis 08:00–20:00 (timed Appointments + all-day Site Visits) ───────────
interface TlEvent { id: string; title: string; startTime?: string; endTime?: string; status: string; color: string; meetingRoom?: string; saleId?: string; saleName?: string; sourceType?: string }
// `saleId` is a User id on every kind of event /appointments/calendar returns (the server maps a
// visit plan's and a task's employee to `employee.userId`).
function TimelineView({ date, setDate }: { date: string; setDate: (d: string) => void }) {
  const [events, setEvents] = useState<TlEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    setLoading(true); setError(null);
    api.get<TlEvent[]>('/appointments/calendar', { params: { from: date, to: date } })
      .then((r) => setEvents(Array.isArray(r.data) ? r.data : []))
      .catch((e) => { setEvents([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [date, reload]);
  const shiftDay = (n: number) => setDate(shiftYmd(date, n));
  const timed = events.filter((e) => e.startTime).sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
  const allDay = events.filter((e) => !e.startTime);
  const HOURS = Array.from({ length: 14 }, (_, i) => i + 7); // 07:00–20:00
  const label = formatDate(date + 'T00:00:00', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={1.5} flexWrap="wrap" useFlexGap>
        <Tooltip title="Previous day"><IconButton size="small" aria-label="Previous day" onClick={() => shiftDay(-1)}><ChevronLeftIcon /></IconButton></Tooltip>
        <TextField size="small" type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Tooltip title="Next day"><IconButton size="small" aria-label="Next day" onClick={() => shiftDay(1)}><ChevronRightIcon /></IconButton></Tooltip>
        <Button size="small" onClick={() => setDate(businessToday())}>Today</Button>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        {loading && <CircularProgress size={16} />}
      </Stack>

      {error && <LoadError what="appointments for this day" error={error} onRetry={() => setReload((n) => n + 1)} />}

      {allDay.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1, mb: 1.5, borderRadius: 2 }}>
          {/* Said "Site Visit" when visit plans were the only timeless source. Tasks already landed
              here too, and next plans join them, so it now says what the row actually is. */}
          <Typography variant="caption" fontWeight={700} color="text.secondary">All day ({allDay.length})</Typography>
          <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap mt={0.5}>
            {allDay.map((e) => <Chip key={e.id} size="small" label={<>{e.title}{e.saleName && <> · <StaffName name={e.saleName} userId={e.saleId} inline variant="inherit" size={16} /></>}</>} sx={{ bgcolor: (e.color || '#999') + '22', color: e.color, fontWeight: 600 }} />)}
          </Stack>
        </Paper>
      )}

      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
        {HOURS.map((h) => {
          const hh = String(h).padStart(2, '0');
          const inHour = timed.filter((e) => String(e.startTime).slice(0, 2) === hh);
          return (
            <Box key={h} sx={{ display: 'grid', gridTemplateColumns: '58px 1fr', borderTop: '1px solid', borderColor: 'divider', minHeight: 46 }}>
              <Box sx={{ p: 0.5, textAlign: 'right', pr: 1, color: 'text.secondary', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{hh}:00</Box>
              <Box sx={{ p: 0.5, display: 'flex', flexDirection: 'column', gap: 0.5, borderLeft: '1px solid', borderColor: 'divider' }}>
                {inHour.map((e) => (
                  <Box key={e.id} sx={{ borderLeft: `3px solid ${e.color || '#999'}`, bgcolor: (e.color || '#999') + '14', px: 1, py: 0.5, borderRadius: 1 }}>
                    <Typography variant="caption" fontWeight={700}>{e.startTime}{e.endTime ? '–' + e.endTime : ''} · {e.title}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {e.meetingRoom && <>{e.meetingRoom} · </>}
                      {e.saleName && <><StaffName name={e.saleName} userId={e.saleId} inline variant="caption" size={16} />{e.status ? ' · ' : ''}</>}
                      {e.status}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          );
        })}
      </Paper>
      {timed.length === 0 && allDay.length === 0 && !loading && !error && <EmptyState title="No appointments or tasks on this day" message="Pick another day, or add an appointment from the Appointments page." />}
    </Box>
  );
}
