import { useId } from 'react';
import { Chip, FormHelperText, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import PhoneInTalkRoundedIcon from '@mui/icons-material/PhoneInTalkRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import { ACTIVITY_CHANNELS, CHANNEL_LABEL, channelText, isActivityChannel, type ActivityChannel } from '../utils/activityChannel';

/**
 * The channel of an activity, shown and asked (owner, 2026-12-15, #29: "every activity should show its
 * channel - message, call, meet - and the channel is required when reporting"). The words and keys:
 * utils/activityChannel.ts.
 */
const ICON: Record<ActivityChannel, typeof PhoneInTalkRoundedIcon> = {
  message: ChatBubbleOutlineRoundedIcon, call: PhoneInTalkRoundedIcon, meet: GroupsRoundedIcon,
};

/**
 * "Call", "Message", "Meet" with its icon. Without one: nothing, or - with `showNone` - "Channel not
 * recorded", for an activity that should have had one (an older report).
 */
export function ChannelChip({ channel, showNone = false, size = 'small' }: { channel: unknown; showNone?: boolean; size?: 'small' | 'medium' }) {
  if (!isActivityChannel(channel)) {
    return showNone ? <Chip size={size} variant="outlined" label={`Channel ${channelText(null).toLowerCase()}`} sx={{ color: 'text.secondary' }} /> : null;
  }
  const Icon = ICON[channel];
  return <Chip size={size} variant="outlined" color="primary" icon={<Icon />} label={CHANNEL_LABEL[channel]} aria-label={`Channel: ${CHANNEL_LABEL[channel]}`} />;
}

/**
 * Message / Call / Meet, one of them. `required`: says so, and `error` marks it when the form was
 * sent without one.
 */
export function ChannelPicker({ value, onChange, required = false, error = false, label = 'Channel', size = 'medium' }: {
  value: string | null | undefined; onChange: (v: ActivityChannel) => void;
  required?: boolean; error?: boolean; label?: string; size?: 'small' | 'medium';
}) {
  const labelId = useId();
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color={error ? 'error' : 'text.secondary'} id={labelId}>
        {label}{required ? ' *' : ''} - how it was done
      </Typography>
      <ToggleButtonGroup exclusive size={size} value={isActivityChannel(value) ? value : null} aria-labelledby={labelId}
        onChange={(_, v) => { if (isActivityChannel(v)) onChange(v); }} sx={{ flexWrap: 'wrap' }}>
        {ACTIVITY_CHANNELS.map((c) => {
          const Icon = ICON[c];
          return (
            <ToggleButton key={c} value={c} aria-label={CHANNEL_LABEL[c]} sx={{ textTransform: 'none', fontWeight: 700, gap: 0.75, px: 2, ...(error ? { borderColor: 'error.main' } : {}) }}>
              <Icon fontSize="small" />{CHANNEL_LABEL[c]}
            </ToggleButton>
          );
        })}
      </ToggleButtonGroup>
      {error && <FormHelperText error>Choose the channel: message, call or meet.</FormHelperText>}
    </Stack>
  );
}
