import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, List,
  ListItemButton, ListItemText, Stack, Typography,
} from '@mui/material';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';

/**
 * The first-visit-of-the-day summary of what is waiting (2026-10-10).
 *
 * It is handed the groups `PushBanner` has already built, rather than fetching anything itself:
 * one request for the two of them, and the popup can never disagree with the banner about what is
 * unread. See utils/dailyBrief.ts for when it opens and why dismissing does not mark anything read.
 *
 * Deliberately a summary and not a working surface: counts, the urgent items first, and one way
 * through to each. Anything that changes state — acknowledging, reading, clearing — stays in the
 * banner and the bell, so there is exactly one place where that happens.
 */

export type BriefSeverity = 'error' | 'warning' | 'info';

export interface BriefGroup {
  key: string;
  emoji: string;
  text: string;
  severity: BriefSeverity;
  items: { id: string; body: string; link?: string }[];
}

const SEV_COLOR: Record<BriefSeverity, string> = { error: '#DC2626', warning: '#D97706', info: '#2563EB' };
const SEV_LABEL: Record<BriefSeverity, string> = { error: 'Urgent', warning: 'Needs attention', info: 'Information' };

export interface DailyBriefDialogProps {
  open: boolean;
  total: number;
  groups: BriefGroup[];
  onClose: () => void;
  onOpenItem: (link: string) => void;
}

export default function DailyBriefDialog({ open, total, groups, onClose, onOpenItem }: DailyBriefDialogProps) {
  const urgent = groups.filter((g) => g.severity === 'error').reduce((n, g) => n + g.items.length, 0);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="daily-brief-title">
      <DialogTitle id="daily-brief-title" sx={{ pb: 1 }}>
        <Stack direction="row" alignItems="center" gap={1}>
          <NotificationsActiveIcon sx={{ color: urgent ? SEV_COLOR.error : SEV_COLOR.info }} />
          <Box>
            <Typography sx={{ fontWeight: 700, fontSize: 18 }}>Good morning</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
              {total} {total === 1 ? 'item' : 'items'} waiting
              {urgent > 0 ? ` · ${urgent} urgent` : ''}
            </Typography>
          </Box>
        </Stack>
      </DialogTitle>

      <Divider />

      <DialogContent sx={{ pt: 1.5 }}>
        <List disablePadding>
          {groups.map((g) => {
            // One item in the group: go straight to it. Several: the list in the banner is the
            // place to work through them, so this only says how many there are.
            const only = g.items.length === 1 ? g.items[0] : null;
            const link = only?.link;
            return (
              <ListItemButton
                key={g.key}
                disabled={!link}
                onClick={() => link && onOpenItem(link)}
                sx={{
                  borderLeft: '3px solid', borderColor: SEV_COLOR[g.severity],
                  borderRadius: '0 6px 6px 0', mb: 0.75, bgcolor: 'action.hover',
                  '&.Mui-disabled': { opacity: 1 },
                }}
              >
                <ListItemText
                  primary={
                    <Stack direction="row" alignItems="center" gap={0.75} sx={{ flexWrap: 'wrap' }}>
                      {g.emoji && <Box component="span">{g.emoji}</Box>}
                      <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{g.text}</Typography>
                      {g.items.length > 1 && (
                        <Chip size="small" label={g.items.length} sx={{ height: 18, fontSize: 11 }} />
                      )}
                    </Stack>
                  }
                  secondary={
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                      {only ? only.body : SEV_LABEL[g.severity]}
                    </Typography>
                  }
                />
              </ListItemButton>
            );
          })}
        </List>

        <Typography sx={{ fontSize: 12, color: 'text.disabled', mt: 1.5 }}>
          Nothing is marked as read by closing this — these stay in the banner and the bell until you
          deal with them. You will not see this again until tomorrow.
        </Typography>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button variant="contained" onClick={onClose}>Got it</Button>
      </DialogActions>
    </Dialog>
  );
}
