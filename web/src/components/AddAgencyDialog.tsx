/**
 * AddAgencyDialog — comprehensive 7-section Add/Edit form for Agency.
 * Used by AgenciesPage.tsx for both create and edit flows.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Checkbox,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormHelperText,
  FormLabel,
  InputAdornment,
  MenuItem,
  Radio,
  RadioGroup,
  Snackbar,
  Stack,
  Switch,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import Block from '@mui/icons-material/Block';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import DownloadIcon from '@mui/icons-material/Download';
import { api, errMsg } from '../api/client';
import { openAuthedFile } from '../utils/download';
import { coordsFrom, formatCoords, parseCoords } from '../utils/coords';
import { useDraft } from '../hooks/useDraft';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useT } from '../i18n';
import { useAuth } from '../auth/AuthContext';
import { CANNOT_ASSIGN_HINT, assigneeChoices, mayAssignAgencies } from '../auth/assignmentAccess';
import StaffName from './StaffName';
import { initialsOf } from './PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';

// ── Types ─────────────────────────────────────────────────────────────────────

interface AgencyFull {
  id: string;
  code: string;
  name: string;
  ownerName?: string;
  phone?: string;
  email?: string;
  taxId?: string;
  website?: string;
  status: string;
  level?: string;
  priority?: string;
  type?: string;
  classification?: string;
  remark?: string;
  address?: string;
  province?: string;
  zone?: string;
  locationLink?: string;
  latitude?: number;
  longitude?: number;
  photoFront?: string;
  // agreement
  agreementActive?: boolean;
  agreementStartDate?: string;
  agreementExpiry?: string;
  // sales
  sellsOurProjects?: boolean;
  lastSaleDate?: string;
  lastUnitsSold?: number;
  totalUnitsSold?: number;
  // office
  physicalOffice?: boolean;
  // marketing
  numSalesAgents?: number;
  advertisesOurProjects?: boolean;
  paidAds?: boolean;
  // social
  facebook?: string;
  instagram?: string;
  tiktok?: string;
  linkedin?: string;
  otherSocial?: string;
  youtube?: string | null;
  groupChatLink?: string | null;
  logo?: string | null;
  /**
   * Active sellers, as `GET /agencies` and `GET /agencies/:id` return them: main seller first, then the
   * co-seller, each with its `seat` (owner, 2026-12-22); support managers and anybody else have none.
   */
  assignments?: { employee?: { id?: string; name?: string; position?: string | null } | null; seat?: 'main' | 'co' | null }[];
  // management
  visitFrequency?: number;
  assignedCloserId?: string;
  propertyTypes?: string[];
  mainProjects?: string[];
}

interface EmpOpt { id: string; code: string; name: string; position?: string; }
/**
 * A possible duplicate. `inSight: false` = somebody else's agency (owner, 2026-12-10): the server
 * says only that it exists and its name, so code, phone and status are absent.
 */
interface DupHit { id: string; code?: string | null; name: string; phone?: string | null; status?: string | null; inSight?: boolean; }

/** "AG001 — Name (phone) [status]", leaving out what the server did not send. */
const dupLine = (h: DupHit, withStatus = false) =>
  [h.code ? `${h.code} —` : '', h.name, h.phone ? `(${h.phone})` : '', withStatus && h.status ? `[${h.status}]` : '']
    .filter(Boolean).join(' ') + (h.inSight === false ? ' (not one of your agencies)' : '');

// ── Constants ────────────────────────────────────────────────────────────────

const PROPERTY_TYPES = ['Villa', 'Condo', 'Townhome', 'Luxury Home', 'Commercial'];

const SCORE_LABEL = (total: number) => {
  if (total >= 50) return 'A';
  if (total >= 20) return 'B';
  if (total >= 1) return 'C';
  return 'D';
};

const SCORE_COLOR = (s: string): 'success' | 'info' | 'warning' | 'default' => {
  if (s === 'A') return 'success';
  if (s === 'B') return 'info';
  if (s === 'C') return 'warning';
  return 'default';
};

// ── Empty form state ──────────────────────────────────────────────────────────

const emptyForm = {
  // Section 1 — General
  name: '',
  ownerName: '',
  phone: '',
  email: '',
  whatsapp: '',
  /** WeChat id or link (owner, 2026-12-15) - the Activity Plan's Chat column shows it. */
  wechat: '',
  lineId: '',
  lineOa: '',
  communicationPreference: '',
  taxId: '',
  website: '',
  locationLink: '',
  status: 'active',
  // Section 2 — Agreement
  agreementActive: false,
  agreementStartDate: '',
  agreementExpiry: '',
  // Commission (owner's rule 2026-09-24): '' type = not set; '' rate = the company default for the type
  agencyType: '',
  commissionRatePct: '',
  /** An online agency (2026-12-15) - beside the type; anyone who may edit the agency sets it. */
  isOnline: false,
  // Section 3 — Sales
  isNewAgency: false,
  sellsOurProjects: false,
  lastSaleDate: '',
  lastUnitsSold: '',
  totalUnitsSold: '',
  // Section 4 — Office
  officeType: '',
  physicalOffice: false,
  address: '',
  province: '',
  zone: '',
  latitude: '',
  longitude: '',
  // Section 5 — Marketing
  photos: [] as { url: string; name?: string }[],
  numSalesAgents: '',
  advertisesOurProjects: false,
  paidAds: false,
  // Section 6 — Social
  existingRelationship: '',
  facebook: '',
  instagram: '',
  tiktok: '',
  linkedin: '',
  otherSocial: '',
  youtube: '',
  groupChatLink: '',
  /** The agency's logo, a URL from /agencies/photos/upload (2026-12-10). */
  logo: '',
  // Section 7 — Management
  level: '',
  priority: '',
  visitFrequency: '',
  assignedCloserId: '',
  type: '',
  classification: '',
  remark: '',
  originalMessage: '',
  propertyTypes: [] as string[],
  mainProjects: [] as string[],
  // tag input buffer
  _projectInput: '',
};

type FormState = typeof emptyForm;

export const OFFICE_TYPES: { value: string; label: string }[] = [
  { value: 'physical_office', label: 'Physical Office' },
  { value: 'booth', label: 'Booth' },
  { value: 'non_physical', label: 'Non-Physical Office' },
];

/**
 * หัวข้อ 3-6 ที่ยังขาด — ต้องตรงกับ missingAgencyProfile() ฝั่ง API
 * (api/src/agency/agency-profile.util.ts) แก้ที่ไหนต้องแก้ทั้งสองที่
 */
function missingProfile(f: FormState): string[] {
  const miss: string[] = [];
  // 1. Contact — ต้องติดต่อ agency ได้
  if (!f.email.trim()) miss.push('Email (Section 1)');
  if (!f.ownerName.trim()) miss.push('Owner / Contact Person (Section 1)');
  if (!f.phone.trim()) miss.push('Phone (Section 1)');
  // 3. Sales — agency ใหม่ยังไม่มีประวัติการขาย
  if (!f.isNewAgency) {
    if (!f.lastSaleDate) miss.push('Last Sale Date (Section 3)');
    if (f.lastUnitsSold === '') miss.push('Last Units Sold (Section 3)');
    if (f.totalUnitsSold === '') miss.push('Total Units Sold (Section 3)');
  }
  // 4. Office — Latitude/Longitude are captured from the Google Map Link, not entered by hand.
  if (!f.officeType) miss.push('Office Type (Section 4)');
  if (!f.province.trim()) miss.push('Province (Section 4)');
  if (!f.zone.trim()) miss.push('Zone (Section 4)');
  if (f.officeType) {
    if (!f.address.trim()) miss.push(f.officeType === 'non_physical' ? 'Personal Address (Section 4)' : 'Address (Section 4)');
    if (f.officeType !== 'non_physical' && !f.locationLink.trim()) miss.push('Google Map Link (Section 4)');
  }
  // Agency photo + sales agents (part of Office Information)
  if (!f.photos.length) miss.push('Agency Photo — at least 1 (Section 4)');
  if (f.numSalesAgents === '') miss.push('Number of Sales Agents (Section 4)');
  // 5. Existing project / relationship (Social Media)
  if (!f.existingRelationship) miss.push('Existing Project / Relationship (Section 6)');
  else if (f.existingRelationship === 'have'
    && ![f.facebook, f.instagram, f.tiktok, f.linkedin, f.otherSocial].some((v) => v.trim())) {
    miss.push('At least one relationship detail (Section 6)');
  }
  return miss;
}

