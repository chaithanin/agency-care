import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Collapse, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, ListItemIcon, ListItemText, Menu, MenuItem,
  Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import GridOnRoundedIcon from '@mui/icons-material/GridOnRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import { errMsg } from '../../api/client';
import {
  RECORDS_PAGE, downloadExport, getAllRecords, getRecords, type IntelColumn, type IntelFilters, type IntelRow, type RecordsAnswer,
} from '../../api/intelligence';
import { useDebounced } from '../../hooks/useDebounced';
import LoadError from '../LoadError';
import SearchField from '../SearchField';
import { TableSkeleton } from '../Skeletons';
import { toast } from '../toast';
import { num } from '../reportBlocks';
import { StaffNames } from '../StaffName';
import { NOT_ENTERED, cellText, drillFilters, isEmptyCell, isSummed, isWideCell, leadColumn, peopleOf, type Drill } from './intelModel';
import { THAI_PDF_NOTE, exportRecordsPdf, printRecords } from './intelExports';
import RowActions from './RowActions';
import TaskQuickUpdate from '../task/TaskQuickUpdate';
import { CustomerReportsDialog, ReportCell, useReportsOpen } from './IntelReports';
import { ExportOnly } from '../../auth/exportAccess';

/**
 * The records behind a number (GET /intelligence/records): what is counted in one sentence, a search
 * that runs on the server (so the totals and the paging stay the ones of what is found), a page of
 * RECORDS_PAGE at a time, the totals of every money and number column over ALL that match, and the
 * row's own page one click away. Excel, CSV, PDF and Print of the same rows.
 *
 * The search and how many pages were read are the page's (usePageState, through the caller), so Back
 * from a record finds the list as it was left.
 */
