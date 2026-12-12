import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Chip, CircularProgress, MenuItem, Paper, Stack, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { errMsg } from '../api/client';
import {
  NEXT_PLAN_STATUSES, OLD_CUSTOMER_PURPOSES, PurchasedUnit, VISIT_REPORT_PLACEHOLDER, officeVisitsApi,
} from '../api/officeVisits';

interface UserOpt { id: string; name: string }

export type FollowUpAnswer = '' | 'yes' | 'no';

/**
 * Office Visit - "Existing Customer Visit Report" (2026-12-03).
 *
 * Shown only for Walk-in Customer + Old Customer. Every value lives in the Office Visit form; this
 * is the section's layout and its unit search, nothing else. The Visit Report is the visit's `note`
 * and the follow-up details / date / status are its Next Plan (`nextAction`, `nextVisitDate`,
 * `nextPlanStatus`), so the history screens that already show those show this report too.
 */
export default function OldCustomerVisitSection(p: {
  /** The visit's customer - their units are listed even when the person recording is not on the deal. */
  leadId?: string;
  customerName?: string;
  customerPhone?: string;
  unit: PurchasedUnit | null;
  onUnit: (u: PurchasedUnit | null) => void;
  purposes: string[];
  onPurposes: (v: string[]) => void;
  purposeOther: string;
  onPurposeOther: (v: string) => void;
  report: string;
  onReport: (v: string) => void;
  followUp: FollowUpAnswer;
  onFollowUp: (v: FollowUpAnswer) => void;
  details: string;
  onDetails: (v: string) => void;
  responsible: UserOpt | null;
  onResponsible: (v: UserOpt | null) => void;
  date: string;
  onDate: (v: string) => void;
  /** HH:MM. Needed when this save finishes the report (2026-12-08): the follow-up rings then. */
  time: string;
  onTime: (v: string) => void;
  timeRequired: boolean;
  status: string;
  onStatus: (v: string) => void;
  userOpts: UserOpt[];
}) {
  // ── A. the purchased unit: searched on the server, every word must match. The visit's customer
  // (lead, name, phone) is sent too, so their units - deals and Mango sales - come first. ──
  const [input, setInput] = useState('');
  const [opts, setOpts] = useState<PurchasedUnit[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      officeVisitsApi.purchasedUnits(input.trim(), p.leadId, p.customerName, p.customerPhone)
        .then((r) => { if (alive) { setOpts(Array.isArray(r) ? r : []); setLoadErr(''); } })
        .catch((e) => { if (alive) { setOpts([]); setLoadErr(errMsg(e)); } })
        .finally(() => { if (alive) setLoading(false); });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [input, p.leadId, p.customerName, p.customerPhone]);
  const fromMango = (u: PurchasedUnit) => u.source === 'mango';
  // the chosen unit stays an option even when the current search no longer finds it
  const options = p.unit && !opts.some((o) => o.bookingId === p.unit!.bookingId) ? [p.unit, ...opts] : opts;

  const togglePurpose = (key: string) => {
    const on = p.purposes.includes(key);
    p.onPurposes(on ? p.purposes.filter((k) => k !== key) : [...p.purposes, key]);
    if (key === 'other' && on) p.onPurposeOther('');
  };

  return (
    <Paper
      variant="outlined"
      sx={(t) => ({
        p: { xs: 1.5, sm: 2 },
        borderLeft: `4px solid ${t.palette.secondary.main}`,
        bgcolor: alpha(t.palette.secondary.main, 0.04),
      })}
    >
      <Stack direction="row" alignItems="center" spacing={1} mb={1.5} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle1" fontWeight={700}>Existing Customer Visit Report</Typography>
        <Chip size="small" color="secondary" variant="outlined" label="Old Customer" />
      </Stack>

      <Stack spacing={2}>
        {/* A. Customer's Purchased Unit */}
        <Box>
          <Typography variant="subtitle2" gutterBottom>A. Customer's Purchased Unit</Typography>
          <Autocomplete
            options={options}
            value={p.unit}
            onChange={(_, v) => p.onUnit(v)}
            // a picked value puts its label in the box ("reset") - that is not a new search
            onInputChange={(_, v, reason) => { if (reason !== 'reset') setInput(v); }}
            filterOptions={(x) => x}
            getOptionLabel={(o) => o.label}
            isOptionEqualToValue={(o, v) => o.bookingId === v.bookingId}
            loading={loading}
            noOptionsText={input.trim()
              ? 'No purchased unit matches - try the customer name, phone, project, unit or contract number'
              : 'No purchased units found for this customer - search by name, phone, project or unit'}
            renderOption={(props, o) => (
              <li {...props} key={o.bookingId}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ width: '100%' }}>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="body2" fontWeight={600}>{o.label}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {[o.customerName, o.customerPhone, `${fromMango(o) ? 'Mango sale' : 'Deal'} ${o.bookingNo}`].filter(Boolean).join(' · ')}
                    </Typography>
                    {!o.projectName && !!o.interestedProjects?.length && (
                      <Typography variant="caption" color="warning.main" sx={{ display: 'block' }}>
                        No project on the deal - showing the project(s) the customer was interested in
                      </Typography>
                    )}
                  </Box>
                  {o.purchaseStatusLabel && (
                    <Chip size="small" variant="outlined" label={o.purchaseStatusLabel}
                      color={o.purchaseStatus === 'purchased' ? 'success' : 'warning'} />
                  )}
                </Stack>
              </li>
            )}
            renderInput={(params) => (
              <TextField
                {...params}
                size="small"
                label="Purchased unit"
                placeholder="Search customer name, phone, project or unit"
                InputProps={{
                  ...params.InputProps,
                  endAdornment: (<>{loading ? <CircularProgress size={16} color="inherit" /> : null}{params.InputProps.endAdornment}</>),
                }}
              />
            )}
          />
          {p.unit ? (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {[p.unit.customerName && `Customer: ${p.unit.customerName}`,
                `${fromMango(p.unit) ? 'Mango sale' : 'Deal'} ${p.unit.bookingNo}`, p.unit.purchaseStatusLabel]
                .filter(Boolean).join(' · ')}
              {p.unit.dealDeleted ? (fromMango(p.unit) ? ' · this sale is no longer in Mango' : ' · this deal has since been deleted') : ''}
            </Typography>
          ) : (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              Lists this customer's purchased and reserved units, from deals and from Mango. Units on Holding are not
              purchases and are not listed. Can't find the unit? Leave it empty and say which unit in the report.
            </Typography>
          )}
          {loadErr && <Alert severity="warning" sx={{ mt: 1, py: 0 }}>Purchased units could not be loaded - {loadErr}</Alert>}
        </Box>

        {/* B. Purpose of Visit — more than one */}
        <Box>
          <Typography variant="subtitle2" gutterBottom>
            B. Purpose of Visit{' '}
            <Typography component="span" variant="caption" color="text.secondary">(can select more than one)</Typography>
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {OLD_CUSTOMER_PURPOSES.map((o) => {
              const on = p.purposes.includes(o.key);
              return (
                <Chip
                  key={o.key}
                  label={`${o.emoji} ${o.label}`}
                  color={on ? 'secondary' : 'default'}
                  variant={on ? 'filled' : 'outlined'}
                  onClick={() => togglePurpose(o.key)}
                  aria-pressed={on}
                  sx={{ fontWeight: on ? 700 : 400 }}
                />
              );
            })}
          </Box>
          {p.purposes.includes('other') && (
            <TextField
              size="small" fullWidth sx={{ mt: 1.5 }} label="Other purpose *"
              value={p.purposeOther} onChange={(e) => p.onPurposeOther(e.target.value)}
              inputProps={{ maxLength: 200 }} placeholder="What else did the customer come for?"
            />
          )}
        </Box>

        {/* C. Visit Report / Details — mandatory */}
        <TextField
          label="C. Visit Report / Details *"
          value={p.report}
          onChange={(e) => p.onReport(e.target.value)}
          placeholder={VISIT_REPORT_PLACEHOLDER}
          fullWidth size="small" multiline minRows={4}
          InputLabelProps={{ shrink: true }}
        />

        {/* D. Follow-up Required */}
        <Box>
          <Typography variant="subtitle2" gutterBottom>D. Follow-up Required *</Typography>
          <ToggleButtonGroup
            size="small" exclusive value={p.followUp}
            onChange={(_, v) => { if (v) p.onFollowUp(v); }}
          >
            <ToggleButton value="yes">Yes</ToggleButton>
            <ToggleButton value="no">No</ToggleButton>
          </ToggleButtonGroup>
          {p.followUp === 'yes' && (
            <Stack spacing={1.5} mt={1.5}>
              <TextField
                label="Follow-up Details *" value={p.details} onChange={(e) => p.onDetails(e.target.value)}
                placeholder="What has to be done, and for whom" fullWidth size="small" multiline minRows={2}
              />
              <Autocomplete
                options={p.userOpts}
                value={p.responsible}
                onChange={(_, v) => p.onResponsible(v)}
                getOptionLabel={(o) => o.name}
                isOptionEqualToValue={(o, v) => o.id === v.id}
                renderInput={(params) => <TextField {...params} label="Responsible Person *" size="small" />}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField
                  label="Follow-up Date *" type="date" value={p.date} onChange={(e) => p.onDate(e.target.value)}
                  fullWidth size="small" InputLabelProps={{ shrink: true }}
                />
                <TextField
                  label={p.timeRequired ? 'Follow-up Time *' : 'Follow-up Time'} type="time" value={p.time} onChange={(e) => p.onTime(e.target.value)}
                  fullWidth size="small" InputLabelProps={{ shrink: true }}
                />
                <TextField
                  label="Follow-up Status" select value={p.status} onChange={(e) => p.onStatus(e.target.value)}
                  fullWidth size="small"
                >
                  <MenuItem value="">Planned (default)</MenuItem>
                  {NEXT_PLAN_STATUSES.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
                </TextField>
              </Stack>
            </Stack>
          )}
        </Box>
      </Stack>
    </Paper>
  );
}
