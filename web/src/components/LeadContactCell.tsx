import type { ReactNode } from 'react';
import { Box, Link, Stack, Typography } from '@mui/material';
import PhoneIcon from '@mui/icons-material/Phone';
import SmartphoneIcon from '@mui/icons-material/Smartphone';
import EmailIcon from '@mui/icons-material/Email';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import FoundElsewhere from './FoundElsewhere';
import { fallbacksFor, zohoSentNothing, type ContactFallback } from '../utils/leadDetails';
import { phoneCaption, telHref, type CustomerPhone } from '../utils/customerPhones';

/**
 * A lead's telephone, mobile and email on the Lead Registration list (owner, 2026-12-15: "phone and
 * email missing"). The list showed three icons and no number, so a lead whose number came only on its
 * Facebook form or WhatsApp looked like one with none. Now each number is written out and opens the
 * phone or the mail app, and a phone or email the customer's record does not have is shown with
 * where it was found - the same as the customer page (components/FoundElsewhere.tsx). Telephone
 * calls, Mobile opens a text message and Email the mail app, as the three icons did. The customer's
 * further numbers (#11, 2026-12-15) follow Telephone and Mobile, each calling, with its kind and label.
 */
export interface LeadContactish {
  phone?: string | null; mobile?: string | null; email?: string | null; dataSource?: string | null;
  /** null when it could not be read; absent from an older server. */
  contactFallbacks?: ContactFallback[] | null;
  /** The further numbers, not repeating Telephone or Mobile; null when they could not be read. */
  phones?: CustomerPhone[] | null;
}

const line = (icon: ReactNode, value: string, href: string, label: string) => (
  <Stack key={href} direction="row" gap={0.5} alignItems="center" sx={{ minWidth: 0 }}>
    {icon}
    <Link href={href} underline="hover" aria-label={label} onClick={(e) => e.stopPropagation()}
      sx={{ fontSize: 12, overflowWrap: 'anywhere' }}>{value}</Link>
  </Stack>
);

export default function LeadContactCell({ c }: { c: LeadContactish }) {
  const phone = c.phone?.trim();
  const mobile = c.mobile?.trim();
  const email = c.email?.trim();
  const found = [...fallbacksFor(c, 'phone'), ...fallbacksFor(c, 'email')];
  const more = c.phones ?? [];
  const icon = (I: typeof PhoneIcon, muted = false) => <I sx={{ fontSize: 14, flexShrink: 0 }} color={muted ? 'disabled' : 'primary'} />;
  return (
    <Stack spacing={0.25} sx={{ maxWidth: 210 }}>
      {phone && line(icon(PhoneIcon), phone, `tel:${phone}`, `Call ${phone}`)}
      {mobile && line(icon(SmartphoneIcon), mobile, `sms:${mobile}`, `Send SMS to ${mobile}`)}
      {more.map((p) => (
        <Box key={p.id} sx={{ minWidth: 0 }}>
          {line(icon(p.kind === 'whatsapp' ? WhatsAppIcon : p.kind === 'phone' ? PhoneIcon : SmartphoneIcon), p.number, telHref(p), `Call ${p.number}`)}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', pl: 2.25, fontSize: 11 }}>{phoneCaption(p)}</Typography>
        </Box>
      ))}
      {email && line(icon(EmailIcon), email, `mailto:${email}`, `Email ${email}`)}
      {found.length > 0 && (
        <Stack direction="row" gap={0.5} alignItems="flex-start">
          {icon(found[0].kind === 'email' ? EmailIcon : PhoneIcon, true)}
          <Box sx={{ fontSize: 12, minWidth: 0, overflowWrap: 'anywhere' }}><FoundElsewhere found={found} linked /></Box>
        </Stack>
      )}
      {!phone && !mobile && !email && !found.length && !more.length && (
        <Typography variant="caption" color="text.disabled">
          {zohoSentNothing(c) ? 'Zoho sent no phone or email' : 'No phone or email'}
        </Typography>
      )}
    </Stack>
  );
}
