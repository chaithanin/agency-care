import { useEffect, useState } from 'react';
import { MenuItem, Stack, TextField } from '@mui/material';
import { api } from '../api/client';
import { CALL_STATUSES, CAMPAIGN_RESPONSES, type CallCampaign } from '../utils/callCampaigns';

/**
 * "What was this call for?" on the forms that log a call (Log a call, an agency's Call button).
 *
 * Lists the OPEN campaigns (special tasks) - an invitation round such as the Grand Opening of LOVE IT
 * SHOWROOM - and, once one is picked, how the call went and what the customer said. With no open
 * campaign it shows nothing, so an ordinary call is logged exactly as before.
 */
export interface CampaignValue { campaignId: string; campaignCallStatus: string; campaignResponse: string }

export const NO_CAMPAIGN: CampaignValue = { campaignId: '', campaignCallStatus: '', campaignResponse: '' };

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
        onChange={(e) => onChange(e.target.value ? { ...value, campaignId: e.target.value } : NO_CAMPAIGN)}>
        <MenuItem value="">An ordinary call</MenuItem>
        {campaigns.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
      </TextField>
      {value.campaignId && (
        <Stack direction="row" spacing={1.5}>
          <TextField select size="small" fullWidth label="Call status" value={value.campaignCallStatus}
            onChange={(e) => onChange({ ...value, campaignCallStatus: e.target.value })}>
            <MenuItem value="">Not said</MenuItem>
            {CALL_STATUSES.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" fullWidth label="Invitation result" value={value.campaignResponse}
            onChange={(e) => onChange({ ...value, campaignResponse: e.target.value })}>
            <MenuItem value="">No result yet</MenuItem>
            {CAMPAIGN_RESPONSES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
          </TextField>
        </Stack>
      )}
    </Stack>
  );
}

/** The fields as `POST /calls` takes them - nothing at all for an ordinary call. */
export function campaignPayload(v: CampaignValue): { campaignId?: string; campaignCallStatus?: string; campaignResponse?: string } {
  if (!v.campaignId) return {};
  return {
    campaignId: v.campaignId,
    ...(v.campaignCallStatus ? { campaignCallStatus: v.campaignCallStatus } : {}),
    ...(v.campaignResponse ? { campaignResponse: v.campaignResponse } : {}),
  };
}
