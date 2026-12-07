import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Grid, MenuItem, Paper, Stack, Step, StepLabel, Stepper,
  TextField, Typography,
} from '@mui/material';
import GroupsIcon from '@mui/icons-material/Groups';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import { lineContacts, AudienceQuery, AudienceResult } from '../../api/lineContacts';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useDraft } from '../../hooks/useDraft';
import { fromBusinessInput } from '../../utils/today';

/**
 * New Announcement — 4 ขั้น
 *
 *   1 Audience → 2 Message → 3 Preview → 4 Send / Schedule
 *
 * เพิ่มของใหม่อย่างเดียว: dialog เดิมยังอยู่ครบและใช้ตอน Edit เหมือนเดิม
 * ตัวนี้ใช้กับการสร้างใหม่ ซึ่งเป็นตอนที่ต้องเลือกผู้รับให้ถูกก่อนพิมพ์ข้อความ
 *
 * ทุกขั้นนับผู้รับจาก endpoint เดิม (/line-contacts/audience/count) ไม่คำนวณเองฝั่งหน้าเว็บ
 * เพราะกฎว่าใครส่งหาใครได้อยู่ฝั่ง server และต้องเป็นคำตอบเดียวกันเสมอ
 */

const STEPS = ['Audience', 'Message', 'Preview', 'Send'];

const PRESETS = [
  { key: 'sales', label: 'Sales', hint: 'Staff who linked LINE' },
  { key: 'customer', label: 'Customers', hint: 'Manager / Admin only' },
  { key: 'agency', label: 'Agencies', hint: 'Manager / Admin only' },
  { key: 'all', label: 'All Contacts', hint: 'Sales + Customers + Agencies' },
  { key: 'custom', label: 'Custom Selection', hint: 'Filter it yourself' },
] as const;

const TYPES = ['news', 'announcement', 'promotion', 'hr', 'it', 'training', 'emergency'];
const TYPE_LABEL: Record<string, string> = {
  news: 'News', announcement: 'Announcement', promotion: 'Promotion',
  hr: 'HR', it: 'IT', training: 'Training', emergency: 'Emergency',
};
const PRIORITIES = ['low', 'normal', 'high', 'critical'];
const PRIORITY_EMOJI: Record<string, string> = { low: '🔵', normal: '📢', high: '🔴', critical: '🚨' };

/** hr / it / training เป็นข่าวภายใน — server ปฏิเสธถ้าเลือกผู้รับอื่นที่ไม่ใช่ Sales */
const INTERNAL_TYPES = ['hr', 'it', 'training'];

const BLANK_FORM = {
  title: '', type: 'news', priority: 'normal', content: '',
  imageUrl: '', buttons: [] as { label: string; url: string }[],
  scheduleType: 'immediate', scheduledAt: '',
  approvalRequired: false,
};
type WizardForm = typeof BLANK_FORM;

export interface WizardEmployee { id: string; name: string; code: string }

