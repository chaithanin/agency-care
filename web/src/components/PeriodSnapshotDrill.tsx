import { useEffect, useState } from 'react';
import {
  Box, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Stack, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../api/client';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import RecordActions from './RecordActions';
import SearchField from './SearchField';
import WrittenReport from './WrittenReport';
import { formatDate, formatDateTime, formatMoneyShort } from '../utils/format';
import { textMatches } from '../utils/textMatch';
import { MangoFreshness, mangoReadText } from '../utils/mangoFreshness';

/**
 * What is behind a figure on the report strip (owner, 2026-11-26).
 *
 * Its own component, with its own request, so the strip itself keeps exactly one fetch — the figures
 * — and this list is only loaded when somebody opens it. The list comes from the same server readers
 * as the figure, so the number and the rows cannot describe different sets.
 */
export type SnapshotFigure = 'customers' | 'closed' | 'holding';

const TITLE: Record<SnapshotFigure, string> = {
  customers: 'Customers',
  closed: 'Deals closed — rooms sold',
  holding: 'On hold now — the Holding / Reservation column',
};

interface CustomerRow {
  id: string; date: string; customer: string | null; leadId: string | null; kind: string | null;
  agencyId: string | null; agency: string | null; brought: boolean; seller: string | null;
  status: string; visits: number; link: string;
  /** What was written on each of the person's visits, newest first. */
  reports?: { id: string; date: string; text: string }[];
}
interface SoldRow {
  id: string; date: string | null; project: string | null; building: string | null; room: string | null;
  roomType: string | null; customer: string | null; seller: string | null; company: string;
  bookNumber: string | null; contractNumber: string | null; value: number;
}
interface HoldRow {
  id: string; bookingNo: string | null; status: string; agencyId: string | null; agency: string; agent: string;
  customer: string; leadId: string | null; project: string; room: string; roomType: string; value: number;
  sale: string; closer: string; since: string | null; link: string;
  /** Rooms of the deal the unit list already has as booked or sold: the deal was not moved on. */
  roomsGone?: string[];
}
interface Rows {
  basis: string;
  source?: 'mango' | 'agency_care';
  customers?: CustomerRow[];
  sold?: SoldRow[];
  /** The "· N cancelled" beside the figure: rooms Mango cancelled in these dates, `date` = cancel date. */
  cancelled?: SoldRow[];
  /** When each company of Mango was last read. */
  mango?: MangoFreshness | null;
  deals?: { id: string; date: string | null; customer: string | null; project: string | null; room: string | null; link: string }[];
  holding?: HoldRow[];
  /** The moment "on hold now" was read. */
  asOf?: string;
}

function Line({ children }: { children: React.ReactNode }) {
  return <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{children}</Typography>;
}

function Item({ title, right, children, actions }: { title: React.ReactNode; right?: React.ReactNode; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <Box sx={{ py: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{title}</Typography>
          {children}
        </Box>
        {right && <Box sx={{ textAlign: 'right', flexShrink: 0 }}>{right}</Box>}
      </Stack>
      {actions && <Box sx={{ mt: 0.75 }}>{actions}</Box>}
    </Box>
  );
}

export default function PeriodSnapshotDrill({ figure, from, to, onClose }: {
  figure: SnapshotFigure; from: string; to: string; onClose: () => void;
}) {
  const [rows, setRows] = useState<Rows | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    setRows(null); setError(''); setQuery('');
    api.get<Rows>('/reports/period-snapshot/rows', { params: { figure, from, to } })
      .then((r) => { if (alive) setRows(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [figure, from, to, retry]);

  const period = from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
  const count = rows ? (rows.customers?.length ?? (rows.sold?.length || rows.deals?.length) ?? rows.holding?.length ?? 0) : 0;

  const customers = (rows?.customers ?? []).filter((c) => textMatches([c.customer, c.agency, c.seller, formatDate(c.date), ...(c.reports ?? []).map((x) => x.text)], query));
  const soldText = (s: SoldRow) => [s.project, s.building, s.room, s.roomType, s.customer, s.seller, s.company, s.bookNumber, s.contractNumber];
  const sold = (rows?.sold ?? []).filter((s) => textMatches(soldText(s), query));
  const cancelled = (rows?.cancelled ?? []).filter((s) => textMatches(soldText(s), query));
  const read = rows?.source === 'mango' ? mangoReadText(rows.mango) : null;
  const deals = (rows?.deals ?? []).filter((d) => textMatches([d.customer, d.project, d.room], query));
  const holding = (rows?.holding ?? []).filter((h) => textMatches([h.customer, h.status, h.project, h.room, h.roomType, h.agency, h.agent, h.sale, h.closer, h.bookingNo], query));
  const found = figure === 'customers' ? customers.length : figure === 'holding' ? holding.length : sold.length || deals.length;

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography fontWeight={700}>{TITLE[figure]}</Typography>
        <Typography variant="caption" color="text.secondary">
          {figure === 'holding' ? `As of ${rows?.asOf ? formatDateTime(rows.asOf) : 'now'}, whatever the report's dates` : period}{rows ? ` · ${count} ${count === 1 ? 'record' : 'records'}` : ''}
        </Typography>
        <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {!rows && !error && <LinearProgress />}
        {error && <LoadError what="this list" error={error} compact onRetry={() => setRetry((n) => n + 1)} />}
        {rows && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{rows.basis}</Typography>}
        {read && <Typography variant="caption" color={read.warn ? 'warning.dark' : 'text.secondary'} fontWeight={read.warn ? 600 : 400} sx={{ display: 'block', mb: 1 }}>{read.text}</Typography>}
        {count > 0 && (
          <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
            <SearchField value={query} onChange={setQuery} width="min(380px, 100%)"
              placeholder={figure === 'customers' ? 'Search customer, agency, seller or report' : 'Search customer, project, room or seller'} />
            {query.trim() && <Typography variant="caption" color="text.secondary" role="status">{found} of {count}</Typography>}
          </Stack>
        )}
        {count > 0 && found === 0 && <EmptyState title={`Nothing matches “${query}”`} message="Try fewer words, or clear the search." />}

        {rows?.customers && (rows.customers.length === 0
          ? <EmptyState title="No customers in this period" message="Nobody was recorded as visiting in these dates." />
          : customers.map((c) => (
            <Item key={c.id}
              title={c.customer || '—'}
              right={<><Typography variant="caption" fontWeight={600}>{formatDateTime(c.date)}</Typography>{c.visits > 1 && <Line>{c.visits} visits</Line>}</>}
              actions={<RecordActions r={{ link: c.link, openLabel: 'Open visit', agencyId: c.agencyId, agencyName: c.agency, leadId: c.leadId, customerName: c.customer }} />}>
              <Stack direction="row" spacing={0.75} sx={{ mt: 0.25 }} flexWrap="wrap" useFlexGap>
                {c.kind && <Chip size="small" label={c.kind === 'new' ? 'New' : c.kind === 'existing' ? 'Existing' : c.kind} sx={{ height: 18, fontSize: 10 }} />}
                {c.brought && <Chip size="small" color="primary" variant="outlined" label="Brought by agency" sx={{ height: 18, fontSize: 10 }} />}
              </Stack>
              {c.agency && <Line>Agency: {c.agency}</Line>}
              {c.seller && <Line>Sales: {c.seller}</Line>}
              {(c.reports ?? []).map((x) => (
                <Box key={x.id} sx={{ mt: 0.75 }}>
                  {c.visits > 1 && <Line>{formatDateTime(x.date)}</Line>}
                  <WrittenReport text={x.text} query={query} />
                </Box>
              ))}
            </Item>
          )))}

        {rows?.sold && rows.source === 'mango' && (rows.sold.length === 0
          ? <EmptyState title="No rooms sold in this period" message="Mango has no booking in these dates (cancelled ones are not counted)." />
          : sold.map((s) => (
            <Item key={s.id}
              title={`${s.project ?? '—'} · ${[s.building, s.room].filter(Boolean).join(' ') || '—'}`}
              right={<><Typography variant="body2" fontWeight={700}>{formatMoneyShort(s.value)}</Typography><Line>{s.date ? formatDate(s.date) : 'no book date'}</Line></>}>
              <Line>Customer: {s.customer ?? '—'}</Line>
              <Line>Sales: {s.seller ?? '—'}</Line>
              <Line>{s.company} · Booking {s.bookNumber ?? '—'}{s.contractNumber ? ` · Contract ${s.contractNumber}` : ''}{s.roomType ? ` · ${s.roomType}` : ''}</Line>
            </Item>
          )))}
        {rows?.source === 'mango' && cancelled.length > 0 && (
          <>
            <Typography variant="subtitle2" fontWeight={700} sx={{ mt: 2, mb: 0.5 }}>
              Cancelled in these dates ({rows.cancelled?.length ?? 0}) — not counted as sold
            </Typography>
            {cancelled.map((s) => (
              <Item key={`x-${s.id}`}
                title={`${s.project ?? '—'} · ${[s.building, s.room].filter(Boolean).join(' ') || '—'}`}
                right={<><Typography variant="body2" fontWeight={700} color="text.secondary" sx={{ textDecoration: 'line-through' }}>{formatMoneyShort(s.value)}</Typography><Line>{s.date ? `cancelled ${formatDate(s.date)}` : 'no cancel date'}</Line></>}>
                <Line>Customer: {s.customer ?? '—'}</Line>
                <Line>Sales: {s.seller ?? '—'}</Line>
                <Line>{s.company} · Booking {s.bookNumber ?? '—'}{s.contractNumber ? ` · Contract ${s.contractNumber}` : ''}</Line>
              </Item>
            ))}
          </>
        )}
        {rows?.deals && rows.source === 'agency_care' && deals.map((d) => (
          <Item key={d.id} title={d.customer || '—'} right={<Line>{d.date ? formatDate(d.date) : ''}</Line>}
            actions={<RecordActions r={{ link: d.link, openLabel: 'Open deal', dealId: d.id, customerName: d.customer }} />}>
            <Line>{[d.project, d.room].filter(Boolean).join(' · ')}</Line>
          </Item>
        ))}

        {rows?.holding && (rows.holding.length === 0
          ? <EmptyState title="Nothing on hold" message="No deal is in the Holding / Reservation column right now." />
          : holding.map((h) => (
            <Item key={h.id}
              title={<>{h.customer} <Chip size="small" label={h.status} sx={{ ml: 0.5, height: 18, fontSize: 10 }} />
                {(h.roomsGone?.length ?? 0) > 0 && (
                  <Tooltip title="The unit list already has this room as booked or sold, so the deal should have moved on from Holding / Reservation.">
                    <Chip size="small" color="warning" label={`${h.roomsGone!.join(', ')} already booked or sold`} sx={{ ml: 0.5, height: 18, fontSize: 10 }} />
                  </Tooltip>
                )}</>}
              right={<><Typography variant="body2" fontWeight={700}>{formatMoneyShort(h.value)}</Typography><Line>{h.since ? `since ${formatDateTime(h.since)}` : ''}</Line></>}
              actions={<RecordActions r={{ link: h.link, openLabel: 'Open deal', dealId: h.id, agencyId: h.agencyId, agencyName: h.agency, leadId: h.leadId, customerName: h.customer }} />}>
              <Line>{h.project} · {h.room}{h.roomType !== '—' ? ` · ${h.roomType}` : ''}</Line>
              <Line>Agency: {h.agency}{h.agent !== '—' ? ` · Agent: ${h.agent}` : ''}</Line>
              <Line>Sales: {h.sale} · Closer: {h.closer}</Line>
            </Item>
          )))}
      </DialogContent>
    </Dialog>
  );
}
