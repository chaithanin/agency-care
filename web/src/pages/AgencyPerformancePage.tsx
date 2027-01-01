import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Button, Alert, ToggleButton, ToggleButtonGroup, Autocomplete, TextField,
  Dialog, DialogTitle, DialogContent, DialogActions, Chip, CircularProgress, Link as MuiLink,
  IconButton, Tooltip, Checkbox,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import RecordActions from '../components/RecordActions';
import AddTaskDialog from '../components/AddTaskDialog';
import SearchField from '../components/SearchField';
import { formatDate } from '../utils/format';
import { TableSkeletonBlock } from '../components/Skeletons';
import LoadError from '../components/LoadError';
import EmptyState from '../components/EmptyState';
import { businessToday } from '../utils/today';
import AgencyBulkActions from '../components/agency/AgencyBulkActions';
import { inListOrder, mayActOnAgencies } from '../utils/agencyBulk';
import type { BulkAgency } from '../components/agency/BulkPlansDialog';
import { useRowSelection } from '../hooks/useRowSelection';
import { useAuth } from '../auth/AuthContext';
import { usePageState } from '../hooks/usePageState';
import PerformanceBySeller from '../components/agency/PerformanceBySeller';
import StaffName, { StaffNames, type StaffRef } from '../components/StaffName';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Agency Performance — the customers each agency brought, per year.
 *
 * Customers, not deals, since 2026-12-26: the owner found the numbers per year wrong, because a cell
 * counted every deal (cancelled ones too) in a list called "brought customers". A cell is now the
 * customers the agency brought, each once, in the year it first brought them, as the agency's
 * Customers Brought tab counts them; sold is a deal at Booking or a later stage.
 *
 * Built to the sheet the owner already keeps (2026-11-09): agency down the side, years across the
 * top, a Grand Total column and a Grand Total row.
 *
 * The server decides every number and the definition behind them — see
 * `api/src/agency/agency-performance.rules.ts`. This page does no counting of its own, on purpose:
 * a total summed in the browser from rows the server capped or scoped would disagree with the
 * server's own total and nobody could tell which was right.
 */

interface Agency {
  agencyId: string | null;
  name: string;
  byYear: Record<string, number>;
  total: number;
  /** The customers counted who booked - a deal at Booking or later - their deals and the units on them. */
  sold?: { customers?: number; deals: number; units: number };
  /** Who looks after the agency — its active assignments. */
  sellers?: string[];
  /** The same sellers with their EMPLOYEE ids, for the task dialog's assignee (owner, 2026-11-30). */
  sellerEmployees?: { id: string; name: string }[];
}

/** An agency's sellers with their faces: by employee id when the row has them, else by name. */
function agencySellers(a: Pick<Agency, 'sellers' | 'sellerEmployees'>): StaffRef[] {
  return a.sellerEmployees?.length ? a.sellerEmployees.map((e) => ({ name: e.name, employeeId: e.id })) : (a.sellers ?? []).map((name) => ({ name }));
}

type Source = 'lead' | 'office_visit' | 'appointment' | 'deal';
/** The Customers Brought tab's words for where a customer came in. */
const SOURCE_LABEL: Record<Source, string> = {
  lead: 'Lead', office_visit: 'Office visit', appointment: 'Appointment', deal: 'Deal',
};

/** One customer behind a row (`GET /agencies/performance/customers`). */
interface PerfCustomer {
  key: string; name: string; phone: string | null; leadId: string | null;
  firstBroughtAt: string | null; byProxy: boolean; sources: Source[];
  officeVisits: number; appointments: number; deals: number;
  furthestStage: { key: string; label: string; won: boolean; lost: boolean } | null;
  sold: { deals: number; units: number }; sellers: string[]; projects: string[];
}

interface Performance {
  years: number[];
  availableYears: number[];
  agencies: Agency[];
  grandTotal: { byYear: Record<string, number>; total: number };
  undated: number;
  /** Customers placed by a deal's Venio expected close date, because the import recorded no deal date. */
  byProxyDate: number;
  /** Customers first brought after today, so in no year column — a performance report covers what has happened. */
  future: number;
  definition: string;
  projects?: string[];
  soldTotal?: { customers?: number; deals: number; units: number };
  /** `'none'` when the list is the agencies that brought customers and sold nothing (2026-12-03). */
  soldFilter?: 'none' | null;
  /** The salesperson the figures count (picked, or a search that is one person's name), 2026-12-05. */
  seller?: { employeeId: string; name: string } | null;
  /** Their customers as the seller, the closer or either, as the server applied it (2026-12-15, #41). */
  sellerRole?: SellerRole;
  /** The text search as applied - empty when the typed words were a salesperson's name. */
  q?: string | null;
  /** Under that filter: agencies left out because their only customer who booked has no date or a future one. */
  soldUncountedLeftOut?: number;
  /** Agencies listed, from the server. */
  agencyCount?: number;
}

