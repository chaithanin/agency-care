import { Fragment, ReactNode, useState } from 'react';
import {
  Autocomplete, Box, Button, Checkbox, Chip, Collapse, ListItemText, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import FilterAltOffRoundedIcon from '@mui/icons-material/FilterAltOffRounded';
import DateRangeFilter from '../DateRangeFilter';
import ResponsiveFilters, { countActive } from '../ResponsiveFilters';
import SearchField from '../SearchField';
import StaffName from '../StaffName';
import { formatDate } from '../../utils/format';
import {
  CHANNELS, CHANNEL_LABEL, CUSTOMER_STATUSES, CUSTOMER_STATUS_LABEL, FILTER_KEYS, RESERVATION_STATUSES, RESERVATION_STATUS_LABEL,
  SALE_STATUSES, SALE_STATUS_LABEL, type IntelFilters, type OverviewAnswer,
} from '../../api/intelligence';
import { ACTIVITY_KINDS, FILTER_LABEL, filterValueText, joinList, listOf, tabTopics, type PickKey } from './intelModel';

/** The contract's word lists, for the chips and the pickers. */
export const LABELS = { channel: CHANNEL_LABEL, customerStatus: CUSTOMER_STATUS_LABEL, reservationStatus: RESERVATION_STATUS_LABEL, saleStatus: SALE_STATUS_LABEL };

/**
 * The filters above every graph (owner, 2026-12-24): dates (Today ... Last Month, or From-To, on
 * Bangkok days with Monday weeks), agency, customer, salesperson, team, project, building, unit,
 * activity type, communication type, customer, reservation and sales status, and one keyword search
 * over everything. They work together: "1-24 December + Daniel + Love It Wongamat + Agency Visits"
 * shows only what is all four. What is chosen shows as chips, each with its own clear.
 */
export default function IntelFilterPanel({ filters, set, clear, defaultRange, choices, inSheet = false, section, sectionLabel, withSearch = true }: {
  filters: IntelFilters;
  set: (part: IntelFilters) => void;
  clear: () => void;
  defaultRange: { from: string; to: string };
  choices: OverviewAnswer['choices'] | null;
  /** drawn in the tab bar's sheet (FiltersInTabs): every picker in place, no sheet of its own and no frame */
  inSheet?: boolean;
  /** In the sheet: the tab on screen, whose own filters come first (intelModel TAB_TOPICS), and its name. */
  section?: string;
  sectionLabel?: string;
  /** The keyword search; off when the page bar has it already. */
  withSearch?: boolean;
}) {
  // the date chips start on the preset the range already is; a range set from outside (Clear all, a
  // chip's clear) draws them afresh
  const [rangeKey, setRangeKey] = useState(0);
  const fresh = () => setRangeKey((k) => k + 1);
  const otherRange = filters.from !== defaultRange.from || filters.to !== defaultRange.to;
  const active = FILTER_KEYS.filter((k) => k !== 'from' && k !== 'to' && filters[k]);
  const count = countActive(...active.map((k) => filters[k]));

  const agency = choices?.agencies.find((a) => a.id === filters.agencyId) ?? null;
  const seller = choices?.sellers.find((s) => s.id === filters.sellerId) ?? null;
  const sellers = (choices?.sellers ?? []).filter((s) => !filters.teamId || s.teamId === filters.teamId);

  // every picker by the filter it sets, so a tab can put its own first (owner, 2026-12-29: "Yes, per tab")
  const PICK: Record<PickKey, ReactNode> = {
    agencyId: (
      <Autocomplete size="small" options={choices?.agencies ?? []} value={agency} loading={!choices}
        getOptionLabel={(a) => (a.code ? `${a.name} (${a.code})` : a.name)} isOptionEqualToValue={(a, b) => a.id === b.id}
        onChange={(_, a) => set({ agencyId: a?.id ?? '' })}
        renderInput={(p) => <TextField {...p} label="Agency" />} />
    ),
    sellerId: (
      <Autocomplete size="small" options={sellers} value={seller} loading={!choices}
        getOptionLabel={(s) => s.name} isOptionEqualToValue={(a, b) => a.id === b.id}
        onChange={(_, s) => set({ sellerId: s?.id ?? '' })}
        // each seller with their face, in the list and once chosen (owner, 2026-12-26)
        renderOption={({ key, ...li }, s) => <li key={key} {...li}><StaffName name={s.name} employeeId={s.id} size={22} /></li>}
        renderInput={(p) => <TextField {...p} label="Salesperson" InputProps={{ ...p.InputProps, startAdornment: seller
          ? <><Box component="span" sx={{ display: 'inline-flex', ml: 0.5 }}><StaffName name={seller.name} employeeId={seller.id} size={20} dense /></Box>{p.InputProps.startAdornment}</>
          : p.InputProps.startAdornment }} />} />
    ),
    teamId: (choices?.teams.length ?? 0) > 1 ? (
      <TextField select size="small" label="Team" value={filters.teamId ?? ''} onChange={(e) => set({ teamId: e.target.value })}>
        <MenuItem value="">Every team</MenuItem>
        {choices!.teams.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
      </TextField>
    ) : null,
    project: (
      <Autocomplete size="small" freeSolo options={choices?.projects ?? []} value={filters.project || null}
        onChange={(_, p) => set({ project: (p ?? '').trim() })}
        onBlur={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (v !== (filters.project ?? '')) set({ project: v }); }}
        renderInput={(p) => <TextField {...p} label="Project" />} />
    ),
    building: (
      <TextField size="small" label="Building" value={filters.building ?? ''} onChange={(e) => set({ building: e.target.value })} />
    ),
    unit: (
      <TextField size="small" label="Unit number" value={filters.unit ?? ''} onChange={(e) => set({ unit: e.target.value })} placeholder="e.g. A1203" />
    ),
    customer: (
      <TextField size="small" label="Customer" value={filters.customer ?? ''} onChange={(e) => set({ customer: e.target.value })} placeholder="Name or phone" />
    ),
    activity: (
      <MultiPick label="Activity type" value={filters.activity} options={ACTIVITY_KINDS} onChange={(activity) => set({ activity })} />
    ),
    channel: (
      <MultiPick label="Communication type" value={filters.channel} options={CHANNELS.map((c) => ({ key: c, label: CHANNEL_LABEL[c] }))} onChange={(channel) => set({ channel })} />
    ),
    customerStatus: (
      <MultiPick label="Customer status" value={filters.customerStatus} options={CUSTOMER_STATUSES.map((c) => ({ key: c, label: CUSTOMER_STATUS_LABEL[c] }))} onChange={(customerStatus) => set({ customerStatus })} />
    ),
    reservationStatus: (
      <MultiPick label="Reservation status" value={filters.reservationStatus} options={RESERVATION_STATUSES.map((c) => ({ key: c, label: RESERVATION_STATUS_LABEL[c] }))} onChange={(reservationStatus) => set({ reservationStatus })} />
    ),
    saleStatus: (
      <MultiPick label="Sales status" value={filters.saleStatus} options={SALE_STATUSES.map((c) => ({ key: c, label: SALE_STATUS_LABEL[c] }))} onChange={(saleStatus) => set({ saleStatus })} />
    ),
  };
  const grid = (keys: readonly PickKey[], top = true) => (
    <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(200px, 1fr))' }, mt: top ? { xs: 0, md: 1.5 } : 1.25 }}>
      {keys.map((k) => <Fragment key={k}>{PICK[k]}</Fragment>)}
    </Box>
  );
  const topics = tabTopics(inSheet ? section : null);
  const pickers = inSheet && section ? (
    <>
      <Typography sx={{ fontWeight: 800, fontSize: 15, mt: 1.5 }}>For {sectionLabel ?? 'this tab'}</Typography>
      {grid(topics.first, false)}
      <MoreFilters keys={topics.rest} filters={filters}>{grid(topics.rest, false)}</MoreFilters>
    </>
  ) : grid(topics.first);

  return (
    <Paper variant={inSheet ? 'elevation' : 'outlined'} elevation={0}
      sx={inSheet ? { p: 0, bgcolor: 'transparent' } : { p: { xs: 1.5, md: 2 }, mb: 2, borderRadius: 2 }} role="search" aria-label="Filters">
      <Stack direction={{ xs: 'column', lg: 'row' }} gap={1.5} alignItems={{ lg: 'center' }} justifyContent="space-between">
        <DateRangeFilter key={rangeKey} value={{ from: filters.from ?? '', to: filters.to ?? '' }} onChange={(r) => set(r)} />
        {withSearch && <SearchField value={filters.q ?? ''} onChange={(q) => set({ q })} placeholder="Search everything: agency, customer, unit, note" width="min(380px, 100%)" />}
      </Stack>
      {/* in place on a wide screen; behind a "More filters" button, in a sheet, on a phone */}
      <Box sx={{ mt: { xs: 1.25, md: 0 } }}>
        {inSheet ? pickers : <ResponsiveFilters activeCount={count} onClear={() => { clear(); fresh(); }} title="More filters">{pickers}</ResponsiveFilters>}
      </Box>

      {(active.length > 0 || otherRange) && (
        <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }} aria-label="Filters in use">
          <Typography variant="body2" color="text.secondary" sx={{ mr: 0.25 }}>Showing:</Typography>
          <Chip size="small" color="primary" variant="outlined" sx={{ fontWeight: 600 }}
            label={`${formatDate(filters.from)} – ${formatDate(filters.to)}`}
            onDelete={otherRange ? () => { set(defaultRange); fresh(); } : undefined} />
          {active.map((k) => (
            <Chip key={k} size="small" color="primary" sx={{ fontWeight: 600, maxWidth: 360 }}
              label={`${FILTER_LABEL[k]}: ${filterValueText(k, filters[k]!, choices, LABELS)}`}
              onDelete={() => set({ [k]: '' })} />
          ))}
          <Button size="small" startIcon={<FilterAltOffRoundedIcon />} onClick={() => { clear(); fresh(); }}>Clear all</Button>
        </Stack>
      )}
    </Paper>
  );
}

