import { Box, Tooltip, Typography } from '@mui/material';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import { delta, deltaTone, type GoodDirection } from '../utils/comparePeriod';

/**
 * The one way this app draws "and how does that compare?" (owner, 2026-10-06).
 *
 * It takes the two raw figures rather than a pre-computed percentage, so the three cases that are
 * not a percentage cannot be flattened into one on the way in:
 *
 *   - nothing before, something now  → the absolute change, and "none in the compared period"
 *   - nothing either time            → "none either period", not "0%"
 *   - not measured on one side       → "not measured", never "0"
 *
 * Colour follows `good`, not the arrow. Average response time rising is bad news, and a chip that
 * painted every rise green would congratulate the team for getting slower. `good="none"` leaves a
 * figure uncoloured, which is the right answer for a count that is neither good nor bad.
 */
export default function DeltaChip({
  now, before, good, format = (n) => n.toLocaleString(), comparedLabel, dense = false,
}: {
  now: number | null | undefined;
  before: number | null | undefined;
  /** Which direction is better for THIS figure. */
  good: GoodDirection;
  /** How to render the absolute change — seconds, money, a plain count. */
  format?: (n: number) => string;
  /** The period being compared against, named in the tooltip so it is never a guess. */
  comparedLabel?: string;
  dense?: boolean;
}) {
  const d = delta(now, before);
  const tone = deltaTone(d, good);

  const color = tone === 'good' ? 'success.main' : tone === 'bad' ? 'error.main' : 'text.secondary';
  const Icon = d.direction === 'up' ? ArrowUpwardRoundedIcon
    : d.direction === 'down' ? ArrowDownwardRoundedIcon
      : RemoveRoundedIcon;

  let text: string;
  let why: string;
  if (d.note === 'missing') {
    text = 'not measured';
    why = 'One of the two periods has no figure for this, so there is nothing to compare.';
  } else if (d.note === 'both-zero') {
    text = 'none either period';
    why = 'Zero both times — a percentage would be meaningless.';
  } else if (d.note === 'from-zero') {
    text = `+${format(Math.abs(d.change ?? 0))}`;
    why = 'There were none in the compared period, so this is not a percentage increase.';
  } else if (d.direction === 'flat') {
    text = 'no change';
    why = 'Identical in both periods.';
  } else {
    const sign = (d.pct ?? 0) > 0 ? '+' : '−';
    text = `${sign}${Math.abs(d.pct ?? 0)}%`;
    why = `${d.direction === 'up' ? 'Up' : 'Down'} ${format(Math.abs(d.change ?? 0))} on the compared period.`;
  }

  const title = comparedLabel ? `${why} Compared with ${comparedLabel}.` : why;

  return (
    <Tooltip title={title}>
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, color, verticalAlign: 'middle' }}>
        {d.note === 'missing' || d.note === 'both-zero' ? null : (
          <Icon sx={{ fontSize: dense ? 12 : 14 }} />
        )}
        <Typography component="span" variant="caption"
          sx={{ fontWeight: 700, fontSize: dense ? 10.5 : 11.5, lineHeight: 1.2, color: 'inherit' }}>
          {text}
        </Typography>
      </Box>
    </Tooltip>
  );
}
