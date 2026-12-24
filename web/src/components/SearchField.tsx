import { useMemo } from 'react';
import { usePageState } from '../hooks/usePageState';
import {
  Box, Button, IconButton, InputAdornment, TableCell, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import SearchOffIcon from '@mui/icons-material/SearchOff';
import { queryWords, textMatches } from '../utils/textMatch';

/**
 * One search box, and one way of matching (owner, stage 2 of the 137 requests).
 *
 * "A search box on every page" is the last of the repeated asks. Written page by page it becomes a
 * dozen boxes that each match slightly differently — one does a plain `includes`, another splits on
 * spaces, another is case-sensitive by accident — and a person who learns one learns nothing about
 * the next. So the matching lives here, and a page says only which fields of a row are searchable.
 *
 *   const { query, setQuery, filter } = useTextFilter<Row>((r) => [r.name, r.code, r.phone]);
 *   const rows = filter(allRows);
 *   <SearchField value={query} onChange={setQuery} placeholder="Search name, code or phone" />
 *
 * EVERY WORD MUST MATCH, each anywhere in the row. "anna bkk" finds Anna in Bangkok whichever order
 * the fields are in, which is how the existing boxes on Plans, Deals and the focus list already
 * behave — this follows them rather than inventing a third behaviour.
 */

/** Pull the searchable text out of one row. Nulls and numbers are fine; they are cleaned here. */
export type SearchableFields<T> = (row: T) => (string | number | null | undefined)[];

/**
 * `name` (`'<page>.q'`) keeps the search with the page for Back, Forward and a reload
 * (hooks/usePageState, 2026-12-24); without one — a dialog's box — it starts empty each time.
 */
export function useTextFilter<T>(fields: SearchableFields<T>, initial = '', name?: string) {
  const [query, setQuery] = usePageState(name ?? '', initial, { remember: !!name });

  const filter = useMemo(() => {
    // No query means no filtering at all — returning the same array keeps referential equality for
    // anything downstream that memoises on it.
    if (!queryWords(query).length) return (rows: T[]) => rows;
    // The rule itself lives in utils/textMatch.ts, so a page that is not a plain table (the agency
    // timeline) matches exactly as this box does.
    return (rows: T[]) => rows.filter((row) => textMatches(fields(row), query));
  }, [query, fields]);

  return { query, setQuery, filter, active: query.trim().length > 0 };
}

export default function SearchField({
  value, onChange, placeholder = 'Search', width = 260, size = 'small', autoFocus = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  width?: number | string;
  size?: 'small' | 'medium';
  autoFocus?: boolean;
}) {
  return (
    <TextField
      size={size}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoFocus={autoFocus}
      inputProps={{ 'aria-label': placeholder }}
      sx={{ minWidth: width, maxWidth: '100%' }}
      InputProps={{
        startAdornment: (
          <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
        ),
        // Clearing is a click, not a hunt for the backspace key — and it only appears when there is
        // something to clear, so the box does not look like it has a stray button in it.
        endAdornment: value ? (
          <InputAdornment position="end">
            <Tooltip title="Clear">
              <IconButton size="small" aria-label="Clear search" onClick={() => onChange('')}>
                <ClearIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </InputAdornment>
        ) : undefined,
      }}
    />
  );
}

/**
 * The row to show when the list has records but the query matches none of them.
 *
 * Without it the table body is simply empty, which reads like "there is nothing here" rather than
 * "nothing here matches what you typed" — two very different things to tell someone looking for a
 * record they are sure exists. The counter next to the box says "0 of 37"; this says it where the
 * person is actually looking, and gives them the way back.
 */
export function NoMatchRow({ query, cols, what = 'row', onClear }: {
  query: string;
  cols: number;
  /** Singular noun for the records in this table: "agency", "request", "task". */
  what?: string;
  onClear: () => void;
}) {
  return (
    <TableRow>
      <TableCell colSpan={cols} sx={{ py: 5, textAlign: 'center', borderBottom: 'none' }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
          <SearchOffIcon sx={{ fontSize: 34, color: 'text.disabled' }} />
          <Typography variant="body2" color="text.secondary">
            No {what} matches “{query}”
          </Typography>
          <Button size="small" onClick={onClear}>Clear search</Button>
        </Box>
      </TableCell>
    </TableRow>
  );
}
