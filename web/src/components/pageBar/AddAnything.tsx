import { useState } from 'react';
import {
  Box, Button, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader, Stack, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded';
import HelpOutlineRoundedIcon from '@mui/icons-material/HelpOutlineRounded';
import BeachAccessRoundedIcon from '@mui/icons-material/BeachAccessRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import { useNavigate } from 'react-router-dom';
import AddTaskDialog from '../AddTaskDialog';
import AddVisitDialog from '../AddVisitDialog';
import { toast } from '../toast';
import { addRequests } from './addItems';

const REQUEST_ICON: Record<string, JSX.Element> = {
  help: <HelpOutlineRoundedIcon />, leave: <BeachAccessRoundedIcon />, expense: <ReceiptLongRoundedIcon />,
};

/**
 * + Add, at the end of the page bar (owner, 2026-12-29: "Add an option to add any activity or task or
 * request from the bar easily please"). One press opens a sheet: a task or an activity is added here,
 * in its own dialog, and the page stays where it was; a request opens its page's own form. The sheet
 * and the dialogs are plain state, not steps of the history: Back leaves the page, as it did.
 */
export default function AddAnything({ menuPaths }: { menuPaths: ReadonlySet<string> }) {
  const nav = useNavigate();
  const [sheet, setSheet] = useState(false);
  const [open, setOpen] = useState<'task' | 'activity' | null>(null);
  const requests = addRequests(menuPaths);
  const pick = (what: 'task' | 'activity') => { setSheet(false); setOpen(what); };
  const row = { minHeight: 56, borderRadius: 2 };

  return (
    <>
      <Button variant="contained" onClick={() => setSheet(true)} aria-haspopup="dialog" startIcon={<AddRoundedIcon />}
        sx={{ flexShrink: 0, minHeight: 40, borderRadius: 999, px: 1.75, textTransform: 'none', fontWeight: 800, fontSize: 15 }}>
        Add
      </Button>
      <Drawer anchor="bottom" open={sheet} onClose={() => setSheet(false)}
        PaperProps={{ sx: { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '88vh' } }}>
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Add</Typography>
          <IconButton aria-label="Close" onClick={() => setSheet(false)}><CloseRoundedIcon /></IconButton>
        </Stack>
        <Box sx={{ overflowY: 'auto', p: 1, pb: 2 }}>
          <List disablePadding aria-label="What to add">
            <ListItemButton sx={row} onClick={() => pick('task')}>
              <ListItemIcon><AddTaskRoundedIcon color="primary" /></ListItemIcon>
              <ListItemText primary="Task" secondary="For you or a colleague, with a due date"
                primaryTypographyProps={{ fontWeight: 700, fontSize: 16 }} />
            </ListItemButton>
            <ListItemButton sx={row} onClick={() => pick('activity')}>
              <ListItemIcon><DirectionsCarRoundedIcon color="primary" /></ListItemIcon>
              <ListItemText primary="Activity" secondary="A visit, a call or a text to an agency, or an agency that came to us"
                primaryTypographyProps={{ fontWeight: 700, fontSize: 16 }} />
            </ListItemButton>
            {requests.length > 0 && (
              <>
                <Divider sx={{ my: 1 }} />
                <ListSubheader disableSticky sx={{ lineHeight: '32px', bgcolor: 'transparent', fontWeight: 800 }}>Request</ListSubheader>
                {requests.map((r) => (
                  <ListItemButton key={r.key} sx={row} onClick={() => { setSheet(false); nav(r.to); }}>
                    <ListItemIcon>{REQUEST_ICON[r.key]}</ListItemIcon>
                    <ListItemText primary={r.label} secondary={r.hint} primaryTypographyProps={{ fontWeight: 700, fontSize: 16 }} />
                  </ListItemButton>
                ))}
              </>
            )}
          </List>
        </Box>
      </Drawer>
      {/* made only when asked for: the bar is on every page, and the dialogs read their lists as they open */}
      {open === 'task' && <AddTaskDialog open onClose={() => setOpen(null)} onCreated={() => toast.success('Task added.')} />}
      {open === 'activity' && <AddVisitDialog open onCancel={() => setOpen(null)} onSaved={() => setOpen(null)} />}
    </>
  );
}
