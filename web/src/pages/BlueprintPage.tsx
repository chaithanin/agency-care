import { useState } from 'react';
import {
  Box, Typography, Grid, Card, CardActionArea, CardContent, Chip, Stack,
  Dialog, AppBar, Toolbar, IconButton, Button, Tooltip,
} from '@mui/material';
import {
  HubRounded, AutoModeRounded, InsightsRounded, LeaderboardRounded,
  OpenInNewRounded, CloseRounded, LaunchRounded,
} from '@mui/icons-material';

interface Doc {
  file: string;
  title: string;
  subtitle: string;
  tag: string;
  color: string;
  icon: React.ReactNode;
  points: string[];
}

const DOCS: Doc[] = [
  {
    file: 'operating-system.html',
    title: 'GTG Operating System',
    subtitle: 'Company master plan — build plan, blueprint, automations, live dashboard, meetings & marketing routing',
    tag: 'Master Plan',
    color: '#A6741F',
    icon: <HubRounded />,
    points: ['7 modules blueprint', 'IT build map (7 layers)', 'Daily meeting agendas', 'Marketing request routing'],
  },
  {
    file: 'automation-plan-1.html',
    title: 'Automation Plan — Part 1',
    subtitle: 'Agency & Customer CRM automation — pipeline, onboarding, follow-up, inquiries, inventory & reports',
    tag: 'Automation',
    color: '#2D6CA2',
    icon: <AutoModeRounded />,
    points: ['6-stage agency pipeline', '7-phase onboarding', '10-minute response rule', 'Self-writing reports'],
  },
  {
    file: 'automation-plan-2.html',
    title: 'Automation Plan — Part 2',
    subtitle: 'Live dashboard & smart follow-up — request tracking, one-tap sending & seller playbooks',
    tag: 'Automation',
    color: '#6A5099',
    icon: <InsightsRounded />,
    points: ['Live activities dashboard', 'Request tracker', 'One-tap send materials', 'Action playbooks by stage'],
  },
  {
    file: 'seller-performance.html',
    title: 'Seller Performance & Schedule',
    subtitle: 'Per-seller weekly & monthly plan, KPIs, funnel, target vs. actual and team leaderboard',
    tag: 'Dashboard',
    color: '#1C7A62',
    icon: <LeaderboardRounded />,
    points: ['Weekly / monthly plan', 'Target vs. actual', 'Customer funnel', 'Seller leaderboard'],
  },
];

const BASE = '/blueprints/';

export default function BlueprintPage() {
  const [open, setOpen] = useState<Doc | null>(null);

  return (
    <Box p={3}>
      <Box mb={0.5}>
        <Typography variant="h5" fontWeight={800}>Company Blueprint</Typography>
        <Typography variant="body2" color="text.secondary">
          GTG company system blueprint — Operating System, Automation Plans, and Seller Performance
        </Typography>
      </Box>

      <Grid container spacing={2} mt={0.5}>
        {DOCS.map((d) => (
          <Grid item xs={12} sm={6} key={d.file}>
            <Card
              variant="outlined"
              sx={{ borderRadius: 3, height: '100%', borderTop: `4px solid ${d.color}`, overflow: 'hidden' }}
            >
              <CardActionArea onClick={() => setOpen(d)} sx={{ height: '100%', alignItems: 'stretch' }}>
                <CardContent sx={{ p: 2.5 }}>
                  <Stack direction="row" spacing={1.5} alignItems="center" mb={1}>
                    <Box
                      sx={{
                        width: 44, height: 44, borderRadius: 2, flexShrink: 0,
                        bgcolor: d.color, color: '#fff',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      {d.icon}
                    </Box>
                    <Box flex={1} minWidth={0}>
                      <Typography fontWeight={700} lineHeight={1.2}>{d.title}</Typography>
                      <Chip label={d.tag} size="small" sx={{ mt: 0.5, bgcolor: `${d.color}22`, color: d.color, fontWeight: 700, fontSize: 10, height: 18 }} />
                    </Box>
                    <Tooltip title="Open in new tab">
                      <IconButton
                        size="small"
                        component="a"
                        href={BASE + d.file}
                        target="_blank"
                        rel="noopener"
                        aria-label="Open in new tab"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <OpenInNewRounded fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                  <Typography variant="body2" color="text.secondary" mb={1.5}>{d.subtitle}</Typography>
                  <Stack direction="row" flexWrap="wrap" gap={0.7}>
                    {d.points.map((p) => (
                      <Chip key={p} label={p} size="small" variant="outlined" sx={{ fontSize: 11 }} />
                    ))}
                  </Stack>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* In-app fullscreen viewer */}
      <Dialog fullScreen open={!!open} onClose={() => setOpen(null)}>
        <AppBar sx={{ position: 'relative', bgcolor: open?.color ?? 'primary.main' }} elevation={0}>
          <Toolbar variant="dense">
            <Typography sx={{ flex: 1, fontWeight: 700 }}>{open?.title}</Typography>
            {open && (
              <Button
                color="inherit"
                size="small"
                startIcon={<LaunchRounded />}
                component="a"
                href={BASE + open.file}
                target="_blank"
                rel="noopener"
              >
                New tab
              </Button>
            )}
            <Tooltip title="Close">
              <IconButton color="inherit" onClick={() => setOpen(null)} edge="end" aria-label="Close">
                <CloseRounded />
              </IconButton>
            </Tooltip>
          </Toolbar>
        </AppBar>
        {open && (
          <Box component="iframe" src={BASE + open.file} title={open.title}
            sx={{ flex: 1, width: '100%', height: '100%', border: 0 }} />
        )}
      </Dialog>
    </Box>
  );
}