export function RecordsView({ drill, base, search, onSearch, pages, onPages, onChanged, embedded = false }: {
  drill: Drill;
  /** The page's filters; the drill narrows them. */
  base: IntelFilters;
  search: string;
  onSearch: (q: string) => void;
  /** Pages read so far, so Back reads as many again. */
  pages: number;
  onPages: (n: number) => void;
  /** Something was saved from a row: the page reads its figures again. */
  onChanged: () => void;
  /** Inside a section rather than a dialog: no title of its own. */
  embedded?: boolean;
}) {
  const nav = useNavigate();
  const theme = useTheme();
  // cards up to a small tablet: at 600–900px the seven-column table (~990px) scrolled sideways (2026-12-29)
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const q = useDebounced(search, 350);
  const filters = useMemo(() => {
    const f = drillFilters(base, drill.narrow, drill.dates);
    const words = [f.q, q].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
    return { ...f, q: words };
  }, [base, drill.narrow, drill.dates, q]);
  const ask = JSON.stringify([drill.figure, drill.key, filters, drill.chart ?? null]);
  const [answer, setAnswer] = useState<RecordsAnswer | null>(null);
  const [rows, setRows] = useState<IntelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const wanted = useRef(pages);
  wanted.current = pages;

  // the first page, and as many more as were read before (Back from a record)
  useEffect(() => {
    const ac = new AbortController();
    let alive = true;
    setLoading(true); setError('');
    (async () => {
      try {
        const first = await getRecords(drill.figure, drill.key, filters, 0, ac.signal, drill.chart);
        if (!alive) return;
        let all = first.rows;
        const seen = new Set(all.map((r) => r.id));
        for (let p = 1; p < Math.min(wanted.current, 10) && all.length < first.total; p++) {
          const next = await getRecords(drill.figure, drill.key, filters, all.length, ac.signal, drill.chart);
          if (!alive) return;
          const fresh = next.rows.filter((r) => !seen.has(r.id));
          if (!fresh.length) break;
          fresh.forEach((r) => seen.add(r.id));
          all = [...all, ...fresh];
        }
        setAnswer(first); setRows(all);
      } catch (e) {
        if (alive && !ac.signal.aborted) setError(errMsg(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; ac.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, nonce]);

  const loadMore = async () => {
    if (!answer) return;
    setMore(true);
    try {
      const next = await getRecords(drill.figure, drill.key, filters, rows.length, undefined, drill.chart);
      setRows((old) => { const ids = new Set(old.map((r) => r.id)); return [...old, ...next.rows.filter((r) => !ids.has(r.id))]; });
      onPages(Math.ceil((rows.length + next.rows.length) / RECORDS_PAGE));
    } catch (e) { toast.error(errMsg(e)); } finally { setMore(false); }
  };

  const changed = useCallback(() => { setNonce((x) => x + 1); onChanged(); }, [onChanged]);

  // a customer's every report, over this list; `from` keeps another list on the page from opening it too
  const [reportsOf, setReportsOf] = useReportsOpen();
  const from = `${embedded ? 'in' : 'box'}:${drill.figure}:${drill.key ?? ''}`;
  // a deal that names no customer keeps its notes on the deal itself (2026-12-30): they open there
  const openReports = useCallback((r: IntelRow) => {
    if (r.leadId) setReportsOf({ id: r.leadId, name: String(r.cells.customer ?? '') || 'the customer', from });
    else if (r.dealId) nav(`/deals?open=${encodeURIComponent(r.dealId)}`);
  }, [from, setReportsOf, nav]);

  const cols = answer?.columns ?? [];
  const total = answer?.total ?? 0;
  const summed = cols.filter((c) => isSummed(c.kind) && typeof answer?.totals[c.key] === 'number');
  const actions = rows.some((r) => r.agencyId || r.leadId || r.dealId || r.taskId || r.to);
  const right = (c: IntelColumn) => (isSummed(c.kind) || c.kind === 'percent' ? 'right' : 'left');
  // Text keeps a readable width on a computer too: squeezed beside the wide number headings, an agency's
  // name and its classes ran to five lines and made every row tall (2026-12-28). The table scrolls sideways.
  const lead = leadColumn(cols);
  const statusCol = taskStatusColumn(cols);
  const textWidth = (c: IntelColumn) => (isSummed(c.kind) || c.kind === 'percent' || c.kind === 'date' || c.kind === 'report' ? undefined : c === lead ? 200 : 150);
  // On a phone the long "how it is counted" waits behind a link: the title already says what the list is (owner, 2026-12-28).
  const [howOpen, setHowOpen] = useState(false);

  return (
    <Box>
      {!embedded && answer?.counts && (phone ? (
        <Box sx={{ mb: 1 }}>
          <Link component="button" type="button" variant="body2" underline="hover" aria-expanded={howOpen}
            onClick={() => setHowOpen((x) => !x)} sx={{ fontWeight: 600 }}>
            {howOpen ? 'Hide how these are counted' : 'How these are counted'}
          </Link>
          <Collapse in={howOpen}><Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{answer.counts}</Typography></Collapse>
        </Box>
      ) : <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{answer.counts}</Typography>)}
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
        <SearchField value={search} onChange={(v) => { onSearch(v); onPages(1); }} placeholder="Search these records" width="min(320px, 100%)" />
        <Typography variant="body2" color="text.secondary" role="status" sx={{ flex: 1, minWidth: 140 }}>
          {answer ? (rows.length < total ? `Showing ${num(rows.length)} of ${num(total)}` : `${num(total)} record${total === 1 ? '' : 's'}`) : ' '}
        </Typography>
        <ExportOnly><RecordsExport drill={drill} filters={filters} answer={answer} /></ExportOnly>
      </Stack>
      {loading && answer && <LinearProgress sx={{ mb: 0.5 }} />}
      {error && <LoadError what="the records" error={error} compact onRetry={() => setNonce((x) => x + 1)} />}
      {answer?.reportsError && (
        <Alert severity="warning" sx={{ mb: 1 }} action={<Button color="inherit" size="small" onClick={() => setNonce((x) => x + 1)}>Retry</Button>}>{answer.reportsError}</Alert>
      )}
      {loading && !answer ? (
        <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
          <Table size="small"><TableBody><TableSkeleton rows={6} cols={5} /></TableBody></Table>
        </TableContainer>
      ) : answer && (
        !rows.length ? (
          <Box sx={{ py: 4, textAlign: 'center' }}>
            <Typography color="text.secondary">{search.trim() ? `No record matches “${search.trim()}”.` : 'No records behind this figure for these filters.'}</Typography>
            {search.trim() && <Button size="small" onClick={() => onSearch('')} sx={{ mt: 1 }}>Clear the search</Button>}
          </Box>
        ) : phone ? (
          <PhoneRecords cols={cols} rows={rows} summed={summed} totals={answer.totals} total={total}
            onOpen={(to) => nav(to)} onReports={openReports} onChanged={changed} />
        ) : (
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, maxHeight: embedded ? 560 : undefined }}>
            <Table size="small" stickyHeader sx={{ '& td': { verticalAlign: 'top' } }}>
              <TableHead>
                <TableRow>
                  <TableCell align="right" sx={{ fontWeight: 700, width: '1px' }}>No.</TableCell>
                  {cols.map((c) => <TableCell key={c.key} align={right(c)} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{c.label}</TableCell>)}
                  {actions && <TableCell align="right" sx={{ fontWeight: 700 }}>Actions</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={r.id} hover={!!r.to} onClick={r.to ? () => nav(r.to!) : undefined} sx={r.to ? { cursor: 'pointer' } : undefined}
                    tabIndex={r.to ? 0 : undefined} onKeyDown={r.to ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) nav(r.to!); } : undefined}
                    aria-label={r.to ? `Open ${String((lead && r.cells[lead.key]) ?? 'the record')}` : undefined}>
                    <TableCell align="right" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</TableCell>
                    {cols.map((c, j) => (
                      <TableCell key={c.key} align={right(c)} sx={{ fontSize: 14, fontWeight: j === 0 ? 600 : undefined, fontVariantNumeric: isSummed(c.kind) ? 'tabular-nums' : undefined, whiteSpace: isSummed(c.kind) || c.kind === 'date' ? 'nowrap' : undefined, minWidth: textWidth(c), maxWidth: 360 }}>
                        {c.kind === 'report' ? <ReportCell row={r} onOpen={openReports} /> : <Cell v={r.cells[c.key]} c={c} />}
                        {c === statusCol && besideStatus(r, statusCol) && <TaskUpdateBeside r={r} onChanged={changed} />}
                      </TableCell>
                    ))}
                    {actions && (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="flex-end">
                          {r.taskId && !besideStatus(r, statusCol) && <TaskQuickUpdate taskId={r.taskId} title={taskTitleOf(r)} onChanged={changed} />}
                          <RowActions row={r} onDone={changed} />
                        </Stack>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {summed.length > 0 && (
                  <TableRow sx={{ bgcolor: 'action.hover', '& td': { fontWeight: 800, borderTop: '2px solid', borderColor: 'divider' } }}>
                    <TableCell />
                    {cols.map((c, j) => (
                      <TableCell key={c.key} align={right(c)} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {summed.includes(c) ? cellText(answer.totals[c.key], c.kind) : j === 0 ? `Total of ${num(total)}` : ''}
                      </TableCell>
                    ))}
                    {actions && <TableCell />}
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )
      )}
      {answer && rows.length < total && (
        <Button size="small" disabled={more} onClick={() => void loadMore()} sx={{ mt: 1 }}>
          {more ? 'Loading…' : `Load ${num(Math.min(RECORDS_PAGE, total - rows.length))} more (${num(rows.length)} of ${num(total)})`}
        </Button>
      )}
      <CustomerReportsDialog open={reportsOf?.from === from ? reportsOf : null} onClose={() => setReportsOf(null)} />
    </Box>
  );
}


/**
 * The records on a phone, one card each (owner, 2026-12-28: "it is not clear what it is"). A table
 * folded into cards had no column names, so a row read "0 2 2 2 0 0 0 ฿0 ฿0 0%". Here each card is
 * headed by who or what it is about (with its rank when the list has one), and every value carries
 * its column's name. Nothing is wider than the screen. Pressing the card opens the record, as a row does.
 */
function PhoneRecords({ cols, rows, summed, totals, total, onOpen, onReports, onChanged }: {
  cols: IntelColumn[];
  rows: IntelRow[];
  summed: IntelColumn[];
  totals: RecordsAnswer['totals'];
  total: number;
  onOpen: (to: string) => void;
  onReports: (r: IntelRow) => void;
  onChanged: () => void;
}) {
  const lead = leadColumn(cols);
  const statusCol = taskStatusColumn(cols);
  const rank = cols.find((c) => c.key === 'rank');
  const fields = cols.filter((c) => c !== lead && c !== rank);
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))', gap: 1, mt: 1 } as const;
  return (
    <Stack spacing={1}>
      {rows.map((r, i) => {
        const go = r.to;
        // the details nobody keyed into the deal, in one line rather than a line each
        const notEntered = fields.filter((c) => r.cells[c.key] === NOT_ENTERED);
        const shown = fields.filter((c) => r.cells[c.key] !== NOT_ENTERED
          && (c.kind === 'report' || !isEmptyCell(r.cells[c.key]) || isSummed(c.kind) || c.kind === 'percent'));
        return (
          <Paper key={r.id} variant="outlined" onClick={go ? () => onOpen(go) : undefined}
            role={go ? 'link' : undefined} tabIndex={go ? 0 : undefined}
            onKeyDown={go ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(go); } : undefined}
            aria-label={go ? `Open ${String((lead && r.cells[lead.key]) ?? 'the record')}` : undefined}
            sx={{ p: 1.25, borderRadius: 2, minWidth: 0, cursor: go ? 'pointer' : undefined }}>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <Chip size="small" label={rank && !isEmptyCell(r.cells[rank.key]) ? `#${r.cells[rank.key]}` : `${i + 1}`}
                color={rank ? 'primary' : 'default'} variant={rank ? 'filled' : 'outlined'}
                aria-label={rank ? `Rank ${r.cells[rank.key]}` : `Row ${i + 1}`} sx={{ fontWeight: 700, flexShrink: 0 }} />
              <Box sx={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 700, overflowWrap: 'anywhere' }}>
                {lead ? <Cell v={r.cells[lead.key]} c={lead} /> : null}
              </Box>
              {go && <ChevronRightRoundedIcon color="action" aria-hidden sx={{ flexShrink: 0 }} />}
            </Stack>
            <Box sx={grid}>
              {shown.map((c) => (
                <Box key={c.key} sx={{ minWidth: 0, gridColumn: isWideCell(c, r.cells[c.key]) ? '1 / -1' : undefined }}>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ lineHeight: 1.3 }}>{c.label}</Typography>
                  <Box sx={{ fontSize: 15, fontWeight: isSummed(c.kind) || c.kind === 'percent' ? 700 : 500, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                    {c.kind === 'report' ? <ReportCell row={r} onOpen={onReports} /> : <Cell v={r.cells[c.key]} c={c} />}
                    {c === statusCol && besideStatus(r, statusCol) && <TaskUpdateBeside r={r} onChanged={onChanged} />}
                  </Box>
                </Box>
              ))}
            </Box>
            {notEntered.length > 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1, overflowWrap: 'anywhere' }}>
                <Box component="span" sx={{ fontWeight: 600 }}>{NOT_ENTERED}:</Box> {notEntered.map((c) => c.label).join(', ')}
              </Typography>
            )}
            {(r.agencyId || r.leadId || r.dealId || r.taskId || r.to) && (
              <Box sx={{ mt: 0.75, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 0.5 }}>
                {r.taskId && !besideStatus(r, statusCol) && <TaskQuickUpdate taskId={r.taskId} title={taskTitleOf(r)} onChanged={onChanged} />}
                <RowActions row={r} onDone={onChanged} />
              </Box>
            )}
          </Paper>
        );
      })}
      {summed.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 2, bgcolor: 'action.hover' }}>
          <Typography sx={{ fontWeight: 800 }}>Total of {num(total)}</Typography>
          <Box sx={grid}>
            {summed.map((c) => (
              <Box key={c.key} sx={{ minWidth: 0 }}>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ lineHeight: 1.3 }}>{c.label}</Typography>
                <Box sx={{ fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{cellText(totals[c.key], c.kind)}</Box>
              </Box>
            ))}
          </Box>
        </Paper>
      )}
    </Stack>
  );
}

