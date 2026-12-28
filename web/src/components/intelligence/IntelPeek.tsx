import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Box, Paper, Popper, Skeleton, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { getPeek, type Figure, type IntelColumn, type IntelFilters, type RecordsAnswer } from '../../api/intelligence';
import { errMsg } from '../../api/client';
import { num } from '../reportBlocks';
import { cellText, drillFilters, type Drill } from './intelModel';
import { ReportBrief } from './IntelReports';

/**
 * The small box a number opens when the mouse rests on it (owner, 2026-12-27: "if our mouse standing
 * on the numbers the number open a small box with the actual report and data information"): what the
 * number counts, how many records, and the first few of them - the same records the number opens when
 * pressed, read with `peek=1` (the server answers from what it read for the page a moment ago).
 *
 * Only where there is a mouse: on a phone a press opens the list, as before. The box never takes the
 * pointer, so it cannot get in the way of the next number.
 */

/** How long the mouse rests before the box opens, so passing over a table opens nothing. */
const REST_MS = 350;
/** How long a box's records are kept on this page. */
const KEEP_MS = 60_000;

/**
 * The columns a box shows for each figure, the most telling first; at most six are shown, seven with
 * the customer's latest report (2026-12-27), when the box is wider.
 */
const PEEK_COLUMNS: Partial<Record<Figure, string[]>> = {
  agencies_contacted: ['agency', 'sellers', 'communications', 'visits', 'visitedUs', 'lastContact'],
  communications: ['date', 'agency', 'seller', 'channel', 'what', 'result'],
  calls: ['date', 'agency', 'seller', 'channel', 'what', 'result'],
  texts: ['date', 'agency', 'seller', 'channel', 'what', 'result'],
  follow_ups: ['due', 'status', 'seller', 'agency', 'action'],
  visits: ['date', 'agency', 'seller', 'purpose', 'contact', 'result'],
  visited_us: ['date', 'agency', 'contact', 'receivedBy', 'customer', 'lastReport', 'projects'],
  customers: ['registered', 'customer', 'agency', 'seller', 'lastReport', 'status', 'projects'],
  enquiries: ['registered', 'customer', 'agency', 'seller', 'lastReport', 'status', 'projects'],
  journey: ['registered', 'customer', 'agency', 'seller', 'lastReport', 'step'],
  reservations: ['project', 'unit', 'agency', 'customer', 'lastReport', 'price', 'status'],
  holdings: ['project', 'unit', 'agency', 'customer', 'lastReport', 'price', 'status'],
  sales: ['date', 'project', 'unit', 'agency', 'agent', 'customer', 'lastReport', 'seller', 'value'],
  mango_sales: ['date', 'project', 'room', 'agency', 'agent', 'customer', 'lastReport', 'seller', 'value'],
  tasks: ['due', 'title', 'assignee', 'state', 'customer', 'lastReport', 'agency'],
  agencies: ['rank', 'agency', 'score', 'customers', 'sales'],
  sellers: ['seller', 'calls', 'visits', 'customers', 'sales'],
  projects: ['project', 'enquiries', 'customers', 'sales'],
};
const MOST_COLUMNS = 6;
const MOST_WITH_REPORT = 7;

/** A column the click already names one value of says nothing in the box. */
function narrowedAway(key: string, narrow: IntelFilters): boolean {
  if (narrow.agencyId && key === 'agency') return true;
  if (narrow.sellerId && (key === 'seller' || key === 'sellers' || key === 'assignee')) return true;
  if (narrow.project && (key === 'project' || key === 'projects')) return true;
  return false;
}

export function peekColumns(answer: RecordsAnswer, narrow: IntelFilters): IntelColumn[] {
  const wanted = PEEK_COLUMNS[answer.figure] ?? answer.columns.map((c) => c.key);
  const byKey = new Map(answer.columns.map((c) => [c.key, c]));
  const filled = (k: string) => answer.rows.some((r) => r.cells[k] != null && r.cells[k] !== '');
  const shown = wanted.filter((k) => byKey.has(k) && !narrowedAway(k, narrow) && filled(k));
  const most = shown.some((k) => byKey.get(k)!.kind === 'report') ? MOST_WITH_REPORT : MOST_COLUMNS;
  return shown.slice(0, most).map((k) => byKey.get(k)!);
}

type Kept = { at: number; got: Promise<RecordsAnswer> };
const kept = new Map<string, Kept>();

/** The records of a box, read once a minute at most for the same figure and filters. */
function peekOf(drill: Drill, filters: IntelFilters): Promise<RecordsAnswer> {
  const key = JSON.stringify([drill.figure, drill.key, filters]);
  const now = Date.now();
  const hit = kept.get(key);
  if (hit && now - hit.at < KEEP_MS) return hit.got;
  const got = getPeek(drill.figure, drill.key, filters);
  kept.set(key, { at: now, got });
  got.catch(() => kept.delete(key));
  if (kept.size > 200) for (const [k, v] of kept) if (now - v.at >= KEEP_MS) kept.delete(k);
  return got;
}

