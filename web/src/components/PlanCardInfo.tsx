import { useEffect, useState, type MouseEvent } from 'react';
import { Avatar, Box, Button, Stack, Typography } from '@mui/material';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import { api } from '../api/client';
import AgencyTimeline from './AgencyTimeline';
import Attachments from './Attachments';
import { AgencyNoteBanner } from './agency/AgencyNote';
import StaffName from './StaffName';
import { initialsOf } from './PersonChip';
import { formatDate, formatDateTime } from '../utils/format';
import { type PlanCard, lastTopicText, planCardIds } from '../utils/planCard';

/**
 * The cards of a set of plans, read in ONE request when the set changes (GET /appointments/plan-cards).
 * The calendar asks for a day's plans when the day is opened, or for one plan when its dialog opens -
 * never for the whole month. A failure leaves the cards out; the plans themselves are still there.
 */
export function usePlanCards(ids: readonly (string | null | undefined)[]): { cards: Record<string, PlanCard>; loading: boolean } {
  const key = planCardIds(ids).join(',');
  const [got, setGot] = useState<{ key: string; cards: Record<string, PlanCard> }>({ key: '', cards: {} });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    api.get<{ cards?: Record<string, PlanCard> }>('/appointments/plan-cards', { params: { ids: key } })
      .then((r) => { if (alive) setGot({ key, cards: r.data?.cards ?? {} }); })
      .catch(() => { if (alive) setGot({ key, cards: {} }); });
    return () => { alive = false; };
  }, [key]);
  return { cards: got.key === key ? got.cards : {}, loading: !!key && got.key !== key };
}

/**
 * A plan's card (owner, 2026-12-15): the agency's logo and note, who made the plan and when, the topic
 * planned and the last one talked about at this agency - and, on request, the agency's history and the
 * plan's files. Those two are heavy, so each loads only when its button is pressed.
 *
 * Clicks inside the card stay inside it, so a card sitting on a clickable row does not also open the row.
 */
export default function PlanCardInfo({ card, planId, agencyId, agencyName, loading }: {
  card?: PlanCard | null;
  planId: string;
  agencyId?: string | null;
  agencyName?: string | null;
  loading?: boolean;
}) {
  const [open, setOpen] = useState<'history' | 'files' | null>(null);
  if (!card) {
    return loading ? <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>Loading the plan card…</Typography> : null;
  }
  const keep = (e: MouseEvent) => e.stopPropagation();
  const toggle = (what: 'history' | 'files') => (e: MouseEvent) => { e.stopPropagation(); setOpen((o) => (o === what ? null : what)); };
  return (
    <Box onClick={keep} sx={{ mt: 1, p: 1, borderRadius: 1, border: '1px dashed', borderColor: 'divider', cursor: 'default' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Avatar src={card.agencyLogo || undefined} alt={agencyName ? `${agencyName} logo` : 'Agency logo'} variant="rounded"
          sx={{ width: 36, height: 36, fontSize: 13, bgcolor: 'grey.200', color: 'text.secondary' }}>
          {initialsOf(agencyName ?? '')}
        </Avatar>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ minWidth: 0 }}>
          Planned by{' '}
          {card.createdBy
            ? <StaffName inline name={card.createdBy.name} userId={card.createdBy.id} size={18} variant="caption" bold />
            : 'not recorded'}
          {card.createdAt ? ` · ${formatDateTime(card.createdAt)}` : ''}
        </Typography>
      </Stack>
      <AgencyNoteBanner value={card.agencyNote} dense />
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <b>Planned topic:</b> {card.plannedTopic || 'Nothing written on the plan'}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <b>Last topic:</b> {lastTopicText(card, (d) => formatDate(d))}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
        {agencyId && card.agencyInSight && (
          <Button size="small" startIcon={<HistoryRoundedIcon fontSize="small" />} onClick={toggle('history')}
            variant={open === 'history' ? 'contained' : 'text'}>
            {open === 'history' ? 'Hide history' : 'Agency history'}
          </Button>
        )}
        <Button size="small" startIcon={<AttachFileRoundedIcon fontSize="small" />} onClick={toggle('files')}
          variant={open === 'files' ? 'contained' : 'text'}>
          {open === 'files' ? 'Hide files' : 'Files'}
        </Button>
      </Stack>
      {open === 'history' && agencyId && (
        <Box sx={{ mt: 1, maxHeight: 420, overflowY: 'auto' }}><AgencyTimeline agencyId={agencyId} /></Box>
      )}
      {open === 'files' && <Box sx={{ mt: 1 }}><Attachments entity="visit_plan" id={planId} readOnly dense /></Box>}
    </Box>
  );
}