/**
 * Where a row's task Update button sits (owner, 2026-12-30: "add button to easily change task status
 * from here"). A task row has it beside its own Status. Any other row that names a task (a visit, a
 * follow-up) has it with the row's actions: that row's Status is its own, not the task's.
 */
export const taskStatusColumn = (cols: readonly IntelColumn[]) =>
  cols.find((c) => c.kind === 'status' && c.key === 'state') ?? null;
const besideStatus = (r: IntelRow, statusCol: IntelColumn | null) => r.entity === 'task' && !!r.taskId && !!statusCol;

const taskTitleOf = (r: IntelRow) => String(r.cells.title ?? r.cells.action ?? r.cells.what ?? '') || null;

/** The task's Update button, after the row's status in the same cell: change the status, write a report, tag somebody. */
function TaskUpdateBeside({ r, onChanged }: { r: IntelRow; onChanged: () => void }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', verticalAlign: 'middle', ml: 0.75, mt: 0.25 }}>
      <TaskQuickUpdate taskId={r.taskId!} title={taskTitleOf(r)} onChanged={onChanged} />
    </Box>
  );
}

function Cell({ v, c }: { v: string | number | null | undefined; c: IntelColumn }) {
  if (c.kind === 'status' && v != null && v !== '') return <Chip size="small" label={String(v)} variant="outlined" sx={{ fontWeight: 600 }} />;
  // our staff with their faces, so the reader knows who it was at a glance (owner, 2026-12-26)
  if (c.kind === 'person' && peopleOf(v).length) return <StaffNames people={peopleOf(v)} size={22} />;
  if (v === NOT_ENTERED) return <Typography component="span" variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>{v}</Typography>;
  const text = cellText(v, c.kind);
  if (text === '—') return <Typography component="span" color="text.disabled">—</Typography>;
  return <>{text}</>;
}

