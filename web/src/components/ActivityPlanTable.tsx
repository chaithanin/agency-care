import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Chip, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import ChooseCallOrText from './ChooseCallOrText';
import ReportMark, { reportMarkText, type ReportState } from './ReportMark';
import SearchField, { NoMatchRow, useTextFilter } from './SearchField';
import StaffName, { StaffNames, type StaffRef } from './StaffName';
import WrittenReport from './WrittenReport';
import { formatDate } from '../utils/format';
import { phoneCards } from '../utils/phoneCards';
import { statusColor, statusLabel } from '../utils/status';
import { stickyTools } from '../utils/stickyTools';

/** One visit, call or text plan as a report lists it. */
export interface ActivityPlanRow {
  id: string;
  /** The plan, when the row is a record of its own (a check-in, a phone call). */
  planId?: string | null;
  /** yyyy-mm-dd */
  date: string;
  time?: string | null;
  agencyId?: string | null;
  agency: string;
  seller?: string | null;
  sellerId?: string | null;
  /** Everyone whose activity it is, with their ids, for their faces; else the one `sellerId`. */
  faces?: StaffRef[];
  /** The person called, texted or met. */
  recipient?: string | null;
  /** "Call Agency", "Text Agency", "We Visit the Agency Office" ... */
  type?: string | null;
  /** A Call / Text plan nobody said which of the two. */
  callOrTextOpen?: boolean;
  /** What it was planned for, and the planning notes. */
  purpose?: string | null;
  details?: string | null;
  /** Null for a record with no plan status of its own (a phone call, an office visit). */
  status: string | null;
  /** It happened: what every report counts as done. */
  done?: boolean;
  reportComplete?: boolean;
  /** The server's one rule (api/src/common/activity-progress.ts). Absent = no report is asked for. */
  reportState?: ReportState;
  worked?: boolean;
  followUpMissing?: boolean;
  /** An office visit with a part of its report still empty. */
  unfinished?: boolean;
  /** success, follow_up, customer_not_available ... */
  outcome?: string | null;
  /** What the seller wrote (api/src/common/written-report.ts). */
  written?: string | null;
  /** A record the reader may count but not read (somebody else's phone call). */
  restricted?: boolean;
}

/** The report chips the table can be narrowed to, each with the number it leaves. */
const MARKS = [
  { key: 'missing', label: 'Report missing', color: 'error' },
  { key: 'written', label: 'Report written', color: 'success' },
] as const;

/** A list that says only written or not (no `reportState`) keeps its mark; "not yet" is not "missing". */
const markOf = (r: ActivityPlanRow): ReportState | undefined => r.reportState ?? (r.reportComplete ? 'written' : undefined);
const notYet = (r: ActivityPlanRow) => !r.reportState && r.reportComplete === false;

/** Every text of a row, so the search finds whatever a person can read in it. */
const textOf = (r: ActivityPlanRow) => [
  r.agency, r.seller, r.recipient, r.type, r.purpose, r.details, r.outcome && statusLabel(r.outcome), r.written,
  r.status && statusLabel(r.status), reportMarkText({ reportState: markOf(r), followUpMissing: r.followUpMissing }),
  r.unfinished && 'report not finished', notYet(r) && 'no report yet', formatDate(r.date), r.time,
].map((v) => v || null);

/**
 * The activities behind a figure, with what the seller wrote on each and one search box over all of
 * it (2026-12-08). Used by the Dashboard's and the Manager Report's dialogs, so the same plans read
 * the same wherever they are opened from.
 *
 * The report is the widest column and has the size of body text: it is what the list is opened for. A
 * missing one is a red mark on the row, a number above the list, and a filter.
 */
