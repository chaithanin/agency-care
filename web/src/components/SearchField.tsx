import { useMemo, useState } from 'react';
import { IconButton, InputAdornment, TextField, Tooltip } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';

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

export function useTextFilter<T>(fields: SearchableFields<T>, initial = '') {
  const [query, setQuery] = useState(initial);

  const filter = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // No query means no filtering at all — returning the same array keeps referential equality for
    // anything downstream that memoises on it.
    if (!words.length) return (rows: T[]) => rows;
    return (rows: T[]) => rows.filter((row) => {
      const hay = fields(row).filter((v) => v !== null && v !== undefined && v !== '')
        .join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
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