/** Excel and CSV from the server; PDF and a printout of every row (up to EXPORT_LIMIT) made here. */
function RecordsExport({ drill, filters, answer }: { drill: Drill; filters: IntelFilters; answer: RecordsAnswer | null }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState('');
  const title = answer?.title ?? drill.title;
  const file = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'records';
  const range = [filters.from, filters.to].filter(Boolean).join(' to ');
  const run = async (what: 'xlsx' | 'csv' | 'pdf' | 'print') => {
    setMenu(null); setBusy(what);
    try {
      if (what === 'xlsx' || what === 'csv') { await downloadExport(what, drill.figure, drill.key, filters, `${file}`, drill.chart); return; }
      const all = await getAllRecords(drill.figure, drill.key, filters, undefined, drill.chart);
      if (what === 'pdf' && exportRecordsPdf(all, range, file) === 'saved') return;
      if (!printRecords(all, range).ok) toast.error('Allow pop-ups for this site to print.');
      else if (what === 'pdf') toast.info(THAI_PDF_NOTE);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };
  return (
    <>
      <Button size="small" variant="outlined" startIcon={<FileDownloadRoundedIcon />} disabled={!answer?.total || !!busy}
        onClick={(e) => setMenu(e.currentTarget)} aria-haspopup="menu">
        {busy ? 'Preparing…' : 'Export'}
      </Button>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => void run('xlsx')}><ListItemIcon><GridOnRoundedIcon fontSize="small" /></ListItemIcon><ListItemText primary="Excel" secondary="Every matching row" /></MenuItem>
        <MenuItem onClick={() => void run('csv')}><ListItemIcon><DescriptionRoundedIcon fontSize="small" /></ListItemIcon><ListItemText primary="CSV" secondary="Every matching row" /></MenuItem>
        <MenuItem onClick={() => void run('pdf')}><ListItemIcon><PictureAsPdfRoundedIcon fontSize="small" /></ListItemIcon><ListItemText primary="PDF" secondary="With the totals" /></MenuItem>
        <MenuItem onClick={() => void run('print')}><ListItemIcon><PrintRoundedIcon fontSize="small" /></ListItemIcon><ListItemText primary="Print" secondary="Thai names print here" /></MenuItem>
      </Menu>
    </>
  );
}

