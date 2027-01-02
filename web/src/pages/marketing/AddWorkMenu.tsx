import type { ReactNode } from 'react';
import {
  Box, Divider, Drawer, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Popover, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';

export interface AddWorkAction {
  key: string; label: string; icon: ReactNode; onClick: () => void;
  /** Why it cannot be done here; shown under it, and the row does nothing. */
  disabled?: string;
}
export interface AddWorkLine {
  key: string; label: string; sub?: string;
  /** Its category's colour: a dot before the name (dashed: planned, its card not made yet). */
  color?: string; planned?: boolean; onClick: () => void;
  /** Its cover, after the name's dot, where it has one (owner, 2026-12-31: every uploaded file shows). */
  cover?: ReactNode;
}

/**
 * The small menu a calendar day or a position card opens (owner, 2027-01-01: "if I click in the day
 * of the month it will open for me to add task or plan"): what can be added there, then the work of
 * the active repeat plans already there, each one tap. A sheet from the bottom on a phone, with rows a
 * finger can hit; a small menu beside what was pressed on a larger screen.
 */
export default function AddWorkMenu({ anchorEl, open, onClose, title, subtitle, actions, work = [], workTitle, workEmpty }: {
  anchorEl: HTMLElement | null; open: boolean; onClose: () => void; title: string; subtitle?: string;
  actions: AddWorkAction[]; work?: AddWorkLine[]; workTitle?: string;
  /** Said under the work's title when there is none (left out: the title is not drawn either). */
  workEmpty?: string;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const run = (f: () => void) => () => { onClose(); f(); };

  const body = (
    <Box sx={{ width: phone ? '100%' : 340, maxHeight: phone ? '75vh' : 480, overflowY: 'auto', pb: phone ? 'max(8px, env(safe-area-inset-bottom))' : 0.5 }}>
      {phone && <Box aria-hidden sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: 'divider', mx: 'auto', mt: 1 }} />}
      <Box sx={{ px: 2, pt: phone ? 1 : 1.5, pb: 0.5 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.3 }}>{title}</Typography>
        {subtitle && <Typography variant="caption" color="text.secondary" display="block">{subtitle}</Typography>}
      </Box>
      <List dense={!phone} disablePadding>
        {actions.map((a) => (
          <ListItemButton key={a.key} onClick={a.disabled ? undefined : run(a.onClick)} aria-disabled={!!a.disabled}
            sx={{ minHeight: 48, px: 2, opacity: a.disabled ? 0.55 : 1, cursor: a.disabled ? 'default' : 'pointer' }}>
            <ListItemIcon sx={{ minWidth: 38, color: 'primary.main' }}>{a.icon}</ListItemIcon>
            <ListItemText primary={a.label} secondary={a.disabled} primaryTypographyProps={{ fontWeight: 700 }} />
          </ListItemButton>
        ))}
      </List>
      {(work.length > 0 || workEmpty) && (
        <>
          <Divider sx={{ my: 0.5 }} />
          <List dense disablePadding subheader={workTitle ? <ListSubheader disableSticky sx={{ lineHeight: '32px', bgcolor: 'transparent', fontWeight: 800 }}>{workTitle}</ListSubheader> : undefined}>
            {work.map((w) => (
              <ListItemButton key={w.key} onClick={run(w.onClick)} sx={{ minHeight: 44, px: 2 }}>
                <ListItemIcon sx={{ minWidth: 24 }}>
                  <Box aria-hidden sx={{
                    width: 12, height: 12, borderRadius: '50%',
                    ...(w.planned ? { border: '2px dashed', borderColor: w.color ?? 'text.disabled', bgcolor: w.color ? alpha(w.color, 0.16) : undefined } : { bgcolor: w.color ?? 'text.disabled' }),
                  }} />
                </ListItemIcon>
                {w.cover && <Box sx={{ mr: 1, display: 'flex' }}>{w.cover}</Box>}
                <ListItemText primary={w.label} secondary={w.sub} primaryTypographyProps={{ noWrap: true, fontWeight: 600 }} secondaryTypographyProps={{ noWrap: true }} />
              </ListItemButton>
            ))}
            {!work.length && workEmpty && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, pb: 1 }}>{workEmpty}</Typography>}
          </List>
        </>
      )}
    </Box>
  );

  return phone ? (
    <Drawer anchor="bottom" open={open} onClose={onClose}
      PaperProps={{ sx: { borderTopLeftRadius: 16, borderTopRightRadius: 16 }, role: 'dialog', 'aria-label': title }}>
      {body}
    </Drawer>
  ) : (
    <Popover open={open && !!anchorEl} anchorEl={anchorEl} onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}
      slotProps={{ paper: { role: 'dialog', 'aria-label': title, sx: { borderRadius: 2 } } }}>
      {body}
    </Popover>
  );
}
