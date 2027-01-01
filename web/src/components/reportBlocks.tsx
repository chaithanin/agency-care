import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Box, Button, LinearProgress, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import DrillDown from './DrillDown';
import LoadError from './LoadError';
import SearchField, { NoMatchRow } from './SearchField';
import { phoneCards } from '../utils/phoneCards';
import { textMatches, type SearchValue } from '../utils/textMatch';

/**
 * The look of the Manager Report, for every report made like it (2026-12-08: "copy this report
 * dashboard and make another one"): a section with a large title, number tiles that open what they
 * count, and tables with a search box.
 */

export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-US');

/** `handle`: the grip and Move menu of a section the reader can move (components/MovableBlocks.tsx), before its title. */
export function Section({ id, title, hint, right, handle, children }: {
  id?: string; title: string; hint?: string; right?: ReactNode; handle?: ReactNode; children: ReactNode;
}) {
  const heading = (
    <Box>
      <Typography component="h2" sx={{ fontSize: { xs: 20, md: 24 }, fontWeight: 800, lineHeight: 1.2 }}>{title}</Typography>
      {hint && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{hint}</Typography>}
    </Box>
  );
  return (
    <Paper id={id} variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, mb: 2.5, borderRadius: 2, scrollMarginTop: 80 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-start' }} gap={1} sx={{ mb: 1.5 }}>
        {handle ? <Stack direction="row" alignItems="flex-start" gap={0.5} sx={{ minWidth: 0 }}>{handle}{heading}</Stack> : heading}
        {right && <Box sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{right}</Box>}
      </Stack>
      {children}
    </Paper>
  );
}

/** A headline figure: big enough to read across a meeting room. */
export function BigTile({ label, value, sub, color, onClick, to }: { label: string; value: ReactNode; sub?: ReactNode; color: string; onClick?: () => void; to?: string }) {
  return (
    <DrillDown onClick={onClick} to={to} label={`Open ${label}`}>
      <Paper variant="outlined" sx={{ p: 2, height: '100%', borderRadius: 2, borderTop: '5px solid', borderTopColor: color }}>
        <Typography sx={{ fontSize: 16, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
        <Typography sx={{ fontSize: { xs: 36, md: 46 }, fontWeight: 800, lineHeight: 1.1, color, mt: 0.5 }}>{value}</Typography>
        {sub && <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 0.5 }}>{sub}</Typography>}
      </Paper>
    </DrillDown>
  );
}

/** A figure inside a section. Opens its records when it has any; a zero is plain text. */
export function Fig({ label, value, onClick, to, tone, active, note }: {
  label: string; value: ReactNode; onClick?: () => void; to?: string; tone?: string;
  /** Its list is the one shown below the figures. */
  active?: boolean;
  /** What it counts, in a few words, under its label. */
  note?: string;
}) {
  const n = typeof value === 'number' ? value : 1;
  return (
    <DrillDown onClick={n > 0 ? onClick : undefined} to={n > 0 ? to : undefined} active={active} label={`Open ${label}`}>
      <Box sx={{ p: 1.5, height: '100%', borderRadius: 1.5, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
        <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1, color: tone ?? 'text.primary' }}>{typeof value === 'number' ? num(value) : value}</Typography>
        <Typography sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mt: 0.25 }}>{label}</Typography>
        {note && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25, lineHeight: 1.35 }}>{note}</Typography>}
      </Box>
    </DrillDown>
  );
}

export function Grid({ min = 170, children }: { min?: number; children: ReactNode }) {
  return <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>{children}</Box>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <Typography sx={{ py: 2, color: 'text.secondary', fontSize: 15 }}>{children}</Typography>;
}

