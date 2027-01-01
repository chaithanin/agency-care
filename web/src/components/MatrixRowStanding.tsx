import { useState } from 'react';
import { Box, Stack, Tooltip, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import StaffName, { StaffNames } from './StaffName';
import TaskQuickUpdate from './task/TaskQuickUpdate';
import { formatDate } from '../utils/format';

/**
 * Whose agency an Agency Matrix row is (owner, 2026-12-27: sales asked why their Matrix shows
 * agencies that are not on their list - "show that this agency is not under their list but mention
 * what they should follow").
 *
 * The server marks each row (api/src/agency-matrix/row-standing.rules.ts): `own`, `co` (the seller is
 * its co-seller) or `follow` - another seller looks after it, and it is on this grid only because of
 * a task for this seller there, or an onboarding they run or took part in. A `follow` row says so,
 * who looks after it, and what to follow up; each task opens, and has the Update button beside it
 * (.claude/skills/quick-task-update).
 */

export type RowStanding = 'own' | 'co' | 'follow';
export interface RowSeller { employeeId: string; name: string; seat: 'main' | 'co' }
export interface FollowTask { taskId: string; title: string; dueDate: string; customerName: string | null; done: boolean }
/** `onboarding`: the seller runs, or took part in, the onboarding of this agency that is not theirs. */
export interface StandingRow { standing?: RowStanding; sellers?: RowSeller[]; follow?: FollowTask[]; onboarding?: true }

export const NOT_ON_LIST = 'Not on your list';
export const FOLLOW_HEADING = 'Not on your list — to follow up';
export const FOLLOW_EXPLAIN =
  'Another seller looks after these agencies. They are on your Matrix because there is work for you to follow up there: a task for you (open it to see what to do) or an onboarding you run or took part in.';
export const ONBOARDING_LINE = 'Your onboarding of this agency';
const AMBER = '#B45309';

export const isFollowRow = (r: StandingRow): boolean => r.standing === 'follow';

/** The words a search over the grid should also find on this row. */
export function standingSearchText(r: StandingRow): string[] {
  return [
    r.standing === 'follow' ? `${NOT_ON_LIST} follow up` : r.standing === 'co' ? 'Co-seller' : null,
    ...(r.sellers ?? []).map((s) => s.name),
    ...(r.follow ?? []).flatMap((t) => [t.title, t.customerName]),
    r.onboarding ? ONBOARDING_LINE : null,
  ].filter((x): x is string => !!x);
}

/** The chip beside the office type: "Not on your list", or "Co-seller" with the main seller on hover. */
export function RowStandingChip({ row }: { row: StandingRow }) {
  if (row.standing === 'follow') {
    return (
      <Box component="span" data-testid="matrix-not-on-list" sx={{
        px: 0.6, py: '1px', borderRadius: 0.7, fontSize: 9.5, fontWeight: 800, whiteSpace: 'nowrap',
        color: AMBER, bgcolor: '#FEF3C7', border: '1px solid #FCD34D',
      }}>
        {NOT_ON_LIST}
      </Box>
    );
  }
  if (row.standing !== 'co') return null;
  const main = (row.sellers ?? []).find((s) => s.seat === 'main');
  return (
    <Tooltip arrow title={
      <Stack spacing={0.5}>
        <span>You are the co-seller. The main seller plans the visits.</span>
        {main && <StaffName inline variant="caption" size={18} name={main.name} employeeId={main.employeeId} />}
      </Stack>
    }>
      <Box component="span" sx={{
        px: 0.6, py: '1px', borderRadius: 0.7, fontSize: 9.5, fontWeight: 800, whiteSpace: 'nowrap',
        color: 'text.secondary', border: '1px solid', borderColor: 'divider',
      }}>
        Co-seller
      </Box>
    </Tooltip>
  );
}

const taskLine = (t: FollowTask) =>
  `${t.customerName ? `${t.customerName} — ` : ''}${t.title} · ${t.done ? 'done' : `due ${formatDate(t.dueDate, { day: 'numeric', month: 'short' })}`}`;

/**
 * Under a row that is not the seller's: who looks after the agency, and what to follow up there.
 * `onChanged`: the Matrix's reload, so a task moved in the Update box shows its new state.
 */
export function FollowLines({ row, compact, onChanged }: { row: StandingRow; compact?: boolean; onChanged?: () => void }) {
  const nav = useNavigate();
  const [all, setAll] = useState(false);
  if (row.standing !== 'follow') return null;
  const tasks = row.follow ?? [];
  const first = compact ? 1 : 2;
  const shown = all ? tasks : tasks.slice(0, first);
  return (
    <Box sx={{ mt: 0.4, maxWidth: compact ? 230 : undefined }} data-testid="matrix-follow-lines">
      {row.sellers && (
        <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap" useFlexGap>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: compact ? 10.5 : undefined }}>
            {row.sellers.length ? 'Looked after by' : 'No seller looks after this agency'}
          </Typography>
          {row.sellers.length > 0 && (
            <StaffNames dense={compact} size={compact ? 18 : 20} variant="caption"
              people={row.sellers.map((s) => ({ name: s.seat === 'co' ? `${s.name} (co-seller)` : s.name, employeeId: s.employeeId }))} />
          )}
        </Stack>
      )}
      {(tasks.length > 0 || row.onboarding) && (
        <Box>
          <Typography variant="caption" fontWeight={700} sx={{ color: AMBER, fontSize: compact ? 10.5 : undefined }}>Follow up:</Typography>
          {row.onboarding && (
            <Typography variant="caption" component="div" noWrap={compact} sx={{ fontSize: compact ? 10.5 : undefined }}>{ONBOARDING_LINE}</Typography>
          )}
          {shown.map((t) => (
            <Stack key={t.taskId} direction="row" alignItems="center" spacing={0.5} sx={{ minWidth: 0, my: compact ? 0.15 : 0.25 }}>
              <Typography variant="caption" component="div" noWrap={compact} title={taskLine(t)}
                onClick={(e) => { e.stopPropagation(); nav(`/management/tasks/${t.taskId}`); }}
                sx={{ flex: 1, minWidth: 0, cursor: 'pointer', color: 'primary.main', fontSize: compact ? 10.5 : undefined, '&:hover': { textDecoration: 'underline' },
                  ...(t.done ? { color: 'text.secondary', textDecoration: 'line-through' } : {}) }}>
                {taskLine(t)}
              </Typography>
              <TaskQuickUpdate taskId={t.taskId} title={t.title} variant={compact ? 'icon' : 'button'} onChanged={onChanged} />
            </Stack>
          ))}
          {tasks.length > first && (
            <Typography variant="caption" component="button" type="button" onClick={(e) => { e.stopPropagation(); setAll(!all); }}
              sx={{ border: 0, p: 0, bgcolor: 'transparent', cursor: 'pointer', color: 'text.secondary', fontSize: compact ? 10.5 : undefined, textDecoration: 'underline' }}>
              {all ? 'Show less' : `+${tasks.length - first} more`}
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}

/** The heading over the rows that are not the seller's. */
export function FollowHeading({ count }: { count: number }) {
  return (
    <Box data-testid="matrix-follow-heading" sx={{ py: 0.75 }}>
      <Typography variant="subtitle2" fontWeight={800} sx={{ color: AMBER }}>{FOLLOW_HEADING} ({count})</Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ maxWidth: 560 }}>{FOLLOW_EXPLAIN}</Typography>
    </Box>
  );
}
