import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Button, Chip, Grid, Link, Paper, Stack, Tooltip, Typography,
} from '@mui/material';
import Inventory2Icon from '@mui/icons-material/Inventory2Rounded';
import ChatBubbleIcon from '@mui/icons-material/ChatBubbleOutline';
import ForumIcon from '@mui/icons-material/Forum';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import StorefrontIcon from '@mui/icons-material/Storefront';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { seesAgencyInbox } from '../../auth/agencyInboxAccess';
import { seesOnlineSale } from '../../auth/onlineSaleAccess';
import AgencyTimeline from '../AgencyTimeline';
import AgencyLastVisitCard from '../AgencyLastVisitCard';
import AgencyContactsCard from '../agency/AgencyContactsCard';
import AgencyNotesCard from '../agency/AgencyNotesCard';
import { agencyLinks, mapUrlOf } from '../../utils/agencyLinks';
import { agencyChatLinks, giveMaterialsPath, type ChatKind } from '../../utils/onboardingAgency';
import { CHANNEL_NAME, type Channel } from '../../utils/inbox';
import { materialStageTone, pathForRequest, type MaterialListRow } from '../../utils/agencyRequests';
import { statusColor } from '../../utils/status';
import { formatDateTime } from '../../utils/format';
import type { OnbDetail, OnbInboxChat } from './types';

/**
 * The agency's info and activities on its onboarding (owner, 2026-12-15, #44). Nothing of its own: the
 * agency page's cards and its Activity timeline, on the agency page's endpoints - each asks for itself
 * whether this person may see the agency, as it does there.
 */
export default function OnboardingAgencyPanel({ d }: { d: OnbDetail }) {
  const a = d.agency;
  const links = agencyLinks(a);
  const mapUrl = mapUrlOf(a as never);
  const Row = ({ label, value }: { label: string; value: unknown }) => (
    <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
      <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>
        {value === null || value === undefined || value === '' ? '—' : String(value)}
      </Typography>
    </Stack>
  );
  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={8}>
        <Paper sx={{ p: 2, borderRadius: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1} mb={1}>
            <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Activities</Typography>
            <Button size="small" startIcon={<StorefrontIcon />} component={RouterLink} to={`/agencies/${a.id}`}>Open agency page</Button>
          </Stack>
          {/* the agency page's Activity tab: visits, calls, deals, tasks and the rest, on its own endpoint */}
          <AgencyTimeline agencyId={a.id} />
        </Paper>
      </Grid>
      <Grid item xs={12} md={4}>
        <Stack spacing={2}>
          <Paper sx={{ p: 2, borderRadius: 3 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Agency Details</Typography>
            <Row label="Contact person" value={a.ownerName} />
            <Row label="Phone" value={a.phone} />
            <Row label="Email" value={a.email} />
            <Row label="Province" value={a.province} />
            <Row label="Zone" value={a.zone} />
            <Row label="Address" value={a.address} />
            {mapUrl && (
              <Link href={mapUrl} target="_blank" rel="noopener noreferrer" variant="caption">View on map</Link>
            )}
            {links.map((l) => (
              <Stack key={l.kind} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{l.label}</Typography>
                {l.url
                  ? <Link href={l.url} target="_blank" rel="noopener noreferrer" variant="caption"
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3, wordBreak: 'break-all', textAlign: 'right' }}>
                      {l.value} <OpenInNewIcon sx={{ fontSize: 12 }} />
                    </Link>
                  : <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>{l.value}</Typography>}
              </Stack>
            ))}
          </Paper>
          <AgencyNotesCard agencyId={a.id} />
          <AgencyLastVisitCard agencyId={a.id} />
          <AgencyContactsCard agencyId={a.id} />
        </Stack>
      </Grid>
    </Grid>
  );
}

const CHAT_ICON: Record<ChatKind, JSX.Element> = {
  line: <ChatBubbleIcon fontSize="small" sx={{ color: '#06C755' }} />,
  lineOa: <ChatBubbleIcon fontSize="small" sx={{ color: '#06C755' }} />,
  lineGroup: <ForumIcon fontSize="small" sx={{ color: '#06C755' }} />,
  whatsapp: <WhatsAppIcon fontSize="small" sx={{ color: '#25D366' }} />,
};

/**
 * Give the agency materials (owner, 2026-12-15, #44): the Marketing Material Request form, opened for
 * this agency - the existing flow, with its approval, stock and hand-over (which writes the distribution
 * log). Under it, that flow's own requests for this agency, on its own endpoint and visibility.
 */
