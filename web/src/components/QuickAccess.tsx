import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Paper, Box, Typography, Chip, Stack, Tooltip } from '@mui/material';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import { getFavorites, getRecent, getShortcuts, QuickItem, Shortcut } from '../utils/quickAccess';
import { useAuth } from '../auth/AuthContext';
import { isAboveSales } from '../auth/roleAccess';

/** Home widget: pinned shortcuts (#8) + favorites (#6) + recently opened (#7). */
export default function QuickAccess() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // Mirror App.tsx's route split so shortcut links land on routes that exist for this role.
  const isManager = isAboveSales(user);
  const [favs, setFavs] = useState<QuickItem[]>([]);
  const [recent, setRecent] = useState<QuickItem[]>([]);
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);

  useEffect(() => {
    const refresh = () => { setFavs(getFavorites()); setRecent(getRecent()); setShortcuts(getShortcuts(isManager)); };
    refresh();
    window.addEventListener('ac-quickaccess-change', refresh);
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('ac-quickaccess-change', refresh); window.removeEventListener('focus', refresh); };
  }, [isManager]);

  const Section = ({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) => (
    <Box sx={{ mb: 1 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5 }}>
        {icon} {label}
      </Typography>
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>{children}</Stack>
    </Box>
  );

  return (
    <Paper variant="outlined" sx={{ p: 1.75, mb: 2, borderRadius: 3 }}>
      <Section icon={<PushPinRoundedIcon sx={{ fontSize: 15 }} />} label="Shortcuts">
        {shortcuts.map((s) => (
          <Chip key={s.link} label={`${s.icon ?? ''} ${s.label}`} onClick={() => navigate(s.link)}
            sx={{ cursor: 'pointer', fontWeight: 600, height: 38, fontSize: 14, borderRadius: 2.5, '& .MuiChip-label': { px: 1.75 } }} />
        ))}
        <Tooltip title="Press Ctrl/⌘ + K to search anything">
          <Chip icon={<span style={{ fontSize: 13, paddingLeft: 4 }}>⌘K</span>} label="Search" variant="outlined"
            onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}
            sx={{ cursor: 'pointer', height: 38, fontSize: 14, borderRadius: 2.5, '& .MuiChip-label': { px: 1.5 } }} />
        </Tooltip>
      </Section>

      {favs.length > 0 && (
        <Section icon={<StarRoundedIcon sx={{ fontSize: 15, color: '#F5A623' }} />} label="Favorites">
          {favs.map((f) => (
            <Chip key={`${f.type}-${f.id}`} label={f.title} onClick={() => navigate(f.link)}
              variant="outlined" sx={{ cursor: 'pointer' }}
              icon={<StarRoundedIcon sx={{ fontSize: 15, color: '#F5A623' }} />} />
          ))}
        </Section>
      )}

      {recent.length > 0 && (
        <Section icon={<HistoryRoundedIcon sx={{ fontSize: 15 }} />} label="Recently opened">
          {recent.slice(0, 8).map((r) => (
            <Chip key={`${r.type}-${r.id}`} label={r.title} size="small" onClick={() => navigate(r.link)}
              variant="outlined" sx={{ cursor: 'pointer' }} />
          ))}
        </Section>
      )}
    </Paper>
  );
}
