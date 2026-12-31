import { Box, Button, Chip, Stack } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import { COMPANY_BUTTONS, DEPARTMENT_BUTTONS, inCompany } from '../../../utils/inbox';

/**
 * The Agency Inbox's department buttons (owner, 2026-12-27): "we can see per department view or all view".
 * All is the Agency Inbox as before; a department shows every chat of it the person may see, customers'
 * and agencies' alike, so each department works its own messages from one place. Company communication
 * opens a second row: IT, Purchasing, HR, Accounting, Other, and All company groups (every staff group chat).
 * The choice is the address's `department`, like every other filter of the list, so Back and links keep it.
 */
export default function DepartmentBar({ value, counts, onPick }: { value: string; counts?: Record<string, number>; onPick: (department: string) => void }) {
  const company = inCompany(value);
  const n = (key: string) => (counts ? ` ${(counts[key] ?? 0).toLocaleString('en-US')}` : '');
  const button = (key: string, label: string, on: boolean, extra: object = {}) => (
    <Button key={key || 'all'} size="small" variant={on ? 'contained' : 'outlined'} aria-pressed={on} onClick={() => onPick(key)} disableElevation
      sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999, px: 1.5, whiteSpace: 'nowrap' }} {...extra}>
      {label}{n(key || 'all')}
    </Button>
  );
  return (
    <Box role="group" aria-label="Department" sx={{ mb: 1 }}>
      <Stack direction="row" gap={0.75} flexWrap="wrap" alignItems="center">
        {button('', 'All', !value)}
        {DEPARTMENT_BUTTONS.map((b) => (b.key === 'company'
          ? button(b.key, b.label, company, { endIcon: company ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />, onClick: () => onPick(company ? '' : 'company') })
          : button(b.key, b.label, value === b.key)))}
      </Stack>
      {company && (
        <Stack direction="row" gap={0.75} flexWrap="wrap" mt={0.75} pl={1} role="group" aria-label="Company communication">
          {COMPANY_BUTTONS.map((b) => (
            <Chip key={b.key} clickable size="small" label={`${b.label}${n(b.key)}`} aria-pressed={value === b.key}
              color={value === b.key ? 'primary' : 'default'} variant={value === b.key ? 'filled' : 'outlined'} onClick={() => onPick(b.key)} sx={{ fontWeight: 700 }} />
          ))}
        </Stack>
      )}
    </Box>
  );
}
