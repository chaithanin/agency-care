import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, Divider, FormControlLabel, Grid, IconButton, MenuItem, Paper, Radio,
  RadioGroup, Stack, Switch, TextField, Tooltip, Typography,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import SaveIcon from '@mui/icons-material/Save';
import SendIcon from '@mui/icons-material/Send';
import DescriptionIcon from '@mui/icons-material/Description';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { api, errMsg } from '../api/client';
import Attachments from '../components/Attachments';
import PendingAttachments, { uploadPending } from '../components/PendingAttachments';
import { attachFilesToMany, copyTemplateFiles } from '../api/planSpread';
import { useAuth } from '../auth/AuthContext';
import { effectiveRole } from '../auth/roleAccess';
import { isApprover } from '../utils/promotionDoc';
import { AUDIENCE_NOTE, AUDIENCE_OPTIONS, type FormAudience, audienceBody, isGroupAudience } from '../utils/promotionAudience';
import { toast } from '../components/toast';
import PromotionLetter from '../components/promotion/PromotionLetter';
import {
  type AgencyPromotion, type DocumentBranding, type PromotionOffer,
  OFFER_UNITS, TYPE_LABEL,
} from '../utils/promotionDoc';
import { formatDate } from '../utils/format';
import { confirmAction } from '../components/confirm';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { useDraft } from '../hooks/useDraft';
import { useBackTo } from '../hooks/useBackTo';
import { businessToday } from '../utils/today';

const LONG_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };

interface AgencyOption {
  id: string; code?: string; name: string;
  ownerName?: string | null; managerName?: string | null; phone?: string | null; email?: string | null;
}
interface ProjectOption { id: string; name: string; nameTh?: string | null }
interface TemplateOption {
  id: string; name: string; title: string; subtitle?: string | null;
  promotionType: string; offers: PromotionOffer[]; projectIds: string[]; terms?: string | null;
}

const EMPTY_OFFER: PromotionOffer = { offerType: 'cash_bonus', offerValue: undefined, offerUnit: 'THB', currency: 'THB', description: '' };
const OTHER_PROJECTS_LABEL = 'Other Completed Projects of Global Top Group';

interface FormState {
  agencyId: string;
  title: string;
  subtitle: string;
  promotionType: string;
  customType: string;
  /** A6 — best-of is the rule; this is the per-promotion exception that lets it add on top. */
  stackable: boolean;
  startDate: string;
  endDate: string;
  offers: PromotionOffer[];
  projects: { projectId: string | null; projectName: string }[];
  termsMode: 'standard' | 'custom';
  terms: string;
  internalNote: string;
  careNote: string;
  approvalNote: string;
  contactPerson: string;
  contactPhone: string;
  contactEmail: string;
  agencySignerName: string;
  offeredByName: string;
}

const blankForm = (): FormState => ({
  agencyId: '', title: '', subtitle: 'SPECIAL PROMOTION OFFER', promotionType: 'cash_bonus',
  customType: '', stackable: false, startDate: '', endDate: '',
  offers: [{ ...EMPTY_OFFER }], projects: [],
  termsMode: 'standard', terms: '',
  internalNote: '', careNote: '', approvalNote: '',
  contactPerson: '', contactPhone: '', contactEmail: '',
  agencySignerName: '', offeredByName: '',
});