// ── Section wrapper ──────────────────────────────────────────────────────────

function Section({
  title,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <Accordion
      expanded={expanded}
      onChange={onToggle}
      disableGutters
      elevation={0}
      sx={{
        '&:before': { display: 'none' },
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        mb: 1,
      }}
    >
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ bgcolor: 'action.hover', borderRadius: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>{title}</Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={2}>{children}</Stack>
      </AccordionDetails>
    </Accordion>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  editFor?: AgencyFull | null;
  onClose: () => void;
  onSaved: () => void;
}

export default function AddAgencyDialog({ open, editFor, onClose, onSaved }: Props) {
  const { t } = useT();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const [form, setForm] = useState<FormState>({ ...emptyForm });
  // Snapshot of the form as it was when the dialog opened — anything different is unsaved typing (UX-017).
  const [baseline, setBaseline] = useState(() => JSON.stringify(emptyForm));
  const [agreementFile, setAgreementFile] = useState<File | null>(null);
  const [messageFile, setMessageFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [snack, setSnack] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);

  // Unsaved-changes guard (UX-017) + auto-saved draft for NEW agencies only (not while editing).
  const dirty = open && (JSON.stringify(form) !== baseline || !!agreementFile || !!messageFile);
  const guard = useUnsavedGuard(dirty);
  const creating = open && !editFor;
  // key is null while closed so each open re-reads storage; only persist once something was typed
  const draft = useDraft<FormState>(creating ? 'new-agency' : null, form, creating && dirty);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = creating && !draftHandled && !!draft.saved;
  // Confirmed discard of a new agency also drops its stored draft, so it is not offered again.
  const discardAndClose = () => { if (dirty && !editFor) draft.clear(); onClose(); };

  // Coordinates (2026-09-28). They are no longer required, but this is where they get filled in:
  // type or paste a pair, or press the button to read them out of the Google Map Link above.
  const [coordText, setCoordText] = useState('');
  const [coordBusy, setCoordBusy] = useState(false);
  const [coordMsg, setCoordMsg] = useState('');
  /** Text → form.latitude/longitude. Blank clears them; anything unreadable leaves them cleared. */
  const applyCoordText = (text: string) => {
    setCoordText(text);
    setCoordMsg('');
    const hit = parseCoords(text);
    setForm((prev) => ({
      ...prev,
      latitude: hit ? String(hit.lat) : '',
      longitude: hit ? String(hit.lng) : '',
    }));
  };
  const fillCoordsFromLink = async () => {
    const link = form.locationLink.trim();
    if (!link) { setCoordMsg('Paste the Google Map Link first.'); return; }
    setCoordBusy(true); setCoordMsg('');
    try {
      const hit = await coordsFrom(link);
      if (!hit) { setCoordMsg('No coordinates in that link — open it in Google Maps and copy the full link.'); return; }
      setCoordText(formatCoords(hit.lat, hit.lng));
      setForm((prev) => ({ ...prev, latitude: String(hit.lat), longitude: String(hit.lng) }));
      setCoordMsg('Coordinates filled in from the link.');
    } catch (e) {
      setCoordMsg(errMsg(e));
    } finally {
      setCoordBusy(false);
    }
  };

  // อัปโหลดรูป agency ทีละหลายไฟล์ — เก็บ url ไว้ในฟอร์ม แล้วบันทึกพร้อม agency
  const onPickPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setPhotoBusy(true); setError('');
    try {
      const added: { url: string; name?: string }[] = [];
      for (const file of files) {
        const fd = new FormData(); fd.append('file', file);
        const { data } = await api.post<{ url: string; name: string }>('/agencies/photos/upload', fd);
        added.push(data);
      }
      setForm((p) => ({ ...p, photos: [...p.photos, ...added] }));
    } catch (x) { setError(errMsg(x)); } finally { setPhotoBusy(false); }
  };

  // The logo goes up through the same upload as the office photos; only the URL is kept (2026-12-10).
  const [logoBusy, setLogoBusy] = useState(false);
  const onPickLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoBusy(true); setError('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post<{ url: string; name: string }>('/agencies/photos/upload', fd);
      setForm((p) => ({ ...p, logo: data.url }));
    } catch (x) { setError(errMsg(x)); } finally { setLogoBusy(false); }
  };

  /**
   * Open the attachment recorded against this agency.
   *
   * Through `openAuthedFile` rather than an `<a href>`: the API authenticates with a bearer header,
   * so a plain link sends no token and the browser shows a bare 401 the page cannot explain. The
   * route answers `Content-Disposition: inline`, so this opens rather than saves.
   */
  const [fileBusy, setFileBusy] = useState(false);
  const openOriginalMessageFile = async () => {
    if (!editFor?.id) return;
    setFileBusy(true); setError('');
    try {
      await openAuthedFile(`/agencies/${editFor.id}/original-message-file/download`);
    } catch (x) { setError(errMsg(x)); } finally { setFileBusy(false); }
  };

  // duplicate check
  const [dupHits, setDupHits] = useState<DupHit[]>([]);
  const [taxIdTaken, setTaxIdTaken] = useState<{ id: string; code?: string | null; name: string } | null>(null);
  const [phoneDup, setPhoneDup] = useState<DupHit[]>([]);
  const dupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // closers list
  const [closers, setClosers] = useState<EmpOpt[]>([]);

  // Controlled accordion sections — validation can auto-open the section of the first error.
  const [openMap, setOpenMap] = useState<Record<number, boolean>>({ 1: true });
  const toggleSection = (n: number) => setOpenMap((p) => ({ ...p, [n]: !p[n] }));

  /**
   * ── The people pickers ───────────────────────────────────────────────────
   *
   * Both of these used to fetch `/employees`, which is `@Roles('admin','closer')`: for a
   * salesperson, a staff account or a read-only account it answered **403**, the `.catch` swallowed
   * it, and the Closer and Seller dropdowns came up EMPTY with nothing on screen saying why. Nobody
   * could assign a closer or a seller from this form unless they were an admin.
   *
   * They now ask `/employees/options`, which is open to any signed-in user and returns names and
   * codes only. The `position` filter does the narrowing the client used to attempt — and `list()`
   * never honoured the `?position=closer` it was sent, so even an admin's "Closers" list was really
   * everyone.
   *
   * Two other things were wrong and are fixed here:
   *   - both effects ran on MOUNT with `[]` deps, so a page that merely renders this dialog closed
   *     fired three requests. They are gated on `open` now, like the rate effect below always was.
   *   - the old failure path retried the unfiltered list, which could only 403 for the same reason.
   *     A fallback makes sense for a 404; for a refusal it just doubles the failure.
   */
  const [peopleError, setPeopleError] = useState('');
  useEffect(() => {
    if (!open) return;
    setPeopleError('');
    api.get<EmpOpt[]>('/employees/options', { params: { position: 'closer' } })
      .then((r) => {
        const rows = r.data ?? [];
        if (rows.length) { setClosers(rows); return; }
        /**
         * Nobody holds the Closer position. Until now `?position=closer` was ignored by the server,
         * so this list was really EVERYONE — narrowing it correctly could otherwise leave an admin
         * unable to choose anyone at all. Show the full roster and say why, rather than an empty
         * box: the data is what needs fixing, and silence is how this went unnoticed for so long.
         */
        return api.get<EmpOpt[]>('/employees/options').then((all) => {
          setClosers(all.data ?? []);
          setPeopleError('No one is recorded with the Closer position, so every employee is listed. Set the position on the Employees page to narrow this.');
        });
      })
      .catch((x) => setPeopleError(errMsg(x)));
  }, [open]);

  // Assigned seller (AgencyAssignment) — sales + closer
  // Commission rate defaults (8% Company / 3% Freelance) and whether this person may change the rate.
  // The server decides both; the form only mirrors them.
  const [rateCfg, setRateCfg] = useState<{ companyDefaultPct: number; freelanceDefaultPct: number; canEditAgencyRates: boolean } | null>(null);
  // Until the person types in the rate box, it shows the default for the chosen type.
  const [rateTouched, setRateTouched] = useState(false);
  useEffect(() => {
    if (!open) return;
    setRateTouched(false);
    api.get('/commission-settings').then((r) => setRateCfg(r.data)).catch(() => setRateCfg(null));
  }, [open]);
  const canRate = !!rateCfg?.canEditAgencyRates;
  const typeDefault = form.agencyType === 'company' ? rateCfg?.companyDefaultPct
    : form.agencyType === 'freelance' ? rateCfg?.freelanceDefaultPct : undefined;
  const rateShown = form.commissionRatePct !== '' || rateTouched ? form.commissionRatePct : (typeDefault != null ? String(typeDefault) : '');
  /** What is saved: null = follows the default for the type; a number = this agency's contract rate. */
  const rateToSave = (): number | null => {
    if (!form.agencyType || rateShown.trim() === '') return null;
    const n = Math.round(Number(rateShown) * 100) / 100;
    return typeDefault != null && n === typeDefault ? null : n;
  };
  const typeLabel = form.agencyType === 'company' ? 'Company' : form.agencyType === 'freelance' ? 'Freelance' : '';
  const rateHelper = (() => {
    if (!form.agencyType) return canRate ? 'Choose the agency type first' : 'Agency type not set yet';
    const n = rateShown.trim() === '' ? null : Number(rateShown);
    const isDefault = n === null || (typeDefault != null && n === typeDefault);
    const base = isDefault
      ? `${typeLabel} default${typeDefault != null ? ` (${typeDefault}%)` : ''}`
      : `Contract rate — the ${typeLabel} default is ${typeDefault ?? '?'}%. Used for new deals while the agreement is in force.`;
    return canRate ? base : `${base} · set by a manager or an administrator`;
  })();

  const [sellers, setSellers] = useState<EmpOpt[]>([]);
  // Main seller and co-sellers (owner, 2026-12-22: two people look after one agency; 2026-12-28:
  // "another seller or multiply seller on each agency" - any number of co-sellers).
  const [sellerId, setSellerId] = useState('');
  const [coSellerIds, setCoSellerIds] = useState<string[]>([]);
  const origCoRef = useRef('');
  /** The co-sellers as one comparable text: their order does not matter to the server. */
  const coKey = (ids: readonly string[]) => [...ids].sort().join(',');
  const photos = useStaffPhotos();
  // Who may change the seller here, and to whom (owner, 2026-12-11 - auth/assignmentAccess.ts): the
  // picker is locked for those the server would refuse, and a non-manager is not offered themselves.
  const { user } = useAuth();
  const canAssign = mayAssignAgencies(user);
  const origSellerRef = useRef('');
  useEffect(() => {
    if (!open) return;
    // The seller picker wants both: sales people and closers can hold an agency.
    api.get<EmpOpt[]>('/employees/options', { params: { position: 'sales,closer' } })
      .then((r) => setSellers(r.data ?? []))
      .catch((x) => setPeopleError(errMsg(x)));
  }, [open]);

  /**
   * Whether `form.photos` holds the agency's real photos (2026-11-30).
   *
   * The list rows the dialog is opened from leave `photos` out (AGENCY_BULK_OMIT keeps the list
   * light), so the form used to start from [] and every save sent `photos: []` - wiping the
   * agency's photos whenever it was edited from a list. Until the full record has been read the
   * save leaves `photos` out altogether, so an empty list can never overwrite a real one.
   */
  const [photosLoaded, setPhotosLoaded] = useState(true);

  // ── Populate form when editing ──────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    setDraftHandled(false);
    if (editFor) {
      const initial: FormState = {
        name: editFor.name ?? '',
        ownerName: editFor.ownerName ?? '',
        phone: editFor.phone ?? '',
        email: editFor.email ?? '',
        whatsapp: (editFor as any).whatsapp ?? '',
        wechat: (editFor as any).wechat ?? '',
        lineId: (editFor as any).lineId ?? '',
        lineOa: (editFor as any).lineOa ?? '',
        communicationPreference: (editFor as any).communicationPreference ?? '',
        taxId: editFor.taxId ?? '',
        website: editFor.website ?? '',
        locationLink: editFor.locationLink ?? '',
        status: editFor.status ?? 'active',
        isNewAgency: (editFor as any).isNewAgency ?? false,
        officeType: (editFor as any).officeType ?? '',
        photos: Array.isArray((editFor as any).photos) ? (editFor as any).photos : [],
        existingRelationship: (editFor as any).existingRelationship ?? '',
        agreementActive: editFor.agreementActive ?? false,
        // #2 — date columns come back as ISO timestamps; <input type="date"> ต้องการ YYYY-MM-DD ไม่งั้นแสดง mm/dd/yyyy ว่าง
        agreementStartDate: (editFor.agreementStartDate ?? '').slice(0, 10),
        agreementExpiry: (editFor.agreementExpiry ?? '').slice(0, 10),
        agencyType: (editFor as { agencyType?: string | null }).agencyType ?? '',
        commissionRatePct: (editFor as { commissionRatePct?: number | null }).commissionRatePct != null
          ? String((editFor as { commissionRatePct?: number | null }).commissionRatePct) : '',
        isOnline: (editFor as { isOnline?: boolean | null }).isOnline === true,
        sellsOurProjects: editFor.sellsOurProjects ?? false,
        lastSaleDate: (editFor.lastSaleDate ?? '').slice(0, 10),
        lastUnitsSold: editFor.lastUnitsSold != null ? String(editFor.lastUnitsSold) : '',
        totalUnitsSold: editFor.totalUnitsSold != null ? String(editFor.totalUnitsSold) : '',
        physicalOffice: editFor.physicalOffice ?? false,
        address: editFor.address ?? '',
        province: editFor.province ?? '',
        zone: editFor.zone ?? '',
        latitude: editFor.latitude != null ? String(editFor.latitude) : '',
        longitude: editFor.longitude != null ? String(editFor.longitude) : '',
        numSalesAgents: editFor.numSalesAgents != null ? String(editFor.numSalesAgents) : '',
        advertisesOurProjects: editFor.advertisesOurProjects ?? false,
        paidAds: editFor.paidAds ?? false,
        facebook: editFor.facebook ?? '',
        instagram: editFor.instagram ?? '',
        tiktok: editFor.tiktok ?? '',
        linkedin: editFor.linkedin ?? '',
        otherSocial: editFor.otherSocial ?? '',
        youtube: editFor.youtube ?? '',
        groupChatLink: editFor.groupChatLink ?? '',
        logo: editFor.logo ?? '',
        level: editFor.level ?? '',
        priority: editFor.priority ?? '',
        visitFrequency: editFor.visitFrequency != null ? String(editFor.visitFrequency) : '',
        assignedCloserId: editFor.assignedCloserId ?? '',
        type: editFor.type ?? '',
        classification: editFor.classification ?? '',
        remark: editFor.remark ?? '',
        originalMessage: (editFor as { originalMessage?: string }).originalMessage ?? '',
        propertyTypes: editFor.propertyTypes ?? [],
        mainProjects: editFor.mainProjects ?? [],
        _projectInput: '',
      };
      setForm(initial);
      const rowHasPhotos = Array.isArray((editFor as { photos?: unknown }).photos);
      setPhotosLoaded(rowHasPhotos);
      if (!rowHasPhotos && editFor.id) {
        api.get<{ photos?: { url: string; name?: string }[] }>(`/agencies/${editFor.id}`)
          .then((r) => {
            const stored = Array.isArray(r.data?.photos) ? r.data.photos : [];
            // keep anything added while this was loading
            setForm((p) => ({ ...p, photos: [...stored, ...p.photos.filter((x) => !stored.some((y) => y.url === x.url))] }));
            setPhotosLoaded(true);
          })
          .catch(() => undefined); // stays unloaded: the save keeps leaving photos out
      }
      setCoordText(formatCoords(initial.latitude, initial.longitude));
      setCoordMsg('');
      setBaseline(JSON.stringify(initial));
      const rows = editFor.assignments ?? [];
      const sid = rows.find((x) => x.seat === 'main')?.employee?.id ?? rows.find((x) => x.employee?.id && x.seat !== 'co')?.employee?.id ?? '';
      const cids = rows.filter((x) => x.seat === 'co' && x.employee?.id && x.employee.id !== sid).map((x) => x.employee!.id as string);
      setSellerId(sid); origSellerRef.current = sid;
      setCoSellerIds(cids); origCoRef.current = coKey(cids);
    } else {
      setForm({ ...emptyForm });
      setPhotosLoaded(true);
      setCoordText(''); setCoordMsg('');
      setBaseline(JSON.stringify(emptyForm));
      setAgreementFile(null);
      setMessageFile(null);
      setSellerId(''); origSellerRef.current = '';
      setCoSellerIds([]); origCoRef.current = '';
    }
    // Section defaults: 1 always open; 2 & 6 collapsed; 3-5 open on Create / collapsed on Edit.
    setOpenMap({ 1: true, 2: false, 3: !editFor, 4: !editFor, 5: !editFor, 6: !editFor, 7: false });
    setError('');
    setDupHits([]);
    setTaxIdTaken(null);
    setPhoneDup([]);
  }, [open, editFor]);

  // ── Duplicate check (debounced) ──────────────────────────────────────────
  const checkDup = useCallback(
    (name: string, phone: string, email: string, taxId = '') => {
      if (dupTimer.current) clearTimeout(dupTimer.current);
      if (!name && !phone && !email && !taxId) { setDupHits([]); setTaxIdTaken(null); setPhoneDup([]); return; }
      dupTimer.current = setTimeout(async () => {
        try {
          const params: Record<string, string> = {};
          if (name.length >= 3) params.name = name;
          if (phone) params.phone = phone;
          if (email) params.email = email;
          if (taxId.trim()) params.taxId = taxId.trim();
          if (editFor) params.excludeId = editFor.id;
          if (!Object.keys(params).length) return;
          const { data } = await api.get('/agencies/check-duplicate', { params });
          // backend returns { duplicates, taxIdTaken, phoneDuplicates }; also tolerate a bare array (old shape)
          const list: DupHit[] = Array.isArray(data)
            ? data
            : (Array.isArray(data?.duplicates) ? data.duplicates : []);
          const hits: DupHit[] = editFor ? list.filter((d) => d.id !== editFor.id) : list;
          setDupHits(hits);
          setTaxIdTaken(data?.taxIdTaken ?? null);
          setPhoneDup(Array.isArray(data?.phoneDuplicates) ? data.phoneDuplicates : []);
        } catch { /* silent */ }
      }, 600);
    },
    [editFor],
  );

  // ── Form field helpers ──────────────────────────────────────────────────
  const setStr = (key: keyof FormState, val: string) => {
    setForm((prev) => {
      const next = { ...prev, [key]: val };
      if (key === 'name' || key === 'phone' || key === 'email' || key === 'taxId') {
        checkDup(next.name, next.phone, next.email, next.taxId);
      }
      return next;
    });
  };

  const setBool = (key: keyof FormState, val: boolean) =>
    setForm((prev) => ({ ...prev, [key]: val }));

  // Add months without timezone issues (returns YYYY-MM-DD)
  const addMonths = (dateStr: string, n: number) => {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1 + n, d);
    const p = (x: number) => String(x).padStart(2, '0');
    return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
  };

  // Selecting the agreement start date → auto-calculates the expiry date (+6 months)
  const onAgreementStartChange = (start: string) =>
    setForm((prev) => ({ ...prev, agreementStartDate: start, agreementExpiry: start ? addMonths(start, 6) : prev.agreementExpiry }));

  // ── Agreement expiry warning ──────────────────────────────────────────────
  const agreementDaysLeft = (() => {
    if (!form.agreementExpiry) return null;
    const diff = new Date(form.agreementExpiry).getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    return days;
  })();

  // ── Sales score ──────────────────────────────────────────────────────────
  const salesScore = SCORE_LABEL(Number(form.totalUnitsSold) || 0);


  // ── Property types ────────────────────────────────────────────────────────
  const togglePropertyType = (pt: string) => {
    setForm((prev) => {
      const next = prev.propertyTypes.includes(pt)
        ? prev.propertyTypes.filter((x) => x !== pt)
        : [...prev.propertyTypes, pt];
      return { ...prev, propertyTypes: next };
    });
  };

  // ── Main projects tag input ───────────────────────────────────────────────
  const addProject = () => {
    const val = form._projectInput.trim();
    if (!val || form.mainProjects.includes(val)) return;
    setForm((prev) => ({ ...prev, mainProjects: [...prev.mainProjects, val], _projectInput: '' }));
  };

  const removeProject = (p: string) =>
    setForm((prev) => ({ ...prev, mainProjects: prev.mainProjects.filter((x) => x !== p) }));

  // ── Submit ────────────────────────────────────────────────────────────────
  const save = async () => {
    // Collect required fields that are still empty and report them all at once
    const missing: string[] = [];
    if (!form.name.trim()) missing.push('Agency Name (Section 1)');
    // Imported agencies often lack a contact/phone — required only when creating new, optional when editing
    if (!editFor) {
      if (!form.ownerName.trim()) missing.push('Contact Person (Section 1)');
      // Sections 3-5 are required for a NEW agency. Editing stays open so the
      // 1,800+ imported agencies can still be corrected a field at a time.
      missing.push(...missingProfile(form));
    }
    if (missing.length) {
      // Auto-open the accordion section that contains the first missing field.
      const sec = missing[0].match(/\(Section (\d)\)/);
      if (sec) setOpenMap((p) => ({ ...p, [Number(sec[1])]: true }));
      setError(`Some required fields are missing — please fill in: ${missing.join(' · ')}`);
      return;
    }
    const negative = ([
      ['lastUnitsSold', 'Last Units Sold (Section 3)'],
      ['totalUnitsSold', 'Total Units Sold (Section 3)'],
      ['numSalesAgents', 'Number of Sales Agents (Section 4)'],
    ] as const).filter(([k]) => form[k] !== '' && Number(form[k]) < 0).map(([, label]) => label);
    if (negative.length) {
      setError(`These numbers cannot be negative: ${negative.join(' · ')}`);
      return;
    }
    if (canRate && form.agencyType && rateShown.trim() !== '') {
      const n = Number(rateShown);
      if (!Number.isFinite(n) || n <= 0 || n > 100) {
        setOpenMap((p) => ({ ...p, 2: true }));
        setError('Commission rate must be more than 0% and at most 100% (Section 2).');
        return;
      }
    }
    setSaving(true);
    setError('');

    // Nobody typed coordinates but there is a map link — read it now, so the agency is saved with a
    // location. Best-effort: a link the server cannot open must not stop the agency being saved.
    let lat = form.latitude;
    let lng = form.longitude;
    if (!lat && form.locationLink.trim()) {
      try {
        const hit = await coordsFrom(form.locationLink.trim());
        if (hit) { lat = String(hit.lat); lng = String(hit.lng); }
      } catch { /* saved without coordinates — they can be added later */ }
    }

    /**
     * A link or address emptied while editing is sent as null, so it is cleared (2026-12-10). It
     * used to be sent as `undefined` - left out - so a wrong website or a closed Facebook page
     * could be corrected but never removed. A new agency still leaves empty fields out.
     */
    const clearable = (v: string) => (v.trim() ? v.trim() : editFor ? null : undefined);

    const payload: Record<string, any> = {
      name: form.name,
      ownerName: form.ownerName || undefined,
      phone: form.phone || undefined,
      email: form.email || undefined,
      whatsapp: form.whatsapp || undefined,
      wechat: clearable(form.wechat),
      lineId: clearable(form.lineId),
      lineOa: clearable(form.lineOa),
      communicationPreference: form.communicationPreference || undefined,
      taxId: form.taxId.trim() || undefined,
      website: clearable(form.website),
      locationLink: clearable(form.locationLink),
      status: form.status,
      // Having agreement dates = treat as an active agreement (keep the toggle in sync with real data)
      agreementActive: form.agreementStartDate || form.agreementExpiry ? true : form.agreementActive,
      agreementStartDate: form.agreementStartDate || undefined,
      agreementExpiry: form.agreementExpiry || undefined,
      // Only sent by someone allowed to change them — anyone else's save leaves them untouched.
      ...(canRate ? { agencyType: form.agencyType || null, commissionRatePct: rateToSave() } : {}),
      // Left out when the row being edited never carried it and it was not switched on, so an
      // agency opened from a list without the field keeps whatever it has.
      ...(editFor && (editFor as { isOnline?: boolean }).isOnline === undefined && !form.isOnline ? {} : { isOnline: form.isOnline }),
      isNewAgency: form.isNewAgency,
      officeType: form.officeType || undefined,
      ...(photosLoaded ? { photos: form.photos } : {}),
      existingRelationship: form.existingRelationship || undefined,
      sellsOurProjects: form.sellsOurProjects,
      lastSaleDate: form.lastSaleDate || undefined,
      lastUnitsSold: form.lastUnitsSold ? Number(form.lastUnitsSold) : undefined,
      totalUnitsSold: form.totalUnitsSold ? Number(form.totalUnitsSold) : undefined,
      physicalOffice: form.physicalOffice,
      address: clearable(form.address),
      province: form.province || undefined,
      zone: form.zone || undefined,
      latitude: lat ? Number(lat) : undefined,
      longitude: lng ? Number(lng) : undefined,
      numSalesAgents: form.numSalesAgents ? Number(form.numSalesAgents) : undefined,
      advertisesOurProjects: form.advertisesOurProjects,
      paidAds: form.paidAds,
      facebook: clearable(form.facebook),
      instagram: clearable(form.instagram),
      tiktok: clearable(form.tiktok),
      linkedin: clearable(form.linkedin),
      youtube: clearable(form.youtube),
      otherSocial: clearable(form.otherSocial),
      groupChatLink: clearable(form.groupChatLink),
      logo: clearable(form.logo),
      level: form.level || undefined,
      priority: form.priority || undefined,
      visitFrequency: form.visitFrequency ? Number(form.visitFrequency) : undefined,
      assignedCloserId: form.assignedCloserId || undefined,
      type: form.type || undefined,
      classification: form.classification || undefined,
      remark: form.remark || undefined,
      originalMessage: form.originalMessage || undefined,
      propertyTypes: form.propertyTypes.length ? form.propertyTypes : undefined,
      mainProjects: form.mainProjects.length ? form.mainProjects : undefined,
    };

    const uploadAgreement = async (agencyId: string) => {
      if (!agreementFile) return;
      const fd = new FormData();
      fd.append('file', agreementFile);
      await api.post(`/agencies/${agencyId}/agreement-file`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    };
    const uploadMessageFile = async (agencyId: string) => {
      if (!messageFile) return;
      const fd = new FormData();
      fd.append('file', messageFile);
      await api.post(`/agencies/${agencyId}/original-message-file`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    };

    try {
      let agencyId = editFor?.id ?? '';
      if (editFor) {
        await api.patch(`/agencies/${editFor.id}`, payload);
        await uploadAgreement(editFor.id);
        await uploadMessageFile(editFor.id);
        setSnack('Agency saved successfully');
      } else {
        const { data } = await api.post('/agencies', payload);
        draft.clear();
        agencyId = data?.id ?? '';
        if (data?.id) { await uploadAgreement(data.id); await uploadMessageFile(data.id); }
        setSnack('Agency created successfully');
      }
      /**
       * The main seller and co-sellers, if any was changed (auto-affects Matrix / Sale Plan / Reports).
       *
       * One call sets them all (owner, 2026-12-22: `PUT /assignments/sellers`; `coIds` since
       * 2026-12-28), so the agency is never left half-changed, and a refusal is shown (2026-12-10).
       * It used to be two calls, the new seller given before the old one was taken off.
       */
      if (agencyId && (sellerId !== origSellerRef.current || coKey(coSellerIds) !== origCoRef.current)) {
        try {
          const { data: now } = await api.put<{ mainId: string | null; coIds?: string[] }>('/assignments/sellers', {
            agencyId, mainId: sellerId || null, coIds: sellerId ? coSellerIds : [],
          });
          origSellerRef.current = now?.mainId ?? ''; origCoRef.current = coKey(now?.coIds ?? []);
        } catch (x) {
          setError(`The agency was saved, but the sellers were not changed: ${errMsg(x)}`);
          onSaved();
          return;
        }
      }
      setAgreementFile(null);
      setMessageFile(null);
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────

  /**
   * The agency's current sellers are always choices, whatever their position (2026-12-10). The
   * picker lists sales and closers only, so a seller holding any other position showed as an empty
   * box - an agency that has a seller looked, in its own editor, like one without.
   */
  const pickable = assigneeChoices(user, sellers);
  const sellerChoices: EmpOpt[] = [
    ...pickable,
    ...(editFor?.assignments ?? [])
      .map((x) => x.employee)
      .filter((e): e is { id: string; name: string } => !!e?.id && !!e?.name && !pickable.some((s) => s.id === e.id))
      .map((e) => ({ id: e.id, code: '', name: e.name })),
  ];

  const agencyCodeDisplay = editFor?.code
    ? editFor.code
    : 'Agency-XXXX (auto)';

  return (
    <>
      <Dialog
        open={open}
        onClose={guard(discardAndClose)}
        fullWidth
        maxWidth="md"
        fullScreen={isMobile}
        scroll="paper"
        PaperProps={{ sx: { backgroundImage: 'none', bgcolor: 'background.paper' } }}
        slotProps={{ backdrop: { sx: { bgcolor: 'rgba(0,0,0,0.75)' } } }}
      >
        <DialogTitle>
          {editFor
            ? `Edit Agency: ${editFor.name}`
            : 'Add New Agency'}
        </DialogTitle>

        <DialogContent dividers>
          <Stack spacing={1} mt={0.5}>
            {showRestore && (
              <Alert severity="info"
                action={<>
                  <Button color="inherit" size="small" onClick={() => { if (draft.saved) setForm({ ...emptyForm, ...draft.saved }); setDraftHandled(true); }}>Restore</Button>
                  <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
                </>}>
                You have an unsaved agency draft from before.
              </Alert>
            )}
            {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
            {/* The people pickers used to fail in silence and simply come up empty. */}
            {peopleError && <Alert severity="warning" onClose={() => setPeopleError('')}>{peopleError}</Alert>}

            {/* Tax ID / National ID ซ้ำ — บล็อก */}
            {taxIdTaken && (
              <Alert severity="error" icon={<Block fontSize="small" />}>
                <Typography variant="body2" fontWeight={700}>This Tax ID / National ID is already registered</Typography>
                <Typography variant="caption" display="block">
                  Used by {taxIdTaken.code ? `${taxIdTaken.code} — ` : ''}{taxIdTaken.name}. An ID number must be unique; change it to continue.
                </Typography>
              </Alert>
            )}

            {/* เบอร์โทรซ้ำ — เตือน (ยังบันทึกได้) */}
            {!taxIdTaken && phoneDup.length > 0 && (
              <Alert severity="warning" icon={<WarningAmberIcon />}>
                <Typography variant="body2" fontWeight={600}>This phone number is already used — you can still save:</Typography>
                {phoneDup.slice(0, 4).map((h) => (
                  <Typography key={h.id} variant="caption" display="block">• {dupLine(h)}</Typography>
                ))}
              </Alert>
            )}

            {/* Duplicate warning */}
            {dupHits.length > 0 && (
              <Alert severity="warning" icon={<WarningAmberIcon />}>
                <Typography variant="body2" fontWeight={600}>
                  Duplicate record found ({dupHits.length} item{dupHits.length > 1 ? 's' : ''}):
                </Typography>
                {dupHits.map((h) => (
                  <Typography key={h.id} variant="caption" display="block">
                    • {dupLine(h, true)}
                  </Typography>
                ))}
                <Typography variant="caption" color="text.secondary">
                  You can still proceed to create
                </Typography>
              </Alert>
            )}

            {/* ── SECTION 1: General Information ── */}
            <Section title="1. General Information" expanded={!!openMap[1]} onToggle={() => toggleSection(1)}>
              {/* Agency code (read-only display) */}
              <TextField
                label="Agency Code"
                value={agencyCodeDisplay}
                disabled
                size="small"
                helperText="Code is auto-generated by the system"
              />

              <TextField
                label="Agency Name"
                value={form.name}
                onChange={(e) => setStr('name', e.target.value)}
                onBlur={() => checkDup(form.name, form.phone, form.email)}
                required
                size="small"
              />

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Contact Person"
                  value={form.ownerName}
                  onChange={(e) => setStr('ownerName', e.target.value)}
                  required
                  size="small"
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Phone"
                  value={form.phone}
                  onChange={(e) => setStr('phone', e.target.value)}
                  onBlur={() => checkDup(form.name, form.phone, form.email)}
                  required
                  error={!editFor && !form.phone.trim()}
                  size="small"
                  sx={{ flex: 1 }}
                />
              </Stack>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setStr('email', e.target.value)}
                  onBlur={() => checkDup(form.name, form.phone, form.email)}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Website"
                  value={form.website}
                  onChange={(e) => setStr('website', e.target.value)}
                  size="small"
                  placeholder="https://"
                  sx={{ flex: 1 }}
                />
              </Stack>

              {/* #4 P1 — WhatsApp / LINE contact + preferred channel */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="WhatsApp" value={form.whatsapp} onChange={(e) => setStr('whatsapp', e.target.value)}
                  size="small" placeholder="WhatsApp number" sx={{ flex: 1 }} />
                <TextField label="LINE ID" value={form.lineId} onChange={(e) => setStr('lineId', e.target.value)}
                  size="small" placeholder="@lineid or ID" sx={{ flex: 1 }} />
                <TextField label="LINE OA" value={form.lineOa} onChange={(e) => setStr('lineOa', e.target.value)}
                  size="small" placeholder="Official Account id" sx={{ flex: 1 }} />
                <TextField label="WeChat" value={form.wechat} onChange={(e) => setStr('wechat', e.target.value)}
                  size="small" placeholder="WeChat ID or link" inputProps={{ maxLength: 200 }} sx={{ flex: 1 }} />
                <TextField select label="Preferred channel" value={form.communicationPreference}
                  onChange={(e) => setStr('communicationPreference', e.target.value)} size="small" sx={{ flex: 1 }}>
                  <MenuItem value=""><em>—</em></MenuItem>
                  {['Phone', 'LINE', 'WhatsApp', 'WeChat', 'Email'].map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                </TextField>
              </Stack>

              <TextField
                label="Tax ID / National ID"
                value={form.taxId}
                onChange={(e) => setStr('taxId', e.target.value)}
                onBlur={() => checkDup(form.name, form.phone, form.email, form.taxId)}
                size="small"
                error={!!taxIdTaken}
                helperText={taxIdTaken ? `Already used by ${taxIdTaken.name}${taxIdTaken.code ? ` (${taxIdTaken.code})` : ''} — must be unique` : 'Tax ID / ID card — must not duplicate an existing agency'}
              />

              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                <TextField
                  select
                  label="Status"
                  required
                  value={form.status}
                  onChange={(e) => setStr('status', e.target.value)}
                  size="small"
                  sx={{ minWidth: 160 }}
                >
                  <MenuItem value="active">Active</MenuItem>
                  <MenuItem value="inactive">Inactive</MenuItem>
                </TextField>
                <TextField
                  select
                  label="Main seller"
                  value={sellerId}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSellerId(v);
                    // the main seller is not also a co-seller; with no main seller there are no co-sellers
                    setCoSellerIds((ids) => (v ? ids.filter((id) => id !== v) : []));
                  }}
                  size="small"
                  sx={{ minWidth: 220 }}
                  disabled={!canAssign}
                  helperText={canAssign ? 'Gets the sales credit, the visit plans and the onboarding' : CANNOT_ASSIGN_HINT}
                >
                  <MenuItem value="">— None —</MenuItem>
                  {/* `options` returns no position field, so the closer tag comes from the closers list we already hold. */}
                  {sellerChoices.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}{closers.some((c) => c.id === s.id) ? ' (closer)' : ''}</MenuItem>)}
                </TextField>
                <Autocomplete
                  multiple
                  disableCloseOnSelect
                  size="small"
                  sx={{ minWidth: 260, flex: 1 }}
                  disabled={!canAssign || !sellerId}
                  options={sellerChoices.filter((s) => s.id !== sellerId)}
                  value={sellerChoices.filter((s) => coSellerIds.includes(s.id))}
                  onChange={(_, v) => setCoSellerIds(v.map((s) => s.id))}
                  getOptionLabel={(s) => `${s.name}${closers.some((c) => c.id === s.id) ? ' (closer)' : ''}`}
                  isOptionEqualToValue={(o, v) => o.id === v.id}
                  renderOption={({ key, ...li }, s) => (
                    <li key={key} {...li}>
                      <StaffName name={`${s.name}${closers.some((c) => c.id === s.id) ? ' (closer)' : ''}`} employeeId={s.id} size={22} />
                    </li>
                  )}
                  renderTags={(v, getTagProps) => v.map((s, i) => {
                    const { key, ...tag } = getTagProps({ index: i });
                    return (
                      <Chip key={key} {...tag} size="small" label={s.name}
                        avatar={<Avatar src={staffPhotoFor(photos, { employeeId: s.id, name: s.name })} alt="">{initialsOf(s.name)}</Avatar>} />
                    );
                  })}
                  renderInput={(p) => (
                    <TextField {...p} label="Co-sellers"
                      helperText={!canAssign ? CANNOT_ASSIGN_HINT : !sellerId ? 'Choose the main seller first'
                        : 'Optional, as many as you need. Each one sees and works the agency and its customers'} />
                  )}
                />
              </Stack>

              {/* Notes — free-text notes / original first-contact message (persisted as originalMessage) */}
              <TextField
                label="Notes"
                value={form.originalMessage}
                onChange={(e) => setStr('originalMessage', e.target.value)}
                size="small"
                multiline
                minRows={3}
                fullWidth
                placeholder="Notes about this agency — e.g. the original inquiry / first message (LINE / Facebook / WhatsApp …)"
                helperText="Optional — record notes or the first-contact message, or attach a screenshot below"
              />
              <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button component="label" variant="outlined" size="small" startIcon={<UploadFileIcon />} sx={{ textTransform: 'none' }}>
                  {messageFile ? 'Change Attachment' : 'Attach Screenshot / File'}
                  <input type="file" hidden accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={(e) => setMessageFile(e.target.files?.[0] ?? null)} />
                </Button>
                {messageFile
                  ? <Typography variant="caption" color="text.secondary">{messageFile.name}</Typography>
                  : (editFor as { originalMessageFileName?: string })?.originalMessageFileName
                    /*
                      This used to be plain text. The screen named the attachment and gave nobody a
                      way to open it — the file went in and never came out, and a reader looking at
                      "Current: line-chat.png" had no reason to think it was unreachable. The
                      download route has existed all along with nothing pointing at it.
                    */
                    ? (
                      <Button
                        size="small"
                        variant="text"
                        startIcon={<DownloadIcon />}
                        disabled={fileBusy}
                        onClick={openOriginalMessageFile}
                        sx={{ textTransform: 'none' }}
                      >
                        {(editFor as { originalMessageFileName?: string }).originalMessageFileName}
                      </Button>
                    )
                    : null}
              </Stack>
            </Section>

            {/* ── SECTION 2: Agreement Information ── */}
            <Section title="2. Agreement Information" expanded={!!openMap[2]} onToggle={() => toggleSection(2)}>
              <FormControlLabel
                control={
                  <Switch
                    checked={form.agreementActive}
                    onChange={(e) => setBool('agreementActive', e.target.checked)}
                  />
                }
                label="Active Agency Agreement"
              />

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1 }}>
                <TextField
                  label="Agreement Start Date"
                  type="date"
                  value={form.agreementStartDate}
                  onChange={(e) => onAgreementStartChange(e.target.value)}
                  size="small"
                  InputLabelProps={{ shrink: true }}
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Agreement Expiry Date"
                  type="date"
                  value={form.agreementExpiry}
                  onChange={(e) => setStr('agreementExpiry', e.target.value)}
                  size="small"
                  InputLabelProps={{ shrink: true }}
                  helperText="Auto = start date + 6 months (editable)"
                  sx={{ flex: 1 }}
                />
              </Stack>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 2 }}>
                <TextField
                  select
                  label="Agency Type"
                  value={form.agencyType}
                  onChange={(e) => setStr('agencyType', e.target.value)}
                  size="small"
                  disabled={!canRate}
                  helperText="Decides the default commission rate"
                  sx={{ flex: 1 }}
                >
                  <MenuItem value=""><em>Not set</em></MenuItem>
                  <MenuItem value="company">Company</MenuItem>
                  <MenuItem value="freelance">Freelance</MenuItem>
                </TextField>
                <TextField
                  label="Commission Rate"
                  type="number"
                  value={rateShown}
                  onChange={(e) => { setRateTouched(true); setStr('commissionRatePct', e.target.value); }}
                  size="small"
                  disabled={!canRate || !form.agencyType}
                  InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }}
                  inputProps={{ min: 0.01, max: 100, step: 0.01 }}
                  helperText={rateHelper}
                  sx={{ flex: 1 }}
                />
              </Stack>

              {/* Online agency (owner, 2026-12-15): beside the type, not a third one - a company or
                  a freelancer can sell online. Promotions can be issued to every online agency. */}
              <FormControlLabel
                sx={{ mt: 1 }}
                control={<Switch checked={form.isOnline} onChange={(e) => setBool('isOnline', e.target.checked)} />}
                label="Online agency (sells online)"
              />

              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                  <Button component="label" variant="outlined" size="small" startIcon={<UploadFileIcon />} sx={{ textTransform: 'none' }}>
                    {agreementFile ? 'Change File' : 'Upload Agreement File'}
                    <input type="file" hidden accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={(e) => setAgreementFile(e.target.files?.[0] ?? null)} />
                  </Button>
                  {agreementFile && (
                    <>
                      <Typography variant="body2" noWrap sx={{ maxWidth: 220 }}>{agreementFile.name}</Typography>
                      <Button size="small" color="error" onClick={() => setAgreementFile(null)}>Delete</Button>
                    </>
                  )}
                  <Typography variant="caption" color="text.secondary">(PDF/Word/Image, ≤20MB — uploaded on save)</Typography>
                </Stack>

              {form.agreementExpiry &&
                agreementDaysLeft !== null &&
                agreementDaysLeft <= 90 && (
                  <Alert severity="warning">
                    {agreementDaysLeft <= 0
                      ? `Agreement expired ${Math.abs(agreementDaysLeft)} day(s) ago`
                      : `Agreement expires in ${agreementDaysLeft} day(s)`}
                  </Alert>
                )}
            </Section>

            {/* ── SECTION 3: Sales Performance ── */}
            <Section title="3. Sales Performance" expanded={!!openMap[3]} onToggle={() => toggleSection(3)}>
              {/* Agency ใหม่ = ยังไม่มีประวัติการขาย จึงไม่บังคับ 3 ช่องล่าง */}
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.isNewAgency}
                    onChange={(e) => setBool('isNewAgency', e.target.checked)}
                  />
                }
                label="New Agency (no sales history yet)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={form.sellsOurProjects}
                    onChange={(e) => setBool('sellsOurProjects', e.target.checked)}
                  />
                }
                label="Do They Sell Our Projects?"
              />

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-start">
                <TextField
                  label="Last Sale Date"
                  required={!form.isNewAgency}
                  error={!editFor && !form.isNewAgency && form.lastSaleDate === ''}
                  type="date"
                  value={form.lastSaleDate}
                  onChange={(e) => setStr('lastSaleDate', e.target.value)}
                  size="small"
                  InputLabelProps={{ shrink: true }}
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Last Units Sold"
                  required={!form.isNewAgency}
                  error={!editFor && !form.isNewAgency && form.lastUnitsSold === ''}
                  type="number"
                  value={form.lastUnitsSold}
                  onChange={(e) => setStr('lastUnitsSold', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                  inputProps={{ min: 0 }}
                />
                <TextField
                  label="Total Units Sold"
                  required={!form.isNewAgency}
                  error={!editFor && !form.isNewAgency && form.totalUnitsSold === ''}
                  type="number"
                  value={form.totalUnitsSold}
                  onChange={(e) => setStr('totalUnitsSold', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                  inputProps={{ min: 0 }}
                />
              </Stack>

              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" color="text.secondary">Agency Score:</Typography>
                <Chip
                  label={salesScore}
                  color={SCORE_COLOR(salesScore)}
                  size="small"
                  sx={{ fontWeight: 700 }}
                />
                <Typography variant="caption" color="text.secondary">
                  (A≥50, B≥20, C≥1, D=0 units)
                </Typography>
              </Stack>
            </Section>

            {/* ── SECTION 4: Office Information ── */}
            <Section title="4. Office Information" expanded={!!openMap[4]} onToggle={() => toggleSection(4)}>
              {/* ต้องเลือกประเภทก่อน — Non-Physical Office ใช้ที่อยู่ส่วนตัว ไม่ต้องมี Google Map Link */}
              <FormControl required error={!editFor && !form.officeType}>
                <FormLabel sx={{ fontSize: 13, fontWeight: 700 }}>Office Type</FormLabel>
                <RadioGroup row value={form.officeType}
                  onChange={(e) => {
                    const v = e.target.value;
                    setStr('officeType', v);
                    setBool('physicalOffice', v === 'physical_office');
                  }}>
                  {OFFICE_TYPES.map((o) => (
                    <FormControlLabel key={o.value} value={o.value} control={<Radio size="small" />} label={o.label} />
                  ))}
                </RadioGroup>
                {!editFor && !form.officeType && (
                  <FormHelperText>Choose one before saving</FormHelperText>
                )}
              </FormControl>

              <TextField
                label={form.officeType === 'non_physical' ? "Personal Address" : "Address"}
                required
                error={!editFor && !!form.officeType && form.address.trim() === ''}
                value={form.address}
                onChange={(e) => setStr('address', e.target.value)}
                multiline
                rows={2}
                size="small"
              />

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Province"
                  required
                  error={!editFor && !form.province.trim()}
                  value={form.province}
                  onChange={(e) => setStr('province', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Zone"
                  required
                  error={!editFor && !form.zone.trim()}
                  value={form.zone}
                  onChange={(e) => setStr('zone', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                />
              </Stack>

              {/* Google Map Link — stored as the agency's map URL. */}
              <TextField
                label="Google Map Link"
                required={form.officeType !== 'non_physical'}
                error={!editFor && !!form.officeType && form.officeType !== 'non_physical' && !form.locationLink.trim()}
                value={form.locationLink}
                onChange={(e) => setStr('locationLink', e.target.value)}
                size="small"
                placeholder="Paste a Google Maps link"
                fullWidth
              />

              {/* Coordinates — optional. Used to check how close a check-in was to the agency. */}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
                <TextField
                  label="Coordinates (optional)"
                  value={coordText}
                  onChange={(e) => applyCoordText(e.target.value)}
                  size="small"
                  placeholder="13.7563, 100.5018"
                  helperText={coordMsg || 'Type a pair, or take them from the map link'}
                  sx={{ flex: 1 }}
                />
                <Button size="small" variant="outlined" onClick={fillCoordsFromLink} disabled={coordBusy} sx={{ mt: { sm: 0.25 } }}>
                  {coordBusy ? 'Reading…' : 'Get from link'}
                </Button>
              </Stack>

              {/* Agency Photo — persisted via the existing photos[] array (at least 1 required). */}
              <Box>
                <FormLabel required sx={{ fontSize: 13, fontWeight: 700, display: 'block', mb: 0.5 }}>
                  Agency Photo
                </FormLabel>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Button size="small" variant={form.photos.length ? 'outlined' : 'contained'}
                    component="label" startIcon={<UploadFileIcon />} disabled={photoBusy}>
                    {photoBusy ? 'Uploading…' : 'Add photos'}
                    <input type="file" hidden multiple accept="image/jpeg,image/jpg,image/png,image/webp"
                      onChange={onPickPhotos} />
                  </Button>
                  <Typography variant="caption" color={!editFor && !form.photos.length ? 'error' : 'text.secondary'}>
                    {form.photos.length
                      ? `${form.photos.length} photo(s) attached`
                      : 'JPG, JPEG, PNG or WEBP — at least one photo is required'}
                  </Typography>
                </Stack>
                {form.photos.length > 0 && (
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                    {form.photos.map((ph, i) => (
                      <Box key={i} sx={{ position: 'relative' }}>
                        <Box component="img" src={ph.url} alt={ph.name ?? ''}
                          sx={{ width: 88, height: 88, objectFit: 'cover', borderRadius: 1, border: '1px solid', borderColor: 'divider' }} />
                        <Chip size="small" label="✕" aria-label="Remove photo" onClick={() => setForm((p) => ({ ...p, photos: p.photos.filter((_, x) => x !== i) }))}
                          sx={{ position: 'absolute', top: 2, right: 2, height: 20, cursor: 'pointer' }} />
                      </Box>
                    ))}
                  </Stack>
                )}
              </Box>

              <TextField
                label="Number of Sales Agents"
                required
                type="number"
                value={form.numSalesAgents}
                onChange={(e) => setStr('numSalesAgents', e.target.value)}
                size="small"
                sx={{ maxWidth: 220 }}
                inputProps={{ min: 0 }}
              />
            </Section>

            {/* ── SECTION 5: Marketing Information ── */}
            <Section title="5. Marketing Information" expanded={!!openMap[5]} onToggle={() => toggleSection(5)}>
              <FormControlLabel
                control={
                  <Switch
                    checked={form.advertisesOurProjects}
                    onChange={(e) => setBool('advertisesOurProjects', e.target.checked)}
                  />
                }
                label="Advertise Our Projects?"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={form.paidAds}
                    onChange={(e) => setBool('paidAds', e.target.checked)}
                  />
                }
                label="Paid Ads?"
              />
            </Section>

            {/* ── SECTION 6: Social Media ── */}
            <Section title="6. Social Media" expanded={!!openMap[6]} onToggle={() => toggleSection(6)}>
              {/* เลือก Have แล้วต้องกรอกรายละเอียดด้านล่างอย่างน้อย 1 ช่อง */}
              <FormControl required error={!editFor && !form.existingRelationship}>
                <FormLabel sx={{ fontSize: 13, fontWeight: 700 }}>Existing Project / Relationship</FormLabel>
                <RadioGroup row value={form.existingRelationship}
                  onChange={(e) => setStr('existingRelationship', e.target.value)}>
                  <FormControlLabel value="have" control={<Radio size="small" />} label="Have" />
                  <FormControlLabel value="no_have" control={<Radio size="small" />} label="No Have" />
                </RadioGroup>
                <FormHelperText>
                  {form.existingRelationship === 'have'
                    ? 'Fill in at least one of the details below.'
                    : form.existingRelationship === 'no_have'
                      ? 'No further details needed.'
                      : 'Choose one before saving'}
                </FormHelperText>
              </FormControl>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Facebook URL"
                  value={form.facebook}
                  onChange={(e) => setStr('facebook', e.target.value)}
                  size="small"
                  placeholder="https://facebook.com/..."
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Instagram URL"
                  value={form.instagram}
                  onChange={(e) => setStr('instagram', e.target.value)}
                  size="small"
                  placeholder="https://instagram.com/..."
                  sx={{ flex: 1 }}
                />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="TikTok URL"
                  value={form.tiktok}
                  onChange={(e) => setStr('tiktok', e.target.value)}
                  size="small"
                  placeholder="https://tiktok.com/@..."
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="LinkedIn URL"
                  value={form.linkedin}
                  onChange={(e) => setStr('linkedin', e.target.value)}
                  size="small"
                  placeholder="https://linkedin.com/..."
                  sx={{ flex: 1 }}
                />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="YouTube URL"
                  value={form.youtube}
                  onChange={(e) => setStr('youtube', e.target.value)}
                  size="small"
                  placeholder="https://youtube.com/@..."
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Group chat link (LINE / WhatsApp)"
                  value={form.groupChatLink}
                  onChange={(e) => setStr('groupChatLink', e.target.value)}
                  size="small"
                  placeholder="https://line.me/..."
                  sx={{ flex: 1 }}
                />
              </Stack>
              <TextField
                label="Other"
                value={form.otherSocial}
                onChange={(e) => setStr('otherSocial', e.target.value)}
                size="small"
              />
              {/* The agency's logo - shown on the agency page and the agency list (2026-12-10). */}
              <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                <Avatar src={form.logo || undefined} variant="rounded" alt="" sx={{ width: 56, height: 56, bgcolor: 'action.hover', color: 'text.secondary', fontSize: 12 }}>
                  Logo
                </Avatar>
                <Button component="label" variant="outlined" size="small" startIcon={logoBusy ? <CircularProgress size={14} /> : <UploadFileIcon />}
                  disabled={logoBusy} sx={{ textTransform: 'none' }}>
                  {form.logo ? 'Change logo' : 'Upload logo'}
                  <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={onPickLogo} />
                </Button>
                {form.logo && <Button size="small" color="inherit" onClick={() => setStr('logo', '')}>Remove logo</Button>}
                <Typography variant="caption" color="text.secondary">JPG, PNG or WEBP, up to 10 MB</Typography>
              </Stack>
            </Section>

            {/* ── SECTION 6: Agency Management ── */}
            <Section title="7. Agency Management" expanded={!!openMap[7]} onToggle={() => toggleSection(7)}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  select
                  label="Agency Level"
                  value={form.level}
                  onChange={(e) => setStr('level', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                >
                  <MenuItem value="">—</MenuItem>
                  {['VIP', 'A', 'B', 'C', 'D'].map((l) => (
                    <MenuItem key={l} value={l}>{l}</MenuItem>
                  ))}
                </TextField>
                <TextField
                  select
                  label="Priority"
                  value={form.priority}
                  onChange={(e) => setStr('priority', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                >
                  <MenuItem value="">—</MenuItem>
                  <MenuItem value="high">High</MenuItem>
                  <MenuItem value="medium">Medium</MenuItem>
                  <MenuItem value="low">Low</MenuItem>
                </TextField>
                <TextField
                  select
                  label="Visit Frequency / Month"
                  value={form.visitFrequency}
                  onChange={(e) => setStr('visitFrequency', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                >
                  <MenuItem value="">—</MenuItem>
                  <MenuItem value="1">1x / month</MenuItem>
                  <MenuItem value="2">2x / month</MenuItem>
                  <MenuItem value="4">4x / month</MenuItem>
                </TextField>
              </Stack>

              {/* Assigned Closer */}
              <TextField
                select
                label="Assigned Closer"
                value={form.assignedCloserId}
                onChange={(e) => setStr('assignedCloserId', e.target.value)}
                size="small"
              >
                <MenuItem value="">— Unassigned —</MenuItem>
                {closers.map((c) => (
                  <MenuItem key={c.id} value={c.id}>{c.name} ({c.code})</MenuItem>
                ))}
              </TextField>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Agency Type"
                  value={form.type}
                  onChange={(e) => setStr('type', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Language"
                  value={form.classification}
                  onChange={(e) => setStr('classification', e.target.value)}
                  size="small"
                  sx={{ flex: 1 }}
                />
              </Stack>

              <TextField
                label="Notes"
                value={form.remark}
                onChange={(e) => setStr('remark', e.target.value)}
                multiline
                rows={2}
                size="small"
              />

              {/* Property Focus */}
              <Box>
                <FormLabel sx={{ fontSize: 12, fontWeight: 600, color: 'text.secondary' }}>
                  Property Types of Interest
                </FormLabel>
                <FormGroup row sx={{ mt: 0.5, gap: 0.5 }}>
                  {PROPERTY_TYPES.map((pt) => (
                    <Chip
                      key={pt}
                      label={pt}
                      size="small"
                      clickable
                      color={form.propertyTypes.includes(pt) ? 'primary' : 'default'}
                      variant={form.propertyTypes.includes(pt) ? 'filled' : 'outlined'}
                      onClick={() => togglePropertyType(pt)}
                    />
                  ))}
                </FormGroup>
              </Box>

              {/* Main Projects */}
              <Box>
                <FormLabel sx={{ fontSize: 12, fontWeight: 600, color: 'text.secondary' }}>
                  Main Projects
                </FormLabel>
                <Stack direction="row" spacing={1} mt={0.5} flexWrap="wrap" useFlexGap>
                  {form.mainProjects.map((p) => (
                    <Chip
                      key={p}
                      label={p}
                      size="small"
                      onDelete={() => removeProject(p)}
                    />
                  ))}
                </Stack>
                <Stack direction="row" spacing={1} mt={1}>
                  <TextField
                    size="small"
                    placeholder="Type project name and press Enter"
                    value={form._projectInput}
                    onChange={(e) => setForm((prev) => ({ ...prev, _projectInput: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); addProject(); }
                    }}
                    sx={{ flex: 1 }}
                  />
                  <Button variant="outlined" size="small" onClick={addProject}>
                    Add
                  </Button>
                </Stack>
              </Box>
            </Section>
          </Stack>
        </DialogContent>

        <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
          {error && (
            <Box sx={{ flexBasis: '100%', order: -1 }}>
              <Alert severity="error" onClose={() => setError('')} className="notranslate" translate="no">{error}</Alert>
            </Box>
          )}
          <Button onClick={guard(discardAndClose)} disabled={saving} className="notranslate" translate="no">
            {t('common.cancel')}
          </Button>
          <Button
            variant="contained"
            onClick={save}
            disabled={saving || !form.name.trim() || !!taxIdTaken}
            startIcon={saving ? <CircularProgress size={16} /> : undefined}
            className="notranslate"
            translate="no"
          >
            {editFor ? t('common.save') : 'Create Agency'}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={!!snack}
        autoHideDuration={3000}
        onClose={() => setSnack('')}
        message={snack}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </>
  );
}