/** The records in a dialog over the page: full screen on a phone. */
export function RecordsDialog({ drill, base, search, onSearch, pages, onPages, onClose, onChanged, narrowing }: {
  drill: Drill | null;
  base: IntelFilters;
  search: string;
  onSearch: (q: string) => void;
  pages: number;
  onPages: (n: number) => void;
  onClose: () => void;
  onChanged: () => void;
  /** What the click narrowed, in words, under the title. */
  narrowing: string;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  return (
    // Full screen on a phone and solid there: at the dialogs' 86% the page's own text showed through the cards (2026-12-28).
    <Dialog open={!!drill} onClose={onClose} fullScreen={phone} maxWidth="lg" fullWidth aria-labelledby="mgmt-records-title"
      PaperProps={phone ? { sx: { bgcolor: 'background.paper', backdropFilter: 'none' } } : undefined}>
      {drill && (
        <>
          <DialogTitle id="mgmt-records-title" sx={{ pr: 6 }}>
            {drill.title}
            {narrowing && <Typography variant="body2" color="text.secondary">{narrowing}</Typography>}
            <Tooltip title="Close">
              <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
            </Tooltip>
          </DialogTitle>
          <DialogContent dividers>
            <RecordsView drill={drill} base={base} search={search} onSearch={onSearch} pages={pages} onPages={onPages} onChanged={onChanged} />
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25 }}>
              Press a {phone ? 'card' : 'row'} to open its record; Back brings you to this list again, with the same filters.
            </Typography>
          </DialogContent>
        </>
      )}
    </Dialog>
  );
}
