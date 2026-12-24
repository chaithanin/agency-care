import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { usePageState } from '../hooks/usePageState';

/**
 * Marketing → Campaign Results (2026-11-27, Meta Ads Management Center phase 5).
 *
 * Meta's own figures (spend, leads Meta counted) beside what Agency Care recorded for the people each
 * campaign brought: arrived, viewing, reservation, sale and revenue. The two sides are never added
 * together. Outcomes count through Lead Ads leads that carried the campaign's id; Online Leads from a
 * Meta channel without that id are one Unattributed line, not guessed onto a campaign.
 */
interface Row {
  campaignId: string; name: string; account: string; spend: number; metaLeads: number;
  arrived: number; viewings: number; reservations: number; sales: number; revenue: number;
  costPerArrived: number | null; costPerViewing: number | null; costPerReservation: number | null; roas: number | null;
}
interface Result {
  days: number; since: string; through: string;
  totals: { spend: number; metaLeads: number; arrived: number; viewings: number; reservations: number; sales: number; revenue: number; roas: number | null };
  campaigns: Row[];
  unattributed: { arrived: number; viewings: number; reservations: number; sales: number; revenue: number };
}

const baht = (v: number | null | undefined) => (v == null ? '—' : `฿${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
const n = (v: number) => v.toLocaleString('en-US');
const META_BG = 'rgba(8,102,255,0.05)';

export default function CampaignResultsPage() {
  const [days, setDays] = usePageState('campaignResults.days', 30, { url: 'days' });
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError(''); setData(null);
    api.get<Result>('/marketing-center/results', { params: { days } }).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [days]);
  useEffect(load, [load]);

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Campaign Results</Typography>
          <Typography variant="body2" color="text.secondary">
            Shaded columns are Meta’s figures. The rest are rows in Agency Care for the people each campaign brought. They are never added together.
          </Typography>
        </Box>
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)}>
          {[7, 14, 30, 90].map((d) => <ToggleButton key={d} value={d}>{d} days</ToggleButton>)}
        </ToggleButtonGroup>
      </Stack>

      {error && <LoadError what="campaign results" error={error} onRetry={load} />}
      {!data && !error && <CircularProgress size={24} />}
      {data && (
        <>
          <Typography variant="caption" color="text.secondary" display="block" mb={1}>{data.since} to {data.through} (Bangkok). Leads counted by the day the person filled the form.</Typography>
          {!data.campaigns.length && <Alert severity="info" sx={{ mb: 2 }}>No campaign spent or brought a lead in this window.</Alert>}
          {!!data.campaigns.length && (
            <Paper variant="outlined" sx={{ overflowX: 'auto', mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Campaign</TableCell>
                    <TableCell align="right" sx={{ bgcolor: META_BG }}>Spend (Meta)</TableCell>
                    <TableCell align="right" sx={{ bgcolor: META_BG }}>Leads (Meta)</TableCell>
                    <TableCell align="right">Arrived</TableCell>
                    <TableCell align="right">Viewing</TableCell>
                    <TableCell align="right">Reservation</TableCell>
                    <TableCell align="right">Sale</TableCell>
                    <TableCell align="right">Revenue</TableCell>
                    <TableCell align="right">Cost / arrived</TableCell>
                    <TableCell align="right">Cost / reservation</TableCell>
                    <TableCell align="right">ROAS</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.campaigns.map((r) => (
                    <TableRow key={r.campaignId} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.account}</Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ bgcolor: META_BG }}>{baht(r.spend)}</TableCell>
                      <TableCell align="right" sx={{ bgcolor: META_BG }}>{n(r.metaLeads)}</TableCell>
                      <TableCell align="right">{n(r.arrived)}</TableCell>
                      <TableCell align="right">{n(r.viewings)}</TableCell>
                      <TableCell align="right">{n(r.reservations)}</TableCell>
                      <TableCell align="right">{n(r.sales)}</TableCell>
                      <TableCell align="right">{r.revenue ? baht(r.revenue) : '—'}</TableCell>
                      <TableCell align="right">{baht(r.costPerArrived)}</TableCell>
                      <TableCell align="right">{baht(r.costPerReservation)}</TableCell>
                      <TableCell align="right">{r.roas != null ? `${r.roas}×` : '—'}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                    <TableCell>All campaigns</TableCell>
                    <TableCell align="right" sx={{ bgcolor: META_BG }}>{baht(data.totals.spend)}</TableCell>
                    <TableCell align="right" sx={{ bgcolor: META_BG }}>{n(data.totals.metaLeads)}</TableCell>
                    <TableCell align="right">{n(data.totals.arrived)}</TableCell>
                    <TableCell align="right">{n(data.totals.viewings)}</TableCell>
                    <TableCell align="right">{n(data.totals.reservations)}</TableCell>
                    <TableCell align="right">{n(data.totals.sales)}</TableCell>
                    <TableCell align="right">{data.totals.revenue ? baht(data.totals.revenue) : '—'}</TableCell>
                    <TableCell /><TableCell />
                    <TableCell align="right">{data.totals.roas != null ? `${data.totals.roas}×` : '—'}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Paper>
          )}
          <Alert severity="info">
            <b>Unattributed:</b> {n(data.unattributed.arrived)} Online Leads came in from a Facebook, Instagram or WhatsApp channel without a Lead Ads campaign id
            {' '}({n(data.unattributed.viewings)} viewing, {n(data.unattributed.reservations)} reservation, {n(data.unattributed.sales)} sale{data.unattributed.revenue ? `, ${baht(data.unattributed.revenue)}` : ''}).
            They are not counted against any campaign.
          </Alert>
        </>
      )}
    </Box>
  );
}
