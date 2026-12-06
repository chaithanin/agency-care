import { useEffect, useState } from 'react';
import { MenuItem, Stack, TextField } from '@mui/material';
import { api } from '../api/client';
import { CAMPAIGN_RESPONSES, type CallCampaign } from '../utils/callCampaigns';

/**
 * "What was this call for?" on the forms that log a call (Log a call, an agency's Call button).
 *
 * Lists the OPEN campaigns - an invitation round such as the Grand Opening of LOVE IT SHOWROOM -
 * and, once one is picked, how the other side answered. With no open campaign it shows nothing,
 * so an ordinary call is logged exactly as before.
 */
export interface CampaignValue { campaignId: string; campaignResponse: string }

export const NO_CAMPAIGN: CampaignValue = { campaignId: '', campaignResponse: '' };

export default function CallCampaignFields({ value, onChange }: { value: CampaignValue; onChange: (v: CampaignValue) => void }) {
  const [campaigns, setCampaigns] = useState<CallCampaign[]>([]);
  useEffect(() => {
    api.get<CallCampaign[]>('/calls/campaigns', { params: { active: 1 } })
      .then((r) => setCampaigns(r.data ?? []))
      .catch(() => setCampaigns([]));
  }, []);

  if (!campaigns.length && !value.campaignId) return null;
  return (
    <Stack spacing={2}>
      <TextField select size="small" fullWidth label="What was this call for?" value={value.campaignId}
        onChange={(e) => onChange({ campaignId: e.target.value, campaignResponse: e.target.value ? value.campaignResponse : '' })}>
        <MenuItem value="">An ordinary call</MenuItem>
        {campaigns.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
      </TextField>
      {value.campaignId && (
        <TextField select size="small" fullWidth label="What did they say?" value={value.campaignResponse}
          onChange={(e) => onChange({ ...value, campaignResponse: e.target.value })}>
          <MenuItem value="">Not decided / not reached</MenuItem>
          {CAMPAIGN_RESPONSES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
        </TextField>
      )}
    </Stack>
  );
}

/** The two fields as `POST /calls` takes them - nothing at all for an ordinary call. */
export function campaignPayload(v: CampaignValue): { campaignId?: string; campaignResponse?: string } {
  return v.campaignId ? { campaignId: v.campaignId, ...(v.campaignResponse ? { campaignResponse: v.campaignResponse } : {}) } : {};
}
