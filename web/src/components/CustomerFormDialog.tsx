import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  Select, MenuItem, FormControl, InputLabel, Chip, Box, Autocomplete, Divider, Typography,
  Alert, AlertTitle, IconButton, Checkbox, ListItemText, FormControlLabel,
} from '@mui/material';
import Block from '@mui/icons-material/Block';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useDraft } from '../hooks/useDraft';
import { formatDate } from '../utils/format';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import ProjectMultiSelect from './ProjectMultiSelect';
import { BUDGET_BANDS, isBudgetBand } from '../utils/budgetBands';
import {
  uploadLeadPhoto, createLeadPhotoRecord, deleteLeadPhoto, listLeadPhotos, validatePhoto, PHOTO_ACCEPT,
  type LeadPhoto,
} from '../api/leadPhotos';
import { AuthPhoto } from './LeadPhotosTab';
import { confirmAction } from './confirm';
import { channelOptions, ONLINE_CHANNEL_KEYS } from '../constants/channels';
import { effectiveRole } from '../auth/roleAccess';
import TagChip from './TagChip';
import { useTagVocabulary } from '../hooks/useTags';
import { COUNTRIES } from '../utils/countries';
import OfficeVisitDialog from './OfficeVisitDialog';
import { officeVisitPrefillOf, type VisitPrefill } from '../utils/leadDetails';
import { ChannelPicker } from './ActivityChannel';
import { isActivityChannel } from '../utils/activityChannel';

interface Emp { id: string; name: string; code: string }
interface DupMatch {
  source: string; id: string; displayName: string; owner: string; isWalkIn: boolean;
  owners: string[]; claimedAt: string; expiresAt: string; active: boolean;
}
interface DupResult {
  checked: boolean; blocked: boolean; matchKey: string | null;
  matches: DupMatch[]; expiredMatches: DupMatch[]; weakMatches: DupMatch[]; reason?: string;
  nationalIdTaken?: { name: string; owner: string } | null;
  phoneDuplicates?: { id: string; name: string; phone: string }[];
}
const SRC_LABEL: Record<string, string> = {
  customer_lead: 'Customer / Lead', walk_in: 'Walk-in (Office Visit)',
  booking: 'Booking', unit_request: 'Hold / Quotation',
};
interface CustomerForm {
  id?: string;
  title: string; firstName: string; lastName: string; companyName: string;
  primaryType: string; customerType: string; sourceOfCustomer: string; interestedIn: string;
  leadType: string; agencyId: string; agencyName: string; agencyCode: string;
  onlineChannel: string; onlineChannelOther: string;
  classification: string; group: string; tags: string[];
  telephone: string; mobile: string; email: string; nationalId: string; nationality: string;
  languageTag: string; ownerIds: string[]; closerIds: string[]; note: string; noteChannel: string; reportStatus: string;
  qualBudget: string; qualProject: string; qualUnitType: string; qualTimeline: string; qualPurpose: string;
  interestedProjects: string[];
}

const UNIT_TYPES = ['', 'Studio', '1 Bedroom', '2 Bedroom', '3 Bedroom', 'Penthouse', 'Villa', 'Townhome', 'Other'];
const TIMELINE_OPTS = [
  { k: '', l: '—' }, { k: 'within_1_month', l: 'Within 1 month' }, { k: '1_3_months', l: '1–3 months' },
  { k: '3_6_months', l: '3–6 months' }, { k: '6_12_months', l: '6–12 months' }, { k: 'over_1_year', l: 'Over 1 year' }, { k: 'not_sure', l: 'Not sure' },
];
const PURPOSE_OPTS = [
  { k: '', l: '—' }, { k: 'own_stay', l: 'Own stay' }, { k: 'investment', l: 'Investment' },
  { k: 'rental_income', l: 'Rental income' }, { k: 'resale', l: 'Resale' }, { k: 'holiday_home', l: 'Holiday home' }, { k: 'other', l: 'Other' },
];

// Follow-up / Report Status — ตรงกับ Deal Activity Report (เก็บที่ lead ด้วย)
const REPORT_STATUS_OPTS = [
  { key: 'holding', label: 'Holding' },
  { key: 'reservation', label: 'Reservation' },
  { key: 'open', label: 'Open' },
  { key: 'first_follow_up', label: '1st Follow up' },
  { key: 'second_follow_up', label: '2nd Follow Up' },
  { key: 'third_follow_up', label: '3rd Follow Up' },
  { key: 'fourth_follow_up', label: '4th Follow Up' },
  { key: 'missed', label: 'Missed' },
  { key: 'completed', label: 'Closed Deals' },
  { key: 'cancelled', label: 'Cancelled' },
];

const TITLE_OPTS = ['', 'Mr.', 'Mrs.', 'Miss', 'Mx.'];

// Online-lead contact channels come from the one shared list (constants/channels.ts). "other" reveals
// a free-text box. A caller is not an online lead any more — they are Lead Source "Call".

const empty: CustomerForm = {
  title: '', firstName: '', lastName: '', companyName: '', primaryType: 'lead', customerType: 'Individual', sourceOfCustomer: '', interestedIn: '',
  leadType: '', agencyId: '', agencyName: '', agencyCode: '', onlineChannel: '', onlineChannelOther: '',
  classification: '', group: '', tags: [], telephone: '', mobile: '', email: '', nationalId: '', nationality: '', languageTag: '', ownerIds: [], closerIds: [], note: '', noteChannel: '', reportStatus: '',
  qualBudget: '', qualProject: '', qualUnitType: '', qualTimeline: '', qualPurpose: '',
  interestedProjects: [],
};

