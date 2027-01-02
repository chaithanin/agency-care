import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import { useNavigate } from 'react-router-dom';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip } from 'recharts';
import { api, errMsg } from '../api/client';
import DateRangeFilter from '../components/DateRangeFilter';
import { presetRange, type DateRange } from '../components/dateRangePresets';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import HoldFollowUpDialog, { type HoldDealInfo } from '../components/holding/HoldFollowUpDialog';
import { BigTile, CellNumber, Grid, RowsTable, Section, num } from '../components/reportBlocks';
import { motionProps, usePrefersReducedMotion } from '../components/ui/chartMotion';
import { usePageScope } from '../components/pageBar/PageScope';
import { ExportOnly } from '../auth/exportAccess';
import { usePageState } from '../hooks/usePageState';
import { exportCsv } from '../utils/csvExport';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';
import {
  AGENCY_FROM_LABEL, NO_CLOSER_KEY, OUTCOMES, OUTCOME_COLOR, OUTCOME_LABEL, RESIGNED_KEY, VIEW_LABEL, holdsCsv, holdsPicked, monthLabel, outcomePie,
  salesCsv, shareOf, sqmText, type HoldPick, type HoldRow, type HoldingPart, type OutcomeCounts, type SaleRow, type SalesHoldingData,
  type SalesHoldingView, type SalesPart,
} from '../utils/salesHolding';

/**
 * Sales & Holding (owner, 2027-01-02): "make a page in to the sales report showing those reports
 * template that showing daily weekly monthly search from this date to this date ... Generate from
 * mango", with "Option to see sales and holding together or only sales like filter".
 *
 * The two reports the owner sent, as pages:
 *   - Agency and sales report: the rooms Mango sold in the period, by project, and the summary of
 *     new sales and contracts made again;
 *   - Holding unit for all project: the rooms on hold now, by project, and the holds of the period
 *     by month and by closer - Active, Booked, Cancelled.
 *
 * What each figure is and where it comes from is the server's (api/src/sales-holding); every row
 * opens what it is about: a sale its deal, a hold its follow-up window (where the refund kind is
 * chosen), a summary figure the holds it counts.
 */
const money2 = (n: number) => formatMoney(n, 2);
const dayText = (d: string | null) => (d ? formatDate(d) : '—');

