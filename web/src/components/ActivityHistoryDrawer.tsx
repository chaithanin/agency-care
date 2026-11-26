import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import {
  Box, Button, Chip, Divider, Drawer, IconButton, LinearProgress, Link as MuiLink, Stack, Tooltip, Typography,
} from '@mui/material';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import LoadError from './LoadError';
import StaffName from './StaffName';
import { formatDateTime } from '../utils/format';

/**
 * Activity history from any page (owner, 2026-11-26, the Leads board: "in this page and every page
 * in the program add activities history records — click and see the latest activities: who updated
 * or added what, and the data").
 *
 * It reads the audit log the server already keeps, with the sentence the server already writes for
 * each entry (`describeAudit`). The audit log is for managers and administrators (`GET /audit-logs`
 * is guarded to them, and it carries IP addresses), so the button is shown to the same roles and
 * nobody's access widens. On a page that has a record type of its own the drawer opens on that type
 * — the Leads board shows deal changes — with "All activity" one click away.
 */
const AUDIT_ROLES = ['manager', 'super_admin', 'admin'] as const;

/** The record type a page is about, by path prefix. The first match wins. */
const PAGE_ENTITY: [RegExp, string, string][] = [
  [/^\/deals/, 'deal', 'Deals'],
  [/^\/agencies/, 'agency', 'Agencies'],
  [/^\/tasks/, 'task', 'Tasks'],
  [/^\/customers/, 'customer_lead', 'Customers'],
  [/^\/appointments?/, 'appointment', 'Appointments'],
  [/^\/office-visits?/, 'office_visit', 'Office visits'],
  [/^\/bookings/, 'booking', 'Bookings'],
  [/^\/holdings?/, 'holding_unit', 'Holding'],
  [/^\/visit-plans?|^\/plans?/, 'visit_plan', 'Visit plans'],
  [/^\/promotions?/, 'promotion', 'Promotions'],
];

/** Where a record opens, when this app has a screen for it. */
function linkOf(entity: string, id: string | null): string | null {
  if (!id) return null;
  switch (entity) {
    case 'deal': case 'booking': return `/deals?open=${encodeURIComponent(id)}`;
    case 'agency': return `/agencies/${encodeURIComponent(id)}`;
    case 'customer_lead': return `/customers/${encodeURIComponent(id)}`;
    default: return null;
  }
}

interface LogRow {
  id: string; action: string; entity: string; entityId: string | null; description: string;
  actor: { id: string; name: string } | null; createdAt: string;
}

export default function ActivityHistoryButton() {
  const { user } = useAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(30);
  const [retry, setRetry] = useState(0);
  const pageEntity = PAGE_ENTITY.find(([re]) => re.test(loc.pathname)) ?? null;
  const entity = scope === 'page' && pageEntity ? pageEntity[1] : undefined;

  useEffect(() => { setScope('page'); setLimit(30); }, [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setRows(null); setError('');
    api.get<{ logs: LogRow[] }>('/audit-logs', { params: { limit, ...(entity ? { entity } : {}) } })
      .then((r) => { if (alive) setRows(r.data.logs ?? []); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [open, entity, limit, retry]);

  if (!can(user, AUDIT_ROLES)) return null;
  return (
    <>
      <Tooltip title="Recent activity — who changed what">
        <IconButton aria-label="Recent activity" onClick={() => setOpen(true)}
          sx={{ color: 'text.secondary', border: '1px solid', borderColor: 'divider', borderRadius: 2.5, px: 1 }}>
          <HistoryRoundedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Drawer anchor="right" open={open} onClose={() => setOpen(false)} PaperProps={{ sx: { width: { xs: '100%', sm: 420 } } }}>
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5 }} gap={1}>
          <HistoryRoundedIcon color="primary" />
          <Typography fontWeight={800} sx={{ flex: 1 }}>Recent activity</Typography>
          <IconButton aria-label="Close" onClick={() => setOpen(false)}><CloseRoundedIcon /></IconButton>
        </Stack>
        <Stack direction="row" gap={0.75} sx={{ px: 2, pb: 1 }} flexWrap="wrap">
          {pageEntity && (
            <Chip size="small" label={pageEntity[2]} onClick={() => setScope('page')}
              color={scope === 'page' ? 'primary' : 'default'} variant={scope === 'page' ? 'filled' : 'outlined'} />
          )}
          <Chip size="small" label="All activity" onClick={() => setScope('all')}
            color={scope === 'all' || !pageEntity ? 'primary' : 'default'} variant={scope === 'all' || !pageEntity ? 'filled' : 'outlined'} />
          <Box sx={{ flex: 1 }} />
          <Button size="small" component={RouterLink} to="/audit" onClick={() => setOpen(false)}>Full audit log</Button>
        </Stack>
        <Divider />
        {!rows && !error && <LinearProgress />}
        {error && <Box sx={{ p: 2 }}><LoadError what="the recent activity" error={error} compact onRetry={() => setRetry((n) => n + 1)} /></Box>}
        {rows && (
          <Box sx={{ overflowY: 'auto', px: 2, py: 1 }}>
            {!rows.length && <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>Nothing recorded yet.</Typography>}
            {rows.map((r) => {
              const to = linkOf(r.entity, r.entityId);
              return (
                <Box key={r.id} sx={{ py: 1.1, borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Stack direction="row" alignItems="center" gap={1} mb={0.25}>
                    {r.actor ? <StaffName name={r.actor.name} userId={r.actor.id} bold /> : <Typography variant="body2" fontWeight={700}>System</Typography>}
                    <Box sx={{ flex: 1 }} />
                    <Typography variant="caption" color="text.secondary" noWrap>{formatDateTime(r.createdAt)}</Typography>
                  </Stack>
                  <Typography variant="body2">{r.description}</Typography>
                  <Stack direction="row" gap={0.75} alignItems="center" mt={0.25}>
                    <Chip size="small" variant="outlined" label={r.entity.replace(/_/g, ' ')} sx={{ height: 18, fontSize: 10.5 }} />
                    {to && (
                      <MuiLink component={RouterLink} to={to} onClick={() => setOpen(false)} variant="caption" underline="hover">Open the record</MuiLink>
                    )}
                  </Stack>
                </Box>
              );
            })}
            {rows.length >= limit && limit < 200 && (
              <Box sx={{ textAlign: 'center', py: 1.5 }}><Button size="small" onClick={() => setLimit((l) => Math.min(200, l + 50))}>Show more</Button></Box>
            )}
          </Box>
        )}
      </Drawer>
    </>
  );
}
