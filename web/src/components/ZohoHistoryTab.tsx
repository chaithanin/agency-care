import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Chip, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import CallRoundedIcon from '@mui/icons-material/CallRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import StickyNote2RoundedIcon from '@mui/icons-material/StickyNote2Rounded';
import HandshakeRoundedIcon from '@mui/icons-material/HandshakeRounded';
import { api, errMsg } from '../api/client';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';
import LoadError from './LoadError';
import WebPageLink from './WebPageLink';
import EmptyState from './EmptyState';

/**
 * Zoho stage 3 (owner, 2026-11-27): what Zoho CRM holds about this customer, read-only. The calls,
 * meetings, tasks, notes and deals are a copy kept by the Zoho sync; nothing here becomes an Agency
 * Care task or deal, and nothing is written back to Zoho.
 */
interface Activity {
  module: 'Calls' | 'Events' | 'Tasks' | 'Notes' | 'Deals';
  zohoId: string;
  title: string | null;
  body: string | null;
  kind: string | null;
  status: string | null;
  occurredAt: string | null;
  durationSec: number | null;
  amount: number | null;
  zohoOwner: string | null;
}
interface History {
  total: number;
  activities: Activity[];
  zohoOwner: string | null;
  attribution: Record<string, string> | null;
  interest: Record<string, string> | null;
  place?: { city: string | null; country: string | null; page: string | null } | null;
  links: { zohoId: string | null; by: string | null }[];
}

const MODULES: { key: Activity['module']; label: string; icon: JSX.Element }[] = [
  { key: 'Calls', label: 'Calls', icon: <CallRoundedIcon fontSize="small" /> },
  { key: 'Events', label: 'Meetings', icon: <EventRoundedIcon fontSize="small" /> },
  { key: 'Tasks', label: 'Tasks', icon: <TaskAltRoundedIcon fontSize="small" /> },
  { key: 'Notes', label: 'Notes', icon: <StickyNote2RoundedIcon fontSize="small" /> },
  { key: 'Deals', label: 'Zoho deals', icon: <HandshakeRoundedIcon fontSize="small" /> },
];
const ICON = Object.fromEntries(MODULES.map((m) => [m.key, m.icon])) as Record<Activity['module'], JSX.Element>;
const SINGULAR: Record<Activity['module'], string> = { Calls: 'Call', Events: 'Meeting', Tasks: 'Task', Notes: 'Note', Deals: 'Zoho deal' };
const ATTRIBUTION_LABEL: [string, string][] = [
  ['leadSource', 'Lead source'], ['campaign', 'Campaign'], ['adSet', 'Ad set'], ['ad', 'Ad'], ['leadForm', 'Lead form'], ['facebookPage', 'Facebook page'],
];
const INTEREST_LABEL: [string, string][] = [['project', 'Project'], ['unitType', 'Unit type'], ['buyOrRent', 'Buy or rent'], ['budget', 'Budget']];

