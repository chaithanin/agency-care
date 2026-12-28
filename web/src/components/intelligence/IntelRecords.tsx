import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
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
import { phoneCards } from '../../utils/phoneCards';
import { StaffNames } from '../StaffName';
import { cellText, drillFilters, isSummed, peopleOf, type Drill } from './intelModel';
import { THAI_PDF_NOTE, exportRecordsPdf, printRecords } from './intelExports';
import RowActions from './RowActions';
import { CustomerReportsDialog, ReportCell, useReportsOpen } from './IntelReports';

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
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const q = useDebounced(search, 350);
  const filters = useMemo(() => {
    const f = drillFilters(base, drill.narrow, drill.dates);
    const words = [f.q, q].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
    return { ...f, q: words };
  }, [base, drill.narrow, drill.dates, q]);
  const ask = JSON.stringify([drill.figure, drill.key, filters]);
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
        const first = await getRecords(drill.figure, drill.key, filters, 0, ac.signal);
        if (!alive) return;
        let all = first.rows;
        const seen = new Set(all.map((r) => r.id));
        for (let p = 1; p < Math.min(wanted.current, 10) && all.length < first.total; p++) {
          const next = await getRecords(drill.figure, drill.key, filters, all.length, ac.signal);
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
      const next = await getRecords(drill.figure, drill.key, filters, rows.length);
      setRows((old) => { const ids = new Set(old.map((r) => r.id)); return [...old, ...next.rows.filter((r) => !ids.has(r.id))]; });
      onPages(Math.ceil((rows.length + next.rows.length) / RECORDS_PAGE));
    } catch (e) { toast.error(errMsg(e)); } finally { setMore(false); }
  };

  const changed = useCallback(() => { setNonce((x) => x + 1); onChanged(); }, [onChanged]);

  // a customer's every report, over this list; `from` keeps another list on the page from opening it too
  const [reportsOf, setReportsOf] = useReportsOpen();
  const from = `${embedded ? 'in' : 'box'}:${drill.figure}:${drill.key ?? ''}`;
  const openReports = useCallback((r: IntelRow) => {
    if (r.leadId) setReportsOf({ id: r.leadId, name: String(r.cells.customer ?? '') || 'the customer', from });
  }, [from, setReportsOf]);

  const cols = answer?.columns ?? [];
  const total = answer?.total ?? 0;
  const summed = cols.filter((c) => isSummed(c.kind) && typeof answer?.totals[c.key] === 'number');
  const actions = rows.some((r) => r.agencyId || r.leadId || r.dealId || r.taskId || r.to);
  const right = (c: IntelColumn) => (isSummed(c.kind) || c.kind === 'percent' ? 'right' : 'left');

  return (
    <Box>
      {!embedded && answer?.counts && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{answer.counts}</Typography>}
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
        <SearchField value={search} onChange={(v) => { onSearch(v); onPages(1); }} placeholder="Search these records" width="min(320px, 100%)" />
        <Typography variant="body2" color="text.secondary" role="status" sx={{ flex: 1, minWidth: 140 }}>
          {answer ? (rows.length < total ? `Showing ${num(rows.length)} of ${num(total)}` : `${num(total)} record${total === 1 ? '' : 's'}`) : ' '}
        </Typography>
        <RecordsExport drill={drill} filters={filters} answer={answer} />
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
        ) : (
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, maxHeight: embedded ? 560 : undefined }}>
            <Table size="small" stickyHeader={!phone} sx={(t) => ({ '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: { ...phoneCards(2, Math.min(3, cols.length + 1)), '& tbody td': { ...phoneCards(2, 3)['& tbody td'], px: 1 } } })}>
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
                    aria-label={r.to ? `Open ${String(r.cells[cols[0]?.key] ?? 'the record')}` : undefined}>
                    <TableCell align="right" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</TableCell>
                    {cols.map((c, j) => (
                      <TableCell key={c.key} align={right(c)} sx={{ fontSize: 14, fontWeight: j === 0 ? 600 : undefined, fontVariantNumeric: isSummed(c.kind) ? 'tabular-nums' : undefined, whiteSpace: isSummed(c.kind) || c.kind === 'date' ? 'nowrap' : undefined, maxWidth: 360 }}>
                        {c.kind === 'report' ? <ReportCell row={r} onOpen={openReports} /> : <Cell v={r.cells[c.key]} c={c} />}
                      </TableCell>
                    ))}
                    {actions && <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><RowActions row={r} onDone={changed} /></TableCell>}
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

function Cell({ v, c }: { v: string | number | null | undefined; c: IntelColumn }) {
  if (c.kind === 'status' && v != null && v !== '') return <Chip size="small" label={String(v)} variant="outlined" sx={{ fontWeight: 600 }} />;
  // our staff with their faces, so the reader knows who it was at a glance (owner, 2026-12-26)
  if (c.kind === 'person' && peopleOf(v).length) return <StaffNames people={peopleOf(v)} size={22} />;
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
      if (what === 'xlsx' || what === 'csv') { await downloadExport(what, drill.figure, drill.key, filters, `${file}`); return; }
      const all = await getAllRecords(drill.figure, drill.key, filters);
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
    <Dialog open={!!drill} onClose={onClose} fullScreen={phone} maxWidth="lg" fullWidth aria-labelledby="mgmt-records-title">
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
              Press a row to open its record; Back brings you to this list again, with the same filters.
            </Typography>
          </DialogContent>
        </>
      )}
    </Dialog>
  );
}
