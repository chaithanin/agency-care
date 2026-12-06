import { useState } from 'react';
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { toast } from './toast';
import { CALL_STATUSES, CAMPAIGN_RESPONSES, readResponse, type CallCampaign } from '../utils/callCampaigns';

/**
 * Say what a call was for, after it was made (owner, 2026-12-06).
 *
 * Most calls are made on the phone and arrive here through SureMDM with nothing but a number. The
 * person who made one - or a manager - can put it in a campaign ("Grand Opening - LOVE IT
 * SHOWROOM") and record how it went and the answer, which is what the special task report counts. Shown in a call's
 * opened row on the Call Log. The server checks the same rule (call-campaign.rules.ts mayTagCall).
 */
interface TaggableCall {
  id: string; employeeId?: string | null; createdById?: string | null;
  campaignId?: string | null; campaignResponse?: string | null; campaignCallStatus?: string | null;
}

export default function CallCampaignTag({ call, campaigns, onSaved }: { call: TaggableCall; campaigns: CallCampaign[]; onSaved: () => void }) {
  const { user } = useAuth();
  const isMgr = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '');
  const mine = (!!call.createdById && call.createdById === user?.id) || (!!call.employeeId && call.employeeId === user?.employee?.id);
  const [campaignId, setCampaignId] = useState(call.campaignId ?? '');
  // An answer saved before the special task (yes / maybe / no / call_back) shows as today's.
  const savedResponse = readResponse(call.campaignResponse) ?? '';
  const [response, setResponse] = useState<string>(savedResponse);
  const [callStatus, setCallStatus] = useState(call.campaignCallStatus ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  // The open campaigns, and the call's own even if it has closed since, so its name still shows.
  const choices = campaigns.filter((c) => c.active || c.id === call.campaignId);
  if (!(isMgr || mine) || !choices.length) return null;
  const changed = campaignId !== (call.campaignId ?? '') || response !== savedResponse || callStatus !== (call.campaignCallStatus ?? '');

  const save = async () => {
    setSaving(true); setErr('');
    try {
      await api.patch(`/calls/${call.id}/campaign`, {
        campaignId: campaignId || null,
        campaignCallStatus: campaignId ? callStatus || null : null,
        campaignResponse: campaignId ? response || null : null,
      });
      toast.success(campaignId ? 'Saved to the campaign' : 'Taken out of the campaign');
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Stack spacing={1} sx={{ mb: 1.5, maxWidth: 820 }}>
      <Typography variant="subtitle2">📣 What was this call for?</Typography>
      {err && <Alert severity="error">{err}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
        <TextField select size="small" fullWidth label="Campaign" value={campaignId}
          onChange={(e) => { setCampaignId(e.target.value); if (!e.target.value) { setResponse(''); setCallStatus(''); } }}>
          <MenuItem value="">An ordinary call</MenuItem>
          {choices.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (closed)'}</MenuItem>)}
        </TextField>
        <TextField select size="small" fullWidth label="Call status" value={callStatus} disabled={!campaignId}
          onChange={(e) => setCallStatus(e.target.value)}>
          <MenuItem value="">Not said</MenuItem>
          {CALL_STATUSES.map((s) => <MenuItem key={s.key} value={s.key}>{s.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" fullWidth label="Invitation result" value={response} disabled={!campaignId}
          onChange={(e) => setResponse(e.target.value)}>
          <MenuItem value="">No result yet</MenuItem>
          {CAMPAIGN_RESPONSES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
        </TextField>
        <Button variant="contained" size="small" onClick={save} disabled={!changed || saving} sx={{ whiteSpace: 'nowrap', minWidth: 80 }}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </Stack>
    </Stack>
  );
}
