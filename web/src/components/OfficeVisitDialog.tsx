import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField, Stack,
  Autocomplete, ToggleButton, ToggleButtonGroup, Box, Typography, IconButton,
  CircularProgress, Alert, Chip, Grid, Divider, MenuItem,
  Accordion, AccordionSummary, AccordionDetails,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import PhotoLibraryRoundedIcon from '@mui/icons-material/PhotoLibraryRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../api/client';
import { officeVisitsApi, OfficeVisitPhoto, OfficeVisit, OfficeVisitHistory, PURPOSES, ENTRY_TYPES, ENTRY_KEYS, PICKABLE_LOCATIONS, CUSTOMER_KINDS, BROUGHT_CUSTOMER, INTERESTED_QUOTA, channelOptions, ONLINE_CHANNEL_KEYS, HEARD_CHANNELS } from '../api/officeVisits'
import { NEXT_PLAN_STATUSES, PurchasedUnit, isOldCustomerVisit } from '../api/officeVisits';
import OldCustomerVisitSection, { FollowUpAnswer } from './OldCustomerVisitSection';
import RecordChat from './RecordChat';
import { useAuth } from '../auth/AuthContext';
import { formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import ProjectMultiSelect from './ProjectMultiSelect';
import { PROJECTS_PRESENTED } from '../utils/projectsPresented';
import { PROJECTS } from '../api/projects';

interface AgencyOpt { id: string; name: string; code?: string }
interface UserOpt { id: string; name: string }
interface StaffOpt { id: string; name: string; position?: string | null }

const MAX_PHOTOS = 10;

export interface OfficeVisitPrefill {
  leadId?: string; customerName?: string; customerPhone?: string;
  agencyId?: string; agencyName?: string; agencyCode?: string;
  saleId?: string; saleName?: string;
  sales?: { id: string; name: string }[]; // the lead's assigned Sales (User ids) — carried onto the visit
  interestedProjects?: string[];
  leadType?: string;        // when 'online' → the visit is prefilled as an Online visit
  onlineChannel?: string;   // the lead's contact platform, carried onto the visit
}
export default function OfficeVisitDialog({
  open, onClose, onSaved, presetAgencyId, editFor, prefill,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  presetAgencyId?: string;
  editFor?: OfficeVisit | null;
  prefill?: OfficeVisitPrefill | null;
}) {
  const { user } = useAuth();
  const [agencyOpts, setAgencyOpts] = useState<AgencyOpt[]>([]);
  const [userOpts, setUserOpts] = useState<UserOpt[]>([]);
  const [agency, setAgency] = useState<AgencyOpt | null>(null);
  const [sales, setSales] = useState<UserOpt[]>([]); // multi-assignee Sales owners
  const [closer, setCloser] = useState<UserOpt | null>(null);
  // the agent at the agency who was actually met - the column has always been there
  const [agencyStaff, setAgencyStaff] = useState<StaffOpt | null>(null);
  const [staffOpts, setStaffOpts] = useState<StaffOpt[]>([]);
  const [nextPlanStatus, setNextPlanStatus] = useState('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [entryType, setEntryType] = useState(''); // walk_in | agency_brings | repeat_customer | agency — ต้องเลือกก่อน
  const [purposes, setPurposes] = useState<string[]>([]);
  const [location, setLocation] = useState('office');
  const [locationDetail, setLocationDetail] = useState(''); // when location = project → the selected project
  const [note, setNote] = useState(''); // "Discussion Topics" free-text (stored in OfficeVisit.note)
  const [result, setResult] = useState('');
  const [problemHelp, setProblemHelp] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextVisitDate, setNextVisitDate] = useState(''); // Next Plan Date — yyyy-mm-dd (column: next_visit_date)
  const [nextVisitTime, setNextVisitTime] = useState(''); // and its time, HH:MM: the follow-up rings then
  const [customerKind, setCustomerKind] = useState(''); // Customer visit → new | existing
  const [broughtCustomer, setBroughtCustomer] = useState(''); // Agency visit → yes | no
  const [onlineChannel, setOnlineChannel] = useState('');       // Online visit → contact platform (canonical key or 'other')
  const [onlineChannelOther, setOnlineChannelOther] = useState(''); // free text when 'other'
  const [newAgencyName, setNewAgencyName] = useState('');       // New Agency visit → prospective agency name (free text)
  const [heardChannels, setHeardChannels] = useState<string[]>([]); // New Agency visit → how did you hear about us (multi)
  const [interestedProjects, setInterestedProjects] = useState<string[]>([]);
  const [interestedQuota, setInterestedQuota] = useState('');
  const [history, setHistory] = useState<OfficeVisitHistory[]>([]);
  const [photos, setPhotos] = useState<OfficeVisitPhoto[]>([]);
  const [leadId, setLeadId] = useState<string | undefined>(undefined);
  // Old Customer report (Walk-in Customer + Old Customer). The Visit Report is `note`, the follow-up
  // details / date / status are `nextAction` / `nextVisitDate` / `nextPlanStatus` above.
  const [purchasedUnit, setPurchasedUnit] = useState<PurchasedUnit | null>(null);
  const [customerPurposes, setCustomerPurposes] = useState<string[]>([]);
  const [customerPurposeOther, setCustomerPurposeOther] = useState('');
  const [followUp, setFollowUp] = useState<FollowUpAnswer>('');
  const [followUpBy, setFollowUpBy] = useState<UserOpt | null>(null);

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  // Unsaved-changes guard: snapshot of every input, compared with the values the form opened with.
  const formValue = {
    customerName, customerPhone, entryType, purposes, location, locationDetail, note, result,
    problemHelp, nextAction, nextVisitDate, nextVisitTime,
    customerKind, broughtCustomer, onlineChannel, onlineChannelOther, newAgencyName, heardChannels,
    interestedProjects, interestedQuota, photos, agency, sales,
    closer, agencyStaff, nextPlanStatus,
    purchasedUnit, customerPurposes, customerPurposeOther, followUp, followUpBy,
  };
  const formSnap = JSON.stringify(formValue);
  const [resetTick, setResetTick] = useState(0);
  const [baseline, setBaseline] = useState<{ tick: number; snap: string } | null>(null);
  // capture the baseline on the render AFTER the open-reset has applied its values
  useEffect(() => {
    if (open && resetTick > 0 && baseline?.tick !== resetTick) setBaseline({ tick: resetTick, snap: formSnap });
  }, [open, resetTick, formSnap, baseline]);
  const dirty = !!baseline && baseline.tick === resetTick && baseline.snap !== formSnap;
  const guard = useUnsavedGuard(open && dirty);
  // Draft only for a brand-new visit (not edits, not a lead conversion that carries its own prefill)
  const draftable = !editFor && !prefill;
  const draft = useDraft<typeof formValue>(draftable ? 'office-visit-new' : null, formValue, open && draftable && dirty);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = open && draftable && !draftHandled && !!draft.saved;
  const restoreDraft = (d: typeof formValue) => {
    setCustomerName(d.customerName ?? ''); setCustomerPhone(d.customerPhone ?? ''); setEntryType(d.entryType ?? '');
    setPurposes(d.purposes ?? []); setLocation(d.location ?? 'office'); setLocationDetail(d.locationDetail ?? '');
    setNote(d.note ?? ''); setResult(d.result ?? ''); setNextVisitDate(d.nextVisitDate ?? ''); setNextVisitTime(d.nextVisitTime ?? '');
    setProblemHelp(d.problemHelp ?? ''); setNextAction(d.nextAction ?? '');
    setCustomerKind(d.customerKind ?? ''); setBroughtCustomer(d.broughtCustomer ?? '');
    setOnlineChannel(d.onlineChannel ?? ''); setOnlineChannelOther(d.onlineChannelOther ?? '');
    setNewAgencyName(d.newAgencyName ?? ''); setHeardChannels(d.heardChannels ?? []);
    setInterestedProjects(d.interestedProjects ?? []); setInterestedQuota(d.interestedQuota ?? '');
    setPhotos(d.photos ?? []); setAgency(d.agency ?? null); setSales(d.sales ?? []);
    setCloser(d.closer ?? null); setAgencyStaff(d.agencyStaff ?? null);
    setNextPlanStatus(d.nextPlanStatus ?? '');
    setPurchasedUnit(d.purchasedUnit ?? null); setCustomerPurposes(d.customerPurposes ?? []);
    setCustomerPurposeOther(d.customerPurposeOther ?? ''); setFollowUp(d.followUp ?? ''); setFollowUpBy(d.followUpBy ?? null);
  };

  const searchAgencies = useCallback(async (q: string) => {
    try {
      const r = await api.get<AgencyOpt[] | { items: AgencyOpt[] }>(`/agencies?q=${encodeURIComponent(q)}&limit=30`);
      const data = r.data as any;
      setAgencyOpts(Array.isArray(data) ? data : data?.items ?? []);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    if (!open) return;
    searchAgencies('');
    // names-only picker list, callable by every signed-in user (`/users` is admin-only).
    // This dialog opens from My Day, which is where the refusals were loudest: 37 in one day.
    api.get<UserOpt[]>('/users/options')
      .then((r) => setUserOpts(r.data ?? []))
      .catch(() => {});
  }, [open, searchAgencies]);

  // The agency's own people. Reloaded when the agency changes, and the choice is cleared with
  // it - keeping a name from the previous agency would attribute the visit to the wrong person.
  useEffect(() => {
    if (!agency?.id) { setStaffOpts([]); setAgencyStaff(null); return; }
    let alive = true;
    api.get<StaffOpt[]>(`/agencies/${agency.id}/staff`)
      .then((r) => { if (alive) setStaffOpts(Array.isArray(r.data) ? r.data : []); })
      .catch(() => { if (alive) setStaffOpts([]); });
    return () => { alive = false; };
  }, [agency?.id]);

  // reset + preset on open (แก้ไข → เติมค่าจาก editFor)
  useEffect(() => {
    if (!open) return;
    setError('');
    if (editFor) {
      setCustomerName(editFor.customerName ?? ''); setCustomerPhone(editFor.customerPhone ?? '');
      const parts = (editFor.purpose ?? '').split(',').map((x: string) => x.trim()).filter(Boolean);
      setEntryType(parts.find((p) => ENTRY_KEYS.includes(p)) ?? '');
      setPurposes(parts.filter((p) => !ENTRY_KEYS.includes(p))); setLocation(editFor.location ?? 'office');
      setLocationDetail(editFor.locationDetail ?? '');
      setNote(editFor.note ?? ''); setResult(editFor.result ?? '');
      setProblemHelp(editFor.problemHelp ?? ''); setNextAction(editFor.nextAction ?? '');
      setNextPlanStatus(editFor.nextPlanStatus ?? '');
      setCloser(editFor.closerId ? { id: editFor.closerId, name: editFor.closerName ?? '' } : null);
      setAgencyStaff(editFor.agencyStaffId
        ? { id: editFor.agencyStaffId, name: editFor.agencyStaffName ?? '', position: editFor.agencyStaffPosition ?? null }
        : null);
      setNextVisitDate(editFor.nextVisitDate ? String(editFor.nextVisitDate).slice(0, 10) : '');
      setNextVisitTime(editFor.nextVisitTime ?? '');
      setCustomerKind(editFor.customerKind ?? ''); setBroughtCustomer(editFor.broughtCustomer ?? '');
      // Online channel: known key → dropdown; any other stored value → free-text "Other"
      setOnlineChannel(editFor.onlineChannel ? (ONLINE_CHANNEL_KEYS.has(editFor.onlineChannel) ? editFor.onlineChannel : 'other') : '');
      setOnlineChannelOther(editFor.onlineChannel && !ONLINE_CHANNEL_KEYS.has(editFor.onlineChannel) ? editFor.onlineChannel : '');
      setNewAgencyName(editFor.newAgencyName ?? '');
      setHeardChannels(Array.isArray(editFor.heardChannels) ? editFor.heardChannels : []);
      setInterestedProjects(Array.isArray(editFor.interestedProjects) ? editFor.interestedProjects : []);
      setInterestedQuota(editFor.interestedQuota ?? '');
      officeVisitsApi.history(editFor.id).then(setHistory).catch(() => setHistory([]));
      setPhotos(Array.isArray(editFor.photos) ? editFor.photos : []);
      setAgency(editFor.agencyId ? { id: editFor.agencyId, name: editFor.agencyName ?? '', code: editFor.agencyCode ?? undefined } : null);
      setSales(
        Array.isArray(editFor.saleIds) && editFor.saleIds.length
          ? editFor.saleIds.map((id, i) => ({ id, name: editFor.saleNames?.[i] ?? '' }))
          : (editFor.saleId ? [{ id: editFor.saleId, name: editFor.saleName ?? '' }] : []),
      );
      setLeadId(editFor.leadId ?? undefined);
      // Old Customer report — `purchasedUnit` comes back only for an old-customer visit that names one
      setPurchasedUnit(editFor.purchasedUnit ?? null);
      setCustomerPurposes(Array.isArray(editFor.customerPurposes) ? editFor.customerPurposes : []);
      setCustomerPurposeOther(editFor.customerPurposeOther ?? '');
      // A visit from before this report was never asked; one that already has a Next Plan clearly
      // had a follow-up, so it opens on Yes with that plan in place rather than blank.
      setFollowUp(editFor.followUpRequired === true ? 'yes' : editFor.followUpRequired === false ? 'no'
        : (editFor.nextAction ? 'yes' : ''));
      setFollowUpBy(editFor.followUpResponsibleId
        ? { id: editFor.followUpResponsibleId, name: editFor.followUpResponsibleName ?? '' }
        : null);
    } else {
      // Convert from Lead → เติมข้อมูลอัตโนมัติ (prefill) ไม่งั้นเป็นฟอร์มเปล่า
      setCustomerName(prefill?.customerName ?? ''); setCustomerPhone(prefill?.customerPhone ?? '');
      // Convert of an ONLINE lead → prefill Visit Type = Online and carry the lead's platform (editable)
      const fromOnlineLead = prefill?.leadType === 'online';
      setEntryType(fromOnlineLead ? 'online' : ''); setPurposes([]); setLocation('office'); setLocationDetail('');
      setNote(''); setResult(''); setNextVisitDate(''); setNextVisitTime('');
      setCustomerKind(''); setBroughtCustomer(''); setPhotos([]);
      setOnlineChannel(fromOnlineLead && prefill?.onlineChannel ? (ONLINE_CHANNEL_KEYS.has(prefill.onlineChannel) ? prefill.onlineChannel : 'other') : '');
      setOnlineChannelOther(fromOnlineLead && prefill?.onlineChannel && !ONLINE_CHANNEL_KEYS.has(prefill.onlineChannel) ? prefill.onlineChannel : '');
      setNewAgencyName(''); setHeardChannels([]);
      setInterestedProjects(Array.isArray(prefill?.interestedProjects) ? prefill.interestedProjects : []);
      setInterestedQuota(''); setHistory([]);
      setAgency(prefill?.agencyId ? { id: prefill.agencyId, name: prefill.agencyName ?? '', code: prefill.agencyCode } : null);
      // Sales: carry the lead's assigned owners (all of them); only fall back to the current user if the lead has none.
      setSales(
        prefill?.sales?.length ? prefill.sales
        : prefill?.saleId ? [{ id: prefill.saleId, name: prefill.saleName ?? '' }]
        : (user ? [{ id: user.id, name: user.name }] : []),
      );
      setLeadId(prefill?.leadId ?? undefined);
      // a fresh form: the follow-up of the visit saved before must not ride into this one
      setPurchasedUnit(null); setCustomerPurposes([]); setCustomerPurposeOther('');
      setFollowUp(''); setFollowUpBy(null); setNextAction(''); setNextPlanStatus('');
    }
    setResetTick((n) => n + 1);
  }, [open, user, editFor]);

  useEffect(() => {
    if (open && presetAgencyId && agencyOpts.length) {
      const found = agencyOpts.find((a) => a.id === presetAgencyId);
      if (found) setAgency(found);
    }
  }, [open, presetAgencyId, agencyOpts]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) { setError(`You can attach up to ${MAX_PHOTOS} photos`); return; }
    setUploading(true); setError('');
    try {
      const pick = Array.from(files).slice(0, room);
      const uploaded = await Promise.all(pick.map((f) => officeVisitsApi.uploadPhoto(f)));
      setPhotos((prev) => [...prev, ...uploaded]);
    } catch {
      setError('Failed to upload photos');
    } finally {
      setUploading(false);
      if (cameraRef.current) cameraRef.current.value = '';
      if (galleryRef.current) galleryRef.current.value = '';
    }
  };

  const removePhoto = (i: number) => setPhotos((prev) => prev.filter((_, idx) => idx !== i));

  // Walk-in Customer + Old Customer → the "Existing Customer Visit Report" section (2026-12-03).
  const isOld = entryType === 'old_customer' && customerKind === 'existing';
  // This visit was an old customer's and named its unit: switching it away must drop the unit too.
  const hadOwnUnit = !!editFor && isOldCustomerVisit(editFor) && !!editFor.bookingId;

  // Report completion = ≥1 Purpose + Discussion Topics + Result (Interested Project/Quota + Next Appt optional).
  // Drives the live hint; the server derives the actual Pending/Completed status from the same fields.
  // An old customer: ≥1 purpose + the Visit Report (which holds what Result would) — old-customer.rules.ts.
  const reportMissing = (isOld
    ? [
      !customerPurposes.length && !purposes.length && 'Purpose of Visit',
      !note.trim() && 'Visit Report',
    ]
    : [
      !purposes.length && 'Purpose of Visit',
      !note.trim() && 'Discussion Topics',
      !result.trim() && 'Result',
    ]).filter(Boolean) as string[];
  const reportDone = reportMissing.length === 0;
  /**
   * The save that finishes the report needs its follow-up, day and time (owner, 2026-12-08), as on an
   * activity. A visit already finished can still be corrected without one, and "Follow-up Required: No"
   * of an old customer stays an answer. The server asks the same (visit-follow-up.rules.ts).
   */
  const followUpNeeded = reportDone && editFor?.status !== 'completed' && !(isOld && followUp === 'no');
  const followUpKept = !!editFor?.nextVisitTime && nextVisitTime === editFor.nextVisitTime && nextVisitDate === String(editFor.nextVisitDate ?? '').slice(0, 10);
  const followUpSet = followUpKept || (nextVisitDate > businessToday() && !!nextVisitTime);

  // New / existing customer: required for a Walk-in and a Direct Call (their CRM 360 lanes split on it);
  // asked, not required, for an Online visit and for the customer an agency brings.
  const kindRequired = entryType === 'old_customer' || entryType === 'direct_call';
  const asksKind = kindRequired || entryType === 'online'
    || ((entryType === 'agency_appointment' || entryType === 'agency_no_appointment') && broughtCustomer === 'yes');

  const save = async () => {
    if (!entryType) { setError('Please choose the Visit Type first (Walk-in Customer / Agency with Appointment / Agency without Appointment / New Agency Visit / Online / Direct Call)'); return; }
    if (!customerName.trim()) { setError('Please enter the visitor name'); return; }
    if (entryType === 'new_agency' && !newAgencyName.trim()) { setError('Please enter the new agency name'); return; }
    // Visit-Type sub-choice is mandatory (feeds the CRM 360 breakdowns): Walk-in → New/Old,
    // Agency with/without appointment → Bring/Not-bring customer.
    if (kindRequired && !customerKind) { setError('Please select New Customer or Old Customer'); return; }
    if ((entryType === 'agency_appointment' || entryType === 'agency_no_appointment') && !broughtCustomer) {
      setError('Please select whether the agency brought a customer'); return;
    }
    if (entryType === 'online' && !(onlineChannel === 'other' ? onlineChannelOther.trim() : onlineChannel)) {
      setError('Please select the online channel (platform)'); return;
    }
    if (location === 'project' && !locationDetail) { setError('Please select a project for the Project location'); return; }
    if (isOld) {
      if (customerPurposes.includes('other') && !customerPurposeOther.trim()) { setError('Please describe the other purpose of the visit'); return; }
      if (!note.trim()) { setError('Please write the Visit Report / Details'); return; }
      if (!followUp) { setError('Please answer Follow-up Required — Yes or No'); return; }
      if (followUp === 'yes') {
        if (!nextAction.trim()) { setError('Please enter the follow-up details'); return; }
        if (!followUpBy) { setError('Please choose the person responsible for the follow-up'); return; }
        if (!nextVisitDate) { setError('Please choose the follow-up date'); return; }
      }
    }
    if (followUpNeeded && !followUpSet) { setError('Choose the follow-up date (from tomorrow) and time to finish the report'); return; }
    const followUpYes = isOld && followUp === 'yes';
    setSaving(true); setError('');
    try {
      const payload = {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || undefined,
        // A New Agency Visit is a prospective agency not yet in the master list → no agencyId link
        agencyId: entryType === 'new_agency' ? undefined : agency?.id,
        saleIds: sales.map((s) => s.id),
        purpose: [entryType, ...purposes].join(','), location,
        locationDetail: location === 'project' ? (locationDetail || undefined) : null,
        leadId: leadId || undefined,
        note: note.trim() || undefined,
        result: result.trim() || undefined,
        problemHelp: problemHelp.trim() || undefined,
        nextPlanStatus: nextPlanStatus || undefined,
        closerId: closer?.id ?? null,
        agencyStaffId: agencyStaff?.id ?? null,
        nextAction: nextAction.trim() || undefined,
        nextVisitDate: nextVisitDate || undefined,
        nextVisitTime: nextVisitTime || undefined,
        // sub-choice belongs to the chosen Visit Type: new/old for a Customer visit, bring/not-bring for an Agency visit
        // asked → sent (or left as stored when blank); not asked for this type → cleared
        customerKind: asksKind ? (customerKind || undefined) : null,
        broughtCustomer: (entryType === 'agency_appointment' || entryType === 'agency_no_appointment') ? (broughtCustomer || undefined) : undefined,
        onlineChannel: entryType === 'online'
          ? (onlineChannel === 'other' ? (onlineChannelOther.trim() || undefined) : (onlineChannel || undefined))
          : null,
        newAgencyName: entryType === 'new_agency' ? (newAgencyName.trim() || undefined) : undefined,
        heardChannels: entryType === 'new_agency' ? heardChannels : undefined,
        interestedProjects,
        interestedQuota: interestedQuota || undefined,
        photos,
        // status is DERIVED on the server from the report fields (≥1 Purpose + Discussion Topics + Result),
        // not sent by the client — Agency Support can save a header-only assignment without being blocked.
        // Old Customer report: the unit, purposes and follow-up. "No" clears the follow-up; any other
        // visit sends none of it (the server clears it there too) and drops a unit it no longer shows.
        ...(isOld
          ? {
            bookingId: purchasedUnit?.bookingId ?? null,
            customerPurposes,
            customerPurposeOther: customerPurposes.includes('other') ? customerPurposeOther.trim() : null,
            followUpRequired: followUp === 'yes',
            followUpResponsibleId: followUpYes ? followUpBy?.id ?? null : null,
          }
          : (hadOwnUnit ? { bookingId: null } : {})),
      };
      // An old customer's Next Plan IS their follow-up: "No" clears it (null), "Yes" defaults to
      // Planned. Every other visit sends exactly the lines above, as it always did.
      if (isOld) {
        Object.assign(payload, {
          nextAction: followUpYes ? nextAction.trim() : null,
          nextVisitDate: followUpYes ? nextVisitDate : null,
          nextVisitTime: followUpYes ? (nextVisitTime || null) : null,
          nextPlanStatus: followUpYes ? (nextPlanStatus || 'planned') : null,
        });
      }
      if (editFor) await officeVisitsApi.update(editFor.id, payload);
      else { await officeVisitsApi.create(payload); if (draftable) draft.clear(); }
      onSaved?.();
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.message ?? 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : guard(onClose)} fullWidth maxWidth={false} PaperProps={{ sx: { width: '100%', maxWidth: 780 } }}>
      <DialogTitle sx={{ pr: 6 }}>
        {editFor ? '🏢 Edit Office Visit' : '🏢 Office Visit'}
        <IconButton aria-label="Close" onClick={guard(onClose)} sx={{ position: 'absolute', right: 8, top: 8 }} disabled={saving}>
          <CloseRoundedIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.2} mt={0.5}>
          {showRestore && (
            <Alert severity="info"
              action={<>
                <Button color="inherit" size="small" onClick={() => { if (draft.saved) restoreDraft(draft.saved); setDraftHandled(true); }}>Restore</Button>
                <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
              </>}>
              You have an unsaved office visit draft from before.
            </Alert>
          )}
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

          {/* Visit type — how the customer arrived (exactly one, required) */}
          <Box>
            <Typography variant="subtitle2" gutterBottom>Visit Type <Typography component="span" variant="caption" color="text.secondary">(select one)</Typography></Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {ENTRY_TYPES.map((p) => {
                const on = entryType === p.key;
                return (
                  <Chip
                    key={p.key}
                    label={`${p.emoji} ${p.label}`}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    onClick={() => { setEntryType(on ? '' : p.key); setCustomerKind(''); setBroughtCustomer(''); setOnlineChannel(''); setOnlineChannelOther(''); setNewAgencyName(''); setHeardChannels([]); }}
                    sx={{ fontWeight: on ? 700 : 400 }}
                  />
                );
              })}
            </Box>
            {/* Visit-Type sub-choice: Customer → new/old · Agency (with/without appt) → bring/not-bring · Online → none */}
            {(entryType === 'agency_appointment' || entryType === 'agency_no_appointment') && (
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>Did the agency bring a customer?</Typography>
                <ToggleButtonGroup size="small" exclusive value={broughtCustomer} onChange={(_, v) => { setBroughtCustomer(v ?? ''); if (v !== 'yes') setCustomerKind(''); }}>
                  {BROUGHT_CUSTOMER.map((b) => <ToggleButton key={b.key} value={b.key}>{b.label}</ToggleButton>)}
                </ToggleButtonGroup>
              </Box>
            )}
            {/* New or existing customer — Walk-in and Direct Call must say; Online and an agency's customer may */}
            {asksKind && (
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                  New or old customer?{kindRequired ? '' : ' (optional)'}
                </Typography>
                <ToggleButtonGroup size="small" exclusive value={customerKind} onChange={(_, v) => setCustomerKind(v ?? '')}>
                  {CUSTOMER_KINDS.map((c) => <ToggleButton key={c.key} value={c.key}>{c.label}</ToggleButton>)}
                </ToggleButtonGroup>
              </Box>
            )}
            {/* Online visit → which platform the customer contacted from (same list as Lead Registration; mandatory) */}
            {entryType === 'online' && (
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>Online channel (platform)?</Typography>
                <TextField select size="small" fullWidth value={onlineChannel}
                  onChange={(e) => { const v = e.target.value; setOnlineChannel(v); if (v !== 'other') setOnlineChannelOther(''); }}>
                  <MenuItem value=""><em>— Select platform —</em></MenuItem>
                  {channelOptions(onlineChannel).map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
                </TextField>
                {onlineChannel === 'other' && (
                  <TextField size="small" fullWidth sx={{ mt: 1 }} label="Specify platform *" value={onlineChannelOther}
                    onChange={(e) => setOnlineChannelOther(e.target.value)} placeholder="Which platform did the customer contact from?" />
                )}
              </Box>
            )}
          </Box>

          <TextField label="Visitor Name *" value={customerName} onChange={(e) => setCustomerName(e.target.value)} fullWidth size="small" />
          <TextField label="Phone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} fullWidth size="small" />

          {/* New Agency Visit: a prospective agency (not in the master list) → free-text name + how they heard.
              Every other type keeps the master-agency picker. */}
          {entryType === 'new_agency' ? (
            <>
              <TextField label="New Agency Name *" value={newAgencyName} onChange={(e) => setNewAgencyName(e.target.value)}
                fullWidth size="small" placeholder="Name of the agency visiting for the first time" />
              <Autocomplete
                multiple
                options={HEARD_CHANNELS}
                value={heardChannels}
                onChange={(_, v) => setHeardChannels(v)}
                renderInput={(p) => <TextField {...p} label="How did you hear about us?" size="small" />}
              />
            </>
          ) : (
            <Autocomplete
              options={agencyOpts}
              value={agency}
              onChange={(_, v) => setAgency(v)}
              onInputChange={(_, v) => searchAgencies(v)}
              getOptionLabel={(o) => o.code ? `${o.name} (${o.code})` : o.name}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              renderInput={(p) => <TextField {...p} label="Agency" size="small" />}
            />
          )}

          <Autocomplete
            multiple
            options={userOpts}
            value={sales}
            onChange={(_, v) => setSales(v)}
            getOptionLabel={(o) => o.name}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            renderInput={(p) => <TextField {...p} label="Sales (owner) — assign one or more" size="small" />}
          />

          <Autocomplete
            options={userOpts}
            value={closer}
            onChange={(_, v) => setCloser(v)}
            getOptionLabel={(o) => o.name}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            renderInput={(p) => <TextField {...p} label="Closer" size="small" />}
          />

          {/* Who at the agency was met. Empty, and disabled, until an agency is chosen. */}
          <Autocomplete
            options={staffOpts}
            value={agencyStaff}
            disabled={!agency}
            onChange={(_, v) => setAgencyStaff(v)}
            getOptionLabel={(o) => (o.position ? `${o.name} · ${o.position}` : o.name)}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            noOptionsText={agency ? 'Nobody recorded at this agency yet' : 'Choose an agency first'}
            renderInput={(p) => <TextField {...p} label="Agency staff met" size="small" />}
          />

          {/* Location — Branch retired; choosing Project requires picking one project */}
          <Box>
            <Typography variant="subtitle2" gutterBottom>Location</Typography>
            <ToggleButtonGroup size="small" exclusive value={location} sx={{ flexWrap: 'wrap' }}
              onChange={(_, v) => { if (!v) return; setLocation(v); if (v !== 'project') setLocationDetail(''); }}>
              {PICKABLE_LOCATIONS.map((l) => <ToggleButton key={l.key} value={l.key}>{l.label}</ToggleButton>)}
            </ToggleButtonGroup>
            {location === 'project' && (
              <TextField select label="Project *" size="small" fullWidth sx={{ mt: 1.5 }}
                value={locationDetail} onChange={(e) => setLocationDetail(e.target.value)}>
                <MenuItem value=""><em>— Select project —</em></MenuItem>
                {PROJECTS.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
              </TextField>
            )}
          </Box>

          {/* Photos */}
          <Box>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2">Photos ({photos.length}/{MAX_PHOTOS})</Typography>
              <Stack direction="row" spacing={1}>
                <Button size="small" variant="contained" startIcon={uploading ? <CircularProgress size={16} color="inherit" /> : <PhotoCameraRoundedIcon />}
                  onClick={() => cameraRef.current?.click()} disabled={uploading || photos.length >= MAX_PHOTOS}>
                  Take Photo
                </Button>
                <Button size="small" variant="outlined" startIcon={<PhotoLibraryRoundedIcon />}
                  onClick={() => galleryRef.current?.click()} disabled={uploading || photos.length >= MAX_PHOTOS}>
                  Upload
                </Button>
              </Stack>
            </Stack>
            {/* Mobile camera: capture=environment opens the rear camera directly */}
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => handleFiles(e.target.files)} />
            <input ref={galleryRef} type="file" accept="image/*" multiple hidden onChange={(e) => handleFiles(e.target.files)} />
            {photos.length > 0 && (
              <Grid container spacing={1}>
                {photos.map((ph, i) => (
                  <Grid item xs={4} sm={3} key={i}>
                    <Box sx={{ position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                      <Box component="img" src={ph.url} alt={ph.name}
                        sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                      <IconButton size="small" aria-label={`Remove photo ${i + 1}`} onClick={() => removePhoto(i)}
                        sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(0,0,0,0.55)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.75)' } }}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </Grid>
                ))}
              </Grid>
            )}
          </Box>

          {/* ── divider: everything below is the salesperson's post-visit report ── */}
          <Divider sx={{ mt: 1 }} />
          <Typography variant="subtitle2">Salesperson to input report below</Typography>

          {/* Walk-in Customer + Old Customer → the Existing Customer Visit Report. It takes the place of
              the general Purpose of Visit, Discussion Topics and Next Plan fields below, and writes to
              the same columns for the report and the follow-up. */}
          {isOld && (
            <OldCustomerVisitSection
              leadId={leadId}
              customerName={customerName}
              customerPhone={customerPhone}
              unit={purchasedUnit}
              onUnit={(u) => {
                setPurchasedUnit(u);
                // the deal's customer, only where nothing was typed - the visitor may be a relative
                if (u?.customerName && !customerName.trim()) setCustomerName(u.customerName);
                if (u?.customerPhone && !customerPhone.trim()) setCustomerPhone(u.customerPhone);
              }}
              purposes={customerPurposes} onPurposes={setCustomerPurposes}
              purposeOther={customerPurposeOther} onPurposeOther={setCustomerPurposeOther}
              report={note} onReport={setNote}
              followUp={followUp}
              onFollowUp={(v) => { setFollowUp(v); if (v === 'yes' && !followUpBy && sales[0]) setFollowUpBy(sales[0]); }}
              details={nextAction} onDetails={setNextAction}
              responsible={followUpBy} onResponsible={setFollowUpBy}
              date={nextVisitDate} onDate={setNextVisitDate}
              time={nextVisitTime} onTime={setNextVisitTime} timeRequired={followUpNeeded}
              status={nextPlanStatus} onStatus={setNextPlanStatus}
              userOpts={userOpts}
            />
          )}

          {/* Purpose of Visit — the categorised purposes (select more than one). For an old customer
              only when a visit from before the Old Customer report already has some: shown, never hidden. */}
          {(!isOld || purposes.length > 0) && (
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              {isOld ? 'Purpose of Visit (recorded before)' : 'Purpose of Visit'}{' '}
              <Typography component="span" variant="caption" color="text.secondary">(can select more than one)</Typography>
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {PURPOSES.map((p) => {
                const on = purposes.includes(p.key);
                return (
                  <Chip
                    key={p.key}
                    label={`${p.emoji} ${p.label}`}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    onClick={() => setPurposes((cur) => on ? cur.filter((x) => x !== p.key) : [...cur, p.key])}
                    sx={{ fontWeight: on ? 700 : 400 }}
                  />
                );
              })}
            </Box>
          </Box>
          )}

          {/* the projects shown to them; counted in the Office Visits report (owner, 2027-01-02) */}
          <ProjectMultiSelect value={interestedProjects} onChange={setInterestedProjects} label={PROJECTS_PRESENTED} />
          <TextField select label="Interested Quota" value={interestedQuota} onChange={(e) => setInterestedQuota(e.target.value)} fullWidth size="small">
            <MenuItem value=""><em>— Not set —</em></MenuItem>
            {INTERESTED_QUOTA.map((q) => <MenuItem key={q} value={q}>{q}</MenuItem>)}
          </TextField>

          {/* an old customer writes this as the Visit Report, in the section above */}
          {!isOld && <TextField label="Discussion Topics" value={note} onChange={(e) => setNote(e.target.value)} fullWidth size="small" multiline minRows={2} />}
          <TextField label={isOld ? 'Result (optional)' : 'Result'} value={result} onChange={(e) => setResult(e.target.value)} fullWidth size="small" />
          {/*
            Two facts the Result box was being asked to hold at once. Result is what happened
            today; Problem / help is what is still wrong and who needs to do something about it;
            Next plan is what the salesperson intends to do next. `nextAction` already existed on
            the table and the API already wrote it — only the form had no box, so it was empty on
            every record.
          */}
          <TextField label="Problem / help needed" placeholder="What went wrong, or what you need help with"
            value={problemHelp} onChange={(e) => setProblemHelp(e.target.value)}
            fullWidth size="small" multiline minRows={2} />
          {/* An old customer's Next Plan is the Follow-up in the section above — same three columns. */}
          {!isOld && (<>
          <TextField label="Next plan" placeholder="What you plan to do next"
            value={nextAction} onChange={(e) => setNextAction(e.target.value)}
            fullWidth size="small" multiline minRows={2} />
          {/* Was labelled "Next Appointment" and shown nowhere. Same column, named for what it is. */}
          <Stack direction="row" spacing={1.5}>
          <TextField label="Next Plan Date" type="date" value={nextVisitDate}
            onChange={(e) => setNextVisitDate(e.target.value)} required={followUpNeeded} error={followUpNeeded && !followUpSet}
            fullWidth size="small" InputLabelProps={{ shrink: true }} />
          <TextField label="Time" type="time" value={nextVisitTime}
            onChange={(e) => setNextVisitTime(e.target.value)} required={followUpNeeded} error={followUpNeeded && !followUpSet}
            fullWidth size="small" InputLabelProps={{ shrink: true }} />
          </Stack>
          <TextField label="Next Plan Status" select value={nextPlanStatus}
            onChange={(e) => setNextPlanStatus(e.target.value)} fullWidth size="small">
            <MenuItem value="">—</MenuItem>
            {NEXT_PLAN_STATUSES.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
          </TextField>
          </>)}

          {/* Live report-status hint — the report auto-completes once these are filled */}
          <Alert severity={!reportDone ? 'info' : followUpNeeded && !followUpSet ? 'error' : 'success'} sx={{ py: 0.5 }}>
            {reportDone && followUpNeeded && !followUpSet
              ? 'Choose the follow-up date (from tomorrow) and time to finish the report. It becomes a task, and the phone rings at that time.'
              : reportDone
              ? 'Report complete — this will save as ✓ Completed'
              : `Report status: Pending — still needs: ${reportMissing.join(', ')}`}
          </Alert>

          {/* The chat about this visit, as in CRM 360 (2026-12-08). It is sent at once, not with Save. */}
          {editFor && <RecordChat type="office_visit" id={editFor.id} maxHeight={320} />}

          {/* Edit history — who created/edited this report and when (from the audit trail) */}
          {editFor && history.length > 0 && (
            <Accordion disableGutters sx={{ mt: 1 }}>
              <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                <Typography variant="subtitle2">Edit history ({history.length})</Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1}>
                  {history.map((h, i) => (
                    <Box key={i} sx={{ borderLeft: '2px solid', borderColor: 'divider', pl: 1.5 }}>
                      <Typography variant="caption" color="text.secondary">
                        {formatDateTime(h.at)} · <b>{h.by}</b> · {h.action}
                      </Typography>
                      {h.changes?.length > 0 && (
                        <Typography variant="caption" sx={{ display: 'block' }}>Changed: {h.changes.join(', ')}</Typography>
                      )}
                    </Box>
                  ))}
                </Stack>
              </AccordionDetails>
            </Accordion>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={guard(onClose)} disabled={saving}>Cancel</Button>
        {/* single Save — status (Pending / Completed) is derived from the report fields, not the button */}
        <Button variant="contained" onClick={save} disabled={saving || uploading}
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
