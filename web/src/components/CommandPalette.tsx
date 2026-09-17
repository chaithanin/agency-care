import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog, Box, InputBase, List, ListItemButton, ListItemIcon, ListItemText,
  Typography, CircularProgress, Chip, Divider,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import HandshakeRoundedIcon from '@mui/icons-material/HandshakeRounded';
import BusinessRoundedIcon from '@mui/icons-material/BusinessRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import BadgeRoundedIcon from '@mui/icons-material/BadgeRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import { IconButton, Tooltip } from '@mui/material';
import { api } from '../api/client';
import { getRecent, pushRecent, getFavorites, toggleFavorite, isFavorite } from '../utils/quickAccess';

export interface SearchHit {
  type: 'customer' | 'deal' | 'agency' | 'project' | 'user';
  id: string; title: string; subtitle: string; link: string;
}

const ICON: Record<SearchHit['type'], JSX.Element> = {
  customer: <PersonRoundedIcon fontSize="small" />,
  deal: <HandshakeRoundedIcon fontSize="small" />,
  agency: <BusinessRoundedIcon fontSize="small" />,
  project: <ApartmentRoundedIcon fontSize="small" />,
  user: <BadgeRoundedIcon fontSize="small" />,
};
const TYPE_LABEL: Record<SearchHit['type'], string> = {
  customer: 'Customer', deal: 'Deal', agency: 'Agency', project: 'Project', user: 'Sales',
};

export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<SearchHit[]>([]);
  const [favs, setFavs] = useState<SearchHit[]>([]);
  const [favTick, setFavTick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (open) { setQ(''); setHits([]); setActive(0); setRecent(getRecent() as SearchHit[]); setFavs(getFavorites() as SearchHit[]); }
  }, [open]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const term = q.trim();
    if (term.length < 2) { setHits([]); setLoading(false); return; }
    setLoading(true);
    timer.current = setTimeout(() => {
      api.get<SearchHit[]>('/search', { params: { q: term } })
        .then((r) => { setHits(r.data ?? []); setActive(0); })
        .catch(() => setHits([]))
        .finally(() => setLoading(false));
    }, 250);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [q]);

  // When idle (no query): show Favorites first, then Recent (deduped). favCount marks the split.
  const favCount = q.trim().length >= 2 ? 0 : favs.length;
  const list = useMemo(() => {
    if (q.trim().length >= 2) return hits;
    const favKeys = new Set(favs.map((f) => `${f.type}-${f.id}`));
    return [...favs, ...recent.filter((r) => !favKeys.has(`${r.type}-${r.id}`))];
  }, [q, hits, recent, favs]);

  const onStar = useCallback((e: React.MouseEvent, h: SearchHit) => {
    e.stopPropagation();
    toggleFavorite(h);
    setFavs(getFavorites() as SearchHit[]);
    setFavTick((t) => t + 1);
  }, []);

  const go = useCallback((hit: SearchHit) => {
    pushRecent(hit);
    onClose();
    navigate(hit.link);
  }, [navigate, onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && list[active]) { e.preventDefault(); go(list[active]); }
  };

  const showingRecent = q.trim().length < 2;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm"
      PaperProps={{ sx: { position: 'fixed', top: 72, m: 0, borderRadius: 3, overflow: 'hidden' } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
        <SearchRoundedIcon color="action" />
        <InputBase autoFocus fullWidth placeholder="Search customers, deals, agencies, projects, sales…"
          value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} sx={{ fontSize: 16 }}
          inputProps={{ 'aria-label': 'Search customers, deals, agencies, projects and sales' }} />
        {loading && <CircularProgress size={18} aria-label="Searching" />}
        <Chip size="small" label="Esc" variant="outlined" onClick={onClose} sx={{ height: 20, fontSize: 10 }} />
      </Box>

      <Box sx={{ maxHeight: '60vh', overflowY: 'auto' }}>
        {list.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            <Typography variant="body2">
              {showingRecent ? 'Type to search across the whole CRM.' : (loading ? 'Searching…' : 'No results.')}
            </Typography>
          </Box>
        ) : (
          <List dense disablePadding>
            {list.map((h, i) => {
              const fav = isFavorite(h.type, h.id); // favTick keeps this fresh
              return (
                <Box key={`${h.type}-${h.id}-${favTick}`}>
                  {showingRecent && i === 0 && favCount > 0 && (
                    <Typography variant="caption" color="text.secondary" sx={{ px: 2, pt: 1, display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <StarRoundedIcon sx={{ fontSize: 14, color: '#F5A623' }} /> Favorites
                    </Typography>
                  )}
                  {showingRecent && i === favCount && list.length > favCount && (
                    <Typography variant="caption" color="text.secondary" sx={{ px: 2, pt: 1, display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <HistoryRoundedIcon sx={{ fontSize: 14 }} /> Recently opened
                    </Typography>
                  )}
                  <ListItemButton selected={i === active}
                    onMouseEnter={() => setActive(i)} onClick={() => go(h)} sx={{ px: 2 }}>
                    <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>{ICON[h.type]}</ListItemIcon>
                    <ListItemText primary={h.title} secondary={h.subtitle}
                      primaryTypographyProps={{ noWrap: true, fontWeight: 600 }}
                      secondaryTypographyProps={{ noWrap: true, variant: 'caption' }} />
                    <Chip size="small" variant="outlined" label={TYPE_LABEL[h.type]} sx={{ height: 20, fontSize: 10, mr: 0.5 }} />
                    <Tooltip title={fav ? 'Remove from favorites' : 'Add to favorites'}>
                      <IconButton size="small" aria-label={fav ? `Remove ${h.title} from favorites` : `Add ${h.title} to favorites`} onClick={(e) => onStar(e, h)}
                        sx={{ color: fav ? '#F5A623' : 'text.disabled' }}>
                        {fav ? <StarRoundedIcon fontSize="small" /> : <StarBorderRoundedIcon fontSize="small" />}
                      </IconButton>
                    </Tooltip>
                  </ListItemButton>
                </Box>
              );
            })}
          </List>
        )}
      </Box>
      <Divider />
      <Box sx={{ px: 2, py: 0.75, display: 'flex', gap: 1.5, color: 'text.disabled' }}>
        <Typography variant="caption">↑↓ navigate</Typography>
        <Typography variant="caption">↵ open</Typography>
        <Typography variant="caption">⌘/Ctrl + K to toggle</Typography>
      </Box>
    </Dialog>
  );
}
