import { useState } from 'react';
import { Box, Button, ButtonBase, Grid, Paper, Stack, Tooltip, Typography } from '@mui/material';
import { formatMoney } from '../utils/format';
import type { CommissionBucket, CommissionSummary } from '../api/commission';

// Commission PR 4 — where the commission goes: by project, agency, agency type and month.
// Each list is one series (one hue from the theme, no legend); the name and amount are written out,
// so the list is its own table. Clicking a row filters the page to it.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-09" → "Sep 2026" — written by hand so every browser shows the same thing. */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : key;
}

export type BreakdownKind = 'project' | 'agency' | 'agencyType' | 'month';

function BarList({ title, items, kind, onPick, preserveOrder = false }: {
  title: string;
  items: CommissionBucket[];
  kind: BreakdownKind;
  onPick: (kind: BreakdownKind, b: CommissionBucket) => void;
  preserveOrder?: boolean;
}) {
  const [all, setAll] = useState(false);
  const LIMIT = 6;
  const max = Math.max(...items.map((i) => Math.abs(i.amount)), 1);
  const shown = all ? items : preserveOrder ? items.slice(-LIMIT) : items.slice(0, LIMIT);
  const label = (b: CommissionBucket) => (kind === 'month' ? monthLabel(b.label) : b.label);

  return (
    <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>{title}</Typography>
      {!items.length ? (
        <Typography variant="caption" color="text.secondary">Nothing in this view.</Typography>
      ) : (
        <Stack spacing={0.25}>
          {shown.map((b) => (
            <Tooltip
              key={b.key}
              placement="top-start"
              title={`${label(b)} · ${formatMoney(b.amount)} THB · ${b.count} entr${b.count === 1 ? 'y' : 'ies'} — click to filter`}
            >
              <ButtonBase
                onClick={() => onPick(kind, b)}
                sx={{
                  display: 'block', width: '100%', textAlign: 'left', borderRadius: 1, px: 0.75, py: 0.5,
                  '&:hover': { bgcolor: 'action.hover' },
                  '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 },
                }}
              >
                <Stack direction="row" justifyContent="space-between" gap={1}>
                  <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>{label(b)}</Typography>
                  <Typography variant="body2" fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                    {formatMoney(b.amount)}
                  </Typography>
                </Stack>
                <Box
                  aria-hidden
                  sx={{
                    mt: 0.5, height: 6, bgcolor: 'primary.main',
                    // anchored at the baseline (left), rounded only at the data end
                    borderRadius: '0 4px 4px 0',
                    width: `${Math.max((Math.abs(b.amount) / max) * 100, 1.5)}%`,
                  }}
                />
              </ButtonBase>
            </Tooltip>
          ))}
          {items.length > LIMIT && (
            <Button size="small" onClick={() => setAll((v) => !v)} sx={{ alignSelf: 'flex-start', mt: 0.5 }}>
              {all ? 'Show fewer' : `Show all ${items.length}`}
            </Button>
          )}
        </Stack>
      )}
    </Paper>
  );
}

export default function CommissionBreakdown({ summary, onPick }: {
  summary: CommissionSummary;
  onPick: (kind: BreakdownKind, b: CommissionBucket) => void;
}) {
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      <Grid item xs={12} sm={6} lg={3}><BarList title="By project" kind="project" items={summary.byProject} onPick={onPick} /></Grid>
      <Grid item xs={12} sm={6} lg={3}><BarList title="By agency" kind="agency" items={summary.byAgency} onPick={onPick} /></Grid>
      <Grid item xs={12} sm={6} lg={3}><BarList title="By agency type" kind="agencyType" items={summary.byAgencyType} onPick={onPick} /></Grid>
      <Grid item xs={12} sm={6} lg={3}><BarList title="By month" kind="month" items={summary.byMonth} onPick={onPick} preserveOrder /></Grid>
    </Grid>
  );
}