/** Several values of one filter, kept as one comma-separated string the way the API reads them. */
function MultiPick({ label, value, options, onChange }: {
  label: string; value: string | undefined; options: { key: string; label: string }[]; onChange: (v: string) => void;
}) {
  const picked = listOf(value);
  const words = Object.fromEntries(options.map((o) => [o.key, o.label]));
  return (
    <TextField select size="small" label={label} value={picked}
      SelectProps={{
        multiple: true,
        renderValue: (v) => (v as string[]).map((k) => words[k] ?? k).join(', '),
        onChange: (e) => onChange(joinList(e.target.value as string[])),
        MenuProps: { PaperProps: { sx: { maxHeight: 380 } } },
      }}>
      {options.map((o) => (
        <MenuItem key={o.key} value={o.key} dense>
          <Checkbox size="small" checked={picked.includes(o.key)} sx={{ p: 0.5, mr: 1 }} />
          <ListItemText primary={o.label} />
        </MenuItem>
      ))}
    </TextField>
  );
}

/** The filters of the other tabs, under a button; open from the start when one of them is on. */
function MoreFilters({ keys, filters, children }: { keys: readonly PickKey[]; filters: IntelFilters; children: ReactNode }) {
  const on = keys.filter((k) => !!filters[k]).length;
  const [open, setOpen] = useState(on > 0);
  if (!keys.length) return null;
  return (
    <Box sx={{ mt: 1.5 }}>
      <Button size="small" onClick={() => setOpen((x) => !x)} aria-expanded={open} sx={{ textTransform: 'none', fontWeight: 700, px: 0 }}>
        {open ? 'Fewer filters' : `More filters (${keys.length})${on ? ` · ${on} on` : ''}`}
      </Button>
      <Collapse in={open}>{children}</Collapse>
    </Box>
  );
}
