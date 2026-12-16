import { Box, Tooltip } from '@mui/material';
import { countryHintText, type CountryHint } from '../utils/leadDetails';

/**
 * A customer's nationality; when none is recorded, the country Zoho or respond.io knows, labelled as
 * a country and never as the nationality (2026-12-12). The customer page and the Lead Registration
 * list both show it this way (2026-12-15). Null when neither is known.
 */
export default function LeadNationality({ nationality, countryHint }: { nationality?: string | null; countryHint?: CountryHint | null }) {
  if (nationality?.trim()) return <>{nationality}</>;
  if (!countryHint) return null;
  return (
    <Tooltip title={`Country from ${countryHint.from}. The nationality is not recorded.`}>
      <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400 }}>{countryHintText(countryHint)}</Box>
    </Tooltip>
  );
}
