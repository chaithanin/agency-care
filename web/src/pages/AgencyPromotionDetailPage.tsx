import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useBackTo } from '../hooks/useBackTo';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, Grid, Paper, Stack, TextField, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditIcon from '@mui/icons-material/Edit';
import PrintIcon from '@mui/icons-material/Print';
import DownloadIcon from '@mui/icons-material/Download';
import DescriptionIcon from '@mui/icons-material/Description';
import SendIcon from '@mui/icons-material/Send';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import PublishIcon from '@mui/icons-material/Publish';
import BlockIcon from '@mui/icons-material/Block';
import HistoryIcon from '@mui/icons-material/History';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import PromotionLetter, { LETTER_ELEMENT_ID, PRINT_STYLE } from '../components/promotion/PromotionLetter';
import { StatusChip } from './AgencyPromotionsPage';
import {
  type AgencyPromotion, type DocumentBranding, TYPE_LABEL, canEditPromotion,
  exportLetterToPdf, isApprover, offerText, pdfFilename, validityText,
} from '../utils/promotionDoc';
import { formatDate, formatDateTime } from '../utils/format';
import Attachments from '../components/Attachments';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import StaffName from '../components/StaffName';
import { effectiveRole } from '../auth/roleAccess';
import { ExportOnly } from '../auth/exportAccess';

const LONG_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };

const ACTION_LABEL: Record<string, string> = {
  created: 'Created', updated: 'Edited', submitted: 'Submitted for approval',
  approved: 'Approved', published: 'Published', printed: 'Printed',
  pdf_downloaded: 'PDF downloaded', cancelled: 'Cancelled', expired: 'Expired',
  duplicated: 'Duplicated',
};

