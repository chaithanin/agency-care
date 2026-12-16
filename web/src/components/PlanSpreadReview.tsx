import { Alert, Box, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { PLAN_CATEGORY_OPTIONS, SpreadLayout, SpreadRow, rowsByDay, rowsMissingCallOrText } from '../api/planSpread';
import { CALL_TEXT_TEMPLATE } from '../utils/callOrText';
import CallOrTextChoice from './CallOrTextChoice';
import { formatDate } from '../utils/format';

/**
 * The layout, shown before anything is created (owner, 2026-11-17).
 *
 * This step is what keeps "choose how many per day" from being the auto-scheduler the owner
 * switched off in July: the system does arithmetic on the person's own choices, and the person
 * reads the result — and changes any row of it — before a single plan exists.
 *
 * Each agency carries its own category and its own content. Both start from the defaults typed
 * on the previous step, so the common case is no typing at all and the exception is one edit.
 */
export default function PlanSpreadReview({ rows, layout, agencyName, onChange }: {
  rows: SpreadRow[];
  layout: SpreadLayout;
  agencyName: (id: string) => string;
  onChange: (rows: SpreadRow[]) => void;
}) {
  const patch = (agencyId: string, day: string, p: Partial<SpreadRow>) =>
    onChange(rows.map((r) => (r.agencyId === agencyId && r.day === day ? { ...r, ...p } : r)));
  const duplicates = rows.filter((r) => r.duplicate).length;
  const unchosen = rowsMissingCallOrText(rows).length;
  const weekday = (day: string) => formatDate(`${day}T00:00:00`, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        {rows.length} {rows.length === 1 ? 'plan' : 'plans'} over {layout.days.length} {layout.days.length === 1 ? 'day' : 'days'}.
        Nothing has been created yet — change any category or content below, then create.
      </Typography>

      {layout.offDaysKnown === false && (
        <Alert severity="warning" sx={{ py: 0 }}>
          The seller's days off could not be read, so this layout has not skipped any. Creating it
          will still be refused if one of these days turns out to be a day off.
        </Alert>
      )}

      {layout.skipped.length > 0 && (
        <Alert severity="info" sx={{ py: 0 }}>
          Skipped: {layout.skipped.map((s) => `${weekday(s.day)} (${s.reason === 'day_off' ? 'day off' : 'weekend'})`).join(', ')}
        </Alert>
      )}

      {duplicates > 0 && (
        <Alert severity="warning" sx={{ py: 0 }}>
          {duplicates} of these {duplicates === 1 ? 'is' : 'are'} already planned for this seller on the same day
          and will be skipped, not doubled.
        </Alert>
      )}

      {unchosen > 0 && (
        <Alert severity="warning" sx={{ py: 0 }}>
          {unchosen} Call / Text {unchosen === 1 ? 'plan needs' : 'plans need'} Call or Text chosen before creating.
        </Alert>
      )}

      <Box sx={{ maxHeight: 380, overflowY: 'auto', pr: 0.5 }}>
        <Stack spacing={1.5}>
          {rowsByDay(rows).map((g) => (
            <Paper key={g.day} variant="outlined" sx={{ p: 1.25 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" fontWeight={700}>{weekday(g.day)}</Typography>
                <Chip size="small" label={`${g.rows.length} ${g.rows.length === 1 ? 'agency' : 'agencies'}`} />
              </Stack>
              <Stack spacing={1}>
                {g.rows.map((r) => (
                  <Stack key={`${r.agencyId}|${r.day}`} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 160, textDecoration: r.duplicate ? 'line-through' : undefined }}
                      color={r.duplicate ? 'text.disabled' : undefined} title={r.duplicate ? 'Already planned for this day' : undefined}>
                      {agencyName(r.agencyId)}
                    </Typography>
                    <TextField select size="small" label="Category" required value={r.category} disabled={r.duplicate} error={!r.category}
                      onChange={(e) => patch(r.agencyId, r.day, { category: e.target.value })} sx={{ width: { sm: 160 } }}>
                      {/* no "Not set": every plan says what it is (owner, 2026-12-15) */}
                      {PLAN_CATEGORY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
                    </TextField>
                    {r.category === CALL_TEXT_TEMPLATE && (
                      <CallOrTextChoice label="Call or text" value={r.callOrText} disabled={r.duplicate}
                        error={!r.duplicate && !r.callOrText}
                        onChange={(v) => patch(r.agencyId, r.day, { callOrText: v })} />
                    )}
                    <TextField size="small" label="Plan content" value={r.note} disabled={r.duplicate}
                      onChange={(e) => patch(r.agencyId, r.day, { note: e.target.value })} sx={{ flex: 2, minWidth: 200 }} />
                  </Stack>
                ))}
              </Stack>
            </Paper>
          ))}
        </Stack>
      </Box>
    </Stack>
  );
}