/**
 * Whose customers a picked person's figures are (owner, 2026-12-15, #41: a seller who closes for others
 * read "No deals"). Seller is the default and what the page always counted; Both counts a customer once
 * even when the person sells to them and closes for them (api/src/agency/performance-customers.rules.ts
 * customerPasses).
 */
type SellerRole = 'seller' | 'closer' | 'both';
const SELLER_ROLES: { key: SellerRole; label: string }[] = [
  { key: 'seller', label: 'Seller' },
  { key: 'closer', label: 'Closer' },
  { key: 'both', label: 'Both' },
];
/** What the figures are, in words, for the line under the filters. */
const roleText = (name: string, role: SellerRole) => (role === 'closer' ? `Customers ${name} closes for (as the closer)`
  : role === 'both' ? `Customers of ${name} as the seller or the closer (each customer once)`
  : `Customers of ${name} as the seller (not as closer)`);

/** A blank cell, not a zero. A 0 reads as "we checked and there were none". */
const cell = (n?: number) => (n ? n.toLocaleString('en-US') : '');

export default function AgencyPerformancePage() {
  const [data, setData] = useState<Performance | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Empty means every year — the same convention the endpoint uses, so neither side translates. */
  const [picked, setPicked] = usePageState<number[]>('perf.years', []);
  /**
   * The full list of years, kept across reloads.
   *
   * The response carries `availableYears`, but holding only the latest response would make the
   * picker flicker to a skeleton on every change and, worse, a selection that returns no rows
   * would leave nothing to click to get back out of it.
   * Kept for Back as well: they are only taken from an unsearched answer, and a page that comes
   * Back with a search would otherwise have no years to pick (refreshed by the next such answer).
   */
  const [allYears, setAllYears] = usePageState<number[]>('perf.allYears', []);
  /** `?project=` (owner, 2026-11-26: "search by project, see per project how many units they sold"). */
  const [project, setProject] = usePageState<string | null>('perf.project', null);
  const [allProjects, setAllProjects] = useState<string[]>([]);
  /**
   * The row whose customers are open in the dialog: a step of the history (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been"), so Back
   * closes it and Back from a customer or agency opened out of it finds it open. The row is small.
   */
  const [opened, setOpened] = usePageState<Agency | null>('perf.opened', null, { step: true });
  /** The row a task is being raised on (owner, 2026-11-30: "assign a task ... to contact this agency"). */
  const [taskFor, setTaskFor] = useState<Agency | null>(null);
  /**
   * The search box (owner, 2026-11-30: "search by agency name or key words name or unit number").
   *
   * Sent to the server as `?q=`, not applied to the rows here: the report is counted in the
   * database, and the Grand Total row must be the total of the rows on screen. A filter in the
   * browser would hide rows and leave the server's unfiltered total above them.
   * `typed` is what is in the box; `q` follows it after a pause, so a word is one request, not one
   * per keystroke.
   */
  const [typed, setTyped] = usePageState('perf.typed', '');
  const [q, setQ] = usePageState('perf.q', '');
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);
  /**
   * "Brought customers, not sold" (requested 2026-12-03): only the agencies that brought customers in
   * this selection and none of whom booked - no deal at Booking or later (2026-12-26). Sent as
   * `?sold=none` and decided by the server, for the same reason as the search - the Grand Total row
   * must be the total of the rows listed.
   */
  const [onlyUnsold, setOnlyUnsold] = usePageState('perf.unsold', false);
  /**
   * One salesperson's figures, matched by id on the server (owner, 2026-12-05: "when we search by
   * seller the report figure shows wrong data"). Counts the customers they SELL to - not the ones they
   * close for someone else, and not every customer of the agencies they look after.
   */
  // kept as an object with an empty id for "nobody": a remembered object cannot stand in for a null default
  const [pickedSeller, setPickedSeller] = usePageState<{ id: string; name: string }>('perf.seller', { id: '', name: '' });
  const seller = pickedSeller.id ? pickedSeller : null;
  const setSeller = (s: { id: string; name: string } | null) => setPickedSeller(s ?? { id: '', name: '' });
  const [sellerRole, setSellerRole] = usePageState<SellerRole>('perf.role', 'seller');
  // the same report one row per seller (owner, 2026-12-15, #30); a seller's name comes back here filtered to them
  const [by, setBy] = usePageState<'agency' | 'seller'>('perf.by', 'agency');
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { api.get('/employees/options').then((r) => setStaff(r.data ?? [])).catch(() => {}); }, []);
  /** Only the newest request may write: an answer for "ann" landing after "anna" must not win. */
  const seq = useRef(0);

  const load = useCallback((years: number[], proj: string | null, search: string, unsold = false, sellerId = '', role: SellerRole = 'seller') => {
    const mine = ++seq.current;
    setData(null);
    setError(null);
    const params: Record<string, string> = {};
    if (years.length) params.years = years.join(',');
    if (proj) params.project = proj;
    if (search) params.q = search;
    if (unsold) params.sold = 'none';
    if (sellerId) params.sellerId = sellerId;
    // also for a name typed in the search, which the server reads as that person
    if (role !== 'seller') params.sellerRole = role;
    api.get<Performance>('/agencies/performance', { params })
      .then((r) => {
        if (mine !== seq.current) return;
        setData(r.data);
        // The year chips are kept from an UNSEARCHED answer: a search narrows the years it
        // returns, and the chips would otherwise shrink and grow with every word typed.
        // (`availableYears` is computed before the sold filter, so that filter cannot shrink them.)
        if (r.data.availableYears?.length && !search && !sellerId) setAllYears(r.data.availableYears);
        // Kept across reloads like the years: a filtered response still lists every project, but
        // holding only the latest would blank the picker while it loads.
        if (r.data.projects?.length) setAllProjects(r.data.projects);
      })
      .catch((e) => { if (mine === seq.current) setError(errMsg(e)); });
  }, []);

  useEffect(() => { load(picked, project, q, onlyUnsold, seller?.id ?? '', sellerRole); }, [load, picked, project, q, onlyUnsold, seller, sellerRole]);
  /** Who the figures are for, as the server applied it - a typed name counts as picking them. */
  const sellerShown = data?.seller ?? null;

  /**
   * The running number of each row - 1, 2, 3 ... (requested 2026-12-03: "running number ... so we
   * can see total how many agency"). Every row is an agency (a customer is always one agency's), so
   * the last number is the agency count. Numbered in the order the server sent, which is the order on
   * screen.
   */
  const rowNo = useMemo(() => {
    const m = new Map<Agency, number>();
    let n = 0;
    for (const a of data?.agencies ?? []) if (a.agencyId) m.set(a, ++n);
    return m;
  }, [data]);
  const agencyCount = data?.agencyCount ?? rowNo.size;

  /**
   * Tick agencies to plan visits / calls / texts for them, as on All Agencies (owner, 15 Dec #8).
   * Only rows that are an agency (not "No agency recorded"). Ticks survive a change of filters: an
   * agency ticked before stays in the selection, named as it was last seen.
   */
  const { user } = useAuth();
  const canAct = mayActOnAgencies(user);
  const shownAgencies = useMemo<BulkAgency[]>(
    () => (data?.agencies ?? []).flatMap((a) => (a.agencyId ? [{ id: a.agencyId, name: a.name }] : [])),
    [data],
  );
  const [seenAgencies, setSeenAgencies] = useState<Map<string, BulkAgency>>(new Map());
  useEffect(() => {
    if (shownAgencies.length) setSeenAgencies((prev) => new Map([...prev, ...shownAgencies.map((a) => [a.id, a] as const)]));
  }, [shownAgencies]);
  const shownIds = useMemo(() => shownAgencies.map((a) => a.id), [shownAgencies]);
  const sel = useRowSelection(shownIds);
  const selectedAgencies = useMemo(() => inListOrder(shownAgencies, [...seenAgencies.values()], sel.selected), [shownAgencies, seenAgencies, sel.selected]);

  const exportCsv = () => {
    if (!data) return;
    const head = ['No.', 'Agency Name', 'Seller', ...data.years.map(String), 'Grand Total', 'Sold units'];
    const body = data.agencies.map((a) => [
      rowNo.get(a) ?? '', a.name, (a.sellers ?? []).join(' / '), ...data.years.map((y) => a.byYear[y] ?? ''), a.total, a.sold?.units ?? 0,
    ]);
    const total = ['', `Grand Total (${agencyCount} agencies)`, '', ...data.years.map((y) => data.grandTotal.byYear[y] ?? ''), data.grandTotal.total, data.soldTotal?.units ?? 0];
    // Quoted: agency names contain commas ("Siam Luxury Group Co., Ltd.").
    const csv = [head, total, ...body]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    // businessToday(), not toISOString().slice(0,10) — the second is UTC, so an export taken in
    // Bangkok before 07:00 would be filed under yesterday. `business-today.spec.ts` caught this.
    a.download = `agency-performance${onlyUnsold ? '-not-sold' : ''}${project ? `-${project.replace(/[^\w-]+/g, '_')}` : ''}-${businessToday()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
        {/* Just the name (owner, 2026-11-09). It used to carry the span of the years on show,
            which repeated what the picker directly below already says and rewrote itself on every
            click — a heading that moves is a heading people stop reading. */}
        <Typography variant="subtitle1" fontWeight={700}>
          Agency Performance
        </Typography>
        <ToggleButtonGroup exclusive size="small" value={by} aria-label="One row per"
          onChange={(_, v) => v && setBy(v)} sx={{ ml: 1, '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 1.5 } }}>
          <ToggleButton value="agency">By agency</ToggleButton>
          <ToggleButton value="seller">By seller</ToggleButton>
        </ToggleButtonGroup>
        <Box flex={1} />
        {by === 'agency' && (
          <ExportOnly>
          <Button size="small" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!data?.agencies.length}>
            Export CSV
          </Button>
          </ExportOnly>
        )}
      </Stack>

      {/* The definition travels with the figure — the same rule sold-unit counts follow. Without
          it, "80" is a number somebody will act on without knowing whether it counts closed deals. */}
      {/* The server owns the wording as well as the numbers, so there is no second copy here to
          drift from it. While it loads there is simply no definition yet, which is honest. */}
      {data && (
        <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
          {data.definition}
        </Typography>
      )}

      {/*
        The picker renders OUTSIDE the loading and empty branches, deliberately.

        Put it inside and a selection that returns no rows replaces itself with an empty state,
        leaving nothing on screen to click to get back out of it — the reader would have to reload
        the page. It also stops the whole control flickering to a skeleton on every change.

        Nothing selected means every year, which is the same convention the endpoint uses, so
        neither side has to translate the other's idea of "all".
      */}
      {/* The search box sits beside the project picker and, like it, outside the empty branch: a
          search that matches nothing must leave the box on screen to change it. */}
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={1.5}>
        {allProjects.length > 0 && (
          <>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>PROJECT</Typography>
            <Autocomplete size="small" sx={{ minWidth: 240 }} options={allProjects} value={project}
              onChange={(_, v) => setProject(v)}
              renderInput={(p) => <TextField {...p} placeholder="All projects" />} />
          </>
        )}
        <Autocomplete size="small" sx={{ minWidth: 200 }} options={staff} value={seller}
          onChange={(_, v) => setSeller(v)}
          getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
          renderInput={(p) => <TextField {...p} label="Seller" placeholder="All sellers" />} />
        <SearchField value={typed} onChange={setTyped} width={300}
          placeholder="Search agency, seller, customer or unit" />
        {/* the picked person's (or the typed name's) deals as the seller (as always), the closer, or either */}
        <ToggleButtonGroup size="small" exclusive value={sellerRole} aria-label="Count the person's deals as"
          onChange={(_, v: SellerRole | null) => { if (v) setSellerRole(v); }}
          disabled={!seller && !sellerShown}>
          {SELLER_ROLES.map((r) => (
            <ToggleButton key={r.key} value={r.key} sx={{ textTransform: 'none', px: 1.5 }}>{r.label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
        {(project || data?.q || sellerShown) && (
          <Typography variant="caption" color="text.secondary">
            {[
              project ? `Customers for ${project} and the units sold in it only` : '',
              sellerShown ? roleText(sellerShown.name, data?.sellerRole ?? sellerRole) : '',
              data?.q ? `Customers matching “${data.q}” only` : '',
            ].filter(Boolean).join(' · ')}{' — the totals count these'}
          </Typography>
        )}
      </Stack>

      {/* The years, and beside them the "not sold" filter (2026-12-03). The filter is outside the
          years condition so it is there even when the data holds a single year. */}
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={2}>
        {allYears.length > 1 && (
          <>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>YEARS</Typography>
            <ToggleButtonGroup
              size="small"
              value={picked}
              onChange={(_, v: number[]) => setPicked(v)}
              aria-label="Years to show"
              sx={{ flexWrap: 'wrap', gap: 0.5, '& .MuiToggleButton-root': { border: '1px solid', borderColor: 'divider', borderRadius: '999px !important', px: 1.75, py: 0.3, textTransform: 'none' } }}
            >
              {allYears.map((y) => (
                <ToggleButton key={y} value={y} aria-label={`Show ${y}`}>{y}</ToggleButton>
              ))}
            </ToggleButtonGroup>
            <Button size="small" onClick={() => setPicked([])} disabled={!picked.length}>All years</Button>
          </>
        )}
        <Tooltip title="Only the agencies that brought us customers in this selection, none of whom has a deal at Booking or a later stage">
          <Button size="small" color="warning" aria-pressed={onlyUnsold}
            variant={onlyUnsold ? 'contained' : 'outlined'}
            onClick={() => setOnlyUnsold((v) => !v)}
            sx={{ textTransform: 'none', borderRadius: 999, fontWeight: 700 }}>
            Agency brought customers, not sold
          </Button>
        </Tooltip>
        {(picked.length > 0 || onlyUnsold) && (
          <Typography variant="caption" color="text.secondary">
            {[
              picked.length > 0 ? `Totals below cover ${picked.length === 1 ? 'this year' : 'these years'} only` : '',
              onlyUnsold ? 'Only agencies none of whose customers here has booked' : '',
            ].filter(Boolean).join(' · ')}
          </Typography>
        )}
      </Stack>

      {by === 'seller' ? <PerformanceBySeller years={picked} project={project} onPick={(s) => { setSeller(s); setBy('agency'); }} />
        : error ? <LoadError what="the agency performance figures" error={error} onRetry={() => load(picked, project, q, onlyUnsold, seller?.id ?? '', sellerRole)} />
        : !data ? <TableSkeletonBlock rows={10} />
        : !data.agencies.length && onlyUnsold && !q ? (
          <EmptyState
            title="Every agency in this selection has sold"
            message={`No agency brought customers ${picked.length ? 'in these years ' : ''}${project ? `for ${project} ` : ''}without a sale.`}
          >
            <Button size="small" onClick={() => setOnlyUnsold(false)}>Show all agencies</Button>
          </EmptyState>
        ) : !data.agencies.length && q ? (
          <EmptyState
            title="No agency matches"
            message={`Nothing matches “${q}” by agency name or code, customer, unit, booking number or project${picked.length || project ? ' in this selection' : ''}.`}
          >
            <Button size="small" onClick={() => setTyped('')}>Clear search</Button>
          </EmptyState>
        ) : !data.agencies.length ? (
          <EmptyState
            title={picked.length || project ? 'No customers for this selection' : 'No customers to report yet'}
            message={picked.length || project
              ? 'Pick another year or project, or clear the filters.'
              : 'Figures appear once agencies bring us customers.'}
          />
        ) : (
        <>

      {/* Said out loud rather than left out of the total. These customers exist; this report cannot
          place them in a year, and a reader who is not told will take the Grand Total for the lot. */}
      {/* A proxy the reader has to know about. Their only date is a deal that came in from Venio, which
          did not record the day the deal was made, so they are placed by the day it was expected to
          close. Close enough to be useful, not the same thing, and silence here would make it look
          like a measured fact. */}
      {data.byProxyDate > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <b>{data.byProxyDate.toLocaleString('en-US')} customer(s) are placed by a deal's expected close
          date</b>, not by the day they came — their only date is a deal the Venio import kept no deal
          date for. Their year is close but not exact.
        </Alert>
      )}

      {/* A future year is not a performance figure. Before this, one deal expected to close in
          2027 drew a 2027 column on a report read in 2026 — a column for a year that has not
          happened, which reads as a data fault rather than as one open deal. */}
      {data.future > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{data.future.toLocaleString('en-US')} customer(s) are dated after today</b> — usually an
          imported deal still open, carrying the date it is expected to close. This report covers work
          already done, so they are in no year column.
        </Alert>
      )}

      {data.undated > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{data.undated.toLocaleString('en-US')} customer(s) carry no date at all</b> — imported
          without the day they registered or the deal was made — so they sit in no year column and are
          not in any total below.
        </Alert>
      )}

      {/* Under the "not sold" filter: agencies whose only customer who booked is one this report
          cannot place in a year. Their Sold cell would be blank, but they HAVE sold, so they are not
          listed - and the reader is told how many, rather than left to wonder where they went. */}
      {onlyUnsold && (data.soldUncountedLeftOut ?? 0) > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <b>{data.soldUncountedLeftOut!.toLocaleString('en-US')} agency(ies) are not listed</b> although
          their sold column would be blank: each has a customer who booked but carries no date or a date
          after today, so it has sold even if no year column shows it.
        </Alert>
      )}

      <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 640 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            {/* bgcolor set explicitly: the glass theme makes head cells transparent, which lets
                rows scroll visibly underneath a sticky header. */}
            <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
              <TableCell align="right" sx={{ width: 56 }}>No.</TableCell>
              {canAct && (
                <TableCell padding="checkbox">
                  <Checkbox size="small" checked={sel.allSelected} indeterminate={sel.someSelected} onChange={sel.toggleAll}
                    disabled={!shownIds.length} inputProps={{ 'aria-label': 'Select every agency shown' }} />
                </TableCell>
              )}
              <TableCell>Agency Name</TableCell>
              <TableCell>Seller</TableCell>
              {data.years.map((y) => <TableCell key={y} align="right">{y}</TableCell>)}
              <TableCell align="right">Grand Total</TableCell>
              <TableCell align="right">Sold units</TableCell>
              <TableCell padding="checkbox" aria-label="Actions" />
            </TableRow>
            <TableRow sx={{ '& th': { fontWeight: 800, bgcolor: 'background.paper', top: 37 } }}>
              <TableCell component="th" />
              {canAct && <TableCell component="th" padding="checkbox" />}
              <TableCell component="th">
                Grand Total
                <Typography component="span" variant="body2" color="text.secondary" fontWeight={700} sx={{ ml: 1 }}>
                  ({agencyCount.toLocaleString('en-US')} {agencyCount === 1 ? 'agency' : 'agencies'})
                </Typography>
              </TableCell>
              <TableCell component="th" />
              {data.years.map((y) => (
                <TableCell component="th" key={y} align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {cell(data.grandTotal.byYear[y])}
                </TableCell>
              ))}
              <TableCell component="th" align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {data.grandTotal.total.toLocaleString('en-US')}
              </TableCell>
              <TableCell component="th" align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: 'success.main' }}>
                {cell(data.soldTotal?.units)}
              </TableCell>
              <TableCell component="th" padding="checkbox" />
            </TableRow>
          </TableHead>
          <TableBody>
            {data.agencies.map((a) => (
              <TableRow key={a.agencyId ?? a.name} hover onClick={() => setOpened(a)} sx={{ cursor: 'pointer' }}
                selected={!!a.agencyId && sel.has(a.agencyId)} title="Open the customers behind this row">
                <TableCell align="right" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                  {rowNo.get(a) ?? ''}
                </TableCell>
                {canAct && (
                  <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                    {a.agencyId && (
                      <Checkbox size="small" checked={sel.has(a.agencyId)} onChange={() => sel.toggle(a.agencyId as string)}
                        inputProps={{ 'aria-label': `Select ${a.name}` }} />
                    )}
                  </TableCell>
                )}
                {/* The name opens the agency's profile (owner, 2026-11-30); the rest of the row
                    still opens the customers behind it. stopPropagation keeps one click one action. */}
                <TableCell>
                  {a.agencyId ? (
                    <MuiLink component={RouterLink} to={`/agencies/${a.agencyId}`} underline="hover"
                      onClick={(e: React.MouseEvent) => e.stopPropagation()} title="Open the agency profile">
                      {a.name}
                    </MuiLink>
                  ) : a.name}
                </TableCell>
                <TableCell sx={{ color: a.sellers?.length || sellerShown ? 'text.primary' : 'text.disabled', whiteSpace: 'nowrap' }}>
                  {/* Under a seller filter the figures are that person's customers, so the column says so;
                      the agency's own assigned seller follows, smaller, when it is someone else. */}
                  {sellerShown ? (
                    <>
                      <StaffName inline name={sellerShown.name} employeeId={sellerShown.employeeId} />
                      {a.sellers?.length && !a.sellers.includes(sellerShown.name) ? (
                        <Typography component="span" variant="caption" color="text.secondary"> · agency:{' '}
                          {agencySellers(a).map((p, i) => (
                            <span key={`${p.employeeId ?? p.name}-${i}`}>{i ? ', ' : ''}<StaffName inline variant="caption" size={16} name={p.name} employeeId={p.employeeId} /></span>
                          ))}
                        </Typography>
                      ) : null}
                    </>
                  ) : a.sellers?.length ? <StaffNames people={agencySellers(a)} /> : a.agencyId ? 'Unassigned' : ''}
                </TableCell>
                {data.years.map((y) => (
                  <TableCell key={y} align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {cell(a.byYear[y])}
                  </TableCell>
                ))}
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {a.total.toLocaleString('en-US')}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: 'success.main' }}>
                  {cell(a.sold?.units)}
                </TableCell>
                <TableCell padding="checkbox">
                  {a.agencyId && (
                    <Tooltip title="Assign a task to contact this agency">
                      <IconButton size="small" aria-label={`Assign a task to contact ${a.name}`}
                        onClick={(e) => { e.stopPropagation(); setTaskFor(a); }}>
                        <AddTaskRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
        </>
      )}
      {/* the ticked agencies: Create Visit Plans; Assign seller for managers (AgencyBulkActions) */}
      {canAct && <AgencyBulkActions selected={selectedAgencies} onClear={sel.clear} onRemove={sel.toggle} />}
      {opened && (
        <PerformanceCustomersDialog agency={opened} years={picked} project={project} sellerRole={sellerRole} q={q} sellerId={seller?.id ?? ''} onClose={() => setOpened(null)} />
      )}
      {/* The agency profile's own Add task dialog and route (POST /tasks with the agencyId), not a
          second task system: the task shows on the agency's Tasks tab and timeline like any other.
          The seller who looks after the agency is pre-selected; anyone else can be picked. */}
      {taskFor?.agencyId && (
        <AddTaskDialog open onClose={() => setTaskFor(null)}
          agencyId={taskFor.agencyId} originLabel={taskFor.name}
          defaultTitle={`Contact ${taskFor.name}`}
          defaultAssignedToId={taskFor.sellerEmployees?.[0]?.id} />
      )}
    </Box>
  );
}


/**
 * The customers behind one row (owner, 2026-11-26: "when we click we can see the units they sold for
 * us, and the data we have"; customers since 2026-12-26). Same years, project, search and seller as the
 * row, from the server, so the list adds up to the number clicked. A customer opens on their lead,
 * where they are worked on; one with no lead (a deal or a visit only) has no page of their own.
 */
function PerformanceCustomersDialog({ agency, years, project, q, sellerId, sellerRole, onClose }: {
  agency: Agency; years: number[]; project: string | null; q: string; sellerId: string; sellerRole: SellerRole; onClose: () => void;
}) {
  const [rows, setRows] = useState<PerfCustomer[] | null>(null);
  const [sold, setSold] = useState<{ customers: number; deals: number; units: number } | null>(null);
  const [left, setLeft] = useState({ undated: 0, future: 0 });
  const [capped, setCapped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlySold, setOnlySold] = useState(false);

  useEffect(() => {
    const params: Record<string, string> = { agencyId: agency.agencyId ?? '' };
    if (years.length) params.years = years.join(',');
    if (project) params.project = project;
    // The row's search as well, or the list would not add up to the number that was clicked.
    if (q) params.q = q;
    if (sellerId) params.sellerId = sellerId;
    if (sellerRole !== 'seller') params.sellerRole = sellerRole;
    api.get<{ customers: PerfCustomer[]; sold: { customers: number; deals: number; units: number }; capped: boolean; undated: number; future: number }>(
      '/agencies/performance/customers', { params },
    )
      .then((r) => {
        setRows(r.data.customers ?? []);
        setSold(r.data.sold);
        setCapped(!!r.data.capped);
        setLeft({ undated: r.data.undated ?? 0, future: r.data.future ?? 0 });
      })
      .catch((e) => setError(errMsg(e)));
  }, [agency.agencyId, years, project, q, sellerId, sellerRole]);

  const shown = (rows ?? []).filter((c) => !onlySold || c.sold.deals > 0);
  const notInList = left.undated + left.future;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle sx={{ pb: 0.5 }}>
        {agency.agencyId
          ? <MuiLink component={RouterLink} to={`/agencies/${agency.agencyId}`} underline="hover">{agency.name}</MuiLink>
          : agency.name}
        <Typography variant="caption" color="text.secondary" display="block">
          {[years.length ? years.join(', ') : 'All years', project ?? 'All projects', q ? `Matching “${q}”` : ''].filter(Boolean).join(' · ')}
          {agency.sellers?.length ? (
            <> · Seller:{' '}
              {agencySellers(agency).map((p, i) => (
                <span key={`${p.employeeId ?? p.name}-${i}`}>{i ? ', ' : ''}<StaffName inline variant="caption" size={16} name={p.name} employeeId={p.employeeId} /></span>
              ))}
            </>
          ) : ''}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {error ? <Alert severity="error">{error}</Alert>
          : !rows ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>
          : (
            <>
              <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={1.5}>
                <Chip label={`${rows.length.toLocaleString('en-US')} customer(s)`} onClick={() => setOnlySold(false)}
                  color={!onlySold ? 'primary' : 'default'} variant={!onlySold ? 'filled' : 'outlined'} />
                <Chip label={`Sold: ${sold?.units ?? 0} unit(s) to ${sold?.customers ?? 0} customer(s)`} onClick={() => setOnlySold(true)}
                  color={onlySold ? 'success' : 'default'} variant={onlySold ? 'filled' : 'outlined'} />
                {capped && <Typography variant="caption" color="warning.main">Showing the first 2,000 customers only.</Typography>}
              </Stack>
              {notInList > 0 && (
                <Typography variant="caption" color="text.secondary" display="block" mb={1}>
                  Not in this list: {notInList.toLocaleString('en-US')} more customer(s) of this agency with no date or a date after today,
                  as in the notes above the table.
                </Typography>
              )}
              {!shown.length ? <Typography variant="body2" color="text.secondary">No customers.</Typography> : (
                <TableContainer sx={{ maxHeight: 520, overflowX: 'auto' }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper', whiteSpace: 'nowrap' } }}>
                        <TableCell>First brought</TableCell><TableCell>Customer</TableCell><TableCell>Came in as</TableCell>
                        <TableCell>Furthest stage</TableCell><TableCell align="right">Sold units</TableCell>
                        <TableCell>Seller</TableCell><TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {shown.map((c) => (
                        <TableRow key={c.key} hover>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {c.firstBroughtAt ? formatDate(c.firstBroughtAt) : '—'}
                            {c.byProxy && <Typography variant="caption" color="text.secondary" display="block">expected close</Typography>}
                          </TableCell>
                          <TableCell>
                            {c.leadId
                              ? <MuiLink component={RouterLink} to={`/customers/${c.leadId}`} underline="hover">{c.name}</MuiLink>
                              : c.name}
                            {c.phone && <Typography variant="caption" color="text.secondary" display="block">{c.phone}</Typography>}
                            {c.projects.length > 0 && (
                              <Typography variant="caption" color="text.secondary" display="block">{c.projects.join(' · ')}</Typography>
                            )}
                          </TableCell>
                          <TableCell>
                            {c.sources.map((x) => SOURCE_LABEL[x]).join(' · ')}
                            <Typography variant="caption" color="text.secondary" display="block">
                              {[
                                c.officeVisits ? `${c.officeVisits} office visit(s)` : '',
                                c.appointments ? `${c.appointments} appointment(s)` : '',
                                c.deals ? `${c.deals} deal(s)` : '',
                              ].filter(Boolean).join(' · ')}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            {c.furthestStage ? (
                              <Chip size="small" label={c.furthestStage.label}
                                color={c.sold.deals > 0 ? 'success' : c.furthestStage.lost ? 'default' : 'info'}
                                variant={c.sold.deals > 0 ? 'filled' : 'outlined'} />
                            ) : <Typography variant="caption" color="text.secondary">No deal</Typography>}
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: c.sold.units ? 700 : 400, color: c.sold.units ? 'success.main' : 'text.secondary' }}>
                            {c.sold.units || ''}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}><StaffNames people={c.sellers.map((name) => ({ name }))} /></TableCell>
                          <TableCell>
                            <RecordActions r={{
                              link: c.leadId ? `/customers/${c.leadId}` : null, openLabel: 'Open customer', leadId: c.leadId,
                              agencyId: agency.agencyId, agencyName: agency.name, customerName: c.name,
                            }} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </>
          )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