/** Forgets the boxes' records, after something was saved: the next box reads them again. */
export function forgetPeeks(): void {
  kept.clear();
}

const hasMouse = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

/**
 * Wraps the element of one number (a tile, a table cell's link, a ranking row). `drill` null - a zero,
 * or a figure with no records - opens no box. `base` is the page's filters the drill narrows; `inline`
 * for a number inside a line of text or a table cell, else the wrapper fills its tile.
 */
export function Peek({ drill, base, inline = false, children }: { drill: Drill | null; base: IntelFilters; inline?: boolean; children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const timer = useRef<number | null>(null);
  const ask = drill ? JSON.stringify([drill.figure, drill.key, drill.narrow, drill.dates ?? null, base]) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filters = useMemo(() => (drill ? drillFilters(base, drill.narrow, drill.dates) : null), [ask]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  if (!drill || !filters) return <>{children}</>;

  const rest = (e: MouseEvent<HTMLElement>) => {
    if (!hasMouse()) return;
    const el = e.currentTarget;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAnchor(el), REST_MS);
  };
  const leave = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setAnchor(null);
  };
  return (
    <Box component={inline ? 'span' : 'div'} onMouseEnter={rest} onMouseLeave={leave} onClickCapture={leave}
      sx={inline ? { display: 'inline-block' } : { height: '100%' }}>
      {children}
      {anchor && (
        <Popper open anchorEl={anchor} placement="bottom-start" sx={{ zIndex: (t) => t.zIndex.tooltip, pointerEvents: 'none' }}
          modifiers={[{ name: 'offset', options: { offset: [0, 6] } }, { name: 'preventOverflow', options: { padding: 8 } }, { name: 'flip', options: { padding: 8 } }]}>
          <PeekBox drill={drill} filters={filters} ask={ask} />
        </Popper>
      )}
    </Box>
  );
}

function PeekBox({ drill, filters, ask }: { drill: Drill; filters: IntelFilters; ask: string }) {
  const [answer, setAnswer] = useState<RecordsAnswer | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    peekOf(drill, filters).then((a) => { if (alive) setAnswer(a); }, (e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
  const cols = answer ? peekColumns(answer, drill.narrow) : [];
  const reports = cols.some((c) => c.kind === 'report');
  return (
    <Paper elevation={8} role="tooltip" sx={{
      p: 1.5, width: reports ? 'min(820px, calc(100vw - 16px))' : 'min(620px, calc(100vw - 16px))', borderRadius: 2, border: '1px solid', borderColor: 'divider',
      // solid: the theme's cards are glass, and a box over a chart must be read, not seen through
      bgcolor: (t) => (t.palette.mode === 'light' ? t.palette.common.white : t.palette.background.paper), backgroundImage: 'none', backdropFilter: 'none',
    }}>
      <Typography sx={{ fontWeight: 800, fontSize: 14, lineHeight: 1.3 }}>{answer?.title ?? drill.title}</Typography>
      {error ? (
        <Typography variant="body2" color="error.main" sx={{ mt: 0.75 }}>The records could not be read: {error}</Typography>
      ) : !answer ? (
        <Box sx={{ mt: 1 }}>{[0, 1, 2].map((i) => <Skeleton key={i} height={22} />)}</Box>
      ) : !answer.rows.length ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>No records behind this number for these filters.</Typography>
      ) : (
        <>
          <Typography variant="caption" color="text.secondary" component="p">
            {answer.total > answer.rows.length ? `The first ${num(answer.rows.length)} of ${num(answer.total)} records` : `${num(answer.total)} record${answer.total === 1 ? '' : 's'}`}
          </Typography>
          <Table size="small" sx={{ mt: 0.5, '& td, & th': { px: 0.75, py: 0.4, fontSize: 12.5, borderColor: 'divider' } }}>
            <TableHead>
              <TableRow>{cols.map((c) => <TableCell key={c.key} align={c.kind === 'money' || c.kind === 'number' ? 'right' : 'left'} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{c.label}</TableCell>)}</TableRow>
            </TableHead>
            <TableBody>
              {answer.rows.map((r) => (
                <TableRow key={r.id}>
                  {cols.map((c) => (c.kind === 'report' ? (
                    <TableCell key={c.key} sx={{ width: 260, maxWidth: 260, verticalAlign: 'top' }}><ReportBrief row={r} /></TableCell>
                  ) : (
                    <TableCell key={c.key} align={c.kind === 'money' || c.kind === 'number' ? 'right' : 'left'}
                      sx={{ maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', verticalAlign: 'top' }}>
                      {cellText(r.cells[c.key], c.kind)}
                    </TableCell>
                  )))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
            {answer.total > answer.rows.length ? `Press the number for all ${num(answer.total)}, with every column.` : 'Press the number for every column and the actions.'}
          </Typography>
        </>
      )}
    </Paper>
  );
}
