import { useState } from 'react';
import { FormControlLabel, Stack, Switch, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import { formatDateTime } from '../utils/format';

/**
 * Marketing consent (owner, 2026-11-27, Meta phase 5). Only a customer ticked here is ever sent to
 * Meta - in a customer-list audience or through the Conversions API - and only hashed. Off by
 * default: nobody is sent until a person who works the customer ticks it.
 */
export default function MarketingConsentRow({ lead, onChanged }: {
  lead: { id: string; marketingConsent?: boolean | null; marketingConsentAt?: string | null; marketingConsentByName?: string | null };
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const on = !!lead.marketingConsent;
  const flip = async (consent: boolean) => {
    setBusy(true);
    try {
      await api.patch(`/customer-leads/${lead.id}/marketing-consent`, { consent });
      toast.success(consent ? 'Marketing consent recorded' : 'Marketing consent withdrawn');
      onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} flexWrap="wrap" sx={{ py: 0.5 }}>
      <FormControlLabel
        control={<Switch size="small" checked={on} disabled={busy} onChange={(e) => flip(e.target.checked)} />}
        label={<Typography variant="caption">Agrees to marketing use (Meta audiences and conversions, hashed)</Typography>}
      />
      {lead.marketingConsentAt && (
        <Typography variant="caption" color="text.secondary">
          {on ? 'Given' : 'Withdrawn'} {formatDateTime(lead.marketingConsentAt)}{lead.marketingConsentByName ? ` · ${lead.marketingConsentByName}` : ''}
        </Typography>
      )}
    </Stack>
  );
}
