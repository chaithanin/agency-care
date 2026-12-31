import { useEffect, useState } from 'react';
import { Box, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Stack, Tooltip, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { useNavigate } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api, errMsg } from '../../api/client';
import DateRangeFilter from '../DateRangeFilter';
import { presetRange, type DateRange } from '../dateRangePresets';
import LoadError from '../LoadError';
import StaffName from '../StaffName';
import { BigTile, Empty, Fig, Grid, RowsTable, Section, num } from '../reportBlocks';
import { CROSSHAIR, motionProps, usePrefersReducedMotion } from '../ui/chartMotion';
import { formatDate, formatDateTime, formatMoney, formatMoneyShort } from '../../utils/format';
import NameTick from '../NameTick';

/**
 * #37 - the sales report on Booking's Sold tab, for management (the server refuses anybody else:
 * GET /deals/sold-report). Units and value by month, project, seller, agency, buyer nationality and
 * payment, from Mango by book date - the Manager Report's "sold" (api/src/deals/sold-report.rules.ts).
 *
 * Every figure opens the rooms it counts. The rooms come with the report, each carrying the key of
 * every bucket it is in, so the list a click opens is the bar that was clicked, never a second query
 * that could disagree with it. A room with a deal here opens that deal.
 */

interface Bucket { key: string; label: string; units: number; value: number }

interface SoldRoom {
  id: string; day: string | null; month: string | null; project: string; room: string; number: string | null;
  customer: string | null; value: number; sellerKey: string; seller: string; agencyKey: string; agency: string;
  nationalityKey: string; nationality: string; payment: string; paymentLabel: string; stage: string; dealId: string | null;
}

interface SoldReportData {
  from: string; to: string; basis: string;
  mango: { connected: boolean; rows: number; syncedAt: string | null };
  totals: { units: number; value: number; withDeal: number };
  months: Bucket[]; projects: Bucket[]; sellers: Bucket[]; agencies: Bucket[]; nationalities: Bucket[]; payments: Bucket[]; stages: Bucket[];
  rooms: SoldRoom[]; roomsTruncated: boolean; incomplete: boolean; missing: string[];
}

type Dim = 'months' | 'projects' | 'sellers' | 'agencies' | 'nationalities' | 'payments' | 'stages';

/** What each breakdown is called, and the key a room carries for it - the same key its bucket has. */
const DIM: Record<Dim, { title: string; keyOf: (r: SoldRoom) => string }> = {
  months: { title: 'Month', keyOf: (r) => r.month ?? '' },
  projects: { title: 'Project', keyOf: (r) => r.project },
  sellers: { title: 'Seller', keyOf: (r) => r.sellerKey },
  agencies: { title: 'Agency', keyOf: (r) => r.agencyKey },
  nationalities: { title: 'Buyer nationality', keyOf: (r) => r.nationalityKey },
  payments: { title: 'Payment', keyOf: (r) => r.payment },
  stages: { title: 'In Mango', keyOf: (r) => r.stage },
};

const UNITS = '#7E57C2';
const VALUE = '#0369A1';

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

interface Drill { title: string; rooms: SoldRoom[] }

/** What the server writes when Mango names nobody (api/src/deals/sold-report.rules.ts NO_SELLER). */
const NO_SELLER = 'No seller on the record';

/**
 * A Mango seller with their face. The key is `user:<login id>` when the name is linked to one of ours
 * (sellerBucketKey), so that face is certain; an unlinked Mango name is looked up by name, which finds
 * a face only when one person has it. "No seller on the record" stays words.
 */
function SellerOf({ r }: { r: { key?: string; sellerKey?: string; seller?: string; label?: string } }) {
  const key = r.sellerKey ?? r.key ?? '';
  const name = r.seller ?? r.label ?? '';
  if (!name || name === NO_SELLER) return <>{name || '—'}</>;
  return <StaffName name={name} userId={key.startsWith('user:') ? key.slice(5) : undefined} />;
}

