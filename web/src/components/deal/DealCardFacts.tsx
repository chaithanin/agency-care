import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import CloudDownloadRoundedIcon from '@mui/icons-material/CloudDownloadRounded';
import BoltRoundedIcon from '@mui/icons-material/BoltRounded';
import { ChannelIcon } from '../../pages/online-sale/inbox/ChannelAvatar';
import { ago } from '../../pages/online-sale/onlineLeads';
import { channelLabel } from '../../constants/channels';
import { formatDateTime } from '../../utils/format';
import {
  dueWords, inboxChannelOf, lateWords, whenText,
  type CardFollowUp, type CardJourney, type CardLastActivity, type CardLeadSource,
} from './dealCard';

/**
 * The facts on a deal's card that came with the owner's notes of 2026-12-10 (51.jpg, 58.jpg, 62.jpg):
 * when it was added ("Today, 14:30"), when somebody last worked on it, where the customer came from,
 * how far along they are, and the follow-up owed - with how late it is, large, because that is what
 * the seller has to act on. Words in dealCard.ts; the facts from api/src/deals.
 */

const MODE_SHORT: Record<CardLeadSource['mode'], string> = { manual: 'Manual', auto: 'Auto', import: 'Import' };
const MODE_ICON = { manual: EditNoteRoundedIcon, auto: BoltRoundedIcon, import: CloudDownloadRoundedIcon } as const;

/** "Auto · Zoho · Facebook", with the channel's icon when there is one. */
export function DealSourceBadge({ source }: { source: CardLeadSource | null | undefined }) {
  if (!source) return null;
  const channel = source.channel ? channelLabel(source.channel) : '';
  const parts = [MODE_SHORT[source.mode]];
  if (source.origin !== 'created') parts.push(source.originLabel);
  // the origin often names the channel already: "Facebook Lead Ads" needs no "Facebook" after it
  if (channel && !source.originLabel.toLowerCase().includes(channel.toLowerCase())) parts.push(channel);
  const icon = inboxChannelOf(source.channel);
  const ModeIcon = MODE_ICON[source.mode];
  return (
    <Tooltip title={`${source.modeLabel}: ${source.originLabel}${channel ? ` · ${channel}` : ''}`}>
      <Chip size="small" variant="outlined"
        icon={icon ? <Box component="span" sx={{ display: 'inline-flex', ml: '4px !important' }}><ChannelIcon channel={icon} size={13} /></Box> : <ModeIcon sx={{ fontSize: '13px !important' }} />}
        label={parts.join(' · ')}
        sx={{ height: 18, fontSize: 10, maxWidth: 200, color: source.mode === 'manual' ? 'text.secondary' : 'text.primary' }} />
    </Tooltip>
  );
}

/** Where the customer stands: "Seen the project: Lumina". */
export function DealJourneyChip({ journey }: { journey: CardJourney | null | undefined }) {
  if (!journey) return null;
  const text = journey.detail && journey.key === 'seen_project' ? `${journey.label}: ${journey.detail}` : journey.label;
  return (
    <Tooltip title={`Journey: ${journey.label}${journey.detail ? ` · ${journey.detail}` : ''}`}>
      <Chip size="small" color="secondary" variant="outlined" label={text} sx={{ height: 18, fontSize: 10, maxWidth: 200 }} />
    </Tooltip>
  );
}

/** "Added Today, 14:30". */
export function DealAdded({ at }: { at: string | null | undefined }) {
  if (!at) return null;
  return (
    <Typography fontSize={10.5} color="text.secondary" sx={{ mt: 0.5 }}>
      Added {whenText(at)}
    </Typography>
  );
}

/** "Updated 3 h ago", with what it was and the exact time on hover. */
export function DealLastActivity({ last }: { last: CardLastActivity | null | undefined }) {
  if (!last) return null;
  return (
    <Tooltip title={`${last.label} · ${formatDateTime(last.at)}`}>
      <Stack direction="row" alignItems="center" spacing={0.25} sx={{ minWidth: 0 }}>
        <HistoryRoundedIcon sx={{ fontSize: 13, color: 'text.secondary' }} />
        <Typography fontSize={11} fontWeight={700} color="text.secondary" noWrap>
          Updated {ago(last.at)}
        </Typography>
      </Stack>
    </Tooltip>
  );
}

/** The follow-up owed: how late, large and bold; else when it is due; and where it was set. */
export function DealFollowUp({ followUp }: { followUp: CardFollowUp | null | undefined }) {
  if (!followUp) {
    return (
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.5 }}>
        <EventBusyIcon sx={{ fontSize: 13, color: 'text.disabled' }} />
        <Typography fontSize={10.5} color="text.secondary">No follow-up set</Typography>
      </Stack>
    );
  }
  const late = lateWords(followUp);
  return (
    <Box sx={{ mt: 0.5 }}>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <EventBusyIcon sx={{ fontSize: late ? 16 : 13, color: late ? 'error.main' : 'info.main' }} />
        {late
          ? <Typography fontSize={15} fontWeight={800} color="error.main" lineHeight={1.2}>{late}</Typography>
          : <Typography fontSize={11.5} fontWeight={700} color="info.main">{dueWords(followUp)}</Typography>}
      </Stack>
      <Typography fontSize={10.5} color="text.secondary">
        {late ? `Was due ${whenText(followUp.at)} · ` : ''}{followUp.from}
      </Typography>
    </Box>
  );
}
