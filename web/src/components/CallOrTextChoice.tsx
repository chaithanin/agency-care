import { FormHelperText, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import PhoneInTalkIcon from '@mui/icons-material/PhoneInTalk';
import SmsIcon from '@mui/icons-material/Sms';
import { CallOrText, CALL_OR_TEXT_OPTIONS } from '../utils/callOrText';

/**
 * "Call or text?" — the one choice a Call / Text plan needs when it is made (owner, 2026-11-30:
 * "cannot be both text and call, need to choose only one").
 *
 * Exclusive and required: the parent keeps the value and refuses to save while it is ''. Clicking
 * the selected button again does not clear it (MUI passes null), so a choice once made stays made.
 */
export default function CallOrTextChoice({ value, onChange, disabled, error, size = 'small', label = 'Call or text?' }: {
  value: CallOrText | '';
  onChange: (v: CallOrText) => void;
  disabled?: boolean;
  /** Show the "choose one" hint in the error colour (after a save was attempted without a choice). */
  error?: boolean;
  size?: 'small' | 'medium';
  label?: string;
}) {
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color={error ? 'error' : 'text.secondary'} fontWeight={600}>{label}</Typography>
      <ToggleButtonGroup exclusive size={size} color="primary" value={value || null} disabled={disabled}
        aria-label={label}
        onChange={(_e, v: CallOrText | null) => { if (v) onChange(v); }}>
        {CALL_OR_TEXT_OPTIONS.map((o) => (
          <ToggleButton key={o.value} value={o.value} aria-label={o.label} sx={{ px: 2, gap: 0.75, textTransform: 'none' }}>
            {o.value === 'call' ? <PhoneInTalkIcon fontSize="small" /> : <SmsIcon fontSize="small" />}
            {o.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {error && !value && <FormHelperText error sx={{ m: 0 }}>Choose Call or Text</FormHelperText>}
    </Stack>
  );
}
