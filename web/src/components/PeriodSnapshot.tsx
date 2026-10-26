import { useEffect, useState } from 'react';
import { Box, Paper, Stack, Tooltip, Typography } from '@mui/material';
import { InfoOutlined } from '@mui/icons-material';
import { api } from '../api/client';
import { formatMoneyShort } from '../utils/format';

/**
 * The strip every report carries (owner, 2026-10-26): how many customers this period, how many
 * deals closed, how many units on hold.
 *
 * ONE component against ONE endpoint, on every report page. Each page counting for itself is how a
 * manager gets two answers to one question from two tabs of the same screen — the bug this codebase
 * keeps producing — so the figures are not passed in as props and cannot be recomputed locally.
 *
 * It fails quietly on purpose. A report is useful without this strip, so a failed load hides it
 * rather than putting an error across the top of a page whose own data arrived perfectly well.
 */

interface Snapshot {
  from: string;
  to: string;
  customers: { total: number; newCustomers: number; agencyBrought: number };
  closed: { deals: number; units: number; value: number };
  holding: { startedInPeriod: number; liveNow: number; units: number; amount: number };
  basis: { customers: string; closed: string; holding: string };
}

function Figure({ label, value, sub, basis }: { label: string; value: string; sub?: string; basis?: string }) {
  return (
    <Box sx={{ minWidth: 120, flex: '1 1 120px' }}>
      <Stack direction="row" spacing={0.5} alignItems="center">
        <Typography variant="caption" color="text.secondary" fontWeight={600} noWrap>{label}</Typography>
        {basis && (
          <Tooltip title={basis} enterTouchDelay={0}>
            <InfoOutlined sx={{ fontSize: 13, color: 'text.disabled' }} />
          </Tooltip>
        )}
      </Stack>
      <Typography variant="h6" fontWeight={800} color="primary.main" lineHeight={1.2}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary" noWrap>{sub}</Typography>}
    </Box>
  );
}

export default function PeriodSnapshot({ from, to }: { from: string; to: string }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);

  useEffect(() => {
    let alive = true;
    api.get('/reports/period-snapshot', { params: { from, to } })
      .then((r) => { if (alive) setSnap(r.data); })
      .catch(() => { if (alive) setSnap(null); });
    return () => { alive = false; };
  }, [from, to]);

  if (!snap) return null;

  const fmt = (n: number) => n.toLocaleString('en-US');
  return (
    <Paper sx={{ p: 2, mb: 2, borderRadius: 2, borderLeft: '4px solid', borderColor: 'primary.main' }}>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <Figure
          label="Customers"
          value={fmt(snap.customers.total)}
          sub={`${fmt(snap.customers.newCustomers)} new · ${fmt(snap.customers.agencyBrought)} by agency`}
          basis={snap.basis.customers}
        />
        <Figure
          label="Deals Closed"
          value={fmt(snap.closed.deals)}
          sub={`${formatMoneyShort(snap.closed.value)} · ${fmt(snap.closed.units)} unit${snap.closed.units === 1 ? '' : 's'}`}
          basis={snap.basis.closed}
        />
        <Figure
          label="Holding"
          value={fmt(snap.holding.startedInPeriod)}
          sub={`${fmt(snap.holding.liveNow)} live now · ${formatMoneyShort(snap.holding.amount)}`}
          basis={snap.basis.holding}
        />
      </Stack>
    </Paper>
  );
}
