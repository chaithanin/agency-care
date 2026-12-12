import { Box, Button, Chip, IconButton, Menu, MenuItem, Paper, Stack, Tooltip, Typography } from '@mui/material';
import ArticleRoundedIcon from '@mui/icons-material/ArticleRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import type { Pipeline, VisitRecord } from '../api/visits';
import { ACTIVITY_KINDS, isActivityKind } from '../constants/activityKinds';
import { formatDate } from '../utils/format';

// #activity-overhaul — the pieces the Action Plan page shares between its Table, Pipeline and
// Calendar views, so a kind / status / "see report" looks and behaves the same in all three.

export const PIPELINE_COLUMNS: { key: Pipeline; title: string; hint: string; color: 'info' | 'warning' | 'success' | 'default' }[] = [
  { key: 'planned', title: 'Planned', hint: 'Scheduled for a later day', color: 'info' },
  { key: 'pending', title: 'Pending', hint: 'Due — waiting for the call, visit or report', color: 'warning' },
  { key: 'completed', title: 'Completed', hint: 'Done', color: 'success' },
  { key: 'cancelled', title: 'Cancelled / moved', hint: 'Cancelled, postponed or moved to another date', color: 'default' },
];

export const PIPELINE_LABEL: Record<Pipeline, string> = {
  planned: 'Planned', pending: 'Pending', completed: 'Completed', cancelled: 'Cancelled / moved',
};

export function KindChip({ r, size = 'small' }: { r: Pick<VisitRecord, 'activityKind' | 'activityKindLabel'>; size?: 'small' | 'medium' }) {
  const def = isActivityKind(r.activityKind) ? ACTIVITY_KINDS[r.activityKind] : null;
  return (
    <Chip
      size={size} color={def?.color ?? 'default'} variant={def ? 'filled' : 'outlined'}
      label={`${def?.emoji ?? '•'} ${r.activityKindLabel ?? def?.label ?? 'Activity'}`}
      sx={{ maxWidth: '100%' }}
    />
  );
}

export function StatusChip({ p }: { p: Pipeline }) {
  const col = PIPELINE_COLUMNS.find((c) => c.key === p)!;
  return <Chip size="small" color={col.color} variant={p === 'cancelled' ? 'outlined' : 'filled'} label={PIPELINE_LABEL[p]} />;
}

/** Where a row opens: a plan's workflow page; an office visit has no workflow page, so it opens nothing. */
export const planHref = (r: VisitRecord) => (r.source === 'visit_plan' ? `/visits/${r.id}` : null);

/**
 * Per-row status control. A guided plan (call / text / visit) can only be COMPLETED through its
 * workflow (the report is what completes it — the API refuses a bare status flip on purpose), so
 * "Complete" opens the plan; cancelling and moving are done right here.
 */
export function RowActions({
  r, onReport, onCancel, onMove,
}: {
  r: VisitRecord;
  onReport: (r: VisitRecord) => void;
  onCancel: (r: VisitRecord) => void;
  onMove: (r: VisitRecord) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const href = planHref(r);
  const editable = r.source === 'visit_plan' && (r.pipeline === 'planned' || r.pipeline === 'pending');
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" onClick={(e) => e.stopPropagation()}>
      <Tooltip title={r.hasReport ? 'See report' : 'No report yet'}>
        <span>
          <IconButton size="small" aria-label="See report" disabled={!r.hasReport} onClick={() => onReport(r)}>
            <ArticleRoundedIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      {href && (
        <Button size="small" component={RouterLink} to={href} variant={r.pipeline === 'pending' ? 'contained' : 'outlined'} sx={{ minWidth: 0, px: 1 }}>
          {r.pipeline === 'completed' || r.pipeline === 'cancelled' ? 'Open' : r.pipeline === 'pending' ? 'Do / Report' : 'Open'}
        </Button>
      )}
      {editable && (
        <>
          <IconButton size="small" aria-label="Change status" onClick={(e) => setAnchor(e.currentTarget)}><MoreVertRoundedIcon fontSize="small" /></IconButton>
          <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
            <MenuItem component={RouterLink} to={`/visits/${r.id}`} onClick={() => setAnchor(null)}>✅ Complete (open workflow)</MenuItem>
            <MenuItem onClick={() => { setAnchor(null); onMove(r); }}>📅 Move to another date…</MenuItem>
            <MenuItem onClick={() => { setAnchor(null); onCancel(r); }} sx={{ color: 'error.main' }}>✖ Cancel plan…</MenuItem>
          </Menu>
        </>
      )}
    </Stack>
  );
}

function Card({ r, onOpen, actions }: { r: VisitRecord; onOpen: (r: VisitRecord) => void; actions: React.ReactNode }) {
  return (
    <Paper
      variant="outlined" onClick={() => onOpen(r)}
      sx={{ p: 1.2, cursor: planHref(r) ? 'pointer' : 'default', '&:hover': { borderColor: 'primary.main' } }}
    >
      <Stack spacing={0.6}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
          <KindChip r={r} />
          <Typography variant="caption" color="text.secondary" noWrap>
            {formatDate(r.at)}{r.startTime ? ` · ${r.startTime}` : ''}
          </Typography>
        </Stack>
        <Typography variant="body2" fontWeight={700} noWrap>{r.agencyName ?? r.customerName ?? '—'}</Typography>
        <Typography variant="caption" color="text.secondary" noWrap>
          {(r.participants?.length ? r.participants : r.by ? [r.by] : []).join(', ') || '—'}
          {r.projectsShown?.length ? ` · ${r.projectsShown.join(', ')}` : ''}
        </Typography>
        {actions}
      </Stack>
    </Paper>
  );
}

