import { useEffect, useState } from 'react';
import {
  Alert, Box, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatDate as fmtDate } from '../utils/format';

// Commission PR 1 — the rate this agency's NEW deals start from, why, and every change to it.
// The type and the contract rate are edited in the agency form (Agreement Information).

interface RateChange { id: string; field: string; fromValue: string | null; toValue: string | null; changedByName: string | null; changedAt: string }
interface AgencyRate {
  agencyTypeLabel: string | null;
  defaults: { companyDefaultPct: number; freelanceDefaultPct: number };
  effective: { ratePct: number | null; source: 'contract' | 'default' | 'expired_default' | 'no_type'; contractRatePct: number | null; defaultPct: number | null; explanation: string };
  history: RateChange[];
}

const FIELD_LABEL: Record<string, string> = { agency_type: 'Agency type', commission_rate_pct: 'Commission rate' };
const show = (field: string, v: string | null) => {
  if (v === null) return field === 'commission_rate_pct' ? 'Default' : 'Not set';
  if (field === 'agency_type') return v === 'company' ? 'Company' : v === 'freelance' ? 'Freelance' : v;
  return `${v}%`;
};

export default function AgencyRateCard({ agencyId }: { agencyId: string }) {
  const [data, setData] = useState<AgencyRate | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setErr('');
    api.get<AgencyRate>(`/commission-settings/agency/${agencyId}`).then((r) => setData(r.data)).catch((e) => setErr(errMsg(e)));
  }, [agencyId]);

  if (err) return <Alert severity="warning" sx={{ mb: 2 }}>Could not load the commission rate: {err}</Alert>;
  if (!data) return <Box sx={{ textAlign: 'center', py: 2 }}><CircularProgress size={20} /></Box>;
  const e = data.effective;

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" alignItems="baseline" spacing={1.5} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle2" fontWeight={700}>Commission rate for new deals</Typography>
        <Typography variant="h5" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {e.ratePct != null ? `${e.ratePct}%` : '—'}
        </Typography>
        {data.agencyTypeLabel && <Chip size="small" variant="outlined" label={data.agencyTypeLabel} />}
        {e.source === 'contract' && <Chip size="small" color="primary" label="Contract rate" />}
        {e.source === 'default' && <Chip size="small" label="Company default" />}
        {e.source === 'expired_default' && <Chip size="small" color="warning" label="Agreement expired" />}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{e.explanation}</Typography>
      {e.source === 'no_type' && (
        <Alert severity="info" sx={{ mt: 1 }}>
          New deals with this agency will have no rate filled in until its type is set (Edit → 2. Agreement Information).
        </Alert>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        Company defaults: Company {data.defaults.companyDefaultPct}% · Freelance {data.defaults.freelanceDefaultPct}%. A salesperson can still change the rate on a deal for a special arrangement.
      </Typography>

      {data.history.length > 0 && (
        <TableContainer sx={{ mt: 1.5, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Changed</TableCell><TableCell>What</TableCell><TableCell>From</TableCell><TableCell>To</TableCell><TableCell>By</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.history.map((h) => (
                <TableRow key={h.id}>
                  <TableCell>{fmtDate(h.changedAt)}</TableCell>
                  <TableCell>{FIELD_LABEL[h.field] ?? h.field}</TableCell>
                  <TableCell>{show(h.field, h.fromValue)}</TableCell>
                  <TableCell>{show(h.field, h.toValue)}</TableCell>
                  <TableCell>{h.changedByName ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Paper>
  );
}