export default function SalesHoldingPage() {
  const nav = useNavigate();
  const [range, setRange] = usePageState<DateRange>('salesHolding.range', () => presetRange('this_month'));
  const [view, setView] = usePageState<SalesHoldingView>('salesHolding.view', 'both');
  const [data, setData] = useState<SalesHoldingData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pick, setPick] = usePageState<HoldPick | null>('salesHolding.pick', null, { step: true });
  const [hold, setHold] = useState<HoldDealInfo | null>(null);

  usePageScope({ dates: { value: range, set: (d) => setRange({ from: d.from, to: d.to }) } });

  const load = useCallback(() => {
    if (range.from && range.to && range.from > range.to) return; // a typed day can pass the picker's limits: wait for a real range
    setLoading(true);
    setError('');
    api.get<SalesHoldingData>('/sales-holding', { params: { from: range.from || undefined, to: range.to || undefined, view } })
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [range.from, range.to, view]);
  useEffect(() => { load(); }, [load]);

  const period = data ? (data.from === data.to ? formatDate(data.from) : `${formatDate(data.from)} – ${formatDate(data.to)}`) : '';

  return (
    <Box>
      <Section
        title="Sales & Holding"
        hint="Mango's Agency and sales report and the Holding unit report, for any day, week, month or dates you choose."
      >
        <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'center' }} flexWrap="wrap">
          <DateRangeFilter value={range} onChange={(r) => setRange(r)} />
          <ToggleButtonGroup exclusive size="small" color="primary" value={view} aria-label="What to show"
            onChange={(_e, v: SalesHoldingView | null) => { if (v) setView(v); }} sx={{ flexWrap: 'wrap' }}>
            {(Object.keys(VIEW_LABEL) as SalesHoldingView[]).map((k) => (
              <ToggleButton key={k} value={k} sx={{ textTransform: 'none', fontWeight: 700, px: 1.5 }}>{VIEW_LABEL[k]}</ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>
        {loading && <LinearProgress sx={{ mt: 1.5 }} />}
      </Section>

      {error && <LoadError what="the Sales & Holding report" error={error} onRetry={load} />}
      {data?.incomplete && (
        <Alert severity="warning" sx={{ mb: 2 }}>Some figures may be short: {data.missing.join(', ')} could not be read.</Alert>
      )}

      {data?.sales && <SalesReport part={data.sales} period={period} onDeal={(id) => nav(`/deals?open=${id}`)} />}
      {data?.holding && (
        <HoldingReport
          part={data.holding} period={period}
          onHold={(r) => setHold({ id: r.dealId, bookingNo: r.bookingNo, customer: r.customer, project: r.project, room: r.unit, agency: r.agency })}
          onPick={(p) => setPick(p)}
        />
      )}

      {pick && data?.holding && (
        <HoldsDialog part={data.holding} pick={pick} onClose={() => setPick(null)} onDeal={(id) => nav(`/deals?open=${id}`)} />
      )}
      <HoldFollowUpDialog deal={hold} onClose={() => setHold(null)} onChanged={load} />
    </Box>
  );
}

// ── A. the sales ──────────────────────────────────────────────────────────────────────────────

function SalesReport({ part, period, onDeal }: { part: SalesPart; period: string; onDeal: (dealId: string) => void }) {
  const s = part.summary.total;
  const exportIt = () => { const { headers, rows } = salesCsv(part); exportCsv(headers, rows, 'agency-and-sales-report.csv'); };
  const cols: Array<{ label: string; render: (r: SaleRow & { no: number }) => ReactNode; align?: 'left' | 'right'; w?: number | string }> = [
    { label: 'Unit / Room', render: (r) => <Typography fontWeight={800}>{r.area ? `${r.area} · ` : ''}{r.room}</Typography> },
    { label: 'Sale (Agent)', render: (r) => (
      <Box>
        <Typography fontWeight={700}>{r.agency}</Typography>
        {r.agencyFrom && <Typography variant="caption" color="text.secondary">from {AGENCY_FROM_LABEL[r.agencyFrom]}</Typography>}
      </Box>
    ) },
    { label: 'Customer', render: (r) => (
      <Box>
        <Typography>{r.customer ?? '—'}</Typography>
        {r.customerKind && <Typography variant="caption" color="text.secondary">{r.customerKind}</Typography>}
      </Box>
    ) },
    { label: 'Book date', render: (r) => dayText(r.bookDate) },
    { label: 'Contract date', render: (r) => dayText(r.contractDate) },
    { label: 'Price by contract', align: 'right', render: (r) => <Typography fontWeight={700}>{money2(r.price)}</Typography> },
    { label: 'Sale', render: (r) => <StaffName name={r.seller} /> },
    { label: 'Remark', render: (r) => (r.remark ? <Typography color="error" fontWeight={700}>{r.remark}</Typography> : '') },
  ];
  return (
    <Section
      title="Agency and sales report"
      hint={`Rooms booked in Mango · ${period}`}
      right={(
        <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<FileDownloadRoundedIcon />} onClick={exportIt} disabled={!part.total.units}>Export</Button>
        </ExportOnly>
      )}
    >
      {!part.mango.connected && (
        <Alert severity="info" sx={{ mb: 2 }}>Mango is not connected, so there are no sales to show. Once the Mango copy runs, this report fills in by itself.</Alert>
      )}
      <Grid min={160}>
        <BigTile label="Units sold" value={num(part.total.units)} color="#7E57C2" />
        <BigTile label="Sales value" value={formatMoney(part.total.value)} color="#0369A1" />
        <BigTile label="New sold" value={num(s.newSold)} sub={formatMoney(s.newSoldValue)} color="#2E7D32" />
        <BigTile label="Make new contract" value={num(s.remade)} sub={formatMoney(s.remadeValue)} color="#B0593E" />
      </Grid>

      {part.mango.connected && !part.projects.length && (
        <Typography color="text.secondary" sx={{ mt: 2 }}>No room was booked in Mango in this period.</Typography>
      )}
      {part.projects.map((p) => (
        <Box key={p.project} sx={{ mt: 2.5 }}>
          <ProjectHeading name={p.project} right={`${num(p.units)} unit${p.units === 1 ? '' : 's'} · ${money2(p.value)}`} />
          <RowsTable
            rows={p.rows.map((r, i) => ({ ...r, no: i + 1 }))}
            cols={[{ label: 'No.', w: 44, render: (r) => r.no }, ...cols]}
            onRow={(r) => { if (r.dealId) onDeal(r.dealId); }}
            empty="No rooms" max={1000} cards={[1, 2]}
          />
          <TotalLine label={`Total ${p.project}`} value={money2(p.value)} />
        </Box>
      ))}
      {part.projects.length > 1 && <TotalLine label="Grand total" value={money2(part.total.value)} strong />}

      {!!part.projects.length && (
        <Box sx={{ mt: 3 }}>
          <Typography fontWeight={800} sx={{ mb: 1, fontSize: 18 }}>Summary</Typography>
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Project</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>New sold</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Selling price</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Make new contract</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Selling price</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {[...part.summary.lines, part.summary.total].map((l) => (
                  <TableRow key={l.project} sx={l === part.summary.total ? { '& td': { fontWeight: 800, bgcolor: 'action.hover' } } : undefined}>
                    <TableCell>{l.project}</TableCell>
                    <TableCell align="right">{num(l.newSold)}</TableCell>
                    <TableCell align="right">{money2(l.newSoldValue)}</TableCell>
                    <TableCell align="right">{num(l.remade)}</TableCell>
                    <TableCell align="right">{money2(l.remadeValue)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}

      <Basis text={part.basis}>
        {part.mango.syncedAt && <>Mango copied {formatDateTime(part.mango.syncedAt)}. </>}
        {part.reportCopies.length
          ? <>Mango&apos;s report copies in use: {part.reportCopies.map((c) => `${c.project} (${c.fileName}, ${formatDate(c.at)}${c.by ? ` by ${c.by}` : ''})`).join('; ')}. </>
          : <>No copy of Mango&apos;s report has been uploaded yet (Agencies › Sales), so agencies come from our deals and customers. </>}
        Reading Mango&apos;s report by itself is not linked yet: upload a newer copy in Agencies › Sales to bring its agencies up to date.
      </Basis>
    </Section>
  );
}

// ── B. the holds ──────────────────────────────────────────────────────────────────────────────

function HoldingReport({ part, period, onHold, onPick }: {
  part: HoldingPart; period: string; onHold: (r: HoldRow) => void; onPick: (p: HoldPick) => void;
}) {
  const exportIt = () => { const { headers, rows } = holdsCsv(part); exportCsv(headers, rows, 'holding-units.csv'); };
  const cols: Array<{ label: string; render: (r: HoldRow & { no: number }) => ReactNode; align?: 'left' | 'right'; w?: number | string }> = [
    { label: 'No.', w: 44, render: (r) => r.no },
    { label: 'Unit', render: (r) => <Typography fontWeight={800}>{r.building ? `${r.building} · ` : ''}{r.unit}</Typography> },
    { label: 'Name of customer', render: (r) => r.customer },
    { label: 'Quota', render: (r) => r.quota ?? '—' },
    { label: 'TH SQM', align: 'right', render: (r) => (r.quotaSide === 'th' ? sqmText(r.sqm) : '') },
    { label: 'FQ SQM', align: 'right', render: (r) => (r.quotaSide === 'fq' ? sqmText(r.sqm) : '') },
    { label: 'From', render: (r) => dayText(r.from) },
    { label: 'Until', render: (r) => (
      <Typography color={r.expired ? 'error' : undefined} fontWeight={r.expired ? 700 : undefined}>{dayText(r.until)}{r.expired ? ' · over' : ''}</Typography>
    ) },
    { label: 'Agency', render: (r) => r.agency },
    { label: 'Seller', render: (r) => (r.seller === '—' ? '—' : <StaffName name={r.seller} />) },
    { label: 'Closer', render: (r) => (r.closer === '—' ? '—' : <StaffName name={r.closer} />) },
    { label: 'Paid amount', align: 'right', render: (r) => (r.paid ? money2(r.paid) : '—') },
    { label: 'Remark', render: (r) => (r.remark
      ? <Typography color={r.refund === 'non_refundable' || r.refund === 'block_unit' ? 'error' : undefined} fontWeight={600}>{r.remark}</Typography>
      : <Typography variant="body2" color="text.secondary">Refund not chosen</Typography>) },
  ];
  return (
    <>
      <Section
        title="Holding units for all projects"
        hint={`On hold now · update on ${formatDate(part.asOf)} · tap a unit to follow it up or mark it refundable`}
        right={(
          <ExportOnly>
            <Button size="small" variant="outlined" startIcon={<FileDownloadRoundedIcon />} onClick={exportIt} disabled={!part.total.units}>Export</Button>
          </ExportOnly>
        )}
      >
        <Grid min={150}>
          <BigTile label="Units on hold" value={num(part.total.units)} color="#FFA726" />
          <BigTile label="TH SQM" value={sqmText(part.total.thSqm) || '0'} color="#0369A1" />
          <BigTile label="FQ SQM" value={sqmText(part.total.fqSqm) || '0'} color="#7E57C2" />
          <BigTile label="Paid" value={formatMoney(part.total.paid)} color="#2E7D32" />
        </Grid>
        {!part.projects.length && <Typography color="text.secondary" sx={{ mt: 2 }}>Nothing is on hold on the deal board now.</Typography>}
        {part.projects.map((p) => (
          <Box key={p.project} sx={{ mt: 2.5 }}>
            <ProjectHeading name={p.project} right={`${num(p.rows.length)} holding${p.rows.length === 1 ? '' : 's'}`} />
            <RowsTable rows={p.rows.map((r, i) => ({ ...r, id: r.dealId, no: i + 1 }))} cols={cols} onRow={onHold} empty="Nothing on hold" max={1000} cards={[1, 2]} />
            <Stack direction="row" gap={2} justifyContent="flex-end" flexWrap="wrap" sx={{ mt: 0.75, px: 1 }}>
              <Typography fontWeight={800}>TH {sqmText(p.thSqm) || '0'} sqm</Typography>
              <Typography fontWeight={800}>FQ {sqmText(p.fqSqm) || '0'} sqm</Typography>
              {!!p.otherSqm && <Typography color="text.secondary">Other quota {sqmText(p.otherSqm)} sqm</Typography>}
              <Typography fontWeight={800}>Paid {money2(p.paid)}</Typography>
            </Stack>
          </Box>
        ))}
        {part.projects.length > 1 && <TotalLine label="Paid total" value={money2(part.total.paid)} strong />}
      </Section>

      <Section title="Summary holding units" hint={`Holds that began ${period} · Booked = moved on to a closed deal · tap a number to see the holds`}>
        <Stack direction={{ xs: 'column', lg: 'row' }} gap={3}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <OutcomeTable
              first="Month"
              lines={part.months.map((m) => ({ key: m.month, title: monthLabel(m.month), label: monthLabel(m.month), counts: m, pick: { month: m.month } }))}
              total={part.totals} onPick={onPick}
            />
          </Box>
          <OutcomePie title="Holding summary" counts={part.totals} />
        </Stack>
      </Section>

      <Section title="Summary holding by closer" hint={`Holds that began ${period}, by the closer on the deal`}>
        <Stack direction={{ xs: 'column', lg: 'row' }} gap={3}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <OutcomeTable
              first="Closer"
              lines={part.closers.map((c) => ({
                key: c.key,
                title: c.key === RESIGNED_KEY ? 'Resigned closers' : c.label,
                label: c.key === RESIGNED_KEY
                  ? <Typography color="error" fontWeight={700}>Resigned{c.names.length ? `: ${c.names.join(', ')}` : ''}</Typography>
                  : c.key === NO_CLOSER_KEY ? <Typography color="text.secondary">{c.label}</Typography> : <StaffName name={c.label} />,
                counts: c, pick: { closer: c.key },
              }))}
              total={part.totals} onPick={onPick}
            />
          </Box>
          <CloserPie closers={part.closers} />
        </Stack>
        <Basis text={part.basis} />
      </Section>
    </>
  );
}

function OutcomeTable({ first, lines, total, onPick }: {
  first: string;
  lines: Array<{ key: string; title: string; label: ReactNode; counts: OutcomeCounts; pick: Omit<HoldPick, 'title'> }>;
  total: OutcomeCounts;
  onPick: (p: HoldPick) => void;
}) {
  if (!lines.length) return <Typography color="text.secondary">No hold began in this period.</Typography>;
  return (
    <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 700 }}>{first}</TableCell>
            {OUTCOMES.map((o) => <TableCell key={o} align="right" sx={{ fontWeight: 700, color: OUTCOME_COLOR[o] }}>{OUTCOME_LABEL[o]}</TableCell>)}
            <TableCell align="right" sx={{ fontWeight: 700 }}>Total</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.key}>
              <TableCell>{l.label}</TableCell>
              {OUTCOMES.map((o) => (
                <TableCell key={o} align="right">
                  <CellNumber n={l.counts[o]} label={`${OUTCOME_LABEL[o]} holds`} onClick={() => onPick({ ...l.pick, outcome: o, title: `${l.title} · ${OUTCOME_LABEL[o]}` })} />
                </TableCell>
              ))}
              <TableCell align="right">
                <CellNumber n={l.counts.total} label="holds" onClick={() => onPick({ ...l.pick, title: `${l.title} · all holds` })} />
              </TableCell>
            </TableRow>
          ))}
          <TableRow sx={{ '& td': { fontWeight: 800, bgcolor: 'action.hover' } }}>
            <TableCell>Total</TableCell>
            {OUTCOMES.map((o) => (
              <TableCell key={o} align="right">
                <CellNumber n={total[o]} label={`${OUTCOME_LABEL[o]} holds`} onClick={() => onPick({ outcome: o, title: `All ${OUTCOME_LABEL[o].toLowerCase()} holds` })} />
              </TableCell>
            ))}
            <TableCell align="right"><CellNumber n={total.total} label="holds" onClick={() => onPick({ title: 'Every hold of the period' })} /></TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function OutcomePie({ title, counts }: { title: string; counts: OutcomeCounts }) {
  const reduced = usePrefersReducedMotion();
  const slices = outcomePie(counts);
  if (!slices.length) return null;
  return (
    <Box sx={{ width: { xs: '100%', lg: 320 }, flexShrink: 0 }}>
      <Typography fontWeight={800} textAlign="center">{title}</Typography>
      <Box sx={{ height: 220 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie {...motionProps(0, reduced)} data={slices} dataKey="value" nameKey="name" innerRadius={52} outerRadius={88} paddingAngle={2}>
              {slices.map((e) => <Cell key={e.key} fill={e.fill} />)}
            </Pie>
            <ChartTooltip formatter={(v) => `${num(Number(v))} (${shareOf(Number(v), counts.total)})`} />
          </PieChart>
        </ResponsiveContainer>
      </Box>
      <Stack direction="row" gap={1} justifyContent="center" flexWrap="wrap">
        {slices.map((e) => <Chip key={e.key} size="small" label={`${e.name} ${shareOf(e.value, counts.total)}`} sx={{ bgcolor: e.fill, color: '#fff', fontWeight: 700 }} />)}
      </Stack>
    </Box>
  );
}

const CLOSER_COLORS = ['#0369A1', '#7E57C2', '#2E7D32', '#FFA726', '#EC407A', '#5C6BC0', '#8D6E63', '#26A69A', '#64748B'];

function CloserPie({ closers }: { closers: HoldingPart['closers'] }) {
  const reduced = usePrefersReducedMotion();
  const total = closers.reduce((n, c) => n + c.total, 0);
  const slices = useMemo(() => closers.filter((c) => c.total > 0).map((c, i) => ({
    key: c.key, name: c.key === RESIGNED_KEY ? 'Resigned' : c.label, value: c.total,
    fill: c.key === RESIGNED_KEY ? '#B0593E' : CLOSER_COLORS[i % CLOSER_COLORS.length],
  })), [closers]);
  if (!slices.length) return null;
  return (
    <Box sx={{ width: { xs: '100%', lg: 320 }, flexShrink: 0 }}>
      <Typography fontWeight={800} textAlign="center">Holdings by closer</Typography>
      <Box sx={{ height: 220 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie {...motionProps(0, reduced)} data={slices} dataKey="value" nameKey="name" innerRadius={52} outerRadius={88} paddingAngle={2}>
              {slices.map((e) => <Cell key={e.key} fill={e.fill} />)}
            </Pie>
            <ChartTooltip formatter={(v) => `${num(Number(v))} (${shareOf(Number(v), total)})`} />
          </PieChart>
        </ResponsiveContainer>
      </Box>
      <Stack direction="row" gap={1} justifyContent="center" flexWrap="wrap">
        {slices.map((e) => <Chip key={e.key} size="small" label={`${e.name} ${shareOf(e.value, total)}`} sx={{ bgcolor: e.fill, color: '#fff', fontWeight: 700 }} />)}
      </Stack>
    </Box>
  );
}

/** The holds behind one summary figure; each opens its deal. */
function HoldsDialog({ part, pick, onClose, onDeal }: { part: HoldingPart; pick: HoldPick; onClose: () => void; onDeal: (id: string) => void }) {
  const rows = holdsPicked(part.holds, pick).map((h, i) => ({ ...h, id: `${h.dealId}-${h.day}-${i}` }));
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={800} sx={{ fontSize: 20 }}>{pick.title}</Typography>
          <Typography variant="body2" color="text.secondary">{num(rows.length)} hold{rows.length === 1 ? '' : 's'} · tap one to open its deal</Typography>
        </Box>
        <Tooltip title="Close"><IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton></Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        <RowsTable
          rows={rows}
          cols={[
            { label: 'Went on hold', render: (h) => <Typography fontWeight={700}>{formatDate(h.day)}</Typography> },
            { label: 'Unit', render: (h) => `${h.project} · ${h.unit}` },
            { label: 'Customer', render: (h) => h.customer },
            { label: 'Closer', render: (h) => (h.closerKey === NO_CLOSER_KEY ? h.closer : <StaffName name={h.closer} />) },
            { label: 'Now', render: (h) => <Chip size="small" label={OUTCOME_LABEL[h.outcome]} sx={{ bgcolor: OUTCOME_COLOR[h.outcome], color: '#fff', fontWeight: 700 }} /> },
            { label: 'Left the hold', render: (h) => (h.leftDay ? `${formatDate(h.leftDay)}${h.stage ? ` · ${h.stage}` : ''}` : h.stage ?? '—') },
          ]}
          onRow={(h) => onDeal(h.dealId)}
          empty="No holds" max={200} cards={[1, 2]}
          search={{ placeholder: 'Find a unit, customer or closer', fields: (h) => [h.project, h.unit, h.customer, h.closer, h.bookingNo] }}
        />
      </DialogContent>
    </Dialog>
  );
}

// ── small parts ───────────────────────────────────────────────────────────────────────────────

function ProjectHeading({ name, right }: { name: string; right: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={1} flexWrap="wrap" sx={{ mb: 1 }}>
      <Typography fontWeight={800} sx={{ fontSize: 18 }}>{name}</Typography>
      <Typography color="text.secondary" fontWeight={700}>{right}</Typography>
    </Stack>
  );
}

function TotalLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" justifyContent="flex-end" gap={2} sx={{ mt: 0.75, px: 1 }}>
      <Typography fontWeight={strong ? 900 : 800} sx={{ fontSize: strong ? 18 : undefined }}>{label}</Typography>
      <Typography fontWeight={strong ? 900 : 800} sx={{ fontSize: strong ? 18 : undefined, minWidth: 140, textAlign: 'right' }}>{value}</Typography>
    </Stack>
  );
}

function Basis({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
      {text} {children}
    </Typography>
  );
}
