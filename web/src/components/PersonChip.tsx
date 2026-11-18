import { Avatar, Box, Stack, Tooltip, Typography } from '@mui/material';

/**
 * A staff member's face beside their name (owner, 2026-10-02 — stage 2).
 *
 * Management asked for this on every report. It was on Seller Performance and nowhere else, and
 * each page that showed a name drew it differently, so the same person looked like two people
 * depending on the screen. This is the one way to draw them.
 *
 * Nobody has to have a photo: without one the initials show on a muted circle, which is what the
 * Seller Performance page already did. A name that is missing reads as a dash rather than an empty
 * circle, because a blank avatar looks like a person whose photo failed to load.
 *
 *   <PersonChip name={row.saleName} photoUrl={row.salePhotoUrl} />
 */

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = [...words[0]][0] ?? '';
  const last = words.length > 1 ? [...words[words.length - 1]][0] ?? '' : '';
  return (first + last).toUpperCase();
}

export default function PersonChip({
  name, photoUrl, size = 24, dense = false, title, sub, bold = false, inline = false, variant = 'body2', color,
}: {
  name?: string | null;
  photoUrl?: string | null;
  /** Diameter in px. 24 suits a table row; 32 suits a card header. */
  size?: number;
  /** Hide the name and show only the face — for a tight column. */
  dense?: boolean;
  /** Extra line in the tooltip, e.g. the person's role on this record. */
  title?: string;
  /** A quieter second line under the name — the staff code, a position, a team. */
  sub?: string | null;
  /** The reports put the name in semibold; the deal tables do not. */
  bold?: boolean;
  /** Sit inside a line of text ("Assigned to: [face] Name") instead of starting a block. */
  inline?: boolean;
  /** The name's text style, to match the line it sits in. */
  variant?: 'body1' | 'body2' | 'caption' | 'subtitle2' | 'inherit';
  color?: string;
}) {
  const label = (name ?? '').trim();
  if (!label) return <Typography variant={variant} color="text.disabled" component={inline ? 'span' : 'p'}>—</Typography>;

  const face = (
    <Avatar
      src={photoUrl || undefined}
      alt=""
      sx={{ width: size, height: size, fontSize: Math.round(size * 0.44), bgcolor: 'grey.300', color: 'text.secondary' }}
    >
      {initialsOf(label)}
    </Avatar>
  );

  if (dense) {
    // The name still has to reach a screen reader, so it goes in the tooltip and the aria-label
    // rather than being dropped.
    return (
      <Tooltip title={title ? `${label} · ${title}` : label}>
        <span aria-label={label}>{face}</span>
      </Tooltip>
    );
  }

  if (inline) {
    return (
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, verticalAlign: 'middle', maxWidth: '100%' }}>
        {face}
        <Typography component="span" variant={variant} color={color} fontWeight={bold ? 600 : undefined} noWrap
          title={title ? `${label} · ${title}` : label}>
          {label}
        </Typography>
      </Box>
    );
  }

  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
      {face}
      <Box sx={{ minWidth: 0 }}>
        <Typography variant={variant} color={color} fontWeight={bold ? 600 : undefined} noWrap
          title={title ? `${label} · ${title}` : label}>
          {label}
        </Typography>
        {sub ? <Typography variant="caption" color="text.secondary" noWrap display="block">{sub}</Typography> : null}
      </Box>
    </Stack>
  );
}