function length(sec: number | null): string | null {
  if (sec === null || sec <= 0) return null;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min${s ? ` ${s} s` : ''}` : `${s} s`;
}

/** A task's due date and a deal's closing date are days; the rest are moments. */
function whenText(a: Activity): string {
  if (!a.occurredAt) return 'No date';
  return a.module === 'Tasks' || a.module === 'Deals' ? formatDate(a.occurredAt) : formatDateTime(a.occurredAt);
}

export default function ZohoHistoryTab({ customerId }: { customerId: string }) {
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState('');
  const [only, setOnly] = useState<Activity['module'] | ''>('');

  const load = () => {
    setError(''); setData(null);
    api.get<History>(`/customer-leads/${customerId}/zoho-history`).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  };
  useEffect(load, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const a of data?.activities ?? []) c[a.module] = (c[a.module] ?? 0) + 1;
    return c;
  }, [data]);
  const shown = (data?.activities ?? []).filter((a) => !only || a.module === only);

  if (error) return <LoadError what="the Zoho history" error={error} onRetry={load} />;
  if (!data) return <CircularProgress size={24} />;

  const attribution = ATTRIBUTION_LABEL.filter(([k]) => data.attribution?.[k]);
  const interest = INTEREST_LABEL.filter(([k]) => data.interest?.[k]);
  const place = data.place ?? null;

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2 }}>
        A read-only copy from Zoho CRM. It is updated every 30 minutes while the Zoho sync is on; changes to these
        records are made in Zoho. Nothing here is an Agency Care task or deal.
      </Alert>

      {(data.zohoOwner || attribution.length > 0 || interest.length > 0 || place) && (
        <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
          <Typography fontWeight={700} gutterBottom>From the Zoho record</Typography>
          <Stack direction="row" gap={0.75} flexWrap="wrap">
            {data.zohoOwner && <Chip size="small" variant="outlined" label={`Zoho owner: ${data.zohoOwner}`} />}
            {attribution.map(([k, l]) => <Chip key={k} size="small" variant="outlined" label={`${l}: ${data.attribution![k]}`} />)}
            {interest.map(([k, l]) => <Chip key={k} size="small" color="primary" variant="outlined" label={`${l}: ${data.interest![k]}`} />)}
            {place?.city && <Chip size="small" variant="outlined" label={`City: ${place.city}`} />}
            {place?.country && <Chip size="small" variant="outlined" label={`Country: ${place.country}`} />}
          </Stack>
          {place?.page && (
            <Typography variant="body2" mt={1}>First web page: <WebPageLink url={place.page} /></Typography>
          )}
          {data.links.length > 0 && (
            <Typography variant="caption" color="text.secondary" display="block" mt={1}>
              Joined from Zoho by {[...new Set(data.links.map((l) => l.by ?? 'review'))].join(' and ')} ({data.links.length} Zoho {data.links.length === 1 ? 'record' : 'records'}).
            </Typography>
          )}
        </Paper>
      )}

      <Stack direction="row" gap={0.75} flexWrap="wrap" mb={1.5}>
        <Chip label={`All ${data.activities.length}`} color={only === '' ? 'primary' : 'default'} onClick={() => setOnly('')} />
        {MODULES.filter((m) => counts[m.key]).map((m) => (
          <Chip key={m.key} icon={m.icon} label={`${m.label} ${counts[m.key]}`} color={only === m.key ? 'primary' : 'default'} onClick={() => setOnly(m.key)} />
        ))}
      </Stack>
      {data.total > data.activities.length && (
        <Typography variant="caption" color="text.secondary" display="block" mb={1}>
          Showing the latest {data.activities.length} of {data.total}.
        </Typography>
      )}

      {shown.length === 0 ? (
        <EmptyState title="No Zoho history" message="Zoho has no calls, meetings, tasks, notes or deals for this customer — or the history has not been loaded yet (Settings → Zoho CRM)." />
      ) : (
        <Stack spacing={1}>
          {shown.map((a) => (
            <Paper key={`${a.module}:${a.zohoId}`} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" gap={1} alignItems="flex-start">
                <Box sx={{ color: 'primary.main', pt: 0.25 }}>{ICON[a.module]}</Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                    <Typography variant="body2" fontWeight={700}>{a.title || SINGULAR[a.module]}</Typography>
                    <Chip size="small" label={SINGULAR[a.module]} sx={{ height: 20 }} />
                    {a.kind && <Chip size="small" variant="outlined" label={a.kind} sx={{ height: 20 }} />}
                    {a.status && <Chip size="small" variant="outlined" color="primary" label={a.status} sx={{ height: 20 }} />}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {[whenText(a), length(a.durationSec), a.amount !== null ? formatMoney(a.amount) : null, a.zohoOwner ? `by ${a.zohoOwner} in Zoho` : null].filter(Boolean).join(' · ')}
                  </Typography>
                  {a.body && (
                    <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.body}</Typography>
                  )}
                </Box>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
    </Box>
  );
}
