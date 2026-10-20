import { useEffect, useState } from 'react';
import { Alert, Box, Button, InputAdornment, Paper, Stack, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { toast } from './toast';

// Commission PR 1 — the company's default agency commission rate per type. An agency with its own
// contract rate (Agency form → 2. Agreement Information) uses that instead while its agreement is in force.

interface Settings { companyDefaultPct: number; freelanceDefaultPct: number; canEditDefaults: boolean }

export default function CommissionDefaultsCard() {
  const [s, setS] = useState<Settings | null>(null);
  const [err, setErr] = useState('');
  const [company, setCompany] = useState('');
  const [freelance, setFreelance] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    setErr('');
    api.get<Settings>('/commission-settings').then((r) => {
      setS(r.data);
      setCompany(String(r.data.companyDefaultPct));
      setFreelance(String(r.data.freelanceDefaultPct));
    }).catch((e) => setErr(errMsg(e)));
  };
  useEffect(load, []);

  if (err) return <Alert severity="warning" sx={{ mb: 2 }}>Could not load the default commission rates: {err}</Alert>;
  if (!s) return null;

  const changed = company !== String(s.companyDefaultPct) || freelance !== String(s.freelanceDefaultPct);
  const save = async () => {
    setSaving(true);
    try {
      await api.patch('/commission-settings', { companyDefaultPct: company, freelanceDefaultPct: freelance });
      toast.success('Default commission rates saved');
      load();
    } catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };

  const field = (label: string, value: string, set: (v: string) => void) => (
    <TextField
      label={label} type="number" size="small" value={value} onChange={(e) => set(e.target.value)}
      disabled={!s.canEditDefaults}
      InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
      inputProps={{ min: 0.01, max: 100, step: 0.01 }}
      sx={{ width: 180 }}
    />
  );

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle2" fontWeight={700}>Default agency commission rate</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
        Used for agencies without their own contract rate, and for agencies whose agreement has expired.
        {s.canEditDefaults ? '' : ' Only an administrator can change these.'}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
        {field('Company', company, setCompany)}
        {field('Freelance', freelance, setFreelance)}
        {s.canEditDefaults && (
          <Box>
            <Button variant="contained" size="small" disabled={!changed || saving} onClick={save}>Save</Button>
          </Box>
        )}
      </Stack>
    </Paper>
  );
}