export default function BroadcastWizard({
  open, onClose, onSaved, employees,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  employees: WizardEmployee[];
}) {
  const [step, setStep] = useState(0);
  const [audience, setAudience] = useState<AudienceQuery>({ audienceType: 'sales' });
  const [form, setForm] = useState<WizardForm>({ ...BLANK_FORM });
  const [count, setCount] = useState<Omit<AudienceResult, 'contacts'> | null>(null);
  const [counting, setCounting] = useState(false);
  const [recipients, setRecipients] = useState<AudienceResult | null>(null);
  const [agencies, setAgencies] = useState<{ id: string; code: string; name?: string }[]>([]);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  // Unsaved-changes guard + auto-saved draft (UX-017) — a half-written announcement survives a refresh.
  const formDirty = open && JSON.stringify(form) !== JSON.stringify(BLANK_FORM);
  const guard = useUnsavedGuard(formDirty);
  const draftValue = useMemo(() => ({ form, audience }), [form, audience]);
  const draft = useDraft<{ form: WizardForm; audience: AudienceQuery }>('broadcast-wizard', draftValue, open);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && !draftHandled && !!draft.saved?.form && JSON.stringify(draft.saved.form) !== JSON.stringify(BLANK_FORM);

  useEffect(() => {
    if (!open) return;
    setStep(0); setErr(''); setRecipients(null);
    // Audience picking needs id, code and name. `/agencies/picker` is scoped the same way
    // `/agencies` was, so who appears here does not change — it just stops reading 121 columns
    // and a join per agency to populate a list of names.
    api.get<{ items: { id: string; code: string; name?: string }[] }>('/agencies/picker')
      .then((r) => setAgencies(r.data?.items ?? [])).catch(() => setAgencies([]));
  }, [open]);

  const query: AudienceQuery = useMemo(
    () => ({ ...audience, broadcastType: form.type }),
    [audience, form.type],
  );

  // นับผู้รับใหม่ทุกครั้งที่เงื่อนไขเปลี่ยน — ขั้น 1 ต้องเห็นตัวเลขทันทีที่เลือก
  const filterKey = JSON.stringify(audience.audienceFilter ?? {});
  const recount = useCallback(() => {
    let alive = true;
    setCounting(true); setErr('');
    lineContacts.audienceCount(query)
      .then((r) => { if (alive) setCount(r); })
      .catch((e) => { if (alive) { setCount(null); setErr(errMsg(e)); } })
      .finally(() => { if (alive) setCounting(false); });
    return () => { alive = false; };
  }, [query]);

  useEffect(() => {
    if (!open) return;
    return recount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, audience.audienceType, audience.includeUnclassified, filterKey, form.type]);

  const setFilter = (patch: Record<string, unknown>) =>
    setAudience((a) => ({ ...a, audienceFilter: { ...(a.audienceFilter ?? {}), ...patch } }));

  const internalMismatch = INTERNAL_TYPES.includes(form.type) && audience.audienceType !== 'sales';
  const canNext =
    (step === 0 && !!count?.total && !internalMismatch) ||
    (step === 1 && !!form.title.trim() && !!form.content.trim()) ||
    step === 2;

  const submit = async (asDraft: boolean) => {
    if (!asDraft && form.scheduleType === 'scheduled' && !form.scheduledAt) { setErr('Pick the date and time to send this announcement.'); return; }
    setSaving(true); setErr('');
    try {
      const { data: saved } = await api.post<{ id: string }>('/broadcasts', {
        ...form,
        imageUrl: form.imageUrl || undefined,
        // draft = เก็บไว้ก่อน ยังไม่เข้าคิวส่ง
        scheduleType: asDraft ? 'immediate' : form.scheduleType,
        scheduledAt: !asDraft && form.scheduleType === 'scheduled' && form.scheduledAt
          ? fromBusinessInput(form.scheduledAt) : undefined,
        // "the audience below decides" - the sender resolves it with the same code that counted it here
        recipientType: 'audience',
        recipientIds: [],
        audienceType: audience.audienceType,
        audienceFilter: audience.audienceFilter ?? undefined,
        includeUnclassified: !!audience.includeUnclassified,
      });
      draft.clear();
      // to the approver, or to the schedule; without either it waits in the list for Send
      if (!asDraft && (form.approvalRequired || form.scheduleType === 'scheduled')) {
        await api.post(`/broadcasts/${saved.id}/submit`).catch((e) => toast.error(`Saved as a draft. ${errMsg(e)}`));
      }
      onSaved();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={guard(onClose)} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pb: 0 }}>
        New Announcement
        <Stepper activeStep={step} sx={{ mt: 2 }}>
          {STEPS.map((s) => <Step key={s}><StepLabel>{s}</StepLabel></Step>)}
        </Stepper>
      </DialogTitle>

      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) { setForm({ ...BLANK_FORM, ...draft.saved.form }); if (draft.saved.audience) setAudience(draft.saved.audience); } setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}

        {/* ── 1. Audience ── */}
        {step === 0 && (
          <Stack spacing={2}>
            <Grid container spacing={1.5}>
              {PRESETS.map((p) => {
                const active = audience.audienceType === p.key;
                return (
                  <Grid item xs={6} md={2.4} key={p.key}>
                    <Paper variant="outlined"
                      onClick={() => setAudience({ audienceType: p.key, includeUnclassified: audience.includeUnclassified })}
                      sx={{
                        p: 1.5, cursor: 'pointer', height: '100%',
                        borderColor: active ? 'primary.main' : undefined,
                        borderWidth: active ? 2 : 1,
                        bgcolor: active ? 'action.selected' : undefined,
                      }}>
                      <Typography variant="body2" fontWeight={800}>{p.label}</Typography>
                      <Typography variant="caption" color="text.secondary">{p.hint}</Typography>
                    </Paper>
                  </Grid>
                );
              })}
            </Grid>

            {audience.audienceType === 'custom' && (
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>Custom Selection</Typography>
                <Grid container spacing={1.5}>
                  <Grid item xs={12} sm={4}>
                    <TextField select fullWidth size="small" label="Contact Type"
                      value={(audience.audienceFilter?.contactTypes as string[])?.[0] ?? ''}
                      onChange={(e) => setFilter({ contactTypes: e.target.value ? [e.target.value] : [] })}>
                      <MenuItem value="">Any</MenuItem>
                      <MenuItem value="sales">Sales</MenuItem>
                      <MenuItem value="customer">Customer</MenuItem>
                      <MenuItem value="agency">Agency</MenuItem>
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField fullWidth size="small" label="Project Interest"
                      value={(audience.audienceFilter?.projectInterest as string) ?? ''}
                      onChange={(e) => setFilter({ projectInterest: e.target.value })} />
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <TextField fullWidth size="small" label="Language" placeholder="th / en / ru"
                      value={(audience.audienceFilter?.language as string) ?? ''}
                      onChange={(e) => setFilter({ language: e.target.value })} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField select fullWidth size="small" label="Agency"
                      value={(audience.audienceFilter?.agencyId as string) ?? ''}
                      onChange={(e) => setFilter({ agencyId: e.target.value })}>
                      <MenuItem value="">Any agency</MenuItem>
                      {agencies.map((a) => (
                        <MenuItem key={a.id} value={a.id}>{a.name ? `${a.name} · ${a.code}` : a.code}</MenuItem>
                      ))}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField select fullWidth size="small" label="Assigned Seller"
                      value={(audience.audienceFilter?.assignedSellerId as string) ?? ''}
                      onChange={(e) => setFilter({ assignedSellerId: e.target.value })}>
                      <MenuItem value="">Any seller</MenuItem>
                      {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
                    </TextField>
                  </Grid>
                </Grid>
              </Paper>
            )}

            <RecipientSummary count={count} counting={counting}
              onView={() => lineContacts.audiencePreview(query).then(setRecipients).catch((e) => setErr(errMsg(e)))} />

            <FormControlLabel
              control={<Checkbox size="small" checked={!!audience.includeUnclassified}
                onChange={(e) => setAudience((a) => ({ ...a, includeUnclassified: e.target.checked }))} />}
              label={<Typography variant="caption">Include Unclassified contacts (Manager / Admin only)</Typography>} />

            {internalMismatch && (
              <Alert severity="warning">
                A <b>{TYPE_LABEL[form.type] ?? form.type}</b> announcement is internal, so it can only go to Sales.
                Either pick Sales here, or change the type on the next step.
              </Alert>
            )}
          </Stack>
        )}

        {/* ── 2. Message ── */}
        {step === 1 && (
          <Grid container spacing={2}>
            <Grid item xs={12} md={7}>
              <Stack spacing={1.5}>
                <TextField fullWidth size="small" label="Title" required value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
                <Stack direction="row" spacing={1.5}>
                  <TextField select fullWidth size="small" label="Type" value={form.type}
                    onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                    {TYPES.map((t) => <MenuItem key={t} value={t}>{TYPE_LABEL[t]}</MenuItem>)}
                  </TextField>
                  <TextField select fullWidth size="small" label="Priority" value={form.priority}
                    onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}>
                    {PRIORITIES.map((p) => (
                      <MenuItem key={p} value={p}>{PRIORITY_EMOJI[p]} {p[0].toUpperCase() + p.slice(1)}</MenuItem>
                    ))}
                  </TextField>
                </Stack>
                <TextField fullWidth multiline minRows={7} size="small" label="Message" required value={form.content}
                  placeholder="Write your message…"
                  onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))} />
                <TextField fullWidth size="small" label="Image URL (optional)" value={form.imageUrl}
                  onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))} />
              </Stack>
            </Grid>
            <Grid item xs={12} md={5}>
              <LineBubble title={form.title} content={form.content} priority={form.priority} />
            </Grid>
          </Grid>
        )}

        {/* ── 3. Preview ── */}
        {step === 2 && (
          <Grid container spacing={2}>
            <Grid item xs={12} md={5}>
              <LineBubble title={form.title} content={form.content} priority={form.priority} />
            </Grid>
            <Grid item xs={12} md={7}>
              <Stack spacing={1.5}>
                <Paper variant="outlined" sx={{ p: 1.5 }}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>Going to</Typography>
                  <Typography variant="h4" fontWeight={800}>{count?.total ?? 0}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    recipients · audience: {PRESETS.find((p) => p.key === audience.audienceType)?.label}
                  </Typography>
                  <Stack direction="row" spacing={0.5} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                    {Object.entries(count?.byType ?? {}).map(([t, n]) => (
                      <Chip key={t} size="small" label={`${t}: ${n}`} sx={{ textTransform: 'capitalize' }} />
                    ))}
                  </Stack>
                </Paper>
                {count && (
                  <Alert severity="info">
                    Left out: <b>{count.excluded.blocked}</b> blocked · <b>{count.excluded.inactive}</b> inactive
                    {' '}· <b>{count.excluded.unclassified}</b> unclassified.
                    Blocked and inactive contacts can never receive a broadcast.
                  </Alert>
                )}
                <Button size="small" variant="outlined" startIcon={<GroupsIcon />}
                  onClick={() => lineContacts.audiencePreview(query).then(setRecipients).catch((e) => setErr(errMsg(e)))}>
                  View Recipient List
                </Button>
              </Stack>
            </Grid>
          </Grid>
        )}

        {/* ── 4. Send / Schedule ── */}
        {step === 3 && (
          <Stack spacing={2}>
            <TextField select size="small" label="When" value={form.scheduleType} sx={{ maxWidth: 260 }}
              onChange={(e) => setForm((f) => ({ ...f, scheduleType: e.target.value }))}>
              <MenuItem value="immediate">Send it from the list when ready</MenuItem>
              <MenuItem value="scheduled">Schedule for a date and time</MenuItem>
            </TextField>
            {form.scheduleType === 'scheduled' && (
              <TextField size="small" type="datetime-local" label="Send at" required sx={{ maxWidth: 260 }}
                InputLabelProps={{ shrink: true }} value={form.scheduledAt}
                onChange={(e) => setForm((f) => ({ ...f, scheduledAt: e.target.value }))} />
            )}
            <FormControlLabel
              control={<Checkbox size="small" checked={form.approvalRequired}
                onChange={(e) => setForm((f) => ({ ...f, approvalRequired: e.target.checked }))} />}
              label={<Typography variant="body2">Require approval before it goes out</Typography>} />
            <Alert severity="warning">
              This will reach <b>{count?.total ?? 0}</b> people on LINE. {form.scheduleType === 'scheduled'
                ? `It goes out by itself at that time${form.approvalRequired ? ', once it is approved' : ''}.`
                : `Nothing is sent until ${form.approvalRequired ? 'it is approved and ' : ''}somebody presses Send in the list.`}
            </Alert>
          </Stack>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={guard(onClose)} disabled={saving}>Cancel</Button>
        <Box sx={{ flex: 1 }} />
        {step > 0 && <Button onClick={() => setStep((s) => s - 1)} disabled={saving}>Back</Button>}
        {step < 3 && <Button variant="contained" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>Next</Button>}
        {step === 3 && (
          <>
            <Button onClick={() => submit(true)} disabled={saving}>Save as draft</Button>
            <Button variant="contained" onClick={() => submit(false)} disabled={saving}>
              {saving ? <CircularProgress size={18} /> : 'Create announcement'}
            </Button>
          </>
        )}
      </DialogActions>

      <RecipientListDialog result={recipients} onClose={() => setRecipients(null)} />
    </Dialog>
  );
}