export default function SoldReport() {
  const nav = useNavigate();
  const reduced = usePrefersReducedMotion();
  const [range, setRange] = useState<DateRange>(() => presetRange('this_year'));
  const [data, setData] = useState<SoldReportData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [drill, setDrill] = useState<Drill | null>(null);

  useEffect(() => {
    if (!range.from || !range.to) return;
    let live = true;
    setError(null);
    api.get<SoldReportData>('/deals/sold-report', { params: { from: range.from, to: range.to } })
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [range.from, range.to, retry]);

  const openBucket = (dim: Dim, b: Bucket) => {
    if (!data || !b.units) return;
    setDrill({
      title: `${DIM[dim].title}: ${dim === 'months' ? monthLabel(b.key) : b.label}`,
      rooms: data.rooms.filter((r) => DIM[dim].keyOf(r) === b.key),
    });
  };
  const openRooms = (title: string, keep: (r: SoldRoom) => boolean) => data && setDrill({ title, rooms: data.rooms.filter(keep) });
  const period = data ? `${formatDate(data.from)} – ${formatDate(data.to)}` : '';

  const body = () => {
    if (error) return <LoadError what="the sales report" error={error} onRetry={() => setRetry((n) => n + 1)} />;
    if (!data) return <LinearProgress />;
    if (!data.mango.connected) {
      return <Empty>Mango is not connected on this service, so there are no sales to report. The deals below are the board&apos;s own record.</Empty>;
    }
    if (!data.mango.rows) return <Empty>Mango is connected but its table is empty: the nightly read has not delivered any rows yet.</Empty>;
    const t = data.totals;
    const noDeal = t.units - t.withDeal;
    const months = data.months.map((m) => ({ ...m, name: monthLabel(m.key) }));
    return (
      <>
        {data.incomplete && (
          <Typography variant="body2" color="warning.dark" fontWeight={600} sx={{ mb: 1 }}>
            Part of this report could not be read ({data.missing.join(', ')}); those figures may be short.
          </Typography>
        )}
        {data.roomsTruncated && (
          <Typography variant="body2" color="warning.dark" sx={{ mb: 1 }}>
            The room lists stop at {num(data.rooms.length)} rooms. Units, value, months, projects and sellers still count every room.
          </Typography>
        )}

        <Grid min={200}>
          <BigTile label="Units sold" value={num(t.units)} sub={`${period}`} color={UNITS}
            onClick={t.units ? () => openRooms('Units sold', () => true) : undefined} />
          <BigTile label="Sales value" value={formatMoneyShort(t.value)} sub={`${formatMoney(t.value)} net`} color={VALUE}
            onClick={t.units ? () => openRooms('Sales value', () => true) : undefined} />
          <BigTile label="With a deal here" value={num(t.withDeal)} sub={`${share(t.withDeal, t.units)} of the rooms sold`} color="#22C55E"
            onClick={t.withDeal ? () => openRooms('Rooms with a deal here', (r) => !!r.dealId) : undefined} />
          <BigTile label="No deal here" value={num(noDeal)} sub="Sold in Mango, not on our board" color="#F59E0B"
            onClick={noDeal > 0 ? () => openRooms('Rooms with no deal here', (r) => !r.dealId) : undefined} />
        </Grid>

        <Typography component="h3" sx={{ fontSize: 17, fontWeight: 800, mt: 2.5 }}>By month</Typography>
        <Typography variant="body2" color="text.secondary">Bars are units, the line is net value. Click a month to see its rooms.</Typography>
        <Box sx={{ height: 280, mt: 1 }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis yAxisId="units" allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
              <YAxis yAxisId="value" orientation="right" tick={{ fontSize: 11 }} width={64} tickFormatter={(v) => formatMoneyShort(Number(v))} />
              <ChartTooltip cursor={CROSSHAIR} formatter={(v, name) => (name === 'Net value' ? formatMoney(Number(v)) : num(Number(v)))} />
              <Bar {...motionProps(0, reduced)} yAxisId="units" dataKey="units" name="Units" fill={UNITS} radius={[3, 3, 0, 0]} cursor="pointer"
                onClick={(_d, i) => openBucket('months', data.months[i])} />
              <Line {...motionProps(1, reduced)} yAxisId="value" type="monotone" dataKey="value" name="Net value" stroke={VALUE} strokeWidth={2} dot={{ r: 3, fill: VALUE }} />
            </ComposedChart>
          </ResponsiveContainer>
        </Box>
        <RowsTable rows={data.months.filter((m) => m.units).map((m) => ({ ...m, id: m.key }))} empty="No rooms sold in this period." max={12}
          onRow={(m) => openBucket('months', m)}
          cols={[
            { label: 'Month', render: (m) => monthLabel(m.key) },
            { label: 'Units', align: 'right', render: (m) => num(m.units) },
            { label: 'Net value', align: 'right', render: (m) => formatMoney(m.value) },
            { label: 'Share of value', align: 'right', render: (m) => share(m.value, t.value) },
          ]} />

        <Box sx={{ display: 'grid', gap: 3, mt: 3, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
          <Breakdown dim="projects" buckets={data.projects} total={t.value} reduced={reduced} onOpen={openBucket} />
          <Breakdown dim="sellers" buckets={data.sellers} total={t.value} reduced={reduced} onOpen={openBucket}
            hint="Mango's seller, under our person's name where the name is linked to one." />
          <Breakdown dim="agencies" buckets={data.agencies} total={t.value} reduced={reduced} onOpen={openBucket}
            hint="The agency on our deal for the room." />
          <Breakdown dim="nationalities" buckets={data.nationalities} total={t.value} reduced={reduced} onOpen={openBucket}
            hint="As recorded on the customer of our deal." />
        </Box>

        <Typography component="h3" sx={{ fontSize: 17, fontWeight: 800, mt: 3 }}>Payment status</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          The payment plan on our deal for each room, as the deal&apos;s Payment tab says it.
        </Typography>
        <Grid min={170}>
          {data.payments.map((b) => <Fig key={b.key} label={b.label} value={b.units} onClick={() => openBucket('payments', b)} />)}
        </Grid>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2, mb: 1 }}>And how far the paperwork has gone in Mango.</Typography>
        <Grid min={170}>
          {data.stages.map((b) => <Fig key={b.key} label={b.label} value={b.units} onClick={() => openBucket('stages', b)} />)}
        </Grid>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
          {data.basis} Mango read {formatDateTime(data.mango.syncedAt)}.
        </Typography>
      </>
    );
  };

  return (
    <Section title="Sales report" hint="Management only. Every figure opens the rooms it counts."
      right={<DateRangeFilter value={range} onChange={setRange} />}>
      {body()}
      {drill && (
        <Dialog open onClose={() => setDrill(null)} maxWidth="lg" fullWidth>
          <DialogTitle sx={{ pr: 6 }}>
            <Typography fontWeight={700}>{drill.title}</Typography>
            <Typography variant="caption" color="text.secondary">
              {period} · {num(drill.rooms.length)} {drill.rooms.length === 1 ? 'room' : 'rooms'} · {formatMoney(drill.rooms.reduce((n, r) => n + r.value, 0))} net
            </Typography>
            <Tooltip title="Close">
              <IconButton onClick={() => setDrill(null)} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
            </Tooltip>
          </DialogTitle>
          <DialogContent dividers>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
              A room with a deal here opens the deal. The rest are sold in Mango with no deal on our board.
            </Typography>
            <RowsTable rows={drill.rooms} empty="No rooms." max={50} cards={[3, 4]}
              onRow={(r) => { if (r.dealId) nav(`/deals?open=${r.dealId}`); }}
              search={{
                placeholder: 'Search project, room, customer, seller or agency',
                fields: (r) => [r.project, r.room, r.number, r.customer, r.seller, r.agency, r.nationality, r.paymentLabel, r.day && formatDate(r.day)],
              }}
              cols={[
                { label: 'Booked', render: (r) => formatDate(r.day) },
                { label: 'Project', render: (r) => r.project },
                { label: 'Room', render: (r) => (r.number ? <>{r.room}<Typography variant="caption" color="text.secondary" display="block">{r.number}</Typography></> : r.room) },
                { label: 'Customer', render: (r) => r.customer || '—' },
                { label: 'Seller', render: (r) => <SellerOf r={r} /> },
                { label: 'Agency', render: (r) => r.agency },
                { label: 'Nationality', render: (r) => r.nationality },
                { label: 'Payment', render: (r) => r.paymentLabel },
                { label: 'Net value', align: 'right', render: (r) => formatMoney(r.value) },
                { label: 'Deal', render: (r) => (r.dealId ? 'Open' : 'None here') },
              ]} />
          </DialogContent>
        </Dialog>
      )}
    </Section>
  );
}

/** One breakdown: its eight biggest as clickable bars, and every one of them in a clickable list. */
function Breakdown({ dim, buckets, total, hint, reduced, onOpen }: {
  dim: Dim; buckets: Bucket[]; total: number; hint?: string; reduced: boolean; onOpen: (dim: Dim, b: Bucket) => void;
}) {
  const title = DIM[dim].title;
  const top = buckets.slice(0, 8);
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="h3" sx={{ fontSize: 17, fontWeight: 800 }}>By {title.toLowerCase()}</Typography>
      {hint && <Typography variant="body2" color="text.secondary">{hint}</Typography>}
      {top.length > 0 && (
        <Box sx={{ height: top.length * 34 + 36, mt: 1 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={top} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => formatMoneyShort(Number(v))} />
              {/* every name keeps to its own row or column: lines that fit, the rest cut with "…", the full name on hover (owner, 2026-12-30) */}
              <YAxis type="category" dataKey="label" width={150} interval={0}
                tick={(t) => <NameTick {...t} fontSize={12} shorten={dim === 'agencies'} />} />
              <ChartTooltip cursor={{ fillOpacity: 0.06 }} formatter={(v) => formatMoney(Number(v))} />
              <Bar {...motionProps(0, reduced)} dataKey="value" name="Net value" fill={VALUE} radius={[0, 3, 3, 0]} cursor="pointer"
                onClick={(_d, i) => onOpen(dim, top[i])} />
            </BarChart>
          </ResponsiveContainer>
        </Box>
      )}
      <Stack sx={{ mt: 1 }}>
        <RowsTable rows={buckets.map((b) => ({ ...b, id: b.key }))} empty="None in this period." max={8} onRow={(b) => onOpen(dim, b)}
          cols={[
            { label: title, render: (b) => (dim === 'sellers' ? <SellerOf r={b} /> : b.label) },
            { label: 'Units', align: 'right', render: (b) => num(b.units) },
            { label: 'Net value', align: 'right', render: (b) => formatMoney(b.value) },
            { label: 'Share', align: 'right', render: (b) => share(b.value, total) },
          ]} />
      </Stack>
    </Box>
  );
}
