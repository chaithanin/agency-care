import { useEffect, useState } from 'react';
import { Badge, Box, Button, Paper, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useSeesContentPlanner } from '../../auth/marketingAccess';
import type { DutiesResult } from '../../pages/marketing/contentPlanner';
import { shortDay } from '../../pages/marketing/contentPlanner';

/**
 * Home's reminder of content work (owner, 2026-12-31: "pending work reminder, and follow up"): what
 * this person must do on the Content Planner today, late first. Only for the people who reach the
 * planner; a row opens its item, the link opens their week. Nothing shows when there is nothing to do.
 */
export default function ContentWorkWidget() {
  const sees = useSeesContentPlanner();
  const navigate = useNavigate();
  const [data, setData] = useState<DutiesResult | null>(null);
  useEffect(() => {
    if (!sees) return;
    let live = true;
    api.get<DutiesResult>('/marketing-content/duties', { params: { window: 'today' } })
      .then((r) => { if (live) setData(r.data); }).catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [sees]);
  const list = data?.time?.list ?? [];
  if (!sees || !data || !list.length) return null;
  const late = data.time?.late ?? 0;
  return (
    <Paper sx={{ p: 1.5, mb: 2, borderLeft: 4, borderLeftColor: late ? 'error.main' : 'primary.main' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={0.5}>
        <Typography variant="subtitle2" fontWeight={700}>Content work today <Badge badgeContent={list.length} color={late ? 'error' : 'primary'} sx={{ ml: 1 }} /></Typography>
      </Stack>
      {late > 0 && <Typography variant="caption" sx={{ color: 'error.main', fontWeight: 700 }} display="block">{late} late</Typography>}
      {list.slice(0, 5).map((d) => (
        <Box key={`${d.itemId}:${d.kind}`} role="button" tabIndex={0} onClick={() => navigate(`/marketing/content?item=${d.itemId}`)}
          onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/marketing/content?item=${d.itemId}`); }}
          sx={{ py: 0.4, cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
          <Typography variant="body2" noWrap sx={{ fontWeight: 700, color: d.overdue ? 'error.main' : undefined }}>{d.label}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap component="div">{d.title}{d.due ? ` · ${d.overdue ? `late, due ${shortDay(d.due)}` : 'today'}` : ''}</Typography>
        </Box>
      ))}
      <Button size="small" onClick={() => navigate('/marketing/content?view=duties')} sx={{ textTransform: 'none', mt: 0.5, px: 0 }}>
        {list.length > 5 ? `All ${list.length}, and my week` : 'My week'}
      </Button>
    </Paper>
  );
}
