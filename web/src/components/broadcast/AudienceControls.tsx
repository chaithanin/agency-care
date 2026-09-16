import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogContent, DialogTitle,
  FormControlLabel, Grid, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { lineContacts, AudienceQuery, AudienceResult, LineCounters } from '../../api/lineContacts';
import { errMsg } from '../../api/client';

const CARD = [
  { key: 'all', label: 'ALL CONTACTS', color: '#2563EB', filter: '' },
  { key: 'sales', label: 'SALES', color: '#0891b2', filter: 'sales' },
  { key: 'customer', label: 'CUSTOMERS', color: '#16a34a', filter: 'customer' },
  { key: 'agency', label: 'AGENCIES', color: '#7C3AED', filter: 'agency' },
  { key: 'unclassified', label: 'UNCLASSIFIED', color: '#EA580C', filter: 'unclassified' },
] as const;

/** Overview audience counters. Active contacts only; groups overlap, so they can exceed All. */
export function AudienceCounters({ onDrill }: { onDrill: (typeFilter: string) => void }) {
  const [c, setC] = useState<LineCounters | null>(null);
  useEffect(() => { lineContacts.counters().then(setC).catch(() => {}); }, []);
  return (
    <Box sx={{ mb: 2 }}>
      <Grid container spacing={1.5}>
        {CARD.map((k) => (
          <Grid item xs={6} md={2.4} key={k.key}>
            <Paper variant="outlined" onClick={() => onDrill(k.filter)}
              sx={{ p: 1.5, textAlign: 'center', cursor: 'pointer', borderTop: `3px solid ${k.color}`,
                    '&:hover': { boxShadow: 3 } }}>
              <Typography variant="h5" fontWeight={800} sx={{ color: k.color }}>
                {c ? (c as unknown as Record<string, number>)[k.key] ?? 0 : '—'}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5, fontWeight: 700 }}>{k.label}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>
      <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.75 }}>
        Active contacts only. A person can belong to more than one group, so the group totals may exceed All Contacts.
      </Typography>
    </Box>
  );
}

/**
 * Audience picker for composing a broadcast: choose the group, see the live recipient count, and
 * preview exactly who is included/excluded before sending.
 */
export function AudienceSelector({
  value, onChange, broadcastType,
}: {
  value: AudienceQuery;
  onChange: (v: AudienceQuery) => void;
  broadcastType?: string;
}) {
  const [count, setCount] = useState<Omit<AudienceResult, 'contacts'> | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<AudienceResult | null>(null);

  const q: AudienceQuery = { ...value, broadcastType };
  useEffect(() => {
    let alive = true;
    setLoading(true); setErr('');
    lineContacts.audienceCount(q)
      .then((r) => { if (alive) setCount(r); })
      .catch((e) => { if (alive) { setCount(null); setErr(errMsg(e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.audienceType, value.includeUnclassified, JSON.stringify(value.audienceFilter), broadcastType]);

  const set = (patch: Partial<AudienceQuery>) => onChange({ ...value, ...patch });

  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Typography variant="subtitle2" fontWeight={700} gutterBottom>LINE Audience</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <TextField select size="small" label="Audience" value={value.audienceType} sx={{ minWidth: 190 }}
          onChange={(e) => set({ audienceType: e.target.value })}>
          <MenuItem value="sales">Sales</MenuItem>
          <MenuItem value="customer">Customers</MenuItem>
          <MenuItem value="agency">Agencies</MenuItem>
          <MenuItem value="all">All (Sales + Customers + Agencies)</MenuItem>
          <MenuItem value="custom">Custom Selection</MenuItem>
        </TextField>
        <Box sx={{ flex: 1 }}>
          {loading ? <CircularProgress size={18} /> : (
            <Typography variant="body2">
              <b style={{ fontSize: 18 }}>{count?.total ?? 0}</b> recipient{(count?.total ?? 0) === 1 ? '' : 's'}
              {count && Object.keys(count.byType).length > 0 && (
                <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                  {Object.entries(count.byType).map(([t, n]) => (
                    <Chip key={t} size="small" variant="outlined" label={`${t}: ${n}`} sx={{ height: 18, fontSize: 10, textTransform: 'capitalize' }} />
                  ))}
                </Stack>
              )}
            </Typography>
          )}
        </Box>
        <Button size="small" variant="outlined" disabled={!count?.total}
          onClick={() => lineContacts.audiencePreview(q).then(setPreview).catch((e) => setErr(errMsg(e)))}>
          View Recipient List
        </Button>
      </Stack>

      {value.audienceType === 'custom' && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1.5 }}>
          <TextField select size="small" label="Contact Type" sx={{ minWidth: 150 }}
            value={(value.audienceFilter?.contactTypes as string[])?.[0] ?? ''}
            onChange={(e) => set({ audienceFilter: { ...value.audienceFilter, contactTypes: e.target.value ? [e.target.value] : [] } })}>
            <MenuItem value="">Any</MenuItem>
            <MenuItem value="sales">Sales</MenuItem>
            <MenuItem value="customer">Customer</MenuItem>
            <MenuItem value="agency">Agency</MenuItem>
          </TextField>
          <TextField size="small" label="Project Interest" sx={{ minWidth: 160 }}
            value={(value.audienceFilter?.projectInterest as string) ?? ''}
            onChange={(e) => set({ audienceFilter: { ...value.audienceFilter, projectInterest: e.target.value } })} />
          <TextField size="small" label="Language" sx={{ minWidth: 120 }}
            value={(value.audienceFilter?.language as string) ?? ''}
            onChange={(e) => set({ audienceFilter: { ...value.audienceFilter, language: e.target.value } })} />
        </Stack>
      )}

      <FormControlLabel sx={{ mt: 0.5 }}
        control={<Checkbox size="small" checked={!!value.includeUnclassified}
          onChange={(e) => set({ includeUnclassified: e.target.checked })} />}
        label={<Typography variant="caption">Include Unclassified contacts (Manager/Admin only)</Typography>} />

      {count && (
        <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
          Excluded: {count.excluded.blocked} blocked · {count.excluded.inactive} inactive · {count.excluded.unclassified} unclassified
        </Typography>
      )}
      {err && <Alert severity="warning" sx={{ mt: 1, py: 0 }}>{err}</Alert>}

      <Dialog open={!!preview} onClose={() => setPreview(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Recipients ({preview?.total ?? 0})</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={0.5}>
            {(preview?.contacts ?? []).slice(0, 300).map((c) => (
              <Stack key={c.id} direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="body2" noWrap>{c.displayName ?? c.lineUserId}</Typography>
                <Stack direction="row" spacing={0.5}>
                  {c.matchedRoles.map((r) => <Chip key={r} size="small" label={r} sx={{ height: 16, fontSize: 9, textTransform: 'capitalize' }} />)}
                </Stack>
              </Stack>
            ))}
            {(preview?.contacts.length ?? 0) === 0 && <Typography variant="body2" color="text.secondary">No recipients match.</Typography>}
          </Stack>
        </DialogContent>
      </Dialog>
    </Paper>
  );
}
