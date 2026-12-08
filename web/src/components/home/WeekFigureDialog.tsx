import { useCallback, useEffect, useState } from 'react';
import {
  Box, CircularProgress, Dialog, DialogContent, DialogTitle, IconButton, List, ListItem, ListItemButton,
  ListItemText, Stack, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { formatDateTime } from '../../utils/format';
import { WEEK_FIGURES, type WeekFigure } from '../../utils/weekFigures';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import SearchField from '../SearchField';
import { textMatches } from '../../utils/textMatch';

interface Row { id: string; title: string; detail: string; who: string; at: string; link: string | null }
interface Answer { figure: WeekFigure; everyone: boolean; total: number; rows: Row[] }

/**
 * The records behind one figure of "Your Performance This Week". The server counts and lists with
 * one query, so the number in the title is the number on the card. Each row is a real link to its
 * record; the open figure lives in the address, so Back from the record returns to this list.
 */
export default function WeekFigureDialog({ figure, onClose }: { figure: WeekFigure | null; onClose: () => void }) {
  const [data, setData] = useState<Answer | null>(null);
  const [err, setErr] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    setData(null); setErr(''); setQuery('');
    if (!figure) return undefined;
    let current = true; // a slow answer must not land under another figure's title
    api.get<Answer>(`/home/performance-week/${figure}`)
      .then((r) => { if (current) setData(r.data); })
      .catch((e) => { if (current) setErr(errMsg(e)); });
    return () => { current = false; };
  }, [figure, attempt]);

  if (!figure) return null;
  const shown = (data?.rows ?? []).filter((r) => textMatches([r.title, r.detail, r.who, formatDateTime(r.at)], query));
  const meta = WEEK_FIGURES[figure];
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle component="div" sx={{ pb: 1 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box>
            <Typography component="h2" fontWeight={700}>
              {meta.label}{data ? ` (${data.total.toLocaleString('en-US')})` : ''}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {data ? `${data.everyone ? 'Everyone' : 'Yours'} · ${meta.counted} in the last 7 days` : `${meta.counted} in the last 7 days`}
            </Typography>
          </Box>
          <Tooltip title="Close"><IconButton size="small" onClick={onClose} aria-label="Close"><CloseIcon /></IconButton></Tooltip>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0 }}>
        {err ? <Box sx={{ px: 2 }}><LoadError compact what={meta.what} error={err} onRetry={retry} /></Box>
          : !data ? <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}><CircularProgress /></Box>
          : data.rows.length === 0 ? <EmptyState title={`No ${meta.what} in the last 7 days`} />
          : (
            <List disablePadding>
              <ListItem divider>
                <SearchField value={query} onChange={setQuery} placeholder="Search name or report" width="min(280px, 100%)" />
                {query.trim() && <Typography variant="caption" color="text.secondary" role="status" sx={{ ml: 1 }}>{shown.length} of {data.rows.length}</Typography>}
              </ListItem>
              {!shown.length && <ListItem><Typography variant="body2" color="text.secondary">Nothing matches “{query}”.</Typography></ListItem>}
              {shown.map((r) => {
                const text = (
                  <ListItemText
                    primary={r.title}
                    primaryTypographyProps={{ variant: 'body2', fontWeight: 700 }}
                    secondary={(
                      <>
                        {r.detail && (
                          <Typography component="span" variant="body2" color="text.primary"
                            // a search shows the whole text, so the words it matched are on the screen
                            sx={{ display: query.trim() ? 'block' : '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
                            {r.detail}
                          </Typography>
                        )}
                        <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                          {[r.who, formatDateTime(r.at)].filter(Boolean).join(' · ')}
                        </Typography>
                      </>
                    )}
                  />
                );
                return r.link
                  ? <ListItem key={r.id} disablePadding divider><ListItemButton component={RouterLink} to={r.link}>{text}</ListItemButton></ListItem>
                  : <ListItem key={r.id} divider>{text}</ListItem>;
              })}
              {data.total > data.rows.length && (
                <ListItem>
                  <Typography variant="caption" color="text.secondary">
                    Showing the newest {data.rows.length.toLocaleString('en-US')} of {data.total.toLocaleString('en-US')}.
                  </Typography>
                </ListItem>
              )}
            </List>
          )}
      </DialogContent>
    </Dialog>
  );
}
