import { useState } from 'react';
import { Button, Stack, Typography } from '@mui/material';
import PhoneInTalkIcon from '@mui/icons-material/PhoneInTalk';
import SmsIcon from '@mui/icons-material/Sms';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { seesOnlyOwnVisits } from '../auth/visitScope';
import { CALL_OR_TEXT_OPTIONS, type CallOrText } from '../utils/callOrText';
import { CALL_OR_TEXT_OPEN } from '../utils/planCategory';
import { toast } from './toast';

/**
 * A Call / Text plan nobody said which of the two, and the choice itself where it is read (2026-12-08).
 * The plan's salesperson and the managers get the buttons; everybody else reads that it is open. The
 * server decides again who may (`PATCH /visits/plans/:id/plan-info`, as on the activity's own page).
 */
export default function ChooseCallOrText({ planId, sellerId, onChosen }: {
  planId: string;
  /** The employee whose plan it is. */
  sellerId?: string | null;
  onChosen: (v: CallOrText) => void;
}) {
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);
  const may = !!user && (!seesOnlyOwnVisits(user.role) || (!!sellerId && user.employee?.id === sellerId));

  const choose = async (v: CallOrText) => {
    setSaving(true);
    try {
      await api.patch(`/visits/plans/${planId}/plan-info`, { plannedCommunicationType: v });
      toast.success(v === 'call' ? 'Saved as Call Agency' : 'Saved as Text Agency');
      onChosen(v);
    } catch (e) { toast.error(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    // the row opens the activity; choosing must not
    <Stack gap={0.5} alignItems="flex-start" onClick={may ? (e) => e.stopPropagation() : undefined}>
      <Typography variant="body2" fontWeight={600} color="warning.main">{CALL_OR_TEXT_OPEN}</Typography>
      {may && (
        <Stack direction="row" gap={0.75}>
          {CALL_OR_TEXT_OPTIONS.map((o) => (
            <Button key={o.value} size="small" variant="outlined" disabled={saving} onClick={() => choose(o.value)}
              startIcon={o.value === 'call' ? <PhoneInTalkIcon fontSize="small" /> : <SmsIcon fontSize="small" />} sx={{ px: 1.25 }}>
              {o.label}
            </Button>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