export function PipelineBoard({
  rows, onOpen, renderActions,
}: { rows: VisitRecord[]; onOpen: (r: VisitRecord) => void; renderActions: (r: VisitRecord) => React.ReactNode }) {
  return (
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'repeat(4, minmax(0, 1fr))' }, alignItems: 'start' }}>
      {PIPELINE_COLUMNS.map((col) => {
        const items = rows.filter((r) => r.pipeline === col.key);
        return (
          <Paper key={col.key} variant="outlined" sx={{ p: 1.2, bgcolor: 'action.hover' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
              <Tooltip title={col.hint}><Typography variant="subtitle2" fontWeight={800}>{col.title}</Typography></Tooltip>
              <Chip size="small" color={col.color} label={items.length} />
            </Stack>
            <Stack spacing={1} sx={{ maxHeight: 640, overflowY: 'auto' }}>
              {items.length === 0 && <Typography variant="caption" color="text.secondary">Nothing here</Typography>}
              {items.slice(0, 100).map((r) => <Card key={`${r.source}-${r.id}`} r={r} onOpen={onOpen} actions={renderActions(r)} />)}
              {items.length > 100 && <Typography variant="caption" color="text.secondary">+ {items.length - 100} more — narrow the dates or filters</Typography>}
            </Stack>
          </Paper>
        );
      })}
    </Box>
  );
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Month grid of the rows in view. `month` is "YYYY-MM"; the page keeps it in the URL. */
export function MonthCalendar({
  rows, month, onMonth, onOpen,
}: { rows: VisitRecord[]; month: string; onMonth: (m: string) => void; onOpen: (r: VisitRecord) => void }) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = first.getUTCDay();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: dim }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);

  const byDay = new Map<string, VisitRecord[]>();
  for (const r of rows) {
    const k = new Date(r.at).toISOString().slice(0, 10);
    byDay.set(k, [...(byDay.get(k) ?? []), r]);
  }
  const shift = (d: number) => {
    const n = new Date(Date.UTC(y, m - 1 + d, 1));
    onMonth(`${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, '0')}`);
  };
  const todayKey = new Date().toISOString().slice(0, 10);

  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <IconButton onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeftRoundedIcon /></IconButton>
        <Typography fontWeight={800}>{first.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</Typography>
        <IconButton onClick={() => shift(1)} aria-label="Next month"><ChevronRightRoundedIcon /></IconButton>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.5 }}>
        {WEEKDAYS.map((d) => <Typography key={d} variant="caption" color="text.secondary" align="center">{d}</Typography>)}
        {cells.map((day, i) => {
          const key = day ? `${month}-${String(day).padStart(2, '0')}` : '';
          const items = day ? (byDay.get(key) ?? []).sort((a, b) => String(a.startTime ?? '99').localeCompare(String(b.startTime ?? '99'))) : [];
          return (
            <Box key={i} sx={{
              minHeight: 92, p: 0.5, borderRadius: 1, border: '1px solid', borderColor: key === todayKey ? 'primary.main' : 'divider',
              bgcolor: day ? 'background.paper' : 'transparent', borderStyle: day ? 'solid' : 'none', overflow: 'hidden',
            }}>
              {day && <Typography variant="caption" fontWeight={key === todayKey ? 800 : 500}>{day}</Typography>}
              <Stack spacing={0.3}>
                {items.slice(0, 3).map((r) => {
                  const def = isActivityKind(r.activityKind) ? ACTIVITY_KINDS[r.activityKind] : null;
                  return (
                    <Tooltip key={`${r.source}-${r.id}`} title={`${r.activityKindLabel} · ${r.agencyName ?? r.customerName ?? ''} · ${PIPELINE_LABEL[r.pipeline]}`}>
                      <Box
                        onClick={() => onOpen(r)}
                        sx={{
                          fontSize: 11, lineHeight: 1.3, px: 0.5, borderRadius: 0.5, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          bgcolor: r.pipeline === 'completed' ? 'success.light' : r.pipeline === 'cancelled' ? 'action.disabledBackground' : r.pipeline === 'pending' ? 'warning.light' : 'info.light',
                          textDecoration: r.pipeline === 'cancelled' ? 'line-through' : 'none',
                        }}
                      >
                        {r.startTime ? `${r.startTime} ` : ''}{def?.emoji} {r.agencyName ?? r.customerName ?? '—'}
                      </Box>
                    </Tooltip>
                  );
                })}
                {items.length > 3 && <Typography variant="caption" color="text.secondary">+{items.length - 3} more</Typography>}
              </Stack>
            </Box>
          );
        })}
      </Box>
    </Paper>
  );
}