export default function ActivityPlanTable({ rows: given, onOpen, opens = () => true, showSeller = false, empty = 'No plans', tools }: {
  rows: ActivityPlanRow[];
  onOpen: (r: ActivityPlanRow) => void;
  /** False for a row with nothing more to show (a phone call with no activity): it must not look clickable. */
  opens?: (r: ActivityPlanRow) => boolean;
  showSeller?: boolean;
  empty?: string;
  /** Extra filters, beside the search box. */
  tools?: ReactNode;
}) {
  const fields = useCallback(textOf, []);
  const { query, setQuery, filter } = useTextFilter<ActivityPlanRow>(fields);
  const [mark, setMark] = useState<'' | 'missing' | 'written'>('');
  const [category, setCategory] = useState('');
  /** Call or text, chosen here: the list that was fetched does not know yet. */
  const [chosen, setChosen] = useState<Record<string, 'call' | 'text'>>({});
  const rows = useMemo(() => given.map((r) => (r.callOrTextOpen && chosen[r.id]
    ? { ...r, callOrTextOpen: false, type: chosen[r.id] === 'call' ? 'Call Agency' : 'Text Agency' } : r)), [given, chosen]);

  const categories = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows) if (r.type) n.set(r.type, (n.get(r.type) ?? 0) + 1);
    return [...n].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);
  // a category that is gone (its last row was just told apart) must not leave an empty list behind
  const asked = categories.some(([c]) => c === category) ? category : '';
  const marked = (k: string) => rows.filter((r) => markOf(r) === k).length;
  const shown = filter(rows).filter((r) => (!mark || markOf(r) === mark) && (!asked || r.type === asked));
  const clear = () => { setQuery(''); setMark(''); setCategory(''); };
  const cols = showSeller ? 6 : 5;

  return (
    <>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" sx={stickyTools}>
        <SearchField value={query} onChange={setQuery} width="min(340px, 100%)"
          placeholder={showSeller ? 'Search agency, seller, category or report' : 'Search agency, category or report'} />
        {categories.length > 1 && (
          <TextField select size="small" label="Category" value={asked} onChange={(e) => setCategory(e.target.value)}
            SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 'min(220px, 100%)' }}>
            <MenuItem value="">All categories ({rows.length})</MenuItem>
            {categories.map(([c, n]) => <MenuItem key={c} value={c}>{c} ({n})</MenuItem>)}
          </TextField>
        )}
        {tools}
        {MARKS.filter((m) => marked(m.key) > 0 || (m.key === 'missing' && rows.some((r) => r.reportState))).map((m) => (
          <Chip key={m.key} label={`${m.label} (${marked(m.key)})`} color={marked(m.key) ? m.color : 'default'}
            variant={mark === m.key ? 'filled' : 'outlined'} aria-pressed={mark === m.key}
            onClick={() => setMark((cur) => (cur === m.key ? '' : m.key))} sx={{ fontWeight: 700 }} />
        ))}
        {shown.length !== rows.length && (
          <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {rows.length}</Typography>
        )}
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" stickyHeader sx={(t) => ({ minWidth: showSeller ? 900 : 780, '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: phoneCards(2, cols) })}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Date</TableCell>
              <TableCell sx={{ width: '25%' }}>Activity</TableCell>
              <TableCell>Category</TableCell>
              {showSeller && <TableCell>Seller</TableCell>}
              <TableCell>Status</TableCell>
              <TableCell sx={{ width: '36%' }}>What the seller wrote</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.id} hover={opens(r)} sx={opens(r) ? { cursor: 'pointer' } : undefined} onClick={opens(r) ? () => onOpen(r) : undefined}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {formatDate(r.date)}{r.time && <Typography variant="body2" color="text.secondary" sx={{ display: { xs: 'inline', sm: 'block' }, ml: { xs: 0.5, sm: 0 } }}>{r.time}</Typography>}
                </TableCell>
                <TableCell>
                  {r.agencyId
                    ? <Link component={RouterLink} to={`/agencies/${r.agencyId}`} fontWeight={700} underline="hover" onClick={(e) => e.stopPropagation()}>{r.agency || '—'}</Link>
                    : (r.agency || '—')}
                  {[r.recipient, r.purpose, r.details].filter(Boolean).map((line, i) => (
                    <Typography key={i} variant="body2" color="text.secondary" sx={{ fontWeight: 400, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{line}</Typography>
                  ))}
                </TableCell>
                <TableCell>
                  {r.callOrTextOpen
                    ? <ChooseCallOrText planId={r.planId ?? r.id} sellerId={r.sellerId} onChosen={(v) => setChosen((c) => ({ ...c, [r.id]: v }))} />
                    : (r.type || '—')}
                </TableCell>
                {showSeller && (
                  <TableCell>
                    {r.faces?.length ? <StaffNames people={r.faces} size={22} /> : <StaffName name={r.seller || null} employeeId={r.sellerId} size={22} />}
                  </TableCell>
                )}
                <TableCell>
                  <Stack direction={{ xs: 'row', sm: 'column' }} gap={0.5} alignItems="flex-start" flexWrap="wrap" useFlexGap>
                    {r.status && <Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status, 'plan')} />}
                    <ReportMark reportState={markOf(r)} followUpMissing={r.followUpMissing} />
                    {notYet(r) && <Chip size="small" label="No report yet" color="warning" variant="outlined" />}
                    {r.unfinished && <Chip size="small" label="Report not finished" color="warning" variant="outlined" sx={{ fontWeight: 700 }} />}
                  </Stack>
                </TableCell>
                <TableCell>
                  {r.restricted && !r.written
                    ? <Typography variant="body2" color="text.secondary">Only the seller and the managers can read this call</Typography>
                    : <WrittenReport text={r.written} query={query} />}
                  {r.outcome && <Typography variant="body2" color="text.secondary">Outcome: {statusLabel(r.outcome)}</Typography>}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={cols} align="center" sx={{ color: 'text.secondary', py: 3 }}>{empty}</TableCell></TableRow>}
            {!!rows.length && !shown.length && (query.trim()
              ? <NoMatchRow query={query} cols={cols} what="activity" onClear={clear} />
              : (
                <TableRow><TableCell colSpan={cols} align="center" sx={{ color: 'text.secondary', py: 3 }}>
                  Nothing here with these filters. <Chip size="small" label="Show all" onClick={clear} />
                </TableCell></TableRow>
              ))}
          </TableBody>
        </Table>
      </Box>
    </>
  );
}
