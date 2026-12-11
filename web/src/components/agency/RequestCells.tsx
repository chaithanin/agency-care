import { Avatar, Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import type { PersonRef, UnifiedRequest } from '../../api/agencyRequests';
import StaffName from '../StaffName';
import { bangkokDateTime } from '../../utils/activityHistory';
import { URGENCY_LABEL, ageColor, urgencyColor } from '../../utils/agencyRequests';

/**
 * The columns every row of Agency Requests and Agency Approvals shares (owner, 2026-12-10): who
 * asked, who must answer, how long it has waited, how urgent it is. One component per column, so
 * the requests and the approvals cannot drift apart in how they show the same thing.
 */

/** Who asked: their face and name. */
export function AskedByCell({ person }: { person: PersonRef | null }) {
  return <StaffName name={person?.name} userId={person?.userId} employeeId={person?.employeeId} />;
}

/**
 * Who must answer - or, once it is closed, who answered. The first person with their face, the
 * others behind "+N"; a group nobody in particular holds ("Management") as a group.
 */
export function AnswerCell({ r }: { r: Pick<UnifiedRequest, 'answer' | 'open'> }) {
  const { people, group } = r.answer;
  if (!people.length) {
    if (!group) return <StaffName name={null} />;
    return (
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
        <Avatar sx={{ width: 24, height: 24, bgcolor: 'grey.200', color: 'text.secondary' }}><GroupsRoundedIcon sx={{ fontSize: 16 }} /></Avatar>
        <Typography variant="body2" color="text.secondary" noWrap>{group}</Typography>
      </Box>
    );
  }
  const [first, ...rest] = people;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
      <StaffName name={first.name} userId={first.userId} employeeId={first.employeeId}
        title={group ? `${group}${r.open ? ' - any of them may answer' : ''}` : undefined} />
      {rest.length > 0 && (
        <Tooltip title={rest.map((p) => p.name).join(', ')}>
          <Chip size="small" variant="outlined" label={`+${rest.length}`} sx={{ height: 20 }} />
        </Tooltip>
      )}
    </Stack>
  );
}

/** "3d 4h", highlighted once it has waited longer than its kind should. */
export function AgeCell({ r }: { r: Pick<UnifiedRequest, 'ageText' | 'ageLevel' | 'open' | 'openedAt' | 'closedAt' | 'asked'> }) {
  const tip = !r.open
    ? `Took ${r.ageText}: asked ${bangkokDateTime(r.openedAt)}${r.closedAt ? `, closed ${bangkokDateTime(r.closedAt)}` : ''}`
    : r.asked ? `Waiting since ${bangkokDateTime(r.openedAt)}` : `Not sent yet - made ${bangkokDateTime(r.openedAt)}`;
  const old = r.ageLevel === 'old' || r.ageLevel === 'very_old';
  return (
    <Tooltip title={tip}>
      <Typography variant="body2" noWrap color={ageColor(r.ageLevel)} fontWeight={old ? 700 : undefined}
        sx={old ? (t) => ({ bgcolor: alpha(r.ageLevel === 'very_old' ? t.palette.error.main : t.palette.warning.main, 0.12), px: 0.5, borderRadius: 0.5, display: 'inline-block' }) : undefined}>
        {r.ageText}
      </Typography>
    </Tooltip>
  );
}

/** How urgent, with why on hover. A closed request has none. */
export function UrgencyCell({ r }: { r: Pick<UnifiedRequest, 'urgency' | 'urgencyWhy'> }) {
  if (!r.urgency) return <Typography variant="body2" color="text.disabled">—</Typography>;
  const loud = r.urgency === 'urgent' || r.urgency === 'high';
  return (
    <Tooltip title={r.urgencyWhy}>
      <Chip size="small" color={urgencyColor(r.urgency)} variant={loud ? 'filled' : 'outlined'} label={URGENCY_LABEL[r.urgency]} />
    </Tooltip>
  );
}