export default function AgencyPromotionDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const backToPromotions = useBackTo('/agency-care/promotions');
  const { user } = useAuth();
  const role = effectiveRole(user);

  const [promo, setPromo] = useState<AgencyPromotion | null>(null);
  const [branding, setBranding] = useState<DocumentBranding | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    api.get(`/agency-promotions/${id}`)
      .then((r) => { setPromo(r.data); setLoadErr(null); })
      .catch((e) => setLoadErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get('/agency-promotions/meta/branding').then((r) => setBranding(r.data)).catch(() => {});
  }, []);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try { await fn(); load(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const downloadPdf = async () => {
    if (!promo) return;
    setPreview(true);
    setBusy(true);
    setTimeout(async () => {
      try {
        await exportLetterToPdf(LETTER_ELEMENT_ID, pdfFilename(promo));
        api.post(`/agency-promotions/${promo.id}/track/pdf_downloaded`).catch(() => {});
      } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
    }, 400);
  };

  if (loading && !promo) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (!promo) return <Box sx={{ p: 4 }}>{loadErr ? <LoadError what="this promotion" error={loadErr} onRetry={load} /> : <Alert severity="error">Promotion not found</Alert>}</Box>;

  const approver = isApprover(role);
  const editable = canEditPromotion(promo.status, role);

  return (
    <Box>
      <style>{PRINT_STYLE}</style>

      <PageBreadcrumbs items={[{ label: 'Promotions', to: '/agency-care/promotions' }, { label: promo.promotionNumber }]} />
      <Stack direction="row" alignItems="flex-start" spacing={1} mb={2} flexWrap="wrap" gap={1}>
        <Button startIcon={<ArrowBackIcon />} onClick={backToPromotions} sx={{ mt: 0.5 }}>
          Back
        </Button>
        <Box sx={{ flex: 1, minWidth: 240 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" gap={1}>
            <Typography variant="h5" fontWeight={800}>{promo.title}</Typography>
            <StatusChip status={promo.status} daysLeft={promo.daysLeft} />
          </Stack>
          <Typography variant="body2" color="text.secondary">
            <b style={{ fontFamily: 'monospace' }}>{promo.promotionNumber}</b> · {promo.agency?.name}
            {promo.agency?.code ? ` (${promo.agency.code})` : ''} · {validityText(promo)}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" gap={1}>
          {editable && (
            <Button startIcon={<EditIcon />} onClick={() => navigate(`/agency-care/promotions/${promo.id}/edit`)}>
              Edit
            </Button>
          )}
          <Button startIcon={<DescriptionIcon />} onClick={() => setPreview(true)}>Preview Letter</Button>
          <ExportOnly>
          <Button
            startIcon={<PrintIcon />}
            onClick={() => navigate(`/agency-care/promotions/${promo.id}/print`)}
          >Print A4</Button>
          <Button startIcon={<DownloadIcon />} disabled={busy} onClick={downloadPdf}>Download PDF</Button>
          </ExportOnly>
        </Stack>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* แถบ workflow */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2, borderRadius: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          <Typography variant="body2" color="text.secondary" sx={{ mr: 1 }}>Workflow</Typography>
          {promo.status === 'draft' && (
            <Button size="small" variant="outlined" startIcon={<SendIcon />} disabled={busy}
              onClick={() => act(() => api.post(`/agency-promotions/${promo.id}/submit`))}>
              Submit for Approval
            </Button>
          )}
          {approver && ['draft', 'pending_approval'].includes(promo.status) && (
            <Button size="small" variant="contained" startIcon={<CheckCircleIcon />} disabled={busy}
              onClick={() => act(() => api.post(`/agency-promotions/${promo.id}/approve`, {}))}>
              Approve
            </Button>
          )}
          {approver && promo.approvedAt && ['upcoming', 'active'].includes(promo.status) && (
            <Button size="small" startIcon={<PublishIcon />} disabled={busy}
              onClick={() => act(() => api.post(`/agency-promotions/${promo.id}/publish`))}>
              Re-publish
            </Button>
          )}
          <Box sx={{ flex: 1 }} />
          {approver && promo.status !== 'cancelled' && (
            <Button size="small" color="error" startIcon={<BlockIcon />} onClick={() => { setErr(''); setCancelOpen(true); }}>
              Cancel Promotion
            </Button>
          )}
        </Stack>
        {promo.status === 'cancelled' && promo.cancelReason && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>Cancelled on {formatDate(promo.cancelledAt)} — {promo.cancelReason}</Alert>
        )}
        {promo.expiringSoon && promo.status === 'active' && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            Expires in {promo.daysLeft} day(s) ({formatDate(promo.endDate, LONG_DATE)})
          </Alert>
        )}
      </Paper>

      <Grid container spacing={2}>
        <Grid item xs={12} lg={8}>
          <Card title="Offers">
            <Stack spacing={1}>
              {promo.offers.map((o, i) => (
                <Stack key={o.id ?? i} direction="row" spacing={1.5} alignItems="center">
                  <Chip size="small" label={TYPE_LABEL[o.offerType] ?? o.offerType} />
                  <Typography fontWeight={700}>{offerText(o)}</Typography>
                  {o.description && o.offerUnit !== 'text' && (
                    <Typography variant="body2" color="text.secondary">— {o.description}</Typography>
                  )}
                </Stack>
              ))}
            </Stack>
          </Card>

          <Card title={`Projects (${promo.projects.length})`}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {promo.projects.map((p, i) => <Chip key={p.id ?? i} label={p.projectName} />)}
            </Stack>
          </Card>

          <Card title="Terms & Conditions">
            <Typography variant="body2" sx={{ whiteSpace: 'pre-line', color: 'text.secondary' }}>
              {promo.terms || '—'}
            </Typography>
          </Card>

          {(promo.internalNote || promo.careNote || promo.approvalNote) && (
            <Card title="Internal Notes" subtitle="Not shown on the printed document">
              <Stack spacing={1.2}>
                {promo.internalNote && <Note label="Internal" text={promo.internalNote} />}
                {promo.careNote && <Note label="Agency Care" text={promo.careNote} />}
                {promo.approvalNote && <Note label="Approval" text={promo.approvalNote} />}
              </Stack>
            </Card>
          )}

          {/*
            Files on the promotion (owner, 2026-10-02 — stage 2). Management asked twice on this
            screen: a file or a photo, and the photo from the meeting where it was offered. One box
            answers both. It is management-only on the server, which is who works on these.
          */}
          <Card title="Photos and files" subtitle="The meeting photo, and anything else that belongs with this offer">
            <Attachments entity="agency_promotion" id={promo.id} label="Files" dense />
          </Card>

          <Card title="History" icon={<HistoryIcon fontSize="small" />}>
            <Stack spacing={1.2}>
              {(promo.auditLogs ?? []).length === 0 && (
                <Typography variant="body2" color="text.secondary">No history yet — edits, approvals and prints will be logged here.</Typography>
              )}
              {(promo.auditLogs ?? []).map((l) => (
                <Stack key={l.id} direction="row" spacing={1.5} alignItems="flex-start">
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 118 }}>
                    {formatDateTime(l.createdAt)}
                  </Typography>
                  <Box>
                    <Typography variant="body2">
                      {l.userName ? <StaffName inline bold size={20} name={l.userName} /> : <b>System</b>} — {ACTION_LABEL[l.action] ?? l.action}
                      {l.fieldName ? `: ${l.fieldName}` : ''}
                    </Typography>
                    {(l.oldValue || l.newValue) && (
                      <Typography variant="caption" color="text.secondary">
                        {l.oldValue ?? '—'} → {l.newValue ?? '—'}
                      </Typography>
                    )}
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Card>
        </Grid>

        <Grid item xs={12} lg={4}>
          <Card title="Summary">
            <Stack spacing={0.9}>
              <Row label="Promotion No." value={promo.promotionNumber} />
              <Row label="Agency" value={promo.agency?.name ?? '—'} />
              <Row label="Type" value={promo.customType || TYPE_LABEL[promo.promotionType] || promo.promotionType} />
              <Row label="Start Date" value={formatDate(promo.startDate, LONG_DATE)} />
              <Row label="End Date" value={formatDate(promo.endDate, LONG_DATE)} />
              <Divider />
              <Row label="Contact" value={promo.contactPerson ?? '—'} />
              <Row label="Phone" value={promo.contactPhone ?? '—'} />
              <Row label="Email" value={promo.contactEmail ?? '—'} />
            </Stack>
          </Card>

          <Card title="Approval">
            <Stack spacing={0.9}>
              <Row label="Created By" value={promo.createdBy?.name ?? '—'} />
              <Row label="Created" value={formatDate(promo.createdAt)} />
              <Row label="Approved By" value={promo.approvedBy?.name ?? '—'} />
              <Row label="Approved" value={formatDate(promo.approvedAt)} />
              <Row label="Published" value={formatDate(promo.publishedAt)} />
              <Row label="Last Updated" value={formatDate(promo.updatedAt)} />
            </Stack>
          </Card>
        </Grid>
      </Grid>

      <Dialog open={preview} onClose={() => setPreview(false)} maxWidth="lg" fullWidth>
        <DialogTitle className="no-print">Promotion Letter — {promo.promotionNumber}</DialogTitle>
        <DialogContent sx={{ bgcolor: '#5b5b5b', display: 'flex', justifyContent: 'center', py: 3 }}>
          <PromotionLetter promo={promo} branding={branding} />
        </DialogContent>
        <DialogActions className="no-print">
          <Button onClick={() => setPreview(false)}>Close</Button>
          <ExportOnly>
          <Button startIcon={<PrintIcon />} onClick={() => {
            window.print();
            api.post(`/agency-promotions/${promo.id}/track/printed`).catch(() => {});
          }}>Print A4</Button>
          <Button variant="contained" startIcon={<DownloadIcon />} disabled={busy} onClick={downloadPdf}>
            Download PDF
          </Button>
          </ExportOnly>
        </DialogActions>
      </Dialog>

      <Dialog open={cancelOpen} onClose={() => setCancelOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel promotion</DialogTitle>
        <DialogContent>
          {err && <Alert severity="error" sx={{ mt: 1 }}>{err}</Alert>}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            The promotion stops applying. Its history stays in the system and is not deleted.
          </Typography>
          <TextField autoFocus fullWidth multiline minRows={2} label="Reason" value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelOpen(false)}>Back</Button>
          <Button color="error" variant="contained" disabled={busy}
            onClick={() => act(async () => {
              await api.patch(`/agency-promotions/${promo.id}/cancel`, { reason: cancelReason });
              setCancelOpen(false);
            })}>
            Cancel Promotion
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function Card({ title, subtitle, icon, children }: {
  title: string; subtitle?: string; icon?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, mb: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        {icon}
        <Box>
          <Typography fontWeight={800}>{title}</Typography>
          {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
        </Box>
      </Stack>
      {children}
    </Paper>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600} sx={{ textAlign: 'right' }}>{value}</Typography>
    </Stack>
  );
}

function Note({ label, text }: { label: string; text: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>{text}</Typography>
    </Box>
  );
}
