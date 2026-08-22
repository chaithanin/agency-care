import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField, Stack,
  Autocomplete, ToggleButton, ToggleButtonGroup, Box, Typography, IconButton,
  CircularProgress, Alert, Chip, Grid, MenuItem,
} from '@mui/material';

// Follow-up / Report Status — เขียนลงที่ lead ของลูกค้า (feed Deal Activity Report)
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
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import PhotoLibraryRoundedIcon from '@mui/icons-material/PhotoLibraryRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../api/client';
import { officeVisitsApi, OfficeVisitPhoto, OfficeVisit, PURPOSES, ENTRY_TYPES, ENTRY_KEYS, LOCATIONS, DISCUSSION_TOPICS, CUSTOMER_KINDS, APPOINTMENT_STATUSES } from '../api/officeVisits';
import { useAuth } from '../auth/AuthContext';

interface AgencyOpt { id: string; name: string; code?: string }
interface UserOpt { id: string; name: string }

const MAX_PHOTOS = 10;

export interface OfficeVisitPrefill {
  leadId?: string; customerName?: string; customerPhone?: string;
  agencyId?: string; agencyName?: string; agencyCode?: string;
  saleId?: string; saleName?: string;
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
  const [sale, setSale] = useState<UserOpt | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [entryType, setEntryType] = useState(''); // walk_in | agency_brings | repeat_customer | agency — ต้องเลือกก่อน
  const [purposes, setPurposes] = useState<string[]>([]);
  const [location, setLocation] = useState('office');
  const [note, setNote] = useState('');
  const [result, setResult] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [reportStatus, setReportStatus] = useState('');
  const [discussionTopics, setDiscussionTopics] = useState<string[]>([]);
  const [customerKind, setCustomerKind] = useState('');
  const [appointmentStatus, setAppointmentStatus] = useState('');
  const [photos, setPhotos] = useState<OfficeVisitPhoto[]>([]);
  const [leadId, setLeadId] = useState<string | undefined>(undefined);

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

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
    api.get<UserOpt[] | { users: UserOpt[] }>('/users?limit=200')
      .then((r) => { const d = r.data as any; setUserOpts(Array.isArray(d) ? d : d?.users ?? []); })
      .catch(() => {});
  }, [open, searchAgencies]);

  // reset + preset on open (แก้ไข → เติมค่าจาก editFor)
  useEffect(() => {
    if (!open) return;
    setError('');
    if (editFor) {
      setCustomerName(editFor.customerName ?? ''); setCustomerPhone(editFor.customerPhone ?? '');
      const parts = (editFor.purpose ?? '').split(',').map((x: string) => x.trim()).filter(Boolean);
      setEntryType(parts.find((p) => ENTRY_KEYS.includes(p)) ?? '');
      setPurposes(parts.filter((p) => !ENTRY_KEYS.includes(p))); setLocation(editFor.location ?? 'office');
      setNote(editFor.note ?? ''); setResult(editFor.result ?? ''); setNextAction(editFor.nextAction ?? '');
      setReportStatus(''); setDiscussionTopics(Array.isArray(editFor.discussionTopics) ? editFor.discussionTopics : []);
      setCustomerKind(editFor.customerKind ?? ''); setAppointmentStatus(editFor.appointmentStatus ?? '');
      setPhotos(Array.isArray(editFor.photos) ? editFor.photos : []);
      setAgency(editFor.agencyId ? { id: editFor.agencyId, name: editFor.agencyName ?? '', code: editFor.agencyCode ?? undefined } : null);
      setSale(editFor.saleId ? { id: editFor.saleId, name: editFor.saleName ?? '' } : (user ? { id: user.id, name: user.name } : null));
      setLeadId(editFor.leadId ?? undefined);
    } else {
      // Convert from Lead → เติมข้อมูลอัตโนมัติ (prefill) ไม่งั้นเป็นฟอร์มเปล่า
      setCustomerName(prefill?.customerName ?? ''); setCustomerPhone(prefill?.customerPhone ?? '');
      setEntryType(''); setPurposes([]); setLocation('office');
      setNote(''); setResult(''); setNextAction(''); setReportStatus(''); setDiscussionTopics([]);
      setCustomerKind(''); setAppointmentStatus(''); setPhotos([]);
      setAgency(prefill?.agencyId ? { id: prefill.agencyId, name: prefill.agencyName ?? '', code: prefill.agencyCode } : null);
      setSale(prefill?.saleId ? { id: prefill.saleId, name: prefill.saleName ?? '' } : (user ? { id: user.id, name: user.name } : null));
      setLeadId(prefill?.leadId ?? undefined);
    }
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

  const save = async (status: 'checked_in' | 'completed') => {
    if (!entryType) { setError('Please choose the Visit Type first (Old Customer / Agency with Appointment / Agency without Appointment / Online)'); return; }
    if (!customerName.trim()) { setError('Please enter the customer name'); return; }
    setSaving(true); setError('');
    try {
      const payload = {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || undefined,
        agencyId: agency?.id,
        saleId: sale?.id,
        purpose: [entryType, ...purposes].join(','), location,
        leadId: leadId || undefined,
        note: note.trim() || undefined,
        result: result.trim() || undefined,
        nextAction: nextAction.trim() || undefined,
        reportStatus: reportStatus || undefined,
        discussionTopics,
        customerKind: customerKind || undefined,
        appointmentStatus: appointmentStatus || undefined,
        photos,
        // แก้ไข → คงสถานะเดิมไว้ ไม่บังคับเปลี่ยน
        status: editFor ? editFor.status : status,
      };
      if (editFor) await officeVisitsApi.update(editFor.id, payload);
      else await officeVisitsApi.create(payload);
      onSaved?.();
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.message ?? 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {editFor ? '🏢 Edit Office Visit' : '🏢 Office Visit'}
        <IconButton onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }} disabled={saving}>
          <CloseRoundedIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.2} mt={0.5}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

          {/* Visit type — step 1: how the customer arrived (exactly one, required) */}
          <Box>
            <Typography variant="subtitle2" gutterBottom>Visit Type <Typography component="span" variant="caption" color="text.secondary">(เลือกวิธีเข้าพบ 1 อย่างก่อน)</Typography></Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {ENTRY_TYPES.map((p) => {
                const on = entryType === p.key;
                return (
                  <Chip
                    key={p.key}
                    label={`${p.emoji} ${p.label}`}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    onClick={() => setEntryType(on ? '' : p.key)}
                    sx={{ fontWeight: on ? 700 : 400 }}
                  />
                );
              })}
            </Box>
            {/* step 2: purposes unlock after an entry type is picked */}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5, mb: 0.5 }}>
              {entryType ? 'รายละเอียดการเข้าพบ (เลือกได้มากกว่า 1)' : 'เลือกด้านบน 1 อย่างก่อน จึงจะเลือกหัวข้ออื่นได้'}
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, opacity: entryType ? 1 : 0.45 }}>
              {PURPOSES.map((p) => {
                const on = purposes.includes(p.key);
                return (
                  <Chip
                    key={p.key}
                    label={`${p.emoji} ${p.label}`}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    disabled={!entryType}
                    onClick={() => setPurposes((cur) => on ? cur.filter((x) => x !== p.key) : [...cur, p.key])}
                    sx={{ fontWeight: on ? 700 : 400 }}
                  />
                );
              })}
            </Box>
          </Box>

          <TextField label="Old Customer Name *" helperText="สำหรับลูกค้าเดิมเท่านั้น — ไม่ใช้ลงทะเบียนลูกค้าใหม่" value={customerName} onChange={(e) => setCustomerName(e.target.value)} fullWidth size="small" />
          <TextField label="Phone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} fullWidth size="small" />

          <Autocomplete
            options={agencyOpts}
            value={agency}
            onChange={(_, v) => setAgency(v)}
            onInputChange={(_, v) => searchAgencies(v)}
            getOptionLabel={(o) => o.code ? `${o.name} (${o.code})` : o.name}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            renderInput={(p) => <TextField {...p} label="Agency" size="small" />}
          />

          <Autocomplete
            options={userOpts}
            value={sale}
            onChange={(_, v) => setSale(v)}
            getOptionLabel={(o) => o.name}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            renderInput={(p) => <TextField {...p} label="Sales (owner)" size="small" />}
          />

          {/* Location */}
          <Box>
            <Typography variant="subtitle2" gutterBottom>Location</Typography>
            <ToggleButtonGroup size="small" exclusive value={location} onChange={(_, v) => v && setLocation(v)}>
              {LOCATIONS.map((l) => <ToggleButton key={l.key} value={l.key}>{l.label}</ToggleButton>)}
            </ToggleButtonGroup>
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
                      <IconButton size="small" onClick={() => removePhoto(i)}
                        sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(0,0,0,0.55)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,0.75)' } }}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </Grid>
                ))}
              </Grid>
            )}
          </Box>

          <TextField label="Purpose of visit (Note)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth size="small" multiline minRows={2} />
          <TextField label="Result" value={result} onChange={(e) => setResult(e.target.value)} fullWidth size="small" />
          <TextField label="Next appointment" value={nextAction} onChange={(e) => setNextAction(e.target.value)} fullWidth size="small" />

          {/* Discussion topics — feeds CRM 360° Discussion insight (multi-select) */}
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              Discussion topics <Typography component="span" variant="caption" color="text.secondary">(หัวข้อที่คุยกับลูกค้า — เลือกได้หลายข้อ)</Typography>
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {DISCUSSION_TOPICS.map((t) => {
                const on = discussionTopics.includes(t);
                return (
                  <Chip
                    key={t}
                    label={t}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    onClick={() => setDiscussionTopics((cur) => on ? cur.filter((x) => x !== t) : [...cur, t])}
                    sx={{ fontWeight: on ? 700 : 400 }}
                  />
                );
              })}
            </Box>
          </Box>
          {/* Customer type + appointment result — feed CRM 360° visitor flow donuts */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
            <Box sx={{ flex: '1 1 200px' }}>
              <Typography variant="subtitle2" gutterBottom>Customer type</Typography>
              <ToggleButtonGroup size="small" exclusive value={customerKind} onChange={(_, v) => setCustomerKind(v ?? '')}>
                {CUSTOMER_KINDS.map((c) => <ToggleButton key={c.key} value={c.key}>{c.label}</ToggleButton>)}
              </ToggleButtonGroup>
            </Box>
            {entryType === 'agency_appointment' && (
              <TextField select label="Appointment result" value={appointmentStatus} onChange={(e) => setAppointmentStatus(e.target.value)}
                size="small" sx={{ flex: '1 1 180px' }} helperText="For scheduled appointments">
                <MenuItem value=""><em>— Not set —</em></MenuItem>
                {APPOINTMENT_STATUSES.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
              </TextField>
            )}
          </Box>

          <TextField select label="Follow-up / Report Status" value={reportStatus} onChange={(e) => setReportStatus(e.target.value)}
            fullWidth size="small" helperText="Updates this customer's status in the Deal Activity Report">
            <MenuItem value=""><em>— Not set —</em></MenuItem>
            {REPORT_STATUS_OPTS.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
          </TextField>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        {editFor ? (
          <Button variant="contained" onClick={() => save('completed')} disabled={saving || uploading}
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}>
            Save changes
          </Button>
        ) : (
          <>
            <Button variant="outlined" onClick={() => save('checked_in')} disabled={saving || uploading}>
              Check-in
            </Button>
            <Button variant="contained" onClick={() => save('completed')} disabled={saving || uploading}
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}>
              Save (Complete)
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