function RecipientSummary({ count, counting, onView }: {
  count: Omit<AudienceResult, 'contacts'> | null; counting: boolean; onView: () => void;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
        {counting
          ? <CircularProgress size={22} />
          : <Typography variant="h4" fontWeight={800}>{count?.total ?? 0}</Typography>}
        <Box sx={{ flex: 1, minWidth: 180 }}>
          <Typography variant="body2" fontWeight={600}>
            recipient{(count?.total ?? 0) === 1 ? '' : 's'} match right now
          </Typography>
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
            {Object.entries(count?.byType ?? {}).map(([t, n]) => (
              <Chip key={t} size="small" variant="outlined" label={`${t}: ${n}`}
                sx={{ height: 18, fontSize: 10, textTransform: 'capitalize' }} />
            ))}
          </Stack>
        </Box>
        <Button size="small" variant="outlined" startIcon={<GroupsIcon />} disabled={!count?.total} onClick={onView}>
          View Recipient List
        </Button>
      </Stack>
    </Paper>
  );
}

function RecipientListDialog({ result, onClose }: { result: AudienceResult | null; onClose: () => void }) {
  return (
    <Dialog open={!!result} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Recipients ({result?.total ?? 0})</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={0.5}>
          {(result?.contacts ?? []).slice(0, 300).map((c) => (
            <Stack key={c.id} direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="body2" noWrap>{c.displayName ?? c.lineUserId}</Typography>
              <Stack direction="row" spacing={0.5}>
                {c.matchedRoles.map((r) => (
                  <Chip key={r} size="small" label={r} sx={{ height: 16, fontSize: 9, textTransform: 'capitalize' }} />
                ))}
              </Stack>
            </Stack>
          ))}
          {(result?.contacts.length ?? 0) === 0 && (
            <Typography variant="body2" color="text.secondary">No recipients match.</Typography>
          )}
          {(result?.total ?? 0) > 300 && (
            <Typography variant="caption" color="text.disabled">Showing the first 300.</Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** ตัวอย่างข้อความอย่างที่คนรับเห็นใน LINE */
function LineBubble({ title, content, priority }: { title: string; content: string; priority: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" align="center" display="block" mb={1}>
        LINE OA Preview
      </Typography>
      <Paper sx={{ p: 1.5, borderRadius: 3, bgcolor: '#8CABD8', maxWidth: 320, mx: 'auto' }}>
        <Paper sx={{ p: 1.5, borderRadius: 2, bgcolor: '#fff', color: '#111' }}>
          <Typography variant="body2" fontWeight={800} gutterBottom>
            {PRIORITY_EMOJI[priority] ?? '📢'} {title || 'Message Title'}
          </Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {content || 'Your message will appear here.'}
          </Typography>
        </Paper>
      </Paper>
    </Box>
  );
}
