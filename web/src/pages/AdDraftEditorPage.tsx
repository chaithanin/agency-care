import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useBackTo } from '../hooks/useBackTo';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Divider, FormControlLabel, Grid, IconButton, MenuItem, Paper, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { toast } from '../components/toast';
import Attachments from '../components/Attachments';
import MarketingApprovalPanel, { ChainView, PlanChip } from '../components/MarketingApprovalPanel';
import { formatDateTime } from '../utils/format';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';

/**
 * Marketing Center → one ad draft (2026-11-27, Meta Ads Management Center phase 3).
 *
 * A campaign, one ad set and its ads, as they will be created at Meta in phase 4 — every ad PAUSED.
 * Changing a draft that was sent or approved sends it back to draft: an approval is always of
 * exactly what will be published.
 */
interface Ad {
  name: string; pageId: string; instagramId?: string | null; message: string; headline?: string | null; description?: string | null;
  cta: string; link?: string | null; leadFormId?: string | null; image?: { attachmentId?: string | null; name?: string | null } | null;
  creativeAssetId?: string | null;
}
interface Spec {
  campaign: { name: string; objective: string; specialAdCategories: string[] };
  adset: {
    name: string; dailyBudgetSatang?: number | null; lifetimeBudgetSatang?: number | null; startTime?: string | null; endTime?: string | null;
    countries: string[]; ageMin: number; ageMax: number; genders: number[];
  };
  ads: Ad[];
}
interface Draft extends ChainView {
  id: string; name: string; accountId: string; spec: Spec; version: number; createdBy: string; updatedAt: string;
  metaCampaignId: string | null; problems: string[];
  budgetCheck: { month: string; ceiling: number | null; budgets: { budget: string; period: string; approved: number | null; spent: number | null; left: number | null; fits: boolean | null }[] };
}
interface Writes {
  writesDisabled: boolean; metaStatus: string | null; metaBudget: number | null;
  atMeta: { status: string | null; effectiveStatus: string | null; syncedAt: string } | null;
  rows: { step: string; status: string; metaId: string | null; error: string | null; by: string; at: string }[];
}
interface Options { adAccounts: { id: string; name: string }[]; pages: { id: string; name: string }[]; instagram: { id: string; name: string; parentId: string | null }[] }