const LANGS = ['', 'Eng', 'Tha', 'Rus', 'Ind', 'Chi'];

export default function CustomerFormDialog({ id, presetLeadType, presetAgency, onClose, onSaved }: {
  id?: string; presetLeadType?: string;
  /** A new lead opened from an agency's page arrives with that agency chosen (2026-11-26). */
  presetAgency?: { id: string; name: string; code?: string | null };
  onClose: () => void; onSaved: () => void;
}) {
  const [form, setForm] = useState<CustomerForm>(empty);
  // Baseline for the unsaved-changes guard: the empty (or preset) form for a new lead, the loaded record when editing
  const [baseForm, setBaseForm] = useState<CustomerForm>(empty);
  useEffect(() => {
    if (!id && presetLeadType) { setForm((f) => ({ ...f, leadType: presetLeadType })); setBaseForm((f) => ({ ...f, leadType: presetLeadType })); }
    if (!id && presetAgency) {
      const a = { leadType: 'agency', agencyId: presetAgency.id, agencyName: presetAgency.name, agencyCode: presetAgency.code ?? '' };
      setForm((f) => ({ ...f, ...a })); setBaseForm((f) => ({ ...f, ...a }));
    }
  }, [id, presetLeadType, presetAgency?.id]);
  // Auto-save draft (#11) — only for new contacts (not while editing an existing one)
  const draft = useDraft<CustomerForm>(id ? null : 'new-lead', form, !id);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !id && !draftHandled && !!draft.saved;
  const [employees, setEmployees] = useState<Emp[]>([]);
  // The shared tag vocabulary, so the Tags field suggests the real list instead of nothing
  const { tags: tagOptions, tagColor } = useTagVocabulary('lead');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // "The customer is at the office now" (new lead only): after Create, the Office Visit form opens for them
  const [atOffice, setAtOffice] = useState(false);
  const [visitFor, setVisitFor] = useState<VisitPrefill | null>(null);
  // Photo Evidence — files staged on the form, uploaded to private storage on save
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const guard = useUnsavedGuard(JSON.stringify(form) !== JSON.stringify(baseForm) || photos.length > 0);
  const photoInput = useRef<HTMLInputElement>(null);
  // Photos already on this customer (2026-09-28). They used to be invisible here — reopening a lead
  // showed an empty box even when photos existed — so Sales could not tell whether they had uploaded.
  const [saved, setSaved] = useState<LeadPhoto[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const photosRef = useRef<{ file: File; url: string }[]>([]);
  photosRef.current = photos;
  useEffect(() => () => { photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)); }, []); // revoke on unmount only
  const editing = !!id;
  const loadSaved = useCallback(() => {
    if (!id) { setSaved([]); return; }
    listLeadPhotos(id).then(setSaved).catch(() => setSaved([]));
  }, [id]);
  useEffect(() => { loadSaved(); }, [loadSaved]);
  // Ten per customer, the same limit the Office Visit form uses (owner, 2026-09-28).
  const PHOTO_MAX = 10;
  const photoTotal = saved.length + photos.length;
  const photoRoom = Math.max(0, PHOTO_MAX - photoTotal);
  // Agency Support กรอกแค่ Lead Source / Contact / Assignment — ที่เหลือให้ Sales/Closer ที่ถูก assign ทำต่อ
  const { user } = useAuth();
  const _role = effectiveRole(user, '');
  // The short form follows the ROLE only (owner, 2026-11-30: "Agency Support Manager sees the data like
  // the Sales Manager"). It used to follow the staff record's position too, so an Agency Support
  // Manager holding the manager role got fewer fields than a Sales Manager with the same role.
  // Switching the view to an Agency Support role on purpose still shows the short form, so a manager
  // or an Admin can see what Agency Support sees.
  const isAgencySupport = ['agency_support', 'agency_support_manager'].includes(_role);

  useEffect(() => {
    // /employees/options → id/name/code for any authenticated user (Sales included), so the
    // Sales/Closer chips resolve to names instead of raw IDs.
    api.get<Emp[]>('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => {});
    if (id) {
      api.get(`/customer-leads/${id}`).then((r) => {
        const d = r.data;
        const legacyName = d.name ?? '';
        const isIndiv = (d.companyType ?? '') === 'Individual';
        const loaded: CustomerForm = {
          id: d.id,
          title: d.title ?? '',
          firstName: d.firstName ?? (isIndiv ? legacyName : ''),
          lastName: d.lastName ?? '',
          companyName: d.companyName ?? d.agencyName ?? (!isIndiv ? legacyName : ''),
          primaryType: d.primaryType ?? 'lead', customerType: d.companyType ?? 'Individual', sourceOfCustomer: d.source ?? '', interestedIn: d.interestedIn ?? '',
          leadType: d.leadType ?? '', agencyId: d.agencyId ?? '', agencyName: d.agencyName ?? '', agencyCode: d.agencyCode ?? '',
          // Online channel: a known key maps to the dropdown; any other stored value = free-text "Other"
          onlineChannel: d.onlineChannel ? (ONLINE_CHANNEL_KEYS.has(d.onlineChannel) ? d.onlineChannel : 'other') : '',
          onlineChannelOther: d.onlineChannel && !ONLINE_CHANNEL_KEYS.has(d.onlineChannel) ? d.onlineChannel : '',
          classification: d.classification ?? '', group: d.group ?? '', tags: d.tags ?? [],
          telephone: d.phone ?? '', mobile: d.mobile ?? '', email: d.email ?? '', nationalId: d.nationalId ?? '', nationality: d.nationality ?? '',
          languageTag: d.languageTag ?? '', ownerIds: d.ownerIds ?? [], closerIds: d.closerIds ?? [], note: '', noteChannel: '', reportStatus: d.reportStatus ?? '',
          qualBudget: d.qualBudget ?? '', qualProject: d.qualProject ?? '', qualUnitType: d.qualUnitType ?? '', qualTimeline: d.qualTimeline ?? '', qualPurpose: d.qualPurpose ?? '',
          interestedProjects: Array.isArray(d.interestedProjects) ? d.interestedProjects : [],
        };
        setForm(loaded); setBaseForm(loaded);
      }).catch((e) => setError(errMsg(e)));
    }
  }, [id]);

  const fullName = [form.firstName, form.lastName].map((x) => x.trim()).filter(Boolean).join(' ');
  const displayName = fullName || form.companyName.trim();

  // ── กันลูกค้าซ้ำ: เช็คสดขณะพิมพ์ (ชื่อ+นามสกุล+เบอร์ 4 ตัวท้าย · สิทธิ์ 6 เดือน) ──
  const [dup, setDup] = useState<DupResult | null>(null);
  const [dupBusy, setDupBusy] = useState(false);
  const [ovOpen, setOvOpen] = useState(false);
  const [ovReason, setOvReason] = useState('');
  const [ovSent, setOvSent] = useState(false);
  const dupKey = `${form.firstName}|${form.lastName}|${form.telephone}|${form.mobile}|${form.nationalId}`;

  useEffect(() => {
    if (editing) return;                                   // แก้ของเดิมไม่ต้องเช็คซ้ำกับตัวเอง
    const hasNamePhone = form.firstName.trim() && (form.telephone.trim() || form.mobile.trim());
    const hasNid = form.nationalId.trim().length >= 6;
    if (!hasNamePhone && !hasNid) { setDup(null); return; }
    let alive = true;
    setDupBusy(true);
    const t = setTimeout(() => {
      api.post<DupResult>('/customer-leads/check-duplicate', {
        firstName: form.firstName, lastName: form.lastName, phone: form.telephone, mobile: form.mobile, nationalId: form.nationalId,
      }).then((r) => { if (alive) { setDup(r.data); setOvSent(false); } })
        .catch(() => { if (alive) setDup(null); })
        .finally(() => { if (alive) setDupBusy(false); });
    }, 600);
    return () => { alive = false; clearTimeout(t); setDupBusy(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dupKey, editing]);

  const sendOverride = async () => {
    if (!ovReason.trim()) return;
    setBusy(true);
    try {
      await api.post('/customer-leads/duplicate-override', {
        firstName: form.firstName, lastName: form.lastName, phone: form.telephone, mobile: form.mobile,
        reason: ovReason.trim(),
      });
      setOvSent(true); setOvOpen(false); setOvReason('');
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const save = async () => {
    // Only a name (or company) is required. Phone/email are optional (not mandatory).
    if (!form.firstName.trim() && !form.companyName.trim()) { setError("Enter the customer's first name or company name"); return; }
    // a General Note says how it was done (owner, 2026-12-15, #29) - asked only when a note is written
    if (form.note.trim() && !isActivityChannel(form.noteChannel)) { setError('Choose the channel of the General Note: message, call or meet'); return; }
    setBusy(true); setError('');
    const payload = {
      // Title (Mr./Mrs./Miss/Mx.) is baked into the display name so it shows everywhere the name
      // is shown, and also stored structured in `title` for clean round-trip on edit.
      name: [form.title.trim(), displayName].filter(Boolean).join(' '),
      title: form.title.trim() || undefined,
      firstName: form.firstName.trim() || undefined, lastName: form.lastName.trim() || undefined,
      companyName: form.companyName.trim() || undefined,
      primaryType: form.primaryType, companyType: form.customerType || undefined, source: form.sourceOfCustomer || undefined,
      leadType: form.leadType || undefined,
      // Online channel → single canonical column. For "Other", store the typed text (folds into the
      // dashboard "Other" bucket). Cleared (null) whenever the lead is not Online. Never send the
      // onlineChannelOther helper — the backend spreads the payload straight into Prisma.
      onlineChannel: form.leadType === 'online'
        ? (form.onlineChannel === 'other' ? (form.onlineChannelOther.trim() || 'other') : (form.onlineChannel || null))
        : null,
      // ผูก agency เฉพาะเมื่อ lead มาจาก agency
      agencyId: form.leadType === 'agency' ? (form.agencyId || undefined) : undefined,
      agencyName: form.leadType === 'agency' ? (form.agencyName || undefined) : undefined,
      interestedIn: form.interestedIn || undefined, classification: form.classification || undefined,
      group: form.group || undefined, tags: form.tags,
      phone: form.telephone || undefined, mobile: form.mobile || undefined, email: form.email || undefined,
      nationalId: form.nationalId.trim() || undefined,
      // the customer's nationality (2026-12-12): the deal dialog edited it, the customer form did not
      nationality: (form.nationality ?? '').trim() || null,
      reportStatus: form.reportStatus || null,
      qualBudget: form.qualBudget.trim() || null, qualProject: form.qualProject.trim() || null,
      qualUnitType: form.qualUnitType || null, qualTimeline: form.qualTimeline || null, qualPurpose: form.qualPurpose || null,
      interestedProjects: form.interestedProjects,
      languageTag: form.languageTag || undefined, ownerIds: form.ownerIds, closerIds: form.closerIds,
      // legacy single `note` retired — the General Note is posted to the shared conversation thread below
    };
    try {
      let leadId = id;
      if (editing) await api.patch(`/customer-leads/${id}`, payload);
      else { const { data } = await api.post<{ id: string }>('/customer-leads', payload); leadId = data?.id; draft.clear(); setBaseForm(form); }
      // General Note → first entry of the shared per-lead "General Note" thread (kind 'conversation')
      const generalNote = form.note.trim();
      if (generalNote && leadId) {
        await api.post(`/customer-leads/${leadId}/records`, { kind: 'conversation', data: { note: generalNote, channel: form.noteChannel } }).catch(() => {});
      }
      // Photo Evidence → upload each staged image to private storage + store a `photo` record
      if (leadId && photos.length) {
        for (const p of photos) {
          try { const up = await uploadLeadPhoto(p.file); await createLeadPhotoRecord(leadId, { ...up, uploadedByName: user?.name }); }
          catch { /* best-effort — a failed photo shouldn't block the lead save */ }
        }
      }
      // "The customer is at the office now" (Nina, 2026-12-12): the new customer is saved, and the
      // Office Visit form opens for them, prefilled as the customer page's Convert to Office Visit does.
      if (!editing && atOffice && leadId) {
        onSaved();
        const lead = await api.get(`/customer-leads/${leadId}`).then((r) => r.data).catch(() => null);
        setVisitFor(officeVisitPrefillOf(lead ?? {
          id: leadId, name: payload.name, phone: payload.phone, mobile: payload.mobile,
          agencyId: payload.agencyId, agencyName: payload.agencyName, interestedProjects: payload.interestedProjects,
          leadType: payload.leadType, onlineChannel: payload.onlineChannel,
        }));
        return;
      }
      onSaved(); onClose();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  // ค้น agency สำหรับ lead ที่มาจาก agency
  const [agencyOpts, setAgencyOpts] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const searchAgencies = (q: string) => {
    if (!q || q.trim().length < 2) return;
    api.get(`/agencies?search=${encodeURIComponent(q.trim())}&limit=20`)
      .then((r) => setAgencyOpts((r.data ?? []).map((a: any) => ({ id: a.id, name: a.name, code: a.code })))).catch(() => {});
  };

  const upd = (k: keyof CustomerForm, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const pickPhotos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    setPhotoErr('');
    const add: { file: File; url: string }[] = [];
    for (const file of files) {
      if (add.length >= photoRoom) {
        setPhotoErr(`Up to ${PHOTO_MAX} photos per customer — ${files.length - add.length} not added.`);
        break;
      }
      const bad = validatePhoto(file);
      if (bad) { setError(bad); continue; }
      add.push({ file, url: URL.createObjectURL(file) });
    }
    if (add.length) setPhotos((p) => [...p, ...add]);
  };

  /** Deleting one that is already saved — anyone who can edit the customer may (owner, 2026-09-28). */
  const deleteSaved = async (photo: LeadPhoto) => {
    const ok = await confirmAction({
      title: 'Delete this photo?', message: "It is removed from this customer's Photo report. This can't be undone.",
      confirmLabel: 'Delete', destructive: true,
    });
    if (!ok) return;
    setPhotoBusy(true); setPhotoErr('');
    try { await deleteLeadPhoto(photo.id); setSaved((p) => p.filter((x) => x.id !== photo.id)); }
    catch (e) { setPhotoErr(errMsg(e)); }
    finally { setPhotoBusy(false); }
  };
  const removePhoto = (url: string) => setPhotos((p) => { URL.revokeObjectURL(url); return p.filter((x) => x.url !== url); });

  return (
    <>
    <Dialog open={!visitFor} onClose={guard(onClose)} fullWidth maxWidth={false} PaperProps={{ sx: { width: '100%', maxWidth: 780 } }}>
      <DialogTitle>{editing ? 'Edit Contact' : 'New Lead Registration'}</DialogTitle>
      <DialogContent>
        {showRestore && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) setForm({ ...empty, ...draft.saved }); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        {error && <Typography color="error" variant="body2" sx={{ mb: 1 }}>{error}</Typography>}

        {/* National ID / Tax ID ซ้ำ — บล็อก ห้ามลงทะเบียน */}
        {dup?.nationalIdTaken && (
          <Alert severity="error" sx={{ mb: 1.5 }} icon={<Block fontSize="small" />}>
            <AlertTitle sx={{ fontWeight: 700 }}>This National ID / Tax ID is already registered</AlertTitle>
            <Typography variant="body2">
              Used by <b>{dup.nationalIdTaken.name}</b>
              {dup.nationalIdTaken.owner && dup.nationalIdTaken.owner !== '—' && <> · owner: {dup.nationalIdTaken.owner}</>}
            </Typography>
            <Typography variant="caption" color="text.secondary">An ID number must be unique — change it to continue.</Typography>
          </Alert>
        )}

        {/* เบอร์โทรซ้ำ — เตือนเท่านั้น ยังลงทะเบียนได้ */}
        {!dup?.nationalIdTaken && (dup?.phoneDuplicates?.length ?? 0) > 0 && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            <AlertTitle sx={{ fontWeight: 700 }}>This phone number is already used — you can still register</AlertTitle>
            {dup!.phoneDuplicates!.slice(0, 4).map((m) => (
              <Typography key={m.id} variant="caption" display="block">• {m.name}{m.phone ? ` (${m.phone})` : ''}</Typography>
            ))}
          </Alert>
        )}

        {/* ลูกค้าซ้ำ — ติดสิทธิ์ agency อื่น / walk-in ของเราที่ยังไม่ครบ 6 เดือน */}
        {dup?.blocked && (
          <Alert severity="error" sx={{ mb: 1.5 }} icon={<Block fontSize="small" />}>
            <AlertTitle sx={{ fontWeight: 700 }}>This customer is already registered — cannot re-register</AlertTitle>
            {dup.matches.map((m) => (
              <Box key={`${m.source}-${m.id}`} sx={{ mb: 0.75 }}>
                <Typography variant="body2" fontWeight={700}>
                  {m.isWalkIn ? '🏢 Our own Walk-in' : `🤝 ${m.owner}`}
                  <Chip size="small" label={SRC_LABEL[m.source] ?? m.source} sx={{ ml: 0.75, height: 18 }} />
                </Typography>
                <Typography variant="caption" display="block">
                  {m.owners.length > 0 && <>Owner: <b>{m.owners.join(', ')}</b> · </>}
                  Registered {formatDate(m.claimedAt)} · valid until <b>{formatDate(m.expiresAt)}</b>
                </Typography>
              </Box>
            ))}
            {!ovSent ? (
              <Button size="small" variant="outlined" color="error" sx={{ mt: 0.5 }} onClick={() => setOvOpen((v) => !v)}>
                Request manager approval to re-register
              </Button>
            ) : (
              <Typography variant="body2" color="success.main" fontWeight={700} sx={{ mt: 0.5 }}>
                ✅ Request sent to the manager — once approved, come back and press Create
              </Typography>
            )}
            {ovOpen && !ovSent && (
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <TextField size="small" fullWidth autoFocus placeholder="Reason for re-registering (required)"
                  value={ovReason} onChange={(e) => setOvReason(e.target.value)} />
                <Button size="small" variant="contained" disabled={!ovReason.trim() || busy} onClick={sendOverride}>Send</Button>
              </Stack>
            )}
          </Alert>
        )}

        {/* ชื่อตรงแต่เบอร์ไม่ตรง / เคยเป็นของใครแต่พ้น 6 เดือนแล้ว → เตือน ไม่บล็อก */}
        {!dup?.blocked && dup && (dup.weakMatches.length > 0 || dup.expiredMatches.length > 0) && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            <AlertTitle sx={{ fontWeight: 700 }}>Similar name found — you can register, but verify first</AlertTitle>
            {dup.expiredMatches.map((m) => (
              <Typography key={m.id} variant="caption" display="block">
                • {m.isWalkIn ? 'Walk-in' : m.owner} — rights <b>expired</b> ({formatDate(m.expiresAt)}) can be re-claimed
              </Typography>
            ))}
            {dup.weakMatches.slice(0, 4).map((m) => (
              <Typography key={`${m.source}-${m.id}`} variant="caption" display="block">
                • Name matches {SRC_LABEL[m.source] ?? m.source} of {m.isWalkIn ? 'Walk-in' : m.owner} — but phone differs/missing
              </Typography>
            ))}
          </Alert>
        )}

        {!editing && dupBusy && (
          <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>Checking for duplicate customers…</Typography>
        )}
        {!editing && dup && !dup.blocked && dup.checked && dup.weakMatches.length === 0 && dup.expiredMatches.length === 0 && (
          <Alert severity="success" sx={{ mb: 1.5, py: 0.2 }}>This customer is not registered by anyone — you can register</Alert>
        )}

        <Stack spacing={2} sx={{ mt: 1 }}>
          {/* Lead Source อยู่บนสุด — เลือก Source ก่อน แล้วค้น Agency ได้ทันที */}
          <Divider textAlign="left"><Typography variant="caption">Lead Source</Typography></Divider>
          <FormControl size="small" fullWidth>
            <InputLabel>Lead Source</InputLabel>
            <Select label="Lead Source" value={form.leadType}
              onChange={(e) => {
                const v = e.target.value; upd('leadType', v);
                if (v !== 'agency') { upd('agencyId', ''); upd('agencyName', ''); }
                if (v !== 'online') { upd('onlineChannel', ''); upd('onlineChannelOther', ''); }
              }}>
              <MenuItem value=""><em>— Not set —</em></MenuItem>
              <MenuItem value="agency">Agency</MenuItem>
              <MenuItem value="online">Online</MenuItem>
              <MenuItem value="call">Call</MenuItem>
              <MenuItem value="walk_in">Walk-in</MenuItem>
              <MenuItem value="other">Other</MenuItem>
            </Select>
          </FormControl>
          {/* มาจาก agency → ค้นชื่อ agency แล้ว tag ผูกเข้ากับ lead (แถวเต็มความกว้าง อ่านชื่อได้ครบ) */}
          {form.leadType === 'agency' && (
            <Autocomplete
              size="small" fullWidth
              blurOnSelect clearOnBlur={false}
              options={agencyOpts}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              value={form.agencyId ? (agencyOpts.find((a) => a.id === form.agencyId) ?? { id: form.agencyId, name: form.agencyName, code: null }) : null}
              onInputChange={(_, v) => searchAgencies(v)}
              onChange={(_, v) => { upd('agencyId', v?.id ?? ''); upd('agencyName', v?.name ?? ''); upd('agencyCode', v?.code ?? ''); }}
              renderOption={(props, o) => (
                <li {...props} key={o.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                  <span style={{ fontWeight: 600 }}>{o.name}</span>
                  {o.code && <span style={{ fontSize: 12, opacity: 0.7 }}>{o.code}</span>}
                </li>
              )}
              slotProps={{ paper: { sx: { minWidth: 360 } } }}
              renderInput={(p) => <TextField {...p} label="Search agency name" placeholder="Type ≥2 chars" />}
            />
          )}
          {form.leadType === 'agency' && form.agencyName && (
            <Stack direction="row" spacing={1} sx={{ alignSelf: 'flex-start' }}>
              <Chip size="small" color="primary" label={`🏢 ${form.agencyName}`} onDelete={() => { upd('agencyId', ''); upd('agencyName', ''); upd('agencyCode', ''); }} />
              {(form as any).agencyCode && <Chip size="small" variant="outlined" label={`Code: ${(form as any).agencyCode}`} />}
            </Stack>
          )}
          {/* Other → กรอกแหล่งที่มาเอง (เก็บใน Source Of Customer) */}
          {form.leadType === 'other' && (
            <TextField label="Please specify source" required value={form.sourceOfCustomer} onChange={(e) => upd('sourceOfCustomer', e.target.value)}
              size="small" fullWidth placeholder="Where did this lead come from?" autoFocus />
          )}
          {/* Online → which channel did the lead contact through? Feeds the CRM 360 channel breakdown. */}
          {form.leadType === 'online' && (
            <>
              <FormControl size="small" fullWidth>
                <InputLabel>Online Channel</InputLabel>
                <Select label="Online Channel" value={form.onlineChannel}
                  onChange={(e) => { const v = e.target.value; upd('onlineChannel', v); if (v !== 'other') upd('onlineChannelOther', ''); }}>
                  <MenuItem value=""><em>— Select channel —</em></MenuItem>
                  {channelOptions(form.onlineChannel).map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
                </Select>
              </FormControl>
              {form.onlineChannel === 'other' && (
                <TextField label="Specify channel" required value={form.onlineChannelOther} onChange={(e) => upd('onlineChannelOther', e.target.value)}
                  size="small" fullWidth placeholder="Which channel did the lead contact through?" autoFocus />
              )}
            </>
          )}

          <Divider textAlign="left"><Typography variant="caption">Contact</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField select label="Title" value={form.title} onChange={(e) => upd('title', e.target.value)} size="small" sx={{ minWidth: 96 }}>
              {TITLE_OPTS.map((t) => <MenuItem key={t} value={t}>{t || '—'}</MenuItem>)}
            </TextField>
            <TextField label="First Name" required value={form.firstName} onChange={(e) => upd('firstName', e.target.value)} fullWidth size="small" autoFocus
              error={!!error && !form.firstName.trim() && !form.companyName.trim()}
              helperText={!!error && !form.firstName.trim() && !form.companyName.trim() ? 'Enter a first name or a company' : undefined} />
            <TextField label="Last Name" value={form.lastName} onChange={(e) => upd('lastName', e.target.value)} fullWidth size="small" />
          </Stack>
          <TextField label="Company (optional)" value={form.companyName} onChange={(e) => upd('companyName', e.target.value)} fullWidth size="small"
            helperText="Leave empty for an individual lead — you can link a company later" />
          <Stack direction="row" spacing={1}>
            <FormControl size="small" fullWidth>
              <InputLabel>Customer State</InputLabel>
              <Select label="Customer State" value={form.primaryType} onChange={(e) => upd('primaryType', e.target.value)}>
                <MenuItem value="lead">Lead</MenuItem>
                <MenuItem value="prospect">Prospect</MenuItem>
                <MenuItem value="customer">Customer</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Customer Type</InputLabel>
              <Select label="Customer Type" value={form.customerType} onChange={(e) => upd('customerType', e.target.value)}>
                <MenuItem value="Business">Business</MenuItem>
                <MenuItem value="Individual">Individual</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Language</InputLabel>
              <Select label="Language" value={form.languageTag} onChange={(e) => upd('languageTag', e.target.value)}>
                {LANGS.map((l) => <MenuItem key={l} value={l}>{l || '—'}</MenuItem>)}
              </Select>
            </FormControl>
          </Stack>
          <ProjectMultiSelect value={form.interestedProjects} onChange={(v) => upd('interestedProjects', v)} />
          <Divider textAlign="left"><Typography variant="caption">Contact Details</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField label="Telephone" value={form.telephone} onChange={(e) => upd('telephone', e.target.value)} size="small" fullWidth />
            <TextField label="Mobile" value={form.mobile} onChange={(e) => upd('mobile', e.target.value)} size="small" fullWidth />
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField label="Email" value={form.email} onChange={(e) => upd('email', e.target.value)} size="small" fullWidth />
            {/* the deal dialog's list of countries; a value saved before that is not on it stays selectable */}
            <Autocomplete size="small" fullWidth
              options={form.nationality && !COUNTRIES.includes(form.nationality) ? [form.nationality, ...COUNTRIES] : COUNTRIES}
              value={form.nationality || null}
              onChange={(_, v) => upd('nationality', v ?? '')}
              renderInput={(p) => <TextField {...p} label="Nationality" />} />
          </Stack>
          <TextField label="National ID / Tax ID" value={form.nationalId} onChange={(e) => upd('nationalId', e.target.value)}
            size="small" fullWidth error={!!dup?.nationalIdTaken}
            helperText={dup?.nationalIdTaken ? 'Already registered — must be unique' : 'ID card / Tax ID — must not duplicate an existing record'} />
          {!isAgencySupport && (
          <FormControl size="small" fullWidth>
            <InputLabel>Funnel Stage</InputLabel>
            <Select label="Funnel Stage" value={form.reportStatus} onChange={(e) => upd('reportStatus', e.target.value)}>
              <MenuItem value=""><em>— Not set —</em></MenuItem>
              {REPORT_STATUS_OPTS.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
            </Select>
          </FormControl>
          )}

          {/* General Note — first entry of the shared per-lead note thread (visible to all members) */}
          <Divider textAlign="left"><Typography variant="caption">General Note</Typography></Divider>
          <TextField label="General Note" size="small" fullWidth multiline minRows={3}
            value={form.note} onChange={(e) => upd('note', e.target.value)}
            placeholder="Add a note about this lead — shared with the team in the General Note thread…" />
          {form.note.trim() && <ChannelPicker value={form.noteChannel} onChange={(v) => upd('noteChannel', v)} required size="small" />}

          {/* Photo Evidence — e.g. SNS conversation screenshots. Stored privately; shown in the lead's Photo Evidence tab. */}
          <Divider textAlign="left"><Typography variant="caption">Photo report</Typography></Divider>
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button size="small" variant="outlined" startIcon={<AddPhotoAlternateIcon />}
                onClick={() => photoInput.current?.click()} disabled={photoRoom === 0}>
                Add photos
              </Button>
              <Typography variant="caption" color={photoRoom === 0 ? 'warning.main' : 'text.secondary'}>
                Photos ({photoTotal}/{PHOTO_MAX})
              </Typography>
            </Stack>
            <input ref={photoInput} type="file" accept={PHOTO_ACCEPT} multiple hidden onChange={pickPhotos} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              JPG / PNG / WEBP, up to 2 MB each (e.g. screenshots of the online conversation).
            </Typography>
            {photoErr && <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 0.5 }}>{photoErr}</Typography>}
            {(saved.length > 0 || photos.length > 0) && (
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 1, mt: 1 }}>
                {/* already saved on this customer */}
                {saved.map((s) => (
                  <Box key={s.id} sx={{ position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                    <Box sx={{ position: 'absolute', inset: 0 }}><AuthPhoto recordId={s.id} /></Box>
                    <IconButton size="small" aria-label={`Delete saved photo ${s.data?.name ?? ''}`} disabled={photoBusy} onClick={() => deleteSaved(s)}
                      sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(0,0,0,0.45)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.65)' } }}>
                      <CloseRoundedIcon sx={{ fontSize: 14 }} />
                    </IconButton>
                  </Box>
                ))}
                {/* picked just now — uploaded when the customer is saved */}
                {photos.map((p) => (
                  <Box key={p.url} sx={{ position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px dashed', borderColor: 'primary.light' }}>
                    <Box component="img" src={p.url} alt={p.file.name} sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                    <IconButton size="small" aria-label={`Remove photo ${p.file.name}`} onClick={() => removePhoto(p.url)}
                      sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(0,0,0,0.45)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.65)' } }}>
                      <CloseRoundedIcon sx={{ fontSize: 14 }} />
                    </IconButton>
                  </Box>
                ))}
              </Box>
            )}
          </Box>

          {!isAgencySupport && (<>
          <Divider textAlign="left"><Typography variant="caption">Lead Qualification</Typography></Divider>
          <Stack direction="row" spacing={1}>
            {/* Budget is a range (owner, 2026-09-29). An old free-text budget stays selectable as the current
                value, so saving the form without touching it never loses what was typed. */}
            <TextField select label="Budget" value={form.qualBudget} onChange={(e) => upd('qualBudget', e.target.value)} size="small" fullWidth
              helperText={form.qualBudget && !isBudgetBand(form.qualBudget) ? 'Typed before ranges existed — please pick a range' : undefined}>
              <MenuItem value=""><em>— Not set —</em></MenuItem>
              {form.qualBudget && !isBudgetBand(form.qualBudget) && <MenuItem value={form.qualBudget}>As typed: {form.qualBudget}</MenuItem>}
              {BUDGET_BANDS.map((b) => <MenuItem key={b} value={b}>{b}</MenuItem>)}
            </TextField>
            <TextField label="Project" value={form.qualProject} onChange={(e) => upd('qualProject', e.target.value)} size="small" fullWidth />
          </Stack>
          <Stack direction="row" spacing={1}>
            <FormControl size="small" fullWidth>
              <InputLabel>Unit Type</InputLabel>
              <Select label="Unit Type" value={form.qualUnitType} onChange={(e) => upd('qualUnitType', e.target.value)}>
                {UNIT_TYPES.map((u) => <MenuItem key={u} value={u}>{u || '—'}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Timeline</InputLabel>
              <Select label="Timeline" value={form.qualTimeline} onChange={(e) => upd('qualTimeline', e.target.value)}>
                {TIMELINE_OPTS.map((o) => <MenuItem key={o.k} value={o.k}>{o.l}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>Purchase Purpose</InputLabel>
              <Select label="Purchase Purpose" value={form.qualPurpose} onChange={(e) => upd('qualPurpose', e.target.value)}>
                {PURPOSE_OPTS.map((o) => <MenuItem key={o.k} value={o.k}>{o.l}</MenuItem>)}
              </Select>
            </FormControl>
          </Stack>
          </>)}

          {!isAgencySupport && (<>
          <Divider textAlign="left"><Typography variant="caption">Grouping</Typography></Divider>
          <Stack direction="row" spacing={1}>
            <TextField label="Source Of Customer" value={form.sourceOfCustomer} onChange={(e) => upd('sourceOfCustomer', e.target.value)} size="small" fullWidth />
            <TextField label="Interested In" value={form.interestedIn} onChange={(e) => upd('interestedIn', e.target.value)} size="small" fullWidth />
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField label="Language" value={form.classification} onChange={(e) => upd('classification', e.target.value)} size="small" fullWidth />
            <TextField label="Group" value={form.group} onChange={(e) => upd('group', e.target.value)} size="small" fullWidth />
          </Stack>
          {/* Tags. This used to be `options={[]}` — a free-text field that suggested nothing, which
              is how the same tag came to exist as "Walk-in", "walk in" and "WALK IN". It now offers
              the shared vocabulary (Settings → Tags) in each tag's own colour, while still letting
              somebody type a new one: the server folds whatever arrives to one canonical spelling. */}
          <Autocomplete
            multiple freeSolo
            options={tagOptions.map((t) => t.label)}
            value={form.tags}
            onChange={(_, v) => upd('tags', [...new Set(v.map((s) => String(s).replace(/\s+/g, ' ').trim()).filter(Boolean))])}
            renderOption={(props, option) => (
              <li {...props} key={option}><TagChip label={option} color={tagColor(option)} /></li>
            )}
            renderTags={(val, getTagProps) => val.map((o, i) => {
              const { key, ...rest } = getTagProps({ index: i });
              return <TagChip key={key} label={o} color={tagColor(o)} chipProps={rest} />;
            })}
            renderInput={(p) => (
              <TextField {...p} label="Tags" size="small" placeholder="Choose or type a tag" />
            )}
          />
          </>)}
          <Divider textAlign="left"><Typography variant="caption">Assignment</Typography></Divider>
          <FormControl size="small" fullWidth>
            <InputLabel>Sales</InputLabel>
            <Select multiple label="Sales" value={form.ownerIds} onChange={(e) => upd('ownerIds', e.target.value)}
              renderValue={(sel) => (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {(sel as string[]).map((v) => <Chip key={v} size="small" label={employees.find((e) => e.id === v)?.name ?? v} />)}
                </Box>
              )}>
              {employees.map((e) => (
                <MenuItem key={e.id} value={e.id}>
                  <Checkbox checked={form.ownerIds.includes(e.id)} size="small" sx={{ py: 0.25 }} />
                  <ListItemText primary={`${e.name} (${e.code})`} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" fullWidth>
            <InputLabel>Closer</InputLabel>
            <Select multiple label="Closer" value={form.closerIds} onChange={(e) => upd('closerIds', e.target.value)}
              renderValue={(sel) => (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {(sel as string[]).map((v) => <Chip key={v} size="small" color="secondary" label={employees.find((e) => e.id === v)?.name ?? v} />)}
                </Box>
              )}>
              {employees.map((e) => (
                <MenuItem key={e.id} value={e.id}>
                  <Checkbox checked={form.closerIds.includes(e.id)} size="small" sx={{ py: 0.25 }} />
                  <ListItemText primary={`${e.name} (${e.code})`} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>
      </DialogContent>
      <DialogActions>
        {!editing && (
          <FormControlLabel sx={{ mr: 'auto', ml: 1 }}
            control={<Checkbox size="small" checked={atOffice} onChange={(e) => setAtOffice(e.target.checked)} />}
            label={<Typography variant="body2">The customer is at the office now</Typography>} />
        )}
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" onClick={save}
          disabled={busy || (!form.firstName.trim() && !form.companyName.trim())
            || (!!dup?.blocked && !ovSent) || !!dup?.nationalIdTaken}>
          {editing ? 'Save' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
    {/* the customer is saved; closing the visit form without saving it leaves them as they are */}
    <OfficeVisitDialog open={!!visitFor} prefill={visitFor} onClose={onClose} onSaved={onSaved} />
    </>
  );
}
