import { Box, Link } from '@mui/material';
import { fromCaption, type ContactFallback } from '../utils/leadDetails';

/**
 * A phone or email the customer's own record does not have, found elsewhere (the Facebook lead form,
 * respond.io, WhatsApp), each with where it came from underneath (2026-12-12). The customer page and
 * the Lead Registration list both show them this way (2026-12-15). `linked` makes each value a
 * tel: / mailto: link, for a list where it is the only way to call. Null when nothing was found.
 */
export default function FoundElsewhere({ found, linked = false }: { found: ContactFallback[]; linked?: boolean }) {
  if (!found.length) return null;
  return (
    <Box component="span" sx={{ display: 'block' }}>
      {found.map((f) => (
        <Box component="span" key={`${f.kind}-${f.value}`} sx={{ display: 'block' }}>
          {linked
            ? <Link href={`${f.kind === 'email' ? 'mailto' : 'tel'}:${f.value}`} underline="hover" onClick={(e) => e.stopPropagation()}>{f.value}</Link>
            : f.value}
          <Box component="span" sx={{ display: 'block', fontWeight: 400, color: 'text.secondary', fontSize: 11 }}>{fromCaption(f.from)}</Box>
        </Box>
      ))}
    </Box>
  );
}