export function GiveMaterialsPanel({ d, purpose }: { d: OnbDetail; purpose: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<MaterialListRow[] | null>(null);
  useEffect(() => {
    api.get<MaterialListRow[]>('/material-requests', { params: { agencyId: d.agency.id } })
      .then((r) => setRows(Array.isArray(r.data) ? r.data : [])).catch(() => setRows([]));
  }, [d.agency.id]);
  const give = () => navigate(giveMaterialsPath(d.agency.id), {
    state: { materials: { agency: { id: d.agency.id, name: d.agency.name, code: d.agency.code ?? null }, purpose } },
  });
  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1} flexWrap="wrap" useFlexGap>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="subtitle1" fontWeight={800}>Materials for the agency</Typography>
          <Typography variant="caption" color="text.secondary">
            A Marketing Material Request: approved, taken from stock and handed over with proof.
          </Typography>
        </Box>
        <Button variant="contained" size="small" startIcon={<Inventory2Icon />} disabled={!!d.completedAt} onClick={give}>
          Give materials
        </Button>
      </Stack>
      {rows && rows.length > 0 && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          {rows.slice(0, 8).map((r) => (
            <Tooltip key={r.id} title={[r.summary, r.purpose].filter(Boolean).join(' · ') || r.requestNo}>
              <Chip size="small" clickable component={RouterLink} to={pathForRequest('materials', r.id)}
                color={statusColor(materialStageTone(r.stage))} label={`${r.requestNo} · ${r.stageLabel ?? r.stage}`} />
            </Tooltip>
          ))}
          {rows.length > 8 && <Typography variant="caption" color="text.secondary">and {rows.length - 8} more</Typography>}
        </Stack>
      )}
      {rows && rows.length === 0 && (
        <Typography variant="caption" color="text.secondary">No material request for this agency yet.</Typography>
      )}
    </Paper>
  );
}

/**
 * The agency's chats, one click each (owner, 2026-12-15, #44: "a link to its chats"): its LINE, LINE OA,
 * group chat and WhatsApp, and its chats in the Agency (or Unified) Inbox. An opened LINE or WhatsApp is
 * logged as on the agency page, so it counts in the agency's "Chats opened". Nothing is shown when the
 * agency has none.
 */
export function OnboardingChatLinks({ agencyId, d }: { agencyId: string; d: OnbDetail }) {
  const { user } = useAuth();
  const [all, setAll] = useState<OnbInboxChat[]>([]);
  useEffect(() => {
    api.get<{ inbox: OnbInboxChat[] }>(`/agency-onboarding/${agencyId}/chats`)
      .then((r) => setAll(r.data?.inbox ?? [])).catch(() => setAll([]));
  }, [agencyId]);
  // only the Inbox pages this person is offered; the Inbox asks again, per chat, when one opens
  const inbox = all.filter((c) => (c.space === 'agency' ? seesAgencyInbox(user) : seesOnlineSale(user)));
  const external = agencyChatLinks(d.agency, d.data?.phase2?.groupLink);
  if (!external.length && !inbox.length) return null;
  const logOpened = (channel: 'line' | 'whatsapp') => {
    api.post(`/agencies/${agencyId}/log-communication`, { channel }).catch(() => {});
  };
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
      <Typography variant="caption" color="text.secondary">Agency chats:</Typography>
      {external.map((l) => (
        <Tooltip key={l.kind} title={`${l.label}: ${l.value}`}>
          <Chip size="small" variant="outlined" icon={CHAT_ICON[l.kind]} label={l.label} clickable
            component="a" href={l.url} target="_blank" rel="noopener noreferrer" onClick={() => logOpened(l.channel)} />
        </Tooltip>
      ))}
      {inbox.map((c) => (
        <Tooltip key={c.id} title={`${c.space === 'agency' ? 'Agency Inbox' : 'Unified Inbox'} · last message ${formatDateTime(c.lastAt)}`}>
          <Chip size="small" variant="outlined" icon={<ForumIcon fontSize="small" />} clickable component={RouterLink} to={c.path}
            label={`${CHANNEL_NAME[c.channel as Channel] ?? c.channel}${c.group ? ' group' : ''}${c.name ? ` · ${c.name}` : ''}`} />
        </Tooltip>
      ))}
    </Stack>
  );
}