/** A table that opens a record from each row, with a search box when the list is about activities. */
export function RowsTable<T>({ rows, cols, onRow, empty, max = 50, total, search, cards }: {
  rows: T[]; cols: { label: string; render: (r: T, query: string) => ReactNode; align?: 'left' | 'right' | 'center'; w?: number | string }[];
  onRow?: (r: T) => void; empty: string; max?: number;
  /** How many there are in all, when the list carries only the newest of them. */
  total?: number;
  /** `query` with `onQuery`: the list's owner draws the search box, beside filters of its own. */
  search?: { placeholder: string; fields: (r: T) => SearchValue[]; query?: string; onQuery?: (q: string) => void };
  /** On a phone each row is a card: the column on its first line and the one that gets the full width, from 1. */
  cards?: [title: number, text: number];
}) {
  const [all, setAll] = useState(false);
  const [ownQuery, setOwnQuery] = useState('');
  const query = search?.query ?? ownQuery;
  const setQuery = search?.onQuery ?? setOwnQuery;
  if (!rows.length) return <Empty>{empty}</Empty>;
  const found = search && query.trim() ? rows.filter((r) => textMatches(search.fields(r), query)) : rows;
  const shown = all ? found : found.slice(0, max);
  return (
    <>
      {search && search.query === undefined && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
          <SearchField value={query} onChange={setQuery} placeholder={search.placeholder} width="min(320px, 100%)" />
          {query.trim() && <Typography variant="body2" color="text.secondary" role="status">{num(found.length)} of {num(rows.length)}</Typography>}
        </Stack>
      )}
      <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
        <Table size="small" sx={(t) => ({ ...(search ? { '& td': { verticalAlign: 'top' } } : {}), ...(cards ? { [t.breakpoints.down('sm')]: { ...phoneCards(...cards), '& tbody td': { ...phoneCards(...cards)['& tbody td'], px: 1 } } } : {}) })}>
          <TableHead>
            <TableRow>{cols.map((c) => <TableCell key={c.label} align={c.align} sx={{ fontWeight: 700, fontSize: 14, width: c.w }}>{c.label}</TableCell>)}</TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r, i) => (
              <TableRow key={(r as { id?: string }).id ?? i} hover={!!onRow} onClick={onRow ? () => onRow(r) : undefined} sx={onRow ? { cursor: 'pointer' } : undefined}>
                {cols.map((c) => <TableCell key={c.label} align={c.align} sx={{ fontSize: 15 }}>{c.render(r, query)}</TableCell>)}
              </TableRow>
            ))}
            {!found.length && <NoMatchRow query={query} cols={cols.length} what="record" onClear={() => setQuery('')} />}
          </TableBody>
        </Table>
      </TableContainer>
      {found.length > max && (
        <Button size="small" onClick={() => setAll((a) => !a)} sx={{ mt: 0.5 }}>{all ? 'Show fewer' : `Show ${total && total > rows.length ? 'the newest' : 'all'} ${num(found.length)}`}</Button>
      )}
      {!!total && total > rows.length && (
        <Typography variant="body2" color="text.secondary">This list carries the newest {num(rows.length)} of {num(total)}. The figures above count all of them.</Typography>
      )}
    </>
  );
}

/** A number in a table that opens what it counts; a zero is plain text, as in `Fig`. */
export function CellNumber({ n, label, onClick, children }: { n: number; label: string; onClick: () => void; children?: ReactNode }) {
  if (!n) return <>{children ?? num(n)}</>;
  return (
    <Link component="button" type="button" underline="hover" aria-label={`Open ${label}`}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      sx={{ fontSize: 16, fontWeight: 700, textAlign: 'inherit', minHeight: 32, minWidth: 24 }}>
      {children ?? num(n)}
    </Link>
  );
}

/**
 * A long list read a page at a time. The report carries the first page of some lists; the rest, and
 * the narrower lists behind each figure, are read when they are opened, so a list is as long as its
 * figure says.
 */
export function usePaged<T extends { id: string }>(path: string, params: Record<string, string>, first: T[] | null, total: number) {
  const key = JSON.stringify(params);
  const [rows, setRows] = useState<T[] | null>(first);
  const [count, setCount] = useState(total);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback((skip: number) => {
    setBusy(true); setError('');
    return api.get<{ total: number; rows: T[] }>(path, { params: { ...JSON.parse(key), skip } })
      .then((r) => {
        setCount(r.data.total);
        // a record added since the first page was read pushes the rest down a row: keep each once
        setRows((old) => { const had = skip ? old ?? [] : []; const ids = new Set(had.map((x) => x.id)); return [...had, ...r.data.rows.filter((x) => !ids.has(x.id))]; });
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setBusy(false));
  }, [path, key]);
  const given = !!first;
  useEffect(() => { if (!given) void load(0); }, [given, load]);
  return { rows, count, busy, error, load };
}

/** The states around a paged list: loading, failed, and "Load more". */
export function Paged<T extends { id: string }>({ page, what, children }: { page: ReturnType<typeof usePaged<T>>; what: string; children: (rows: T[]) => ReactNode }) {
  const { rows, count, busy, error, load } = page;
  return (
    <>
      {busy && !rows && <LinearProgress />}
      {error && <LoadError what={what} error={error} compact onRetry={() => void load(rows?.length ?? 0)} />}
      {rows && children(rows)}
      {rows && rows.length < count && (
        <Button size="small" disabled={busy} onClick={() => void load(rows.length)} sx={{ mt: 0.5 }}>
          {busy ? 'Loading…' : `Load more (${num(rows.length)} of ${num(count)})`}
        </Button>
      )}
    </>
  );
}
