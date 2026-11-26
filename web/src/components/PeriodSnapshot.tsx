import { useEffect, useState } from 'react';
import { ButtonBase, Paper, Stack, Tooltip, Typography } from '@mui/material';
import { InfoOutlined } from '@mui/icons-material';
import { api } from '../api/client';
import { formatMoneyShort } from '../utils/format';
import PeriodSnapshotDrill, { SnapshotFigure } from './PeriodSnapshotDrill';

/**
 * The strip every report carries (owner, 2026-10-26): how many customers this period, how many
 * deals closed, how many units on hold.
 *
 * ONE component against ONE endpoint, on every report page. Each page counting for itself is how a
 * manager gets two answers to one question from two tabs of the same screen — the bug this codebase
 * keeps producing — so the figures are not passed in as props and cannot be recomputed locally.
 *
 * Each figure opens the records behind it (owner, 2026-11-26). That list is a separate component
 * with its own request, loaded only when it is opened, so this one still makes exactly one call.
 *
 * It fails quietly on purpose. A report is useful without this strip, so a failed load hides it
 * rather than putting an error across the top of a page whose own data arrived perfectly well.
 */

interface Snapshot {
  from: string;
  to: string;
  customers: { total: number; newCustomers: number; agencyBrought: number };
  closed: { deals: number; units: number; value: number; cancelled?: number; source?: 'mango' | 'agency_care' };
  holding: {
    liveNow: number; holding?: number; reservation?: number; enteredInPeriod?: number;
    startedInPeriod: number; units: number; amount: number;
  };
  basis: { customers: string; closed: string; holding: string };
}

function Figure({ label, value, sub, basis, onOpen }: { label: string; value: string; sub?: string; basis?: string; onOpen: () => void }) {
  return (
    <ButtonBase onClick={onOpen} aria-label={`${label}: ${value}. Open the list`}
      sx={{
        minWidth: 120, flex: '1 1 120px', display: 'block', textAlign: 'left', borderRadius: 1.5, p: 1, m: -1,
        '&:hover': { bgcolor: 'action.hover' }, '&:hover .open-hint': { opacity: 1 },
      }}>
      <Stack direction="row" spacing={0.5} alignItems="center">
        <Typography variant="caption" color="text.secondary" fontWeight={600} noWrap>{label}</Typography>
        {basis && (
          <Tooltip title={basis} enterTouchDelay={0}>
            <InfoOutlined sx={{ fontSize: 13, color: 'text.disabled' }} onClick={(e) => e.stopPropagation()} />
          </Tooltip>
        )}
      </Stack>
      <Typography variant="h6" fontWeight={800} color="primary.main" lineHeight={1.2}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{sub}</Typography>}
      <Typography className="open-hint" variant="caption" color="primary.main" sx={{ opacity: 0.6, fontWeight: 600 }}>View list ›</Typography>
    </ButtonBase>
  );
}

export default function PeriodSnapshot({ from, to }: { from: string; to: string }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [open, setOpen] = useState<SnapshotFigure | null>(null);

  useEffect(() => {
    let alive = true;
    api.get('/reports/period-snapshot', { params: { from, to } })
      .then((r) => { if (alive) setSnap(r.data); })
      .catch(() => { if (alive) setSnap(null); });
    return () => { alive = false; };
  }, [from, to]);

  if (!snap) return null;

  const fmt = (n: number) => n.toLocaleString('en-US');
  const h = snap.holding;
  const c = snap.closed;
  return (
    <Paper sx={{ p: 2, mb: 2, borderRadius: 2, borderLeft: '4px solid', borderColor: 'primary.main' }}>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <Figure
          label="Customers"
          value={fmt(snap.customers.total)}
          sub={`${fmt(snap.customers.newCustomers)} new · ${fmt(snap.customers.agencyBrought)} by agency`}
          basis={snap.basis.customers}
          onOpen={() => setOpen('customers')}
        />
        <Figure
          label={c.source === 'mango' ? 'Deals Closed · Mango' : 'Deals Closed'}
          value={fmt(c.deals)}
          sub={`${formatMoneyShort(c.value)} · ${fmt(c.units)} unit${c.units === 1 ? '' : 's'}${c.cancelled ? ` · ${fmt(c.cancelled)} cancelled` : ''}`}
          basis={snap.basis.closed}
          onOpen={() => setOpen('closed')}
        />
        <Figure
          label="Holding / Reservation"
          value={fmt(h.liveNow)}
          sub={`${fmt(h.holding ?? 0)} holding · ${fmt(h.reservation ?? 0)} reservation · ${formatMoneyShort(h.amount)}${h.enteredInPeriod ? ` · ${fmt(h.enteredInPeriod)} new this period` : ''}`}
          basis={snap.basis.holding}
          onOpen={() => setOpen('holding')}
        />
      </Stack>
      {open && <PeriodSnapshotDrill figure={open} from={snap.from} to={snap.to} onClose={() => setOpen(null)} />}
    </Paper>
  );
}
