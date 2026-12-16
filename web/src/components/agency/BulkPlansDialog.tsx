import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  LinearProgress, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import {
  PLAN_ACTIVITY_OPTIONS, type PlanActivity, type SpreadLayout, type SpreadRow,
  activityDefaults, attachFilesToPlans, layoutToRows, perDayFor, rowsMissingCallOrText, rowsMissingCategory, rowsToItems,
} from '../../api/planSpread';
import PlanSpreadReview from '../PlanSpreadReview';
import PendingAttachments from '../PendingAttachments';
import { toast } from '../toast';
import { useT } from '../../i18n';
import { useAuth } from '../../auth/AuthContext';
import { ADMIN_ROLES } from '../../auth/roleAccess';
import { businessToday } from '../../utils/today';

export interface BulkAgency { id: string; code?: string | null; name: string }
export interface EmpOpt { id: string; code: string; name: string }

const label = (a: BulkAgency) => [a.code, a.name].filter(Boolean).join(' ');

/**
 * Create Visit Plans for the chosen agencies - the one dialog, on every agency list (owner, 15 Dec
 * #8: "from every agency tab", reusing what All Agencies had, not a second one).
 *
 * Owner, 2026-12-12, on this dialog: how many a day, what to talk about, visit / call / text, files,
 * and somebody else who gets the same plans. The server lays the agencies over the days (it knows
 * the seller's days off) and says who may be planned for; nothing is created until the review.
 * `rows` is the layout once it has been asked for: null while choosing, an array while reviewing.
 */
