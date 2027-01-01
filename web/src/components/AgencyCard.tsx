import { isValidElement, useCallback, useEffect, useState } from 'react';
import {
  Box, Dialog, DialogTitle, DialogContent, DialogActions, Stack, Typography, Button,
  IconButton, Chip, Grid, TextField, Tabs, Tab, LinearProgress, Alert, Divider,
  FormControlLabel, Switch, Tooltip,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import EditIcon from '@mui/icons-material/Edit';
import PlaceIcon from '@mui/icons-material/Place';
import PhoneIcon from '@mui/icons-material/Phone';
import EmailIcon from '@mui/icons-material/Email';
import LanguageIcon from '@mui/icons-material/Language';
import ChatIcon from '@mui/icons-material/Chat';
import FacebookIcon from '@mui/icons-material/Facebook';
import InstagramIcon from '@mui/icons-material/Instagram';
import LinkedInIcon from '@mui/icons-material/LinkedIn';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import AddTaskIcon from '@mui/icons-material/AddTask';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { confirmAction } from './confirm';
import LoadError from './LoadError';
import StaffName from './StaffName';
import { toast } from './toast';
import AgencyTimeline from './AgencyTimeline';
import CreateWorkflowDialog from './CreateWorkflowDialog';
import AgencyTagsEditor from './agency/AgencyTagsEditor';
import { AgencyNoteBanner, AgencyNoteChip, AgencyNoteDialog } from './agency/AgencyNote';
import YouTubeIcon from '@mui/icons-material/YouTube';
import { mapUrlOf, toUrl } from '../utils/agencyLinks';

/** ฟิลด์ที่แก้ไขได้จากการ์ด — ตรงกับ UpdateAgencyDto ฝั่ง API */
const EDITABLE = [
  'phone', 'email', 'address', 'ownerName', 'managerName', 'nationality',
  'website', 'lineId', 'lineOa', 'groupChatLink', 'facebook', 'instagram', 'tiktok', 'linkedin', 'youtube', 'otherSocial',
  'locationLink', 'promotions', 'marketingMaterials', 'remark',
  'numSalesAgents', 'totalUnitsSold',
] as const;

// Handles (@name) and bare domains are turned into links by utils/agencyLinks, the one rule the
// agency page uses too (2026-12-10).

function LinkChip({ icon, label, href, color }: { icon: React.ReactNode; label: string; href?: string | null; color?: any }) {
  if (!href) return null;
  return (
    <Chip
      size="small" icon={icon as any} label={label} color={color} variant="outlined" clickable
      component="a" href={href} target="_blank" rel="noopener noreferrer"
      onDelete={() => window.open(href, '_blank')}
      deleteIcon={<OpenInNewIcon sx={{ fontSize: 13 }} />}
    />
  );
}

function Field({ label, value }: { label: string; value?: any }) {
  const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);
  return (
    <Grid item xs={6} sm={4}>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Typography variant="body2" color={empty ? 'text.disabled' : 'text.primary'} component="div">
        {empty ? '—' : isValidElement(value) ? value : Array.isArray(value) ? value.join(', ') : String(value)}
      </Typography>
    </Grid>
  );
}

