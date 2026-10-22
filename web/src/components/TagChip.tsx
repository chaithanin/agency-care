import { Chip, Tooltip } from '@mui/material';
import { tagTextColor, UNKNOWN_TAG_COLOR } from '../api/tags';

/**
 * One tag, drawn the same way everywhere.
 *
 * The leads list used to draw each tag as an anonymous 3px bar — a colour with no name, so a reader
 * could tell a lead had tags but never which ones — and the deal cards coloured five names from a
 * hard-coded map and everything else grey. This is the one chip both use.
 *
 * A name with no definition keeps its grey and says so on hover, rather than being hidden: it is
 * still what somebody typed on that record.
 */
export default function TagChip({
  label, color, size = 'small', onDelete, title, chipProps,
}: {
  label: string;
  color?: string;
  size?: 'small' | 'medium';
  onDelete?: () => void;
  title?: string;
  /** For an Autocomplete's `renderTags`, which hands out its own props (including onDelete). */
  chipProps?: Record<string, unknown>;
}) {
  const bg = color || UNKNOWN_TAG_COLOR;
  const fg = tagTextColor(bg);
  const unknown = !color;
  const chip = (
    <Chip
      label={label}
      size={size}
      onDelete={onDelete}
      sx={{
        bgcolor: bg,
        color: fg,
        height: size === 'small' ? 20 : 24,
        fontSize: size === 'small' ? 11 : 13,
        fontWeight: 600,
        '& .MuiChip-label': { px: 0.75 },
        '& .MuiChip-deleteIcon': { color: fg, opacity: 0.7, '&:hover': { color: fg, opacity: 1 } },
      }}
      {...chipProps}
    />
  );
  const tip = title ?? (unknown ? `"${label}" is not in the tag list yet` : '');
  return tip ? <Tooltip title={tip}>{chip}</Tooltip> : chip;
}
