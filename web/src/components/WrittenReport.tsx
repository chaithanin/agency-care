import { useLayoutEffect, useRef, useState } from 'react';
import { Box, Link, Typography } from '@mui/material';
import { queryWords } from '../utils/textMatch';

/**
 * What a seller wrote about an activity, in a list (2026-12-08: "in every report of the system we
 * need to see the report of the seller text").
 *
 * The text comes ready from the server (api/src/common/written-report.ts): one line per box of the
 * report, so line breaks are kept. A long one is cut after a few lines with "Show more" - shown only
 * when something really is cut off. While a search is on, a text that holds one of the words opens by
 * itself: a row that matched on words nobody can see looks like a wrong result.
 */
export default function WrittenReport({ text, lines = 3, query = '', empty = 'Nothing written yet', fontSize = '1rem' }: {
  text?: string | null;
  lines?: number;
  /** The search above the list. */
  query?: string;
  empty?: string;
  /** The report is what the row is read for, so it has the size of body text (2026-12-08). */
  fontSize?: number | string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const value = (text ?? '').trim();
  const words = queryWords(query);
  const found = !!value && words.some((w) => value.toLowerCase().includes(w));
  const full = open || found;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || full) return undefined;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    // a column that becomes narrower cuts a text that fitted before
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [value, lines, full]);

  if (!value) return <Typography component="span" sx={{ fontSize, color: 'text.disabled' }}>{empty}</Typography>;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box ref={box} sx={{
        fontSize, lineHeight: 1.45, color: 'text.primary', whiteSpace: 'pre-line', overflowWrap: 'anywhere',
        ...(full ? {} : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
      }}>
        {value}
      </Box>
      {(cut || open) && !found && (
        // the row itself opens the record, so this click must stay here
        <Link component="button" type="button" underline="hover" aria-expanded={open}
          onClick={(e) => { e.stopPropagation(); e.preventDefault(); setOpen((o) => !o); }}
          sx={{ fontSize: 14, fontWeight: 600, py: 0.25 }}>
          {open ? 'Show less' : 'Show more'}
        </Link>
      )}
    </Box>
  );
}
