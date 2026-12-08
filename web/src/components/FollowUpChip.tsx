import { Chip } from '@mui/material';
import PhoneMissedRoundedIcon from '@mui/icons-material/PhoneMissedRounded';
import { FOLLOW_UP_STATE, type FollowUpState } from '../utils/followUp';

/** Where a follow-up stands. "Pending follow-up" is the filled red one: its time came and nothing was reported. */
export default function FollowUpChip({ state, size = 'medium' }: { state: FollowUpState; size?: 'small' | 'medium' }) {
  const { label, color } = FOLLOW_UP_STATE[state];
  return (
    <Chip size={size} color={color} label={label} variant={state === 'pending' ? 'filled' : 'outlined'}
      icon={state === 'pending' ? <PhoneMissedRoundedIcon /> : undefined} sx={{ fontWeight: 700 }} />
  );
}
