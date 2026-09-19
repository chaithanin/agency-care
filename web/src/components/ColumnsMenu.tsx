import { useState } from 'react';
import {
  Button, Menu, MenuItem, Checkbox, ListItemText, IconButton, Divider, Box, Typography, Tooltip,
} from '@mui/material';
import ViewColumnRoundedIcon from '@mui/icons-material/ViewColumnRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import type { ColumnDef } from '../hooks/useTablePrefs';

// Columns control (#9): show/hide + reorder columns. Pairs with useTablePrefs.
interface Props {
  columns: ColumnDef[];       // ordered
  isVisible: (key: string) => boolean;
  toggle: (key: string) => void;
  move: (key: string, dir: -1 | 1) => void;
  reset: () => void;
  size?: 'small' | 'medium';
}

export default function ColumnsMenu({ columns, isVisible, toggle, move, reset, size = 'small' }: Props) {
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  return (
    <>
      <Button size={size} variant="outlined" startIcon={<ViewColumnRoundedIcon />} onClick={(e) => setAnchor(e.currentTarget)}>
        Columns
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}
        PaperProps={{ sx: { width: 280, borderRadius: 2 } }}>
        <Box sx={{ px: 2, py: 0.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="caption" color="text.secondary">Show &amp; reorder columns</Typography>
          <Button size="small" onClick={reset}>Reset</Button>
        </Box>
        <Divider />
        {columns.map((c, i) => (
          <MenuItem key={c.key} dense disableRipple sx={{ pr: 1 }}>
            <Checkbox edge="start" size="small" checked={isVisible(c.key)} disabled={c.alwaysVisible}
              onChange={() => toggle(c.key)} sx={{ py: 0.25 }} />
            <ListItemText primary={c.label} primaryTypographyProps={{ variant: 'body2', noWrap: true }} />
            <Tooltip title="Move up"><span>
              <IconButton size="small" aria-label={`Move ${c.label} up`} disabled={i === 0} onClick={() => move(c.key, -1)}><ArrowUpwardRoundedIcon sx={{ fontSize: 15 }} /></IconButton>
            </span></Tooltip>
            <Tooltip title="Move down"><span>
              <IconButton size="small" aria-label={`Move ${c.label} down`} disabled={i === columns.length - 1} onClick={() => move(c.key, 1)}><ArrowDownwardRoundedIcon sx={{ fontSize: 15 }} /></IconButton>
            </span></Tooltip>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