export default function AgencyPromotionFormPage() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const backToPromotions = useBackTo('/agency-care/promotions');
  const [qs] = useSearchParams();

  const [form, setForm] = useState<FormState>(blankForm());
  const [existing, setExisting] = useState<AgencyPromotion | null>(null);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [branding, setBranding] = useState<DocumentBranding | null>(null);
  const [defaultTerms, setDefaultTerms] = useState('');
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  // Files picked on a NEW promotion, sent once it is saved (owner, 2026-12-15: "cannot attach file").
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState(false);
  /**
   * FR15 - issue this promotion to one agency, several, or every active one.
   *
   * Only in create mode. Editing is always one existing record, and an audience on an edit screen
   * would read as "change who this went to", which is not a thing that can happen: each agency has
   * its own promotion with its own number.
   *
   * `all` is sent as the WORD 'all' with no ids. The server resolves it from the master list, which
   * is the point - this page's own agency list comes from a `take: 50` endpoint, so a list built
   * here would silently mean "the first fifty". `online` and `freelance` (owner, 2026-12-15) are
   * words the same way (utils/promotionAudience.ts).
   */
  const [audience, setAudience] = useState<FormAudience>('one');
  const [bulkPicked, setBulkPicked] = useState<AgencyOption[]>([]);
  const [plan, setPlan] = useState<{ count: number; summary: string; overCap: boolean; cap: number; sample: { id: string; code: string; name: string }[] } | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planErr, setPlanErr] = useState('');
  const isBulk = !isEdit && audience !== 'one';
  /**
   * The template this promotion was filled from, and whether its files go with it (owner,
   * 2026-12-15: "Promotion template. Attach files"). The files are management's to read, as on the
   * template itself, so the choice is only offered to those who can.
   */
  const { user } = useAuth();
  const seesTemplateFiles = isApprover(effectiveRole(user));
  const [fromTemplate, setFromTemplate] = useState<TemplateOption | null>(null);
  const [withTemplateFiles, setWithTemplateFiles] = useState(true);
  const templateApplied = useRef(false);
  const [reloadKey, setReloadKey] = useState(0);
  const dirty = useRef(false);
  // Auto-saved draft for a NEW promotion only (UX-017). Editing an existing one is never drafted.
  const draft = useDraft<FormState>(isEdit ? null : 'agency-promotion-new', form, !isEdit);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !isEdit && !draftHandled && !!draft.saved && JSON.stringify(draft.saved) !== JSON.stringify(blankForm());

  const patch = useCallback((p: Partial<FormState>) => {
    dirty.current = true;
    setForm((f) => ({ ...f, ...p }));
  }, []);

  // เตือนก่อนปิดหน้าถ้ายังไม่ได้บันทึก
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  useEffect(() => {
    api.get('/agency-promotions/meta/agencies').then((r) => setAgencies(r.data)).catch(() => {});
    api.get('/agency-promotions/meta/projects').then((r) => setProjects(r.data)).catch(() => {})
      .finally(() => setProjectsLoaded(true));
    api.get('/agency-promotions/templates').then((r) => setTemplates(r.data)).catch(() => {});
    api.get('/agency-promotions/meta/branding').then((r) => setBranding(r.data)).catch(() => {});
    api.get('/agency-promotions/meta/default-terms')
      .then((r) => setDefaultTerms(r.data.body ?? ''))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isEdit) {
      const preAgency = qs.get('agencyId');
      if (preAgency) setForm((f) => ({ ...f, agencyId: preAgency }));
      return;
    }
    setLoading(true);
    api.get(`/agency-promotions/${id}`)
      .then((r) => {
        const p: AgencyPromotion = r.data;
        setExisting(p);
        setForm({
          agencyId: p.agencyId,
          title: p.title,
          subtitle: p.subtitle ?? '',
          promotionType: p.promotionType,
          customType: p.customType ?? '',
          stackable: p.stackable === true,
          startDate: p.startDate.slice(0, 10),
          endDate: p.endDate.slice(0, 10),
          offers: p.offers.map((o) => ({ ...o, offerValue: o.offerValue ?? undefined, description: o.description ?? '' })),
          projects: p.projects.map((x) => ({ projectId: x.projectId ?? null, projectName: x.projectName })),
          termsMode: (p.termsMode as 'standard' | 'custom') ?? 'standard',
          terms: p.terms ?? '',
          internalNote: p.internalNote ?? '',
          careNote: p.careNote ?? '',
          approvalNote: p.approvalNote ?? '',
          contactPerson: p.contactPerson ?? '',
          contactPhone: p.contactPhone ?? '',
          contactEmail: p.contactEmail ?? '',
          agencySignerName: p.agencySignerName ?? '',
          offeredByName: p.offeredByName ?? '',
        });
        dirty.current = false;
        setLoadErr(null);
      })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [id, isEdit, qs, reloadKey]);

  // เงื่อนไขมาตรฐาน: เติมให้อัตโนมัติเมื่อยังว่าง
  useEffect(() => {
    if (!isEdit && form.termsMode === 'standard' && !form.terms && defaultTerms) {
      setForm((f) => ({ ...f, terms: defaultTerms }));
    }
  }, [defaultTerms, form.termsMode, form.terms, isEdit]);

  const agency = useMemo(() => agencies.find((a) => a.id === form.agencyId) ?? null, [agencies, form.agencyId]);

  const applyAgency = (a: AgencyOption | null) => {
    patch({
      agencyId: a?.id ?? '',
      contactPerson: a?.ownerName ?? a?.managerName ?? '',
      contactPhone: a?.phone ?? '',
      contactEmail: a?.email ?? '',
    });
  };

  const applyTemplate = (t: TemplateOption | null) => {
    setFromTemplate(t);
    if (!t) return;
    const picked = projects.filter((p) => t.projectIds.includes(p.id));
    patch({
      title: t.title,
      subtitle: t.subtitle ?? 'SPECIAL PROMOTION OFFER',
      promotionType: t.promotionType,
      offers: (t.offers ?? []).length ? t.offers.map((o) => ({ ...o })) : [{ ...EMPTY_OFFER }],
      projects: picked.map((p) => ({ projectId: p.id, projectName: p.name })),
      termsMode: t.terms ? 'custom' : 'standard',
      terms: t.terms ?? defaultTerms,
    });
  };

  // "Create promotion from this template" on the templates page lands here with ?templateId= -
  // applied once, after the projects are in so the template's projects can be matched.
  useEffect(() => {
    const tid = qs.get('templateId');
    if (isEdit || !tid || templateApplied.current || !projectsLoaded) return;
    const t = templates.find((x) => x.id === tid);
    if (!t) return;
    templateApplied.current = true;
    applyTemplate(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, qs, templates, projectsLoaded]);

  // ── ตัวจัดการรายการข้อเสนอ ───────────────────────────────────────────
  const setOffer = (i: number, p: Partial<PromotionOffer>) => {
    const next = form.offers.map((o, idx) => (idx === i ? { ...o, ...p } : o));
    patch({ offers: next });
  };
  const moveOffer = (i: number, dir: -1 | 1) => {
    const next = [...form.offers];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    patch({ offers: next });
  };

  const dateError = form.startDate && form.endDate && form.endDate < form.startDate
    ? 'End Date cannot be before Start Date' : '';

  const computedStatus = useMemo(() => {
    if (!form.startDate || !form.endDate) return '—';
    const today = businessToday();
    if (today < form.startDate) return 'Upcoming';
    if (today > form.endDate) return 'Expired';
    return 'Active';
  }, [form.startDate, form.endDate]);

  const validate = (): string => {
    if (!isBulk && !form.agencyId) return 'Select the agency this promotion is for';
    if (audience === 'selected' && !bulkPicked.length) return 'Pick at least one agency, or choose every active agency';
    if (form.title.trim().length < 2) return 'Enter the promotion title (at least 2 characters)';
    if (!form.offers.length) return 'Add at least one offer';
    if (!form.projects.length) return 'Select at least one applicable project';
    if (!form.startDate) return 'Enter the start date';
    if (!form.endDate) return 'Enter the end date';
    if (dateError) return dateError;
    if (form.promotionType === 'custom' && !form.customType.trim()) return 'Enter a name for the custom promotion type';
    for (const o of form.offers) {
      if (o.offerUnit !== 'text' && (o.offerValue == null || Number.isNaN(Number(o.offerValue))) && !o.description?.trim()) {
        return 'Every offer needs a value, or a description when the unit is text';
      }
      if (o.offerValue != null && Number(o.offerValue) < 0) return 'Offer value cannot be negative';
      if (o.offerUnit === '%' && o.offerValue != null && Number(o.offerValue) > 100) return 'A percentage offer must be between 0 and 100';
    }
    return '';
  };

  const payload = () => ({
    ...form,
    customType: form.customType || undefined,
    offers: form.offers.map((o) => ({
      offerType: o.offerType,
      offerValue: o.offerValue == null || o.offerValue === ('' as unknown) ? undefined : Number(o.offerValue),
      offerUnit: o.offerUnit ?? 'THB',
      currency: o.currency ?? 'THB',
      description: o.description || undefined,
    })),
    projects: form.projects.map((p) => ({ projectId: p.projectId, projectName: p.projectName })),
    contactEmail: form.contactEmail || undefined,
  });

  /**
   * FR15 - "Selected audience is previewed". Asks the server what Save would do.
   *
   * The same endpoint the create resolves from, so the number read here is the number issued. It
   * clears on every change to the audience, because a stale count is worse than none: it is the
   * number somebody trusts instead of checking.
   */
  const runPreview = async () => {
    if (audience === 'one') return;
    setPlanning(true); setPlanErr(''); setPlan(null);
    try {
      const { data } = await api.post('/agency-promotions/audience/preview', audienceBody(audience, bulkPicked));
      setPlan(data);
    } catch (e) {
      setPlanErr(errMsg(e));
    } finally {
      setPlanning(false);
    }
  };
  useEffect(() => { setPlan(null); setPlanErr(''); }, [audience, bulkPicked]);

  /**
   * The template's files onto the promotion(s) just made, if the person kept that choice. Read from
   * the template now, not when it was picked, so a file added to it meanwhile goes too. Never fatal:
   * the promotions are saved, and a file that did not make it is named.
   */
  const sendTemplateFiles = async (ids: string[]) => {
    if (!fromTemplate || !withTemplateFiles || !seesTemplateFiles || !ids.length) return;
    try {
      const { data: files } = await api.get<{ id: string; name: string }[]>(`/attachments/promotion_template/${fromTemplate.id}`);
      if (!files?.length) return;
      const res = await copyTemplateFiles((url, b) => api.post(url, b), files, ids);
      if (res.sent) toast.success(`${res.sent} template ${res.sent === 1 ? 'file' : 'files'} attached`);
      if (res.failed.length) toast.error(`Template files not attached: ${res.failed.join(', ')}. Attach again from the promotion.`);
    } catch (e) {
      toast.error(`Template files not attached (${errMsg(e)}). Attach again from the promotion.`);
    }
  };

  const save = async (submitForApproval: boolean) => {
    const problem = validate();
    setTouched(true);
    if (problem) { setErr(problem); return; }
    setSaving(true);
    setErr('');
    try {
      const body = { ...payload(), submitForApproval, ...(fromTemplate ? { templateId: fromTemplate.id } : {}) };
      if (isBulk) {
        // The audience goes as a word plus, for a selection, the ids. `agencyId` is dropped: a bulk
        // request has no single agency and sending a dummy one would be a lie the server believes.
        const { agencyId: _unused, ...rest } = body as Record<string, unknown>;
        const { data } = await api.post('/agency-promotions/bulk', {
          ...rest,
          ...audienceBody(audience, bulkPicked),
        });
        dirty.current = false;
        draft.clear();
        // The promotions exist now: the files go on every one of them, uploaded once and copied.
        // A file that does not make it is named and never undoes the issue.
        const ids = ((data.promotions ?? []) as { id: string }[]).map((p) => p.id);
        if (pendingFiles.length && ids.length) {
          const files = await attachFilesToMany((url, b) => api.post(url, b), 'agency_promotion', ids, pendingFiles, 'promotions');
          if (files.sent) toast.success(`${files.sent} ${files.sent === 1 ? 'file' : 'files'} attached to ${ids.length} ${ids.length === 1 ? 'promotion' : 'promotions'}`);
          if (files.failed.length) toast.error(`Not attached: ${files.failed.join(', ')}. Attach again from the promotion.`);
        }
        await sendTemplateFiles(ids);
        // Straight to the list: there is no single record to open, and the list is where the N new
        // ones are. The count comes from the server's own tally, not from what was asked for.
        navigate(`/agency-care/promotions?issued=${data.created}`, { replace: true });
        return;
      }
      const { data } = isEdit
        ? await api.put(`/agency-promotions/${id}`, body)
        : await api.post('/agency-promotions', body);
      dirty.current = false;
      if (!isEdit) draft.clear();
      if (!isEdit && pendingFiles.length && data?.id) await uploadPending('agency_promotion', data.id, pendingFiles);
      if (!isEdit && data?.id) await sendTemplateFiles([data.id]);
      // the form gives way to what it made: Back from the promotion goes where the form was opened from
      navigate(`/agency-care/promotions/${data.id}`, { replace: true });
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const leave = async () => {
    if (dirty.current && !(await confirmAction({ title: 'Leave without saving?', message: 'The changes you made to this promotion will be lost.', confirmLabel: 'Leave', cancelLabel: 'Keep editing', destructive: true }))) return;
    backToPromotions();
  };

  const previewPromo: AgencyPromotion | null = useMemo(() => {
    if (!form.agencyId) return null;
    return {
      id: existing?.id ?? 'preview',
      promotionNumber: existing?.promotionNumber ?? 'AGP-XXXX-XXXX',
      agencyId: form.agencyId,
      agency: agency ? { id: agency.id, code: agency.code, name: agency.name } : undefined,
      title: form.title || 'Promotion title',
      subtitle: form.subtitle,
      promotionType: form.promotionType,
      customType: form.customType,
      startDate: form.startDate || new Date().toISOString(),
      endDate: form.endDate || new Date().toISOString(),
      status: existing?.status ?? 'draft',
      termsMode: form.termsMode,
      terms: form.terms,
      offers: form.offers,
      projects: form.projects,
      contactPerson: form.contactPerson,
      agencySignerName: form.agencySignerName,
      offeredByName: form.offeredByName,
      daysLeft: 0,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: existing?.updatedAt ?? new Date().toISOString(),
      createdBy: existing?.createdBy ?? null,
    } as AgencyPromotion;
  }, [form, agency, existing]);

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (isEdit && loadErr) return <Box sx={{ p: 2 }}><LoadError what="this promotion" error={loadErr} onRetry={() => setReloadKey((k) => k + 1)} /></Box>;

  return (
    <Box sx={{ pb: 10 }}>
      <PageBreadcrumbs items={[
        { label: 'Promotions', to: '/agency-care/promotions' },
        ...(isEdit && existing ? [{ label: existing.promotionNumber, to: `/agency-care/promotions/${existing.id}` }, { label: 'Edit' }] : [{ label: 'New Promotion' }]),
      ]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <Tooltip title="Back to promotions"><IconButton aria-label="Back to promotions" onClick={leave}><ArrowBackIcon /></IconButton></Tooltip>
        <Box>
          <Typography variant="h5" fontWeight={800}>
            {isEdit ? `Edit ${existing?.promotionNumber ?? ''}` : 'Create Promotion'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {isEdit
              ? 'Edit the offers, projects and terms of this promotion'
              : 'Pick an agency, set the offers and the period, then save as a draft or send for approval'}
          </Typography>
        </Box>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      {showRestore && (
        <Alert severity="info" sx={{ mb: 2 }}
          action={<>
            <Button color="inherit" size="small" onClick={() => { if (draft.saved) { setForm({ ...blankForm(), ...draft.saved }); dirty.current = true; } setDraftHandled(true); }}>Restore</Button>
            <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
          </>}>
          You have an unsaved draft from before.
        </Alert>
      )}

      <Grid container spacing={2}>
        {/* ── 1. Agency Information ── */}
        <Grid item xs={12} lg={8}>
          <Section title="Agency Information" subtitle="Pick from the agency register — the contact details are filled in automatically">
            {/* FR15 — who this promotion is issued to. Create mode only. */}
            {!isEdit && (
              <Stack spacing={1} sx={{ mb: 2 }}>
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={audience}
                  onChange={(_, v) => { if (v) setAudience(v); }}
                  sx={{ flexWrap: 'wrap' }}
                >
                  {AUDIENCE_OPTIONS.map((o) => <ToggleButton key={o.value} value={o.value}>{o.label}</ToggleButton>)}
                </ToggleButtonGroup>
                {isBulk && (
                  <Alert severity="info" variant="outlined">
                    Each agency gets its OWN promotion, with its own document number and contact
                    details. There is no single promotion shared between them, so one can later be
                    cancelled without touching the rest.
                  </Alert>
                )}
              </Stack>
            )}

            {isBulk ? (
              <Stack spacing={2} sx={{ mb: 2 }}>
                {audience === 'selected' && (
                  <Autocomplete
                    multiple
                    options={agencies}
                    value={bulkPicked}
                    onChange={(_, v) => setBulkPicked(v as AgencyOption[])}
                    getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
                    isOptionEqualToValue={(o, v) => o.id === v.id}
                    renderInput={(p) => <TextField {...p} label="Agencies" size="small"
                      error={touched && !bulkPicked.length}
                      helperText={touched && !bulkPicked.length
                        ? 'Pick at least one agency, or choose every active agency'
                        : 'Type to search the agency register'} />}
                  />
                )}
                {isGroupAudience(audience) && (
                  <Alert severity="warning" variant="outlined">{AUDIENCE_NOTE[audience]}</Alert>
                )}
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Button size="small" variant="outlined" onClick={runPreview} disabled={planning}>
                    {planning ? 'Checking…' : 'Check the audience'}
                  </Button>
                  {plan && (
                    <Typography variant="body2" color={plan.overCap ? 'error.main' : 'text.secondary'}>
                      {plan.summary}
                    </Typography>
                  )}
                </Stack>
                {planErr && <Alert severity="error" onClose={() => setPlanErr('')}>{planErr}</Alert>}
                {plan?.overCap && (
                  <Alert severity="error">
                    That is over the limit of {plan.cap} promotions in one request. Nothing will be
                    issued — narrow the selection first.
                  </Alert>
                )}
                {plan && plan.sample.length > 0 && (
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                    {plan.sample.map((a) => (
                      <Chip key={a.id} size="small" variant="outlined" label={a.code ? `${a.name} (${a.code})` : a.name} />
                    ))}
                    {plan.count > plan.sample.length && (
                      <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                        +{plan.count - plan.sample.length} more
                      </Typography>
                    )}
                  </Stack>
                )}
              </Stack>
            ) : (
            <Grid container spacing={2}>
              <Grid item xs={12} md={7}>
                <Autocomplete
                  options={agencies}
                  value={agency}
                  onChange={(_, v) => applyAgency(v)}
                  getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
                  isOptionEqualToValue={(o, v) => o.id === v.id}
                  renderInput={(p) => <TextField {...p} label="Agency Name" required size="small"
                    error={touched && !form.agencyId} helperText={touched && !form.agencyId ? 'Select the agency this promotion is for' : undefined} />}
                />
              </Grid>
              <Grid item xs={12} md={3}>
                <TextField fullWidth size="small" label="Agency Code" value={agency?.code ?? ''} disabled />
              </Grid>
              <Grid item xs={12} md={2}>
                <Button fullWidth variant="outlined" size="medium" startIcon={<AddIcon />}
                  onClick={() => window.open('/agencies', '_blank')}>
                  Add New
                </Button>
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" label="Contact Person" value={form.contactPerson}
                  onChange={(e) => patch({ contactPerson: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" label="Phone" value={form.contactPhone}
                  onChange={(e) => patch({ contactPhone: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" label="Email" value={form.contactEmail}
                  onChange={(e) => patch({ contactEmail: e.target.value })} />
              </Grid>
            </Grid>
            )}
            {/* FR15 - in bulk the contact block is deliberately absent: one typed contact person
                cannot be right for every agency, and the server fills each promotion from that
                agency's own record. */}
          </Section>

          {/* ── 2. Promotion Information ── */}
          <Section title="Promotion Information" subtitle="The document number is issued automatically when you save">
            <Grid container spacing={2}>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" label="Promotion Number"
                  value={existing?.promotionNumber ?? 'Issued automatically (AGP-YYYY-NNNN)'} disabled />
              </Grid>
              <Grid item xs={12} md={8}>
                <TextField fullWidth size="small" label="Promotion Title" required value={form.title}
                  error={touched && form.title.trim().length < 2} helperText={touched && form.title.trim().length < 2 ? 'Enter the promotion title' : undefined}
                  onChange={(e) => patch({ title: e.target.value })}
                  placeholder="Joint Venture As VIP Promotion" />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" label="Promotion Subtitle" value={form.subtitle}
                  onChange={(e) => patch({ subtitle: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField select fullWidth size="small" label="Promotion Type" required value={form.promotionType}
                  onChange={(e) => patch({ promotionType: e.target.value })}>
                  {Object.entries(TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" label="Custom Type" value={form.customType}
                  disabled={form.promotionType !== 'custom'} required={form.promotionType === 'custom'}
                  error={touched && form.promotionType === 'custom' && !form.customType.trim()}
                  onChange={(e) => patch({ customType: e.target.value })} />
              </Grid>
              {/* A6 — promotions do not stack. Off is the rule, so this reads as an exception
                  someone turns on deliberately, with the consequence spelled out next to it. */}
              <Grid item xs={12}>
                <FormControlLabel
                  control={<Switch checked={form.stackable} onChange={(e) => patch({ stackable: e.target.checked })} />}
                  label={
                    <Box>
                      <Typography variant="body2" fontWeight={600}>Can be stacked with another promotion</Typography>
                      <Typography variant="caption" color="text.secondary">
                        Off (normal): if a deal also matches another promotion of the same kind, the customer gets the
                        better of the two — not both. On: this one is added on top as well.
                      </Typography>
                    </Box>
                  }
                />
              </Grid>
              {!isEdit && templates.length > 0 && (
                <Grid item xs={12}>
                  <Autocomplete
                    options={templates}
                    value={fromTemplate}
                    getOptionLabel={(t) => t.name}
                    isOptionEqualToValue={(o, v) => o.id === v.id}
                    onChange={(_, v) => applyTemplate(v)}
                    renderInput={(p) => <TextField {...p} size="small" label="Create From Template (optional)" />}
                  />
                </Grid>
              )}
            </Grid>
          </Section>

          {/* ── 3. Offers ── */}
          <Section
            title="Promotion Offers"
            subtitle="Add as many offers as you need — choose the text unit for free-form wording"
            action={<Button size="small" startIcon={<AddIcon />}
              onClick={() => patch({ offers: [...form.offers, { ...EMPTY_OFFER }] })}>Add Offer</Button>}
          >
            <Stack spacing={1.5}>
              {form.offers.map((o, i) => (
                <Paper key={i} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                  <Grid container spacing={1.5} alignItems="center">
                    <Grid item xs={12} md={3}>
                      <TextField select fullWidth size="small" label="Offer Type" value={o.offerType}
                        onChange={(e) => setOffer(i, { offerType: e.target.value })}>
                        {Object.entries(TYPE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                      </TextField>
                    </Grid>
                    <Grid item xs={6} md={2}>
                      <TextField
                        fullWidth size="small" type="number" label="Value"
                        value={o.offerValue ?? ''} disabled={o.offerUnit === 'text'}
                        inputProps={{ min: 0, max: o.offerUnit === '%' ? 100 : undefined }}
                        onChange={(e) => setOffer(i, { offerValue: e.target.value === '' ? undefined : Number(e.target.value) })}
                      />
                    </Grid>
                    <Grid item xs={6} md={2}>
                      <TextField select fullWidth size="small" label="Unit" value={o.offerUnit ?? 'THB'}
                        onChange={(e) => setOffer(i, { offerUnit: e.target.value })}>
                        {OFFER_UNITS.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                      </TextField>
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <TextField fullWidth size="small" label="Description" value={o.description ?? ''}
                        onChange={(e) => setOffer(i, { description: e.target.value })}
                        placeholder="Special incentive for selected units" />
                    </Grid>
                    <Grid item xs={12} md={1}>
                      <Stack direction="row" justifyContent="flex-end">
                        <Tooltip title="Move up"><span>
                          <IconButton size="small" aria-label="Move offer up" disabled={i === 0} onClick={() => moveOffer(i, -1)}>
                            <ArrowUpwardIcon fontSize="small" />
                          </IconButton></span>
                        </Tooltip>
                        <Tooltip title="Move down"><span>
                          <IconButton size="small" aria-label="Move offer down" disabled={i === form.offers.length - 1} onClick={() => moveOffer(i, 1)}>
                            <ArrowDownwardIcon fontSize="small" />
                          </IconButton></span>
                        </Tooltip>
                        <Tooltip title="Remove"><span>
                          <IconButton size="small" color="error" aria-label="Remove offer" disabled={form.offers.length === 1}
                            onClick={() => patch({ offers: form.offers.filter((_, idx) => idx !== i) })}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton></span>
                        </Tooltip>
                      </Stack>
                    </Grid>
                  </Grid>
                </Paper>
              ))}
            </Stack>
          </Section>

          {/* ── 4. Projects ── */}
          <Section
            title="Applicable Projects"
            subtitle="Taken from the project register"
            action={
              <Stack direction="row" spacing={1}>
                <Button size="small" onClick={() => patch({
                  projects: projects.map((p) => ({ projectId: p.id, projectName: p.name })),
                })}>Select All</Button>
                <Button size="small" color="inherit" onClick={() => patch({ projects: [] })}>Clear All</Button>
              </Stack>
            }
          >
            <Autocomplete
              multiple
              options={projects}
              value={projects.filter((p) => form.projects.some((x) => x.projectId === p.id))}
              onChange={(_, v) => {
                const freeText = form.projects.filter((p) => !p.projectId);
                patch({ projects: [...v.map((p) => ({ projectId: p.id, projectName: p.name })), ...freeText] });
              }}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              renderInput={(p) => <TextField {...p} size="small" label="Search project" />}
            />
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
              {form.projects.map((p, i) => (
                <Chip key={`${p.projectId ?? 'free'}-${i}`} label={p.projectName}
                  onDelete={() => patch({ projects: form.projects.filter((_, idx) => idx !== i) })} />
              ))}
            </Stack>
            {!form.projects.some((p) => p.projectName === OTHER_PROJECTS_LABEL) && (
              <Button size="small" sx={{ mt: 1 }} startIcon={<AddIcon />}
                onClick={() => patch({ projects: [...form.projects, { projectId: null, projectName: OTHER_PROJECTS_LABEL }] })}>
                Add “{OTHER_PROJECTS_LABEL}”
              </Button>
            )}
          </Section>

          {/* ── 5. Validity ── */}
          <Section title="Validity Period" subtitle="The status is calculated from this date range automatically">
            <Grid container spacing={2} alignItems="center">
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" type="date" label="Start Date" required InputLabelProps={{ shrink: true }}
                  error={touched && !form.startDate} helperText={touched && !form.startDate ? 'Enter the start date' : undefined}
                  value={form.startDate} onChange={(e) => patch({ startDate: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" type="date" label="End Date" required InputLabelProps={{ shrink: true }}
                  value={form.endDate} onChange={(e) => patch({ endDate: e.target.value })}
                  error={Boolean(dateError) || (touched && !form.endDate)} helperText={dateError || (touched && !form.endDate ? 'Enter the end date' : undefined)} />
              </Grid>
              <Grid item xs={12} md={4}>
                <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2 }}>
                  <Typography variant="caption" color="text.secondary">Validity Period</Typography>
                  <Typography variant="body2" fontWeight={700}>
                    {form.startDate && form.endDate
                      ? `${formatDate(form.startDate, LONG_DATE)} – ${formatDate(form.endDate, LONG_DATE)}`
                      : '—'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Resulting status: <b>{computedStatus}</b>
                  </Typography>
                </Paper>
              </Grid>
            </Grid>
          </Section>

          {/* ── 6. Terms ── */}
          <Section title="Terms & Conditions" subtitle="Edited for this promotion only — the company standard set is untouched">
            <RadioGroup
              row value={form.termsMode}
              onChange={(e) => {
                const mode = e.target.value as 'standard' | 'custom';
                patch({ termsMode: mode, terms: mode === 'standard' ? defaultTerms : form.terms });
              }}
            >
              <FormControlLabel value="standard" control={<Radio size="small" />} label="Use Standard Terms & Conditions" />
              <FormControlLabel value="custom" control={<Radio size="small" />} label="Custom Terms & Conditions" />
            </RadioGroup>
            <TextField
              fullWidth multiline minRows={6} size="small" sx={{ mt: 1 }}
              value={form.terms}
              onChange={(e) => patch({ terms: e.target.value })}
              placeholder={'• First condition\n• Second condition'}
              helperText="One condition per line — each becomes a bullet on the document"
            />
          </Section>

          {/* ── Files ──
              The promotion's files are the shared attachments, and until now the only place to
              reach them was the detail page - so the form somebody is actually filling in gave no
              sign a file could be kept with it (owner, 2026-11-17). On an existing promotion they
              are right here. On a new one there is nothing to hang a file off yet, and saving
              lands on the page that has them, so the form says that instead of offering a button
              that cannot work. */}
          <Section title="Photos and Files" subtitle="Kept with this promotion for the record — never printed on the document">
            {isEdit && id ? (
              <Attachments entity="agency_promotion" id={id} label="Files" dense />
            ) : (
              // A new promotion has no id yet: the files wait here and are sent once it is saved -
              // to every promotion when it is issued to several agencies (owner, 2026-12-15).
              <PendingAttachments files={pendingFiles} onChange={setPendingFiles}
                label={isBulk ? 'Photos and files (attached to every promotion issued)' : 'Photos and files'} />
            )}
            {/* The files kept on the template it was filled from (owner, 2026-12-15) - copied onto
                the promotion, or every promotion issued, once saved. Nothing is uploaded again. */}
            {!isEdit && fromTemplate && seesTemplateFiles && (
              <Box sx={{ mt: 2, pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
                <Attachments entity="promotion_template" id={fromTemplate.id} readOnly dense
                  label={`From the template “${fromTemplate.name}”`} />
                <FormControlLabel sx={{ mt: 0.5 }}
                  control={<Switch size="small" checked={withTemplateFiles} onChange={(e) => setWithTemplateFiles(e.target.checked)} />}
                  label={<Typography variant="body2">
                    {isBulk ? 'Attach the template’s files to every promotion issued' : 'Attach the template’s files to this promotion'}
                  </Typography>} />
              </Box>
            )}
          </Section>

          {/* ── 7. Internal notes ── */}
          <Section title="Internal Notes" subtitle="Never printed on the document — visible to the internal team only">
            <Grid container spacing={2}>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" multiline minRows={2} label="Internal Note"
                  value={form.internalNote} onChange={(e) => patch({ internalNote: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" multiline minRows={2} label="Sales / Agency Care Note"
                  value={form.careNote} onChange={(e) => patch({ careNote: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" multiline minRows={2} label="Approval Note"
                  value={form.approvalNote} onChange={(e) => patch({ approvalNote: e.target.value })} />
              </Grid>
            </Grid>
          </Section>
        </Grid>

        {/* ── คอลัมน์ขวา: ลงนาม + ข้อมูลการอนุมัติ + ปุ่ม ── */}
        <Grid item xs={12} lg={4}>
          <Section title="Signature Block" subtitle="The names printed under the signature lines on the document">
            <Stack spacing={2}>
              <TextField size="small" label="Agency Representative" value={form.agencySignerName}
                onChange={(e) => patch({ agencySignerName: e.target.value })} />
              <TextField size="small" label="Offered By" value={form.offeredByName}
                onChange={(e) => patch({ offeredByName: e.target.value })} />
              <Typography variant="caption" color="text.secondary">
                Without a digital signature on file the document prints blank signature lines to sign by hand
              </Typography>
            </Stack>
          </Section>

          {isEdit && existing && (
            <Section title="Approval Information">
              <Stack spacing={0.8}>
                <Row label="Created By" value={existing.createdBy?.name ?? '—'} />
                <Row label="Created Date" value={formatDate(existing.createdAt)} />
                <Row label="Approved By" value={existing.approvedBy?.name ?? '—'} />
                <Row label="Approved Date" value={formatDate(existing.approvedAt)} />
                <Row label="Last Updated" value={formatDate(existing.updatedAt)} />
              </Stack>
            </Section>
          )}

          <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, position: 'sticky', top: 16 }}>
            <Stack spacing={1}>
              <Button variant="contained" startIcon={<SaveIcon />} disabled={saving}
                onClick={() => save(false)}>Save Draft</Button>
              <Button variant="outlined" startIcon={<SendIcon />} disabled={saving}
                onClick={() => save(true)}>Submit for Approval</Button>
              <Button startIcon={<DescriptionIcon />} disabled={!previewPromo}
                onClick={() => setPreview(true)}>Preview Promotion Letter</Button>
              <Divider />
              <Button color="inherit" onClick={leave}>Back to list</Button>
            </Stack>
          </Paper>
        </Grid>
      </Grid>

      <Dialog open={preview} onClose={() => setPreview(false)} maxWidth="lg" fullWidth>
        <DialogContent sx={{ bgcolor: '#5b5b5b', display: 'flex', justifyContent: 'center', py: 3 }}>
          {previewPromo && <PromotionLetter promo={previewPromo} branding={branding} />}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreview(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function Section({
  title, subtitle, action, children,
}: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, mb: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1.5 }} gap={1}>
        <Box>
          <Typography fontWeight={800}>{title}</Typography>
          {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Paper>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value}</Typography>
    </Stack>
  );
}
