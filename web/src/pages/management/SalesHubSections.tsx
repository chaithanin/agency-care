import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Button, Chip, IconButton, List, ListItemButton, ListItemText, Paper, Stack, Tooltip, Typography,
} from '@mui/material';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import LoadError from '../../components/LoadError';
import { ListSkeleton } from '../../components/Skeletons';
import { formatDate } from '../../utils/format';
import { businessToday } from '../../utils/today';
import { BIG } from './mgmt';
import { useMgmtSearch } from './MgmtSearchBar';
import {
  type HubRow, type HubSection, sectionFrom, sectionRequest, sectionRows, sectionsFor, templateCampaigns, templateRows,
} from './salesHub';
import { ExportOnly } from '../../auth/exportAccess';

/**
 * The sales team's other shelves on Sales Team Tasks (owner, 2026-12-15, #13) - Files, Memo SOP,
 * Booking, Marketing materials, Meetings, Announcements, Text templates, Management request. Which
 * ones a person is offered, what each reads and where it opens: salesHub.ts. One is open at a time,
 * named in the address (`?section=`), and its rows are read only when it is opened.
 */
export default function SalesHubSections() {
  const { user } = useAuth();
  const { sp, set } = useMgmtSearch();
  const sections = sectionsFor(user);
  const open = sectionFrom(sp.get('section'), user);
  if (!sections.length) return null;
  return (
    <Box component="section" aria-label="Sales team sections" sx={{ mb: 3 }}>
      <Box sx={{ pb: 0.5, overflowX: 'auto' }}>
        {/* one row to swipe on a phone; on a wider screen it wraps */}
        <Stack direction="row" useFlexGap spacing={1} sx={{ minWidth: { xs: 'max-content', md: 0 }, flexWrap: { xs: 'nowrap', md: 'wrap' } }}>
          {sections.map((sec) => {
            const on = open?.key === sec.key;
            return (
              <Button key={sec.key} variant={on ? 'contained' : 'outlined'} aria-pressed={on}
                onClick={() => set({ section: on ? null : sec.key })}
                sx={{ minHeight: 44, px: 2, fontSize: 16, fontWeight: 700, textTransform: 'none', borderRadius: 2 }}>
                {sec.label}
              </Button>
            );
          })}
        </Stack>
      </Box>
      {open && <SectionPanel key={open.key} section={open} />}
    </Box>
  );
}

function SectionPanel({ section }: { section: HubSection }) {
  const nav = useNavigate();
  const [rows, setRows] = useState<HubRow[] | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    setError(''); setRows(null);
    try {
      const req = sectionRequest(section.key, businessToday());
      const r = await api.get<unknown>(req.url, { params: req.params });
      if (section.key === 'text-templates') {
        // only campaigns the promotions list gave this person; each campaign's external messages
        const campaigns = templateCampaigns(r.data);
        const messages = await Promise.all(campaigns.map((c) => api
          .get<unknown>(`/promotion-messages/promotions/${encodeURIComponent(c.id)}`, { params: { scope: 'external' } })
          .then((x) => x.data).catch(() => null)));
        setRows(templateRows(campaigns, messages));
      } else {
        setRows(sectionRows(section.key, r.data));
      }
    } catch (e) { setError(errMsg(e)); }
  }, [section.key]);
  useEffect(() => { void load(); }, [load]);

  const copy = async (row: HubRow) => {
    try { await navigator.clipboard.writeText(row.copy ?? ''); setCopied(row.id); } catch { setCopied(''); }
  };

  return (
    <Paper variant="outlined" sx={{ mt: 1.5, p: { xs: 1.5, sm: 2 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800 }}>{section.label}</Typography>
          <Typography variant="body2" color="text.secondary">{section.blurb}</Typography>
        </Box>
        <Button variant="outlined" onClick={() => nav(section.to)} sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0 }}>
          Open {section.page}
        </Button>
      </Stack>
      {error ? <Box sx={{ mt: 1 }}><LoadError what={section.label.toLowerCase()} error={error} onRetry={load} compact /></Box>
        : rows === null ? <ListSkeleton rows={3} />
          : rows.length === 0 ? <Typography color="text.secondary" sx={{ mt: 1.5 }}>Nothing here yet.</Typography>
            : (
              <List dense disablePadding sx={{ mt: 1 }}>
                {rows.map((row) => (
                  <Stack key={row.id} direction="row" alignItems="center" spacing={0.5}>
                    <ListItemButton component={RouterLink} to={row.to} sx={{ borderRadius: 1, minWidth: 0 }}>
                      <ListItemText
                        primary={row.title}
                        secondary={[row.sub, row.when ? `${formatDate(row.when)}${row.time ? ` ${row.time}` : ''}` : ''].filter(Boolean).join(' · ') || undefined}
                        primaryTypographyProps={{ fontWeight: 600, noWrap: true }}
                        secondaryTypographyProps={{ noWrap: true }}
                      />
                      {row.chip && <Chip size="small" label={row.chip} variant="outlined" sx={{ ml: 1, flexShrink: 0 }} />}
                    </ListItemButton>
                    {row.copy !== undefined && (
                      <ExportOnly><Tooltip title={copied === row.id ? 'Copied' : 'Copy the text'}>
                        <IconButton aria-label={`Copy the text of ${row.title}`} onClick={() => void copy(row)}>
                          {copied === row.id ? <CheckRoundedIcon color="success" /> : <ContentCopyRoundedIcon />}
                        </IconButton>
                      </Tooltip></ExportOnly>
                    )}
                  </Stack>
                ))}
              </List>
            )}
    </Paper>
  );
}