const OBJECTIVES = [['OUTCOME_LEADS', 'Leads (instant form on Facebook)'], ['OUTCOME_TRAFFIC', 'Traffic (to a website)'], ['OUTCOME_AWARENESS', 'Awareness'], ['OUTCOME_ENGAGEMENT', 'Engagement']];
const CTAS = ['LEARN_MORE', 'SIGN_UP', 'CONTACT_US', 'GET_QUOTE', 'BOOK_TRAVEL', 'APPLY_NOW', 'SEND_MESSAGE'];
const blankAd = (pageId = ''): Ad => ({ name: '', pageId, message: '', cta: 'LEARN_MORE', link: '', leadFormId: '', image: null });
const blank = (): Spec => ({
  campaign: { name: '', objective: 'OUTCOME_LEADS', specialAdCategories: [] },
  adset: { name: '', dailyBudgetSatang: null, lifetimeBudgetSatang: null, startTime: null, endTime: null, countries: ['TH'], ageMin: 25, ageMax: 65, genders: [] },
  ads: [blankAd()],
});
const baht = (v: number | null | undefined) => (v == null ? '—' : `฿${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
const localInput = (iso?: string | null) => (iso ? new Date(new Date(iso).getTime() + 7 * 3_600_000).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(`${v}:00+07:00`).toISOString() : null);

export default function AdDraftEditorPage() {
  const { id = 'new' } = useParams();
  const nav = useNavigate();
  const backToDrafts = useBackTo('/marketing/drafts');
  const isNew = id === 'new';
  const [draft, setDraft] = useState<Draft | null>(null);
  const [spec, setSpec] = useState<Spec>(blank());
  const [accountId, setAccountId] = useState('');
  const [opts, setOpts] = useState<Options | null>(null);
  const [forms, setForms] = useState<Record<string, { id: string; name: string; status: string }[] | string>>({});
  const [files, setFiles] = useState<{ id: string; name: string; contentType?: string | null }[]>([]);
  // phase 5: creatives from the library, with their image files
  const [library, setLibrary] = useState<{ id: string; name: string; headline: string | null; body: string | null; description: string | null; images: { id: string; name: string }[] }[]>([]);
  useEffect(() => {
    api.get<{ creatives: typeof library }>('/marketing-center/creatives/picker').then((r) => setLibrary(r.data.creatives)).catch(() => setLibrary([]));
  }, []);
  const [budgetText, setBudgetText] = useState('');
  const [budgetKind, setBudgetKind] = useState<'daily' | 'lifetime'>('daily');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { user } = useAuth();
  const publisher = can(user, ['manager', 'super_admin']);
  const [writes, setWrites] = useState<Writes | null>(null);
  const [newBudget, setNewBudget] = useState('');

  const load = useCallback(() => {
    if (isNew) return;
    setError('');
    api.get<Draft>(`/marketing-center/drafts/${id}`).then((r) => {
      setDraft(r.data); setSpec(r.data.spec); setAccountId(r.data.accountId); setDirty(false);
      const d = r.data.spec.adset;
      setBudgetKind(d.lifetimeBudgetSatang ? 'lifetime' : 'daily');
      const s = d.lifetimeBudgetSatang ?? d.dailyBudgetSatang;
      setBudgetText(s ? String(s / 100) : '');
    }).catch((e) => setError(errMsg(e)));
  }, [id, isNew]);
  const loadFiles = useCallback(() => {
    if (isNew) return;
    api.get<{ id: string; name: string; contentType?: string | null }[]>(`/attachments/ad_draft/${id}`).then((r) => setFiles(r.data ?? [])).catch(() => setFiles([]));
  }, [id, isNew]);
  const loadWrites = useCallback(() => {
    if (isNew) return;
    api.get<Writes>(`/marketing-center/drafts/${id}/writes`).then((r) => setWrites(r.data)).catch(() => setWrites(null));
  }, [id, isNew]);
  useEffect(load, [load]);
  useEffect(loadFiles, [loadFiles]);
  useEffect(() => { if (draft && ['approved', 'published'].includes(draft.state)) loadWrites(); }, [draft, loadWrites]);
  useEffect(() => {
    api.get<Options>('/marketing-center/drafts/options').then((r) => {
      setOpts(r.data);
      if (isNew && r.data.adAccounts.length === 1) setAccountId(r.data.adAccounts[0].id);
    }).catch(() => setOpts({ adAccounts: [], pages: [], instagram: [] }));
  }, [isNew]);

  const editable = isNew || (!!draft && !['published', 'archived'].includes(draft.state));
  const isLeads = spec.campaign.objective === 'OUTCOME_LEADS';
  const pagesUsed = useMemo(() => [...new Set(spec.ads.map((a) => a.pageId).filter(Boolean))], [spec.ads]);
  useEffect(() => {
    if (!isLeads) return;
    for (const p of pagesUsed) {
      if (forms[p]) continue;
      setForms((f) => ({ ...f, [p]: [] }));
      api.get<{ forms: { id: string; name: string; status: string }[]; error?: string }>(`/marketing-center/drafts/forms/${p}`)
        .then((r) => setForms((f) => ({ ...f, [p]: r.data.error ?? r.data.forms })))
        .catch((e) => setForms((f) => ({ ...f, [p]: errMsg(e) })));
    }
  }, [isLeads, pagesUsed, forms]);

  const change = (fn: (s: Spec) => Spec) => { setSpec((s) => fn(structuredClone(s))); setDirty(true); };
  const setAd = (i: number, patch: Partial<Ad>) => change((s) => { s.ads[i] = { ...s.ads[i], ...patch }; return s; });

  const payload = () => {
    const satang = Math.round(Number(budgetText.replace(/,/g, '')) * 100) || null;
    const s = structuredClone(spec);
    s.adset.dailyBudgetSatang = budgetKind === 'daily' ? satang : null;
    s.adset.lifetimeBudgetSatang = budgetKind === 'lifetime' ? satang : null;
    return { accountId, spec: s };
  };

  const save = async () => {
    setBusy(true);
    try {
      if (isNew) {
        const r = await api.post<{ id: string }>('/marketing-center/drafts', payload());
        toast.success('Draft saved. Add the images, then send it for approval.');
        nav(`/marketing/drafts/${r.data.id}`, { replace: true });
      } else {
        await api.patch(`/marketing-center/drafts/${id}`, payload());
        toast.success(draft && draft.state !== 'draft' ? 'Saved — it is a draft again and needs both approvals' : 'Saved');
        load();
      }
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const post = async (path: string, done: string, body?: unknown) => {
    setBusy(true);
    try { await api.post(`/marketing-center/drafts/${id}/${path}`, body); toast.success(done); load(); loadWrites(); }
    catch (e) { toast.error(errMsg(e)); loadWrites(); } finally { setBusy(false); }
  };

  if (error) return <LoadError what="the draft" error={error} onRetry={load} />;
  if (!isNew && !draft) return <CircularProgress size={24} />;
  if (opts && !opts.adAccounts.length) {
    return <Alert severity="info">No ad account is enabled yet. An administrator connects Meta and enables one on Settings → Meta.</Alert>;
  }

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} mb={2}>
        <Box>
          <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
            <Typography variant="h5" fontWeight={700}>{isNew ? 'New ad draft' : draft!.name}</Typography>
            {draft && <PlanChip state={draft.state} step={draft.waitingStep} />}
          </Stack>
          {draft && <Typography variant="caption" color="text.secondary">v{draft.version} · by {draft.createdBy} · changed {formatDateTime(draft.updatedAt)}</Typography>}
        </Box>
        <Stack direction="row" gap={1}>
          <Button onClick={backToDrafts}>All drafts</Button>
          {editable && <Button variant="contained" disabled={busy || (!dirty && !isNew) || !accountId} onClick={save}>Save</Button>}
          {draft && (draft.state === 'draft' || draft.state === 'rejected') && (
            <Button variant="contained" color="success" disabled={busy || dirty || !!draft.problems.length} onClick={() => post('submit', 'Sent for approval')}>Send for approval</Button>
          )}
        </Stack>
      </Stack>

      {draft && ['pending', 'approved'].includes(draft.state) && editable && (
        <Alert severity="warning" sx={{ mb: 2 }}>Saving a change takes this back to draft. It then needs step 1 and step 2 again.</Alert>
      )}
      {draft?.state === 'approved' && <Alert severity="success" sx={{ mb: 2 }}>Approved. A manager publishes it to Meta; everything is created paused, and turning it on is a separate step.</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} md={8} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1.5}>Campaign</Typography>
            <Stack gap={2}>
              <TextField size="small" select label="Ad account" value={accountId} disabled={!editable} onChange={(e) => { setAccountId(e.target.value); setDirty(true); }}>
                {(opts?.adAccounts ?? []).map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Campaign name" value={spec.campaign.name} disabled={!editable} onChange={(e) => change((s) => { s.campaign.name = e.target.value; return s; })} />
              <TextField size="small" select label="Objective" value={spec.campaign.objective} disabled={!editable} onChange={(e) => change((s) => { s.campaign.objective = e.target.value; return s; })}>
                {OBJECTIVES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </TextField>
              <FormControlLabel
                control={<Checkbox checked={spec.campaign.specialAdCategories.includes('HOUSING')} disabled={!editable}
                  onChange={(e) => change((s) => { s.campaign.specialAdCategories = e.target.checked ? ['HOUSING'] : []; return s; })} />}
                label="Housing special ad category (needed when the ads reach the US or Canada; it limits targeting)"
              />
            </Stack>
          </Paper>

          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1.5}>Ad set — who sees it, and the budget</Typography>
            <Stack gap={2}>
              <TextField size="small" label="Ad set name" value={spec.adset.name} disabled={!editable} onChange={(e) => change((s) => { s.adset.name = e.target.value; return s; })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
                <ToggleButtonGroup size="small" exclusive value={budgetKind} disabled={!editable} onChange={(_, v) => { if (v) { setBudgetKind(v); setDirty(true); } }}>
                  <ToggleButton value="daily">Per day</ToggleButton>
                  <ToggleButton value="lifetime">For the whole run</ToggleButton>
                </ToggleButtonGroup>
                <TextField size="small" label="Budget (THB)" value={budgetText} disabled={!editable} onChange={(e) => { setBudgetText(e.target.value); setDirty(true); }} inputProps={{ inputMode: 'decimal' }} />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField size="small" type="datetime-local" label="Start (Bangkok)" InputLabelProps={{ shrink: true }} value={localInput(spec.adset.startTime)} disabled={!editable}
                  onChange={(e) => change((s) => { s.adset.startTime = fromLocal(e.target.value); return s; })} />
                <TextField size="small" type="datetime-local" label="End (Bangkok)" InputLabelProps={{ shrink: true }} value={localInput(spec.adset.endTime)} disabled={!editable}
                  onChange={(e) => change((s) => { s.adset.endTime = fromLocal(e.target.value); return s; })} />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField size="small" label="Countries (2-letter codes)" value={spec.adset.countries.join(', ')} disabled={!editable}
                  onChange={(e) => change((s) => { s.adset.countries = e.target.value.split(/[ ,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean); return s; })} />
                <TextField size="small" type="number" label="Age from" value={spec.adset.ageMin} disabled={!editable} sx={{ width: 110 }}
                  onChange={(e) => change((s) => { s.adset.ageMin = Number(e.target.value); return s; })} inputProps={{ min: 18, max: 65 }} />
                <TextField size="small" type="number" label="Age to" value={spec.adset.ageMax} disabled={!editable} sx={{ width: 110 }}
                  onChange={(e) => change((s) => { s.adset.ageMax = Number(e.target.value); return s; })} inputProps={{ min: 18, max: 65 }} />
                <TextField size="small" select label="Gender" value={spec.adset.genders.length === 1 ? String(spec.adset.genders[0]) : 'all'} disabled={!editable} sx={{ width: 130 }}
                  onChange={(e) => change((s) => { s.adset.genders = e.target.value === 'all' ? [] : [Number(e.target.value)]; return s; })}>
                  <MenuItem value="all">All</MenuItem>
                  <MenuItem value="1">Men</MenuItem>
                  <MenuItem value="2">Women</MenuItem>
                </TextField>
              </Stack>
            </Stack>
          </Paper>

          {spec.ads.map((ad, i) => {
            const f = forms[ad.pageId];
            return (
              <Paper key={i} variant="outlined" sx={{ p: 2, mb: 2 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
                  <Typography variant="subtitle1" fontWeight={700}>Ad {i + 1}</Typography>
                  {editable && spec.ads.length > 1 && (
                    <IconButton size="small" aria-label={`Remove ad ${i + 1}`} onClick={() => change((s) => { s.ads.splice(i, 1); return s; })}><DeleteOutlineRoundedIcon /></IconButton>
                  )}
                </Stack>
                <Stack gap={2}>
                  {!!library.length && (
                    <TextField size="small" select label="From the creative library (optional)" value={ad.creativeAssetId ?? ''} disabled={!editable}
                      onChange={(e) => {
                        const c = library.find((x) => x.id === e.target.value);
                        if (!c) { setAd(i, { creativeAssetId: null }); return; }
                        const img = c.images[0];
                        setAd(i, {
                          creativeAssetId: c.id, name: ad.name || c.name, message: c.body ?? ad.message, headline: c.headline ?? ad.headline, description: c.description ?? ad.description,
                          image: img ? { attachmentId: img.id, name: img.name } : ad.image,
                        });
                      }}
                      helperText="Fills the text and image from the library; you can still change them here.">
                      <MenuItem value="">None</MenuItem>
                      {library.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
                    </TextField>
                  )}
                  <TextField size="small" label="Ad name" value={ad.name} disabled={!editable} onChange={(e) => setAd(i, { name: e.target.value })} />
                  <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                    <TextField size="small" select fullWidth label="Facebook Page" value={ad.pageId} disabled={!editable} onChange={(e) => setAd(i, { pageId: e.target.value, instagramId: null, leadFormId: '' })}
                      helperText={opts && !opts.pages.length ? 'No Page is enabled on Settings → Meta' : undefined}>
                      {(opts?.pages ?? []).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                    </TextField>
                    <TextField size="small" select fullWidth label="Instagram (optional)" value={ad.instagramId ?? ''} disabled={!editable} onChange={(e) => setAd(i, { instagramId: e.target.value || null })}>
                      <MenuItem value="">None</MenuItem>
                      {(opts?.instagram ?? []).filter((g) => !g.parentId || g.parentId === ad.pageId).map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
                    </TextField>
                  </Stack>
                  <TextField size="small" label="Primary text" value={ad.message} disabled={!editable} multiline minRows={3} onChange={(e) => setAd(i, { message: e.target.value })} inputProps={{ maxLength: 5000 }} />
                  <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                    <TextField size="small" fullWidth label="Headline" value={ad.headline ?? ''} disabled={!editable} onChange={(e) => setAd(i, { headline: e.target.value })} inputProps={{ maxLength: 255 }} />
                    <TextField size="small" fullWidth label="Description" value={ad.description ?? ''} disabled={!editable} onChange={(e) => setAd(i, { description: e.target.value })} inputProps={{ maxLength: 255 }} />
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                    <TextField size="small" select label="Button" value={ad.cta} disabled={!editable} sx={{ minWidth: 170 }} onChange={(e) => setAd(i, { cta: e.target.value })}>
                      {CTAS.map((c) => <MenuItem key={c} value={c}>{c.replace(/_/g, ' ').toLowerCase()}</MenuItem>)}
                    </TextField>
                    {isLeads ? (
                      <TextField size="small" select fullWidth label="Instant form" value={ad.leadFormId ?? ''} disabled={!editable || !ad.pageId} onChange={(e) => setAd(i, { leadFormId: e.target.value })}
                        helperText={typeof f === 'string' ? `Forms not read: ${f}` : !ad.pageId ? 'Choose the Page first' : Array.isArray(f) && !f.length ? 'This Page has no instant form yet' : undefined}>
                        {(Array.isArray(f) ? f : []).map((x) => <MenuItem key={x.id} value={x.id}>{x.name}{x.status && x.status !== 'ACTIVE' ? ` (${x.status.toLowerCase()})` : ''}</MenuItem>)}
                      </TextField>
                    ) : (
                      <TextField size="small" fullWidth label="Link (https://…)" value={ad.link ?? ''} disabled={!editable} onChange={(e) => setAd(i, { link: e.target.value })} />
                    )}
                  </Stack>
                  <TextField size="small" select label="Image" value={ad.image?.attachmentId ?? ''} disabled={!editable || (isNew && !ad.creativeAssetId)}
                    onChange={(e) => { const file = [...files, ...(library.find((c) => c.id === ad.creativeAssetId)?.images ?? [])].find((x) => x.id === e.target.value); setAd(i, { image: file ? { attachmentId: file.id, name: file.name } : null }); }}
                    helperText={isNew ? 'Save the draft first, then add images below' : !files.length ? 'Add an image under Images, then choose it here' : undefined}>
                    <MenuItem value="">None</MenuItem>
                    {files.filter((x) => !x.contentType || x.contentType.startsWith('image/')).map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
                    {(library.find((c) => c.id === ad.creativeAssetId)?.images ?? []).map((x) => <MenuItem key={x.id} value={x.id}>{x.name} (library)</MenuItem>)}
                  </TextField>
                </Stack>
              </Paper>
            );
          })}
          {editable && spec.ads.length < 20 && (
            <Button onClick={() => change((s) => { s.ads.push(blankAd(s.ads[s.ads.length - 1]?.pageId)); return s; })}>Add another ad</Button>
          )}
        </Grid>

        <Grid item xs={12} md={4} sx={{ minWidth: 0 }}>
          {draft && !!draft.problems.length && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              <Typography variant="body2" fontWeight={600}>Before it can be sent{dirty ? ' (as last saved)' : ''}:</Typography>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{draft.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </Alert>
          )}
          {draft && (
            <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} mb={1}>Budget check · {draft.budgetCheck.month}</Typography>
              <Typography variant="body2" mb={1}>This draft can spend up to {baht(draft.budgetCheck.ceiling)} in the month.</Typography>
              {!draft.budgetCheck.budgets.length && <Typography variant="body2" color="text.secondary">No budget is set for this ad account or for all accounts in {draft.budgetCheck.month}.</Typography>}
              {draft.budgetCheck.budgets.map((b) => (
                <Alert key={b.budget} severity={b.fits == null ? 'info' : b.fits ? 'success' : 'error'} sx={{ mb: 1 }}>
                  {b.budget}: {b.approved == null ? 'not approved yet' : `${baht(b.left)} left of ${baht(b.approved)} (spent ${baht(b.spent)})`}
                  {b.fits === false ? ' — this draft does not fit.' : ''}
                </Alert>
              ))}
            </Paper>
          )}
          {draft && ['approved', 'published'].includes(draft.state) && (
            <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} mb={1}>At Meta</Typography>
              {writes?.writesDisabled && <Alert severity="warning" sx={{ mb: 1 }}>Writing to Meta is switched off on the server.</Alert>}
              {draft.state === 'approved' && (
                publisher
                  ? <Button variant="contained" fullWidth disabled={busy || dirty || writes?.writesDisabled} onClick={() => post('publish', 'Published to Meta — paused')}>Publish to Meta (paused)</Button>
                  : <Typography variant="body2" color="text.secondary">A manager publishes it.</Typography>
              )}
              {draft.state === 'published' && writes && (
                <Stack gap={1}>
                  <Typography variant="body2">
                    Set here: <b>{writes.metaStatus === 'ACTIVE' ? 'On' : 'Paused'}</b>
                    {writes.atMeta ? ` · Meta says ${(writes.atMeta.effectiveStatus ?? writes.atMeta.status ?? '').toLowerCase().replace(/_/g, ' ')} (synced ${formatDateTime(writes.atMeta.syncedAt)})` : ' · not in the ads sync yet'}
                  </Typography>
                  <Typography variant="body2">Ad set budget at Meta: {baht(writes.metaBudget)}{draft.spec.adset.dailyBudgetSatang ? ' a day' : ' in total'}</Typography>
                  {publisher && (
                    <>
                      <Stack direction="row" gap={1}>
                        {writes.metaStatus === 'ACTIVE'
                          ? <Button variant="outlined" color="warning" disabled={busy} onClick={() => post('pause', 'Paused')}>Pause</Button>
                          : <Button variant="contained" color="success" disabled={busy || writes.writesDisabled} onClick={() => post('activate', 'Turned on')}>Turn on</Button>}
                      </Stack>
                      <Stack direction="row" gap={1} alignItems="center">
                        <TextField size="small" label="New budget (THB)" value={newBudget} onChange={(e) => setNewBudget(e.target.value)} inputProps={{ inputMode: 'decimal' }} />
                        <Button disabled={busy || !newBudget.trim() || writes.writesDisabled} onClick={() => post('budget', 'Budget changed', { amount: newBudget }).then(() => setNewBudget(''))}>Change</Button>
                      </Stack>
                      <Typography variant="caption" color="text.secondary">Turning on needs room in an approved budget for the month. The budget can go down any time, and up only to the approved {baht((draft.spec.adset.dailyBudgetSatang ?? draft.spec.adset.lifetimeBudgetSatang ?? 0) / 100)}.</Typography>
                    </>
                  )}
                </Stack>
              )}
              {!!writes?.rows.length && (
                <Box mt={1.5}>
                  <Typography variant="caption" fontWeight={700} display="block" mb={0.5}>Sent to Meta</Typography>
                  {writes.rows.slice(0, 12).map((w, i) => (
                    <Typography key={i} variant="caption" display="block" color={w.status === 'failed' ? 'error' : 'text.secondary'}>
                      {formatDateTime(w.at)} · {w.step} · {w.status}{w.metaId && w.metaId !== 'ok' ? ` · ${w.metaId}` : ''} · {w.by}{w.error ? ` — ${w.error}` : ''}
                    </Typography>
                  ))}
                </Box>
              )}
            </Paper>
          )}
          {draft && (
            <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
              <MarketingApprovalPanel kind="drafts" id={draft.id} chain={draft} onDone={load} />
            </Paper>
          )}
          {draft && (
            <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
              <Attachments entity="ad_draft" id={draft.id} label="Images" readOnly={!editable} onChanged={loadFiles} />
            </Paper>
          )}
          {draft && editable && (
            <>
              <Divider sx={{ my: 1 }} />
              <Button color="inherit" size="small" disabled={busy} onClick={() => post('archive', 'Archived')}>Archive this draft</Button>
            </>
          )}
        </Grid>
      </Grid>
    </Box>
  );
}