export default function BulkPlansDialog({ open, agencies, employees, onRemove, onClose, onCreated }: {
  open: boolean;
  /** In the order the list shows them, which is the order they are laid over the days. */
  agencies: BulkAgency[];
  employees: EmpOpt[];
  /** Take one agency off the selection, from its chip. */
  onRemove?: (id: string) => void;
  onClose: () => void;
  /** The plans exist: clear the selection and reload. */
  onCreated: () => void;
}) {
  const { t } = useT();
  const { user } = useAuth();
  const [bulkDate, setBulkDate] = useState('');
  const [bulkSeller, setBulkSeller] = useState('');
  const [bulkCreating, setBulkCreating] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');
  const [bulkPerDay, setBulkPerDay] = useState('');
  const [bulkSkipWeekends, setBulkSkipWeekends] = useState(true);
  const [bulkActivity, setBulkActivity] = useState<PlanActivity>('visit');
  const [bulkGuidance, setBulkGuidance] = useState('');
  const [bulkAlong, setBulkAlong] = useState<string[]>([]);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [bulkLayout, setBulkLayout] = useState<SpreadLayout | null>(null);
  const [bulkRows, setBulkRows] = useState<SpreadRow[] | null>(null);

  // Each opening starts afresh. A salesperson plans for themselves (or the team they lead): start
  // from their own name. The server decides on the permanent role, so the same one is asked here.
  useEffect(() => {
    if (!open) return;
    const mine = !(ADMIN_ROLES as readonly string[]).includes(user?.role ?? '') ? (user?.employee?.id ?? '') : '';
    setBulkDate(businessToday()); setBulkSeller(mine); setBulkMsg('');
    setBulkPerDay(''); setBulkSkipWeekends(true); setBulkActivity('visit'); setBulkGuidance('');
    setBulkAlong([]); setBulkFiles([]); setBulkLayout(null); setBulkRows(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Ask the server how the chosen agencies fall over the days. Nothing is created. */
  const reviewBulkPlans = async () => {
    if (!bulkSeller) { setBulkMsg('Choose the seller for these plans'); return; }
    if (!bulkDate) { setBulkMsg('Choose the first day of the plan'); return; }
    if (!agencies.length) { setBulkMsg('Select at least one agency'); return; }
    const perDay = perDayFor(bulkPerDay, agencies.length);
    if (perDay === null) { setBulkMsg('Agencies per day must be a whole number, 1 or more'); return; }
    setBulkCreating(true); setBulkMsg('');
    try {
      const { data } = await api.post<SpreadLayout>('/visits/plans/bulk/preview', {
        employeeId: bulkSeller, startDate: bulkDate, perDay,
        agencyIds: agencies.map((a) => a.id),
        // only when the plan runs over several days: one chosen date is the person's own choice
        skipWeekends: bulkPerDay.trim() !== '' && bulkSkipWeekends,
      });
      setBulkLayout(data);
      setBulkRows(layoutToRows(data, activityDefaults(bulkActivity)));
    } catch (e) { setBulkMsg(errMsg(e)); }
    finally { setBulkCreating(false); }
  };

  const createBulkPlans = async () => {
    if (!bulkRows?.length) return;
    if (rowsMissingCategory(bulkRows).length) { setBulkMsg('Choose the category of every plan'); return; }
    if (rowsMissingCallOrText(bulkRows).length) { setBulkMsg('Choose Call or Text for every Call / Text plan'); return; }
    setBulkCreating(true); setBulkMsg('');
    try {
      const { data } = await api.post<{ created: number; skippedExisting?: number; planIds?: string[] }>('/visits/plans/bulk', {
        employeeId: bulkSeller,
        // each row carries its own day, category and content; rows already planned are skipped and counted
        items: rowsToItems(bulkRows),
        ...(bulkGuidance.trim() ? { requestDetails: bulkGuidance.trim() } : {}),
        ...(bulkAlong.length ? { attendeeIds: bulkAlong } : {}),
      });
      // the plans exist now: a file that does not make it is named, never undoes them
      const files = bulkFiles.length && data.planIds?.length
        ? await attachFilesToPlans((url, body) => api.post(url, body), data.planIds, bulkFiles)
        : { sent: 0, failed: [] as string[] };
      const skipped = data.skippedExisting ? ` (${data.skippedExisting} already planned, skipped)` : '';
      const attached = files.sent ? `, with ${files.sent} ${files.sent === 1 ? 'file' : 'files'}` : '';
      toast.success(`Created ${data.created} ${data.created === 1 ? 'plan' : 'plans'}${attached}${skipped}`);
      if (files.failed.length) toast.error(`Not attached: ${files.failed.join(', ')}. Attach again from the plan.`);
      onCreated();
    } catch (e) { setBulkMsg(errMsg(e)); }
    finally { setBulkCreating(false); }
  };

  return (
    <Dialog open={open} onClose={() => !bulkCreating && onClose()} fullWidth maxWidth="md">
      <DialogTitle>{t('ag.createPlans')} ({agencies.length} {t('c.agencies')})</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          {bulkMsg && <Alert severity="error">{bulkMsg}</Alert>}
          {bulkCreating && <LinearProgress />}
          {/* Step two: the days, before anything exists. Each agency's category and content can still change. */}
          {bulkRows && bulkLayout && (<>
            <PlanSpreadReview
              rows={bulkRows} layout={bulkLayout} onChange={setBulkRows}
              agencyName={(aid) => { const a = agencies.find((x) => x.id === aid); return a ? label(a) : aid; }}
            />
            <Typography variant="body2" color="text.secondary">
              For {employees.find((e) => e.id === bulkSeller)?.name ?? 'the seller'}
              {bulkAlong.length ? ` and ${bulkAlong.map((id) => employees.find((e) => e.id === id)?.name ?? id).join(', ')}` : ''}
              {bulkGuidance.trim() ? ' · with guidance' : ''}
              {bulkFiles.length ? ` · ${bulkFiles.length} ${bulkFiles.length === 1 ? 'file' : 'files'} on every plan` : ''}
            </Typography>
          </>)}
          {/* Step one: who, from when, how many a day, what kind, what to say, and which files. */}
          {!bulkRows && (<>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select required label={t('c.seller')} value={bulkSeller} size="small" sx={{ flex: 1 }}
                onChange={(e) => { setBulkSeller(e.target.value); setBulkAlong((prev) => prev.filter((id) => id !== e.target.value)); }}>
                {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
              </TextField>
              <TextField type="date" required label={bulkPerDay.trim() ? 'First day' : t('ag.planDate')} value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)} InputLabelProps={{ shrink: true }} size="small" sx={{ flex: 1 }} />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField type="number" size="small" label="Agencies per day" value={bulkPerDay}
                onChange={(e) => setBulkPerDay(e.target.value)} inputProps={{ min: 1, max: 50 }} sx={{ width: { sm: 200 } }}
                helperText={bulkPerDay.trim()
                  ? `${bulkPerDay.trim()} a day from the first day`
                  : 'Blank = all on this date'} />
              <FormControlLabel sx={{ mt: { sm: 0.5 } }} disabled={!bulkPerDay.trim()}
                control={<Checkbox size="small" checked={bulkSkipWeekends} onChange={(e) => setBulkSkipWeekends(e.target.checked)} />}
                label="Skip weekends" />
            </Stack>
            <Box>
              <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" mb={0.5}>Type of activity</Typography>
              <ToggleButtonGroup exclusive size="small" color="primary" value={bulkActivity}
                onChange={(_e, v: PlanActivity | null) => { if (v) setBulkActivity(v); }}>
                {PLAN_ACTIVITY_OPTIONS.map((o) => <ToggleButton key={o.value} value={o.value} sx={{ textTransform: 'none' }}>{o.label}</ToggleButton>)}
              </ToggleButtonGroup>
            </Box>
            <Autocomplete multiple size="small"
              options={employees.filter((e) => e.id !== bulkSeller)}
              getOptionLabel={(e) => `${e.name} (${e.code})`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              value={employees.filter((e) => bulkAlong.includes(e.id))}
              onChange={(_e, v) => setBulkAlong(v.map((x) => x.id))}
              renderInput={(params) => (
                <TextField {...params} label="Also give these plans to"
                  helperText="They see the same plans in their own list - one visit by two people, not two visits" />
              )} />
            <TextField multiline minRows={2} maxRows={6} size="small" label="Guidance for the seller"
              placeholder="What to talk about on these visits" value={bulkGuidance}
              onChange={(e) => setBulkGuidance(e.target.value)} inputProps={{ maxLength: 4000 }}
              helperText="Shown on every plan as its task details" />
            <PendingAttachments files={bulkFiles} onChange={setBulkFiles} label="Files for the seller" />
            <Box>
              <Typography variant="caption" color="text.secondary" fontWeight={600}>{t('ag.selectedList')}:</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                {agencies.map((a) => (
                  <Chip key={a.id} size="small" label={label(a)} onDelete={onRemove ? () => onRemove(a.id) : undefined} />
                ))}
              </Stack>
            </Box>
          </>)}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={bulkCreating}>{t('common.cancel')}</Button>
        {bulkRows ? (<>
          <Button onClick={() => { setBulkRows(null); setBulkLayout(null); setBulkMsg(''); }} disabled={bulkCreating}>Back</Button>
          <Button variant="contained" onClick={createBulkPlans}
            disabled={bulkCreating || !bulkRows.some((r) => !r.duplicate) || rowsMissingCategory(bulkRows).length > 0 || rowsMissingCallOrText(bulkRows).length > 0}>
            {t('ag.createPlansBtn')} ({bulkRows.filter((r) => !r.duplicate).length})
          </Button>
        </>) : (
          <Button variant="contained" onClick={reviewBulkPlans}
            disabled={!bulkDate || !bulkSeller || !agencies.length || bulkCreating}>
            Review {agencies.length} {agencies.length === 1 ? 'plan' : 'plans'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