/** `initialTab`: the tab it opens on — 1 is the agency's history (the Agency Matrix's history search opens it there). */
export default function AgencyCard({ agencyId, onClose, onSaved, initialTab = 0 }: {
  agencyId: string | null; onClose: () => void; onSaved?: () => void; initialTab?: number;
}) {
  // The tab is the card's place: kept for Back and Forward (owner, 2026-12-26: "if we click click and
  // then want to go back send us to the back page we been"); it goes back to `initialTab` when closed.
  const [tab, setTab] = usePageState('agencyCard.tab', initialTab);
  const [data, setData] = useState<any>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, any>>({});
  const [formBaseline, setFormBaseline] = useState('');
  const [saving, setSaving] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  // UX-017 — closing or cancelling the edit form asks before throwing typing away
  const guard = useUnsavedGuard(editing && JSON.stringify(form) !== formBaseline);

  const load = useCallback(() => {
    if (!agencyId) return;
    setErr('');
    api.get(`/agencies/${agencyId}`)
      .then((r) => setData(r.data))
      .catch((e) => setErr(errMsg(e)));
  }, [agencyId]);

  useEffect(() => {
    if (!agencyId) { setData(null); setEditing(false); setTab(initialTab); return; }
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agencyId, load]);

  const startEdit = () => {
    const f: Record<string, any> = {};
    for (const k of EDITABLE) f[k] = data?.[k] ?? '';
    setForm(f); setFormBaseline(JSON.stringify(f)); setEditing(true);
  };

  const save = async () => {
    if (!agencyId) return;
    for (const [k, label] of [['numSalesAgents', 'Sales agents'], ['totalUnitsSold', 'Units sold (total)']] as const) {
      if (form[k] !== '' && form[k] != null && Number(form[k]) < 0) { setErr(`${label} cannot be negative`); return; }
    }
    setSaving(true); setErr('');
    try {
      const payload: Record<string, any> = {};
      for (const k of EDITABLE) {
        const v = form[k];
        if (v === '' || v === undefined) { payload[k] = null; continue; }
        payload[k] = (k === 'numSalesAgents' || k === 'totalUnitsSold') ? Number(v) : v;
      }
      await api.patch(`/agencies/${agencyId}`, payload);
      setEditing(false);
      load();
      onSaved?.();
    } catch (e) { setErr(errMsg(e)); }
    finally { setSaving(false); }
  };

  if (!agencyId) return null;

  // `assignments[].employee` is the Employee relation (agency.service `get`) - an EMPLOYEE id.
  // main seller first, then the co-sellers (owner, 2026-12-22; several since 2026-12-28), as the server sends them
  const sellers: { id: string; name: string; seat?: 'main' | 'co' | null }[] = (data?.assignments ?? [])
    .filter((a: any) => a.employee).map((a: any) => ({ ...a.employee, seat: a.seat ?? null }));
  const T = (k: string, label: string, extra?: any) => (
    <Grid item xs={12} sm={6} {...(extra?.grid ?? {})}>
      <TextField size="small" fullWidth label={label} value={form[k] ?? ''}
        onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
        {...(extra?.props ?? {})} />
    </Grid>
  );

  return (
    <>
      <Dialog open onClose={guard(onClose)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ pb: 1 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={700} noWrap>{data?.name ?? 'Agency'}</Typography>
              <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                {data?.code && <Typography variant="caption" color="text.secondary">{data.code}</Typography>}
                {data?.status === 'inactive' && <Chip size="small" label="Inactive" sx={{ height: 18, fontSize: 10 }} />}
                {data?.gradeRelationship && <Chip size="small" color="primary" label={`Grade ${data.gradeRelationship}`} sx={{ height: 18, fontSize: 10 }} />}
                {data?.tier && <Chip size="small" variant="outlined" label={data.tier} sx={{ height: 18, fontSize: 10 }} />}
                {data?.sellsOurProjects && <Chip size="small" color="success" label="Sells our projects" sx={{ height: 18, fontSize: 10 }} />}
                {data?.paidAds && <Chip size="small" color="warning" label="Paid ads" sx={{ height: 18, fontSize: 10 }} />}
                {/* the agency's tags, editable here (2026-11-26) */}
                {data?.id && <AgencyTagsEditor agencyId={data.id} value={data.tags} onSaved={(next) => setData((d: any) => (d ? { ...d, tags: next } : d))} />}
                {data?.id && !String(data.remark ?? '').trim() && <AgencyNoteChip onClick={() => setNoteOpen(true)} />}
              </Stack>
            </Box>
            <Tooltip title="Close">
              <IconButton size="small" aria-label="Close" onClick={guard(onClose)}><CloseIcon /></IconButton>
            </Tooltip>
          </Stack>
        </DialogTitle>

        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ px: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Tab label="Information" />
          <Tab label="History" />
          {/* ประวัติงานของ agency นี้โดยเฉพาะ — History รวมทุกอย่างจนหา task ยาก */}
          <Tab label="Task history" />
          <Tab label="Staff" />
        </Tabs>

        <DialogContent dividers sx={{ minHeight: 380 }}>
          {err && !data && <LoadError what="this agency" error={err} onRetry={load} compact />}
          {err && data && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
          {!data && !err && <LinearProgress />}

          {/* the agency's note, in red, above everything else (2026-12-10) */}
          {data && !editing && <AgencyNoteBanner value={data.remark} onEdit={() => setNoteOpen(true)} dense />}
          {data?.id && (
            <AgencyNoteDialog open={noteOpen} agencyId={data.id} value={data.remark} onClose={() => setNoteOpen(false)}
              onSaved={(next) => setData((d: any) => (d ? { ...d, remark: next } : d))} />
          )}

          {data && tab === 0 && !editing && (
            <Stack spacing={2}>
              {/* กดโทร / เปิดลิงก์ได้ทันที ไม่ต้องคัดลอก */}
              <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
                <LinkChip icon={<PhoneIcon />} label={data.phone ?? ''} href={data.phone ? `tel:${data.phone}` : null} color="success" />
                <LinkChip icon={<EmailIcon />} label="Email" href={data.email ? `mailto:${data.email}` : null} />
                <LinkChip icon={<ChatIcon />} label="Group chat" href={toUrl('groupChat', data.groupChatLink)} color="success" />
                <LinkChip icon={<LanguageIcon />} label="Website" href={toUrl('website', data.website)} />
                <LinkChip icon={<FacebookIcon />} label="Facebook" href={toUrl('facebook', data.facebook)} color="primary" />
                <LinkChip icon={<InstagramIcon />} label="Instagram" href={toUrl('instagram', data.instagram)} color="secondary" />
                <LinkChip icon={<MusicNoteIcon />} label="TikTok" href={toUrl('tiktok', data.tiktok)} />
                <LinkChip icon={<LinkedInIcon />} label="LinkedIn" href={toUrl('linkedin', data.linkedin)} />
                <LinkChip icon={<YouTubeIcon />} label="YouTube" href={toUrl('youtube', data.youtube)} color="error" />
                <LinkChip icon={<ChatIcon />} label="LINE OA" href={toUrl('lineOa', data.lineOa)} color="success" />
                <LinkChip icon={<PlaceIcon />} label="Map" href={mapUrlOf(data)} color="error" />
              </Stack>
              {!data.groupChatLink && !data.instagram && !data.tiktok && !data.website && (
                <Alert severity="info" sx={{ py: 0.2 }}>
                  No chat group or social links yet — use Edit to add them as you go.
                </Alert>
              )}

              <AgencyLineBind agencyId={data.id} linked={!!(data as any).lineUserId} />

              <Divider><Typography variant="caption" color="text.secondary">Contact</Typography></Divider>
              <Grid container spacing={1.5}>
                <Field label="Phone" value={data.phone} />
                <Field label="Email" value={data.email} />
                <Field label="LINE ID" value={data.lineId} />
                <Field label="Owner" value={data.ownerName} />
                <Field label="Manager" value={data.managerName} />
                <Field label="Nationality" value={data.nationality} />
                <Field label="Address" value={data.address} />
                <Field label="Zone" value={data.zone} />
                <Field label="Province" value={data.province} />
              </Grid>

              <Divider><Typography variant="caption" color="text.secondary">Business</Typography></Divider>
              <Grid container spacing={1.5}>
                <Field label="Sells our projects" value={data.sellsOurProjects == null ? '' : data.sellsOurProjects ? 'Yes' : 'No'} />
                <Field label="Units sold (total)" value={data.totalUnitsSold} />
                <Field label="Last sale" value={data.lastSaleDate?.slice(0, 10)} />
                <Field label="Sales agents" value={data.numSalesAgents} />
                <Field label="Paid ads" value={data.paidAds == null ? '' : data.paidAds ? 'Yes' : 'No'} />
                <Field label="Stage" value={data.pipelineStage} />
                <Field label="Property types" value={data.propertyTypes} />
                <Field label="Main projects" value={data.mainProjects} />
                <Field label="Assigned seller" value={sellers.length
                  ? <Stack spacing={0.5}>{sellers.map((e) => (
                    <Stack key={e.id} direction="row" spacing={0.5} alignItems="center">
                      <StaffName name={e.name} employeeId={e.id} size={20} />
                      {e.seat === 'co' && <Typography variant="caption" color="text.secondary">(co-seller)</Typography>}
                    </Stack>
                  ))}</Stack>
                  : ''} />
              </Grid>

              <Divider><Typography variant="caption" color="text.secondary">Notes</Typography></Divider>
              <Grid container spacing={1.5}>
                <Field label="Promotions" value={data.promotions} />
                <Field label="Marketing materials" value={data.marketingMaterials} />
                <Field label="Remark (the red note)" value={data.remark} />
              </Grid>
            </Stack>
          )}

          {data && tab === 0 && editing && (
            <Grid container spacing={1.5}>
              <Grid item xs={12}><Typography variant="caption" color="text.secondary">Contact</Typography></Grid>
              {T('phone', 'Phone')}
              {T('email', 'Email')}
              {T('ownerName', 'Owner')}
              {T('managerName', 'Manager')}
              {T('nationality', 'Nationality')}
              {T('lineId', 'LINE ID')}
              {T('lineOa', 'LINE OA')}
              {T('address', 'Address', { grid: { sm: 12 } })}

              <Grid item xs={12}><Typography variant="caption" color="text.secondary">Chat & Social</Typography></Grid>
              {T('groupChatLink', 'Group chat link (LINE / WhatsApp)', { grid: { sm: 12 } })}
              {T('website', 'Website')}
              {T('facebook', 'Facebook')}
              {T('instagram', 'Instagram')}
              {T('tiktok', 'TikTok')}
              {T('linkedin', 'LinkedIn')}
              {T('youtube', 'YouTube')}
              {T('otherSocial', 'Other social')}
              {T('locationLink', 'Map link', { grid: { sm: 12 } })}

              <Grid item xs={12}><Typography variant="caption" color="text.secondary">Business</Typography></Grid>
              {T('numSalesAgents', 'Sales agents', { props: { type: 'number', inputProps: { min: 0 } } })}
              {T('totalUnitsSold', 'Units sold (total)', { props: { type: 'number', inputProps: { min: 0 } } })}
              {T('promotions', 'Promotions', { grid: { sm: 12 } })}
              {T('marketingMaterials', 'Marketing materials', { grid: { sm: 12 } })}
              {T('remark', 'Remark (shown in red as the agency note)', { grid: { sm: 12 }, props: { multiline: true, minRows: 2 } })}
            </Grid>
          )}

          {data && tab === 1 && <AgencyTimeline agencyId={agencyId} />}
          {data && tab === 2 && <AgencyTimeline agencyId={agencyId} initialTypes={['task', 'followup']} />}
          {data && tab === 3 && <AgencyStaffTab agencyId={agencyId} />}
        </DialogContent>

        <DialogActions sx={{ justifyContent: 'space-between' }}>
          <Button size="small" startIcon={<AddTaskIcon />} onClick={() => setTaskOpen(true)}>
            Create Task / Workflow
          </Button>
          <Stack direction="row" spacing={1}>
            {editing ? (
              <>
                <Button onClick={guard(() => setEditing(false))} disabled={saving}>Cancel</Button>
                <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
              </>
            ) : (
              <>
                <Button onClick={onClose}>Close</Button>
                <Button variant="contained" startIcon={<EditIcon />} onClick={startEdit} disabled={!data}>Edit</Button>
              </>
            )}
          </Stack>
        </DialogActions>
      </Dialog>

      {taskOpen && (
        <CreateWorkflowDialog
          entityType="agency" entityId={agencyId} entityName={data?.name} agencyId={agencyId}
          onClose={() => setTaskOpen(false)}
        />
      )}
    </>
  );
}

/** People working at this agency office — add/edit, mark still-working, show face photo */
function AgencyStaffTab({ agencyId }: { agencyId: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<any | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    api.get(`/agencies/${agencyId}/staff`).then((r) => setRows(r.data ?? [])).catch((e) => setErr(errMsg(e)));
  }, [agencyId]);
  useEffect(() => { load(); }, [load]);

  const toggleActive = async (s: any) => {
    try { await api.patch(`/agencies/staff/${s.id}`, { isActive: !s.isActive }); load(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const remove = async (s: any) => {
    if (!(await confirmAction({
      title: `Delete ${s.name}?`,
      message: 'This can\'t be undone. Use "Mark left" to keep them as ex-staff instead.',
      destructive: true,
    }))) return;
    try { await api.delete(`/agencies/staff/${s.id}`); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  const active = rows.filter((s) => s.isActive);
  const ex = rows.filter((s) => !s.isActive);

  const Row = ({ s }: { s: any }) => (
    <Box sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <StaffAvatar src={s.photoUrl} name={s.name} dim={!s.isActive} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={600}>
            {s.name}{!s.isActive && <Chip size="small" label="ex-staff" sx={{ ml: 0.5, height: 16, fontSize: 9 }} />}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {[s.position, s.phone].filter(Boolean).join(' · ') || '—'}
          </Typography>
          {s.soldForUs && <Chip size="small" color="success" label="Sold for us" sx={{ ml: 0.5, height: 16, fontSize: 9 }} />}
        </Box>
        <Button size="small" onClick={() => setEditing(s)}>Edit</Button>
        <Button size="small" color={s.isActive ? 'warning' : 'success'} onClick={() => toggleActive(s)}>
          {s.isActive ? 'Mark left' : 'Reactivate'}
        </Button>
      </Stack>
    </Box>
  );

  return (
    <Stack spacing={1.5}>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography variant="caption" color="text.secondary">People working at this agency office</Typography>
        <Button size="small" variant="outlined" onClick={() => setAdding(true)}>+ Add staff</Button>
      </Stack>

      {active.map((s) => <Row key={s.id} s={s} />)}
      {!active.length && <Typography variant="body2" color="text.disabled">No active staff recorded.</Typography>}

      {ex.length > 0 && (
        <>
          <Divider><Typography variant="caption" color="text.secondary">Ex-staff ({ex.length})</Typography></Divider>
          {ex.map((s) => <Row key={s.id} s={s} />)}
        </>
      )}

      {(adding || editing) && (
        <StaffFormDialog
          agencyId={agencyId}
          staff={editing}
          onClose={() => { setAdding(false); setEditing(null); }}
          onSaved={() => { setAdding(false); setEditing(null); load(); }}
          onDelete={editing ? () => { remove(editing); setEditing(null); } : undefined}
        />
      )}
    </Stack>
  );
}

function StaffAvatar({ src, name, dim }: { src?: string; name: string; dim?: boolean }) {
  const ini = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return (
    <Box sx={{
      width: 38, height: 38, borderRadius: '50%', flexShrink: 0, overflow: 'hidden',
      bgcolor: 'primary.light', color: '#fff', display: 'grid', placeItems: 'center',
      fontSize: 13, fontWeight: 700, opacity: dim ? 0.5 : 1,
      ...(src ? { backgroundImage: `url(${src})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
    }}>
      {!src && ini}
    </Box>
  );
}

function StaffFormDialog({ agencyId, staff, onClose, onSaved, onDelete }: {
  agencyId: string; staff: any | null; onClose: () => void; onSaved: () => void; onDelete?: () => void;
}) {
  const [f, setF] = useState({
    name: staff?.name ?? '', position: staff?.position ?? '', phone: staff?.phone ?? '',
    email: staff?.email ?? '', lineId: staff?.lineId ?? '', photoUrl: staff?.photoUrl ?? '',
    soldForUs: staff?.soldForUs ?? false, note: staff?.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const [baseline] = useState(() => JSON.stringify(f));
  const guard = useUnsavedGuard(JSON.stringify(f) !== baseline);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (staff) await api.patch(`/agencies/staff/${staff.id}`, f);
      else await api.post(`/agencies/${agencyId}/staff`, f);
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<{ url: string }>('/announcements/upload', fd);
      upd('photoUrl', data.url);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="xs" fullWidth>
      <DialogTitle>{staff ? 'Edit staff' : 'Add staff'}</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <StaffAvatar src={f.photoUrl} name={f.name || '?'} />
            <Button size="small" variant="outlined" component="label" disabled={busy}>
              Photo<input type="file" accept="image/*" hidden onChange={onPhoto} />
            </Button>
            {f.photoUrl && <Chip size="small" label="clear" onClick={() => upd('photoUrl', '')} onDelete={() => upd('photoUrl', '')} />}
          </Stack>
          <TextField size="small" fullWidth required label="Name" value={f.name} onChange={(e) => upd('name', e.target.value)} />
          <TextField size="small" fullWidth label="Position" value={f.position} onChange={(e) => upd('position', e.target.value)} />
          <Stack direction="row" spacing={1}>
            <TextField size="small" fullWidth label="Phone" value={f.phone} onChange={(e) => upd('phone', e.target.value)} />
            <TextField size="small" fullWidth label="LINE ID" value={f.lineId} onChange={(e) => upd('lineId', e.target.value)} />
          </Stack>
          <TextField size="small" fullWidth label="Email" value={f.email} onChange={(e) => upd('email', e.target.value)} />
          <FormControlLabel control={<Switch size="small" checked={f.soldForUs} onChange={(e) => upd('soldForUs', e.target.checked)} />} label="Has sold for us" />
          <TextField size="small" fullWidth multiline minRows={2} label="Note" value={f.note} onChange={(e) => upd('note', e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between' }}>
        {onDelete ? <Button size="small" color="error" onClick={onDelete}>Delete</Button> : <span />}
        <Stack direction="row" spacing={1}>
          <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!f.name.trim() || busy}>Save</Button>
        </Stack>
      </DialogActions>
    </Dialog>
  );
}

// LINE broadcast onboarding — สร้างโค้ดให้ agency ผูก LINE เพื่อรับ price list/promo
function AgencyLineBind({ agencyId, linked }: { agencyId: string; linked: boolean }) {
  const [code, setCode] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [isLinked, setIsLinked] = useState(linked);

  const gen = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ code: string; instructions: string; alreadyLinked: boolean }>(`/agencies/${agencyId}/line-bind-code`);
      setCode(r.data.code); setInstructions(r.data.instructions);
    } catch (e) { setInstructions(errMsg(e)); } finally { setBusy(false); }
  };
  const unlink = async () => {
    setBusy(true);
    try { await api.delete(`/agencies/${agencyId}/line`); setIsLinked(false); setCode(null); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="caption" fontWeight={700}>LINE broadcast:</Typography>
        {isLinked ? (
          <>
            <Chip size="small" color="success" label="Linked — receives price lists & promos" sx={{ height: 20 }} />
            <Button size="small" color="inherit" disabled={busy} onClick={unlink}>Unlink</Button>
          </>
        ) : (
          <Button size="small" variant="outlined" disabled={busy} onClick={gen}>Get LINE link code</Button>
        )}
      </Stack>
      {code && !isLinked && (
        <Alert severity="info" sx={{ mt: 1, py: 0.4 }}>
          <Typography variant="body2" fontWeight={700}>Code: {code}</Typography>
          <Typography variant="caption" sx={{ whiteSpace: 'pre-line' }}>{instructions}</Typography>
        </Alert>
      )}
    </Box>
  );
}
