import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Paper, Stack, Tooltip, Typography } from '@mui/material';
import { api } from '../../api/client';
import { formatDateTime } from '../../utils/format';

interface SyncStatus {
  serverTime: string;
  bookingSystem: { lastReceivedAt: string | null; lastProcessedAt: string | null; eventCounts: Record<string, number>; needsAttention: number; mode: string };
  mango: {
    mode: string; outboundConfigured: boolean; inboundConfigured: boolean;
    units: { rows: number; lastSyncedAt: string | null }; projects: { rows: number; lastSyncedAt: string | null };
    customers: { rows: number; lastSyncedAt: string | null }; bookings: { rows: number; lastSyncedAt: string | null; unknownStatus: number };
  };
  quality: { holdingsCounted: number; holdingsDeletedExcluded: number; holdingsWithoutSeller: number; holdingsWithoutDeadline: number };
}

/** Age of a timestamp as colour: fresh < 1 day, stale < 7 days, else old; null = never. */
const freshness = (iso: string | null): 'success' | 'warning' | 'error' => {
  if (!iso) return 'error';
  const days = (Date.now() - new Date(iso).getTime()) / 86400000;
  return days < 1 ? 'success' : days < 7 ? 'warning' : 'error';
};
const when = (iso: string | null) => (iso ? formatDateTime(iso) : 'never');

/** Shown when a Team / Seller filter is on: the KPI tiles are then NOT company-wide. */
export function ScopeNotice({ team, seller, onClear }: { team?: string; seller?: string; onClear: () => void }) {
  if (!team && !seller) return null;
  return (
    <Alert severity="info" sx={{ mb: 2 }} action={<Button size="small" onClick={onClear}>Show everyone</Button>}>
      Numbers below are filtered to <b>{[team && `team ${team}`, seller && `seller ${seller}`].filter(Boolean).join(' · ')}</b> — they are not company-wide.
      Total Active Agencies is always company-wide.
    </Alert>
  );
}

/** Last-synced per data source + data-quality counters (read-only). */
export function DataSyncStrip({ reloadKey }: { reloadKey: number }) {
  const [d, setD] = useState<SyncStatus | null>(null);
  useEffect(() => { api.get<SyncStatus>('/dashboard/sync-status').then((r) => setD(r.data)).catch(() => setD(null)); }, [reloadKey]);
  if (!d) return null;
  const m = d.mango;
  const chip = (label: string, iso: string | null, tip: string) => (
    <Tooltip title={tip}><Chip size="small" variant="outlined" color={freshness(iso)} label={`${label}: ${when(iso)}`} /></Tooltip>
  );
  return (
    <Paper variant="outlined" sx={{ p: 1.5, mt: 2 }}>
      <Typography variant="caption" fontWeight={800} color="text.secondary">DATA SOURCES · last synced</Typography>
      <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mt: 0.75 }}>
        {chip('Booking system (last event)', d.bookingSystem.lastReceivedAt, d.bookingSystem.mode)}
        {chip('Mango units', m.units.lastSyncedAt, `${m.units.rows} rows · ${m.mode}`)}
        {chip('Mango projects', m.projects.lastSyncedAt, `${m.projects.rows} rows`)}
        {chip('Mango customers', m.customers.lastSyncedAt, `${m.customers.rows} rows`)}
        {chip('Mango bookings', m.bookings.lastSyncedAt, `${m.bookings.rows} rows`)}
        {!m.outboundConfigured && !m.inboundConfigured && <Chip size="small" color="warning" label="Mango not connected" />}
        {d.bookingSystem.needsAttention > 0 && <Chip size="small" color="error" label={`${d.bookingSystem.needsAttention} Booking events unmatched/failed`} />}
        {m.bookings.unknownStatus > 0 && <Chip size="small" color="error" label={`${m.bookings.unknownStatus} Mango bookings with unknown status`} />}
      </Stack>
      <Box sx={{ mt: 0.75 }}>
        <Typography variant="caption" color="text.disabled">
          Holding counted: {d.quality.holdingsCounted} (deleted excluded: {d.quality.holdingsDeletedExcluded}) · without seller: {d.quality.holdingsWithoutSeller} · without deadline: {d.quality.holdingsWithoutDeadline}
          {' '}· server time {formatDateTime(d.serverTime)} (Bangkok day boundaries)
        </Typography>
      </Box>
    </Paper>
  );
}
